import { NextResponse, after } from 'next/server';
import { verifyOdooWebhook } from '@/lib/webhookAuth';
import { acquireDistributedWebhookLock } from '@/lib/services/wip/distributedWebhookLock';
import { adminOdooClient } from '@/lib/odoo/odooClient';
import { supabaseServer } from '@/lib/supabaseServer';
import { invalidateOrderCache } from '@/lib/services/wip/wipCache';

export const maxDuration = 60;

/**
 * Webhook triggered by Odoo (0 LoC) when a Vendor MO transitions to state='done'
 * (MD reviewed/corrected qty_producing & confirmed Done).
 * Automatically replaces qty_grade_a, mo_state='done', and status_produksi='Selesai'
 * in vendor.kantiss.com (wip_orders) and Monitoring WIP Vendor (x_monitoring_wip_vendo).
 */
async function syncVendorMoDoneToVendoran(moId) {
  await adminOdooClient.authenticate();
  const id = Number(moId);
  if (!id || isNaN(id)) return { skipped: true, reason: 'Invalid MO ID' };

  const mos = await adminOdooClient._callObject('mrp.production', 'read', [[id]], {
    fields: ['id', 'name', 'state', 'qty_producing', 'qty_produced', 'product_qty', 'picking_type_id', 'warehouse_id']
  });
  const mo = mos && mos[0];
  if (!mo) return { skipped: true, reason: `MO #${id} not found` };

  const moName = String(mo.name || '').trim().toUpperCase();
  const ptName = Array.isArray(mo.picking_type_id) ? String(mo.picking_type_id[1] || '').toUpperCase() : '';
  const whName = Array.isArray(mo.warehouse_id) ? String(mo.warehouse_id[1] || '').toUpperCase() : '';
  const isVendorMo = moName.startsWith('VD') || ptName.includes('VENDOR') || whName.includes('VENDOR');

  if (!isVendorMo) {
    return { skipped: true, reason: `Non-vendor MO ${mo.name}` };
  }

  // Final authoritative produced quantity confirmed by MD in Odoo
  const finalQty = Math.max(
    0,
    Math.round(Number(mo.qty_produced || mo.qty_producing || mo.product_qty || 0))
  );

  // 1. Update wip_orders in Supabase (replaces vendor input with MD-confirmed final qty)
  const { data: existingOrders } = await supabaseServer
    .from('wip_orders')
    .select('id, odoo_wip_id, qty_grade_a, mo_state')
    .eq('odoo_mo_id', id)
    .limit(5);

  const nowIso = new Date().toISOString();
  for (const ord of existingOrders || []) {
    await supabaseServer
      .from('wip_orders')
      .update({
        qty_grade_a: finalQty,
        mo_state: mo.state || 'done',
        status_produksi: mo.state === 'done' ? 'Selesai' : undefined,
        updated_at: nowIso
      })
      .eq('id', ord.id);

    // Log audit if MD changed the vendor's original Grade A qty
    if (Number(ord.qty_grade_a || 0) !== finalQty) {
      await supabaseServer
        .from('audit_logs')
        .insert({
          user_id: 0,
          wip_order_id: ord.id,
          action: 'md_mo_done_sync',
          reason: `MD confirmed MO ${mo.name} (${mo.state}) with qty ${finalQty}`,
          before_data: { qty_grade_a: ord.qty_grade_a, mo_state: ord.mo_state },
          after_data: { qty_grade_a: finalQty, mo_state: mo.state }
        })
        .catch(() => {});
    }

    invalidateOrderCache(id, ord.id);
  }

  // 2. Sync authoritative qty back to x_monitoring_wip_vendo in Odoo
  try {
    const wips = await adminOdooClient._callObject('x_monitoring_wip_vendo', 'search_read', [
      [['x_studio_manufacturing_order', '=', id]]
    ], { fields: ['id', 'x_studio_qty_kirim_a_grade', 'x_studio_status_produksi'], limit: 5 });

    for (const w of wips || []) {
      const vals = {};
      if (Number(w.x_studio_qty_kirim_a_grade || 0) !== finalQty) {
        vals.x_studio_qty_kirim_a_grade = finalQty;
      }
      if (mo.state === 'done' && w.x_studio_status_produksi !== 'Selesai') {
        vals.x_studio_status_produksi = 'Selesai';
      }
      if (Object.keys(vals).length > 0) {
        await adminOdooClient._callObject('x_monitoring_wip_vendo', 'write', [[w.id], vals], {
          context: { tracking_disable: true, no_automation: true }
        });
      }
    }
  } catch (e) {
    console.warn(`[MO Done Sync] Warning updating x_monitoring_wip_vendo for MO #${id}:`, e.message);
  }

  return {
    success: true,
    moId: id,
    moName: mo.name,
    state: mo.state,
    finalQty,
    updatedSupabaseRows: (existingOrders || []).length
  };
}

export async function POST(req) {
  try {
    const webhookAuth = await verifyOdooWebhook(req);
    if (!webhookAuth.authorized) return webhookAuth.response;

    let payload = {};
    try {
      payload = await req.json();
    } catch {
      payload = {};
    }

    const { searchParams } = new URL(req.url);
    const moId = payload._id || payload.id || payload.mo_id || searchParams.get('id') || searchParams.get('mo_id');
    if (!moId) {
      return NextResponse.json({ success: false, message: 'MO ID is required' }, { status: 400 });
    }

    const acquired = await acquireDistributedWebhookLock(`mo_done:${moId}`, 15000);
    if (!acquired) {
      return NextResponse.json({
        success: true,
        deduplicated: true,
        message: `MO #${moId} done sync already queued`
      });
    }

    after(async () => {
      try {
        const res = await syncVendorMoDoneToVendoran(moId);
        console.log('[WIP Webhook mo-done] Synced:', res);
      } catch (err) {
        console.error(`[WIP Webhook mo-done] Error syncing MO #${moId}:`, err.message);
      }
    });

    return NextResponse.json({
      success: true,
      message: `MO Done sync triggered for MO #${moId}`
    });
  } catch (err) {
    console.error('[WIP Webhook mo-done] Handler error:', err.message);
    return NextResponse.json({ success: false, message: err.message }, { status: 500 });
  }
}
