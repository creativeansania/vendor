import { NextResponse } from 'next/server';
import { authenticatePosRequest } from '@/lib/posAuth';
import { syncPosOrderToOdoo } from '@/lib/services/pos/posOdooSyncService';

export const maxDuration = 60;

export async function POST(req, context) {
  const auth = await authenticatePosRequest(req);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id } = await context.params;
  const orderId = Number(id);
  if (!orderId) return NextResponse.json({ error: 'Order ID tidak valid.' }, { status: 400 });

  const result = await syncPosOrderToOdoo(orderId);
  return NextResponse.json(result, { status: result.success || result.skipped ? 200 : 500 });
}
