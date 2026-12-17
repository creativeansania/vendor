/**
 * Idempotent setup for ANSATEX (KSS RETAIL STORE) + Inter-Company Semi-Auto Webhook (0 LoC in Odoo)
 * + Redirect WHSX/IN/00034 (P01053) to GUDANG GEDEBAGE (Opsi A).
 *
 * Actions:
 *  1. Save pre-change backup manifest to `exports/ansatex_setup_backup.json`
 *  2. Rename Warehouse #83 (`Gudang Utama` / `WHKSS`) -> `ANSATEX` (`ANSX`) in company 11 (KSS RETAIL STORE)
 *     and disable `intercompany_generate_bills_refund` on company 11 (murni pindah stok)
 *  3. Create / ensure 4 Inter-Company Transit Operation Types using `Virtual Locations/Inter-company transit` (ID 6):
 *     - PT. KSS (WH 1, Gedebage): `Kirim ke ANSATEX` (KANS, outgoing) & `Terima Retur dari ANSATEX` (RANS, incoming)
 *     - KSS RETAIL STORE (WH 83, ANSATEX): `Terima dari Gedebage` (TGB, incoming) & `Retur ke Gedebage` (RGB, outgoing)
 *  4. Create / ensure 2 Odoo Webhook Automations (`state='webhook'`, 0 LoC!) pointing to Vercel `/api/webhooks/odoo/intercompany-ansatex`
 *  5. Grant Multi-Company access (`[1, 11]`) to `Warehouse` (ID 11) and `Merchandising` (ID 10)
 *  6. Redirect Open Picking #60905 (`WHSX/IN/00034`, PO `P01053`) to `GUDANG GEDEBAGE: Receipts` (`WHGB/Stock`)
 *
 * Usage: node scripts/setup-ansatex-intercompany-odoo.mjs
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
const WH_GEDEBAGE_ID = 1;
const WH_ANSATEX_ID = 83;
const TRANSIT_LOC_ID = 6; // Virtual Locations/Inter-company transit
const OPEN_PICKING_ID = 60905; // WHSX/IN/00034 (PO P01053)
const BACKUP_PATH = path.resolve(__dirname, '../../exports/ansatex_setup_backup.json');

const BASE_WEBHOOK_URL = 'https://vendor-sandy-eight.vercel.app/api/webhooks/odoo/intercompany-ansatex';
const WEBHOOK_SECRET = (process.env.ODOO_WEBHOOK_SECRET || '').trim();
const WEBHOOK_URL = WEBHOOK_SECRET
  ? `${BASE_WEBHOOK_URL}?secret=${encodeURIComponent(WEBHOOK_SECRET)}`
  : BASE_WEBHOOK_URL;

function exec(model, method, args = [], kwargs = {}) {
  return adminOdooClient._callObject(model, method, args, kwargs);
}

async function ensureSequence({ name, code, prefix, companyId }) {
  const ctx = { allowed_company_ids: [companyId, COMPANY_KSS, COMPANY_RETAIL] };
  const existing = await exec('ir.sequence', 'search_read', [[
    ['code', '=', code],
    ['company_id', '=', companyId],
  ]], { fields: ['id', 'name', 'prefix'], context: ctx });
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
  const ctx = { allowed_company_ids: [companyId, COMPANY_KSS, COMPANY_RETAIL] };
  const existing = await exec('stock.picking.type', 'search_read', [[
    ['sequence_code', '=', sequenceCode],
    ['warehouse_id', '=', warehouseId],
    ['company_id', '=', companyId],
  ]], { fields: ['id', 'name', 'sequence_id'], context: { ...ctx, active_test: false } });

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

  if (existing.length > 0) {
    await exec('stock.picking.type', 'write', [[existing[0].id], vals], { context: ctx });
    console.log(`[UPDATED] Operation Type #${existing[0].id}: ${name} (${sequenceCode})`);
    return { id: existing[0].id, seqId };
  }

  const id = await exec('stock.picking.type', 'create', [vals], { context: ctx });
  console.log(`[CREATED] Operation Type #${id}: ${name} (${sequenceCode})`);
  return { id, seqId };
}

async function upsertWebhookAutomation({ name, modelId, triggerFieldId, filterDomain, webhookFieldIds }) {
  const existing = await exec('base.automation', 'search_read', [[['name', '=', name]]], {
    fields: ['id', 'action_server_ids'],
  });
  let autoId;
  let actionId;

  const autoVals = {
    name,
    model_id: modelId,
    trigger: 'on_create_or_write',
    trigger_field_ids: [[6, 0, [triggerFieldId]]],
    filter_domain: filterDomain,
    active: true,
  };

  if (existing.length > 0) {
    autoId = existing[0].id;
    await exec('base.automation', 'write', [[autoId], autoVals]);
    if (existing[0].action_server_ids?.length > 0) {
      actionId = existing[0].action_server_ids[0];
      await exec('ir.actions.server', 'write', [[actionId], {
        name: `${name} (Webhook)`,
        model_id: modelId,
        state: 'webhook',
        webhook_url: WEBHOOK_URL,
        webhook_field_ids: [[6, 0, webhookFieldIds]],
      }]);
    } else {
      actionId = await exec('ir.actions.server', 'create', [{
        name: `${name} (Webhook)`,
        model_id: modelId,
        state: 'webhook',
        webhook_url: WEBHOOK_URL,
        webhook_field_ids: [[6, 0, webhookFieldIds]],
        base_automation_id: autoId,
      }]);
    }
    console.log(`[UPDATED] Webhook Automation #${autoId} (Action #${actionId}): ${name}`);
  } else {
    autoId = await exec('base.automation', 'create', [autoVals]);
    actionId = await exec('ir.actions.server', 'create', [{
      name: `${name} (Webhook)`,
      model_id: modelId,
      state: 'webhook',
      webhook_url: WEBHOOK_URL,
      webhook_field_ids: [[6, 0, webhookFieldIds]],
      base_automation_id: autoId,
    }]);
    console.log(`[CREATED] Webhook Automation #${autoId} (Action #${actionId}): ${name}`);
  }
  return { autoId, actionId };
}

async function main() {
  console.log('=== Setup ANSATEX (KSS RETAIL STORE) + Inter-Company Semi-Auto Webhook ===\n');
  const allCtx = { allowed_company_ids: [COMPANY_KSS, COMPANY_RETAIL] };

  // Fetch key warehouse locations
  const whGedebage = (await exec('stock.warehouse', 'search_read', [[['id', '=', WH_GEDEBAGE_ID]]], {
    fields: ['id', 'name', 'code', 'lot_stock_id', 'in_type_id'],
    context: allCtx,
  }))[0];
  const whAnsatexOrig = (await exec('stock.warehouse', 'search_read', [[['id', '=', WH_ANSATEX_ID]]], {
    fields: ['id', 'name', 'code', 'lot_stock_id', 'view_location_id'],
    context: allCtx,
  }))[0];

  const WHGB_STOCK_LOC_ID = whGedebage.lot_stock_id[0];
  const WHGB_RECEIPT_TYPE_ID = whGedebage.in_type_id[0];
  const ANSX_STOCK_LOC_ID = whAnsatexOrig.lot_stock_id[0];
  const ANSX_VIEW_LOC_ID = whAnsatexOrig.view_location_id[0];

  // 1. Preserve original backup snapshot
  let backup;
  if (fs.existsSync(BACKUP_PATH)) {
    backup = JSON.parse(fs.readFileSync(BACKUP_PATH, 'utf8'));
    console.log(`[OK] Preserving existing backup snapshot at ${BACKUP_PATH}`);
  } else {
    fs.mkdirSync(path.dirname(BACKUP_PATH), { recursive: true });
    const origUsers = await exec('res.users', 'search_read', [[['id', 'in', [10, 11]]]], {
      fields: ['id', 'name', 'company_id', 'company_ids', 'group_ids'],
    });
    const origPicking = await exec('stock.picking', 'search_read', [[['id', '=', OPEN_PICKING_ID]]], {
      fields: ['id', 'name', 'picking_type_id', 'location_dest_id', 'origin', 'move_ids'],
      context: allCtx,
    });
    const origPo = origPicking[0]?.origin
      ? await exec('purchase.order', 'search_read', [[['name', '=', origPicking[0].origin]]], {
          fields: ['id', 'name', 'picking_type_id'],
          context: allCtx,
        })
      : [];
    const origCo11 = await exec('res.company', 'search_read', [[['id', '=', COMPANY_RETAIL]]], {
      fields: ['id', 'name', 'intercompany_generate_bills_refund', 'intercompany_generate_purchase_orders'],
    });

    backup = {
      created_at: new Date().toISOString(),
      wh83_orig: whAnsatexOrig,
      co11_orig: origCo11[0] || null,
      users_orig: origUsers,
      picking_60905_orig: origPicking[0] || null,
      po_orig: origPo[0] || null,
      created_picking_types: [],
      created_automations: [],
    };
    fs.writeFileSync(BACKUP_PATH, JSON.stringify(backup, null, 2), 'utf8');
    console.log(`[SAVED] Backup manifest written to ${BACKUP_PATH}`);
  }

  // 2. Rename Warehouse #83 -> ANSATEX (ANSX) & update view location name
  await exec('stock.warehouse', 'write', [[WH_ANSATEX_ID], {
    name: 'ANSATEX',
    code: 'ANSX',
  }], { context: { allowed_company_ids: [COMPANY_RETAIL] } });
  await exec('stock.location', 'write', [[ANSX_VIEW_LOC_ID], { name: 'ANSX' }], {
    context: { allowed_company_ids: [COMPANY_RETAIL] },
  });
  console.log(`[UPDATED] Warehouse #${WH_ANSATEX_ID} renamed -> ANSATEX (ANSX), Stock Loc #${ANSX_STOCK_LOC_ID}`);

  // Update Company 11 inter-company billing flag -> false (murni pindah stok)
  await exec('res.company', 'write', [[COMPANY_RETAIL], {
    intercompany_generate_bills_refund: false,
  }]);
  console.log('[UPDATED] KSS RETAIL STORE intercompany_generate_bills_refund = false');

  // 3. Create / ensure 4 Inter-Company Transit Operation Types
  const ptKans = await ensurePickingType({
    name: 'Kirim ke ANSATEX',
    sequenceCode: 'KANS',
    code: 'outgoing',
    warehouseId: WH_GEDEBAGE_ID,
    companyId: COMPANY_KSS,
    srcLocId: WHGB_STOCK_LOC_ID,
    destLocId: TRANSIT_LOC_ID,
    useCreateLots: false,
    useExistingLots: true,
    seqPrefix: 'WHGB/KANS/',
  });
  const ptRans = await ensurePickingType({
    name: 'Terima dari ANSATEX',
    sequenceCode: 'RANS',
    code: 'incoming',
    warehouseId: WH_GEDEBAGE_ID,
    companyId: COMPANY_KSS,
    srcLocId: TRANSIT_LOC_ID,
    destLocId: WHGB_STOCK_LOC_ID,
    useCreateLots: true,
    useExistingLots: true,
    seqPrefix: 'WHGB/RANS/',
  });
  const ptTgb = await ensurePickingType({
    name: 'Terima dari PT. KSS',
    sequenceCode: 'TGB',
    code: 'incoming',
    warehouseId: WH_ANSATEX_ID,
    companyId: COMPANY_RETAIL,
    srcLocId: TRANSIT_LOC_ID,
    destLocId: ANSX_STOCK_LOC_ID,
    useCreateLots: true,
    useExistingLots: true,
    seqPrefix: 'ANSX/TGB/',
  });
  const ptRgb = await ensurePickingType({
    name: 'Kirim ke PT. KSS / Pabrik',
    sequenceCode: 'RGB',
    code: 'outgoing',
    warehouseId: WH_ANSATEX_ID,
    companyId: COMPANY_RETAIL,
    srcLocId: ANSX_STOCK_LOC_ID,
    destLocId: TRANSIT_LOC_ID,
    useCreateLots: false,
    useExistingLots: true,
    seqPrefix: 'ANSX/RGB/',
  });

  backup.created_picking_types = [
    { key: 'KANS', ...ptKans },
    { key: 'RANS', ...ptRans },
    { key: 'TGB', ...ptTgb },
    { key: 'RGB', ...ptRgb },
  ];

  // 3b. Create / ensure Selection field `x_tujuan_gudang_kss` on stock.picking + inherited Form view (0 LoC!)
  const pickingModel = (await exec('ir.model', 'search_read', [[['model', '=', 'stock.picking']]], { fields: ['id'] }))[0];
  const kssWhs = await exec('stock.warehouse', 'search_read', [[
    ['company_id', '=', COMPANY_KSS],
    ['active', '=', true],
  ]], { fields: ['code', 'name'], order: 'code asc', context: { allowed_company_ids: [COMPANY_KSS] } });
  const whSelection = kssWhs
    .filter(w => /^(WH|PB)/i.test(w.code))
    .sort((a, b) => (a.code === 'WHGB' ? -1 : b.code === 'WHGB' ? 1 : a.name.localeCompare(b.name)))
    .map(w => [w.code, `${w.name} (${w.code})`]);
  const selectionStr = `[${whSelection.map(([k, v]) => `('${k}', '${v.replace(/'/g, "\\'")}')`).join(', ')}]`;

  const existingTujuanField = await exec('ir.model.fields', 'search_read', [[
    ['model_id', '=', pickingModel.id],
    ['name', '=', 'x_tujuan_gudang_kss'],
  ]], { fields: ['id'] });

  let tujuanFieldId;
  if (existingTujuanField.length > 0) {
    tujuanFieldId = existingTujuanField[0].id;
    await exec('ir.model.fields', 'write', [[tujuanFieldId], {
      field_description: 'Tujuan Gudang / Pabrik (PT. KSS)',
      selection: selectionStr,
    }]);
    console.log(`[UPDATED] Field stock.picking.x_tujuan_gudang_kss (#${tujuanFieldId}, ${whSelection.length} choices)`);
  } else {
    tujuanFieldId = await exec('ir.model.fields', 'create', [{
      model_id: pickingModel.id,
      name: 'x_tujuan_gudang_kss',
      field_description: 'Tujuan Gudang / Pabrik (PT. KSS)',
      ttype: 'selection',
      selection: selectionStr,
      state: 'manual',
    }]);
    console.log(`[CREATED] Field stock.picking.x_tujuan_gudang_kss (#${tujuanFieldId}, ${whSelection.length} choices)`);
  }

  // Inherited form view on stock.picking (base 1653) to show x_tujuan_gudang_kss ONLY on ANSATEX: Kirim ke PT. KSS / Pabrik
  const viewName = 'KSS ANSATEX: Tujuan Gudang / Pabrik PT. KSS on Picking Form';
  const viewArch = `
<data>
  <xpath expr="//field[@name='location_dest_id']" position="after">
    <field name="x_tujuan_gudang_kss" invisible="picking_type_id != ${ptRgb.id}" readonly="state in ['done', 'cancel']" placeholder="Default: GUDANG GEDEBAGE (WHGB)"/>
  </xpath>
</data>`.trim();
  const existingView = await exec('ir.ui.view', 'search_read', [[
    ['name', '=', viewName],
    ['model', '=', 'stock.picking'],
  ]], { fields: ['id'] });
  let tujuanViewId;
  if (existingView.length > 0) {
    tujuanViewId = existingView[0].id;
    await exec('ir.ui.view', 'write', [[tujuanViewId], {
      inherit_id: 1653,
      mode: 'extension',
      priority: 999,
      active: true,
      arch_db: viewArch,
    }]);
    console.log(`[UPDATED] View #${tujuanViewId}: ${viewName}`);
  } else {
    tujuanViewId = await exec('ir.ui.view', 'create', [{
      name: viewName,
      model: 'stock.picking',
      inherit_id: 1653,
      mode: 'extension',
      priority: 999,
      active: true,
      arch_db: viewArch,
    }]);
    console.log(`[CREATED] View #${tujuanViewId}: ${viewName}`);
  }
  backup.tujuan_field_id = tujuanFieldId;
  backup.tujuan_view_id = tujuanViewId;

  // 4. Create / ensure 2 Odoo Webhook Automations (0 LoC!)
  const pickingFields = await exec('ir.model.fields', 'search_read', [[
    ['model_id', '=', pickingModel.id],
    ['name', 'in', ['state', 'name', 'picking_type_id', 'company_id', 'x_tujuan_gudang_kss']],
  ]], { fields: ['id', 'name'] });
  const fieldByName = new Map(pickingFields.map(f => [f.name, f.id]));
  const stateFieldId = fieldByName.get('state');
  const webhookFieldIds = ['name', 'state', 'picking_type_id', 'company_id', 'x_tujuan_gudang_kss']
    .map(n => fieldByName.get(n))
    .filter(Boolean);

  const autoKans = await upsertWebhookAutomation({
    name: '[ANSATEX] Webhook Kirim Gedebage -> Auto Receipt ANSATEX',
    modelId: pickingModel.id,
    triggerFieldId: stateFieldId,
    filterDomain: `[('state', '=', 'done'), ('picking_type_id', '=', ${ptKans.id})]`,
    webhookFieldIds,
  });
  const autoRgb = await upsertWebhookAutomation({
    name: '[ANSATEX] Webhook Retur ANSATEX -> Auto Receipt Gedebage',
    modelId: pickingModel.id,
    triggerFieldId: stateFieldId,
    filterDomain: `[('state', '=', 'done'), ('picking_type_id', '=', ${ptRgb.id})]`,
    webhookFieldIds,
  });
  backup.created_automations = [autoKans, autoRgb];

  // 5. Grant Multi-Company [1, 11] access to Warehouse (11) & Merchandising (10)
  for (const uid of [10, 11]) {
    const u = (await exec('res.users', 'search_read', [[['id', '=', uid]]], {
      fields: ['id', 'name', 'company_ids', 'group_ids'],
    }))[0];
    const updates = {};
    if (!u.company_ids.includes(COMPANY_RETAIL)) {
      updates.company_ids = [[4, COMPANY_RETAIL]];
    }
    if (!u.group_ids.includes(5)) {
      updates.group_ids = [[4, 5]]; // Multi Companies
    }
    if (Object.keys(updates).length > 0) {
      await exec('res.users', 'write', [[uid], updates]);
      console.log(`[ACCESS] Granted KSS RETAIL STORE (11) + Multi Companies to [${uid}] ${u.name}`);
    } else {
      console.log(`[OK] [${uid}] ${u.name} already has KSS RETAIL STORE (11) + Multi Companies`);
    }
  }

  // 6. Opsi A: Redirect WHSX/IN/00034 (#60905, PO P01053) -> GUDANG GEDEBAGE: Receipts (WHGB/Stock)
  const p60905 = (await exec('stock.picking', 'search_read', [[['id', '=', OPEN_PICKING_ID]]], {
    fields: ['id', 'name', 'state', 'picking_type_id', 'location_dest_id', 'origin', 'move_ids', 'move_line_ids'],
    context: allCtx,
  }))[0];

  if (p60905 && !['done', 'cancel'].includes(p60905.state)) {
    if (p60905.location_dest_id?.[0] !== WHGB_STOCK_LOC_ID || p60905.picking_type_id?.[0] !== WHGB_RECEIPT_TYPE_ID) {
      await exec('stock.picking', 'write', [[OPEN_PICKING_ID], {
        picking_type_id: WHGB_RECEIPT_TYPE_ID,
        location_dest_id: WHGB_STOCK_LOC_ID,
      }], { context: { allowed_company_ids: [COMPANY_KSS] } });

      if (p60905.move_ids?.length > 0) {
        await exec('stock.move', 'write', [p60905.move_ids, {
          location_dest_id: WHGB_STOCK_LOC_ID,
        }], { context: { allowed_company_ids: [COMPANY_KSS] } });
      }
      if (p60905.move_line_ids?.length > 0) {
        await exec('stock.move.line', 'write', [p60905.move_line_ids, {
          location_dest_id: WHGB_STOCK_LOC_ID,
        }], { context: { allowed_company_ids: [COMPANY_KSS] } });
      }

      // Also update PO P01053 picking_type_id so any future backorder lands in Gedebage
      if (p60905.origin) {
        const pos = await exec('purchase.order', 'search', [[['name', '=', p60905.origin]]], {
          context: { allowed_company_ids: [COMPANY_KSS] },
        });
        if (pos.length > 0) {
          await exec('purchase.order', 'write', [pos, { picking_type_id: WHGB_RECEIPT_TYPE_ID }], {
            context: { allowed_company_ids: [COMPANY_KSS] },
          });
        }
      }

      await exec('stock.picking', 'message_post', [[OPEN_PICKING_ID]], {
        body: '<p><b>[Migrasi WHSX → ANSATEX]</b> Tujuan penerimaan dialihkan dari <b>WHSX/Stock</b> ke <b>WHGB/Stock (GUDANG GEDEBAGE)</b> karena Gudang Susantex (WHSX) dipindahkan ke ANSATEX (KSS RETAIL STORE). Setelah barang tiba &amp; diterima di Gedebage, silakan kirim ke ANSATEX lewat operasi <b>Kirim ke ANSATEX</b>.</p>',
        message_type: 'comment',
        subtype_xmlid: 'mail.mt_note',
        context: { allowed_company_ids: [COMPANY_KSS] },
      });
      console.log(`[REDIRECTED] Picking #${OPEN_PICKING_ID} (${p60905.name}, PO ${p60905.origin}) -> GUDANG GEDEBAGE (WHGB/Stock)`);
    } else {
      console.log(`[OK] Picking #${OPEN_PICKING_ID} already points to GUDANG GEDEBAGE (WHGB/Stock)`);
    }
  }

  backup.last_applied_at = new Date().toISOString();
  fs.writeFileSync(BACKUP_PATH, JSON.stringify(backup, null, 2), 'utf8');
  console.log(`\n[DONE] Setup complete! Backup updated at ${BACKUP_PATH}`);
}

main().catch((err) => {
  console.error('\n[FATAL]', err);
  process.exit(1);
});
