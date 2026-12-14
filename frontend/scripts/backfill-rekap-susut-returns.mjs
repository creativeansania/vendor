/**
 * Backfills all Vendor WIP & Rekap Susut Vendor records affected by DONE fabric returns
 * (PC/SPB returns & SFP returns) so `kain_dari_gudang_qty`, `estimasi_dari_spb`,
 * `estimasi_spb_rekap`, and `persentase_susut` accurately subtract returned fabric!
 *
 * Usage: node scripts/backfill-rekap-susut-returns.mjs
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
const { syncWipFromPickings } = await import('../src/lib/services/wip/sync/singlePassCompute.js');
const { deriveSpkInduk, syncSpkIndukRecap } = await import('../src/lib/services/wip/sync/spkRecapSync.js');

async function main() {
  console.log('=== Backfill Rekap Susut Vendor for All Fabric & SFP Returns ===\n');
  await adminOdooClient.authenticate();

  // 1. Find all DONE PC/SPB/SFP return pickings across Odoo
  const returnPickings = await adminOdooClient._callObject('stock.picking', 'search_read', [
    [
      ['state', '=', 'done'],
      '|', '|',
      ['name', 'ilike', '/PC/'],
      ['name', 'ilike', '/SPB/'],
      ['name', 'ilike', '/SFP/'],
      '|',
      ['origin', 'ilike', 'Return of'],
      ['name', 'ilike', '/RETURN/']
    ]
  ], {
    fields: ['id', 'name', 'origin', 'x_studio_manufacturing_order', 'reference_ids', 'location_id', 'location_dest_id'],
    order: 'id desc',
    limit: 500
  });

  console.log(`Found ${returnPickings.length} DONE return pickings (PC/SPB/SFP).`);

  // 2. Resolve all affected MOs (direct MO link + via original picking name "Return of ...")
  const moIdSet = new Set();
  const origPickNames = new Set();
  const refIdSet = new Set();

  for (const r of returnPickings) {
    if (Array.isArray(r.x_studio_manufacturing_order) && r.x_studio_manufacturing_order[0]) {
      moIdSet.add(r.x_studio_manufacturing_order[0]);
    }
    for (const rid of r.reference_ids || []) refIdSet.add(rid);
    const m = String(r.origin || '').trim().match(/^Return of\s+(.+)$/i);
    if (m && m[1]) origPickNames.add(m[1].trim());
  }

  const allTransferIds = new Set(returnPickings.map((r) => r.id));

  if (origPickNames.size > 0) {
    const origPicks = await adminOdooClient._callObject('stock.picking', 'search_read', [
      [['name', 'in', [...origPickNames]]]
    ], { fields: ['id', 'name', 'x_studio_manufacturing_order', 'reference_ids'] });
    for (const p of origPicks || []) {
      allTransferIds.add(p.id);
      if (Array.isArray(p.x_studio_manufacturing_order) && p.x_studio_manufacturing_order[0]) {
        moIdSet.add(p.x_studio_manufacturing_order[0]);
      }
      for (const rid of p.reference_ids || []) refIdSet.add(rid);
    }
  }

  if (refIdSet.size > 0) {
    const refMos = await adminOdooClient._callObject('mrp.production', 'search_read', [
      [['reference_ids', 'in', [...refIdSet]]]
    ], { fields: ['id', 'name'] });
    for (const mo of refMos || []) moIdSet.add(mo.id);
  }

  // Also check stored WIP x_studio_daftar_transfer link
  if (allTransferIds.size > 0) {
    const linkedWips = await adminOdooClient._callObject('x_monitoring_wip_vendo', 'search_read', [
      [['x_studio_daftar_transfer', 'in', [...allTransferIds]]]
    ], { fields: ['x_studio_manufacturing_order'] });
    for (const w of linkedWips || []) {
      if (w.x_studio_manufacturing_order?.[0]) moIdSet.add(w.x_studio_manufacturing_order[0]);
    }
  }

  const allMoIds = [...moIdSet];
  console.log(`Resolved ${allMoIds.length} unique MOs linked to returns.`);

  if (allMoIds.length === 0) {
    console.log('Nothing to backfill.');
    return;
  }

  // 3. Find all WIP records in the SPK Induk families of these MOs
  const mos = await adminOdooClient._callObject('mrp.production', 'read', [allMoIds, ['id', 'name']]);
  const spkIndukSet = new Set(mos.map((m) => deriveSpkInduk(m.name)).filter(Boolean));
  console.log(`Affected SPK Induk families: ${spkIndukSet.size}`);

  const wipsToSync = [];
  for (const induk of spkIndukSet) {
    const rows = await adminOdooClient._callObject('x_monitoring_wip_vendo', 'search_read', [
      ['|', '|', ['x_studio_spk_induk', '=', induk], ['x_name', '=', induk], ['x_name', '=like', `${induk}-%`]]
    ], { fields: ['id', 'x_name', 'x_studio_manufacturing_order', 'x_studio_kain_dari_gudang_qty', 'x_studio_estimasi_dari_spb', 'x_studio_persentase_susut'] });
    for (const w of rows || []) {
      if (deriveSpkInduk(w.x_name) === induk && w.x_studio_manufacturing_order?.[0]) {
        wipsToSync.push({
          wipId: w.id,
          moId: w.x_studio_manufacturing_order[0],
          name: w.x_name,
          spkInduk: induk,
          oldKain: w.x_studio_kain_dari_gudang_qty,
          oldEst: w.x_studio_estimasi_dari_spb,
          oldSusut: w.x_studio_persentase_susut
        });
      }
    }
  }

  console.log(`Recomputing ${wipsToSync.length} WIP records across ${spkIndukSet.size} SPK families...\n`);

  let synced = 0;
  let failed = 0;
  for (const item of wipsToSync) {
    try {
      const res = await syncWipFromPickings(item.wipId, item.moId, { skipFamilyRecap: true });
      synced++;
      if (Math.abs((item.oldKain || 0) - (res.kainQty || 0)) > 0.01) {
        console.log(
          `  [UPDATED] ${item.name}: Kain ${item.oldKain} -> ${res.kainQty} | Est SPB ${item.oldEst} -> ${res.estimasiDariSpb}`
        );
      }
    } catch (err) {
      failed++;
      console.error(`  [FAIL] ${item.name} (WIP #${item.wipId}):`, err.message);
    }
  }

  console.log('\nRecalculating SPK Induk family recaps (% Susut)...');
  for (const induk of spkIndukSet) {
    try {
      const r = await syncSpkIndukRecap(induk);
      if (r) {
        console.log(`  [RECAP] ${induk}: Est=${r.totalEstimasiSpb}, Masuk=${r.totalQtySfp}, Susut=${r.persentaseSusut}%`);
      }
    } catch (err) {
      console.error(`  [RECAP FAIL] ${induk}:`, err.message);
    }
  }

  console.log(`\n=== BACKFILL COMPLETE: ${synced} WIP synced, ${failed} failed ===`);
}

main().catch((err) => {
  console.error('Backfill failed:', err);
  process.exit(1);
});
