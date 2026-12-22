import { NextResponse } from 'next/server';
import {
  listSoEntries,
  aggregateSoRecap,
  getSoConfig,
  saveSoConfig,
  fullSyncToGoogleSheet
} from '@/lib/services/stockOpname/stockOpnameRepo';
import {
  getOdooOnHandMap,
  applyTestingOpnameToOdoo,
  applySelectedOpnameToOdoo
} from '@/lib/services/stockOpname/stockOpnameOdooService';

export const maxDuration = 60;

export async function GET(req) {
  const { searchParams } = new URL(req.url);
  try {
    const sheet = String(searchParams.get('sheet') || '').trim();
    const warehouse = String(searchParams.get('warehouse') || '').trim();
    const includeOdoo = searchParams.get('include_odoo') === '1';

    const [entries, config] = await Promise.all([
      listSoEntries({ sheet, warehouseCode: warehouse, limit: 3000 }),
      getSoConfig()
    ]);

    const recaps = aggregateSoRecap(entries);

    let onHandMap = {};
    if (includeOdoo && recaps.length > 0) {
      const prodIds = recaps.map((r) => r.odoo_product_id).filter(Boolean);
      const whCodes = warehouse ? [warehouse] : ['WHGB', 'WHSX', 'WHRDM'];
      try {
        onHandMap = await getOdooOnHandMap({ warehouseCodes: whCodes, productIds: prodIds });
      } catch (odooErr) {
        console.warn('[API /api/stock-opname/recap] Odoo On Hand fetch warning:', odooErr.message);
      }
    }

    const enrichedRecaps = recaps.map((r) => {
      const lotSuffix = String(r.lot_name || '').trim().toUpperCase();
      const lotKey =
        r.location_id && r.odoo_product_id && lotSuffix
          ? `${r.location_id}|${r.odoo_product_id}|${lotSuffix}`
          : null;
      const prodKey = r.location_id && r.odoo_product_id ? `${r.location_id}|${r.odoo_product_id}` : null;
      const odooOnHand =
        lotKey && onHandMap[lotKey] !== undefined
          ? onHandMap[lotKey]
          : prodKey && onHandMap[prodKey] !== undefined
            ? onHandMap[prodKey]
            : null;
      return {
        ...r,
        odoo_on_hand: odooOnHand,
        diff_qty:
          odooOnHand !== null ? Math.round((r.total_qty - odooOnHand) * 1000) / 1000 : null
      };
    });

    const summaryBySheet = {};
    for (const e of entries) {
      if (!summaryBySheet[e.sheet]) {
        summaryBySheet[e.sheet] = { entries: 0, total_qty: 0 };
      }
      summaryBySheet[e.sheet].entries += 1;
      summaryBySheet[e.sheet].total_qty =
        Math.round((summaryBySheet[e.sheet].total_qty + Number(e.qty || 0)) * 1000) / 1000;
    }

    return NextResponse.json({
      success: true,
      total_entries: entries.length,
      total_unique_items: enrichedRecaps.length,
      summary_by_sheet: summaryBySheet,
      recaps: enrichedRecaps,
      entries: entries.slice(0, 200),
      sheet_connected: Boolean(config.google_sheet_webhook_url),
      google_sheet_view_url: config.google_sheet_view_url || '',
      session_label: config.session_label || 'Stock Opname 2026'
    });
  } catch (err) {
    console.error('[API /api/stock-opname/recap GET] Error:', err);
    return NextResponse.json({ success: false, message: err.message }, { status: 500 });
  }
}

export async function POST(req) {
  try {
    const body = await req.json();
    const action = String(body?.action || '').trim();

    if (action === 'save_config') {
      const saved = await saveSoConfig({
        google_sheet_webhook_url: body?.google_sheet_webhook_url,
        google_sheet_view_url: body?.google_sheet_view_url,
        session_label: body?.session_label
      });
      return NextResponse.json({ success: true, config: saved });
    }

    if (action === 'full_sync_sheet') {
      const cfg = await getSoConfig();
      const targetUrl = String(body?.google_sheet_webhook_url || cfg.google_sheet_webhook_url || '').trim();
      const result = await fullSyncToGoogleSheet(targetUrl);
      return NextResponse.json({ success: true, ...result });
    }

    if (action === 'push_selected_odoo') {
      const selectedKeys = Array.isArray(body?.selected_keys) ? body.selected_keys : [];
      const zeroOtherLotsOnSelected = body?.zero_other_lots_on_selected !== false;
      const zeroUncountedInSheet = Boolean(body?.zero_uncounted_in_sheet);
      const zeroUncountedWarehouse = String(body?.warehouse_code || '').trim();
      const zeroUncountedSheet = String(body?.sheet || '').trim();
      const applyImmediately = Boolean(body?.apply_immediately);

      const entries = await listSoEntries({ limit: 5000 });
      const recaps = aggregateSoRecap(entries);

      const result = await applySelectedOpnameToOdoo({
        recapItems: recaps,
        selectedKeys,
        zeroOtherLotsOnSelected,
        zeroUncountedInSheet,
        zeroUncountedWarehouse,
        zeroUncountedSheet,
        applyImmediately
      });

      return NextResponse.json({ success: true, ...result });
    }

    if (action === 'push_testing_odoo') {
      const warehouseCode = String(body?.warehouse_code || 'WHGB').trim();
      const zeroUncounted = body?.zero_uncounted !== false;
      const applyImmediately = Boolean(body?.apply_immediately);

      const entries = await listSoEntries({ sheet: 'TESTING', warehouseCode, limit: 2000 });
      const recaps = aggregateSoRecap(entries);

      const result = await applyTestingOpnameToOdoo({
        warehouseCode,
        recapItems: recaps,
        zeroUncountedTesting: zeroUncounted,
        applyImmediately
      });

      return NextResponse.json({ success: true, ...result });
    }

    return NextResponse.json({ success: false, message: `Action "${action}" tidak dikenal.` }, { status: 400 });
  } catch (err) {
    console.error('[API /api/stock-opname/recap POST] Error:', err);
    return NextResponse.json({ success: false, message: err.message }, { status: 400 });
  }
}
