import { NextResponse } from 'next/server';
import { authenticatePosRequest } from '@/lib/posAuth';
import { supabaseServer } from '@/lib/supabaseServer';

export async function GET(req) {
  const auth = await authenticatePosRequest(req, ['pos_super_admin', 'pos_manager']);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { data, error } = await supabaseServer
    .from('pos_outlets')
    .select('*')
    .order('is_main_warehouse', { ascending: false })
    .order('name', { ascending: true });

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ outlets: data || [] });
}

export async function POST(req) {
  const auth = await authenticatePosRequest(req, ['pos_super_admin']);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  try {
    const b = await req.json();
    if (!b.code || !b.name || !b.odoo_warehouse_id || !b.odoo_stock_location_id) {
      return NextResponse.json({ error: 'Kode, Nama, Warehouse Odoo, dan Lokasi Stok wajib diisi.' }, { status: 400 });
    }

    const payload = {
      code: String(b.code).trim().toUpperCase(),
      name: String(b.name).trim(),
      address: String(b.address || '').trim(),
      phone: String(b.phone || '').trim(),
      receipt_header: String(b.receipt_header || b.name).trim(),
      receipt_footer: String(b.receipt_footer || 'Terima kasih telah berbelanja!').trim(),
      odoo_warehouse_id: Number(b.odoo_warehouse_id),
      odoo_warehouse_code: String(b.odoo_warehouse_code || '').trim(),
      odoo_stock_location_id: Number(b.odoo_stock_location_id),
      odoo_pricelist_id: b.odoo_pricelist_id ? Number(b.odoo_pricelist_id) : null,
      odoo_pricelist_name: String(b.odoo_pricelist_name || '').trim(),
      odoo_default_partner_id: b.odoo_default_partner_id ? Number(b.odoo_default_partner_id) : null,
      odoo_cash_journal_id: b.odoo_cash_journal_id ? Number(b.odoo_cash_journal_id) : null,
      odoo_bank_journal_id: b.odoo_bank_journal_id ? Number(b.odoo_bank_journal_id) : null,
      is_main_warehouse: Boolean(b.is_main_warehouse),
      is_active: b.is_active !== false
    };

    const { data, error } = await supabaseServer
      .from('pos_outlets')
      .insert(payload)
      .select()
      .single();

    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({ success: true, outlet: data });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function PATCH(req) {
  const auth = await authenticatePosRequest(req, ['pos_super_admin']);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  try {
    const b = await req.json();
    if (!b.id) return NextResponse.json({ error: 'id outlet wajib diisi.' }, { status: 400 });

    const updates = { updated_at: new Date().toISOString() };
    const allowed = [
      'code', 'name', 'address', 'phone', 'receipt_header', 'receipt_footer',
      'odoo_warehouse_id', 'odoo_warehouse_code', 'odoo_stock_location_id',
      'odoo_pricelist_id', 'odoo_pricelist_name', 'odoo_default_partner_id',
      'odoo_cash_journal_id', 'odoo_bank_journal_id', 'is_main_warehouse', 'is_active'
    ];
    for (const k of allowed) {
      if (b[k] !== undefined) updates[k] = b[k];
    }

    const { data, error } = await supabaseServer
      .from('pos_outlets')
      .update(updates)
      .eq('id', Number(b.id))
      .select()
      .single();

    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({ success: true, outlet: data });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
