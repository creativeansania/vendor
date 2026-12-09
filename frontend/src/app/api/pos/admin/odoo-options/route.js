import { NextResponse } from 'next/server';
import { authenticatePosRequest } from '@/lib/posAuth';
import { texansaExec, TEXANSA_COMPANY_ID } from '@/lib/odoo/texansaOdooClient';

export async function GET(req) {
  const auth = await authenticatePosRequest(req, ['pos_super_admin']);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  try {
    const [warehouses, pricelists, journals, partners] = await Promise.all([
      texansaExec('stock.warehouse', 'search_read', [
        [['company_id', '=', TEXANSA_COMPANY_ID]]
      ], { fields: ['id', 'name', 'code', 'lot_stock_id'], order: 'id asc' }),
      texansaExec('product.pricelist', 'search_read', [
        [['company_id', 'in', [TEXANSA_COMPANY_ID, false]], ['active', '=', true]]
      ], { fields: ['id', 'name', 'company_id', 'currency_id'], order: 'id asc' }),
      texansaExec('account.journal', 'search_read', [
        [['company_id', '=', TEXANSA_COMPANY_ID], ['type', 'in', ['cash', 'bank']]]
      ], { fields: ['id', 'name', 'code', 'type'], order: 'id asc' }),
      texansaExec('res.partner', 'search_read', [
        [['company_id', 'in', [TEXANSA_COMPANY_ID, false]], ['active', '=', true]]
      ], { fields: ['id', 'name'], limit: 100, order: 'id desc' })
    ]);

    return NextResponse.json({
      warehouses: (warehouses || []).map((w) => ({
        id: w.id,
        name: w.name,
        code: w.code,
        lot_stock_id: w.lot_stock_id?.[0] || null,
        lot_stock_name: w.lot_stock_id?.[1] || ''
      })),
      pricelists: (pricelists || []).map((p) => ({
        id: p.id,
        name: p.name,
        currency: p.currency_id?.[1] || 'IDR'
      })),
      journals: journals || [],
      partners: partners || []
    });
  } catch (err) {
    console.error('[POS Admin Odoo Options]', err);
    return NextResponse.json({ error: 'Gagal memuat master data Odoo Texansa: ' + err.message }, { status: 500 });
  }
}
