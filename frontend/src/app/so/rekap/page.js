'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  FileSpreadsheet,
  Download,
  RefreshCw,
  Copy,
  Check,
  UploadCloud,
  CheckCircle2,
  AlertTriangle,
  FlaskConical,
  ChevronDown,
  ChevronRight
} from 'lucide-react';
import {
  SO_WAREHOUSES,
  SO_SHEETS,
  GOOGLE_APPS_SCRIPT_TEMPLATE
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

  // Google Sheets Bridge Config
  const [webhookUrl, setWebhookUrl] = useState('');
  const [viewUrl, setViewUrl] = useState('');
  const [savingConfig, setSavingConfig] = useState(false);
  const [syncingSheet, setSyncingSheet] = useState(false);
  const [showScript, setShowScript] = useState(false);
  const [copiedScript, setCopiedScript] = useState(false);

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
      if (json.config) {
        setWebhookUrl(json.config.google_sheet_webhook_url || '');
        setViewUrl(json.config.google_sheet_view_url || '');
      }
    } catch (err) {
      setFeedback({ text: err.message, type: 'error' });
    } finally {
      setLoading(false);
    }
  }, [filterWarehouse, filterSheet, includeOdoo]);

  useEffect(() => {
    loadRecap();
  }, [loadRecap]);

  const handleSaveConfig = async (e) => {
    e.preventDefault();
    setSavingConfig(true);
    setFeedback({ text: '', type: '' });
    try {
      const res = await fetch('/api/stock-opname/recap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_config',
          google_sheet_webhook_url: webhookUrl.trim(),
          google_sheet_view_url: viewUrl.trim()
        })
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message);
      setFeedback({ text: 'URL Google Spreadsheet berhasil disimpan! Setiap input baru otomatis masuk ke tab masing-masing.', type: 'success' });
    } catch (err) {
      setFeedback({ text: err.message, type: 'error' });
    } finally {
      setSavingConfig(false);
    }
  };

  const handleFullSyncSheet = async () => {
    if (!webhookUrl.trim()) {
      setFeedback({ text: 'Isi dan simpan URL Web App Google Apps Script terlebih dahulu.', type: 'error' });
      return;
    }
    setSyncingSheet(true);
    setFeedback({ text: '', type: '' });
    try {
      const res = await fetch('/api/stock-opname/recap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'full_sync_sheet',
          google_sheet_webhook_url: webhookUrl.trim()
        })
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message);
      setFeedback({
        text: `Berhasil sinkronisasi penuh ke Google Sheets: ${json.synced_entries} baris log & ${json.synced_recaps} baris REKAP across ${json.sheets?.length || 11} tab!`,
        type: 'success'
      });
    } catch (err) {
      setFeedback({ text: err.message, type: 'error' });
    } finally {
      setSyncingSheet(false);
    }
  };

  const handleCopyScript = async () => {
    try {
      await navigator.clipboard.writeText(GOOGLE_APPS_SCRIPT_TEMPLATE);
      setCopiedScript(true);
      setTimeout(() => setCopiedScript(false), 2000);
    } catch {}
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
    <div style={{ minHeight: '100vh', background: '#f8fafc', color: '#0f172a', paddingBottom: '48px' }}>
      <header style={{ position: 'sticky', top: 0, zIndex: 50, background: '#ffffff', borderBottom: '1px solid #e2e8f0', padding: '10px 16px' }}>
        <div style={{ maxWidth: '1160px', margin: '0 auto', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Link
              href="/so"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '7px 11px',
                borderRadius: '9px',
                border: '1px solid #e2e8f0',
                background: '#ffffff',
                color: '#334155',
                fontSize: '0.78rem',
                fontWeight: 600,
                textDecoration: 'none'
              }}
            >
              <ArrowLeft size={14} />
              <span>Input SO</span>
            </Link>
            <div>
              <h1 style={{ margin: 0, fontSize: '1rem', fontWeight: 800 }}>
                Rekap Stock Opname &amp; Koneksi Google Sheets
              </h1>
              <div style={{ fontSize: '0.73rem', color: '#64748b' }}>
                {totalEntries} total input parsial · {recaps.length} item unik terakumulasi
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={recaps.length === 0}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '7px 12px',
                borderRadius: '9px',
                border: '1px solid #e2e8f0',
                background: '#ffffff',
                color: '#334155',
                fontSize: '0.78rem',
                fontWeight: 600,
                cursor: 'pointer'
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
                padding: '7px 12px',
                borderRadius: '9px',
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
              background: feedback.type === 'success' ? '#ecfdf5' : '#fef2f2',
              border: `1px solid ${feedback.type === 'success' ? '#a7f3d0' : '#fecaca'}`,
              color: feedback.type === 'success' ? '#047857' : '#b91c1c'
            }}
          >
            {feedback.type === 'success' ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
            <span>{feedback.text}</span>
          </div>
        )}

        {/* 1. Panel Koneksi Google Spreadsheet */}
        <section style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '16px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <FileSpreadsheet size={18} color="#059669" />
              <div>
                <div style={{ fontSize: '0.9rem', fontWeight: 800 }}>Sambungkan ke Google Spreadsheet (11 Tab + Tab REKAP)</div>
                <div style={{ fontSize: '0.74rem', color: '#64748b' }}>
                  Otomatis menulis ke tab TESTING, KAIN, GREIGE, 7 FG Internal Ansania, LAINNYA, dan REKAP.
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowScript((v) => !v)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '6px 11px',
                borderRadius: '8px',
                border: '1px solid #cbd5e1',
                background: '#f8fafc',
                fontSize: '0.75rem',
                fontWeight: 600,
                color: '#334155',
                cursor: 'pointer'
              }}
            >
              {showScript ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              <span>Lihat Kode Google Apps Script</span>
            </button>
          </div>

          {showScript && (
            <div style={{ background: '#0f172a', color: '#e2e8f0', borderRadius: '10px', padding: '12px', fontSize: '0.74rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <span style={{ color: '#94a3b8' }}>
                  Extensions → Apps Script → Paste → Deploy (Web App, Who has access: Anyone)
                </span>
                <button
                  type="button"
                  onClick={handleCopyScript}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                    padding: '4px 10px',
                    borderRadius: '6px',
                    border: '1px solid #334155',
                    background: '#1e293b',
                    color: '#f8fafc',
                    fontSize: '0.72rem',
                    cursor: 'pointer'
                  }}
                >
                  {copiedScript ? <Check size={13} color="#34d399" /> : <Copy size={13} />}
                  <span>{copiedScript ? 'Tersalin!' : 'Copy Script'}</span>
                </button>
              </div>
              <pre style={{ margin: 0, maxHeight: '240px', overflow: 'auto', fontFamily: 'monospace', whiteSpace: 'pre' }}>
                {GOOGLE_APPS_SCRIPT_TEMPLATE}
              </pre>
            </div>
          )}

          <form onSubmit={handleSaveConfig} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '10px', alignItems: 'end' }}>
            <div>
              <label style={{ display: 'block', fontSize: '0.73rem', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                Google Apps Script Web App URL (untuk Auto-Sync)
              </label>
              <input
                type="url"
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                placeholder="https://script.google.com/macros/s/.../exec"
                style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.8rem' }}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '0.73rem', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                Link File Google Spreadsheet (Opsional, buat shortcut)
              </label>
              <input
                type="url"
                value={viewUrl}
                onChange={(e) => setViewUrl(e.target.value)}
                placeholder="https://docs.google.com/spreadsheets/d/..."
                style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.8rem' }}
              />
            </div>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <button
                type="submit"
                disabled={savingConfig}
                style={{
                  padding: '8px 14px',
                  borderRadius: '8px',
                  border: '1px solid #cbd5e1',
                  background: '#ffffff',
                  fontSize: '0.78rem',
                  fontWeight: 700,
                  color: '#0f172a',
                  cursor: 'pointer'
                }}
              >
                {savingConfig ? 'Menyimpan...' : 'Simpan URL'}
              </button>
              <button
                type="button"
                onClick={handleFullSyncSheet}
                disabled={syncingSheet || !webhookUrl.trim()}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '8px 14px',
                  borderRadius: '8px',
                  border: 'none',
                  background: '#059669',
                  color: '#ffffff',
                  fontSize: '0.78rem',
                  fontWeight: 700,
                  cursor: syncingSheet || !webhookUrl.trim() ? 'not-allowed' : 'pointer',
                  opacity: syncingSheet || !webhookUrl.trim() ? 0.55 : 1
                }}
              >
                <UploadCloud size={14} />
                <span>{syncingSheet ? 'Syncing...' : 'Sync Semua Tab ke Sheets'}</span>
              </button>
            </div>
          </form>
        </section>

        {/* 2. Panel Uji Coba Push ke Physical Inventory Odoo (KHUSUS PRODUK TESTING) */}
        <section style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '14px', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <FlaskConical size={18} color="#b45309" />
            <div>
              <div style={{ fontSize: '0.88rem', fontWeight: 800, color: '#78350f' }}>
                Sandbox Uji Coba Push ke Physical Inventory Odoo (Terkunci HANYA Produk TESTING)
              </div>
              <div style={{ fontSize: '0.74rem', color: '#92400e' }}>
                Aman 100% — hanya menyentuh 7 produk Testing untuk mensimulasikan alur &ldquo;nol-kan stok &amp; isi hasil SO&rdquo;.
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <select
              value={testWarehouse}
              onChange={(e) => setTestWarehouse(e.target.value)}
              style={{ padding: '7px 10px', borderRadius: '8px', border: '1px solid #fcd34d', background: '#ffffff', fontSize: '0.8rem', fontWeight: 700 }}
            >
              {SO_WAREHOUSES.map((w) => (
                <option key={w.code} value={w.code}>
                  {w.code} — {w.name}
                </option>
              ))}
            </select>

            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.78rem', color: '#78350f', fontWeight: 600 }}>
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
                border: '1px solid #d97706',
                background: '#ffffff',
                color: '#b45309',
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
            <div style={{ background: '#ffffff', borderRadius: '8px', padding: '10px', border: '1px solid #fde68a', fontSize: '0.74rem' }}>
              {odooResult.report.map((r) => (
                <div key={r.product_id} style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0', borderBottom: '1px solid #fef3c7' }}>
                  <span>
                    <strong>{r.product_name}</strong> ({r.action === 'zeroed_uncounted' ? 'Di-nolkan' : 'Dari Hasil SO'})
                  </span>
                  <span>
                    On Hand awal: <strong>{formatNum(r.previous_on_hand)}</strong> → Counted:{' '}
                    <strong style={{ color: '#047857' }}>{formatNum(r.counted_set_to)}</strong>
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* 3. Ringkasan per Sheet & Tabel Rekap */}
        <section style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '14px', overflow: 'hidden' }}>
          <div style={{ padding: '12px 16px', borderBottom: '1px solid #e2e8f0', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
              <select
                value={filterWarehouse}
                onChange={(e) => setFilterWarehouse(e.target.value)}
                style={{ padding: '7px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.78rem', fontWeight: 600 }}
              >
                <option value="">Semua Gudang (WHGB, WHSX, WHRDM)</option>
                {SO_WAREHOUSES.map((w) => (
                  <option key={w.code} value={w.code}>{w.code} — {w.name}</option>
                ))}
              </select>

              <select
                value={filterSheet}
                onChange={(e) => setFilterSheet(e.target.value)}
                style={{ padding: '7px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.78rem', fontWeight: 600 }}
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

              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '0.76rem', color: '#475569' }}>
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
                <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0', color: '#64748b', fontSize: '0.7rem', textTransform: 'uppercase' }}>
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
                    <td colSpan={8} style={{ padding: '28px', textAlign: 'center', color: '#64748b' }}>
                      Memuat data rekap...
                    </td>
                  </tr>
                ) : recaps.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ padding: '28px', textAlign: 'center', color: '#94a3b8' }}>
                      Belum ada data input Stock Opname pada filter ini.
                    </td>
                  </tr>
                ) : (
                  recaps.map((r) => (
                    <tr key={r.key} style={{ borderBottom: '1px solid #f1f5f9' }}>
                      <td style={{ padding: '9px 14px', fontWeight: 700, whiteSpace: 'nowrap' }}>{r.sheet}</td>
                      <td style={{ padding: '9px 10px', whiteSpace: 'nowrap' }}>{r.warehouse_code}</td>
                      <td style={{ padding: '9px 10px' }}>
                        <div style={{ fontWeight: 600, color: '#0f172a' }}>{r.product_name}</div>
                        <div style={{ fontSize: '0.68rem', color: '#64748b' }}>
                          {r.is_manual ? 'INPUT MANUAL' : `SKU: ${r.sku}`}
                        </div>
                      </td>
                      <td style={{ padding: '9px 10px', color: '#475569' }}>{r.lot_name || '—'}</td>
                      <td style={{ padding: '9px 10px', textAlign: 'right', fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>
                        {formatNum(r.total_qty)} {r.uom}
                      </td>
                      <td style={{ padding: '9px 10px', textAlign: 'right', color: '#475569', fontVariantNumeric: 'tabular-nums' }}>
                        {formatNum(r.odoo_on_hand)}
                      </td>
                      <td
                        style={{
                          padding: '9px 10px',
                          textAlign: 'right',
                          fontWeight: 700,
                          fontVariantNumeric: 'tabular-nums',
                          color: r.diff_qty > 0 ? '#059669' : r.diff_qty < 0 ? '#dc2626' : '#64748b'
                        }}
                      >
                        {r.diff_qty === null ? '—' : `${r.diff_qty > 0 ? '+' : ''}${formatNum(r.diff_qty)}`}
                      </td>
                      <td style={{ padding: '9px 14px', fontSize: '0.73rem', color: '#475569' }}>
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
