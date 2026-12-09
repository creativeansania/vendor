import { NextResponse } from 'next/server';
import { authenticatePosRequest } from '@/lib/posAuth';
import { supabaseServer } from '@/lib/supabaseServer';
import { syncPosOrderToOdoo } from '@/lib/services/pos/posOdooSyncService';

export const maxDuration = 60;

async function processPendingPosOrders() {
  const { data: pending, error } = await supabaseServer
    .from('pos_orders')
    .select('id, order_number')
    .eq('status', 'paid')
    .in('odoo_sync_status', ['pending', 'failed'])
    .lt('odoo_sync_attempts', 8)
    .order('created_at', { ascending: true })
    .limit(10);

  if (error) throw new Error(error.message);

  const results = [];
  for (const row of pending || []) {
    const r = await syncPosOrderToOdoo(row.id);
    results.push({ id: row.id, order_number: row.order_number, ...r });
  }
  return results;
}

export async function GET(req) {
  // Allow Vercel Cron or authenticated POS Super Admin / Manager
  const isCron = req.headers.get('user-agent')?.includes('vercel-cron') || Boolean(req.headers.get('x-vercel-cron'));
  if (!isCron) {
    const auth = await authenticatePosRequest(req, ['pos_super_admin', 'pos_manager']);
    if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const results = await processPendingPosOrders();
    return NextResponse.json({ success: true, processed: results.length, results });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(req) {
  const auth = await authenticatePosRequest(req, ['pos_super_admin', 'pos_manager']);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  try {
    const results = await processPendingPosOrders();
    return NextResponse.json({ success: true, processed: results.length, results });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
