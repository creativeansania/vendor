import { NextResponse } from 'next/server';
import { getProductLotsInWarehouse } from '@/lib/services/stockOpname/stockOpnameOdooService';
import { DEFAULT_SO_LOT, QUICK_SO_LOTS } from '@/lib/services/stockOpname/stockOpnameConfig';

export const maxDuration = 20;

export async function GET(req) {
  const { searchParams } = new URL(req.url);
  try {
    const productId = Number(searchParams.get('product_id') || 0);
    const warehouse = String(searchParams.get('warehouse') || 'WHGB').trim();

    if (!productId) {
      return NextResponse.json({
        success: true,
        lots: [],
        default_lot: DEFAULT_SO_LOT,
        quick_lots: QUICK_SO_LOTS
      });
    }

    const lots = await getProductLotsInWarehouse({ productId, warehouseCode: warehouse });
    return NextResponse.json({
      success: true,
      product_id: productId,
      warehouse,
      lots,
      default_lot: DEFAULT_SO_LOT,
      quick_lots: QUICK_SO_LOTS
    });
  } catch (err) {
    console.error('[API /api/stock-opname/lots] Error:', err);
    return NextResponse.json(
      { success: false, message: err.message || 'Gagal memuat daftar lot.' },
      { status: 500 }
    );
  }
}
