'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  FileSpreadsheet,
  Download,
  RefreshCw,
  UploadCloud,
  CheckCircle2,
  AlertTriangle,
  FlaskConical,
  ExternalLink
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
  const [includeOdoo, setIncludeOdoo] = useState(true);

  const [recaps, setRecaps] = useState([]);
  const [summaryBySheet, setSummaryBySheet] = useState({});
  const [totalEntries, setTotalEntries] = useState(0);
  const [loading, setLoading] = useState(true);

  // Google Sheets sync status (URL stored securely on server)
  const [sheetConnected, setSheetConnected] = useState(false);
  const [sheetViewUrl, setSheetViewUrl] = useState('');
  const [syncingSheet, setSyncingSheet] = useState(false);

  // Odoo Sandbox Push (TESTING ONLY)
  const [testWarehouse, setTestWarehouse] = useState('WHGB');
  const [zeroUncounted, setZeroUncounted] = useState(true);
  const [pushingOdoo, setPushingOdoo] = useState(false);
  const [odooResult, setOdooResult] = useState(null);

  const [feedback, setFeedback] = useState({ text: '', type: '' });

  const loadRecap = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (filterWarehouse) qs.set('warehouse', filterWarehouse);
      if (filterSheet) qs.set('sheet', filterSheet);
      if (includeOdoo) qs.set('include_odoo', '1');

      const res = await fetch(`/api/stock-opname/recap?${qs.toString()}`, { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || 'Gagal memuat rekap.');

      setRecaps(json.recaps || []);
      setSummaryBySheet(json.summary_by_sheet || {});
      setTotalEntries(json.total_entries || 0);
      setSheetConnected(Boolean(json.sheet_connected));
      setSheetViewUrl(json.google_sheet_view_url || '');
    } catch (err) {
      setFeedback({ text: err.message, type: 'error' });
    } finally {
      setLoading(false);
    }
  }, [filterWarehouse, filterSheet, includeOdoo]);

  useEffect(() => {
    loadRecap();
  }, [loadRecap]);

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
      'Selisih',
      'Jumlah Input',
      'Petugas'
    ];
    const rows = recaps.map((r) => [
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

  const handlePushTestingOdoo = async (applyImmediately) => {
    const msg = applyImmediately
      ? `UJI COBA: Isi Counted & LANGSUNG APPLY ke Physical Inventory Odoo khusus produk TESTING di gudang ${testWarehouse}? (Stok produk asli tidak disentuh sama sekali.)`
      : `UJI COBA: Isi kolom Counted di Physical Inventory Odoo (belum Apply) khusus produk TESTING di gudang ${testWarehouse}?`;
    if (!window.confirm(msg)) return;

    setPushingOdoo(true);
    setOdooResult(null);
    setFeedback({ text: '', type: '' });
    try {
      const res = await fetch('/api/stock-opname/recap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'push_testing_odoo',
          warehouse_code: testWarehouse,
          zero_uncounted: zeroUncounted,
          apply_immediately: applyImmediately
        })
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message);
      setOdooResult(json);
      setFeedback({
        text: `Uji coba Odoo selesai (${json.updated_count} produk TESTING di ${testWarehouse}${json.applied ? ' — sudah di-Apply!' : ' — Counted terisi, siap dicek di Physical Inventory Odoo!'})`,
        type: 'success'
      });
      await loadRecap();
    } catch (err) {
      setFeedback({ text: err.message, type: 'error' });
    } finally {
      setPushingOdoo(false);
    }
  };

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
              onClick={loadRecap}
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

        {/* Status Koneksi Google Spreadsheet (Ringkas, tanpa menampilkan script/URL teknis) */}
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
              </div>
              <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                Setiap input dari petugas otomatis masuk ke 11 tab produk. Klik <strong>Sync Semua Tab ke Sheets</strong> setelah ada edit/hapus agar tab REKAP ikut terbaru.
              </div>
            </div>
          </div>
        </section>

        {/* Panel Uji Coba Push ke Physical Inventory Odoo (KHUSUS PRODUK TESTING) */}
        <section
          style={{
            background: 'var(--status-amber-bg)',
            border: '1px solid var(--status-amber-border)',
            borderRadius: '14px',
            padding: '14px 16px',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <FlaskConical size={18} style={{ color: 'var(--status-amber)' }} />
            <div>
              <div style={{ fontSize: '0.88rem', fontWeight: 800, color: 'var(--text-primary)' }}>
                Sandbox Uji Coba Push ke Physical Inventory Odoo (Terkunci HANYA Produk TESTING)
              </div>
              <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>
                Aman 100% — hanya menyentuh 7 produk Testing untuk mensimulasikan alur &ldquo;nol-kan stok &amp; isi hasil SO&rdquo;.
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <select
              value={testWarehouse}
              onChange={(e) => setTestWarehouse(e.target.value)}
              style={{
                padding: '7px 10px',
                borderRadius: '8px',
                border: '1px solid var(--status-amber-border)',
                background: 'var(--bg-input)',
                color: 'var(--text-primary)',
                fontSize: '0.8rem',
                fontWeight: 700
              }}
            >
              {SO_WAREHOUSES.map((w) => (
                <option key={w.code} value={w.code}>
                  {w.code} — {w.name}
                </option>
              ))}
            </select>

            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.78rem', color: 'var(--text-primary)', fontWeight: 600 }}>
              <input
                type="checkbox"
                checked={zeroUncounted}
                onChange={(e) => setZeroUncounted(e.target.checked)}
              />
              Nol-kan produk TESTING lain di {testWarehouse} yang tidak terhitung
            </label>

            <button
              type="button"
              disabled={pushingOdoo}
              onClick={() => handlePushTestingOdoo(false)}
              style={{
                padding: '7px 12px',
                borderRadius: '8px',
                border: '1px solid var(--status-amber)',
                background: 'var(--bg-card)',
                color: 'var(--status-amber)',
                fontSize: '0.76rem',
                fontWeight: 700,
                cursor: 'pointer'
              }}
            >
              1. Isi Counted Odoo Saja (Review Dulu)
            </button>

            <button
              type="button"
              disabled={pushingOdoo}
              onClick={() => handlePushTestingOdoo(true)}
              style={{
                padding: '7px 12px',
                borderRadius: '8px',
                border: 'none',
                background: '#d97706',
                color: '#ffffff',
                fontSize: '0.76rem',
                fontWeight: 700,
                cursor: 'pointer'
              }}
            >
              2. Isi Counted + Langsung Apply di Odoo
            </button>
          </div>

          {odooResult?.report?.length > 0 && (
            <div
              style={{
                background: 'var(--bg-card)',
                borderRadius: '8px',
                padding: '10px',
                border: '1px solid var(--status-amber-border)',
                fontSize: '0.74rem',
                color: 'var(--text-primary)'
              }}
            >
              {odooResult.report.map((r) => (
                <div key={r.quant_id || `${r.product_id}-${r.lot_name || ''}`} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', borderBottom: '1px solid var(--border-subtle)', gap: '10px', flexWrap: 'wrap' }}>
                  <span>
                    <strong>{r.product_name}</strong>
                    {r.lot_name ? ` [Lot: ${r.lot_name}]` : ''} ({r.action === 'zeroed_uncounted' ? 'Di-nolkan' : 'Dari Hasil SO'})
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

        {/* Tabel Rekap */}
        <section
          style={{
            background: 'var(--bg-card)',
            border: '1px solid var(--border-default)',
            borderRadius: '14px',
            overflow: 'hidden',
            boxShadow: 'var(--shadow-subtle)'
          }}
        >
          <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--border-default)', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
              <select
                value={filterWarehouse}
                onChange={(e) => setFilterWarehouse(e.target.value)}
                style={{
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
                  checked={includeOdoo}
                  onChange={(e) => setIncludeOdoo(e.target.checked)}
                />
                Tampilkan On Hand Odoo
              </label>
            </div>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.78rem', textAlign: 'left' }}>
              <thead>
                <tr style={{ background: 'var(--bg-card-subtle)', borderBottom: '1px solid var(--border-default)', color: 'var(--text-muted)', fontSize: '0.7rem', textTransform: 'uppercase' }}>
                  <th style={{ padding: '10px 14px' }}>Sheet</th>
                  <th style={{ padding: '10px 10px' }}>Gudang</th>
                  <th style={{ padding: '10px 10px' }}>Produk - Variant</th>
                  <th style={{ padding: '10px 10px' }}>Lot</th>
                  <th style={{ padding: '10px 10px', textAlign: 'right' }}>Total Fisik</th>
                  <th style={{ padding: '10px 10px', textAlign: 'right' }}>On Hand Odoo</th>
                  <th style={{ padding: '10px 10px', textAlign: 'right' }}>Selisih</th>
                  <th style={{ padding: '10px 14px' }}>Petugas (Input)</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={8} style={{ padding: '28px', textAlign: 'center', color: 'var(--text-muted)' }}>
                      Memuat data rekap...
                    </td>
                  </tr>
                ) : recaps.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ padding: '28px', textAlign: 'center', color: 'var(--text-muted)' }}>
                      Belum ada data input Stock Opname pada filter ini.
                    </td>
                  </tr>
                ) : (
                  recaps.map((r) => (
                    <tr key={r.key} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                      <td style={{ padding: '9px 14px', fontWeight: 700, whiteSpace: 'nowrap', color: 'var(--text-primary)' }}>{r.sheet}</td>
                      <td style={{ padding: '9px 10px', whiteSpace: 'nowrap', color: 'var(--text-secondary)' }}>{r.warehouse_code}</td>
                      <td style={{ padding: '9px 10px' }}>
                        <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{r.product_name}</div>
                        <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>
                          {r.is_manual ? 'INPUT MANUAL' : `SKU: ${r.sku}`}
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
                      <td style={{ padding: '9px 14px', fontSize: '0.73rem', color: 'var(--text-secondary)' }}>
                        {(r.counters || []).join(', ')} ({r.entry_count}x)
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}
