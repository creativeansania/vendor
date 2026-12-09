/**
 * Installs idempotent Odoo Automation Rules (base.automation + webhook ir.actions.server)
 * strictly scoped to Company TEXANSA (#11) so Odoo pushes stock/transfer & pricelist
 * changes automatically into Supabase `pos_product_cache` and `pos_transfers`.
 *
 * Usage: node scripts/setup-pos-webhooks-odoo.mjs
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

const TEXANSA_COMPANY_ID = Number(process.env.ODOO_TEXANSA_COMPANY_ID || 11);
const BASE_URL = (process.env.POS_WEBHOOK_BASE_URL || 'https://vendor.kantiss.com').replace(/\/$/, '');
const SECRET_QS = process.env.ODOO_WEBHOOK_SECRET
  ? `&secret=${encodeURIComponent(process.env.ODOO_WEBHOOK_SECRET)}`
  : '';

async function exec(model, method, args = [], kwargs = {}) {
  return adminOdooClient._callObject(model, method, args, kwargs);
}

async function getModelId(modelName) {
  const rows = await exec('ir.model', 'search_read', [[['model', '=', modelName]]], {
    fields: ['id', 'name'],
    limit: 1
  });
  if (!rows.length) throw new Error(`Model ${modelName} not found in Odoo`);
  return rows[0].id;
}

async function getFieldIds(modelName, fieldNames) {
  const rows = await exec(
    'ir.model.fields',
    'search_read',
    [[['model', '=', modelName], ['name', 'in', fieldNames]]],
    { fields: ['id', 'name'] }
  );
  const map = new Map(rows.map((r) => [r.name, r.id]));
  return fieldNames.map((n) => map.get(n)).filter(Boolean);
}

async function upsertWebhookAutomation({
  name,
  modelName,
  filterDomain,
  triggerFieldNames,
  webhookFieldNames,
  webhookUrl
}) {
  const modelId = await getModelId(modelName);
  const triggerFieldIds = triggerFieldNames?.length
    ? await getFieldIds(modelName, triggerFieldNames)
    : [];
  const webhookFieldIds = webhookFieldNames?.length
    ? await getFieldIds(modelName, webhookFieldNames)
    : [];

  const existing = await exec('base.automation', 'search_read', [[['name', '=', name]]], {
    fields: ['id', 'action_server_ids'],
    limit: 1
  });

  if (existing.length > 0) {
    const autoId = existing[0].id;
    const actionIds = existing[0].action_server_ids || [];

    await exec('base.automation', 'write', [[autoId], {
      model_id: modelId,
      trigger: 'on_create_or_write',
      filter_domain: filterDomain,
      trigger_field_ids: [[6, 0, triggerFieldIds]],
      active: true
    }]);

    if (actionIds.length > 0) {
      await exec('ir.actions.server', 'write', [[actionIds[0]], {
        name,
        model_id: modelId,
        state: 'webhook',
        webhook_url: webhookUrl,
        webhook_field_ids: [[6, 0, webhookFieldIds]]
      }]);
    } else {
      await exec('ir.actions.server', 'create', [{
        name,
        model_id: modelId,
        state: 'webhook',
        base_automation_id: autoId,
        webhook_url: webhookUrl,
        webhook_field_ids: [[6, 0, webhookFieldIds]]
      }]);
    }

    console.log(`[UPDATED] Automation #${autoId}: ${name}`);
    console.log(`          URL: ${webhookUrl}`);
    return autoId;
  }

  const autoId = await exec('base.automation', 'create', [{
    name,
    model_id: modelId,
    trigger: 'on_create_or_write',
    filter_domain: filterDomain,
    trigger_field_ids: [[6, 0, triggerFieldIds]],
    active: true
  }]);

  const actionId = await exec('ir.actions.server', 'create', [{
    name,
    model_id: modelId,
    state: 'webhook',
    base_automation_id: autoId,
    webhook_url: webhookUrl,
    webhook_field_ids: [[6, 0, webhookFieldIds]]
  }]);

  console.log(`[CREATED] Automation #${autoId} (Action #${actionId}): ${name}`);
  console.log(`          URL: ${webhookUrl}`);
  return autoId;
}

async function main() {
  console.log(`=== Setup Odoo Webhook Automation Rules for Texansa POS (Company #${TEXANSA_COMPANY_ID}) ===\n`);
  await adminOdooClient.authenticate();

  // Rule 1: Stock Picking state changes (Receipt / Internal Transfer / Delivery) on Company TEXANSA (#11)
  await upsertWebhookAutomation({
    name: '[Texansa POS] Sync Stock & Transfer to Supabase',
    modelName: 'stock.picking',
    filterDomain: `[['company_id', '=', ${TEXANSA_COMPANY_ID}]]`,
    triggerFieldNames: ['state'],
    webhookFieldNames: ['name', 'state', 'company_id'],
    webhookUrl: `${BASE_URL}/api/webhooks/odoo/pos/stock-sync?event=picking${SECRET_QS}`
  });

  // Rule 2: Pricelist Item updates on Company TEXANSA (#11) or shared pricelists
  await upsertWebhookAutomation({
    name: '[Texansa POS] Sync Pricelist to Supabase',
    modelName: 'product.pricelist.item',
    filterDomain: `[['company_id', 'in', [${TEXANSA_COMPANY_ID}, False]]]`,
    triggerFieldNames: ['fixed_price', 'percent_price', 'price_discount', 'price_surcharge', 'pricelist_id'],
    webhookFieldNames: ['pricelist_id', 'company_id'],
    webhookUrl: `${BASE_URL}/api/webhooks/odoo/pos/stock-sync?event=pricelist${SECRET_QS}`
  });

  console.log('\nSelesai! Odoo kini otomatis push update stok/transfer & pricelist Company TEXANSA ke Supabase.');
}

main().catch((err) => {
  console.error('Setup failed:', err);
  process.exit(1);
});
