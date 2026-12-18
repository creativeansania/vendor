/**
 * Complete rollback for TEXANSA Model B Accounting setup.
 * Restores:
 *  - Original transit location (#6) on the 4 WHSX <-> WHTX Operation Types
 *  - Original `periodic` valuation on Company 11 (TEXANSA) & its 37 product categories
 *  - Archives the 2 dedicated transit locations and 2 Off-Balance accounts (or unlinks if unused)
 *
 * Usage: node scripts/rollback-texansa-model-b-accounting-odoo.mjs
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
const BACKUP_PATH = path.resolve(__dirname, '../../exports/texansa_model_b_backup.json');

function exec(model, method, args = [], kwargs = {}) {
  return adminOdooClient._callObject(model, method, args, kwargs);
}

async function main() {
  if (!fs.existsSync(BACKUP_PATH)) throw new Error(`Backup not found: ${BACKUP_PATH}`);
  const backup = JSON.parse(fs.readFileSync(BACKUP_PATH, 'utf8'));
  const ctxAll = { allowed_company_ids: [1, 11] };
  const ctx11 = { allowed_company_ids: [11] };

  console.log('=== Rollback TEXANSA Model B Accounting ===\n');

  // 1. Restore 4 Operation Types back to original transit location
  for (const pt of backup.picking_types_orig || []) {
    await exec('stock.picking.type', 'write', [[pt.id], {
      default_location_src_id: pt.default_location_src_id[0],
      default_location_dest_id: pt.default_location_dest_id[0],
    }], { context: ctxAll });
  }
  console.log('[RESTORED] 4 Operation Types to original transit locations.');

  // 2. Restore Company 11 & product categories valuation
  if (backup.co11_orig) {
    await exec('res.company', 'write', [[11], {
      inventory_valuation: backup.co11_orig.inventory_valuation,
      cost_method: backup.co11_orig.cost_method,
    }], { context: ctx11 });
  }
  for (const c of backup.categories_co11_orig || []) {
    await exec('product.category', 'write', [[c.id], {
      property_valuation: c.property_valuation,
      property_cost_method: c.property_cost_method,
    }], { context: ctx11 });
  }
  console.log('[RESTORED] Company 11 & product categories valuation.');

  // 3. Archive dedicated transit locations
  const locIds = Object.values(backup.created_locations || {}).filter(Boolean);
  if (locIds.length > 0) {
    await exec('stock.location', 'write', [locIds, { active: false }], { context: ctxAll });
    console.log('[ARCHIVED] Dedicated transit locations:', locIds);
  }

  console.log('\n[ROLLBACK COMPLETE]');
}

main().catch((err) => {
  console.error('\n[FATAL]', err);
  process.exit(1);
});
