import { NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import {
  extractSuratJalanFromImages,
  matchSuratJalanItemsToOrders
} from '@/lib/services/sjOcrService';

export const maxDuration = 60;

export async function POST(req) {
  try {
    const auth = await authenticateRequest(req);
    if (auth.error) {
      return NextResponse.json(
        { success: false, message: auth.error },
        { status: auth.status || 401 }
      );
    }

    const body = await req.json();
    const images = Array.isArray(body?.images) ? body.images.filter(Boolean) : [];
    const vendorId = body?.vendorId || null;
    const salesOrder = body?.salesOrder || null;
    const targetOrderId = body?.targetOrderId || null;

    if (images.length === 0) {
      return NextResponse.json(
        { success: false, message: 'Silakan ambil atau pilih minimal 1 foto Surat Jalan.' },
        { status: 400 }
      );
    }

    if (images.length > 5) {
      return NextResponse.json(
        { success: false, message: 'Maksimal 5 foto Surat Jalan per sekali scan.' },
        { status: 400 }
      );
    }

    const extracted = await extractSuratJalanFromImages(images);
    const matched = await matchSuratJalanItemsToOrders({
      extracted,
      user: auth.user,
      vendorId,
      salesOrder,
      targetOrderId
    });

    return NextResponse.json({
      success: true,
      data: matched
    });
  } catch (err) {
    console.error('[API /api/ocr/surat-jalan] Error:', err);
    return NextResponse.json(
      { success: false, message: err.message || 'Gagal membaca foto Surat Jalan.' },
      { status: 500 }
    );
  }
}
