import { NextResponse, after } from 'next/server';
import { verifyOdooWebhook } from '@/lib/webhookAuth';
import { acquireDistributedWebhookLock } from '@/lib/services/wip/distributedWebhookLock';
import { TEXANSA_COMPANY_ID } from '@/lib/odoo/texansaOdooClient';
import {
  syncSinglePickingFromOdoo,
  syncPricelistPricesForOutlets
} from '@/lib/services/pos/posCatalogService';

export const maxDuration = 60;

/**
 * Event-driven Odoo -> Supabase Webhook for Texansa POS (Company #11).
 * Keeps Supabase `pos_product_cache` and `pos_transfers` automatically up to date
 * whenever a stock transfer or pricelist rule changes in Odoo, so the POS never polls Odoo!
 */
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
    const model = String(payload._model || searchParams.get('model') || '').trim();
    const event = String(payload.event || searchParams.get('event') || '').trim().toLowerCase();

    // 0ms fast-filter when company_id is sent in payload and is NOT Company TEXANSA (#11)
    const rawCompanyId = Array.isArray(payload.company_id)
      ? payload.company_id[0]
      : payload.company_id;
    if (rawCompanyId && Number(rawCompanyId) !== TEXANSA_COMPANY_ID) {
      return NextResponse.json({
        success: true,
        skipped: true,
        message: `Skipped non-Texansa company #${rawCompanyId} at webhook edge (0 Odoo RPC calls)`
      });
    }

    // 1. Pricelist price change event
    const isPricelistEvent =
      event === 'pricelist' ||
      model === 'product.pricelist.item' ||
      model === 'product.pricelist';

    if (isPricelistEvent) {
      const pricelistId =
        (Array.isArray(payload.pricelist_id) ? payload.pricelist_id[0] : payload.pricelist_id) ||
        (model === 'product.pricelist' ? (payload._id || payload.id) : null) ||
        searchParams.get('pricelist_id');

      if (!pricelistId) {
        return NextResponse.json({ success: false, message: 'pricelist_id is required' }, { status: 400 });
      }

      const acquired = await acquireDistributedWebhookLock(`pos_pricelist:${pricelistId}`, 10000);
      if (!acquired) {
        return NextResponse.json({ success: true, deduplicated: true });
      }

      after(async () => {
        try {
          const res = await syncPricelistPricesForOutlets(pricelistId);
          console.log('[POS Webhook] Pricelist synced:', { pricelistId, ...res });
        } catch (err) {
          console.error('[POS Webhook] Pricelist sync error:', err.message);
        }
      });

      return NextResponse.json({
        success: true,
        message: `POS pricelist sync queued for pricelist #${pricelistId}`
      });
    }

    // 2. Stock picking event (Receipt / Internal Transfer / Delivery)
    const pickingId =
      payload.picking_id ||
      payload._id ||
      payload.id ||
      searchParams.get('picking_id') ||
      searchParams.get('id');

    if (!pickingId) {
      return NextResponse.json({ success: false, message: 'picking_id or pricelist_id is required' }, { status: 400 });
    }

    const acquired = await acquireDistributedWebhookLock(`pos_picking:${pickingId}`, 8000);
    if (!acquired) {
      return NextResponse.json({
        success: true,
        deduplicated: true,
        message: `POS Picking #${pickingId} already queued within cooldown window`
      });
    }

    after(async () => {
      try {
        const res = await syncSinglePickingFromOdoo(pickingId);
        console.log('[POS Webhook] Picking synced:', { pickingId, ...res });
      } catch (err) {
        console.error(`[POS Webhook] Picking #${pickingId} sync error:`, err.message);
      }
    });

    return NextResponse.json({
      success: true,
      message: `POS stock/transfer sync queued for Picking #${pickingId}`
    });
  } catch (err) {
    console.error('[POS Webhook] Handler error:', err);
    return NextResponse.json({ success: false, message: err.message }, { status: 500 });
  }
}
