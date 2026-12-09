import { NextResponse } from 'next/server';
import { authenticatePosRequest } from '@/lib/posAuth';
import { supabaseServer } from '@/lib/supabaseServer';
import { syncOutletCatalogFromOdoo } from '@/lib/services/pos/posCatalogService';

async function resolveTargetOutlet(user, requestedOutletId) {
  if (user.role === 'pos_super_admin' && requestedOutletId) {
    const { data } = await supabaseServer
      .from('pos_outlets')
      .select('*')
      .eq('id', Number(requestedOutletId))
      .single();
    if (data) return data;
  }
  return user.outlet;
}

export async function GET(req) {
  const auth = await authenticatePosRequest(req);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  try {
    const { searchParams } = new URL(req.url);
    const outlet = await resolveTargetOutlet(auth.user, searchParams.get('outlet_id'));
    if (!outlet) {
      return NextResponse.json({ error: 'Outlet/cabang belum ditetapkan pada akun ini.' }, { status: 400 });
    }

    const forceRefresh = searchParams.get('refresh') === '1' || searchParams.get('refresh') === 'true';

    // 100% Supabase-first: NEVER hit Odoo during normal cashier reads (even when stock is 0).
    // Odoo is only queried when user explicitly clicks "Sync Odoo" (?refresh=1).
    if (!forceRefresh) {
      const { data: cached, error } = await supabaseServer
        .from('pos_product_cache')
        .select('*')
        .eq('outlet_id', outlet.id)
        .gt('qty_available', 0)
        .order('name', { ascending: true });

      if (error) {
        throw new Error('Gagal membaca stok cabang dari Supabase: ' + error.message);
      }

      return NextResponse.json({
        outlet,
        source: 'supabase',
        last_stock_synced_at: outlet.last_stock_synced_at || null,
        count: (cached || []).length,
        items: cached || []
      });
    }

    const result = await syncOutletCatalogFromOdoo(outlet, {
      movementType: 'manual_sync',
      reference: `SYNC_BY_${auth.user.name}`
    });
    const { data: fresh } = await supabaseServer
      .from('pos_product_cache')
      .select('*')
      .eq('outlet_id', outlet.id)
      .gt('qty_available', 0)
      .order('name', { ascending: true });

    return NextResponse.json({
      outlet,
      source: 'odoo_live',
      last_stock_synced_at: new Date().toISOString(),
      count: (fresh || result.items).length,
      items: fresh || result.items
    });
  } catch (err) {
    console.error('[POS Catalog]', err);
    return NextResponse.json({ error: 'Gagal memuat katalog cabang: ' + err.message }, { status: 500 });
  }
}
