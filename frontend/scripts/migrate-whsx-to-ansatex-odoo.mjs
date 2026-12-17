/**
 * Resumable, idempotent full stock migration:
 *   GUDANG SUSANTEX (WHSX/Stock, loc #188, PT. KSS co #1)
 *     ---> ANSATEX (ANSX/Stock, loc #773, KSS RETAIL STORE co #11)
 *
 * Includes BOTH positive (644) AND negative (573) stock rows + all Lot/Serial numbers (1,171),
 * zeroes WHSX/Stock to 0, verifies 0 open pickings & 0 stock in WHSX, and archives WHSX (WH #23).
 *
 * Usage: node scripts/migrate-whsx-to-ansatex-odoo.mjs
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const envPath = path.resolve(__dirname, '../.env.local');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq !== -1) {
      const k = trimmed.slice(0, eq).trim();
      const v = trimmed.slice(eq + 1).trim();
      if (!process.env[k]) process.env[k] = v;
    }
  }
}

const { adminOdooClient } = await import('../src/lib/odoo/odooClient.js');

const COMPANY_KSS = 1;
const COMPANY_RETAIL = 11;
const WH_SUSANTEX_ID = 23;
const WHSX_VIEW_LOC_ID = 187;
const WHSX_STOCK_LOC_ID = 188;
const ANSX_STOCK_LOC_ID = 773;
const CO11_INV_ADJ_LOC_ID = 769; // Inventory adjustment (KSS RETAIL STORE)
const ANSX_INT_TYPE_ID = 961; // ANSATEX: Internal Transfers (does not trigger RGB webhook)
const SNAPSHOT_PATH = path.resolve(__dirname, '../../exports/whsx_migration_snapshot.json');

function exec(model, method, args = [], kwargs = {}) {
  return adminOdooClient._callObject(model, method, args, kwargs);
}

function roundQty(v) {
  return Math.round(Number(v) * 100000) / 100000;
}

async function main() {
  console.log('=== Full Stock Migration: WHSX/Stock (PT. KSS) -> ANSX/Stock (KSS RETAIL STORE) ===\n');
  const ctxKss = { allowed_company_ids: [COMPANY_KSS] };
  const ctxRetail = { allowed_company_ids: [COMPANY_RETAIL] };
  const ctxBoth = { allowed_company_ids: [COMPANY_KSS, COMPANY_RETAIL] };

  // 0. Guard: verify 0 open pickings remain on WHSX
  const whsxLocs = await exec('stock.location', 'search', [[['id', 'child_of', WHSX_VIEW_LOC_ID]]], { context: ctxKss });
  const openPickings = await exec('stock.picking', 'search_read', [[
    ['state', 'not in', ['done', 'cancel']],
    '|', ['location_id', 'in', whsxLocs], ['location_dest_id', 'in', whsxLocs],
  ]], { fields: ['id', 'name', 'state'], context: ctxKss });
  if (openPickings.length > 0) {
    throw new Error(`Aborting: ${openPickings.length} open pickings still touch WHSX: ${JSON.stringify(openPickings)}`);
  }
  console.log('[CHECK] 0 open pickings on WHSX. Safe to migrate.');

  // 1. Capture or load immutable snapshot of WHSX quants
  let snapshot;
  if (fs.existsSync(SNAPSHOT_PATH)) {
    snapshot = JSON.parse(fs.readFileSync(SNAPSHOT_PATH, 'utf8'));
    console.log(`[OK] Loaded existing snapshot (${snapshot.rows.length} rows) from ${SNAPSHOT_PATH}`);
  } else {
    const rawQuants = await exec('stock.quant', 'search_read', [[
      ['location_id', 'in', whsxLocs],
      ['quantity', '!=', 0],
    ]], {
      fields: ['id', 'product_id', 'location_id', 'lot_id', 'package_id', 'quantity', 'reserved_quantity', 'product_uom_id'],
      order: 'id asc',
      limit: 5000,
      context: ctxKss,
    });

    const rows = rawQuants.map(q => ({
      orig_quant_id: q.id,
      product_id: q.product_id[0],
      product_name: q.product_id[1],
      lot_id_orig: q.lot_id ? q.lot_id[0] : null,
      lot_name: q.lot_id ? q.lot_id[1] : null,
      uom_id: q.product_uom_id[0],
      quantity: roundQty(q.quantity),
    }));

    const whsxPts = await exec('stock.picking.type', 'search_read', [[['warehouse_id', '=', WH_SUSANTEX_ID]]], {
      fields: ['id', 'name', 'active'],
      context: { ...ctxKss, active_test: false },
    });

    snapshot = {
      created_at: new Date().toISOString(),
      source_warehouse_id: WH_SUSANTEX_ID,
      source_location_id: WHSX_STOCK_LOC_ID,
      target_location_id: ANSX_STOCK_LOC_ID,
      whsx_picking_types_orig: whsxPts,
      rows,
    };
    fs.mkdirSync(path.dirname(SNAPSHOT_PATH), { recursive: true });
    fs.writeFileSync(SNAPSHOT_PATH, JSON.stringify(snapshot, null, 2), 'utf8');
    console.log(`[SAVED] Captured immutable snapshot of ${rows.length} WHSX rows to ${SNAPSHOT_PATH}`);
  }

  const rows = snapshot.rows;
  const posRows = rows.filter(r => r.quantity > 0);
  const negRows = rows.filter(r => r.quantity < 0);
  console.log(`Snapshot breakdown: total=${rows.length}, positive=${posRows.length}, negative=${negRows.length}`);

  // 2. Ensure ALL Lot/Serial numbers exist for Company 11 (reusing shared company_id=False lots too!)
  const uniqueLotPairs = new Map();
  const lotProductIds = new Set();
  for (const r of rows) {
    if (r.lot_name) {
      uniqueLotPairs.set(`${r.product_id}::${r.lot_name}`, { product_id: r.product_id, name: r.lot_name });
      lotProductIds.add(r.product_id);
    }
  }
  console.log(`\nStep 2: Resolving ${uniqueLotPairs.size} Lot/Serial records for Company 11 (incl. shared company_id=False)...`);

  const lotMap11 = new Map();
  const prodIdList = Array.from(lotProductIds);
  for (let i = 0; i < prodIdList.length; i += 200) {
    const chunk = prodIdList.slice(i, i + 200);
    const existingLots = await exec('stock.lot', 'search_read', [[
      ['product_id', 'in', chunk],
      '|',
      ['company_id', '=', COMPANY_RETAIL],
      ['company_id', '=', false],
    ]], {
      fields: ['id', 'product_id', 'name', 'company_id'],
      limit: 20000,
      context: ctxRetail,
    });
    for (const l of existingLots) {
      const k = `${l.product_id[0]}::${l.name}`;
      // Prefer company-specific lot if both somehow exist, otherwise shared lot
      if (!lotMap11.has(k) || l.company_id) {
        lotMap11.set(k, l.id);
      }
    }
  }

  const lotsToCreate = [];
  for (const [key, pair] of uniqueLotPairs.entries()) {
    if (!lotMap11.has(key)) {
      lotsToCreate.push({
        name: pair.name,
        product_id: pair.product_id,
        company_id: COMPANY_RETAIL,
      });
    }
  }

  for (let i = 0; i < lotsToCreate.length; i += 150) {
    const batch = lotsToCreate.slice(i, i + 150);
    const createdIds = await exec('stock.lot', 'create', [batch], { context: ctxRetail });
    const idsArr = Array.isArray(createdIds) ? createdIds : [createdIds];
    for (let j = 0; j < batch.length; j++) {
      lotMap11.set(`${batch[j].product_id}::${batch[j].name}`, idsArr[j]);
    }
    console.log(`  Created lots ${i + 1}..${i + batch.length} / ${lotsToCreate.length}`);
  }
  console.log(`[OK] Lot map ready (${lotMap11.size} lots in Company 11).`);

  // 3. Read current ANSX/Stock quants so migration is 100% resumable/idempotent
  const existingAnsxQuants = await exec('stock.quant', 'search_read', [[
    ['location_id', '=', ANSX_STOCK_LOC_ID],
  ]], {
    fields: ['id', 'product_id', 'lot_id', 'quantity'],
    limit: 10000,
    context: ctxRetail,
  });
  const ansxQuantMap = new Map();
  for (const q of existingAnsxQuants) {
    const key = `${q.product_id[0]}::${q.lot_id ? q.lot_id[0] : 0}`;
    ansxQuantMap.set(key, q);
  }

  // 4. Populate POSITIVE rows into ANSX/Stock (773) using stock.quant + action_apply_inventory
  const posToApply = [];
  for (const r of posRows) {
    const targetLotId = r.lot_name ? lotMap11.get(`${r.product_id}::${r.lot_name}`) : false;
    const key = `${r.product_id}::${targetLotId || 0}`;
    const existing = ansxQuantMap.get(key);
    if (existing && Math.abs(roundQty(existing.quantity) - r.quantity) < 0.0001) {
      continue; // Already migrated
    }
    posToApply.push({ row: r, targetLotId, existingId: existing?.id || null });
  }

  console.log(`\nStep 3: Applying ${posToApply.length} positive stock rows into ANSX/Stock (773)...`);
  const invCtx11 = { allowed_company_ids: [COMPANY_RETAIL], inventory_mode: true };
  for (let i = 0; i < posToApply.length; i += 50) {
    const batch = posToApply.slice(i, i + 50);
    const quantIds = [];
    for (const item of batch) {
      if (item.existingId) {
        await exec('stock.quant', 'write', [[item.existingId], { inventory_quantity: item.row.quantity }], { context: invCtx11 });
        quantIds.push(item.existingId);
      } else {
        const vals = {
          product_id: item.row.product_id,
          location_id: ANSX_STOCK_LOC_ID,
          inventory_quantity: item.row.quantity,
        };
        if (item.targetLotId) vals.lot_id = item.targetLotId;
        const qid = await exec('stock.quant', 'create', [vals], { context: invCtx11 });
        quantIds.push(qid);
      }
    }
    await exec('stock.quant', 'action_apply_inventory', [quantIds], { context: invCtx11 });
    console.log(`  Applied positive rows ${i + 1}..${i + batch.length} / ${posToApply.length}`);
  }

  // 5. Populate NEGATIVE rows into ANSX/Stock (773)
  // First refresh ANSX quants to know exact remaining negative rows
  const ansxAfterPos = await exec('stock.quant', 'search_read', [[
    ['location_id', '=', ANSX_STOCK_LOC_ID],
  ]], {
    fields: ['id', 'product_id', 'lot_id', 'quantity'],
    limit: 10000,
    context: ctxRetail,
  });
  const ansxMap2 = new Map();
  for (const q of ansxAfterPos) {
    ansxMap2.set(`${q.product_id[0]}::${q.lot_id ? q.lot_id[0] : 0}`, q);
  }

  const negToApply = [];
  for (const r of negRows) {
    const targetLotId = r.lot_name ? lotMap11.get(`${r.product_id}::${r.lot_name}`) : false;
    const key = `${r.product_id}::${targetLotId || 0}`;
    const existing = ansxMap2.get(key);
    if (existing && Math.abs(roundQty(existing.quantity) - r.quantity) < 0.0001) {
      continue; // Already migrated
    }
    negToApply.push({ row: r, targetLotId, existingQty: existing ? roundQty(existing.quantity) : 0 });
  }

  console.log(`\nStep 4: Applying ${negToApply.length} negative stock rows into ANSX/Stock (773)...`);
  if (negToApply.length > 0) {
    // Use clean stock.picking (ANSX/Stock -> Inventory adjustment [769]) in batches of 100 so Odoo creates exact negative quants cleanly!
    const createdNegPickingIds = [];
    for (let i = 0; i < negToApply.length; i += 100) {
      const batch = negToApply.slice(i, i + 100);
      const batchNo = Math.floor(i / 100) + 1;
      const pickId = await exec('stock.picking', 'create', [{
        picking_type_id: ANSX_INT_TYPE_ID,
        company_id: COMPANY_RETAIL,
        location_id: ANSX_STOCK_LOC_ID,
        location_dest_id: CO11_INV_ADJ_LOC_ID,
        origin: `MIGRASI-WHSX-NEG-BATCH-${batchNo}`,
      }], { context: ctxRetail });

      // Create moves & move lines
      const movesToCreate = batch.map(item => ({
        picking_id: pickId,
        company_id: COMPANY_RETAIL,
        product_id: item.row.product_id,
        product_uom_qty: roundQty(Math.abs(item.row.quantity - item.existingQty)),
        product_uom: item.row.uom_id,
        location_id: ANSX_STOCK_LOC_ID,
        location_dest_id: CO11_INV_ADJ_LOC_ID,
        origin: `MIGRASI-WHSX-NEG-BATCH-${batchNo}`,
      }));
      const createdMoveIds = await exec('stock.move', 'create', [movesToCreate], { context: ctxRetail });
      const moveIdsArr = Array.isArray(createdMoveIds) ? createdMoveIds : [createdMoveIds];

      await exec('stock.picking', 'action_confirm', [[pickId]], { context: ctxRetail });

      // Unlink any auto-created move lines and write exact lot + qty
      const autoMls = await exec('stock.move.line', 'search', [[['picking_id', '=', pickId]]], { context: ctxRetail });
      if (autoMls.length > 0) {
        await exec('stock.move.line', 'unlink', [autoMls], { context: ctxRetail });
      }

      const mlsToCreate = batch.map((item, idx) => {
        const ml = {
          picking_id: pickId,
          move_id: moveIdsArr[idx],
          company_id: COMPANY_RETAIL,
          product_id: item.row.product_id,
          product_uom_id: item.row.uom_id,
          location_id: ANSX_STOCK_LOC_ID,
          location_dest_id: CO11_INV_ADJ_LOC_ID,
          quantity: roundQty(Math.abs(item.row.quantity - item.existingQty)),
        };
        if (item.targetLotId) {
          ml.lot_id = item.targetLotId;
          ml.lot_name = item.row.lot_name;
        }
        return ml;
      });
      await exec('stock.move.line', 'create', [mlsToCreate], { context: ctxRetail });

      // Validate picking directly (moves out to Inventory adjustment -> produces exact negative quant in ANSX/Stock!)
      await exec('stock.picking', 'button_validate', [[pickId]], {
        context: { ...ctxRetail, skip_backorder: true, skip_sms: true },
      });
      createdNegPickingIds.push(pickId);
      console.log(`  Validated negative stock batch #${batchNo} (picking #${pickId}, rows ${i + 1}..${i + batch.length} / ${negToApply.length})`);
    }
    snapshot.neg_migration_picking_ids = createdNegPickingIds;
  }

  // 6. Zero ALL non-zero quants in WHSX/Stock (188, PT. KSS)
  const remainingWhsx = await exec('stock.quant', 'search_read', [[
    ['location_id', 'in', whsxLocs],
    ['quantity', '!=', 0],
  ]], { fields: ['id', 'quantity'], limit: 5000, context: ctxKss });

  console.log(`\nStep 5: Zeroing ${remainingWhsx.length} non-zero quants in WHSX/Stock (188)...`);
  const invCtx1 = { allowed_company_ids: [COMPANY_KSS], inventory_mode: true };
  const allRemIds = remainingWhsx.map(q => q.id);
  for (let i = 0; i < allRemIds.length; i += 50) {
    const batch = allRemIds.slice(i, i + 50);
    await exec('stock.quant', 'write', [batch, { inventory_quantity: 0 }], { context: invCtx1 });
    await exec('stock.quant', 'action_apply_inventory', [batch], { context: invCtx1 });
    console.log(`  Zeroed WHSX quants ${i + 1}..${i + batch.length} / ${allRemIds.length}`);
  }

  // 7. Final check on WHSX stock = 0, then Archive Warehouse #23 (GUDANG SUSANTEX) & its Operation Types
  const finalWhsxNonZero = await exec('stock.quant', 'search_count', [[
    ['location_id', 'in', whsxLocs],
    ['quantity', '!=', 0],
  ]], { context: ctxKss });
  if (finalWhsxNonZero !== 0) {
    throw new Error(`WHSX still has ${finalWhsxNonZero} non-zero quants! Refusing to archive.`);
  }
  console.log('\n[VERIFIED] WHSX/Stock has 0 non-zero quants!');

  // Archive active operation types of WH #23 & archive WH #23 itself
  const activeWhsxPts = await exec('stock.picking.type', 'search', [[
    ['warehouse_id', '=', WH_SUSANTEX_ID],
    ['active', '=', true],
  ]], { context: ctxKss });
  if (activeWhsxPts.length > 0) {
    await exec('stock.picking.type', 'write', [activeWhsxPts, { active: false }], { context: ctxKss });
    console.log(`[ARCHIVED] ${activeWhsxPts.length} Operation Types of GUDANG SUSANTEX (WHSX).`);
  }
  await exec('stock.warehouse', 'write', [[WH_SUSANTEX_ID], { active: false }], { context: ctxKss });
  console.log(`[ARCHIVED] Warehouse #${WH_SUSANTEX_ID} (GUDANG SUSANTEX / WHSX).`);

  // Verify ANSX/Stock totals
  const finalAnsx = await exec('stock.quant', 'search_read', [[
    ['location_id', '=', ANSX_STOCK_LOC_ID],
    ['quantity', '!=', 0],
  ]], { fields: ['id', 'quantity'], limit: 5000, context: ctxRetail });
  const finalPos = finalAnsx.filter(q => q.quantity > 0);
  const finalNeg = finalAnsx.filter(q => q.quantity < 0);
  const sumPos = finalPos.reduce((s, q) => s + q.quantity, 0);
  const sumNeg = finalNeg.reduce((s, q) => s + q.quantity, 0);

  snapshot.completed_at = new Date().toISOString();
  snapshot.final_summary = {
    whsx_non_zero_quants: finalWhsxNonZero,
    ansx_total_rows: finalAnsx.length,
    ansx_pos_rows: finalPos.length,
    ansx_neg_rows: finalNeg.length,
    ansx_sum_pos: roundQty(sumPos),
    ansx_sum_neg: roundQty(sumNeg),
  };
  fs.writeFileSync(SNAPSHOT_PATH, JSON.stringify(snapshot, null, 2), 'utf8');

  console.log('\n=== MIGRATION COMPLETE ===');
  console.log(JSON.stringify(snapshot.final_summary, null, 2));
}

main().catch((err) => {
  console.error('\n[FATAL]', err);
  process.exit(1);
});
