import { NextResponse } from 'next/server';
import {
  listSoEntries,
  aggregateSoRecap,
  getSoConfig,
  saveSoConfig,
  fullSyncToGoogleSheet,
  getRefSheetStockMap,
  getSoApprovalsMap,
  updateSoApprovalsMap,
  findSoDuplicateGroups,
  deleteSoEntriesBulk
} from '@/lib/services/stockOpname/stockOpnameRepo';
import {
  getOdooOnHandMap,
  getOdooProductCostMap,
  applySelectedOpnameToOdoo,
  createAccountingDraftJournalEntry
} from '@/lib/services/stockOpname/stockOpnameOdooService';
import { resolveInventoryAccountForItem } from '@/lib/services/stockOpname/stockOpnameConfig';

export const maxDuration = 60;

const ACCOUNTING_PIN = process.env.SO_ACCOUNTING_PIN || '231226';

function computeApprovalView(recapItem, approvalRecord) {
  if (!approvalRecord) {
    return {
      approval_status: 'pending',
      approval_label: 'Belum Cek Accounting',
      can_upload_odoo: false,
      approval: null
    };
  }

  const qtyChanged =
    approvalRecord.checked_qty !== undefined &&
    Math.round(Number(approvalRecord.checked_qty) * 1000) !==
      Math.round(Number(recapItem.total_qty) * 1000);

  if (qtyChanged) {
    return {
      approval_status: 'stale',
      approval_label: 'Qty Berubah — Cek Ulang',
      can_upload_odoo: false,
      approval: approvalRecord
    };
  }

  if (approvalRecord.status === 'uploaded') {
    return {
      approval_status: 'uploaded',
      approval_label: approvalRecord.uploaded_applied ? 'Uploaded & Applied' : 'Counted di Odoo',
      can_upload_odoo: true,
      approval: approvalRecord
    };
  }

  return {
    approval_status: 'checked',
    approval_label: 'Checked Accounting',
    can_upload_odoo: true,
    approval: approvalRecord
  };
}

export async function GET(req) {
  const { searchParams } = new URL(req.url);
  try {
    const sheet = String(searchParams.get('sheet') || '').trim();
    const warehouse = String(searchParams.get('warehouse') || '').trim();
    const includeOdoo = searchParams.get('include_odoo') === '1';
    const includeRef = searchParams.get('include_ref') !== '0';
    const refreshRef = searchParams.get('refresh_ref') === '1';

    const [entries, config, approvalsRes] = await Promise.all([
      listSoEntries({ sheet, warehouseCode: warehouse, limit: 20000 }),
      getSoConfig(),
      getSoApprovalsMap()
    ]);

    const approvalsMap = approvalsRes.map || {};
    const recaps = aggregateSoRecap(entries);
    const prodIds = recaps.map((r) => r.odoo_product_id).filter(Boolean);

    const [onHandMap, costMap, refSheetData] = await Promise.all([
      includeOdoo && recaps.length > 0
        ? getOdooOnHandMap({
            warehouseCodes: warehouse ? [warehouse] : ['WHGB', 'WHSX', 'WHRDM'],
            productIds: prodIds
          }).catch((odooErr) => {
            console.warn('[API /api/stock-opname/recap] Odoo On Hand fetch warning:', odooErr.message);
            return {};
          })
        : Promise.resolve({}),
      includeOdoo && prodIds.length > 0
        ? getOdooProductCostMap(prodIds).catch((costErr) => {
            console.warn('[API /api/stock-opname/recap] Odoo Cost fetch warning:', costErr.message);
            return {};
          })
        : Promise.resolve({}),
      includeRef && config.ref_stock_sheet_url && recaps.length > 0
        ? getRefSheetStockMap({
            url: config.ref_stock_sheet_url,
            forceRefresh: refreshRef
          }).catch((refErr) => {
            console.warn('[API /api/stock-opname/recap] Ref Sheet fetch warning:', refErr.message);
            return null;
          })
        : Promise.resolve(null)
    ]);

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
            : includeOdoo && r.odoo_product_id
              ? 0
              : null;

      const unitCost = r.odoo_product_id && costMap[r.odoo_product_id] !== undefined
        ? Number(costMap[r.odoo_product_id])
        : null;

      // Match Reference Spreadsheet (2027-STOCK GUDANG) by SKU (+ warehouse if available)
      const normSku = String(r.sku || '').trim().toUpperCase();
      let refSheetStock = null;
      let refSheetScope = null;
      if (refSheetData && normSku && normSku !== '-' && normSku !== 'MANUAL') {
        const whSkuKey = `${r.warehouse_code}|${normSku}`;
        if (refSheetData.by_wh_sku?.[whSkuKey] !== undefined) {
          refSheetStock = Number(refSheetData.by_wh_sku[whSkuKey]);
          refSheetScope = 'wh';
        } else if (refSheetData.by_sku?.[normSku] !== undefined) {
          refSheetStock = Number(refSheetData.by_sku[normSku]);
          refSheetScope = 'all';
        }
      }

      const diffQty = odooOnHand !== null ? Math.round((r.total_qty - odooOnHand) * 1000) / 1000 : null;
      const diffValue =
        diffQty !== null && unitCost !== null ? Math.round(diffQty * unitCost * 100) / 100 : null;

      const diffOdooVsSheet =
        odooOnHand !== null && refSheetStock !== null
          ? Math.round((odooOnHand - refSheetStock) * 1000) / 1000
          : null;

      const invAccount = resolveInventoryAccountForItem(r.sheet, r.uom);
      const approvalState = computeApprovalView(r, approvalsMap[r.key]);

      return {
        ...r,
        odoo_on_hand: odooOnHand,
        unit_cost: unitCost,
        diff_qty: diffQty,
        diff_value: diffValue,
        inv_account_code: invAccount.code,
        inv_account_name: invAccount.name,
        ref_sheet_stock: refSheetStock,
        ref_sheet_scope: refSheetScope,
        diff_ref_sheet:
          refSheetStock !== null ? Math.round((r.total_qty - refSheetStock) * 1000) / 1000 : null,
        diff_odoo_vs_sheet: diffOdooVsSheet,
        ...approvalState
      };
    });

    const summaryBySheet = {};
    for (const e of entries) {
      if (!summaryBySheet[e.sheet]) {
        summaryBySheet[e.sheet] = { entries: 0, total_qty: 0, total_rolls: 0 };
      }
      summaryBySheet[e.sheet].entries += 1;
      summaryBySheet[e.sheet].total_qty =
        Math.round((summaryBySheet[e.sheet].total_qty + Number(e.qty || 0)) * 1000) / 1000;
      summaryBySheet[e.sheet].total_rolls += Number(e.roll_count || 0);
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
      ref_sheet_connected: Boolean(config.ref_stock_sheet_url),
      ref_sheet_meta: refSheetData
        ? {
            tabs_scanned: refSheetData.tabs_scanned,
            sku_count: refSheetData.sku_count,
            fetched_at: refSheetData.fetched_at
          }
        : null,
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
        ref_stock_sheet_url: body?.ref_stock_sheet_url,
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

    if (action === 'check_duplicates') {
      const sheet = String(body?.sheet || '').trim();
      const warehouseCode = String(body?.warehouse || '').trim();
      const windowSeconds = Number(body?.window_seconds ?? 300);
      const report = await findSoDuplicateGroups({
        sheet,
        warehouseCode,
        windowSeconds: Number.isFinite(windowSeconds) && windowSeconds >= 0 ? windowSeconds : 300
      });
      return NextResponse.json({ success: true, ...report });
    }

    if (action === 'delete_duplicate_ids') {
      const ids = Array.isArray(body?.ids) ? body.ids : [];
      const result = await deleteSoEntriesBulk(ids);
      return NextResponse.json({ success: true, ...result });
    }

    if (action === 'accounting_check') {
      const pin = String(body?.pin || '').trim();
      if (pin !== ACCOUNTING_PIN) {
        return NextResponse.json({ success: false, message: 'PIN Accounting salah.' }, { status: 403 });
      }

      const checkedBy = String(body?.checked_by || '').trim();
      if (!checkedBy) {
        return NextResponse.json({ success: false, message: 'Nama Pemeriksa Accounting wajib diisi.' }, { status: 400 });
      }

      const selectedKeys = Array.isArray(body?.selected_keys) ? body.selected_keys : [];
      if (selectedKeys.length === 0) {
        return NextResponse.json({ success: false, message: 'Pilih minimal 1 SKU untuk di-check Accounting.' }, { status: 400 });
      }

      const createJe = body?.create_je !== false;
      const lossAccountId = Number(body?.loss_account_id || 161);
      const gainAccountId = Number(body?.gain_account_id || 160);
      const journalId = Number(body?.journal_id || 16);
      const jeDate = String(body?.je_date || '').trim();

      const entries = await listSoEntries({ limit: 20000 });
      const recaps = aggregateSoRecap(entries);
      const selectedSet = new Set(selectedKeys);
      const chosen = recaps.filter((r) => selectedSet.has(r.key) && Number(r.odoo_product_id) > 0);
      if (chosen.length === 0) {
        return NextResponse.json({ success: false, message: 'Tidak ada SKU Odoo valid pada pilihan Anda.' }, { status: 400 });
      }

      const prodIds = chosen.map((r) => r.odoo_product_id);
      const whCodes = Array.from(new Set(chosen.map((r) => r.warehouse_code)));
      const [onHandMap, costMap] = await Promise.all([
        getOdooOnHandMap({ warehouseCodes: whCodes, productIds: prodIds }),
        getOdooProductCostMap(prodIds)
      ]);

      const enrichedChosen = chosen.map((r) => {
        const lotSuffix = String(r.lot_name || '').trim().toUpperCase();
        const lotKey = r.location_id && lotSuffix ? `${r.location_id}|${r.odoo_product_id}|${lotSuffix}` : null;
        const prodKey = `${r.location_id}|${r.odoo_product_id}`;
        const odooOnHand =
          lotKey && onHandMap[lotKey] !== undefined
            ? onHandMap[lotKey]
            : onHandMap[prodKey] !== undefined
              ? onHandMap[prodKey]
              : 0;
        const unitCost = Number(costMap[r.odoo_product_id] || 0);
        const diffQty = Math.round((r.total_qty - odooOnHand) * 1000) / 1000;
        const diffValue = Math.round(diffQty * unitCost * 100) / 100;
        return { ...r, odoo_on_hand: odooOnHand, unit_cost: unitCost, diff_qty: diffQty, diff_value: diffValue };
      });

      let jeResult = null;
      if (createJe) {
        jeResult = await createAccountingDraftJournalEntry({
          items: enrichedChosen,
          lossAccountId,
          gainAccountId,
          journalId,
          checkedBy,
          jeDate
        });
      }

      const nowIso = new Date().toISOString();
      const patch = {};
      for (const item of enrichedChosen) {
        patch[item.key] = {
          status: 'checked',
          checked_by: checkedBy,
          checked_at: nowIso,
          checked_qty: item.total_qty,
          checked_odoo_on_hand: item.odoo_on_hand,
          checked_cost: item.unit_cost,
          diff_value: item.diff_value,
          je_id: jeResult?.je_id || null,
          je_name: jeResult?.je_name || (createJe ? 'Selisih Rp 0' : 'Tanpa JE'),
          je_url: jeResult?.je_url || null,
          uploaded_at: null,
          uploaded_applied: false
        };
      }

      await updateSoApprovalsMap(patch);

      return NextResponse.json({
        success: true,
        checked_count: enrichedChosen.length,
        je: jeResult
      });
    }

    if (action === 'accounting_uncheck') {
      const pin = String(body?.pin || '').trim();
      if (pin !== ACCOUNTING_PIN) {
        return NextResponse.json({ success: false, message: 'PIN Accounting salah.' }, { status: 403 });
      }
      const selectedKeys = Array.isArray(body?.selected_keys) ? body.selected_keys : [];
      if (selectedKeys.length === 0) {
        return NextResponse.json({ success: false, message: 'Pilih minimal 1 SKU untuk dibatalkan status Checked-nya.' }, { status: 400 });
      }
      const patch = {};
      for (const k of selectedKeys) patch[k] = null;
      await updateSoApprovalsMap(patch);
      return NextResponse.json({ success: true, unchecked_count: selectedKeys.length });
    }

    if (action === 'push_selected_odoo') {
      const selectedKeys = Array.isArray(body?.selected_keys) ? body.selected_keys : [];
      const zeroOtherLotsOnSelected = body?.zero_other_lots_on_selected !== false;
      const zeroUncountedInSheet = Boolean(body?.zero_uncounted_in_sheet);
      const zeroUncountedWarehouse = String(body?.warehouse_code || '').trim();
      const zeroUncountedSheet = String(body?.sheet || '').trim();
      const applyImmediately = Boolean(body?.apply_immediately);

      const [entries, approvalsRes] = await Promise.all([
        listSoEntries({ limit: 20000 }),
        getSoApprovalsMap()
      ]);
      const approvalsMap = approvalsRes.map || {};
      const recaps = aggregateSoRecap(entries);
      const recapByKey = new Map(recaps.map((r) => [r.key, r]));

      // STRICT 2-STEP GUARDRAIL: Every selected SKU MUST be Checked by Accounting (and qty unchanged!)
      const notApproved = [];
      for (const key of selectedKeys) {
        const rec = recapByKey.get(key);
        if (!rec) continue;
        const st = computeApprovalView(rec, approvalsMap[key]);
        if (!st.can_upload_odoo) {
          notApproved.push(rec.product_name);
        }
      }

      if (notApproved.length > 0) {
        return NextResponse.json(
          {
            success: false,
            message: `${notApproved.length} produk belum di-check Accounting (atau qty berubah setelah dicek). Minta Accounting check & buat JE dulu sebelum Gudang mengisi Counted di Odoo.`
          },
          { status: 400 }
        );
      }

      const result = await applySelectedOpnameToOdoo({
        recapItems: recaps,
        selectedKeys,
        zeroOtherLotsOnSelected,
        zeroUncountedInSheet,
        zeroUncountedWarehouse,
        zeroUncountedSheet,
        applyImmediately
      });

      // Mark uploaded SKUs as 'uploaded'
      const nowIso = new Date().toISOString();
      const uploadPatch = {};
      for (const key of selectedKeys) {
        const existing = approvalsMap[key];
        if (existing) {
          uploadPatch[key] = {
            ...existing,
            status: 'uploaded',
            uploaded_at: nowIso,
            uploaded_applied: Boolean(applyImmediately)
          };
        }
      }
      if (Object.keys(uploadPatch).length > 0) {
        await updateSoApprovalsMap(uploadPatch);
      }

      return NextResponse.json({ success: true, ...result });
    }

    return NextResponse.json({ success: false, message: `Action "${action}" tidak dikenal.` }, { status: 400 });
  } catch (err) {
    console.error('[API /api/stock-opname/recap POST] Error:', err);
    return NextResponse.json({ success: false, message: err.message }, { status: 400 });
  }
}
