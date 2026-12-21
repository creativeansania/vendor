import { adminOdooClient } from '../src/lib/odoo/odooClient.js';

const AUTO_NAME = '[Custom] Sync Vendor MO Done to Vendoran (0 LoC)';
const WEBHOOK_URL = 'https://vendor.kantiss.com/api/webhooks/odoo/wip/mo-done';

async function main() {
  const odoo = adminOdooClient;

  const [moModel] = await odoo.executeKw('ir.model', 'search_read', [
    [['model', '=', 'mrp.production']]
  ], { fields: ['id', 'model', 'name'] });
  if (!moModel) throw new Error('Model mrp.production not found');

  const fields = await odoo.executeKw('ir.model.fields', 'search_read', [
    [['model', '=', 'mrp.production'], ['name', 'in', ['state', 'name', 'qty_producing', 'picking_type_id']]]
  ], { fields: ['id', 'name'] });
  const fieldIdByName = Object.fromEntries(fields.map((f) => [f.name, f.id]));
  console.log('Field IDs:', fieldIdByName);

  // Check if automation already exists
  const existing = await odoo.executeKw('base.automation', 'search_read', [
    [['name', '=', AUTO_NAME]]
  ], { fields: ['id', 'name', 'action_server_ids'] });

  if (existing.length > 0) {
    console.log('Automation already exists:', existing[0]);
    return;
  }

  const autoId = await odoo.executeKw('base.automation', 'create', [{
    name: AUTO_NAME,
    model_id: moModel.id,
    trigger: 'on_state_set',
    trigger_field_ids: [[6, 0, [fieldIdByName.state]]],
    filter_domain: "['&', ('state', '=', 'done'), ('picking_type_id', 'ilike', 'vendor')]",
    active: true
  }]);

  const actId = await odoo.executeKw('ir.actions.server', 'create', [{
    name: '[Custom] Send Webhook Vendor MO Done to Vendoran',
    model_id: moModel.id,
    state: 'webhook',
    base_automation_id: autoId,
    webhook_url: WEBHOOK_URL,
    webhook_field_ids: [[6, 0, [
      fieldIdByName.name,
      fieldIdByName.state,
      fieldIdByName.qty_producing,
      fieldIdByName.picking_type_id
    ].filter(Boolean)]]
  }]);

  console.log('Created 0-LoC MO Done Webhook Automation:', { autoId, actId, WEBHOOK_URL });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
