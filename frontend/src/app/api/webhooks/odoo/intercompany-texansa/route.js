import { NextResponse, after } from 'next/server';
import { intercompanyTexansaService } from '@/lib/services/intercompanyTexansaService';
import { verifyOdooWebhook } from '@/lib/webhookAuth';
import { acquireDistributedWebhookLock } from '@/lib/services/wip/distributedWebhookLock';

export const maxDuration = 60;

const LOCK_TTL_MS = 30000;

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
    const rawIds =
      payload._ids ||
      payload.active_ids ||
      payload._id ||
      payload.id ||
      payload.ids ||
      payload.res_id ||
      payload.res_ids ||
      payload.picking_id ||
      payload.picking_ids ||
      searchParams.get('_ids') ||
      searchParams.get('_id') ||
      searchParams.get('id');

    let ids = [];
    if (Array.isArray(rawIds)) {
      ids = rawIds.map((id) => Number(id)).filter((id) => !isNaN(id) && id > 0);
    } else if (typeof rawIds === 'string' && rawIds.includes(',')) {
      ids = rawIds.split(',').map((s) => Number(s.trim())).filter((id) => !isNaN(id) && id > 0);
    } else if (rawIds !== undefined && rawIds !== null && !isNaN(Number(rawIds))) {
      ids = [Number(rawIds)];
    }

    if (ids.length === 0) {
      return NextResponse.json(
        { success: false, message: 'Stock Picking ID is required (e.g. { "_id": 123, "_model": "stock.picking" })' },
        { status: 400 }
      );
    }

    const lockResults = await Promise.all(
      ids.map(async (id) => ({
        id,
        acquired: await acquireDistributedWebhookLock(`ic_texansa:${id}`, LOCK_TTL_MS),
      }))
    );

    const pendingIds = lockResults.filter((r) => r.acquired).map((r) => r.id);
    if (pendingIds.length === 0) {
      return NextResponse.json({
        success: true,
        message: 'Picking ID(s) already in cooldown (duplicate trigger prevented).',
        skippedIds: ids,
      });
    }

    const isSync = Boolean(payload.sync || searchParams.get('sync'));
    if (isSync) {
      const result = await intercompanyTexansaService.processDonePickings(pendingIds);
      return NextResponse.json({ success: true, ...result });
    }

    after(async () => {
      try {
        const result = await intercompanyTexansaService.processDonePickings(pendingIds);
        console.log('[Webhook intercompany-texansa] Background result:', JSON.stringify(result));
      } catch (err) {
        console.error('[Webhook intercompany-texansa] Background error:', err);
      }
    });

    return NextResponse.json({
      success: true,
      queued: true,
      pickingIds: pendingIds,
    });
  } catch (err) {
    console.error('[Webhook intercompany-texansa] Route error:', err);
    return NextResponse.json(
      { success: false, message: err.message || 'Internal server error' },
      { status: 500 }
    );
  }
}

export async function GET() {
  return NextResponse.json({
    ok: true,
    webhook: 'intercompany-texansa',
    mode: 'full-auto-done',
    routes: ['KTX (GUDANG SUSANTEX -> TEXANSA)', 'RSX (TEXANSA -> GUDANG SUSANTEX)'],
  });
}
