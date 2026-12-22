import { NextResponse } from 'next/server';
import { searchSoProducts } from '@/lib/services/stockOpname/stockOpnameOdooService';

export const maxDuration = 30;

export async function GET(req) {
  const { searchParams } = new URL(req.url);
  try {
    const sheet = String(searchParams.get('sheet') || 'TESTING').trim();
    const q = String(searchParams.get('q') || '').trim();
    const limit = Math.min(60, Math.max(5, Number(searchParams.get('limit') || 35)));

    const products = await searchSoProducts({ sheet, query: q, limit });
    return NextResponse.json({
      success: true,
      sheet,
      count: products.length,
      products
    });
  } catch (err) {
    console.error('[API /api/stock-opname/products] Error:', err);
    return NextResponse.json(
      { success: false, message: err.message || 'Gagal mencari produk.' },
      { status: 500 }
    );
  }
}
