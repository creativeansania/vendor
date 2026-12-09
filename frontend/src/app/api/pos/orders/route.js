import { NextResponse, after } from 'next/server';
import { authenticatePosRequest } from '@/lib/posAuth';
import { supabaseServer } from '@/lib/supabaseServer';
import { syncPosOrderToOdoo } from '@/lib/services/pos/posOdooSyncService';

export const maxDuration = 60;

function generateOrderNumber(outletCode) {
  const now = new Date(Date.now() + 7 * 3600 * 1000); // WIB
  const ymd = now.toISOString().slice(0, 10).replace(/-/g, '');
  const rand = Math.floor(1000 + Math.random() * 9000);
  const code = String(outletCode || 'TX').replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 8);
  return `TX-${code}-${ymd}-${rand}`;
}

export async function GET(req) {
  const auth = await authenticatePosRequest(req);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { searchParams } = new URL(req.url);
  const outletId = auth.user.role === 'pos_super_admin' && searchParams.get('outlet_id')
    ? Number(searchParams.get('outlet_id'))
    : auth.user.outlet_id;
  const shiftId = searchParams.get('shift_id');
  const limit = Math.min(200, Math.max(1, Number(searchParams.get('limit') || 50)));

  let query = supabaseServer
    .from('pos_orders')
    .select('*, lines:pos_order_lines(*), outlet:pos_outlets(id, code, name, address, phone, receipt_header, receipt_footer)')
    .order('created_at', { ascending: false })
    .limit(limit);

  if (outletId) query = query.eq('outlet_id', outletId);
  if (shiftId) query = query.eq('shift_id', Number(shiftId));

  const { data, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ orders: data || [] });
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
      return NextResponse.json({ error: 'Outlet/cabang belum ditetapkan.' }, { status: 400 });
    }

    const { data: outlet } = await supabaseServer
      .from('pos_outlets')
      .select('*')
      .eq('id', outletId)
      .single();
    if (!outlet) return NextResponse.json({ error: 'Outlet tidak ditemukan.' }, { status: 404 });

    const rawLines = Array.isArray(body.lines) ? body.lines : [];
    if (rawLines.length === 0) {
      return NextResponse.json({ error: 'Keranjang belanja kosong.' }, { status: 400 });
    }

    // Calculate totals cleanly on server
    let subtotal = 0;
    let discountTotal = 0;
    const cleanLines = rawLines.map((l) => {
      const qty = Number(l.qty || 0);
      const unitPrice = Number(l.unit_price || 0);
      const discPct = Math.min(100, Math.max(0, Number(l.discount_pct || 0)));
      const gross = qty * unitPrice;
      const discAmt = gross * (discPct / 100);
      const lineSub = Math.round(gross - discAmt);
      subtotal += Math.round(gross);
      discountTotal += Math.round(discAmt);
      return {
        odoo_product_id: Number(l.odoo_product_id),
        sku: String(l.sku || ''),
        barcode: String(l.barcode || ''),
        product_name: String(l.product_name || l.name || 'Produk'),
        uom: String(l.uom || 'pcs'),
        qty,
        unit_price: unitPrice,
        discount_pct: discPct,
        subtotal: lineSub
      };
    });

    const grandTotal = Math.max(0, subtotal - discountTotal);
    const paymentMethod = ['cash', 'qris', 'transfer', 'edc'].includes(body.payment_method)
      ? body.payment_method
      : 'cash';
    const amountPaid = paymentMethod === 'cash'
      ? Number(body.amount_paid ?? grandTotal)
      : grandTotal;

    if (paymentMethod === 'cash' && amountPaid < grandTotal) {
      return NextResponse.json({ error: 'Nominal bayar tunai kurang dari total belanja.' }, { status: 400 });
    }

    const changeAmount = Math.max(0, amountPaid - grandTotal);

    // Find open shift if not explicitly passed
    let shiftId = body.shift_id ? Number(body.shift_id) : null;
    if (!shiftId) {
      const { data: openShift } = await supabaseServer
        .from('pos_shifts')
        .select('id')
        .eq('outlet_id', outlet.id)
        .eq('status', 'open')
        .order('opened_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      shiftId = openShift?.id || null;
    }

    const orderNumber = generateOrderNumber(outlet.code);
    const { data: createdOrder, error: ordErr } = await supabaseServer
      .from('pos_orders')
      .insert({
        order_number: orderNumber,
        outlet_id: outlet.id,
        shift_id: shiftId,
        cashier_id: auth.user.id,
        cashier_name: auth.user.name,
        customer_name: String(body.customer_name || 'Walk-in Customer').trim() || 'Walk-in Customer',
        customer_phone: String(body.customer_phone || '').trim(),
        subtotal,
        discount_total: discountTotal,
        tax_total: 0,
        grand_total: grandTotal,
        payment_method: paymentMethod,
        payment_ref: String(body.payment_ref || '').trim(),
        amount_paid: amountPaid,
        change_amount: changeAmount,
        status: 'paid',
        notes: String(body.notes || '').trim(),
        odoo_sync_status: 'pending'
      })
      .select()
      .single();

    if (ordErr) throw new Error('Gagal menyimpan transaksi POS: ' + ordErr.message);

    const linePayloads = cleanLines.map((l) => ({ ...l, pos_order_id: createdOrder.id }));
    const { error: lineErr } = await supabaseServer.from('pos_order_lines').insert(linePayloads);
    if (lineErr) throw new Error('Gagal menyimpan detail item POS: ' + lineErr.message);

    // Immediately decrement local branch stock in Supabase + log stock movement ledger
    const saleMovements = [];
    for (const l of cleanLines) {
      const { data: cached } = await supabaseServer
        .from('pos_product_cache')
        .select('id, qty_available')
        .eq('outlet_id', outlet.id)
        .eq('odoo_product_id', l.odoo_product_id)
        .maybeSingle();
      if (cached) {
        const nextQty = Math.max(0, Number(cached.qty_available || 0) - l.qty);
        await supabaseServer
          .from('pos_product_cache')
          .update({ qty_available: nextQty, updated_at: new Date().toISOString() })
          .eq('id', cached.id);
        saleMovements.push({
          outlet_id: outlet.id,
          odoo_product_id: l.odoo_product_id,
          sku: l.sku,
          product_name: l.product_name,
          movement_type: 'sale',
          qty_change: -l.qty,
          qty_after: nextQty,
          reference: orderNumber
        });
      }
    }
    if (saleMovements.length > 0) {
      try {
        await supabaseServer.from('pos_stock_movements').insert(saleMovements);
      } catch (movErr) {
        console.warn('[POS Checkout] Movement ledger warning:', movErr.message);
      }
    }

    // Trigger asynchronous background sync to Odoo (SO -> Delivery -> Invoice -> Payment)
    after(async () => {
      try {
        await syncPosOrderToOdoo(createdOrder.id);
      } catch (err) {
        console.error('[POS Background Sync]', err.message);
      }
    });

    return NextResponse.json({
      success: true,
      order: {
        ...createdOrder,
        lines: linePayloads,
        outlet
      }
    });
  } catch (err) {
    console.error('[POS Checkout]', err);
    return NextResponse.json({ error: err.message || 'Gagal memproses transaksi.' }, { status: 500 });
  }
}
