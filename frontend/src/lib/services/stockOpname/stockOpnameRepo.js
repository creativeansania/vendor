import { supabaseServer } from '../../supabaseServer.js';
import {
  SO_SHEETS,
  SO_SHEET_BY_KEY,
  SO_WAREHOUSE_BY_CODE
} from './stockOpnameConfig.js';

const ENTRY_ACTION = 'stock_opname_entry';
const CONFIG_ACTION = 'stock_opname_config';
const REF_CACHE_ACTION = 'stock_opname_ref_cache';
const APPROVALS_ACTION = 'stock_opname_approvals';
const SYSTEM_USER_ID = 0;
const REF_SHEET_RAM_TTL_MS = 5 * 60 * 1000; // 5 minutes in RAM
const REF_SHEET_DB_TTL_MS = 30 * 60 * 1000; // 30 minutes in Supabase (1 single row)
let refSheetCache = { url: '', ts: 0, data: null };
const inFlightCreateByClientId = new Map();

function inferRollCount(d) {
  if (!d) return 0;
  const explicit = Number(d.roll_count || 0);
  if (explicit > 0) return explicit;
  if (Array.isArray(d.rolls) && d.rolls.length > 0) return d.rolls.length;
  const noteMatch = String(d.area_note || '').match(/(\d+)\s*roll\b/i);
  if (noteMatch) {
    const parsed = Number(noteMatch[1]);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  const sheetUpper = String(d.sheet || '').toUpperCase();
  const uomLower = String(d.uom || '').toLowerCase();
  if (
    (sheetUpper === 'KAIN' || sheetUpper === 'GREIGE' || ['yard', 'meter', 'roll', 'kg', 'm', 'yd'].includes(uomLower)) &&
    Number(d.qty || 0) > 0
  ) {
    return 1;
  }
  return 0;
}

function normalizeEntryRow(row) {
  if (!row || !row.after_data) return null;
  const d = row.after_data;
  const rolls = Array.isArray(d.rolls) ? d.rolls : [];
  return {
    id: row.id,
    client_id: d.client_id || null,
    sheet: d.sheet || 'KAIN',
    warehouse_code: d.warehouse_code || 'WHGB',
    location_id: d.location_id || SO_WAREHOUSE_BY_CODE[d.warehouse_code]?.locationId || null,
    counter_name: d.counter_name || 'Tanpa Nama',
    is_manual: Boolean(d.is_manual),
    odoo_product_id: d.odoo_product_id ? Number(d.odoo_product_id) : null,
    sku: d.sku || '',
    product_name: d.product_name || '',
    lot_name: d.lot_name || '',
    qty: Number(d.qty || 0),
    rolls,
    roll_count: inferRollCount(d),
    uom: d.uom || 'pcs',
    area_note: d.area_note || '',
    sheet_synced: Boolean(d.sheet_synced),
    sheet_synced_at: d.sheet_synced_at || null,
    created_at: d.created_at || row.created_at,
    updated_at: d.updated_at || row.created_at
  };
}

export async function getSoConfig() {
  const { data: rows } = await supabaseServer
    .from('audit_logs')
    .select('id, after_data, created_at')
    .eq('user_id', SYSTEM_USER_ID)
    .eq('action', CONFIG_ACTION)
    .eq('reason', 'default')
    .order('id', { ascending: false })
    .limit(1);

  const cfg = rows?.[0]?.after_data || {};
  return {
    row_id: rows?.[0]?.id || null,
    google_sheet_webhook_url: cfg.google_sheet_webhook_url || process.env.SO_GOOGLE_SHEET_WEBHOOK_URL || '',
    google_sheet_view_url: cfg.google_sheet_view_url || '',
    ref_stock_sheet_url: cfg.ref_stock_sheet_url || process.env.SO_REF_STOCK_SHEET_URL || '',
    session_label: cfg.session_label || 'Stock Opname 2026',
    updated_at: cfg.updated_at || rows?.[0]?.created_at || null
  };
}

export async function saveSoConfig({
  google_sheet_webhook_url,
  google_sheet_view_url,
  ref_stock_sheet_url,
  session_label
}) {
  const existing = await getSoConfig();
  const nextPayload = {
    google_sheet_webhook_url:
      google_sheet_webhook_url !== undefined
        ? String(google_sheet_webhook_url || '').trim()
        : existing.google_sheet_webhook_url,
    google_sheet_view_url:
      google_sheet_view_url !== undefined
        ? String(google_sheet_view_url || '').trim()
        : existing.google_sheet_view_url,
    ref_stock_sheet_url:
      ref_stock_sheet_url !== undefined
        ? String(ref_stock_sheet_url || '').trim()
        : existing.ref_stock_sheet_url,
    session_label:
      session_label !== undefined
        ? String(session_label || '').trim() || 'Stock Opname 2026'
        : existing.session_label,
    updated_at: new Date().toISOString()
  };

  if (existing.row_id) {
    const { error } = await supabaseServer
      .from('audit_logs')
      .update({ after_data: nextPayload })
      .eq('id', existing.row_id);
    if (error) throw new Error(`Gagal menyimpan konfigurasi SO: ${error.message}`);
  } else {
    const { error } = await supabaseServer.from('audit_logs').insert({
      user_id: SYSTEM_USER_ID,
      action: CONFIG_ACTION,
      reason: 'default',
      after_data: nextPayload
    });
    if (error) throw new Error(`Gagal membuat konfigurasi SO: ${error.message}`);
  }

  return getSoConfig();
}

export async function listSoEntries({
  sheet = '',
  warehouseCode = '',
  counterName = '',
  limit = 5000,
  dedupeClientId = true
} = {}) {
  const maxRows = Math.max(1, Number(limit) || 5000);
  const pageSize = 1000; // Supabase PostgREST caps each request at 1000 rows
  const rawRows = [];
  let from = 0;

  while (rawRows.length < maxRows) {
    const batchSize = Math.min(pageSize, maxRows - rawRows.length);
    let q = supabaseServer
      .from('audit_logs')
      .select('id, reason, after_data, created_at')
      .eq('user_id', SYSTEM_USER_ID)
      .eq('action', ENTRY_ACTION)
      .order('id', { ascending: false })
      .range(from, from + batchSize - 1);

    if (sheet && warehouseCode) {
      q = q.eq('reason', `${sheet}|${warehouseCode}`);
    } else if (sheet) {
      q = q.like('reason', `${sheet}|%`);
    } else if (warehouseCode) {
      q = q.like('reason', `%|${warehouseCode}`);
    }

    const { data, error } = await q;
    if (error) {
      throw new Error(`Gagal membaca data Stock Opname: ${error.message}`);
    }

    const chunk = data || [];
    rawRows.push(...chunk);
    if (chunk.length < batchSize) break;
    from += batchSize;
  }

  let list = rawRows.map(normalizeEntryRow).filter(Boolean);

  if (dedupeClientId) {
    // Deduplicate by client_id on read as an extra safety net (keep earliest/lowest id)
    const seenClientIds = new Map();
    for (const item of [...list].reverse()) {
      if (item.client_id) {
        if (!seenClientIds.has(item.client_id)) {
          seenClientIds.set(item.client_id, item.id);
        }
      }
    }
    list = list.filter((item) => !item.client_id || seenClientIds.get(item.client_id) === item.id);
  }

  if (counterName) {
    const target = String(counterName).trim().toLowerCase();
    list = list.filter((e) => e.counter_name.toLowerCase() === target);
  }
  return list;
}

export async function createSoEntry(params) {
  const cleanClientId = String(params?.client_id || '').trim();
  if (cleanClientId && inFlightCreateByClientId.has(cleanClientId)) {
    return inFlightCreateByClientId.get(cleanClientId);
  }

  const run = createSoEntryInternal(params, cleanClientId);
  if (cleanClientId) {
    inFlightCreateByClientId.set(cleanClientId, run);
  }
  try {
    return await run;
  } finally {
    if (cleanClientId) {
      inFlightCreateByClientId.delete(cleanClientId);
    }
  }
}

async function createSoEntryInternal(
  {
    sheet,
    warehouse_code,
    counter_name,
    is_manual = false,
    odoo_product_id = null,
    sku = '',
    product_name,
    lot_name = '',
    qty,
    rolls = [],
    uom = 'pcs',
    area_note = ''
  },
  cleanClientId
) {
  const sheetDef = SO_SHEET_BY_KEY[sheet];
  if (!sheetDef) throw new Error(`Sheet "${sheet}" tidak valid.`);

  const wh = SO_WAREHOUSE_BY_CODE[warehouse_code];
  if (!wh) throw new Error(`Gudang "${warehouse_code}" tidak valid (pilih WHGB, WHSX, atau WHRDM).`);

  if (cleanClientId) {
    const { data: dupRows } = await supabaseServer
      .from('audit_logs')
      .select('id, reason, after_data, created_at')
      .eq('user_id', SYSTEM_USER_ID)
      .eq('action', ENTRY_ACTION)
      .eq('reason', `${sheetDef.key}|${wh.code}`)
      .filter('after_data->>client_id', 'eq', cleanClientId)
      .order('id', { ascending: true })
      .limit(1);
    if (dupRows && dupRows.length > 0) {
      return normalizeEntryRow(dupRows[0]);
    }
  }

  const cleanCounter = String(counter_name || '').trim();
  if (!cleanCounter) throw new Error('Nama petugas wajib diisi.');

  const cleanProduct = String(product_name || '').trim();
  if (!cleanProduct) throw new Error('Produk wajib dipilih atau ditulis manual.');

  const rawCleanRolls = Array.isArray(rolls)
    ? rolls.map((v) => Math.round(Number(v) * 1000) / 1000).filter((n) => Number.isFinite(n) && n >= 0)
    : [];

  const numQty =
    rawCleanRolls.length > 0
      ? Math.round(rawCleanRolls.reduce((s, n) => s + n, 0) * 1000) / 1000
      : Number(qty);

  if (!Number.isFinite(numQty) || numQty < 0) {
    throw new Error('Qty harus berupa angka valid (>= 0).');
  }

  const isFabricUnit =
    sheetDef.key === 'KAIN' ||
    sheetDef.key === 'GREIGE' ||
    ['yard', 'meter', 'roll', 'kg', 'm', 'yd'].includes(String(uom || sheetDef.defaultUom || '').toLowerCase());
  const cleanRolls =
    rawCleanRolls.length > 0
      ? rawCleanRolls
      : isFabricUnit && numQty > 0
        ? [Math.round(numQty * 1000) / 1000]
        : [];

  const nowIso = new Date().toISOString();
  const payload = {
    ...(cleanClientId ? { client_id: cleanClientId } : {}),
    sheet: sheetDef.key,
    warehouse_code: wh.code,
    location_id: wh.locationId,
    counter_name: cleanCounter,
    is_manual: Boolean(is_manual || sheetDef.manualOnly || !odoo_product_id),
    odoo_product_id: odoo_product_id ? Number(odoo_product_id) : null,
    sku: String(sku || '').trim(),
    product_name: cleanProduct,
    lot_name: String(lot_name || '').trim(),
    qty: Math.round(numQty * 1000) / 1000,
    rolls: cleanRolls,
    roll_count: cleanRolls.length,
    uom: String(uom || sheetDef.defaultUom || 'pcs').trim(),
    area_note: String(area_note || '').trim(),
    sheet_synced: false,
    sheet_synced_at: null,
    created_at: nowIso,
    updated_at: nowIso
  };

  const { data: inserted, error } = await supabaseServer
    .from('audit_logs')
    .insert({
      user_id: SYSTEM_USER_ID,
      action: ENTRY_ACTION,
      reason: `${sheetDef.key}|${wh.code}`,
      after_data: payload
    })
    .select('id, reason, after_data, created_at')
    .single();

  if (error) throw new Error(`Gagal menyimpan input Stock Opname: ${error.message}`);

  // Cross-instance race guard: if 2 serverless instances inserted the same client_id at the exact same ms,
  // only the lowest id wins and pushes to Google Sheets; the losing duplicate self-deletes immediately!
  if (cleanClientId) {
    const { data: sameClientRows } = await supabaseServer
      .from('audit_logs')
      .select('id, reason, after_data, created_at')
      .eq('user_id', SYSTEM_USER_ID)
      .eq('action', ENTRY_ACTION)
      .eq('reason', `${sheetDef.key}|${wh.code}`)
      .filter('after_data->>client_id', 'eq', cleanClientId)
      .order('id', { ascending: true })
      .limit(10);

    if (sameClientRows && sameClientRows.length > 1) {
      const winner = sameClientRows[0];
      if (winner.id !== inserted.id) {
        await supabaseServer
          .from('audit_logs')
          .delete()
          .eq('id', inserted.id)
          .eq('user_id', SYSTEM_USER_ID)
          .eq('action', ENTRY_ACTION);
        return normalizeEntryRow(winner);
      }
    }
  }

  const entry = normalizeEntryRow(inserted);

  // Best-effort live append to Google Spreadsheet webhook if configured
  const cfg = await getSoConfig();
  if (cfg.google_sheet_webhook_url) {
    const synced = await pushEntryToGoogleSheet(cfg.google_sheet_webhook_url, entry);
    if (synced) {
      const syncedIso = new Date().toISOString();
      await supabaseServer
        .from('audit_logs')
        .update({
          after_data: { ...payload, sheet_synced: true, sheet_synced_at: syncedIso }
        })
        .eq('id', entry.id);
      entry.sheet_synced = true;
      entry.sheet_synced_at = syncedIso;
    }
  }

  return entry;
}

export async function updateSoEntry(id, { qty, rolls, lot_name, area_note }) {
  const numId = Number(id);
  if (!numId) throw new Error('ID entry tidak valid.');

  const { data: existingRow, error: readErr } = await supabaseServer
    .from('audit_logs')
    .select('id, reason, after_data, created_at')
    .eq('id', numId)
    .eq('user_id', SYSTEM_USER_ID)
    .eq('action', ENTRY_ACTION)
    .single();

  if (readErr || !existingRow) throw new Error('Data input Stock Opname tidak ditemukan.');

  const cur = existingRow.after_data || {};
  const hasRollsPatch = Array.isArray(rolls) && rolls.length > 0;
  const cleanRolls = hasRollsPatch
    ? rolls.map((v) => Math.round(Number(v) * 1000) / 1000).filter((n) => Number.isFinite(n) && n >= 0)
    : Array.isArray(cur.rolls)
      ? cur.rolls
      : [];

  const nextQty = hasRollsPatch
    ? Math.round(cleanRolls.reduce((s, n) => s + n, 0) * 1000) / 1000
    : qty !== undefined
      ? Number(qty)
      : Number(cur.qty || 0);
  if (!Number.isFinite(nextQty) || nextQty < 0) {
    throw new Error('Qty harus berupa angka valid (>= 0).');
  }

  const nextRollCount = hasRollsPatch
    ? cleanRolls.length
    : inferRollCount({ ...cur, qty: nextQty, rolls: cleanRolls });

  const nextPayload = {
    ...cur,
    qty: Math.round(nextQty * 1000) / 1000,
    rolls: cleanRolls,
    roll_count: nextRollCount,
    lot_name: lot_name !== undefined ? String(lot_name || '').trim() : cur.lot_name || '',
    area_note: area_note !== undefined ? String(area_note || '').trim() : cur.area_note || '',
    sheet_synced: false,
    updated_at: new Date().toISOString()
  };

  const { data: updated, error: updErr } = await supabaseServer
    .from('audit_logs')
    .update({ after_data: nextPayload })
    .eq('id', numId)
    .select('id, reason, after_data, created_at')
    .single();

  if (updErr) throw new Error(`Gagal mengubah input SO: ${updErr.message}`);
  return normalizeEntryRow(updated);
}

export async function deleteSoEntry(id) {
  const numId = Number(id);
  if (!numId) throw new Error('ID entry tidak valid.');

  const { error } = await supabaseServer
    .from('audit_logs')
    .delete()
    .eq('id', numId)
    .eq('user_id', SYSTEM_USER_ID)
    .eq('action', ENTRY_ACTION);

  if (error) throw new Error(`Gagal menghapus input SO: ${error.message}`);
  return { deleted: true, id: numId };
}

export async function deleteSoEntriesBulk(ids = []) {
  const cleanIds = Array.from(
    new Set((Array.isArray(ids) ? ids : []).map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0))
  );
  if (cleanIds.length === 0) throw new Error('Pilih minimal 1 ID baris untuk dihapus.');

  const { error } = await supabaseServer
    .from('audit_logs')
    .delete()
    .in('id', cleanIds)
    .eq('user_id', SYSTEM_USER_ID)
    .eq('action', ENTRY_ACTION);

  if (error) throw new Error(`Gagal menghapus baris duplikat: ${error.message}`);
  return { deleted_ids: cleanIds, deleted_count: cleanIds.length };
}

/**
 * Scan raw (un-deduplicated) Stock Opname entries for potential duplicates.
 * Never modifies or deletes anything — strictly read-only inspection for admin review.
 * - Level 1 (exact_groups): identical client_id OR identical payload within <= 3 seconds.
 * - Level 2 (near_groups): identical (sheet, wh, counter, product, lot, qty, area_note) within windowSeconds.
 */
export async function findSoDuplicateGroups({
  sheet = '',
  warehouseCode = '',
  windowSeconds = 300
} = {}) {
  const rawDesc = await listSoEntries({
    sheet,
    warehouseCode,
    limit: 20000,
    dedupeClientId: false
  });
  // Sort chronologically (lowest id first = original entry)
  const entries = [...rawDesc].sort((a, b) => a.id - b.id);

  const exactGroups = [];
  const exactMemberIds = new Set();

  // 1A. Same client_id (100% same submit click)
  const byClientId = new Map();
  for (const e of entries) {
    if (!e.client_id) continue;
    if (!byClientId.has(e.client_id)) byClientId.set(e.client_id, []);
    byClientId.get(e.client_id).push(e);
  }
  for (const [cid, items] of byClientId.entries()) {
    if (items.length < 2) continue;
    items.forEach((x) => exactMemberIds.add(x.id));
    const maxGapMs = Math.max(
      0,
      new Date(items[items.length - 1].created_at).getTime() - new Date(items[0].created_at).getTime()
    );
    exactGroups.push({
      group_id: `cid:${cid}`,
      reason_type: 'same_client_id',
      reason_label: 'Duplikat Sistem (1 klik masuk 2x)',
      gap_ms: maxGapMs,
      items
    });
  }

  // Build exact content signature for remaining entries
  const sigOf = (e) =>
    [
      e.sheet,
      e.warehouse_code,
      String(e.counter_name || '').trim().toUpperCase(),
      e.odoo_product_id ? `id:${e.odoo_product_id}` : `name:${String(e.product_name || '').trim().toLowerCase()}`,
      String(e.lot_name || '').trim().toUpperCase(),
      String(Number(e.qty || 0)),
      String(e.area_note || '').trim().toLowerCase()
    ].join('|');

  const bySig = new Map();
  for (const e of entries) {
    if (exactMemberIds.has(e.id)) continue;
    const sig = sigOf(e);
    if (!bySig.has(sig)) bySig.set(sig, []);
    bySig.get(sig).push(e);
  }

  const nearGroups = [];
  const maxWindowMs = windowSeconds > 0 ? windowSeconds * 1000 : Infinity;

  for (const [sig, list] of bySig.entries()) {
    if (list.length < 2) continue;
    // Cluster consecutive items within maxWindowMs
    let cluster = [list[0]];
    const flushCluster = () => {
      if (cluster.length < 2) return;
      const gapMs = Math.max(
        0,
        new Date(cluster[cluster.length - 1].created_at).getTime() - new Date(cluster[0].created_at).getTime()
      );
      if (gapMs <= 3000) {
        exactGroups.push({
          group_id: `fast:${cluster[0].id}`,
          reason_type: 'fast_double_submit',
          reason_label: 'Duplikat Sistem (≤ 3 detik identik)',
          gap_ms: gapMs,
          items: cluster
        });
      } else {
        nearGroups.push({
          group_id: `near:${cluster[0].id}`,
          reason_type: 'near_same_input',
          reason_label: 'Input Mirip Berdekatan (Cek ke Petugas)',
          gap_ms: gapMs,
          items: cluster
        });
      }
    };

    for (let i = 1; i < list.length; i++) {
      const prevTs = new Date(list[i - 1].created_at).getTime();
      const curTs = new Date(list[i].created_at).getTime();
      if (curTs - prevTs <= maxWindowMs) {
        cluster.push(list[i]);
      } else {
        flushCluster();
        cluster = [list[i]];
      }
    }
    flushCluster();
  }

  // Sort newest first so admin sees latest activity at top
  exactGroups.sort((a, b) => b.items[0].id - a.items[0].id);
  nearGroups.sort((a, b) => b.items[0].id - a.items[0].id);

  return {
    total_rows_scanned: entries.length,
    window_seconds: windowSeconds,
    exact_groups: exactGroups,
    near_groups: nearGroups,
    exact_extra_count: exactGroups.reduce((s, g) => s + (g.items.length - 1), 0),
    near_extra_count: nearGroups.reduce((s, g) => s + (g.items.length - 1), 0)
  };
}

/**
 * Aggregate partial inputs into totals per (sheet, warehouse_code, product, lot)
 */
export function aggregateSoRecap(entries = []) {
  const map = new Map();
  for (const e of entries) {
    const prodKey = e.odoo_product_id ? `id:${e.odoo_product_id}` : `manual:${e.product_name.toLowerCase()}`;
    const lotKey = String(e.lot_name || '').trim().toUpperCase();
    const key = `${e.sheet}|${e.warehouse_code}|${prodKey}|${lotKey}`;
    if (!map.has(key)) {
      map.set(key, {
        key,
        sheet: e.sheet,
        warehouse_code: e.warehouse_code,
        location_id: e.location_id,
        is_manual: e.is_manual,
        odoo_product_id: e.odoo_product_id,
        sku: e.sku || '-',
        product_name: e.product_name,
        lot_name: e.lot_name || '',
        uom: e.uom || 'pcs',
        total_qty: 0,
        total_rolls: 0,
        entry_count: 0,
        counters_set: new Set()
      });
    }
    const rec = map.get(key);
    rec.total_qty = Math.round((rec.total_qty + Number(e.qty || 0)) * 1000) / 1000;
    rec.total_rolls += inferRollCount(e);
    rec.entry_count += 1;
    if (e.counter_name) rec.counters_set.add(e.counter_name);
  }

  return Array.from(map.values())
    .map(({ counters_set, ...rest }) => ({
      ...rest,
      counters: Array.from(counters_set)
    }))
    .sort((a, b) => {
      if (a.sheet !== b.sheet) return a.sheet.localeCompare(b.sheet);
      if (a.warehouse_code !== b.warehouse_code) return a.warehouse_code.localeCompare(b.warehouse_code);
      return a.product_name.localeCompare(b.product_name);
    });
}

export async function pushEntryToGoogleSheet(webhookUrl, entry) {
  if (!webhookUrl) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'append_entry', entry }),
      redirect: 'follow',
      signal: controller.signal
    });
    return res.ok;
  } catch (err) {
    console.warn('[StockOpname] Google Sheet append warning:', err.message);
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function fullSyncToGoogleSheet(webhookUrl) {
  if (!webhookUrl) {
    throw new Error('URL Web App Google Apps Script belum diisi.');
  }

  const entries = await listSoEntries({ limit: 20000 });
  const chronological = [...entries].reverse();
  const recaps = aggregateSoRecap(chronological);

  const res = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'full_sync',
      sheets: SO_SHEETS.map((s) => s.key),
      entries: chronological,
      recaps
    }),
    redirect: 'follow'
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Google Sheets menolak sync (HTTP ${res.status}): ${text.slice(0, 200)}`);
  }

  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {}

  if (parsed && parsed.ok === false) {
    throw new Error(`Google Apps Script error: ${parsed.error || parsed.message || 'Unknown error'}`);
  }

  return {
    synced_entries: chronological.length,
    synced_recaps: recaps.length,
    sheets: SO_SHEETS.map((s) => s.key)
  };
}

/**
 * Fetch stock map from external reference Google Spreadsheet (e.g. 2027-STOCK GUDANG) via read-only Apps Script Web App.
 * Uses 2-layer cache: RAM (5 min) -> Supabase single row (30 min) -> Apps Script live fetch.
 */
export async function getRefSheetStockMap({ url = '', forceRefresh = false } = {}) {
  const targetUrl = String(url || '').trim();
  if (!targetUrl) return null;

  // Layer 1: In-memory RAM cache (5 min)
  if (
    !forceRefresh &&
    refSheetCache.data &&
    refSheetCache.url === targetUrl &&
    Date.now() - refSheetCache.ts < REF_SHEET_RAM_TTL_MS
  ) {
    return refSheetCache.data;
  }

  // Layer 2: Supabase persistent single-row cache (30 min)
  let existingCacheRowId = null;
  try {
    const { data: cacheRows } = await supabaseServer
      .from('audit_logs')
      .select('id, after_data, created_at')
      .eq('user_id', SYSTEM_USER_ID)
      .eq('action', REF_CACHE_ACTION)
      .eq('reason', 'default')
      .order('id', { ascending: false })
      .limit(1);

    const row = cacheRows?.[0];
    if (row) {
      existingCacheRowId = row.id;
      const d = row.after_data || {};
      const cachedAtMs = d.cached_at ? new Date(d.cached_at).getTime() : 0;
      if (
        !forceRefresh &&
        d.source_url === targetUrl &&
        d.by_sku &&
        cachedAtMs > 0 &&
        Date.now() - cachedAtMs < REF_SHEET_DB_TTL_MS
      ) {
        const normalizedFromDb = {
          by_wh_sku: d.by_wh_sku || {},
          by_sku: d.by_sku || {},
          tabs_scanned: d.tabs_scanned || 0,
          sku_count: d.sku_count || Object.keys(d.by_sku || {}).length,
          fetched_at: d.fetched_at || d.cached_at
        };
        refSheetCache = { url: targetUrl, ts: Date.now(), data: normalizedFromDb };
        return normalizedFromDb;
      }
    }
  } catch (dbReadErr) {
    console.warn('[StockOpname] Ref sheet DB cache read warning:', dbReadErr.message);
  }

  // Layer 3: Live fetch from Google Apps Script
  const res = await fetch(targetUrl, {
    method: 'GET',
    redirect: 'follow',
    cache: 'no-store'
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Gagal membaca Spreadsheet referensi (HTTP ${res.status})`);
  }

  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Respons Spreadsheet referensi bukan JSON valid (pastikan deploy Web App: Anyone).');
  }

  if (!parsed || parsed.ok === false) {
    throw new Error(parsed?.error || parsed?.message || 'Spreadsheet referensi mengembalikan error.');
  }

  const nowIso = new Date().toISOString();
  const normalized = {
    by_wh_sku: parsed.by_wh_sku || {},
    by_sku: parsed.by_sku || {},
    tabs_scanned: parsed.tabs_scanned || 0,
    sku_count: parsed.sku_count || Object.keys(parsed.by_sku || {}).length,
    fetched_at: parsed.fetched_at || nowIso
  };

  refSheetCache = { url: targetUrl, ts: Date.now(), data: normalized };

  // Persist to single reusable row in Supabase (best effort)
  try {
    const dbPayload = {
      source_url: targetUrl,
      cached_at: nowIso,
      ...normalized
    };
    if (existingCacheRowId) {
      await supabaseServer
        .from('audit_logs')
        .update({ after_data: dbPayload })
        .eq('id', existingCacheRowId);
    } else {
      await supabaseServer.from('audit_logs').insert({
        user_id: SYSTEM_USER_ID,
        action: REF_CACHE_ACTION,
        reason: 'default',
        after_data: dbPayload
      });
    }
  } catch (dbWriteErr) {
    console.warn('[StockOpname] Ref sheet DB cache write warning:', dbWriteErr.message);
  }

  return normalized;
}

/**
 * Read all per-SKU Accounting approval & Warehouse upload statuses from single reusable row in Supabase.
 */
export async function getSoApprovalsMap() {
  const { data: rows } = await supabaseServer
    .from('audit_logs')
    .select('id, after_data')
    .eq('user_id', SYSTEM_USER_ID)
    .eq('action', APPROVALS_ACTION)
    .eq('reason', 'default')
    .order('id', { ascending: false })
    .limit(1);

  return {
    row_id: rows?.[0]?.id || null,
    map: rows?.[0]?.after_data && typeof rows[0].after_data === 'object' ? rows[0].after_data : {}
  };
}

/**
 * Merge updates into per-SKU approval map (pass `null` value for a key to delete/uncheck it).
 */
export async function updateSoApprovalsMap(patchByKey = {}) {
  const { row_id, map } = await getSoApprovalsMap();
  const nextMap = { ...map };
  for (const [key, val] of Object.entries(patchByKey || {})) {
    if (val === null) {
      delete nextMap[key];
    } else {
      nextMap[key] = val;
    }
  }

  if (row_id) {
    const { error } = await supabaseServer
      .from('audit_logs')
      .update({ after_data: nextMap })
      .eq('id', row_id);
    if (error) throw new Error(`Gagal menyimpan status approval Accounting: ${error.message}`);
  } else {
    const { error } = await supabaseServer.from('audit_logs').insert({
      user_id: SYSTEM_USER_ID,
      action: APPROVALS_ACTION,
      reason: 'default',
      after_data: nextMap
    });
    if (error) throw new Error(`Gagal membuat status approval Accounting: ${error.message}`);
  }

  return nextMap;
}
