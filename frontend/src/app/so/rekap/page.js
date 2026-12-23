'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  FileSpreadsheet,
  Download,
  RefreshCw,
  UploadCloud,
  CheckCircle2,
  AlertTriangle,
  ExternalLink,
  Database,
  CheckSquare,
  Square,
  Search,
  ChevronLeft,
  ChevronRight
} from 'lucide-react';
import ThemeToggle from '@/components/ThemeToggle';
import {
  SO_WAREHOUSES,
  SO_SHEETS
} from '@/lib/services/stockOpname/stockOpnameConfig';

function formatNum(val) {
  if (val === null || val === undefined) return '—';
  const n = Number(val);
  if (!Number.isFinite(n)) return '—';
  return new Intl.NumberFormat('id-ID', { maximumFractionDigits: 3 }).format(n);
}

function escapeCsv(val) {
  const s = String(val ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export default function StockOpnameRecapPage() {
  const [filterWarehouse, setFilterWarehouse] = useState('');
  const [filterSheet, setFilterSheet] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyDiff, setOnlyDiff] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [includeOdoo, setIncludeOdoo] = useState(true);
  const [includeRefSheet, setIncludeRefSheet] = useState(true);

  const [recaps, setRecaps] = useState([]);
  const [summaryBySheet, setSummaryBySheet] = useState({});
  const [totalEntries, setTotalEntries] = useState(0);
  const [loading, setLoading] = useState(true);

  // Google Sheets sync status (URL stored securely on server)
  const [sheetConnected, setSheetConnected] = useState(false);
  const [sheetViewUrl, setSheetViewUrl] = useState('');
  const [refSheetConnected, setRefSheetConnected] = useState(false);
  const [refSheetMeta, setRefSheetMeta] = useState(null);
  const [syncingSheet, setSyncingSheet] = useState(false);

  // Selectable Odoo Physical Inventory Upload (All Sheets)
  const [selectedKeys, setSelectedKeys] = useState([]);
  const [zeroOtherLotsOnSelected, setZeroOtherLotsOnSelected] = useState(true);
  const [zeroUncountedInSheet, setZeroUncountedInSheet] = useState(false);
  const [pushingOdoo, setPushingOdoo] = useState(false);
  const [odooResult, setOdooResult] = useState(null);

  const [feedback, setFeedback] = useState({ text: '', type: '' });

  const loadRecap = useCallback(async (forceRefreshRef = false) => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (filterWarehouse) qs.set('warehouse', filterWarehouse);
      if (filterSheet) qs.set('sheet', filterSheet);
      if (includeOdoo) qs.set('include_odoo', '1');
      if (!includeRefSheet) qs.set('include_ref', '0');
      if (forceRefreshRef) qs.set('refresh_ref', '1');

      const res = await fetch(`/api/stock-opname/recap?${qs.toString()}`, { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || 'Gagal memuat rekap.');

      const loaded = json.recaps || [];
      setRecaps(loaded);
      setSummaryBySheet(json.summary_by_sheet || {});
      setTotalEntries(json.total_entries || 0);
      setSheetConnected(Boolean(json.sheet_connected));
      setSheetViewUrl(json.google_sheet_view_url || '');
      setRefSheetConnected(Boolean(json.ref_sheet_connected));
      setRefSheetMeta(json.ref_sheet_meta || null);

      // Keep only selections still present in current filtered view
      const validKeys = new Set(loaded.filter((r) => r.odoo_product_id).map((r) => r.key));
      setSelectedKeys((prev) => prev.filter((k) => validKeys.has(k)));
    } catch (err) {
      setFeedback({ text: err.message, type: 'error' });
    } finally {
      setLoading(false);
    }
  }, [filterWarehouse, filterSheet, includeOdoo, includeRefSheet]);

  useEffect(() => {
    loadRecap();
  }, [loadRecap]);

  // Reset zeroUncountedInSheet if warehouse or sheet filter is cleared
  useEffect(() => {
    if (!filterWarehouse || !filterSheet) {
      setZeroUncountedInSheet(false);
    }
  }, [filterWarehouse, filterSheet]);

  // Reset page when filters/search change
  useEffect(() => {
    setPage(1);
  }, [filterWarehouse, filterSheet, searchQuery, onlyDiff, pageSize]);

  const filteredRecaps = useMemo(() => {
    const tokens = searchQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return recaps.filter((r) => {
      if (onlyDiff) {
        const hasDiff =
          (r.diff_qty !== null && r.diff_qty !== 0) ||
          (r.diff_ref_sheet !== null && r.diff_ref_sheet !== 0) ||
          (r.diff_odoo_vs_sheet !== null && r.diff_odoo_vs_sheet !== 0);
        if (!hasDiff) return false;
      }
      if (tokens.length > 0) {
        const hay = `${r.sheet} ${r.warehouse_code} ${r.sku} ${r.product_name} ${r.lot_name} ${(r.counters || []).join(' ')}`.toLowerCase();
        if (!tokens.every((t) => hay.includes(t))) return false;
      }
      return true;
    });
  }, [recaps, searchQuery, onlyDiff]);

  const totalPages = Math.max(1, Math.ceil(filteredRecaps.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedRecaps = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredRecaps.slice(start, start + pageSize);
  }, [filteredRecaps, safePage, pageSize]);

  const uploadableRecaps = useMemo(
    () => filteredRecaps.filter((r) => Boolean(r.odoo_product_id)),
    [filteredRecaps]
  );

  const selectedKeySet = useMemo(() => new Set(selectedKeys), [selectedKeys]);
  const allUploadableSelected =
    uploadableRecaps.length > 0 && uploadableRecaps.every((r) => selectedKeySet.has(r.key));

  const toggleSelectKey = (key) => {
    setSelectedKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const toggleSelectAll = () => {
    if (allUploadableSelected) {
      const visibleIds = new Set(uploadableRecaps.map((r) => r.key));
      setSelectedKeys((prev) => prev.filter((k) => !visibleIds.has(k)));
    } else {
      setSelectedKeys((prev) => Array.from(new Set([...prev, ...uploadableRecaps.map((r) => r.key)])));
    }
  };

  const handleFullSyncSheet = async () => {
    setSyncingSheet(true);
    setFeedback({ text: '', type: '' });
    try {
      const res = await fetch('/api/stock-opname/recap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'full_sync_sheet' })
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message);
      setFeedback({
        text: `Sinkronisasi Google Sheets selesai: ${json.synced_entries} baris log & ${json.synced_recaps} baris REKAP pada ${json.sheets?.length || 11} tab.`,
        type: 'success'
      });
    } catch (err) {
      setFeedback({ text: err.message, type: 'error' });
    } finally {
      setSyncingSheet(false);
    }
  };

  const handleExportCsv = () => {
    const headers = [
      'Sheet',
      'Gudang',
      'Mode',
      'SKU',
      'Nama Produk - Variant',
      'No. Lot / Roll',
      'Total Hitung Fisik',
      'Satuan',
      'On Hand Odoo',
      'Selisih (Fisik - Odoo)',
      ...(refSheetConnected ? ['Stok Sheet 2027', 'Selisih (Fisik - Sheet)', 'Selisih (Odoo - Sheet)'] : []),
      'Jumlah Input',
      'Petugas'
    ];
    const rows = filteredRecaps.map((r) => [
      r.sheet,
      r.warehouse_code,
      r.is_manual ? 'MANUAL' : 'ODOO',
      r.sku,
      r.product_name,
      r.lot_name,
      r.total_qty,
      r.uom,
      r.odoo_on_hand ?? '',
      r.diff_qty ?? '',
      ...(refSheetConnected ? [r.ref_sheet_stock ?? '', r.diff_ref_sheet ?? '', r.diff_odoo_vs_sheet ?? ''] : []),
      r.entry_count,
      (r.counters || []).join('; ')
    ]);
    const csv = '\uFEFF' + [headers, ...rows].map((r) => r.map(escapeCsv).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Rekap_Stock_Opname_${filterWarehouse || 'ALL'}_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handlePushSelectedOdoo = async (applyImmediately) => {
    if (selectedKeys.length === 0 && !zeroUncountedInSheet) {
      setFeedback({ text: 'Centang minimal 1 produk di tabel rekap yang ingin di-upload ke Odoo.', type: 'error' });
      return;
    }

    const chosenRows = recaps.filter((r) => selectedKeySet.has(r.key));
    const whSummary = Array.from(new Set(chosenRows.map((r) => r.warehouse_code))).join(', ') || filterWarehouse;
    const sheetSummary = Array.from(new Set(chosenRows.map((r) => r.sheet))).join(', ') || filterSheet;

    const zeroWarning = zeroUncountedInSheet
      ? `\n\n⚠️ PERHATIAN: Opsi "Nol-kan produk lain di sheet ${filterSheet} (${filterWarehouse})" AKTIF — seluruh stok produk lain di sheet & gudang tersebut yang tidak dicentang akan di-set ke 0!`
      : '';

    const msg = applyImmediately
      ? `Upload & LANGSUNG APPLY ke Physical Inventory Odoo?\n\n• Item dipilih: ${selectedKeys.length} baris\n• Gudang: ${whSummary}\n• Sheet: ${sheetSummary}${zeroWarning}\n\nStok On Hand Odoo akan langsung berubah!`
      : `Isi kolom Counted di Physical Inventory Odoo (BELUM Apply — bisa direview dulu di Odoo)?\n\n• Item dipilih: ${selectedKeys.length} baris\n• Gudang: ${whSummary}\n• Sheet: ${sheetSummary}${zeroWarning}`;

    if (!window.confirm(msg)) return;

    setPushingOdoo(true);
    setOdooResult(null);
    setFeedback({ text: '', type: '' });
    try {
      const res = await fetch('/api/stock-opname/recap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'push_selected_odoo',
          selected_keys: selectedKeys,
          zero_other_lots_on_selected: zeroOtherLotsOnSelected,
          zero_uncounted_in_sheet: zeroUncountedInSheet,
          warehouse_code: filterWarehouse,
          sheet: filterSheet,
          apply_immediately: applyImmediately
        })
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message);
      setOdooResult(json);
      setFeedback({
        text: `Upload ke Odoo selesai (${json.updated_count} baris quant diproses${
          json.applied ? ' — sudah di-Apply ke stok Odoo!' : ' — Counted terisi, siap dicek di Physical Inventory Odoo!'
        })`,
        type: 'success'
      });
      await loadRecap();
    } catch (err) {
      setFeedback({ text: err.message, type: 'error' });
    } finally {
      setPushingOdoo(false);
    }
  };

  const canZeroWholeSheet = Boolean(filterWarehouse && filterSheet);

  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg-canvas)', color: 'var(--text-primary)', paddingBottom: '48px' }}>
      <header style={{ position: 'sticky', top: 0, zIndex: 50, background: 'var(--bg-card)', borderBottom: '1px solid var(--border-default)', padding: '10px 16px' }}>
        <div style={{ maxWidth: '1160px', margin: '0 auto', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Link
              href="/so"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '8px 11px',
                borderRadius: '10px',
                border: '1px solid var(--border-default)',
                background: 'var(--bg-card-subtle)',
                color: 'var(--text-secondary)',
                fontSize: '0.78rem',
                fontWeight: 600,
                textDecoration: 'none'
              }}
            >
              <ArrowLeft size={14} />
              <span>Input SO</span>
            </Link>
            <div>
              <h1 style={{ margin: 0, fontSize: '1rem', fontWeight: 800, color: 'var(--text-primary)' }}>
                Rekap Stock Opname
              </h1>
              <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                {totalEntries} total input parsial · {recaps.length} item unik terakumulasi
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <ThemeToggle />
            {sheetViewUrl && (
              <a
                href={sheetViewUrl}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  padding: '8px 12px',
                  borderRadius: '10px',
                  border: '1px solid var(--status-emerald-border)',
                  background: 'var(--status-emerald-bg)',
                  color: 'var(--status-emerald)',
                  fontSize: '0.78rem',
                  fontWeight: 600,
                  textDecoration: 'none'
                }}
              >
                <ExternalLink size={14} />
                <span>Buka Sheets</span>
              </a>
            )}
            {sheetConnected && (
              <button
                type="button"
                onClick={handleFullSyncSheet}
                disabled={syncingSheet}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '8px 12px',
                  borderRadius: '10px',
                  border: 'none',
                  background: '#059669',
                  color: '#ffffff',
                  fontSize: '0.78rem',
                  fontWeight: 700,
                  cursor: syncingSheet ? 'not-allowed' : 'pointer',
                  opacity: syncingSheet ? 0.65 : 1
                }}
              >
                <UploadCloud size={14} />
                <span>{syncingSheet ? 'Syncing...' : 'Sync Semua Tab ke Sheets'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={recaps.length === 0}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '8px 12px',
                borderRadius: '10px',
                border: '1px solid var(--border-default)',
                background: 'var(--bg-card-subtle)',
                color: 'var(--text-secondary)',
                fontSize: '0.78rem',
                fontWeight: 600,
                cursor: recaps.length === 0 ? 'not-allowed' : 'pointer',
                opacity: recaps.length === 0 ? 0.55 : 1
              }}
            >
              <Download size={14} />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={() => loadRecap(true)}
              disabled={loading}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '8px 12px',
                borderRadius: '10px',
                border: 'none',
                background: '#4f46e5',
                color: '#ffffff',
                fontSize: '0.78rem',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              <RefreshCw size={14} />
              <span>Refresh</span>
            </button>
          </div>
        </div>
      </header>

      <main style={{ maxWidth: '1160px', margin: '0 auto', padding: '16px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
        {feedback.text && (
          <div
            style={{
              padding: '11px 14px',
              borderRadius: '11px',
              fontSize: '0.82rem',
              fontWeight: 600,
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              background: feedback.type === 'success' ? 'var(--status-emerald-bg)' : 'var(--status-rose-bg)',
              border: `1px solid ${feedback.type === 'success' ? 'var(--status-emerald-border)' : 'var(--status-rose-border)'}`,
              color: feedback.type === 'success' ? 'var(--status-emerald)' : 'var(--status-rose)'
            }}
          >
            {feedback.type === 'success' ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
            <span>{feedback.text}</span>
          </div>
        )}

        {/* Status Koneksi Google Spreadsheet */}
        <section
          style={{
            background: 'var(--bg-card)',
            border: '1px solid var(--border-default)',
            borderRadius: '14px',
            padding: '12px 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '10px',
            boxShadow: 'var(--shadow-subtle)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div
              style={{
                width: '34px',
                height: '34px',
                borderRadius: '10px',
                background: 'var(--status-emerald-bg)',
                border: '1px solid var(--status-emerald-border)',
                color: 'var(--status-emerald)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}
            >
              <FileSpreadsheet size={18} />
            </div>
            <div>
              <div style={{ fontSize: '0.86rem', fontWeight: 800, color: 'var(--text-primary)' }}>
                Google Spreadsheet {sheetConnected ? 'Terhubung Aktif' : 'Belum Terhubung'}
                {refSheetConnected ? ' · Pembanding Sheet 2027 Aktif' : ''}
              </div>
              <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                Setiap input petugas otomatis masuk ke 11 tab produk. Klik <strong>Sync Semua Tab ke Sheets</strong> setelah ada edit/hapus agar tab REKAP ikut terbaru.
                {refSheetMeta ? ` (${formatNum(refSheetMeta.sku_count)} SKU dari ${refSheetMeta.tabs_scanned} tab Sheet 2027)` : ''}
              </div>
            </div>
          </div>
        </section>

        {/* Panel Upload Pilihan ke Physical Inventory Odoo (Semua Sheet) */}
        <section
          style={{
            background: 'var(--bg-card)',
            border: '1px solid var(--status-indigo-border)',
            borderRadius: '14px',
            padding: '14px 16px',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px',
            boxShadow: 'var(--shadow-subtle)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <div
                style={{
                  width: '34px',
                  height: '34px',
                  borderRadius: '10px',
                  background: 'var(--status-indigo-bg)',
                  border: '1px solid var(--status-indigo-border)',
                  color: 'var(--status-indigo)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center'
                }}
              >
                <Database size={18} />
              </div>
              <div>
                <div style={{ fontSize: '0.9rem', fontWeight: 800, color: 'var(--text-primary)' }}>
                  Upload ke Physical Inventory Odoo (Pilih Item di Tabel)
                </div>
                <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                  Centang produk pada tabel di bawah yang ingin dikirim ke Odoo. Bisa pilih sebagian atau semua item hasil filter.
                </div>
              </div>
            </div>

            <span
              style={{
                padding: '4px 10px',
                borderRadius: '999px',
                background: selectedKeys.length > 0 ? 'var(--status-indigo-bg)' : 'var(--bg-card-subtle)',
                border: `1px solid ${selectedKeys.length > 0 ? 'var(--status-indigo-border)' : 'var(--border-default)'}`,
                color: selectedKeys.length > 0 ? 'var(--status-indigo)' : 'var(--text-muted)',
                fontSize: '0.75rem',
                fontWeight: 700
              }}
            >
              {selectedKeys.length} / {uploadableRecaps.length} item dipilih
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.77rem', color: 'var(--text-secondary)', fontWeight: 600, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={zeroOtherLotsOnSelected}
                onChange={(e) => setZeroOtherLotsOnSelected(e.target.checked)}
              />
              Nol-kan lot lama pada produk yang dipilih jika ada lot lain di gudang yang sama
            </label>

            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                fontSize: '0.77rem',
                color: canZeroWholeSheet ? 'var(--status-amber)' : 'var(--text-muted)',
                fontWeight: 600,
                cursor: canZeroWholeSheet ? 'pointer' : 'not-allowed',
                opacity: canZeroWholeSheet ? 1 : 0.65
              }}
            >
              <input
                type="checkbox"
                disabled={!canZeroWholeSheet}
                checked={zeroUncountedInSheet}
                onChange={(e) => setZeroUncountedInSheet(e.target.checked)}
              />
              {canZeroWholeSheet
                ? `Nol-kan juga seluruh produk LAIN di sheet ${filterSheet} (${filterWarehouse}) yang tidak terhitung`
                : 'Filter 1 Gudang + 1 Sheet dulu di tabel bawah jika ingin sekaligus men-nolkan produk lain yang tidak terhitung'}
            </label>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <button
              type="button"
              disabled={pushingOdoo || (selectedKeys.length === 0 && !zeroUncountedInSheet)}
              onClick={() => handlePushSelectedOdoo(false)}
              style={{
                flex: '1 1 220px',
                padding: '9px 14px',
                borderRadius: '9px',
                border: '1px solid var(--status-indigo)',
                background: 'var(--status-indigo-bg)',
                color: 'var(--status-indigo)',
                fontSize: '0.78rem',
                fontWeight: 700,
                cursor: pushingOdoo || (selectedKeys.length === 0 && !zeroUncountedInSheet) ? 'not-allowed' : 'pointer',
                opacity: pushingOdoo || (selectedKeys.length === 0 && !zeroUncountedInSheet) ? 0.5 : 1
              }}
            >
              {pushingOdoo ? 'Memproses...' : '1. Isi Counted Odoo Saja (Review Dulu)'}
            </button>

            <button
              type="button"
              disabled={pushingOdoo || (selectedKeys.length === 0 && !zeroUncountedInSheet)}
              onClick={() => handlePushSelectedOdoo(true)}
              style={{
                flex: '1 1 220px',
                padding: '9px 14px',
                borderRadius: '9px',
                border: 'none',
                background: '#d97706',
                color: '#ffffff',
                fontSize: '0.78rem',
                fontWeight: 700,
                cursor: pushingOdoo || (selectedKeys.length === 0 && !zeroUncountedInSheet) ? 'not-allowed' : 'pointer',
                opacity: pushingOdoo || (selectedKeys.length === 0 && !zeroUncountedInSheet) ? 0.5 : 1
              }}
            >
              {pushingOdoo ? 'Memproses...' : '2. Isi Counted + Langsung Apply di Odoo'}
            </button>
          </div>

          {odooResult?.report?.length > 0 && (
            <div
              style={{
                background: 'var(--bg-card-subtle)',
                borderRadius: '9px',
                padding: '10px 12px',
                border: '1px solid var(--border-default)',
                maxHeight: '240px',
                overflowY: 'auto',
                fontSize: '0.74rem',
                color: 'var(--text-primary)'
              }}
            >
              {odooResult.report.map((r) => (
                <div
                  key={r.quant_id || `${r.warehouse_code}-${r.product_id}-${r.lot_name || ''}`}
                  style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', borderBottom: '1px solid var(--border-subtle)', gap: '10px', flexWrap: 'wrap' }}
                >
                  <span>
                    <strong style={{ color: 'var(--status-indigo)' }}>[{r.warehouse_code}]</strong>{' '}
                    <strong>{r.product_name}</strong>
                    {r.lot_name ? ` [Lot: ${r.lot_name}]` : ''}{' '}
                    <span style={{ color: 'var(--text-muted)' }}>
                      ({r.action === 'zeroed_uncounted'
                        ? 'Di-nolkan (tidak terhitung)'
                        : r.action === 'zeroed_old_lot'
                          ? 'Lot lama di-nolkan'
                          : 'Dari Hasil SO'})
                    </span>
                  </span>
                  <span>
                    On Hand awal: <strong>{formatNum(r.previous_on_hand)}</strong> → Counted:{' '}
                    <strong style={{ color: 'var(--status-emerald)' }}>{formatNum(r.counted_set_to)}</strong>
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Tabel Rekap + Checkbox Seleksi Upload */}
        <section
          style={{
            background: 'var(--bg-card)',
            border: '1px solid var(--border-default)',
            borderRadius: '14px',
            overflow: 'hidden',
            boxShadow: 'var(--shadow-subtle)'
          }}
        >
          <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--border-default)', display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
              <div style={{ position: 'relative', flex: '1 1 260px', minWidth: '220px' }}>
                <Search size={14} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Cari SKU, Nama Produk, Lot, atau Nama Petugas..."
                  style={{
                    width: '100%',
                    padding: '8px 12px 8px 32px',
                    borderRadius: '9px',
                    border: '1px solid var(--border-strong)',
                    background: 'var(--bg-input)',
                    color: 'var(--text-primary)',
                    fontSize: '0.94rem',
                    outline: 'none'
                  }}
                />
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <select
                  value={pageSize}
                  onChange={(e) => setPageSize(Number(e.target.value))}
                  style={{
                    padding: '7px 9px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-strong)',
                    background: 'var(--bg-input)',
                    color: 'var(--text-primary)',
                    fontSize: '0.76rem',
                    fontWeight: 600
                  }}
                >
                  <option value={25}>25 / hal</option>
                  <option value={50}>50 / hal</option>
                  <option value={100}>100 / hal</option>
                </select>

                {uploadableRecaps.length > 0 && (
                  <button
                    type="button"
                    onClick={toggleSelectAll}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '7px 11px',
                      borderRadius: '8px',
                      border: '1px solid var(--border-default)',
                      background: 'var(--bg-card-subtle)',
                      color: 'var(--text-primary)',
                      fontSize: '0.75rem',
                      fontWeight: 700,
                      cursor: 'pointer'
                    }}
                  >
                    {allUploadableSelected ? <CheckSquare size={14} style={{ color: 'var(--status-indigo)' }} /> : <Square size={14} />}
                    <span>{allUploadableSelected ? 'Batal Pilih Semua' : `Pilih Semua (${uploadableRecaps.length})`}</span>
                  </button>
                )}
              </div>
            </div>

            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
              <select
                value={filterWarehouse}
                onChange={(e) => setFilterWarehouse(e.target.value)}
                style={{
                  maxWidth: '100%',
                  flex: '1 1 190px',
                  padding: '7px 10px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-strong)',
                  background: 'var(--bg-input)',
                  color: 'var(--text-primary)',
                  fontSize: '0.78rem',
                  fontWeight: 600
                }}
              >
                <option value="">Semua Gudang (WHGB, WHSX, WHRDM)</option>
                {SO_WAREHOUSES.map((w) => (
                  <option key={w.code} value={w.code}>{w.code} — {w.name}</option>
                ))}
              </select>

              <select
                value={filterSheet}
                onChange={(e) => setFilterSheet(e.target.value)}
                style={{
                  maxWidth: '100%',
                  flex: '1 1 170px',
                  padding: '7px 10px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-strong)',
                  background: 'var(--bg-input)',
                  color: 'var(--text-primary)',
                  fontSize: '0.78rem',
                  fontWeight: 600
                }}
              >
                <option value="">Semua Sheet (11 Tab)</option>
                {SO_SHEETS.map((s) => {
                  const st = summaryBySheet[s.key];
                  return (
                    <option key={s.key} value={s.key}>
                      {s.label}{st ? ` (${st.entries} input)` : ''}
                    </option>
                  );
                })}
              </select>

              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '0.76rem', color: 'var(--text-secondary)', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={onlyDiff}
                  onChange={(e) => setOnlyDiff(e.target.checked)}
                />
                Hanya yang selisih
              </label>

              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '0.76rem', color: 'var(--text-secondary)', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={includeOdoo}
                  onChange={(e) => setIncludeOdoo(e.target.checked)}
                />
                On Hand Odoo
              </label>

              {refSheetConnected && (
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '0.76rem', color: 'var(--text-secondary)', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={includeRefSheet}
                    onChange={(e) => setIncludeRefSheet(e.target.checked)}
                  />
                  Stok Sheet 2027
                </label>
              )}
            </div>
          </div>

          <div style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
            <table style={{ width: '100%', minWidth: refSheetConnected ? '900px' : '720px', borderCollapse: 'collapse', fontSize: '0.78rem', textAlign: 'left' }}>
              <thead>
                <tr style={{ background: 'var(--bg-card-subtle)', borderBottom: '1px solid var(--border-default)', color: 'var(--text-muted)', fontSize: '0.7rem', textTransform: 'uppercase' }}>
                  <th style={{ padding: '10px 10px 10px 14px', width: '36px' }}>
                    <input
                      type="checkbox"
                      checked={allUploadableSelected}
                      disabled={uploadableRecaps.length === 0}
                      onChange={toggleSelectAll}
                      title="Pilih semua produk Odoo"
                    />
                  </th>
                  <th style={{ padding: '10px 10px' }}>Sheet</th>
                  <th style={{ padding: '10px 10px' }}>Gudang</th>
                  <th style={{ padding: '10px 10px' }}>Produk - Variant</th>
                  <th style={{ padding: '10px 10px' }}>Lot</th>
                  <th style={{ padding: '10px 10px', textAlign: 'right' }}>Total Fisik</th>
                  <th style={{ padding: '10px 10px', textAlign: 'right' }}>On Hand Odoo</th>
                  <th style={{ padding: '10px 10px', textAlign: 'right' }}>Fisik - Odoo</th>
                  {refSheetConnected && (
                    <>
                      <th style={{ padding: '10px 10px', textAlign: 'right' }}>Stok Sheet 2027</th>
                      <th style={{ padding: '10px 10px', textAlign: 'right' }}>Fisik - Sheet</th>
                      <th style={{ padding: '10px 10px', textAlign: 'right' }}>Odoo - Sheet</th>
                    </>
                  )}
                  <th style={{ padding: '10px 14px' }}>Petugas (Input)</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={refSheetConnected ? 12 : 9} style={{ padding: '28px', textAlign: 'center', color: 'var(--text-muted)' }}>
                      Memuat data rekap...
                    </td>
                  </tr>
                ) : filteredRecaps.length === 0 ? (
                  <tr>
                    <td colSpan={refSheetConnected ? 12 : 9} style={{ padding: '28px', textAlign: 'center', color: 'var(--text-muted)' }}>
                      {recaps.length === 0
                        ? 'Belum ada data input Stock Opname pada filter ini.'
                        : 'Tidak ada data cocok dengan pencarian / filter selisih.'}
                    </td>
                  </tr>
                ) : (
                  pagedRecaps.map((r) => {
                    const canUpload = Boolean(r.odoo_product_id);
                    const checked = selectedKeySet.has(r.key);
                    return (
                      <tr
                        key={r.key}
                        onClick={() => canUpload && toggleSelectKey(r.key)}
                        style={{
                          borderBottom: '1px solid var(--border-subtle)',
                          background: checked ? 'var(--status-indigo-bg)' : 'transparent',
                          cursor: canUpload ? 'pointer' : 'default'
                        }}
                      >
                        <td
                          style={{ padding: '9px 10px 9px 14px' }}
                          onClick={(e) => e.stopPropagation()}
                        >
                          {canUpload ? (
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleSelectKey(r.key)}
                            />
                          ) : (
                            <span title="Input manual belum terhubung ID produk Odoo" style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>
                              —
                            </span>
                          )}
                        </td>
                        <td style={{ padding: '9px 10px', fontWeight: 700, whiteSpace: 'nowrap', color: 'var(--text-primary)' }}>{r.sheet}</td>
                        <td style={{ padding: '9px 10px', whiteSpace: 'nowrap', color: 'var(--text-secondary)' }}>{r.warehouse_code}</td>
                        <td style={{ padding: '9px 10px' }}>
                          <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{r.product_name}</div>
                          <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>
                            {r.is_manual ? 'INPUT MANUAL (tidak bisa push otomatis ke Odoo)' : `SKU: ${r.sku}`}
                          </div>
                        </td>
                        <td style={{ padding: '9px 10px', color: 'var(--text-secondary)' }}>{r.lot_name || '—'}</td>
                        <td style={{ padding: '9px 10px', textAlign: 'right', fontWeight: 800, color: 'var(--text-primary)', fontVariantNumeric: 'tabular-nums' }}>
                          {formatNum(r.total_qty)} {r.uom}
                        </td>
                        <td style={{ padding: '9px 10px', textAlign: 'right', color: 'var(--text-secondary)', fontVariantNumeric: 'tabular-nums' }}>
                          {formatNum(r.odoo_on_hand)}
                        </td>
                        <td
                          style={{
                            padding: '9px 10px',
                            textAlign: 'right',
                            fontWeight: 700,
                            fontVariantNumeric: 'tabular-nums',
                            color: r.diff_qty > 0 ? 'var(--status-emerald)' : r.diff_qty < 0 ? 'var(--status-rose)' : 'var(--text-muted)'
                          }}
                        >
                          {r.diff_qty === null ? '—' : `${r.diff_qty > 0 ? '+' : ''}${formatNum(r.diff_qty)}`}
                        </td>
                        {refSheetConnected && (
                          <>
                            <td style={{ padding: '9px 10px', textAlign: 'right', color: 'var(--text-secondary)', fontVariantNumeric: 'tabular-nums' }}>
                              {formatNum(r.ref_sheet_stock)}
                              {r.ref_sheet_scope === 'all' && (
                                <span style={{ display: 'block', fontSize: '0.62rem', color: 'var(--text-muted)' }}>
                                  total sheet
                                </span>
                              )}
                            </td>
                            <td
                              style={{
                                padding: '9px 10px',
                                textAlign: 'right',
                                fontWeight: 700,
                                fontVariantNumeric: 'tabular-nums',
                                color:
                                  r.diff_ref_sheet > 0
                                    ? 'var(--status-emerald)'
                                    : r.diff_ref_sheet < 0
                                      ? 'var(--status-rose)'
                                      : 'var(--text-muted)'
                              }}
                            >
                              {r.diff_ref_sheet === null
                                ? '—'
                                : `${r.diff_ref_sheet > 0 ? '+' : ''}${formatNum(r.diff_ref_sheet)}`}
                            </td>
                            <td
                              style={{
                                padding: '9px 10px',
                                textAlign: 'right',
                                fontWeight: 700,
                                fontVariantNumeric: 'tabular-nums',
                                color:
                                  r.diff_odoo_vs_sheet > 0
                                    ? 'var(--status-sky)'
                                    : r.diff_odoo_vs_sheet < 0
                                      ? 'var(--status-amber)'
                                      : 'var(--text-muted)'
                              }}
                            >
                              {r.diff_odoo_vs_sheet === null
                                ? '—'
                                : `${r.diff_odoo_vs_sheet > 0 ? '+' : ''}${formatNum(r.diff_odoo_vs_sheet)}`}
                            </td>
                          </>
                        )}
                        <td style={{ padding: '9px 14px', fontSize: '0.73rem', color: 'var(--text-secondary)' }}>
                          {(r.counters || []).join(', ')} ({r.entry_count}x)
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {filteredRecaps.length > 0 && (
            <div
              style={{
                padding: '10px 16px',
                borderTop: '1px solid var(--border-default)',
                background: 'var(--bg-card-subtle)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '10px',
                flexWrap: 'wrap',
                fontSize: '0.76rem',
                color: 'var(--text-muted)'
              }}
            >
              <span>
                Menampilkan <strong>{(safePage - 1) * pageSize + 1}</strong>–
                <strong>{Math.min(safePage * pageSize, filteredRecaps.length)}</strong> dari{' '}
                <strong>{filteredRecaps.length}</strong> item
                {filteredRecaps.length !== recaps.length ? ` (difilter dari ${recaps.length})` : ''}
              </span>

              {totalPages > 1 && (
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '3px',
                      padding: '5px 10px',
                      borderRadius: '7px',
                      border: '1px solid var(--border-default)',
                      background: 'var(--bg-card)',
                      color: 'var(--text-primary)',
                      fontSize: '0.75rem',
                      fontWeight: 600,
                      cursor: safePage <= 1 ? 'not-allowed' : 'pointer',
                      opacity: safePage <= 1 ? 0.45 : 1
                    }}
                  >
                    <ChevronLeft size={14} />
                    Prev
                  </button>
                  <span style={{ fontWeight: 700, color: 'var(--text-primary)', padding: '0 6px' }}>
                    Halaman {safePage} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '3px',
                      padding: '5px 10px',
                      borderRadius: '7px',
                      border: '1px solid var(--border-default)',
                      background: 'var(--bg-card)',
                      color: 'var(--text-primary)',
                      fontSize: '0.75rem',
                      fontWeight: 600,
                      cursor: safePage >= totalPages ? 'not-allowed' : 'pointer',
                      opacity: safePage >= totalPages ? 0.45 : 1
                    }}
                  >
                    Next
                    <ChevronRight size={14} />
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
