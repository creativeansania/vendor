import { supabaseServer } from '@/lib/supabaseServer';
import { texansaExec, TEXANSA_COMPANY_ID } from '@/lib/odoo/texansaOdooClient';

function computePriceFromRules(prod, rules) {
  const basePrice = Number(prod.lst_price || prod.list_price || 0);
  if (!rules || rules.length === 0) return basePrice;

  const tmplId = prod.product_tmpl_id?.[0];
  const categId = prod.categ_id?.[0];

  // Priority: 0_product_variant -> 1_product -> 2_product_category -> 3_global
  const match =
    rules.find((r) => r.applied_on === '0_product_variant' && r.product_id?.[0] === prod.id) ||
    rules.find((r) => r.applied_on === '1_product' && r.product_tmpl_id?.[0] === tmplId) ||
    rules.find((r) => r.applied_on === '2_product_category' && r.categ_id?.[0] === categId) ||
    rules.find((r) => r.applied_on === '3_global');

  if (!match) return basePrice;
  if (match.compute_price === 'fixed') {
    return Number(match.fixed_price || 0);
  }
  if (match.compute_price === 'percentage') {
    const disc = Number(match.percent_price || 0);
    return Math.max(0, Math.round(basePrice * (1 - disc / 100)));
  }
  if (match.compute_price === 'formula') {
    const disc = Number(match.price_discount || 0);
    const surcharge = Number(match.price_surcharge || 0);
    return Math.max(0, Math.round(basePrice * (1 - disc / 100) + surcharge));
  }
  return basePrice;
}

async function loadActivePricelistRules(pricelistId) {
  if (!pricelistId) return [];
  const nowIso = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const rawRules = await texansaExec(
    'product.pricelist.item',
    'search_read',
    [[['pricelist_id', '=', Number(pricelistId)]]],
    {
      fields: [
        'id', 'applied_on', 'product_id', 'product_tmpl_id', 'categ_id',
        'compute_price', 'fixed_price', 'percent_price', 'price_discount', 'price_surcharge',
        'min_quantity', 'date_start', 'date_end'
      ],
      limit: 5000
    }
  );
  return (rawRules || []).filter((r) => {
    if ((r.min_quantity || 0) > 1) return false;
    if (r.date_start && r.date_start > nowIso) return false;
    if (r.date_end && r.date_end < nowIso) return false;
    return true;
  });
}

function buildCachePayload(outletId, p, qtyAvailable, pricelistRules, nowStr) {
  const categFull = p.categ_id?.[1] || 'Umum';
  const categShort = categFull.includes('/') ? categFull.split('/').pop().trim() : categFull;
  return {
    outlet_id: outletId,
    odoo_product_id: p.id,
    odoo_tmpl_id: p.product_tmpl_id?.[0] || null,
    sku: String(p.default_code || '').trim(),
    barcode: String(p.barcode || p.default_code || '').trim(),
    name: String(p.display_name || p.name || '').trim(),
    category_name: categShort || 'Umum',
    uom: String(p.uom_id?.[1] || 'pcs').trim(),
    price: computePriceFromRules(p, pricelistRules),
    qty_available: Math.round(Number(qtyAvailable || 0) * 1000) / 1000,
    image_base64: p.image_128 ? `data:image/png;base64,${p.image_128}` : null,
    updated_at: nowStr
  };
}

async function logStockMovements(movements) {
  if (!movements || movements.length === 0) return;
  try {
    await supabaseServer.from('pos_stock_movements').insert(movements);
  } catch (err) {
    // Non-fatal if table not migrated yet
    console.warn('[POS Stock Movements] Failed to insert ledger:', err.message);
  }
}

/**
 * Full reconciliation sync for one outlet from Odoo -> Supabase `pos_product_cache`.
 * Triggered ONLY manually (Sync Odoo button) or on initial setup — never on normal cashier loads.
 */
export async function syncOutletCatalogFromOdoo(outlet, { movementType = 'manual_sync', reference = 'FULL_SYNC' } = {}) {
  if (!outlet?.odoo_stock_location_id) {
    throw new Error(`Outlet ${outlet?.name || ''} belum memiliki odoo_stock_location_id.`);
  }

  // Snapshot previous quantities to log deltas
  const { data: prevRows } = await supabaseServer
    .from('pos_product_cache')
    .select('id, odoo_product_id, qty_available, sku, name')
    .eq('outlet_id', outlet.id);
  const prevMap = new Map((prevRows || []).map((r) => [r.odoo_product_id, r]));

  // 1. Read stock quants strictly under this outlet's stock location
  const quants = await texansaExec(
    'stock.quant',
    'search_read',
    [[['location_id', 'child_of', outlet.odoo_stock_location_id], ['quantity', '>', 0]]],
    { fields: ['product_id', 'quantity', 'reserved_quantity'], limit: 5000 }
  );

  const qtyByProd = new Map();
  for (const q of quants || []) {
    const pid = q.product_id?.[0];
    if (!pid) continue;
    const avail = Math.max(0, Number(q.quantity || 0) - Number(q.reserved_quantity || 0));
    const netQty = avail > 0 ? avail : Number(q.quantity || 0);
    qtyByProd.set(pid, (qtyByProd.get(pid) || 0) + netQty);
  }

  const nowStr = new Date().toISOString();
  const prodIds = [...qtyByProd.keys()];

  if (prodIds.length === 0) {
    await supabaseServer.from('pos_product_cache').delete().eq('outlet_id', outlet.id);
    await supabaseServer
      .from('pos_outlets')
      .update({ last_stock_synced_at: nowStr, updated_at: nowStr })
      .eq('id', outlet.id);
    return { synced: 0, items: [] };
  }

  // 2. Read product details in chunks
  const products = [];
  for (let i = 0; i < prodIds.length; i += 300) {
    const chunk = prodIds.slice(i, i + 300);
    const rows = await texansaExec('product.product', 'read', [chunk], {
      fields: [
        'id', 'default_code', 'barcode', 'display_name', 'name',
        'product_tmpl_id', 'categ_id', 'uom_id', 'list_price', 'lst_price', 'image_128', 'active'
      ]
    });
    products.push(...(rows || []).filter((p) => p.active !== false));
  }

  // 3. Load Pricelist Rules for this outlet
  const pricelistRules = await loadActivePricelistRules(outlet.odoo_pricelist_id);

  // 4. Build cache payloads
  const payloads = products.map((p) =>
    buildCachePayload(outlet.id, p, qtyByProd.get(p.id) || 0, pricelistRules, nowStr)
  );

  for (let i = 0; i < payloads.length; i += 200) {
    const { error } = await supabaseServer
      .from('pos_product_cache')
      .upsert(payloads.slice(i, i + 200), { onConflict: 'outlet_id,odoo_product_id' });
    if (error) throw new Error('Gagal menyimpan cache katalog POS: ' + error.message);
  }

  // Delete products no longer in branch stock
  const activeIdSet = new Set(payloads.map((x) => x.odoo_product_id));
  const staleRows = (prevRows || []).filter((row) => !activeIdSet.has(row.odoo_product_id));
  if (staleRows.length > 0) {
    await supabaseServer
      .from('pos_product_cache')
      .delete()
      .in('id', staleRows.map((r) => r.id));
  }

  // Record stock movement deltas
  const movements = [];
  for (const p of payloads) {
    const prevQty = Number(prevMap.get(p.odoo_product_id)?.qty_available || 0);
    const delta = Math.round((p.qty_available - prevQty) * 1000) / 1000;
    if (delta !== 0) {
      movements.push({
        outlet_id: outlet.id,
        odoo_product_id: p.odoo_product_id,
        sku: p.sku,
        product_name: p.name,
        movement_type: movementType,
        qty_change: delta,
        qty_after: p.qty_available,
        reference
      });
    }
  }
  for (const stale of staleRows) {
    const prevQty = Number(stale.qty_available || 0);
    if (prevQty > 0) {
      movements.push({
        outlet_id: outlet.id,
        odoo_product_id: stale.odoo_product_id,
        sku: stale.sku || '',
        product_name: stale.name || '',
        movement_type: movementType,
        qty_change: -prevQty,
        qty_after: 0,
        reference
      });
    }
  }
  await logStockMovements(movements);

  await supabaseServer
    .from('pos_outlets')
    .update({ last_stock_synced_at: nowStr, updated_at: nowStr })
    .eq('id', outlet.id);

  return { synced: payloads.length, items: payloads };
}

/**
 * Targeted ultra-fast sync for specific product IDs on a single outlet.
 * Used by Odoo Webhooks and Transfer Receive so we NEVER scan the whole warehouse.
 */
export async function syncSpecificProductsForOutlet(
  outlet,
  productIds,
  { movementType = 'webhook_sync', reference = '' } = {}
) {
  const uniqueIds = [...new Set((productIds || []).map((id) => Number(id)).filter(Boolean))];
  if (!outlet?.odoo_stock_location_id || uniqueIds.length === 0) {
    return { updated: 0, removed: 0 };
  }

  const { data: prevRows } = await supabaseServer
    .from('pos_product_cache')
    .select('id, odoo_product_id, qty_available, sku, name')
    .eq('outlet_id', outlet.id)
    .in('odoo_product_id', uniqueIds);
  const prevMap = new Map((prevRows || []).map((r) => [r.odoo_product_id, r]));

  const quants = await texansaExec(
    'stock.quant',
    'search_read',
    [[
      ['location_id', 'child_of', outlet.odoo_stock_location_id],
      ['product_id', 'in', uniqueIds]
    ]],
    { fields: ['product_id', 'quantity', 'reserved_quantity'], limit: 1000 }
  );

  const qtyByProd = new Map();
  for (const q of quants || []) {
    const pid = q.product_id?.[0];
    if (!pid) continue;
    const avail = Math.max(0, Number(q.quantity || 0) - Number(q.reserved_quantity || 0));
    const netQty = avail > 0 ? avail : Math.max(0, Number(q.quantity || 0));
    qtyByProd.set(pid, (qtyByProd.get(pid) || 0) + netQty);
  }

  const positiveIds = uniqueIds.filter((id) => (qtyByProd.get(id) || 0) > 0);
  const zeroIds = uniqueIds.filter((id) => (qtyByProd.get(id) || 0) <= 0);
  const nowStr = new Date().toISOString();
  const movements = [];

  if (positiveIds.length > 0) {
    const [products, pricelistRules] = await Promise.all([
      texansaExec('product.product', 'read', [positiveIds], {
        fields: [
          'id', 'default_code', 'barcode', 'display_name', 'name',
          'product_tmpl_id', 'categ_id', 'uom_id', 'list_price', 'lst_price', 'image_128', 'active'
        ]
      }),
      loadActivePricelistRules(outlet.odoo_pricelist_id)
    ]);

    const payloads = (products || [])
      .filter((p) => p.active !== false)
      .map((p) => buildCachePayload(outlet.id, p, qtyByProd.get(p.id) || 0, pricelistRules, nowStr));

    if (payloads.length > 0) {
      await supabaseServer
        .from('pos_product_cache')
        .upsert(payloads, { onConflict: 'outlet_id,odoo_product_id' });

      for (const p of payloads) {
        const prevQty = Number(prevMap.get(p.odoo_product_id)?.qty_available || 0);
        const delta = Math.round((p.qty_available - prevQty) * 1000) / 1000;
        if (delta !== 0) {
          movements.push({
            outlet_id: outlet.id,
            odoo_product_id: p.odoo_product_id,
            sku: p.sku,
            product_name: p.name,
            movement_type: movementType,
            qty_change: delta,
            qty_after: p.qty_available,
            reference
          });
        }
      }
    }
  }

  if (zeroIds.length > 0) {
    await supabaseServer
      .from('pos_product_cache')
      .delete()
      .eq('outlet_id', outlet.id)
      .in('odoo_product_id', zeroIds);

    for (const pid of zeroIds) {
      const prev = prevMap.get(pid);
      if (prev && Number(prev.qty_available || 0) > 0) {
        movements.push({
          outlet_id: outlet.id,
          odoo_product_id: pid,
          sku: prev.sku || '',
          product_name: prev.name || '',
          movement_type: movementType,
          qty_change: -Number(prev.qty_available),
          qty_after: 0,
          reference
        });
      }
    }
  }

  await logStockMovements(movements);

  await supabaseServer
    .from('pos_outlets')
    .update({ last_stock_synced_at: nowStr, updated_at: nowStr })
    .eq('id', outlet.id);

  return { updated: positiveIds.length, removed: zeroIds.length };
}

/**
 * Recomputes cached pricelist prices in Supabase for all outlets using `pricelistId`.
 */
export async function syncPricelistPricesForOutlets(pricelistId) {
  const plId = Number(pricelistId);
  if (!plId) return { outlets: 0, updated: 0 };

  const { data: outlets } = await supabaseServer
    .from('pos_outlets')
    .select('*')
    .eq('odoo_pricelist_id', plId)
    .eq('is_active', true);

  if (!outlets || outlets.length === 0) return { outlets: 0, updated: 0 };

  const pricelistRules = await loadActivePricelistRules(plId);
  let totalUpdated = 0;

  for (const outlet of outlets) {
    const { data: cached } = await supabaseServer
      .from('pos_product_cache')
      .select('id, odoo_product_id, price')
      .eq('outlet_id', outlet.id);
    if (!cached || cached.length === 0) continue;

    const prodIds = cached.map((c) => c.odoo_product_id);
    const products = [];
    for (let i = 0; i < prodIds.length; i += 300) {
      const rows = await texansaExec('product.product', 'read', [prodIds.slice(i, i + 300)], {
        fields: ['id', 'product_tmpl_id', 'categ_id', 'list_price', 'lst_price']
      });
      products.push(...(rows || []));
    }
    const prodMap = new Map(products.map((p) => [p.id, p]));
    const nowStr = new Date().toISOString();

    for (const row of cached) {
      const p = prodMap.get(row.odoo_product_id);
      if (!p) continue;
      const nextPrice = computePriceFromRules(p, pricelistRules);
      if (Number(row.price) !== nextPrice) {
        await supabaseServer
          .from('pos_product_cache')
          .update({ price: nextPrice, updated_at: nowStr })
          .eq('id', row.id);
        totalUpdated++;
      }
    }
  }

  return { outlets: outlets.length, updated: totalUpdated };
}

/**
 * Syncs incoming transfers for an outlet from Odoo into Supabase `pos_transfers`.
 */
export async function syncOutletTransfersFromOdoo(outlet) {
  if (!outlet?.odoo_stock_location_id) {
    throw new Error('Outlet belum memiliki odoo_stock_location_id.');
  }

  const pickings = await texansaExec(
    'stock.picking',
    'search_read',
    [[
      ['location_dest_id', 'child_of', outlet.odoo_stock_location_id],
      ['state', 'in', ['assigned', 'confirmed', 'waiting', 'done']]
    ]],
    {
      fields: [
        'id', 'name', 'origin', 'state', 'scheduled_date', 'date_done',
        'location_id', 'location_dest_id', 'partner_id', 'move_ids'
      ],
      order: 'id desc',
      limit: 60
    }
  );

  const allMoveIds = (pickings || []).flatMap((p) => p.move_ids || []);
  const movesByPicking = new Map();
  if (allMoveIds.length > 0) {
    const moves = await texansaExec('stock.move', 'read', [allMoveIds.slice(0, 1000)], {
      fields: ['id', 'picking_id', 'product_id', 'product_uom', 'product_uom_qty', 'quantity', 'state']
    });
    for (const m of moves || []) {
      const pid = m.picking_id?.[0];
      if (!pid) continue;
      if (!movesByPicking.has(pid)) movesByPicking.set(pid, []);
      movesByPicking.get(pid).push({
        id: m.id,
        product_id: m.product_id?.[0],
        product_name: m.product_id?.[1] || '-',
        uom: m.product_uom?.[1] || 'pcs',
        demand_qty: Number(m.product_uom_qty || 0),
        done_qty: Number(m.quantity || 0),
        state: m.state
      });
    }
  }

  const nowStr = new Date().toISOString();
  const rows = (pickings || []).map((p) => ({
    outlet_id: outlet.id,
    odoo_picking_id: p.id,
    name: p.name,
    origin: p.origin || '-',
    state: p.state,
    scheduled_date: p.scheduled_date ? new Date(p.scheduled_date + 'Z').toISOString() : null,
    date_done: p.date_done ? new Date(p.date_done + 'Z').toISOString() : null,
    source_location: p.location_id?.[1] || '-',
    dest_location: p.location_dest_id?.[1] || '-',
    partner_name: p.partner_id?.[1] || '-',
    lines: movesByPicking.get(p.id) || [],
    updated_at: nowStr
  }));

  if (rows.length > 0) {
    await supabaseServer
      .from('pos_transfers')
      .upsert(rows, { onConflict: 'outlet_id,odoo_picking_id' });
  }

  return rows;
}

/**
 * Event-driven webhook handler for a single Odoo `stock.picking`.
 * - Ignores pickings outside Company TEXANSA (#11).
 * - Upserts `pos_transfers` for destination outlet(s).
 * - When `state === 'done'`, refreshes exact stock of affected products in `pos_product_cache`.
 */
export async function syncSinglePickingFromOdoo(pickingId) {
  const pid = Number(pickingId);
  if (!pid) return { skipped: true, reason: 'invalid_picking_id' };

  const [picking] = await texansaExec('stock.picking', 'read', [[pid]], {
    fields: [
      'id', 'name', 'origin', 'state', 'company_id', 'scheduled_date', 'date_done',
      'location_id', 'location_dest_id', 'partner_id', 'move_ids'
    ]
  });

  if (!picking) return { skipped: true, reason: 'not_found' };
  if (picking.company_id?.[0] !== TEXANSA_COMPANY_ID) {
    return { skipped: true, reason: 'non_texansa_company', company_id: picking.company_id?.[0] };
  }

  const { data: outlets } = await supabaseServer
    .from('pos_outlets')
    .select('*')
    .eq('is_active', true);
  if (!outlets || outlets.length === 0) {
    return { skipped: true, reason: 'no_active_outlets' };
  }

  // Resolve parent path of source & dest locations to support sub-locations cleanly
  const locIds = [picking.location_id?.[0], picking.location_dest_id?.[0]].filter(Boolean);
  const locs = locIds.length
    ? await texansaExec('stock.location', 'read', [locIds], { fields: ['id', 'parent_path'] })
    : [];
  const locPathMap = new Map((locs || []).map((l) => [l.id, String(l.parent_path || '')]));

  const locationMatchesOutlet = (locId, outletLocId) => {
    if (!locId || !outletLocId) return false;
    if (Number(locId) === Number(outletLocId)) return true;
    const p = locPathMap.get(Number(locId)) || '';
    return p.split('/').includes(String(outletLocId));
  };

  const destOutlets = outlets.filter((o) =>
    locationMatchesOutlet(picking.location_dest_id?.[0], o.odoo_stock_location_id)
  );
  const srcOutlets = outlets.filter((o) =>
    locationMatchesOutlet(picking.location_id?.[0], o.odoo_stock_location_id)
  );

  if (destOutlets.length === 0 && srcOutlets.length === 0) {
    return { skipped: true, reason: 'no_matching_outlet_location' };
  }

  // Read moves
  let lines = [];
  if (picking.move_ids?.length) {
    const moves = await texansaExec('stock.move', 'read', [picking.move_ids], {
      fields: ['id', 'product_id', 'product_uom', 'product_uom_qty', 'quantity', 'state']
    });
    lines = (moves || []).map((m) => ({
      id: m.id,
      product_id: m.product_id?.[0],
      product_name: m.product_id?.[1] || '-',
      uom: m.product_uom?.[1] || 'pcs',
      demand_qty: Number(m.product_uom_qty || 0),
      done_qty: Number(m.quantity || 0),
      state: m.state
    }));
  }

  const nowStr = new Date().toISOString();

  // 1. Update Supabase `pos_transfers` cache for destination outlet(s)
  for (const dest of destOutlets) {
    if (picking.state === 'cancel' || picking.state === 'draft') {
      await supabaseServer
        .from('pos_transfers')
        .delete()
        .eq('outlet_id', dest.id)
        .eq('odoo_picking_id', picking.id);
    } else {
      await supabaseServer
        .from('pos_transfers')
        .upsert(
          {
            outlet_id: dest.id,
            odoo_picking_id: picking.id,
            name: picking.name,
            origin: picking.origin || '-',
            state: picking.state,
            scheduled_date: picking.scheduled_date ? new Date(picking.scheduled_date + 'Z').toISOString() : null,
            date_done: picking.date_done ? new Date(picking.date_done + 'Z').toISOString() : null,
            source_location: picking.location_id?.[1] || '-',
            dest_location: picking.location_dest_id?.[1] || '-',
            partner_name: picking.partner_id?.[1] || '-',
            lines,
            updated_at: nowStr
          },
          { onConflict: 'outlet_id,odoo_picking_id' }
        );
    }
  }

  // 2. When picking is DONE, sync exact stock of affected products in Supabase `pos_product_cache`
  const affectedProdIds = lines.map((l) => l.product_id).filter(Boolean);
  const stockUpdates = [];
  if (picking.state === 'done' && affectedProdIds.length > 0) {
    for (const dest of destOutlets) {
      const r = await syncSpecificProductsForOutlet(dest, affectedProdIds, {
        movementType: 'transfer_in',
        reference: picking.name
      });
      stockUpdates.push({ outlet: dest.code, dir: 'in', ...r });
    }
    for (const src of srcOutlets) {
      const r = await syncSpecificProductsForOutlet(src, affectedProdIds, {
        movementType: 'transfer_out',
        reference: picking.name
      });
      stockUpdates.push({ outlet: src.code, dir: 'out', ...r });
    }
  }

  return {
    success: true,
    picking_name: picking.name,
    state: picking.state,
    dest_outlets: destOutlets.map((o) => o.code),
    src_outlets: srcOutlets.map((o) => o.code),
    stock_updates: stockUpdates
  };
}
