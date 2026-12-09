import { NextResponse } from 'next/server';
import { authenticatePosRequest } from '@/lib/posAuth';
import { supabaseServer } from '@/lib/supabaseServer';
import { texansaExec } from '@/lib/odoo/texansaOdooClient';
import {
  syncOutletTransfersFromOdoo,
  syncSpecificProductsForOutlet
} from '@/lib/services/pos/posCatalogService';

async function getOutlet(user, requestedId) {
  if (user.role === 'pos_super_admin' && requestedId) {
    const { data } = await supabaseServer
      .from('pos_outlets')
      .select('*')
      .eq('id', Number(requestedId))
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
    const outlet = await getOutlet(auth.user, searchParams.get('outlet_id'));
    if (!outlet) {
      return NextResponse.json({ error: 'Outlet belum dikonfigurasi.' }, { status: 400 });
    }

    const forceRefresh = searchParams.get('refresh') === '1' || searchParams.get('refresh') === 'true';

    // Only hit Odoo when explicitly requested via ?refresh=1; otherwise read 100% from Supabase `pos_transfers`
    if (forceRefresh) {
      await syncOutletTransfersFromOdoo(outlet);
    }

    const { data: rows, error } = await supabaseServer
      .from('pos_transfers')
      .select('*')
      .eq('outlet_id', outlet.id)
      .order('odoo_picking_id', { ascending: false })
      .limit(60);

    if (error) {
      throw new Error('Gagal membaca daftar transfer dari Supabase: ' + error.message);
    }

    const formatted = (rows || []).map((r) => ({
      id: r.odoo_picking_id,
      db_id: r.id,
      name: r.name,
      origin: r.origin || '-',
      state: r.state,
      scheduled_date: r.scheduled_date,
      date_done: r.date_done,
      source_location: r.source_location || '-',
      dest_location: r.dest_location || '-',
      partner_name: r.partner_name || '-',
      lines: Array.isArray(r.lines) ? r.lines : []
    }));

    return NextResponse.json({
      outlet,
      source: forceRefresh ? 'odoo_live' : 'supabase',
      transfers: formatted
    });
  } catch (err) {
    console.error('[POS Transfers GET]', err);
    return NextResponse.json({ error: 'Gagal memuat daftar transfer masuk: ' + err.message }, { status: 500 });
  }
}

export async function POST(req) {
  const auth = await authenticatePosRequest(req);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  try {
    const body = await req.json();
    const outlet = await getOutlet(auth.user, body.outlet_id);
    if (!outlet) return NextResponse.json({ error: 'Outlet tidak ditemukan.' }, { status: 400 });

    // ACTION 1: Cabang menerima & memvalidasi transfer masuk dari Gudang Utama / Supplier
    if (body.action === 'receive') {
      const pickingId = Number(body.picking_id);
      if (!pickingId) return NextResponse.json({ error: 'picking_id wajib diisi.' }, { status: 400 });

      const [picking] = await texansaExec('stock.picking', 'read', [[pickingId]], {
        fields: ['id', 'name', 'state', 'location_id', 'location_dest_id', 'move_ids']
      });
      if (!picking) return NextResponse.json({ error: 'Dokumen transfer tidak ditemukan di Odoo.' }, { status: 404 });
      if (picking.state === 'done') {
        await supabaseServer
          .from('pos_transfers')
          .update({ state: 'done', updated_at: new Date().toISOString() })
          .eq('outlet_id', outlet.id)
          .eq('odoo_picking_id', pickingId);
        return NextResponse.json({ success: true, already_done: true, name: picking.name });
      }

      const qtyOverrides = new Map(
        (body.lines || []).map((l) => [Number(l.move_id), Number(l.done_qty)])
      );
      const affectedProductIds = [];
      const updatedLinesSnapshot = [];

      if (picking.move_ids?.length) {
        const moves = await texansaExec('stock.move', 'read', [picking.move_ids], {
          fields: ['id', 'product_id', 'product_uom', 'product_uom_qty', 'quantity']
        });
        for (const m of moves || []) {
          const targetQty = qtyOverrides.has(m.id) ? qtyOverrides.get(m.id) : Number(m.product_uom_qty || 0);
          await texansaExec('stock.move', 'write', [[m.id], { quantity: targetQty, picked: true }]);
          if (m.product_id?.[0]) affectedProductIds.push(m.product_id[0]);
          updatedLinesSnapshot.push({
            id: m.id,
            product_id: m.product_id?.[0],
            product_name: m.product_id?.[1] || '-',
            uom: m.product_uom?.[1] || 'pcs',
            demand_qty: Number(m.product_uom_qty || 0),
            done_qty: targetQty,
            state: 'done'
          });
        }
      }

      const res = await texansaExec('stock.picking', 'button_validate', [[pickingId]]);
      if (res && typeof res === 'object' && res.res_model && res.res_id) {
        if (res.res_model === 'stock.backorder.confirmation') {
          await texansaExec(res.res_model, 'process', [[res.res_id]]);
        } else if (res.res_model === 'stock.immediate.transfer') {
          await texansaExec(res.res_model, 'process', [[res.res_id]]);
        }
      }

      const nowStr = new Date().toISOString();
      await supabaseServer
        .from('pos_transfers')
        .update({
          state: 'done',
          date_done: nowStr,
          lines: updatedLinesSnapshot,
          updated_at: nowStr
        })
        .eq('outlet_id', outlet.id)
        .eq('odoo_picking_id', pickingId);

      // Targeted fast sync of ONLY the received product IDs into Supabase `pos_product_cache`
      const syncRes = await syncSpecificProductsForOutlet(outlet, affectedProductIds, {
        movementType: 'transfer_in',
        reference: picking.name
      });

      return NextResponse.json({
        success: true,
        picking_name: picking.name,
        catalog_synced: syncRes.updated
      });
    }

    // ACTION 2: Gudang Utama / Super Admin mengirim distribusi stok ke Cabang (Internal Transfer)
    if (body.action === 'distribute') {
      if (!['pos_super_admin', 'pos_manager'].includes(auth.user.role)) {
        return NextResponse.json({ error: 'Hanya Admin/Manager yang dapat membuat distribusi stok.' }, { status: 403 });
      }
      const destOutletId = Number(body.dest_outlet_id);
      const items = Array.isArray(body.items) ? body.items : [];
      if (!destOutletId || items.length === 0) {
        return NextResponse.json({ error: 'Outlet tujuan dan minimal 1 item wajib diisi.' }, { status: 400 });
      }

      const { data: destOutlet } = await supabaseServer
        .from('pos_outlets')
        .select('*')
        .eq('id', destOutletId)
        .single();
      if (!destOutlet) return NextResponse.json({ error: 'Outlet tujuan tidak ditemukan.' }, { status: 404 });

      const intTypes = await texansaExec('stock.picking.type', 'search_read', [
        [['warehouse_id', '=', outlet.odoo_warehouse_id], ['code', '=', 'internal']]
      ], { fields: ['id', 'name'], limit: 1 });
      if (!intTypes.length) {
        return NextResponse.json({ error: 'Operation Type Internal Transfer tidak ditemukan di gudang asal.' }, { status: 400 });
      }

      const prodIds = items.map((i) => Number(i.odoo_product_id));
      const prods = await texansaExec('product.product', 'read', [prodIds], { fields: ['id', 'name', 'uom_id'] });
      const prodMap = new Map(prods.map((p) => [p.id, p]));

      const moveCommands = items.map((item) => {
        const p = prodMap.get(Number(item.odoo_product_id));
        return [0, 0, {
          name: p?.name || 'Distribusi POS',
          product_id: Number(item.odoo_product_id),
          product_uom: p?.uom_id?.[0],
          product_uom_qty: Number(item.qty),
          location_id: outlet.odoo_stock_location_id,
          location_dest_id: destOutlet.odoo_stock_location_id
        }];
      });

      const pickingId = await texansaExec('stock.picking', 'create', [{
        picking_type_id: intTypes[0].id,
        location_id: outlet.odoo_stock_location_id,
        location_dest_id: destOutlet.odoo_stock_location_id,
        origin: `DISTRIBUSI ${outlet.code} -> ${destOutlet.code} (${auth.user.name})`,
        note: String(body.note || ''),
        move_ids: moveCommands
      }]);

      await texansaExec('stock.picking', 'action_confirm', [[pickingId]]);
      await texansaExec('stock.picking', 'action_assign', [[pickingId]]);

      const [created] = await texansaExec('stock.picking', 'read', [[pickingId]], {
        fields: ['id', 'name', 'origin', 'state', 'scheduled_date', 'location_id', 'location_dest_id', 'move_ids']
      });
      const createdMoves = created?.move_ids?.length
        ? await texansaExec('stock.move', 'read', [created.move_ids], {
            fields: ['id', 'product_id', 'product_uom', 'product_uom_qty', 'quantity', 'state']
          })
        : [];

      // Immediately store into Supabase `pos_transfers` so destination branch sees it with 0 Odoo calls!
      await supabaseServer
        .from('pos_transfers')
        .upsert(
          {
            outlet_id: destOutlet.id,
            odoo_picking_id: created.id,
            name: created.name,
            origin: created.origin || '-',
            state: created.state,
            scheduled_date: created.scheduled_date ? new Date(created.scheduled_date + 'Z').toISOString() : new Date().toISOString(),
            date_done: null,
            source_location: created.location_id?.[1] || outlet.name,
            dest_location: created.location_dest_id?.[1] || destOutlet.name,
            partner_name: '-',
            lines: (createdMoves || []).map((m) => ({
              id: m.id,
              product_id: m.product_id?.[0],
              product_name: m.product_id?.[1] || '-',
              uom: m.product_uom?.[1] || 'pcs',
              demand_qty: Number(m.product_uom_qty || 0),
              done_qty: Number(m.quantity || 0),
              state: m.state
            })),
            updated_at: new Date().toISOString()
          },
          { onConflict: 'outlet_id,odoo_picking_id' }
        );

      return NextResponse.json({ success: true, picking: created });
    }

    return NextResponse.json({ error: 'Action tidak dikenali.' }, { status: 400 });
  } catch (err) {
    console.error('[POS Transfers POST]', err);
    return NextResponse.json({ error: 'Gagal memproses transfer: ' + err.message }, { status: 500 });
  }
}
