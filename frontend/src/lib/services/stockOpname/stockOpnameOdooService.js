import { adminOdooClient } from '../../odoo/odooClient.js';
import { SO_SHEET_BY_KEY, SO_WAREHOUSE_BY_CODE } from './stockOpnameConfig.js';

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

  // Map by `${locationId}|${productId}` -> total qty (and per lot if needed)
  const totals = {};
  for (const q of quants || []) {
    const locId = q.location_id?.[0];
    const prodId = q.product_id?.[0];
    if (!locId || !prodId) continue;
    const key = `${locId}|${prodId}`;
    totals[key] = Math.round(((totals[key] || 0) + Number(q.quantity || 0)) * 1000) / 1000;
  }
  return totals;
}

/**
 * SANDBOX TEST PUSH TO ODOO (Strictly restricted to TESTING products only!).
 * Sets Counted = total SO qty for counted TESTING products in the selected warehouse,
 * and optionally sets Counted = 0 for uncounted TESTING products in that warehouse,
 * then applies inventory adjustment in Odoo.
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
    { fields: ['id', 'display_name', 'default_code'], limit: 50 }
  );
  const allowedTestingIds = new Set((testingProds || []).map((p) => p.id));

  // Build desired target qty per product_id in this warehouse
  const targetByProdId = new Map();
  for (const item of recapItems) {
    if (item.sheet !== 'TESTING' || item.warehouse_code !== wh.code) continue;
    const pid = Number(item.odoo_product_id);
    if (!allowedTestingIds.has(pid)) continue;
    targetByProdId.set(pid, (targetByProdId.get(pid) || 0) + Number(item.total_qty || 0));
  }

  // Read existing quants in this warehouse for TESTING products
  const existingQuants = await adminOdooClient.executeKw(
    'stock.quant',
    'search_read',
    [
      [
        ['location_id', '=', wh.locationId],
        ['product_id', 'in', Array.from(allowedTestingIds)]
      ]
    ],
    { fields: ['id', 'product_id', 'quantity', 'inventory_quantity', 'inventory_quantity_set'], limit: 200 }
  );

  const quantByProdId = new Map();
  for (const q of existingQuants || []) {
    if (q.product_id?.[0]) quantByProdId.set(q.product_id[0], q);
  }

  const touchedQuantIds = [];
  const report = [];

  for (const prod of testingProds || []) {
    const hasCount = targetByProdId.has(prod.id);
    const existingQ = quantByProdId.get(prod.id);

    if (!hasCount && (!zeroUncountedTesting || !existingQ || Number(existingQ.quantity || 0) === 0)) {
      continue;
    }

    const desiredQty = hasCount ? targetByProdId.get(prod.id) : 0;

    let quantId = existingQ?.id || null;
    if (quantId) {
      await adminOdooClient.executeKw(
        'stock.quant',
        'write',
        [[quantId], { inventory_quantity: desiredQty, inventory_quantity_set: true }],
        { context: { inventory_mode: true } }
      );
    } else {
      quantId = await adminOdooClient.executeKw(
        'stock.quant',
        'create',
        [{
          location_id: wh.locationId,
          product_id: prod.id,
          inventory_quantity: desiredQty,
          inventory_quantity_set: true
        }],
        { context: { inventory_mode: true } }
      );
    }

    touchedQuantIds.push(quantId);
    report.push({
      product_id: prod.id,
      product_name: prod.display_name,
      quant_id: quantId,
      previous_on_hand: existingQ ? Number(existingQ.quantity || 0) : 0,
      counted_set_to: desiredQty,
      action: hasCount ? 'counted_from_so' : 'zeroed_uncounted'
    });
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
