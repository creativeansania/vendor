/**
 * Rollback script for ANSATEX setup (reverts Warehouse #83 name, archives/deletes 4 transit
 * Operation Types & 2 webhook automations, reverts Warehouse & Merchandising company_ids,
 * restores WHSX/IN/00034 back to WHSX, and unarchives Warehouse #23 if needed).
 *
 * Note: For stock migration rollback, use `exports/whsx_migration_snapshot.json` if ever required.
 *
 * Usage: node scripts/rollback-ansatex-migration-odoo.mjs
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
const BACKUP_PATH = path.resolve(__dirname, '../../exports/ansatex_setup_backup.json');
const SNAPSHOT_PATH = path.resolve(__dirname, '../../exports/whsx_migration_snapshot.json');

function exec(model, method, args = [], kwargs = {}) {
  return adminOdooClient._callObject(model, method, args, kwargs);
}

async function main() {
  if (!fs.existsSync(BACKUP_PATH)) throw new Error(`Backup not found: ${BACKUP_PATH}`);
  const backup = JSON.parse(fs.readFileSync(BACKUP_PATH, 'utf8'));
  const allCtx = { allowed_company_ids: [1, 11] };

  console.log('=== Rollback ANSATEX Inter-Company Setup ===\n');

  // 1. Delete 2 webhook automations
  for (const a of backup.created_automations || []) {
    if (a.autoId) {
      const ex = await exec('base.automation', 'search', [[['id', '=', a.autoId]]]);
      if (ex.length) await exec('base.automation', 'unlink', [ex]);
    }
    if (a.actionId) {
      const ex = await exec('ir.actions.server', 'search', [[['id', '=', a.actionId]]]);
      if (ex.length) await exec('ir.actions.server', 'unlink', [ex]);
    }
  }
  console.log('[OK] Removed webhook automations.');

  // 1b. Remove custom x_tujuan_gudang_kss view & field if created
  if (backup.tujuan_view_id) {
    const ex = await exec('ir.ui.view', 'search', [[['id', '=', backup.tujuan_view_id]]]);
    if (ex.length) await exec('ir.ui.view', 'unlink', [ex]);
  }
  if (backup.tujuan_field_id) {
    const ex = await exec('ir.model.fields', 'search', [[['id', '=', backup.tujuan_field_id]]]);
    if (ex.length) await exec('ir.model.fields', 'unlink', [ex]);
  }

  // 2. Archive/delete 4 transit operation types
  for (const pt of backup.created_picking_types || []) {
    if (pt.id) {
      await exec('stock.picking.type', 'write', [[pt.id], { active: false }], { context: allCtx });
    }
  }
  console.log('[OK] Archived 4 transit operation types.');

  // 3. Restore Warehouse #83 & Company #11
  if (backup.wh83_orig) {
    await exec('stock.warehouse', 'write', [[83], {
      name: backup.wh83_orig.name,
      code: backup.wh83_orig.code,
    }], { context: { allowed_company_ids: [11] } });
    if (backup.wh83_orig.view_location_id) {
      await exec('stock.location', 'write', [[backup.wh83_orig.view_location_id[0]], { name: backup.wh83_orig.code }], {
        context: { allowed_company_ids: [11] },
      });
    }
  }
  if (backup.co11_orig) {
    await exec('res.company', 'write', [[11], {
      intercompany_generate_bills_refund: backup.co11_orig.intercompany_generate_bills_refund,
    }]);
  }
  console.log('[OK] Restored Warehouse #83 & Company #11.');

  // 4. Restore Warehouse (11) & Merchandising (10) company_ids
  for (const u of backup.users_orig || []) {
    await exec('res.users', 'write', [[u.id], {
      company_ids: [[6, 0, u.company_ids]],
      group_ids: [[6, 0, u.group_ids]],
    }]);
  }
  console.log('[OK] Restored Warehouse & Merchandising company access.');

  // 5. Unarchive Warehouse #23 (GUDANG SUSANTEX) & its original active operation types
  await exec('stock.warehouse', 'write', [[23], { active: true }], { context: { allowed_company_ids: [1] } });
  if (fs.existsSync(SNAPSHOT_PATH)) {
    const snap = JSON.parse(fs.readFileSync(SNAPSHOT_PATH, 'utf8'));
    const origActivePts = (snap.whsx_picking_types_orig || []).filter(p => p.active).map(p => p.id);
    if (origActivePts.length > 0) {
      await exec('stock.picking.type', 'write', [origActivePts, { active: true }], { context: { allowed_company_ids: [1] } });
    }
  }
  console.log('[OK] Unarchived Warehouse #23 (GUDANG SUSANTEX).');

  // 6. Restore Picking #60905 & PO P01053 if still open
  if (backup.picking_60905_orig) {
    const cur = (await exec('stock.picking', 'search_read', [[['id', '=', 60905]]], {
      fields: ['id', 'state', 'move_ids', 'move_line_ids'],
      context: { allowed_company_ids: [1] },
    }))[0];
    if (cur && !['done', 'cancel'].includes(cur.state)) {
      await exec('stock.picking', 'write', [[60905], {
        picking_type_id: backup.picking_60905_orig.picking_type_id[0],
        location_dest_id: backup.picking_60905_orig.location_dest_id[0],
      }], { context: { allowed_company_ids: [1] } });
      if (cur.move_ids?.length) {
        await exec('stock.move', 'write', [cur.move_ids, { location_dest_id: backup.picking_60905_orig.location_dest_id[0] }], {
          context: { allowed_company_ids: [1] },
        });
      }
    }
  }
  if (backup.po_orig) {
    await exec('purchase.order', 'write', [[backup.po_orig.id], {
      picking_type_id: backup.po_orig.picking_type_id[0],
    }], { context: { allowed_company_ids: [1] } });
  }
  console.log('[OK] Restored Picking #60905 & PO P01053.');
  console.log('\n[ROLLBACK CONFIG COMPLETE]');
}

main().catch((err) => {
  console.error('\n[FATAL]', err);
  process.exit(1);
});
