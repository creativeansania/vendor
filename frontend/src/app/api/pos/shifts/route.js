import { NextResponse } from 'next/server';
import { authenticatePosRequest } from '@/lib/posAuth';
import { supabaseServer } from '@/lib/supabaseServer';

export async function GET(req) {
  const auth = await authenticatePosRequest(req);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { searchParams } = new URL(req.url);
  const outletId = auth.user.role === 'pos_super_admin' && searchParams.get('outlet_id')
    ? Number(searchParams.get('outlet_id'))
    : auth.user.outlet_id;

  if (!outletId) {
    return NextResponse.json({ activeShift: null, history: [] });
  }

  const { data: activeShift } = await supabaseServer
    .from('pos_shifts')
    .select('*')
    .eq('outlet_id', outletId)
    .eq('status', 'open')
    .order('opened_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  // Compute live summary for activeShift
  let liveSummary = null;
  if (activeShift) {
    const { data: shiftOrders } = await supabaseServer
      .from('pos_orders')
      .select('payment_method, grand_total, status')
      .eq('shift_id', activeShift.id)
      .eq('status', 'paid');

    const byMethod = { cash: 0, qris: 0, transfer: 0, edc: 0 };
    let totalSales = 0;
    for (const o of shiftOrders || []) {
      const amt = Number(o.grand_total || 0);
      totalSales += amt;
      byMethod[o.payment_method] = (byMethod[o.payment_method] || 0) + amt;
    }
    liveSummary = {
      order_count: (shiftOrders || []).length,
      total_sales: totalSales,
      by_method: byMethod,
      expected_cash: Number(activeShift.opening_cash || 0) + byMethod.cash
    };
  }

  const { data: history } = await supabaseServer
    .from('pos_shifts')
    .select('*')
    .eq('outlet_id', outletId)
    .eq('status', 'closed')
    .order('closed_at', { ascending: false })
    .limit(20);

  return NextResponse.json({
    activeShift: activeShift ? { ...activeShift, liveSummary } : null,
    history: history || []
  });
}

export async function POST(req) {
  const auth = await authenticatePosRequest(req);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  try {
    const body = await req.json();
    const outletId = auth.user.role === 'pos_super_admin' && body.outlet_id
      ? Number(body.outlet_id)
      : auth.user.outlet_id;

    if (!outletId) {
      return NextResponse.json({ error: 'Outlet belum dipilih.' }, { status: 400 });
    }

    if (body.action === 'close') {
      const shiftId = Number(body.shift_id);
      const countedCash = Number(body.counted_cash ?? 0);

      const { data: shift, error: sErr } = await supabaseServer
        .from('pos_shifts')
        .select('*')
        .eq('id', shiftId)
        .eq('outlet_id', outletId)
        .eq('status', 'open')
        .single();

      if (sErr || !shift) {
        return NextResponse.json({ error: 'Shift aktif tidak ditemukan.' }, { status: 404 });
      }

      const { data: shiftOrders } = await supabaseServer
        .from('pos_orders')
        .select('payment_method, grand_total')
        .eq('shift_id', shift.id)
        .eq('status', 'paid');

      let totalSales = 0;
      let cashSales = 0;
      for (const o of shiftOrders || []) {
        const amt = Number(o.grand_total || 0);
        totalSales += amt;
        if (o.payment_method === 'cash') cashSales += amt;
      }

      const expectedCash = Number(shift.opening_cash || 0) + cashSales;
      const diff = countedCash - expectedCash;

      const { data: closed, error: cErr } = await supabaseServer
        .from('pos_shifts')
        .update({
          status: 'closed',
          expected_cash: expectedCash,
          counted_cash: countedCash,
          cash_difference: diff,
          total_sales: totalSales,
          total_orders: (shiftOrders || []).length,
          notes: String(body.notes || ''),
          closed_at: new Date().toISOString()
        })
        .eq('id', shift.id)
        .select()
        .single();

      if (cErr) throw new Error(cErr.message);
      return NextResponse.json({ success: true, shift: closed });
    }

    // Default: Open new shift
    const { data: existingOpen } = await supabaseServer
      .from('pos_shifts')
      .select('id')
      .eq('outlet_id', outletId)
      .eq('status', 'open')
      .maybeSingle();

    if (existingOpen) {
      return NextResponse.json({ error: 'Masih ada shift yang terbuka di outlet ini.' }, { status: 409 });
    }

    const openingCash = Math.max(0, Number(body.opening_cash || 0));
    const { data: created, error } = await supabaseServer
      .from('pos_shifts')
      .insert({
        outlet_id: outletId,
        user_id: auth.user.id,
        user_name: auth.user.name,
        status: 'open',
        opening_cash: openingCash,
        expected_cash: openingCash,
        notes: String(body.notes || '')
      })
      .select()
      .single();

    if (error) throw new Error(error.message);
    return NextResponse.json({ success: true, shift: created });
  } catch (err) {
    console.error('[POS Shifts]', err);
    return NextResponse.json({ error: 'Gagal memproses shift: ' + err.message }, { status: 500 });
  }
}
