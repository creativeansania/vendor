/**
 * Idempotent setup for TEXANSA (Company #11, WH #83 WHTX) <-> GUDANG SUSANTEX (PT. KSS, WH #23 WHSX):
 *  1. Rename Company #11 -> TEXANSA & Warehouse #83 -> TEXANSA (WHTX, loc WHTX/Stock)
 *  2. Unarchive Warehouse #23 (GUDANG SUSANTEX / WHSX) & its original active Operation Types
 *  3. Restore Picking #60905 (P01053) back to GUDANG SUSANTEX: Receipts (WHSX/Stock)
 *  4. Remove custom `x_tujuan_gudang_kss` view (#4537) & field (#38470) from stock.picking
 *  5. Archive old Gedebage ANSATEX transit Operation Types (#1310 KANS, #1311 RANS)
 *  6. Create / ensure 4 Transit Operation Types ONLY between GUDANG SUSANTEX (WHSX) <-> TEXANSA (WHTX):
 *     - PT. KSS (WH #23, GUDANG SUSANTEX):
 *         * Kirim ke TEXANSA (KTX, outgoing: WHSX/Stock -> Inter-company transit)
 *         * Terima Retur dari TEXANSA (RTX, incoming: Inter-company transit -> WHSX/Stock)
 *     - TEXANSA (WH #83, TEXANSA):
 *         * Terima dari Susantex (TSX, incoming: Inter-company transit -> WHTX/Stock) [reuses #1312]
 *         * Retur ke Susantex (RSX, outgoing: WHTX/Stock -> Inter-company transit) [reuses #1313]
 *  7. Update Webhook Automations #78 & #79 (0 LoC!) pointing to `/api/webhooks/odoo/intercompany-texansa`
 *  8. Ensure Warehouse (#11) & Merchandising (#10) keep Multi-Company access [1, 11]
 *
 * Usage: node scripts/setup-texansa-susantex-odoo.mjs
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
const WH_SUSANTEX_ID = 23;
const WH_TEXANSA_ID = 83;
const WHSX_STOCK_LOC_ID = 188;
const WHSX_RECEIPT_TYPE_ID = 243;
const WHTX_VIEW_LOC_ID = 772;
const WHTX_STOCK_LOC_ID = 773;
const TRANSIT_LOC_ID = 6;
const PICKING_P01053_ID = 60905;

const SNAPSHOT_PATH = path.resolve(__dirname, '../../exports/whsx_migration_snapshot.json');
const BACKUP_PATH = path.resolve(__dirname, '../../exports/ansatex_setup_backup.json');

const BASE_WEBHOOK_URL = 'https://vendor-sandy-eight.vercel.app/api/webhooks/odoo/intercompany-texansa';
const WEBHOOK_SECRET = (process.env.ODOO_WEBHOOK_SECRET || '').trim();
const WEBHOOK_URL = WEBHOOK_SECRET
  ? `${BASE_WEBHOOK_URL}?secret=${encodeURIComponent(WEBHOOK_SECRET)}`
  : BASE_WEBHOOK_URL;

function exec(model, method, args = [], kwargs = {}) {
  return adminOdooClient._callObject(model, method, args, kwargs);
}

async function ensureSequence({ name, code, prefix, companyId }) {
  const ctx = { allowed_company_ids: [companyId, COMPANY_KSS, COMPANY_TEXANSA] };
  const existing = await exec('ir.sequence', 'search_read', [[
    ['code', '=', code],
    ['company_id', '=', companyId],
  ]], { fields: ['id'], context: ctx });
  if (existing.length > 0) {
    await exec('ir.sequence', 'write', [[existing[0].id], { name, prefix }], { context: ctx });
    return existing[0].id;
  }
  return exec('ir.sequence', 'create', [{
    name,
    code,
    prefix,
    padding: 5,
    company_id: companyId,
  }], { context: ctx });
}

async function ensurePickingType({
  existingId = null,
  name,
  sequenceCode,
  code,
  warehouseId,
  companyId,
  srcLocId,
  destLocId,
  useCreateLots,
  useExistingLots,
  seqPrefix,
}) {
  const ctx = { allowed_company_ids: [companyId, COMPANY_KSS, COMPANY_TEXANSA] };
  let targetId = existingId;

  if (!targetId) {
    const found = await exec('stock.picking.type', 'search_read', [[
      ['sequence_code', '=', sequenceCode],
      ['warehouse_id', '=', warehouseId],
      ['company_id', '=', companyId],
    ]], { fields: ['id'], context: { ...ctx, active_test: false } });
    if (found.length > 0) targetId = found[0].id;
  }

  const seqId = await ensureSequence({
    name: `${name} Sequence`,
    code: `stock.picking.${sequenceCode.toLowerCase()}.${warehouseId}`,
    prefix: seqPrefix,
    companyId,
  });

  const vals = {
    name,
    code,
    sequence_code: sequenceCode,
    sequence_id: seqId,
    warehouse_id: warehouseId,
    company_id: companyId,
    default_location_src_id: srcLocId,
    default_location_dest_id: destLocId,
    use_create_lots: useCreateLots,
    use_existing_lots: useExistingLots,
    active: true,
  };

  if (targetId) {
    await exec('stock.picking.type', 'write', [[targetId], vals], { context: ctx });
    console.log(`[UPDATED] Operation Type #${targetId}: ${name} (${sequenceCode})`);
    return { id: targetId, seqId };
  }

  const id = await exec('stock.picking.type', 'create', [vals], { context: ctx });
  console.log(`[CREATED] Operation Type #${id}: ${name} (${sequenceCode})`);
  return { id, seqId };
}

async function main() {
  console.log('=== Setup TEXANSA (WHTX) <-> GUDANG SUSANTEX (WHSX) Semi-Auto Webhook ===\n');
  const ctxKss = { allowed_company_ids: [COMPANY_KSS] };
  const ctxTex = { allowed_company_ids: [COMPANY_TEXANSA] };
  const ctxBoth = { allowed_company_ids: [COMPANY_KSS, COMPANY_TEXANSA] };

  // 1. Rename Company #11 -> TEXANSA & Warehouse #83 -> TEXANSA (WHTX)
  await exec('res.company', 'write', [[COMPANY_TEXANSA], {
    name: 'TEXANSA',
    intercompany_generate_bills_refund: false,
  }]);
  await exec('stock.warehouse', 'write', [[WH_TEXANSA_ID], {
    name: 'TEXANSA',
    code: 'WHTX',
  }], { context: ctxTex });
  await exec('stock.location', 'write', [[WHTX_VIEW_LOC_ID], { name: 'WHTX' }], { context: ctxTex });
  console.log('[UPDATED] Company #11 -> TEXANSA | Warehouse #83 -> TEXANSA (WHTX / WHTX/Stock)');

  // 2. Unarchive Warehouse #23 (GUDANG SUSANTEX / WHSX) & its original active Operation Types
  await exec('stock.warehouse', 'write', [[WH_SUSANTEX_ID], { active: true }], { context: ctxKss });
  if (fs.existsSync(SNAPSHOT_PATH)) {
    const snap = JSON.parse(fs.readFileSync(SNAPSHOT_PATH, 'utf8'));
    const origActivePts = (snap.whsx_picking_types_orig || []).filter(p => p.active).map(p => p.id);
    if (origActivePts.length > 0) {
      await exec('stock.picking.type', 'write', [origActivePts, { active: true }], { context: ctxKss });
      console.log(`[UNARCHIVED] Warehouse #23 (GUDANG SUSANTEX) + ${origActivePts.length} original Operation Types.`);
    }
  } else {
    console.log('[UNARCHIVED] Warehouse #23 (GUDANG SUSANTEX).');
  }

  // 3. Restore Picking #60905 (PO P01053) back to GUDANG SUSANTEX: Receipts (WHSX/Stock)
  const p60905 = (await exec('stock.picking', 'search_read', [[['id', '=', PICKING_P01053_ID]]], {
    fields: ['id', 'name', 'state', 'picking_type_id', 'location_dest_id', 'origin', 'move_ids', 'move_line_ids'],
    context: ctxKss,
  }))[0];
  if (p60905 && !['done', 'cancel'].includes(p60905.state)) {
    await exec('stock.picking', 'write', [[PICKING_P01053_ID], {
      picking_type_id: WHSX_RECEIPT_TYPE_ID,
      location_dest_id: WHSX_STOCK_LOC_ID,
    }], { context: ctxKss });
    if (p60905.move_ids?.length > 0) {
      await exec('stock.move', 'write', [p60905.move_ids, { location_dest_id: WHSX_STOCK_LOC_ID }], { context: ctxKss });
    }
    if (p60905.move_line_ids?.length > 0) {
      await exec('stock.move.line', 'write', [p60905.move_line_ids, { location_dest_id: WHSX_STOCK_LOC_ID }], { context: ctxKss });
    }
    if (p60905.origin) {
      const pos = await exec('purchase.order', 'search', [[['name', '=', p60905.origin]]], { context: ctxKss });
      if (pos.length > 0) {
        await exec('purchase.order', 'write', [pos, { picking_type_id: WHSX_RECEIPT_TYPE_ID }], { context: ctxKss });
      }
    }
    await exec('stock.picking', 'message_post', [[PICKING_P01053_ID]], {
      body: '<p><b>[Pemulihan WHSX]</b> Tujuan penerimaan PO <b>P01053</b> dikembalikan ke <b>WHSX/Stock (GUDANG SUSANTEX: Receipts)</b> karena Gudang Susantex tetap aktif.</p>',
      message_type: 'comment',
      subtype_xmlid: 'mail.mt_note',
      context: ctxKss,
    });
    console.log(`[RESTORED] Picking #${PICKING_P01053_ID} (PO ${p60905.origin}) -> GUDANG SUSANTEX: Receipts (WHSX/Stock)`);
  }

  // 4. Remove custom view (#4537) & field `x_tujuan_gudang_kss` (#38470) — no TEXANSA -> Pabrik!
  const oldViews = await exec('ir.ui.view', 'search', [[
    ['model', '=', 'stock.picking'],
    ['name', 'ilike', 'Tujuan Gudang / Pabrik'],
  ]]);
  if (oldViews.length > 0) {
    await exec('ir.ui.view', 'unlink', [oldViews]);
    console.log(`[DELETED] Custom view(s) ${JSON.stringify(oldViews)} (Tujuan Gudang / Pabrik)`);
  }
  const oldFields = await exec('ir.model.fields', 'search', [[
    ['model', '=', 'stock.picking'],
    ['name', '=', 'x_tujuan_gudang_kss'],
  ]]);
  if (oldFields.length > 0) {
    // Remove from webhook_field_ids on #1476 / #1477 first so unlink succeeds cleanly
    const pickingModel = (await exec('ir.model', 'search_read', [[['model', '=', 'stock.picking']]], { fields: ['id'] }))[0];
    const baseFields = await exec('ir.model.fields', 'search', [[
      ['model_id', '=', pickingModel.id],
      ['name', 'in', ['name', 'state', 'picking_type_id', 'company_id']],
    ]]);
    await exec('ir.actions.server', 'write', [[1476, 1477], { webhook_field_ids: [[6, 0, baseFields]] }]);
    await exec('ir.model.fields', 'unlink', [oldFields]);
    console.log(`[DELETED] Custom field(s) ${JSON.stringify(oldFields)} (x_tujuan_gudang_kss)`);
  }

  // 5. Archive old Gedebage ANSATEX transit Operation Types (#1310 KANS, #1311 RANS)
  const oldGedebagePts = await exec('stock.picking.type', 'search', [[
    ['id', 'in', [1310, 1311]],
    ['active', '=', true],
  ]], { context: ctxKss });
  if (oldGedebagePts.length > 0) {
    await exec('stock.picking.type', 'write', [oldGedebagePts, { active: false }], { context: ctxKss });
    console.log(`[ARCHIVED] Old Gedebage Operation Types ${JSON.stringify(oldGedebagePts)} (KANS, RANS).`);
  }

  // 6. Create / update ONLY 4 Transit Operation Types: GUDANG SUSANTEX (WHSX) <-> TEXANSA (WHTX)
  const ptKtx = await ensurePickingType({
    name: 'Kirim ke TEXANSA',
    sequenceCode: 'KTX',
    code: 'outgoing',
    warehouseId: WH_SUSANTEX_ID,
    companyId: COMPANY_KSS,
    srcLocId: WHSX_STOCK_LOC_ID,
    destLocId: TRANSIT_LOC_ID,
    useCreateLots: false,
    useExistingLots: true,
    seqPrefix: 'WHSX/KTX/',
  });
  const ptRtx = await ensurePickingType({
    name: 'Terima Retur dari TEXANSA',
    sequenceCode: 'RTX',
    code: 'incoming',
    warehouseId: WH_SUSANTEX_ID,
    companyId: COMPANY_KSS,
    srcLocId: TRANSIT_LOC_ID,
    destLocId: WHSX_STOCK_LOC_ID,
    useCreateLots: true,
    useExistingLots: true,
    seqPrefix: 'WHSX/RTX/',
  });
  const ptTsx = await ensurePickingType({
    existingId: 1312,
    name: 'Terima dari Susantex',
    sequenceCode: 'TSX',
    code: 'incoming',
    warehouseId: WH_TEXANSA_ID,
    companyId: COMPANY_TEXANSA,
    srcLocId: TRANSIT_LOC_ID,
    destLocId: WHTX_STOCK_LOC_ID,
    useCreateLots: true,
    useExistingLots: true,
    seqPrefix: 'WHTX/TSX/',
  });
  const ptRsx = await ensurePickingType({
    existingId: 1313,
    name: 'Retur ke Susantex',
    sequenceCode: 'RSX',
    code: 'outgoing',
    warehouseId: WH_TEXANSA_ID,
    companyId: COMPANY_TEXANSA,
    srcLocId: WHTX_STOCK_LOC_ID,
    destLocId: TRANSIT_LOC_ID,
    useCreateLots: false,
    useExistingLots: true,
    seqPrefix: 'WHTX/RSX/',
  });

  // 7. Update Webhook Automations #78 & #79 (0 LoC!) for WHSX <-> TEXANSA ONLY
  const pickingModel = (await exec('ir.model', 'search_read', [[['model', '=', 'stock.picking']]], { fields: ['id'] }))[0];
  const pickingFields = await exec('ir.model.fields', 'search_read', [[
    ['model_id', '=', pickingModel.id],
    ['name', 'in', ['state', 'name', 'picking_type_id', 'company_id']],
  ]], { fields: ['id', 'name'] });
  const fieldByName = new Map(pickingFields.map(f => [f.name, f.id]));
  const stateFieldId = fieldByName.get('state');
  const webhookFieldIds = ['name', 'state', 'picking_type_id', 'company_id'].map(n => fieldByName.get(n)).filter(Boolean);

  await exec('base.automation', 'write', [[78], {
    name: '[TEXANSA] Webhook Kirim Susantex -> Auto Receipt TEXANSA',
    trigger: 'on_create_or_write',
    trigger_field_ids: [[6, 0, [stateFieldId]]],
    filter_domain: `[('state', '=', 'done'), ('picking_type_id', '=', ${ptKtx.id})]`,
    active: true,
  }]);
  await exec('ir.actions.server', 'write', [[1476], {
    name: '[TEXANSA] Webhook Kirim Susantex -> Auto Receipt TEXANSA (Webhook)',
    state: 'webhook',
    webhook_url: WEBHOOK_URL,
    webhook_field_ids: [[6, 0, webhookFieldIds]],
  }]);

  await exec('base.automation', 'write', [[79], {
    name: '[TEXANSA] Webhook Retur TEXANSA -> Auto Receipt Susantex',
    trigger: 'on_create_or_write',
    trigger_field_ids: [[6, 0, [stateFieldId]]],
    filter_domain: `[('state', '=', 'done'), ('picking_type_id', '=', ${ptRsx.id})]`,
    active: true,
  }]);
  await exec('ir.actions.server', 'write', [[1477], {
    name: '[TEXANSA] Webhook Retur TEXANSA -> Auto Receipt Susantex (Webhook)',
    state: 'webhook',
    webhook_url: WEBHOOK_URL,
    webhook_field_ids: [[6, 0, webhookFieldIds]],
  }]);
  console.log(`[UPDATED] Webhook Automations #78 (KTX #${ptKtx.id}) & #79 (RSX #${ptRsx.id}) -> /api/webhooks/odoo/intercompany-texansa`);

  // 8. Verify Warehouse (#11) & Merchandising (#10) Multi-Company access [1, 11]
  for (const uid of [10, 11]) {
    const u = (await exec('res.users', 'search_read', [[['id', '=', uid]]], {
      fields: ['id', 'name', 'company_ids', 'group_ids'],
    }))[0];
    const updates = {};
    if (!u.company_ids.includes(COMPANY_TEXANSA)) updates.company_ids = [[4, COMPANY_TEXANSA]];
    if (!u.group_ids.includes(5)) updates.group_ids = [[4, 5]];
    if (Object.keys(updates).length > 0) await exec('res.users', 'write', [[uid], updates]);
    console.log(`[OK] [${uid}] ${u.name} has Multi-Company access [PT. KSS, TEXANSA]`);
  }

  // Update backup manifest
  if (fs.existsSync(BACKUP_PATH)) {
    const b = JSON.parse(fs.readFileSync(BACKUP_PATH, 'utf8'));
    b.texansa_picking_types = { KTX: ptKtx, RTX: ptRtx, TSX: ptTsx, RSX: ptRsx };
    b.tujuan_field_id = null;
    b.tujuan_view_id = null;
    b.last_applied_at = new Date().toISOString();
    fs.writeFileSync(BACKUP_PATH, JSON.stringify(b, null, 2), 'utf8');
  }
  console.log('\n[DONE] TEXANSA <-> GUDANG SUSANTEX setup complete!');
}

main().catch((err) => {
  console.error('\n[FATAL]', err);
  process.exit(1);
});
