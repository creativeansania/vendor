'use client';

import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import Link from 'next/link';
import {
  ClipboardList,
  Search,
  PlusCircle,
  CheckCircle2,
  AlertTriangle,
  Trash2,
  Edit3,
  Check,
  X,
  BarChart3,
  FileSpreadsheet,
  RefreshCw,
  User,
  Warehouse,
  Package,
  ChevronLeft,
  ChevronRight
} from 'lucide-react';
import ThemeToggle from '@/components/ThemeToggle';
import {
  DEFAULT_SO_LOT,
  QUICK_SO_LOTS,
  SO_WAREHOUSES,
  SO_SHEETS,
  SO_SHEET_BY_KEY
} from '@/lib/services/stockOpname/stockOpnameConfig';

function formatNum(val) {
  const n = Number(val || 0);
  if (!Number.isFinite(n)) return '0';
  return new Intl.NumberFormat('id-ID', { maximumFractionDigits: 3 }).format(n);
}

/**
 * Parse single qty or comma-separated multi-roll qty (decimal uses dot '.').
 * Example: "80.19, 75.5, 82" -> { valid: true, rolls: [80.19, 75.5, 82], total: 237.69 }
 */
function parseMultiRollQty(raw) {
  const text = String(raw || '').trim();
  if (!text) return { valid: false, empty: true, rolls: [], total: 0, invalidTokens: [] };

  const parts = text
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p !== '');

  if (parts.length === 0) {
    return { valid: false, empty: true, rolls: [], total: 0, invalidTokens: [] };
  }

  const rolls = [];
  const invalidTokens = [];

  for (const part of parts) {
    if (!/^\d+(\.\d+)?$/.test(part)) {
      invalidTokens.push(part);
      continue;
    }
    const n = Number(part);
    if (!Number.isFinite(n) || n < 0) {
      invalidTokens.push(part);
      continue;
    }
    rolls.push(Math.round(n * 1000) / 1000);
  }

  const total = Math.round(rolls.reduce((s, n) => s + n, 0) * 1000) / 1000;
  return {
    valid: invalidTokens.length === 0 && rolls.length > 0,
    empty: false,
    rolls,
    total,
    invalidTokens
  };
}

function formatTimeWib(iso) {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Jakarta'
  }).format(d);
}

export default function StockOpnameInputPage() {
  const [counterName, setCounterName] = useState('');
  const [warehouseCode, setWarehouseCode] = useState('WHGB');
  const [activeSheet, setActiveSheet] = useState('TESTING');

  // Product selection vs manual mode
  const [isManual, setIsManual] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [products, setProducts] = useState([]);
  const [loadingProducts, setLoadingProducts] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState(null);

  // Manual & qty inputs
  const [manualName, setManualName] = useState('');
  const [manualUom, setManualUom] = useState('pcs');
  const [lotName, setLotName] = useState('');
  const [lotSuggestions, setLotSuggestions] = useState([]);
  const [loadingLots, setLoadingLots] = useState(false);
  const [qty, setQty] = useState('');
  const [areaNote, setAreaNote] = useState('');

  // Entries list, search & pagination
  const [entries, setEntries] = useState([]);
  const [loadingEntries, setLoadingEntries] = useState(false);
  const [onlyMine, setOnlyMine] = useState(false);
  const [historySearch, setHistorySearch] = useState('');
  const [historyPage, setHistoryPage] = useState(1);
  const HISTORY_PAGE_SIZE = 20;
  const [submitting, setSubmitting] = useState(false);
  const [sheetConnected, setSheetConnected] = useState(false);
  const [sheetViewUrl, setSheetViewUrl] = useState('');
  const [feedback, setFeedback] = useState({ text: '', type: '' });

  // Inline edit state
  const [editingId, setEditingId] = useState(null);
  const [editQty, setEditQty] = useState('');
  const [editNote, setEditNote] = useState('');

  const qtyInputRef = useRef(null);
  const sheetDef = SO_SHEET_BY_KEY[activeSheet] || SO_SHEETS[0];
  const activeUom = isManual || sheetDef.manualOnly ? manualUom : selectedProduct?.uom || sheetDef.defaultUom;
  const isRollMode =
    activeSheet === 'KAIN' ||
    activeSheet === 'GREIGE' ||
    ['yard', 'meter', 'roll', 'm', 'yd'].includes(String(activeUom || '').toLowerCase());
  const isLotTrackedProduct = !isManual && !sheetDef.manualOnly && selectedProduct?.tracking === 'lot';
  const parsedQty = parseMultiRollQty(qty);

  // Fetch existing Odoo lots in this warehouse whenever a lot-tracked product is selected
  useEffect(() => {
    if (!isLotTrackedProduct || !selectedProduct?.id) {
      setLotSuggestions([]);
      return;
    }
    let cancelled = false;
    setLoadingLots(true);
    fetch(`/api/stock-opname/lots?product_id=${selectedProduct.id}&warehouse=${encodeURIComponent(warehouseCode)}`, {
      cache: 'no-store'
    })
      .then((r) => r.json())
      .then((json) => {
        if (!cancelled && json.success) {
          setLotSuggestions(json.lots || []);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingLots(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isLotTrackedProduct, selectedProduct?.id, warehouseCode]);

  // Restore saved counter name & warehouse from localStorage
  useEffect(() => {
    try {
      const savedName = localStorage.getItem('kss_so_counter_name');
      const savedWh = localStorage.getItem('kss_so_warehouse');
      if (savedName) setCounterName(savedName);
      if (savedWh && ['WHGB', 'WHSX', 'WHRDM'].includes(savedWh)) {
        setWarehouseCode(savedWh);
      }
    } catch {}
  }, []);

  const handleCounterChange = (val) => {
    setCounterName(val);
    try {
      localStorage.setItem('kss_so_counter_name', val);
    } catch {}
  };

  const handleWarehouseChange = (code) => {
    setWarehouseCode(code);
    try {
      localStorage.setItem('kss_so_warehouse', code);
    } catch {}
  };

  // Switch sheet
  const handleSelectSheet = (key) => {
    const def = SO_SHEET_BY_KEY[key];
    setActiveSheet(key);
    setSelectedProduct(null);
    setSearchQuery('');
    setLotName('');
    setQty('');
    setManualName('');
    setManualUom(def?.defaultUom || 'pcs');
    setIsManual(Boolean(def?.manualOnly));
  };

  // Fetch products for current sheet + searchQuery (debounced)
  useEffect(() => {
    if (sheetDef.manualOnly || isManual) {
      setProducts([]);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoadingProducts(true);
      try {
        const qs = new URLSearchParams({
          sheet: activeSheet,
          q: searchQuery.trim(),
          limit: '40'
        });
        const res = await fetch(`/api/stock-opname/products?${qs.toString()}`, { cache: 'no-store' });
        const json = await res.json();
        if (!cancelled && json.success) {
          setProducts(json.products || []);
        }
      } catch (err) {
        if (!cancelled) console.warn('Gagal cari produk:', err);
      } finally {
        if (!cancelled) setLoadingProducts(false);
      }
    }, 240);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [activeSheet, searchQuery, isManual, sheetDef.manualOnly]);

  // Fetch recent entries for activeSheet & warehouseCode
  const loadEntries = useCallback(async () => {
    setLoadingEntries(true);
    try {
      const qs = new URLSearchParams({
        sheet: activeSheet,
        warehouse: warehouseCode,
        limit: '500'
      });
      if (onlyMine && counterName.trim()) {
        qs.set('counter', counterName.trim());
      }
      const res = await fetch(`/api/stock-opname/entries?${qs.toString()}`, { cache: 'no-store' });
      const json = await res.json();
      if (json.success) {
        setEntries(json.entries || []);
        setSheetConnected(Boolean(json.sheet_connected));
        setSheetViewUrl(json.google_sheet_view_url || '');
      }
    } catch (err) {
      console.warn('Gagal memuat riwayat SO:', err);
    } finally {
      setLoadingEntries(false);
    }
  }, [activeSheet, warehouseCode, onlyMine, counterName]);

  useEffect(() => {
    loadEntries();
  }, [loadEntries]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFeedback({ text: '', type: '' });

    if (!counterName.trim()) {
      setFeedback({ text: 'Isi Nama Petugas terlebih dahulu di bagian atas.', type: 'error' });
      return;
    }

    const useManual = isManual || sheetDef.manualOnly;
    if (!useManual && !selectedProduct) {
      setFeedback({ text: 'Pilih produk dari daftar pencarian (atau aktifkan mode Tulis Manual).', type: 'error' });
      return;
    }
    if (useManual && !manualName.trim()) {
      setFeedback({ text: 'Ketik Nama Produk & Variant pada kolom Tulis Manual.', type: 'error' });
      return;
    }

    const parsed = parseMultiRollQty(qty);
    if (parsed.empty || !parsed.valid) {
      setFeedback({
        text:
          parsed.invalidTokens.length > 0
            ? `Format angka tidak valid: "${parsed.invalidTokens.join(', ')}". Pisah per roll pakai koma (,) dan desimal pakai titik (.), misal: 80.19, 75.5`
            : 'Isi angka Qty yang valid.',
        type: 'error'
      });
      return;
    }

    const finalRolls = parsed.rolls.length > 1 || isRollMode ? parsed.rolls : [];
    const rollSummaryText =
      parsed.rolls.length > 1 ? `${parsed.rolls.length} roll: ${parsed.rolls.join(', ')}` : '';
    const trimmedNote = areaNote.trim();
    const combinedAreaNote = rollSummaryText
      ? trimmedNote
        ? `${trimmedNote} | ${rollSummaryText}`
        : rollSummaryText
      : trimmedNote;

    const effectiveLotName = lotName.trim() || (isLotTrackedProduct ? DEFAULT_SO_LOT : '');

    setSubmitting(true);
    try {
      const payload = {
        sheet: activeSheet,
        warehouse_code: warehouseCode,
        counter_name: counterName.trim(),
        is_manual: useManual,
        odoo_product_id: useManual ? null : selectedProduct.id,
        sku: useManual ? 'MANUAL' : selectedProduct.sku || '',
        product_name: useManual ? manualName.trim() : selectedProduct.display_name,
        lot_name: effectiveLotName,
        qty: parsed.total,
        rolls: finalRolls,
        uom: activeUom,
        area_note: combinedAreaNote
      };

      const res = await fetch('/api/stock-opname/entries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.message || 'Gagal menyimpan input SO.');
      }

      const saved = json.entry;
      setFeedback({
        text: `Tersimpan: ${saved.product_name} = ${formatNum(saved.qty)} ${saved.uom}${
          parsed.rolls.length > 1 ? ` (${parsed.rolls.length} roll)` : ''
        } (${warehouseCode})${saved.sheet_synced ? ' · Terkirim ke Google Sheets' : ''}`,
        type: 'success'
      });

      setQty('');
      setLotName('');
      if (useManual) setManualName('');
      await loadEntries();
    } catch (err) {
      setFeedback({ text: err.message, type: 'error' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveEdit = async (id) => {
    try {
      const res = await fetch('/api/stock-opname/entries', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, qty: Number(editQty), area_note: editNote })
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message);
      setEditingId(null);
      setFeedback({ text: 'Perubahan Qty tersimpan (klik Sync Semua Tab di halaman Rekap untuk update Google Sheets).', type: 'success' });
      await loadEntries();
    } catch (err) {
      setFeedback({ text: err.message, type: 'error' });
    }
  };

  const handleDeleteEntry = async (entry) => {
    if (!window.confirm(`Hapus input "${entry.product_name}" (${formatNum(entry.qty)} ${entry.uom})?`)) {
      return;
    }
    try {
      const res = await fetch(`/api/stock-opname/entries?id=${entry.id}`, { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message);
      await loadEntries();
    } catch (err) {
      setFeedback({ text: err.message, type: 'error' });
    }
  };

  const filteredEntries = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return entries;
    const tokens = q.split(/\s+/).filter(Boolean);
    return entries.filter((e) => {
      const hay = `${e.sku || ''} ${e.product_name || ''} ${e.counter_name || ''} ${e.lot_name || ''} ${e.area_note || ''}`.toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });
  }, [entries, historySearch]);

  const historyTotalPages = Math.max(1, Math.ceil(filteredEntries.length / HISTORY_PAGE_SIZE));
  const safeHistoryPage = Math.min(historyPage, historyTotalPages);
  const pagedEntries = useMemo(() => {
    const start = (safeHistoryPage - 1) * HISTORY_PAGE_SIZE;
    return filteredEntries.slice(start, start + HISTORY_PAGE_SIZE);
  }, [filteredEntries, safeHistoryPage]);

  useEffect(() => {
    setHistoryPage(1);
  }, [activeSheet, warehouseCode, onlyMine, historySearch]);

  const totalQtySheet = filteredEntries.reduce((sum, e) => sum + Number(e.qty || 0), 0);

  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg-canvas)', color: 'var(--text-primary)', paddingBottom: '48px' }}>
      {/* Top Navbar */}
      <header
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 50,
          background: 'var(--bg-card)',
          borderBottom: '1px solid var(--border-default)',
          padding: '10px 14px'
        }}
      >
        <div
          style={{
            maxWidth: '960px',
            margin: '0 auto',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '10px',
            flexWrap: 'wrap'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '9px' }}>
            <div
              style={{
                width: '34px',
                height: '34px',
                borderRadius: '10px',
                background: 'var(--status-indigo-bg)',
                color: 'var(--status-indigo)',
                border: '1px solid var(--status-indigo-border)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}
            >
              <ClipboardList size={18} />
            </div>
            <div>
              <h1 style={{ margin: 0, fontSize: '0.98rem', fontWeight: 800, color: 'var(--text-primary)' }}>
                Input Stock Opname
              </h1>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                Input parsial multi-petugas · {sheetConnected ? 'Terhubung Google Sheets' : 'Tersimpan di sistem'}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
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
                  padding: '8px 11px',
                  borderRadius: '10px',
                  border: '1px solid var(--status-emerald-border)',
                  background: 'var(--status-emerald-bg)',
                  color: 'var(--status-emerald)',
                  fontSize: '0.76rem',
                  fontWeight: 600,
                  textDecoration: 'none'
                }}
              >
                <FileSpreadsheet size={14} />
                <span>Sheets</span>
              </a>
            )}
            <Link
              href="/so/rekap"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '8px 12px',
                borderRadius: '10px',
                background: '#4f46e5',
                color: '#ffffff',
                fontSize: '0.76rem',
                fontWeight: 600,
                textDecoration: 'none'
              }}
            >
              <BarChart3 size={14} />
              <span>Rekap</span>
            </Link>
          </div>
        </div>
      </header>

      <main style={{ maxWidth: '960px', margin: '0 auto', padding: '14px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
        {/* 1. Identitas Petugas & Gudang */}
        <section
          style={{
            background: 'var(--bg-card)',
            border: '1px solid var(--border-default)',
            borderRadius: '14px',
            padding: '14px',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))',
            gap: '12px',
            boxShadow: 'var(--shadow-subtle)'
          }}
        >
          <div>
            <label style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '0.74rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '6px' }}>
              <User size={13} />
              <span>Nama Petugas Penginput</span>
            </label>
            <input
              type="text"
              value={counterName}
              onChange={(e) => handleCounterChange(e.target.value)}
              placeholder="Ketik nama Anda (misal: Budi / Rina)..."
              style={{
                width: '100%',
                padding: '9px 11px',
                borderRadius: '9px',
                border: counterName.trim() ? '1.5px solid var(--status-indigo-border)' : '1.5px solid var(--status-rose-border)',
                background: 'var(--bg-input)',
                fontSize: '1rem',
                fontWeight: 600,
                color: 'var(--text-primary)',
                outline: 'none'
              }}
            />
          </div>

          <div>
            <label style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '0.74rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '6px' }}>
              <Warehouse size={13} />
              <span>Pilih Gudang</span>
            </label>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' }}>
              {SO_WAREHOUSES.map((w) => {
                const active = warehouseCode === w.code;
                return (
                  <button
                    key={w.code}
                    type="button"
                    onClick={() => handleWarehouseChange(w.code)}
                    style={{
                      padding: '8px 6px',
                      borderRadius: '9px',
                      border: active ? '1.5px solid var(--status-indigo)' : '1px solid var(--border-default)',
                      background: active ? 'var(--status-indigo-bg)' : 'var(--bg-card-subtle)',
                      color: active ? 'var(--status-indigo)' : 'var(--text-secondary)',
                      fontWeight: active ? 800 : 600,
                      fontSize: '0.8rem',
                      cursor: 'pointer',
                      textAlign: 'center'
                    }}
                    title={w.name}
                  >
                    <div>{w.code}</div>
                    <div style={{ fontSize: '0.64rem', fontWeight: 500, opacity: 0.82 }}>
                      {w.name.replace('Gudang ', '')}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* 2. Pilihan Tab / Sheet */}
        <section
          style={{
            background: 'var(--bg-card)',
            border: '1px solid var(--border-default)',
            borderRadius: '14px',
            padding: '12px 14px',
            boxShadow: 'var(--shadow-subtle)'
          }}
        >
          <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '8px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            Pilih Sheet / Kelompok Produk (11 Tab)
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
            {SO_SHEETS.map((s) => {
              const active = activeSheet === s.key;
              const isTesting = s.key === 'TESTING';
              return (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => handleSelectSheet(s.key)}
                  style={{
                    padding: '6px 11px',
                    borderRadius: '999px',
                    border: active
                      ? `1.5px solid ${isTesting ? 'var(--status-amber)' : 'var(--status-indigo)'}`
                      : '1px solid var(--border-default)',
                    background: active
                      ? isTesting
                        ? 'var(--status-amber-bg)'
                        : 'var(--status-indigo-bg)'
                      : 'var(--bg-card-subtle)',
                    color: active
                      ? isTesting
                        ? 'var(--status-amber)'
                        : 'var(--status-indigo)'
                      : 'var(--text-secondary)',
                    fontSize: '0.76rem',
                    fontWeight: active ? 700 : 500,
                    cursor: 'pointer'
                  }}
                >
                  {s.label}
                </button>
              );
            })}
          </div>
        </section>

        {/* Feedback Banner */}
        {feedback.text && (
          <div
            style={{
              padding: '10px 14px',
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

        {/* 3. Form Input Hitungan */}
        <form
          onSubmit={handleSubmit}
          style={{
            background: 'var(--bg-card)',
            border: '1px solid var(--border-default)',
            borderRadius: '14px',
            padding: '16px',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px',
            boxShadow: 'var(--shadow-subtle)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.88rem', fontWeight: 800, color: 'var(--text-primary)' }}>
              <Package size={16} style={{ color: 'var(--status-indigo)' }} />
              <span>Input Sheet: {sheetDef.label} ({warehouseCode})</span>
            </div>

            {!sheetDef.manualOnly && (
              <div style={{ display: 'inline-flex', padding: '3px', borderRadius: '9px', background: 'var(--bg-card-subtle)', border: '1px solid var(--border-subtle)' }}>
                <button
                  type="button"
                  onClick={() => setIsManual(false)}
                  style={{
                    padding: '4px 10px',
                    borderRadius: '7px',
                    border: 'none',
                    fontSize: '0.74rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                    background: !isManual ? 'var(--bg-card)' : 'transparent',
                    color: !isManual ? 'var(--text-primary)' : 'var(--text-muted)',
                    boxShadow: !isManual ? 'var(--shadow-subtle)' : 'none'
                  }}
                >
                  Cari Produk Odoo
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsManual(true);
                    setSelectedProduct(null);
                  }}
                  style={{
                    padding: '4px 10px',
                    borderRadius: '7px',
                    border: 'none',
                    fontSize: '0.74rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                    background: isManual ? 'var(--bg-card)' : 'transparent',
                    color: isManual ? 'var(--status-amber)' : 'var(--text-muted)',
                    boxShadow: isManual ? 'var(--shadow-subtle)' : 'none'
                  }}
                >
                  Tulis Manual
                </button>
              </div>
            )}
          </div>

          {!isManual && !sheetDef.manualOnly ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <div style={{ position: 'relative' }}>
                <Search size={15} style={{ position: 'absolute', left: '11px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={
                    activeSheet === 'KAIN'
                      ? 'Ketik nama kain / warna / kode (misal: bsy hitam, voal basic)...'
                      : activeSheet === 'LAINNYA'
                        ? 'Cari Finish Good Internal / External (misal: bergo hitam, elzatta, pashmina)...'
                        : 'Cari Nama - Variant (misal: hitam pouch, dusty pink, grade a)...'
                  }
                  style={{
                    width: '100%',
                    padding: '9px 12px 9px 34px',
                    borderRadius: '9px',
                    border: '1px solid var(--border-strong)',
                    background: 'var(--bg-input)',
                    fontSize: '1rem',
                    color: 'var(--text-primary)',
                    outline: 'none'
                  }}
                />
              </div>

              {selectedProduct && (
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: '10px',
                    background: 'var(--status-indigo-bg)',
                    border: '1.5px solid var(--status-indigo-border)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '10px'
                  }}
                >
                  <div>
                    <div style={{ fontSize: '0.7rem', fontWeight: 700, color: 'var(--status-indigo)' }}>
                      PRODUK TERPILIH {selectedProduct.sku ? `· SKU ${selectedProduct.sku}` : ''}
                    </div>
                    <div style={{ fontSize: '0.84rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                      {selectedProduct.display_name}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedProduct(null)}
                    style={{ background: 'transparent', border: 'none', color: 'var(--status-indigo)', cursor: 'pointer', padding: '4px' }}
                    title="Ganti produk"
                  >
                    <X size={16} />
                  </button>
                </div>
              )}

              {/* Search Results Picker */}
              <div
                style={{
                  maxHeight: '195px',
                  overflowY: 'auto',
                  border: '1px solid var(--border-default)',
                  borderRadius: '10px',
                  background: 'var(--bg-input)'
                }}
              >
                {loadingProducts ? (
                  <div style={{ padding: '16px', textAlign: 'center', fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                    Mencari produk di Odoo...
                  </div>
                ) : products.length === 0 ? (
                  <div style={{ padding: '16px', textAlign: 'center', fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                    Tidak ada produk cocok. Coba kata kunci lain atau klik <strong>Tulis Manual</strong>.
                  </div>
                ) : (
                  products.map((p) => {
                    const isSelected = selectedProduct?.id === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setSelectedProduct(p);
                          setTimeout(() => qtyInputRef.current?.focus(), 60);
                        }}
                        style={{
                          width: '100%',
                          textAlign: 'left',
                          padding: '9px 12px',
                          border: 'none',
                          borderBottom: '1px solid var(--border-subtle)',
                          background: isSelected ? 'var(--status-indigo-bg)' : 'transparent',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '8px'
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: '0.8rem', fontWeight: isSelected ? 700 : 600, color: 'var(--text-primary)' }}>
                            {p.display_name}
                          </div>
                          <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                            {p.sku ? `SKU: ${p.sku} · ` : ''}Satuan: {p.uom}
                            {p.tracking === 'lot' ? ' · Lot/Roll' : ''}
                            {activeSheet === 'LAINNYA' && p.category ? ` · ${p.category}` : ''}
                          </div>
                        </div>
                        {isSelected && <Check size={16} style={{ color: 'var(--status-indigo)', flexShrink: 0 }} />}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.74rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '4px' }}>
                  Nama Produk &amp; Variant (Tulis Manual)
                </label>
                <input
                  type="text"
                  value={manualName}
                  onChange={(e) => setManualName(e.target.value)}
                  placeholder="Contoh: KRD PARIS MOTIF X - HITAM GRADE A"
                  style={{
                    width: '100%',
                    padding: '9px 11px',
                    borderRadius: '9px',
                    border: '1px solid var(--status-amber-border)',
                    background: 'var(--status-amber-bg)',
                    fontSize: '1rem',
                    color: 'var(--text-primary)'
                  }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.74rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '4px' }}>
                  Satuan
                </label>
                <select
                  value={manualUom}
                  onChange={(e) => setManualUom(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '9px 10px',
                    borderRadius: '9px',
                    border: '1px solid var(--border-strong)',
                    background: 'var(--bg-input)',
                    fontSize: '1rem',
                    color: 'var(--text-primary)'
                  }}
                >
                  <option value="pcs">pcs</option>
                  <option value="yard">yard</option>
                  <option value="meter">meter</option>
                  <option value="kg">kg</option>
                  <option value="roll">roll</option>
                </select>
              </div>
            </div>
          )}

          {/* Qty + Lot + Area Note */}
          <div style={{ display: 'grid', gridTemplateColumns: isRollMode ? '1fr' : 'repeat(auto-fit, minmax(150px, 1fr))', gap: '10px' }}>
            <div>
              <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '6px', fontSize: '0.74rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '4px' }}>
                <span>
                  {isRollMode
                    ? `Qty per Roll (${activeUom}) — pisah koma (,) · desimal titik (.)`
                    : `Qty Hitung (${activeUom})`}
                </span>
                {!parsedQty.empty && parsedQty.valid && parsedQty.rolls.length > 1 && (
                  <span
                    style={{
                      fontSize: '0.72rem',
                      fontWeight: 800,
                      padding: '2px 8px',
                      borderRadius: '999px',
                      background: 'var(--status-emerald-bg)',
                      color: 'var(--status-emerald)',
                      border: '1px solid var(--status-emerald-border)'
                    }}
                  >
                    {parsedQty.rolls.length} roll · Total {formatNum(parsedQty.total)} {activeUom}
                  </span>
                )}
              </label>
              <input
                ref={qtyInputRef}
                type={isRollMode ? 'text' : 'number'}
                inputMode={isRollMode ? 'text' : 'decimal'}
                step={isRollMode ? undefined : 'any'}
                min={isRollMode ? undefined : '0'}
                required
                value={qty}
                onChange={(e) => setQty(e.target.value)}
                placeholder={isRollMode ? 'Contoh: 80.19, 75.5, 82' : '0'}
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  borderRadius: '9px',
                  border:
                    !parsedQty.empty && !parsedQty.valid
                      ? '1.5px solid var(--status-rose)'
                      : '1.5px solid var(--status-indigo)',
                  background: 'var(--bg-input)',
                  fontSize: '1.02rem',
                  fontWeight: 800,
                  color: 'var(--text-primary)',
                  outline: 'none'
                }}
              />

              {isRollMode && parsedQty.empty && (
                <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                  Bisa input banyak roll sekaligus dipisah koma <strong>(,)</strong>, gunakan titik <strong>(.)</strong> untuk desimal (contoh: <code>80.19, 75.5, 82</code>).
                </div>
              )}

              {!parsedQty.empty && !parsedQty.valid && (
                <div style={{ fontSize: '0.72rem', fontWeight: 600, color: 'var(--status-rose)', marginTop: '4px' }}>
                  Format tidak valid: <strong>{parsedQty.invalidTokens.join(', ')}</strong> — pisah roll pakai koma (,) dan desimal pakai titik (.).
                </div>
              )}

              {!parsedQty.empty && parsedQty.valid && (parsedQty.rolls.length > 1 || isRollMode) && (
                <div
                  style={{
                    marginTop: '6px',
                    padding: '8px 10px',
                    borderRadius: '9px',
                    background: 'var(--bg-card-subtle)',
                    border: '1px solid var(--border-default)',
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    gap: '6px',
                    fontSize: '0.74rem'
                  }}
                >
                  <span style={{ fontWeight: 700, color: 'var(--text-secondary)' }}>
                    Terbaca {parsedQty.rolls.length} roll:
                  </span>
                  {parsedQty.rolls.map((r, idx) => (
                    <span
                      key={`${idx}-${r}`}
                      style={{
                        padding: '2px 7px',
                        borderRadius: '6px',
                        background: 'var(--status-indigo-bg)',
                        color: 'var(--status-indigo)',
                        border: '1px solid var(--status-indigo-border)',
                        fontWeight: 700,
                        fontVariantNumeric: 'tabular-nums'
                      }}
                    >
                      #{idx + 1}: {r}
                    </span>
                  ))}
                  <span style={{ marginLeft: 'auto', fontWeight: 800, color: 'var(--status-emerald)' }}>
                    Total: {formatNum(parsedQty.total)} {activeUom}
                  </span>
                </div>
              )}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '10px' }}>
              {(sheetDef.showLot || isLotTrackedProduct) && (
                <div>
                  <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '4px', fontSize: '0.74rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '4px' }}>
                    <span>No. Lot / Roll</span>
                    {isLotTrackedProduct && (
                      <span
                        style={{
                          fontSize: '0.66rem',
                          fontWeight: 700,
                          padding: '1px 7px',
                          borderRadius: '999px',
                          background: 'var(--status-amber-bg)',
                          color: 'var(--status-amber)',
                          border: '1px solid var(--status-amber-border)'
                        }}
                      >
                        Pakai Lot · Kosong = {DEFAULT_SO_LOT}
                      </span>
                    )}
                  </label>
                  <input
                    type="text"
                    value={lotName}
                    onChange={(e) => setLotName(e.target.value)}
                    placeholder={
                      isLotTrackedProduct
                        ? `Kosongkan = otomatis "${DEFAULT_SO_LOT}", atau pilih/ketik...`
                        : 'Opsional (misal: 1 atau SO-2026)'
                    }
                    style={{
                      width: '100%',
                      padding: '10px 11px',
                      borderRadius: '9px',
                      border: isLotTrackedProduct ? '1px solid var(--status-amber-border)' : '1px solid var(--border-strong)',
                      background: 'var(--bg-input)',
                      fontSize: '1rem',
                      color: 'var(--text-primary)'
                    }}
                  />

                  {isLotTrackedProduct && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px', marginTop: '6px', alignItems: 'center' }}>
                      {loadingLots && (
                        <span style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>Memuat lot gudang...</span>
                      )}
                      {lotSuggestions.slice(0, 6).map((l) => {
                        const active = lotName.trim() === l.lot_name;
                        return (
                          <button
                            key={l.lot_name}
                            type="button"
                            onClick={() => setLotName(l.lot_name)}
                            style={{
                              padding: '3px 8px',
                              borderRadius: '999px',
                              border: active ? '1.5px solid var(--status-indigo)' : '1px solid var(--border-default)',
                              background: active ? 'var(--status-indigo-bg)' : 'var(--bg-card-subtle)',
                              color: active ? 'var(--status-indigo)' : 'var(--text-secondary)',
                              fontSize: '0.7rem',
                              fontWeight: 700,
                              cursor: 'pointer'
                            }}
                          >
                            Lot {l.lot_name}
                            {l.qty_in_wh > 0 ? ` (${formatNum(l.qty_in_wh)})` : ''}
                          </button>
                        );
                      })}
                      {QUICK_SO_LOTS.filter((q) => !lotSuggestions.some((l) => l.lot_name === q)).map((q) => {
                        const active = lotName.trim() === q;
                        return (
                          <button
                            key={q}
                            type="button"
                            onClick={() => setLotName(q)}
                            style={{
                              padding: '3px 8px',
                              borderRadius: '999px',
                              border: active ? '1.5px solid var(--status-amber)' : '1px dashed var(--status-amber-border)',
                              background: active ? 'var(--status-amber-bg)' : 'transparent',
                              color: 'var(--status-amber)',
                              fontSize: '0.7rem',
                              fontWeight: 700,
                              cursor: 'pointer'
                            }}
                          >
                            {q === DEFAULT_SO_LOT ? `${q} (Default)` : `Lot ${q}`}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              <div>
                <label style={{ display: 'block', fontSize: '0.74rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '4px' }}>
                  Area / Rak / Catatan (Opsional)
                </label>
                <input
                  type="text"
                  value={areaNote}
                  onChange={(e) => setAreaNote(e.target.value)}
                  placeholder="Misal: Rak B2 / Karung 4"
                  style={{
                    width: '100%',
                    padding: '10px 11px',
                    borderRadius: '9px',
                    border: '1px solid var(--border-strong)',
                    background: 'var(--bg-input)',
                    fontSize: '1rem',
                    color: 'var(--text-primary)'
                  }}
                />
              </div>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            style={{
              width: '100%',
              padding: '12px',
              borderRadius: '11px',
              border: 'none',
              background: '#4f46e5',
              color: '#ffffff',
              fontSize: '0.9rem',
              fontWeight: 700,
              cursor: submitting ? 'not-allowed' : 'pointer',
              opacity: submitting ? 0.65 : 1,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px'
            }}
          >
            <PlusCircle size={17} />
            <span>{submitting ? 'Menyimpan...' : `Simpan Input ke Sheet ${activeSheet}`}</span>
          </button>
        </form>

        {/* 4. Riwayat Input Terbaru */}
        <section
          style={{
            background: 'var(--bg-card)',
            border: '1px solid var(--border-default)',
            borderRadius: '14px',
            overflow: 'hidden',
            boxShadow: 'var(--shadow-subtle)'
          }}
        >
          <div
            style={{
              padding: '12px 14px',
              borderBottom: '1px solid var(--border-default)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '8px'
            }}
          >
            <div>
              <div style={{ fontSize: '0.86rem', fontWeight: 800, color: 'var(--text-primary)' }}>
                Riwayat Input — {activeSheet} ({warehouseCode})
              </div>
              <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                {filteredEntries.length} baris input · Total sementara: <strong>{formatNum(totalQtySheet)}</strong>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <div style={{ position: 'relative', flex: '1 1 150px', minWidth: '130px' }}>
                <Search size={13} style={{ position: 'absolute', left: '8px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                <input
                  type="text"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder="Cari riwayat..."
                  style={{
                    width: '100%',
                    padding: '6px 8px 6px 26px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-strong)',
                    background: 'var(--bg-input)',
                    color: 'var(--text-primary)',
                    fontSize: '0.88rem',
                    outline: 'none'
                  }}
                />
              </div>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '0.75rem', color: 'var(--text-secondary)', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={onlyMine}
                  onChange={(e) => setOnlyMine(e.target.checked)}
                />
                Input saya saja
              </label>
              <button
                type="button"
                onClick={loadEntries}
                disabled={loadingEntries}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  padding: '5px 10px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-default)',
                  background: 'var(--bg-card-subtle)',
                  fontSize: '0.74rem',
                  fontWeight: 600,
                  color: 'var(--text-secondary)',
                  cursor: 'pointer'
                }}
              >
                <RefreshCw size={13} />
                Refresh
              </button>
            </div>
          </div>

          {filteredEntries.length === 0 ? (
            <div style={{ padding: '28px 14px', textAlign: 'center', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
              {entries.length === 0 ? (
                <>
                  Belum ada input untuk sheet <strong>{activeSheet}</strong> di gudang <strong>{warehouseCode}</strong>.
                </>
              ) : (
                <>Tidak ada riwayat cocok dengan &ldquo;{historySearch}&rdquo;.</>
              )}
            </div>
          ) : (
            <>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {pagedEntries.map((e) => {
                const isEditing = editingId === e.id;
                return (
                  <div
                    key={e.id}
                    style={{
                      padding: '10px 14px',
                      borderBottom: '1px solid var(--border-subtle)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '10px',
                      flexWrap: 'wrap'
                    }}
                  >
                    <div style={{ flex: 1, minWidth: '200px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                          {e.product_name}
                        </span>
                        {e.is_manual && (
                          <span style={{ fontSize: '0.64rem', fontWeight: 700, padding: '1px 6px', borderRadius: '999px', background: 'var(--status-amber-bg)', color: 'var(--status-amber)', border: '1px solid var(--status-amber-border)' }}>
                            MANUAL
                          </span>
                        )}
                        {e.roll_count > 1 && (
                          <span style={{ fontSize: '0.64rem', fontWeight: 700, padding: '1px 6px', borderRadius: '999px', background: 'var(--status-indigo-bg)', color: 'var(--status-indigo)', border: '1px solid var(--status-indigo-border)' }}>
                            {e.roll_count} roll
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                        Oleh <strong>{e.counter_name}</strong> · {formatTimeWib(e.created_at)}
                        {e.lot_name ? ` · Lot: ${e.lot_name}` : ''}
                        {e.area_note ? ` · ${e.area_note}` : ''}
                      </div>
                    </div>

                    {isEditing ? (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        <input
                          type="number"
                          step="any"
                          value={editQty}
                          onChange={(ev) => setEditQty(ev.target.value)}
                          style={{ width: '82px', padding: '5px 7px', borderRadius: '6px', border: '1px solid var(--status-indigo)', background: 'var(--bg-input)', color: 'var(--text-primary)', fontSize: '0.82rem', fontWeight: 700 }}
                        />
                        <input
                          type="text"
                          value={editNote}
                          onChange={(ev) => setEditNote(ev.target.value)}
                          placeholder="Catatan"
                          style={{ width: '110px', padding: '5px 7px', borderRadius: '6px', border: '1px solid var(--border-strong)', background: 'var(--bg-input)', color: 'var(--text-primary)', fontSize: '0.76rem' }}
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveEdit(e.id)}
                          style={{ padding: '5px 8px', borderRadius: '6px', border: 'none', background: '#10b981', color: '#fff', cursor: 'pointer' }}
                        >
                          <Check size={14} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          style={{ padding: '5px 8px', borderRadius: '6px', border: '1px solid var(--border-default)', background: 'var(--bg-card-subtle)', color: 'var(--text-muted)', cursor: 'pointer' }}
                        >
                          <X size={14} />
                        </button>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <div style={{ textAlign: 'right' }}>
                          <div style={{ fontSize: '0.94rem', fontWeight: 800, color: 'var(--text-primary)', fontVariantNumeric: 'tabular-nums' }}>
                            {formatNum(e.qty)} <span style={{ fontSize: '0.72rem', fontWeight: 600, color: 'var(--text-muted)' }}>{e.uom}</span>
                          </div>
                          {e.sheet_synced && (
                            <div style={{ fontSize: '0.64rem', color: 'var(--status-emerald)', fontWeight: 600 }}>
                              ✓ Sheets
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(e.id);
                            setEditQty(String(e.qty));
                            setEditNote(e.area_note || '');
                          }}
                          style={{ padding: '5px', borderRadius: '7px', border: '1px solid var(--border-default)', background: 'var(--bg-card-subtle)', color: 'var(--text-secondary)', cursor: 'pointer' }}
                          title="Edit Qty"
                        >
                          <Edit3 size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteEntry(e)}
                          style={{ padding: '5px', borderRadius: '7px', border: '1px solid var(--status-rose-border)', background: 'var(--status-rose-bg)', color: 'var(--status-rose)', cursor: 'pointer' }}
                          title="Hapus"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            {historyTotalPages > 1 && (
              <div
                style={{
                  padding: '10px 14px',
                  borderTop: '1px solid var(--border-default)',
                  background: 'var(--bg-card-subtle)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '8px',
                  flexWrap: 'wrap',
                  fontSize: '0.75rem',
                  color: 'var(--text-muted)'
                }}
              >
                <span>
                  Menampilkan {(safeHistoryPage - 1) * HISTORY_PAGE_SIZE + 1}–
                  {Math.min(safeHistoryPage * HISTORY_PAGE_SIZE, filteredEntries.length)} dari {filteredEntries.length}
                </span>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <button
                    type="button"
                    disabled={safeHistoryPage <= 1}
                    onClick={() => setHistoryPage((p) => Math.max(1, p - 1))}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '3px',
                      padding: '5px 9px',
                      borderRadius: '7px',
                      border: '1px solid var(--border-default)',
                      background: 'var(--bg-card)',
                      color: 'var(--text-primary)',
                      fontSize: '0.74rem',
                      fontWeight: 600,
                      cursor: safeHistoryPage <= 1 ? 'not-allowed' : 'pointer',
                      opacity: safeHistoryPage <= 1 ? 0.45 : 1
                    }}
                  >
                    <ChevronLeft size={14} />
                    Prev
                  </button>
                  <span style={{ fontWeight: 700, color: 'var(--text-primary)', padding: '0 4px' }}>
                    Hal {safeHistoryPage} / {historyTotalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safeHistoryPage >= historyTotalPages}
                    onClick={() => setHistoryPage((p) => Math.min(historyTotalPages, p + 1))}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '3px',
                      padding: '5px 9px',
                      borderRadius: '7px',
                      border: '1px solid var(--border-default)',
                      background: 'var(--bg-card)',
                      color: 'var(--text-primary)',
                      fontSize: '0.74rem',
                      fontWeight: 600,
                      cursor: safeHistoryPage >= historyTotalPages ? 'not-allowed' : 'pointer',
                      opacity: safeHistoryPage >= historyTotalPages ? 0.45 : 1
                    }}
                  >
                    Next
                    <ChevronRight size={14} />
                  </button>
                </div>
              </div>
            )}
            </>
          )}
        </section>
      </main>
    </div>
  );
}
