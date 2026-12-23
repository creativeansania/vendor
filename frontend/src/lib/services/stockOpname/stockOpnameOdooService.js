import { adminOdooClient } from '../../odoo/odooClient.js';
import {
  DEFAULT_SO_LOT,
  SO_SHEET_BY_KEY,
  SO_WAREHOUSE_BY_CODE,
  resolveInventoryAccountForItem
} from './stockOpnameConfig.js';

const CATALOG_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const catalogCache = new Map();

function mapOdooProduct(p, fallbackUom = 'pcs') {
  return {
    id: p.id,
    sku: p.default_code || '',
    display_name: p.display_name || p.name || '',
    uom: Array.isArray(p.uom_id) ? p.uom_id[1] : fallbackUom,
    tracking: p.tracking || 'none',
    category: Array.isArray(p.categ_id) ? p.categ_id[1] : ''
  };
}

/**
 * Search products by Sheet category & Nama - Variant tokens.
 * - For FG, Greige, Testing: cached in memory (10m) for instant multi-token search without hammering Odoo.
 * - For KAIN (30k+ variants): server-side Odoo search with multi-token ilike domain (limit 40).
 */
export async function searchSoProducts({ sheet, query = '', limit = 35 }) {
  const sheetDef = SO_SHEET_BY_KEY[sheet];
  if (!sheetDef) throw new Error(`Sheet "${sheet}" tidak dikenal.`);
  if (sheetDef.manualOnly || !sheetDef.odooDomain) {
    return [];
  }

  const tokens = String(query || '')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  await adminOdooClient.authenticate();

  // Large catalog (KAIN 30k+): direct Odoo filtered search
  if (sheetDef.serverSearchOnly) {
    if (tokens.length === 0) {
      const sample = await adminOdooClient.executeKw(
        'product.product',
        'search_read',
        [sheetDef.odooDomain],
        {
          fields: ['id', 'default_code', 'display_name', 'uom_id', 'tracking', 'categ_id'],
          limit: Math.min(25, limit),
          order: 'default_code asc, id asc'
        }
      );
      return (sample || [])
        .map((p) => mapOdooProduct(p, sheetDef.defaultUom))
        .sort((a, b) => a.display_name.localeCompare(b.display_name));
    }

    const domain = [...sheetDef.odooDomain];
    for (const tok of tokens.slice(0, 5)) {
      domain.push(
        '|',
        '|',
        ['name', 'ilike', tok],
        ['default_code', 'ilike', tok],
        ['product_template_attribute_value_ids.name', 'ilike', tok]
      );
    }

    const rows = await adminOdooClient.executeKw(
      'product.product',
      'search_read',
      [domain],
      {
        fields: ['id', 'default_code', 'display_name', 'uom_id', 'tracking', 'categ_id'],
        limit: Math.min(50, limit),
        order: 'default_code asc, id asc'
      }
    );
    return (rows || [])
      .map((p) => mapOdooProduct(p, sheetDef.defaultUom))
      .sort((a, b) => a.display_name.localeCompare(b.display_name));
  }

  // Medium/Small catalog (TESTING, GREIGE, 7 FG): cached for instant multi-keyword search
  const cached = catalogCache.get(sheetDef.key);
  let allProducts = null;
  if (cached && Date.now() - cached.ts < CATALOG_CACHE_TTL_MS) {
    allProducts = cached.items;
  } else {
    const rows = await adminOdooClient.executeKw(
      'product.product',
      'search_read',
      [sheetDef.odooDomain],
      {
        fields: ['id', 'default_code', 'display_name', 'uom_id', 'tracking', 'categ_id'],
        limit: 1500,
        order: 'default_code asc, id asc'
      }
    );
    allProducts = (rows || [])
      .map((p) => mapOdooProduct(p, sheetDef.defaultUom))
      .sort((a, b) => a.display_name.localeCompare(b.display_name));
    catalogCache.set(sheetDef.key, { ts: Date.now(), items: allProducts });
  }

  if (tokens.length === 0) {
    return allProducts.slice(0, limit);
  }

  const filtered = allProducts.filter((p) => {
    const hay = `${p.sku} ${p.display_name}`.toLowerCase();
    return tokens.every((t) => hay.includes(t));
  });

  return filtered.slice(0, limit);
}

/**
 * Fetch current Odoo On Hand quantities in the given warehouse locations for a list of product IDs.
 */
export async function getOdooOnHandMap({ warehouseCodes = ['WHGB', 'WHSX', 'WHRDM'], productIds = [] }) {
  const cleanProdIds = Array.from(new Set(productIds.map(Number).filter((n) => n > 0)));
  if (cleanProdIds.length === 0) return {};

  const locationIds = warehouseCodes
    .map((c) => SO_WAREHOUSE_BY_CODE[c]?.locationId)
    .filter(Boolean);
  if (locationIds.length === 0) return {};

  await adminOdooClient.authenticate();

  const quants = await adminOdooClient.executeKw(
    'stock.quant',
    'search_read',
    [
      [
        ['location_id', 'in', locationIds],
        ['product_id', 'in', cleanProdIds]
      ]
    ],
    {
      fields: ['id', 'location_id', 'product_id', 'lot_id', 'quantity'],
      limit: 5000
    }
  );

  // Map by `${locationId}|${productId}` -> product total AND `${locationId}|${productId}|${LOT}` -> lot total
  const totals = {};
  for (const q of quants || []) {
    const locId = q.location_id?.[0];
    const prodId = q.product_id?.[0];
    if (!locId || !prodId) continue;
    const qty = Number(q.quantity || 0);
    const prodKey = `${locId}|${prodId}`;
    totals[prodKey] = Math.round(((totals[prodKey] || 0) + qty) * 1000) / 1000;

    const lotName = String(q.lot_id?.[1] || '').trim().toUpperCase();
    if (lotName) {
      const lotKey = `${locId}|${prodId}|${lotName}`;
      totals[lotKey] = Math.round(((totals[lotKey] || 0) + qty) * 1000) / 1000;
    }
  }
  return totals;
}

/**
 * Fetch product standard_price (Cost/HPP) map by product_id.
 */
export async function getOdooProductCostMap(productIds = []) {
  const cleanProdIds = Array.from(new Set(productIds.map(Number).filter((n) => n > 0)));
  if (cleanProdIds.length === 0) return {};

  await adminOdooClient.authenticate();
  const rows = await adminOdooClient.executeKw(
    'product.product',
    'read',
    [cleanProdIds, ['id', 'standard_price']]
  );

  const costMap = {};
  for (const p of rows || []) {
    costMap[p.id] = Number(p.standard_price || 0);
  }
  return costMap;
}

/**
 * Create a balanced DRAFT Journal Entry in Odoo for Stock Opname differences:
 * - GREIGE & KAIN -> 1171 Persediaan Bahan Baku (4191)
 * - FG / Kerudung -> 1175 Persediaan Barang Jadi (4195)
 * - Diff < 0 (Shortage): Debit Difference Loss / Credit Inventory
 * - Diff > 0 (Surplus):  Debit Inventory / Credit Difference Gain
 */
export async function createAccountingDraftJournalEntry({
  items = [],
  lossAccountId = 161,
  gainAccountId = 160,
  journalId = 16,
  checkedBy = 'Accounting',
  jeDate = ''
}) {
  const validItems = (items || []).filter((it) => Number(it.odoo_product_id) > 0);
  if (validItems.length === 0) {
    throw new Error('Tidak ada item Odoo valid untuk dibuatkan Journal Entry.');
  }

  const moveLines = [];
  let totalLoss = 0;
  let totalGain = 0;
  let valuedItemCount = 0;

  for (const it of validItems) {
    const diffQty = Number(it.diff_qty || 0);
    const cost = Number(it.unit_cost || 0);
    const rawVal = diffQty * cost;
    const absAmount = Math.round(Math.abs(rawVal) * 100) / 100;
    if (absAmount <= 0) continue;

    valuedItemCount += 1;
    const invAcc = resolveInventoryAccountForItem(it.sheet, it.uom);
    const skuTag = it.sku && it.sku !== '-' ? `[${it.sku}] ` : '';
    const lotTag = it.lot_name ? ` (Lot: ${it.lot_name})` : '';
    const signStr = diffQty > 0 ? `+${diffQty}` : `${diffQty}`;
    const desc = `SO [${it.warehouse_code}] ${skuTag}${it.product_name}${lotTag} (${signStr} ${it.uom} @ ${Math.round(cost)})`;

    if (diffQty > 0) {
      // Surplus / Gain: Debit Inventory, Credit Difference Gain
      totalGain = Math.round((totalGain + absAmount) * 100) / 100;
      moveLines.push([
        0,
        0,
        {
          account_id: invAcc.id,
          product_id: Number(it.odoo_product_id),
          quantity: Math.abs(diffQty),
          name: desc,
          debit: absAmount,
          credit: 0
        }
      ]);
      moveLines.push([
        0,
        0,
        {
          account_id: Number(gainAccountId),
          product_id: Number(it.odoo_product_id),
          quantity: Math.abs(diffQty),
          name: `Gain ${desc}`,
          debit: 0,
          credit: absAmount
        }
      ]);
    } else {
      // Shortage / Loss: Debit Difference Loss, Credit Inventory
      totalLoss = Math.round((totalLoss + absAmount) * 100) / 100;
      moveLines.push([
        0,
        0,
        {
          account_id: Number(lossAccountId),
          product_id: Number(it.odoo_product_id),
          quantity: Math.abs(diffQty),
          name: `Loss ${desc}`,
          debit: absAmount,
          credit: 0
        }
      ]);
      moveLines.push([
        0,
        0,
        {
          account_id: invAcc.id,
          product_id: Number(it.odoo_product_id),
          quantity: Math.abs(diffQty),
          name: desc,
          debit: 0,
          credit: absAmount
        }
      ]);
    }
  }

  if (moveLines.length === 0) {
    return {
      created: false,
      je_id: null,
      je_name: null,
      valued_item_count: 0,
      total_loss: 0,
      total_gain: 0,
      message: 'Semua item terpilih memiliki nilai selisih Rp 0 (tidak perlu Journal Entry).'
    };
  }

  await adminOdooClient.authenticate();

  const whSet = Array.from(new Set(validItems.map((i) => i.warehouse_code))).join(',');
  const sheetSet = Array.from(new Set(validItems.map((i) => i.sheet))).slice(0, 3).join(',');
  const dateStr = jeDate && /^\d{4}-\d{2}-\d{2}$/.test(jeDate)
    ? jeDate
    : new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);

  const jeId = await adminOdooClient.executeKw('account.move', 'create', [
    {
      move_type: 'entry',
      journal_id: Number(journalId),
      company_id: 1,
      date: dateStr,
      ref: `Stock Opname [${whSet}] ${sheetSet} (${valuedItemCount} SKU · Cek: ${checkedBy})`,
      line_ids: moveLines
    }
  ]);

  const createdRows = await adminOdooClient.executeKw('account.move', 'read', [
    [jeId],
    ['id', 'name', 'state', 'ref', 'date', 'amount_total']
  ]);
  const createdJe = createdRows?.[0] || { id: jeId, name: `Draft #${jeId}`, state: 'draft' };

  return {
    created: true,
    je_id: createdJe.id,
    je_name: createdJe.name && createdJe.name !== '/' ? createdJe.name : `Draft JE #${createdJe.id}`,
    je_url: `${(process.env.ODOO_URL || 'https://kanti-sehati-sukses.odoo.com').replace(/\/$/, '')}/odoo/accounting/journal-entries/${createdJe.id}`,
    state: createdJe.state || 'draft',
    date: createdJe.date || dateStr,
    valued_item_count: valuedItemCount,
    total_loss: totalLoss,
    total_gain: totalGain
  };
}

/**
 * Fetch existing lots for a product in a specific warehouse (plus recent lots of that product).
 */
export async function getProductLotsInWarehouse({ productId, warehouseCode = 'WHGB' }) {
  const pid = Number(productId);
  if (!pid) return [];

  const wh = SO_WAREHOUSE_BY_CODE[warehouseCode];
  await adminOdooClient.authenticate();

  const byName = new Map();

  if (wh) {
    const quants = await adminOdooClient.executeKw(
      'stock.quant',
      'search_read',
      [
        [
          ['location_id', '=', wh.locationId],
          ['product_id', '=', pid],
          ['lot_id', '!=', false]
        ]
      ],
      { fields: ['lot_id', 'quantity'], limit: 30, order: 'quantity desc' }
    );

    for (const q of quants || []) {
      const lotId = q.lot_id?.[0];
      const lotName = String(q.lot_id?.[1] || '').trim();
      if (!lotName) continue;
      const prev = byName.get(lotName);
      byName.set(lotName, {
        lot_id: lotId,
        lot_name: lotName,
        qty_in_wh: Math.round(((prev?.qty_in_wh || 0) + Number(q.quantity || 0)) * 1000) / 1000
      });
    }
  }

  // If no quant in this warehouse yet, fetch latest known stock.lot records for this product
  if (byName.size === 0) {
    const lots = await adminOdooClient.executeKw(
      'stock.lot',
      'search_read',
      [[['product_id', '=', pid]]],
      { fields: ['id', 'name'], limit: 10, order: 'id desc' }
    );
    for (const l of lots || []) {
      const lotName = String(l.name || '').trim();
      if (lotName && !byName.has(lotName)) {
        byName.set(lotName, { lot_id: l.id, lot_name: lotName, qty_in_wh: 0 });
      }
    }
  }

  return Array.from(byName.values()).sort((a, b) => b.qty_in_wh - a.qty_in_wh);
}

/**
 * Find existing stock.lot or create a new one for a lot-tracked product.
 */
export async function findOrCreateOdooLot({ productId, lotName, companyId = 1 }) {
  const cleanName = String(lotName || DEFAULT_SO_LOT).trim() || DEFAULT_SO_LOT;
  const existing = await adminOdooClient.executeKw(
    'stock.lot',
    'search_read',
    [
      [
        ['product_id', '=', Number(productId)],
        ['name', '=', cleanName],
        ['company_id', '=', companyId]
      ]
    ],
    { fields: ['id', 'name'], limit: 1 }
  );

  if (existing && existing.length > 0) {
    return existing[0].id;
  }

  return adminOdooClient.executeKw('stock.lot', 'create', [
    {
      name: cleanName,
      product_id: Number(productId),
      company_id: companyId
    }
  ]);
}

/**
 * Push SELECTED Stock Opname recap items to Odoo Physical Inventory (all sheets allowed!).
 * - Supports selecting specific items across any warehouse/sheet via `selectedKeys`.
 * - Automatically handles `tracking = 'lot'` (find/create stock.lot, default SO-2026).
 * - Optionally zeroes other old lots of the selected products in the same warehouse (`zeroOtherLotsOnSelected`).
 * - Optionally zeroes uncounted non-zero products belonging to `zeroUncountedSheet` in `zeroUncountedWarehouse`.
 */
export async function applySelectedOpnameToOdoo({
  recapItems = [],
  selectedKeys = [],
  zeroOtherLotsOnSelected = true,
  zeroUncountedInSheet = false,
  zeroUncountedWarehouse = '',
  zeroUncountedSheet = '',
  applyImmediately = false
}) {
  const selectedKeySet = new Set((selectedKeys || []).map(String).filter(Boolean));
  const chosenRecaps = recapItems.filter(
    (r) => selectedKeySet.has(r.key) && Number(r.odoo_product_id) > 0 && SO_WAREHOUSE_BY_CODE[r.warehouse_code]
  );

  if (chosenRecaps.length === 0 && !zeroUncountedInSheet) {
    throw new Error('Pilih minimal 1 produk Odoo dari tabel rekap untuk di-upload.');
  }

  await adminOdooClient.authenticate();

  // Fetch product metadata (tracking & display_name) for all chosen products
  const chosenProdIds = Array.from(new Set(chosenRecaps.map((r) => Number(r.odoo_product_id))));
  const prodById = new Map();
  if (chosenProdIds.length > 0) {
    const prodRows = await adminOdooClient.executeKw(
      'product.product',
      'search_read',
      [[['id', 'in', chosenProdIds]]],
      { fields: ['id', 'display_name', 'default_code', 'tracking'], limit: chosenProdIds.length + 10 }
    );
    for (const p of prodRows || []) prodById.set(p.id, p);
  }

  // Group desired targets by `${locationId}|${productId}|${LOT}`
  const targets = new Map();
  const touchedLocProdPairs = new Set();
  const involvedLocationIds = new Set();

  for (const item of chosenRecaps) {
    const wh = SO_WAREHOUSE_BY_CODE[item.warehouse_code];
    const pid = Number(item.odoo_product_id);
    const prod = prodById.get(pid);
    if (!wh || !prod) continue;

    const needsLot = prod.tracking === 'lot';
    const effectiveLot = needsLot
      ? String(item.lot_name || DEFAULT_SO_LOT).trim() || DEFAULT_SO_LOT
      : '';
    const key = `${wh.locationId}|${pid}|${effectiveLot.toUpperCase()}`;
    const prev = targets.get(key);
    targets.set(key, {
      warehouse_code: wh.code,
      location_id: wh.locationId,
      product_id: pid,
      product_name: prod.display_name || item.product_name,
      lot_name: effectiveLot,
      qty: Math.round(((prev?.qty || 0) + Number(item.total_qty || 0)) * 1000) / 1000
    });
    touchedLocProdPairs.add(`${wh.locationId}|${pid}`);
    involvedLocationIds.add(wh.locationId);
  }

  // Read existing quants for the chosen (location, product) combinations
  const existingQuants = [];
  if (chosenProdIds.length > 0 && involvedLocationIds.size > 0) {
    const qRows = await adminOdooClient.executeKw(
      'stock.quant',
      'search_read',
      [
        [
          ['location_id', 'in', Array.from(involvedLocationIds)],
          ['product_id', 'in', chosenProdIds]
        ]
      ],
      { fields: ['id', 'location_id', 'product_id', 'lot_id', 'quantity'], limit: 5000 }
    );
    existingQuants.push(...(qRows || []));
  }

  const quantByKey = new Map();
  for (const q of existingQuants) {
    const locId = q.location_id?.[0];
    const pid = q.product_id?.[0];
    if (!locId || !pid) continue;
    const lotName = String(q.lot_id?.[1] || '').trim().toUpperCase();
    quantByKey.set(`${locId}|${pid}|${lotName}`, q);
  }

  const touchedQuantIds = [];
  const handledQuantIds = new Set();
  const report = [];

  // 1. Write/Create Counted for all selected SO targets
  for (const [key, target] of targets.entries()) {
    const existingQ = quantByKey.get(key);
    let quantId = existingQ?.id || null;

    if (quantId) {
      await adminOdooClient.executeKw(
        'stock.quant',
        'write',
        [[quantId], { inventory_quantity: target.qty, inventory_quantity_set: true }],
        { context: { inventory_mode: true } }
      );
    } else {
      const createVals = {
        location_id: target.location_id,
        product_id: target.product_id,
        inventory_quantity: target.qty,
        inventory_quantity_set: true
      };
      if (target.lot_name) {
        createVals.lot_id = await findOrCreateOdooLot({
          productId: target.product_id,
          lotName: target.lot_name
        });
      }
      quantId = await adminOdooClient.executeKw('stock.quant', 'create', [createVals], {
        context: { inventory_mode: true }
      });
    }

    touchedQuantIds.push(quantId);
    handledQuantIds.add(quantId);
    report.push({
      warehouse_code: target.warehouse_code,
      product_id: target.product_id,
      product_name: target.product_name,
      lot_name: target.lot_name || '',
      quant_id: quantId,
      previous_on_hand: existingQ ? Number(existingQ.quantity || 0) : 0,
      counted_set_to: target.qty,
      action: 'counted_from_so'
    });
  }

  // 2. Optionally zero other old lots on the SELECTED products in the same warehouse
  if (zeroOtherLotsOnSelected) {
    for (const q of existingQuants) {
      if (handledQuantIds.has(q.id)) continue;
      if (Number(q.quantity || 0) === 0) continue;
      const locId = q.location_id?.[0];
      const pid = q.product_id?.[0];
      if (!touchedLocProdPairs.has(`${locId}|${pid}`)) continue;

      const wh = Object.values(SO_WAREHOUSE_BY_CODE).find((w) => w.locationId === locId);
      const prod = prodById.get(pid);

      await adminOdooClient.executeKw(
        'stock.quant',
        'write',
        [[q.id], { inventory_quantity: 0, inventory_quantity_set: true }],
        { context: { inventory_mode: true } }
      );

      touchedQuantIds.push(q.id);
      handledQuantIds.add(q.id);
      report.push({
        warehouse_code: wh?.code || String(locId),
        product_id: pid,
        product_name: prod?.display_name || q.product_id?.[1] || `#${pid}`,
        lot_name: q.lot_id?.[1] || '',
        quant_id: q.id,
        previous_on_hand: Number(q.quantity || 0),
        counted_set_to: 0,
        action: 'zeroed_old_lot'
      });
    }
  }

  // 3. Optionally zero ALL uncounted non-zero products in the specified (warehouse, sheet)
  if (zeroUncountedInSheet) {
    const wh = SO_WAREHOUSE_BY_CODE[zeroUncountedWarehouse];
    const sheetDef = SO_SHEET_BY_KEY[zeroUncountedSheet];
    if (!wh || !sheetDef || !sheetDef.odooDomain) {
      throw new Error('Untuk men-nolkan produk lain yang tidak terhitung, pilih dulu 1 Gudang dan 1 Sheet spesifik di filter.');
    }

    const whNonZeroQuants = await adminOdooClient.executeKw(
      'stock.quant',
      'search_read',
      [
        [
          ['location_id', '=', wh.locationId],
          ['quantity', '!=', 0]
        ]
      ],
      { fields: ['id', 'product_id', 'lot_id', 'quantity'], limit: 10000 }
    );

    const candidateProdIds = Array.from(
      new Set((whNonZeroQuants || []).map((q) => q.product_id?.[0]).filter(Boolean))
    );

    if (candidateProdIds.length > 0) {
      const matchingSheetProdIds = new Set(
        await adminOdooClient.executeKw('product.product', 'search', [
          [...sheetDef.odooDomain, ['id', 'in', candidateProdIds]]
        ])
      );

      for (const q of whNonZeroQuants || []) {
        if (handledQuantIds.has(q.id)) continue;
        const pid = q.product_id?.[0];
        if (!matchingSheetProdIds.has(pid)) continue;

        await adminOdooClient.executeKw(
          'stock.quant',
          'write',
          [[q.id], { inventory_quantity: 0, inventory_quantity_set: true }],
          { context: { inventory_mode: true } }
        );

        touchedQuantIds.push(q.id);
        handledQuantIds.add(q.id);
        report.push({
          warehouse_code: wh.code,
          product_id: pid,
          product_name: q.product_id?.[1] || `#${pid}`,
          lot_name: q.lot_id?.[1] || '',
          quant_id: q.id,
          previous_on_hand: Number(q.quantity || 0),
          counted_set_to: 0,
          action: 'zeroed_uncounted'
        });
      }
    }
  }

  if (applyImmediately && touchedQuantIds.length > 0) {
    // Apply in chunks of 100 to avoid Odoo RPC timeout on large batches
    for (let i = 0; i < touchedQuantIds.length; i += 100) {
      const chunk = touchedQuantIds.slice(i, i + 100);
      await adminOdooClient.executeKw(
        'stock.quant',
        'action_apply_inventory',
        [chunk],
        { context: { inventory_mode: true } }
      );
    }
  }

  return {
    applied: Boolean(applyImmediately),
    updated_count: report.length,
    report
  };
}

/**
 * SANDBOX TEST PUSH TO ODOO (Strictly restricted to TESTING products only!).
 * Supports both tracking='none' and tracking='lot' (auto-resolves/creates lot, defaults to SO-2026).
 */
export async function applyTestingOpnameToOdoo({
  warehouseCode,
  recapItems = [],
  zeroUncountedTesting = true,
  applyImmediately = false
}) {
  const wh = SO_WAREHOUSE_BY_CODE[warehouseCode];
  if (!wh) throw new Error(`Gudang ${warehouseCode} tidak valid.`);

  await adminOdooClient.authenticate();

  // Strictly fetch ONLY official TESTING products so real stock can NEVER be touched!
  const testingDef = SO_SHEET_BY_KEY.TESTING;
  const testingProds = await adminOdooClient.executeKw(
    'product.product',
    'search_read',
    [testingDef.odooDomain],
    { fields: ['id', 'display_name', 'default_code', 'tracking'], limit: 50 }
  );
  const prodById = new Map((testingProds || []).map((p) => [p.id, p]));
  const allowedTestingIds = new Set(prodById.keys());

  // Build desired target qty per (product_id, lot_name) in this warehouse
  const targets = new Map();
  for (const item of recapItems) {
    if (item.sheet !== 'TESTING' || item.warehouse_code !== wh.code) continue;
    const pid = Number(item.odoo_product_id);
    if (!allowedTestingIds.has(pid)) continue;
    const prod = prodById.get(pid);
    const needsLot = prod?.tracking === 'lot';
    const effectiveLot = needsLot
      ? String(item.lot_name || DEFAULT_SO_LOT).trim() || DEFAULT_SO_LOT
      : '';
    const key = `${pid}|${effectiveLot.toUpperCase()}`;
    const prev = targets.get(key);
    targets.set(key, {
      product_id: pid,
      lot_name: effectiveLot,
      qty: Math.round(((prev?.qty || 0) + Number(item.total_qty || 0)) * 1000) / 1000
    });
  }

  // Read ALL existing quants in this warehouse for TESTING products (including all lots)
  const existingQuants = await adminOdooClient.executeKw(
    'stock.quant',
    'search_read',
    [
      [
        ['location_id', '=', wh.locationId],
        ['product_id', 'in', Array.from(allowedTestingIds)]
      ]
    ],
    { fields: ['id', 'product_id', 'lot_id', 'quantity', 'inventory_quantity', 'inventory_quantity_set'], limit: 500 }
  );

  const quantByKey = new Map();
  for (const q of existingQuants || []) {
    const pid = q.product_id?.[0];
    if (!pid) continue;
    const lotName = String(q.lot_id?.[1] || '').trim().toUpperCase();
    quantByKey.set(`${pid}|${lotName}`, q);
  }

  const touchedQuantIds = [];
  const handledQuantIds = new Set();
  const report = [];

  // 1. Apply all counted targets (per product + lot)
  for (const [key, target] of targets.entries()) {
    const prod = prodById.get(target.product_id);
    const existingQ = quantByKey.get(key);
    let quantId = existingQ?.id || null;

    if (quantId) {
      await adminOdooClient.executeKw(
        'stock.quant',
        'write',
        [[quantId], { inventory_quantity: target.qty, inventory_quantity_set: true }],
        { context: { inventory_mode: true } }
      );
    } else {
      const createVals = {
        location_id: wh.locationId,
        product_id: target.product_id,
        inventory_quantity: target.qty,
        inventory_quantity_set: true
      };
      if (target.lot_name) {
        createVals.lot_id = await findOrCreateOdooLot({
          productId: target.product_id,
          lotName: target.lot_name
        });
      }
      quantId = await adminOdooClient.executeKw('stock.quant', 'create', [createVals], {
        context: { inventory_mode: true }
      });
    }

    touchedQuantIds.push(quantId);
    handledQuantIds.add(quantId);
    report.push({
      product_id: target.product_id,
      product_name: prod?.display_name || `#${target.product_id}`,
      lot_name: target.lot_name || '',
      quant_id: quantId,
      previous_on_hand: existingQ ? Number(existingQ.quantity || 0) : 0,
      counted_set_to: target.qty,
      action: 'counted_from_so'
    });
  }

  // 2. Zero all uncounted existing quants (including old lots) if zeroUncountedTesting = true
  if (zeroUncountedTesting) {
    for (const q of existingQuants || []) {
      if (handledQuantIds.has(q.id)) continue;
      if (Number(q.quantity || 0) === 0) continue;
      const pid = q.product_id?.[0];
      const prod = prodById.get(pid);

      await adminOdooClient.executeKw(
        'stock.quant',
        'write',
        [[q.id], { inventory_quantity: 0, inventory_quantity_set: true }],
        { context: { inventory_mode: true } }
      );

      touchedQuantIds.push(q.id);
      report.push({
        product_id: pid,
        product_name: prod?.display_name || q.product_id?.[1] || `#${pid}`,
        lot_name: q.lot_id?.[1] || '',
        quant_id: q.id,
        previous_on_hand: Number(q.quantity || 0),
        counted_set_to: 0,
        action: 'zeroed_uncounted'
      });
    }
  }

  if (applyImmediately && touchedQuantIds.length > 0) {
    await adminOdooClient.executeKw(
      'stock.quant',
      'action_apply_inventory',
      [touchedQuantIds],
      { context: { inventory_mode: true } }
    );
  }

  return {
    warehouse: wh,
    applied: Boolean(applyImmediately),
    updated_count: report.length,
    report
  };
}
