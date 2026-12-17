/**
 * Resumable, idempotent stock restoration:
 *  1. Zero ALL non-zero quants in TEXANSA (WHTX/Stock, loc #773, Company #11) -> 0
 *  2. Restore ALL 1,217 original stock rows (644 positive + 573 negative + 1,171 exact original Lots)
 *     from `exports/whsx_migration_snapshot.json` back into GUDANG SUSANTEX (WHSX/Stock, loc #188, Company #1)
 *
 * Usage: node scripts/restore-whsx-and-zero-texansa-odoo.mjs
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
const COMPANY_TEXANSA = 11;
const WHSX_STOCK_LOC_ID = 188;
const WHTX_STOCK_LOC_ID = 773;
const SNAPSHOT_PATH = path.resolve(__dirname, '../../exports/whsx_migration_snapshot.json');

function exec(model, method, args = [], kwargs = {}) {
  return adminOdooClient._callObject(model, method, args, kwargs);
}

function roundQty(v) {
  return Math.round(Number(v) * 100000) / 100000;
}

async function main() {
  if (!fs.existsSync(SNAPSHOT_PATH)) throw new Error(`Snapshot not found: ${SNAPSHOT_PATH}`);
  const snapshot = JSON.parse(fs.readFileSync(SNAPSHOT_PATH, 'utf8'));
  const rows = snapshot.rows || [];

  const ctxKss = { allowed_company_ids: [COMPANY_KSS] };
  const invCtxKss = { allowed_company_ids: [COMPANY_KSS], inventory_mode: true };
  const ctxTex = { allowed_company_ids: [COMPANY_TEXANSA] };
  const invCtxTex = { allowed_company_ids: [COMPANY_TEXANSA], inventory_mode: true };

  console.log('=== Step A: Zero ALL stock in TEXANSA (WHTX/Stock, loc #773) ===');
  const texQuants = await exec('stock.quant', 'search_read', [[
    ['location_id', '=', WHTX_STOCK_LOC_ID],
    ['quantity', '!=', 0],
  ]], { fields: ['id', 'quantity'], limit: 5000, context: ctxTex });

  console.log(`Found ${texQuants.length} non-zero quants in WHTX/Stock to zero...`);
  const texIds = texQuants.map(q => q.id);
  for (let i = 0; i < texIds.length; i += 50) {
    const batch = texIds.slice(i, i + 50);
    await exec('stock.quant', 'write', [batch, { inventory_quantity: 0 }], { context: invCtxTex });
    await exec('stock.quant', 'action_apply_inventory', [batch], { context: invCtxTex });
    console.log(`  Zeroed WHTX/Stock ${i + 1}..${i + batch.length} / ${texIds.length}`);
  }

  const texAfter = await exec('stock.quant', 'search_count', [[
    ['location_id', '=', WHTX_STOCK_LOC_ID],
    ['quantity', '!=', 0],
  ]], { context: ctxTex });
  console.log(`[VERIFIED] TEXANSA WHTX/Stock non-zero quants = ${texAfter}\n`);

  console.log(`=== Step B: Restore ${rows.length} original rows into GUDANG SUSANTEX (WHSX/Stock, loc #188) ===`);
  // Fetch all existing quants in WHSX/Stock (including 0-qty quants so we reuse exact quant rows!)
  const existingWhsx = await exec('stock.quant', 'search_read', [[
    ['location_id', '=', WHSX_STOCK_LOC_ID],
  ]], { fields: ['id', 'product_id', 'lot_id', 'quantity'], limit: 10000, context: ctxKss });

  const whsxById = new Map(existingWhsx.map(q => [q.id, q]));
  const whsxByKey = new Map();
  for (const q of existingWhsx) {
    whsxByKey.set(`${q.product_id[0]}::${q.lot_id ? q.lot_id[0] : 0}`, q);
  }

  const toApply = [];
  for (const r of rows) {
    const existing = whsxById.get(r.orig_quant_id) || whsxByKey.get(`${r.product_id}::${r.lot_id_orig || 0}`);
    if (existing && Math.abs(roundQty(existing.quantity) - r.quantity) < 0.0001) {
      continue; // Already restored
    }
    toApply.push({ row: r, existingId: existing?.id || null });
  }

  console.log(`Rows needing restore in WHSX/Stock: ${toApply.length} / ${rows.length}`);
  for (let i = 0; i < toApply.length; i += 50) {
    const batch = toApply.slice(i, i + 50);
    const quantIds = [];
    for (const item of batch) {
      if (item.existingId) {
        await exec('stock.quant', 'write', [[item.existingId], { inventory_quantity: item.row.quantity }], { context: invCtxKss });
        quantIds.push(item.existingId);
      } else {
        const vals = {
          product_id: item.row.product_id,
          location_id: WHSX_STOCK_LOC_ID,
          inventory_quantity: item.row.quantity,
        };
        if (item.row.lot_id_orig) vals.lot_id = item.row.lot_id_orig;
        const qid = await exec('stock.quant', 'create', [vals], { context: invCtxKss });
        quantIds.push(qid);
      }
    }
    await exec('stock.quant', 'action_apply_inventory', [quantIds], { context: invCtxKss });
    console.log(`  Restored WHSX/Stock ${i + 1}..${i + batch.length} / ${toApply.length}`);
  }

  // Final reconciliation summary
  const finalWhsx = await exec('stock.quant', 'search_read', [[
    ['location_id', '=', WHSX_STOCK_LOC_ID],
    ['quantity', '!=', 0],
  ]], { fields: ['id', 'product_id', 'lot_id', 'quantity'], limit: 5000, context: ctxKss });
  const pos = finalWhsx.filter(q => q.quantity > 0);
  const neg = finalWhsx.filter(q => q.quantity < 0);
  const sumPos = roundQty(pos.reduce((s, q) => s + q.quantity, 0));
  const sumNeg = roundQty(neg.reduce((s, q) => s + q.quantity, 0));
  const net = roundQty(sumPos + sumNeg);

  console.log('\n=== RESTORE COMPLETE ===');
  console.log(JSON.stringify({
    texansa_whtx_non_zero_quants: texAfter,
    whsx_total_rows: finalWhsx.length,
    whsx_pos_rows: pos.length,
    whsx_neg_rows: neg.length,
    whsx_sum_pos: sumPos,
    whsx_sum_neg: sumNeg,
    whsx_net: net,
  }, null, 2));
}

main().catch((err) => {
  console.error('\n[FATAL]', err);
  process.exit(1);
});
