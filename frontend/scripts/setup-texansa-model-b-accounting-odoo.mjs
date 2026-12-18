/**
 * Idempotent installer for TEXANSA Model B Accounting (0 LoC in Odoo, 0 Invoice/Bill in both companies):
 *  1. Save pre-change backup snapshot to `exports/texansa_model_b_backup.json`
 *  2. Create / ensure 2 Off-Balance Sheet transit accounts:
 *     - Company 1  (PT. KSS):  code `1199`, name `Transit Antar-Entitas (TEXANSA)`, type `off_balance`
 *     - Company 11 (TEXANSA):  code `2199`, name `Transit Antar-Entitas (PT. KSS)`, type `off_balance`
 *  3. Create / ensure 2 DEDICATED Transit Locations (leaving loc #6 untouched for Depo & Ansania Online!):
 *     - `Virtual Locations/Transit Susantex -> TEXANSA` (company 1,  valuation_account_id = 1199)
 *     - `Virtual Locations/Transit TEXANSA <- Susantex` (company 11, valuation_account_id = 2199)
 *  4. Re-point ONLY the 4 WHSX <-> WHTX Operation Types (#1314 KTX, #1315 RTX, #1312 TSX, #1313 RSX)
 *     to those 2 dedicated transit locations
 *  5. Activate Automated (`real_time`) + `standard` Costing EXCLUSIVELY on Company 11 (TEXANSA)
 *     and all 37 product categories under Company 11 context (zero impact on PT. KSS / Depo / Online)
 *
 * Usage: node scripts/setup-texansa-model-b-accounting-odoo.mjs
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
const PT_KTX = 1314; // GUDANG SUSANTEX: Kirim ke TEXANSA
const PT_RTX = 1315; // GUDANG SUSANTEX: Terima Retur dari TEXANSA
const PT_TSX = 1312; // TEXANSA: Terima dari Susantex
const PT_RSX = 1313; // TEXANSA: Retur ke Susantex
const BACKUP_PATH = path.resolve(__dirname, '../../exports/texansa_model_b_backup.json');

function exec(model, method, args = [], kwargs = {}) {
  return adminOdooClient._callObject(model, method, args, kwargs);
}

async function ensureOffBalanceAccount({ code, name, companyId }) {
  const ctx = { allowed_company_ids: [companyId] };
  const existing = await exec('account.account', 'search_read', [[
    ['code', '=', code],
    ['company_ids', 'in', [companyId]],
  ]], { fields: ['id', 'code', 'name', 'account_type'], context: ctx });

  if (existing.length > 0) {
    await exec('account.account', 'write', [[existing[0].id], {
      name,
      account_type: 'off_balance',
    }], { context: ctx });
    console.log(`[UPDATED] Account #${existing[0].id} (co ${companyId}): ${code} ${name} [off_balance]`);
    return existing[0].id;
  }

  const id = await exec('account.account', 'create', [{
    code,
    name,
    account_type: 'off_balance',
    company_ids: [[6, 0, [companyId]]],
  }], { context: ctx });
  console.log(`[CREATED] Account #${id} (co ${companyId}): ${code} ${name} [off_balance]`);
  return id;
}

async function ensureTransitLocation({ name, parentLocId, companyId, valuationAccountId }) {
  const ctx = { allowed_company_ids: [companyId] };
  const existing = await exec('stock.location', 'search_read', [[
    ['name', '=', name],
    ['location_id', '=', parentLocId],
    ['company_id', '=', companyId],
  ]], { fields: ['id', 'complete_name', 'valuation_account_id'], context: { ...ctx, active_test: false } });

  const vals = {
    name,
    location_id: parentLocId,
    usage: 'transit',
    company_id: companyId,
    valuation_account_id: valuationAccountId,
    active: true,
  };

  if (existing.length > 0) {
    await exec('stock.location', 'write', [[existing[0].id], vals], { context: ctx });
    console.log(`[UPDATED] Transit Location #${existing[0].id} (co ${companyId}): ${name} -> val_acc #${valuationAccountId}`);
    return existing[0].id;
  }

  const id = await exec('stock.location', 'create', [vals], { context: ctx });
  console.log(`[CREATED] Transit Location #${id} (co ${companyId}): ${name} -> val_acc #${valuationAccountId}`);
  return id;
}

async function main() {
  console.log('=== Setup TEXANSA Model B Accounting (Off-Balance 1199/2199 + Dedicated Transit + Automated TEXANSA) ===\n');
  const ctx1 = { allowed_company_ids: [COMPANY_KSS] };
  const ctx11 = { allowed_company_ids: [COMPANY_TEXANSA] };
  const ctxAll = { allowed_company_ids: [COMPANY_KSS, COMPANY_TEXANSA] };

  // Find parent of Virtual Locations/Inter-company transit (#6)
  const loc6 = (await exec('stock.location', 'search_read', [[['id', '=', 6]]], {
    fields: ['id', 'location_id', 'complete_name'],
    context: ctxAll,
  }))[0];
  const virtualParentId = loc6.location_id[0];

  // 1. Preserve original backup snapshot
  let backup;
  if (fs.existsSync(BACKUP_PATH)) {
    backup = JSON.parse(fs.readFileSync(BACKUP_PATH, 'utf8'));
    console.log(`[OK] Preserving existing backup at ${BACKUP_PATH}`);
  } else {
    fs.mkdirSync(path.dirname(BACKUP_PATH), { recursive: true });
    const origPts = await exec('stock.picking.type', 'search_read', [[['id', 'in', [PT_KTX, PT_RTX, PT_TSX, PT_RSX]]]], {
      fields: ['id', 'name', 'default_location_src_id', 'default_location_dest_id'],
      context: ctxAll,
    });
    const origCo11 = (await exec('res.company', 'search_read', [[['id', '=', COMPANY_TEXANSA]]], {
      fields: ['id', 'name', 'inventory_valuation', 'cost_method'],
    }))[0];
    const origCats11 = await exec('product.category', 'search_read', [[]], {
      fields: ['id', 'complete_name', 'property_valuation', 'property_cost_method'],
      context: ctx11,
    });
    backup = {
      created_at: new Date().toISOString(),
      picking_types_orig: origPts,
      co11_orig: origCo11,
      categories_co11_orig: origCats11,
      created_accounts: {},
      created_locations: {},
    };
    fs.writeFileSync(BACKUP_PATH, JSON.stringify(backup, null, 2), 'utf8');
    console.log(`[SAVED] Pre-change backup written to ${BACKUP_PATH}`);
  }

  // 2. Create / ensure 1199 (PT. KSS) & 2199 (TEXANSA) Off-Balance Sheet accounts
  const acc1199Id = await ensureOffBalanceAccount({
    code: '1199',
    name: 'Transit Antar-Entitas (TEXANSA)',
    companyId: COMPANY_KSS,
  });
  const acc2199Id = await ensureOffBalanceAccount({
    code: '2199',
    name: 'Transit Antar-Entitas (PT. KSS)',
    companyId: COMPANY_TEXANSA,
  });
  backup.created_accounts = { acc_1199_kss: acc1199Id, acc_2199_texansa: acc2199Id };

  // 3. Create / ensure 2 Dedicated Transit Locations (leaving loc #6 untouched!)
  const locTransitKssId = await ensureTransitLocation({
    name: 'Transit Susantex -> TEXANSA',
    parentLocId: virtualParentId,
    companyId: COMPANY_KSS,
    valuationAccountId: acc1199Id,
  });
  const locTransitTexId = await ensureTransitLocation({
    name: 'Transit TEXANSA <- Susantex',
    parentLocId: virtualParentId,
    companyId: COMPANY_TEXANSA,
    valuationAccountId: acc2199Id,
  });
  backup.created_locations = { transit_kss: locTransitKssId, transit_texansa: locTransitTexId };

  // 4. Re-point ONLY the 4 WHSX <-> WHTX Operation Types to the 2 dedicated transit locations
  await exec('stock.picking.type', 'write', [[PT_KTX], { default_location_dest_id: locTransitKssId }], { context: ctx1 });
  await exec('stock.picking.type', 'write', [[PT_RTX], { default_location_src_id: locTransitKssId }], { context: ctx1 });
  await exec('stock.picking.type', 'write', [[PT_TSX], { default_location_src_id: locTransitTexId }], { context: ctx11 });
  await exec('stock.picking.type', 'write', [[PT_RSX], { default_location_dest_id: locTransitTexId }], { context: ctx11 });
  console.log(`[UPDATED] 4 Operation Types re-pointed: KTX/RTX -> Loc #${locTransitKssId} (1199) | TSX/RSX -> Loc #${locTransitTexId} (2199)`);

  // 5. Activate Automated (`real_time`) + `standard` Costing EXCLUSIVELY on Company 11 (TEXANSA)
  await exec('res.company', 'write', [[COMPANY_TEXANSA], {
    inventory_valuation: 'real_time',
    cost_method: 'standard',
  }], { context: ctx11 });

  const allCatIds = await exec('product.category', 'search', [[]], { context: ctx11 });
  await exec('product.category', 'write', [allCatIds, {
    property_valuation: 'real_time',
    property_cost_method: 'standard',
  }], { context: ctx11 });
  console.log(`[UPDATED] Company 11 (TEXANSA) + ${allCatIds.length} product categories -> Automated (real_time) + Standard Price`);

  backup.last_applied_at = new Date().toISOString();
  fs.writeFileSync(BACKUP_PATH, JSON.stringify(backup, null, 2), 'utf8');
  console.log(`\n[DONE] Model B Accounting setup complete! Backup updated at ${BACKUP_PATH}`);
}

main().catch((err) => {
  console.error('\n[FATAL]', err);
  process.exit(1);
});
