import { NextResponse } from 'next/server';
import {
  listSoEntries,
  createSoEntry,
  updateSoEntry,
  deleteSoEntry,
  getSoConfig
} from '@/lib/services/stockOpname/stockOpnameRepo';

export const maxDuration = 30;

export async function GET(req) {
  const { searchParams } = new URL(req.url);
  try {
    const sheet = String(searchParams.get('sheet') || '').trim();
    const warehouse = String(searchParams.get('warehouse') || '').trim();
    const counter = String(searchParams.get('counter') || '').trim();
    const limit = Math.min(5000, Math.max(10, Number(searchParams.get('limit') || 500)));

    const [entries, config] = await Promise.all([
      listSoEntries({ sheet, warehouseCode: warehouse, counterName: counter, limit }),
      getSoConfig()
    ]);

    return NextResponse.json({
      success: true,
      count: entries.length,
      entries,
      sheet_connected: Boolean(config.google_sheet_webhook_url),
      google_sheet_view_url: config.google_sheet_view_url || ''
    });
  } catch (err) {
    console.error('[API /api/stock-opname/entries GET] Error:', err);
    return NextResponse.json({ success: false, message: err.message }, { status: 500 });
  }
}

export async function POST(req) {
  try {
    const body = await req.json();
    const entry = await createSoEntry({
      client_id: body?.client_id || '',
      sheet: body?.sheet,
      warehouse_code: body?.warehouse_code,
      counter_name: body?.counter_name,
      is_manual: Boolean(body?.is_manual),
      odoo_product_id: body?.odoo_product_id || null,
      sku: body?.sku || '',
      product_name: body?.product_name,
      lot_name: body?.lot_name || '',
      qty: body?.qty,
      rolls: Array.isArray(body?.rolls) ? body.rolls : [],
      uom: body?.uom || 'pcs',
      area_note: body?.area_note || ''
    });

    return NextResponse.json({ success: true, entry }, { status: 201 });
  } catch (err) {
    console.error('[API /api/stock-opname/entries POST] Error:', err);
    return NextResponse.json({ success: false, message: err.message }, { status: 400 });
  }
}

export async function PATCH(req) {
  try {
    const body = await req.json();
    const entry = await updateSoEntry(body?.id, {
      qty: body?.qty,
      rolls: Array.isArray(body?.rolls) ? body.rolls : undefined,
      lot_name: body?.lot_name,
      area_note: body?.area_note
    });
    return NextResponse.json({ success: true, entry });
  } catch (err) {
    console.error('[API /api/stock-opname/entries PATCH] Error:', err);
    return NextResponse.json({ success: false, message: err.message }, { status: 400 });
  }
}

export async function DELETE(req) {
  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');
    const result = await deleteSoEntry(id);
    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    console.error('[API /api/stock-opname/entries DELETE] Error:', err);
    return NextResponse.json({ success: false, message: err.message }, { status: 400 });
  }
}
