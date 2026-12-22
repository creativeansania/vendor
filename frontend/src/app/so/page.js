'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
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
  Package
} from 'lucide-react';
import {
  SO_WAREHOUSES,
  SO_SHEETS,
  SO_SHEET_BY_KEY
} from '@/lib/services/stockOpname/stockOpnameConfig';

function formatNum(val) {
  const n = Number(val || 0);
  if (!Number.isFinite(n)) return '0';
  return new Intl.NumberFormat('id-ID', { maximumFractionDigits: 3 }).format(n);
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
  const [qty, setQty] = useState('');
  const [areaNote, setAreaNote] = useState('');

  // Entries list & feedback
  const [entries, setEntries] = useState([]);
  const [loadingEntries, setLoadingEntries] = useState(false);
  const [onlyMine, setOnlyMine] = useState(false);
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
        limit: '120'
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
      setFeedback({ text: 'Pilih produk dari daftar pencarian (atau aktifkan mode Input Manual).', type: 'error' });
      return;
    }
    if (useManual && !manualName.trim()) {
      setFeedback({ text: 'Ketik Nama Produk & Variant pada kolom Input Manual.', type: 'error' });
      return;
    }
    if (qty === '' || Number(qty) < 0 || !Number.isFinite(Number(qty))) {
      setFeedback({ text: 'Isi angka Qty yang valid.', type: 'error' });
      return;
    }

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
        lot_name: lotName.trim(),
        qty: Number(qty),
        uom: useManual ? manualUom : selectedProduct.uom || sheetDef.defaultUom,
        area_note: areaNote.trim()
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
        text: `Tersimpan: ${saved.product_name} = ${formatNum(saved.qty)} ${saved.uom} (${warehouseCode})${
          saved.sheet_synced ? ' · Terkirim ke Google Sheets' : ''
        }`,
        type: 'success'
      });

      // Reset qty & lot for rapid next partial count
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
      setFeedback({ text: 'Perubahan Qty tersimpan (klik Sync Ulang di halaman Rekap untuk update Google Sheets).', type: 'success' });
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

  const totalQtySheet = entries.reduce((sum, e) => sum + Number(e.qty || 0), 0);

  return (
    <div style={{ minHeight: '100vh', background: '#f8fafc', color: '#0f172a', paddingBottom: '48px' }}>
      {/* Top Navbar */}
      <header
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 50,
          background: '#ffffff',
          borderBottom: '1px solid #e2e8f0',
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
                background: '#eef2ff',
                color: '#4f46e5',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}
            >
              <ClipboardList size={18} />
            </div>
            <div>
              <h1 style={{ margin: 0, fontSize: '0.98rem', fontWeight: 800, color: '#0f172a' }}>
                Input Stock Opname (Tanpa Login)
              </h1>
              <div style={{ fontSize: '0.72rem', color: '#64748b' }}>
                Input parsial multi-petugas · {sheetConnected ? 'Terhubung Google Sheets' : 'Mode Supabase (Sheets belum disambung)'}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {sheetViewUrl && (
              <a
                href={sheetViewUrl}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  padding: '7px 11px',
                  borderRadius: '9px',
                  border: '1px solid #bbf7d0',
                  background: '#ecfdf5',
                  color: '#047857',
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
                padding: '7px 12px',
                borderRadius: '9px',
                background: '#4f46e5',
                color: '#ffffff',
                fontSize: '0.76rem',
                fontWeight: 600,
                textDecoration: 'none'
              }}
            >
              <BarChart3 size={14} />
              <span>Rekap &amp; Sheets</span>
            </Link>
          </div>
        </div>
      </header>

      <main style={{ maxWidth: '960px', margin: '0 auto', padding: '14px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
        {/* 1. Identitas Petugas & Gudang */}
        <section
          style={{
            background: '#ffffff',
            border: '1px solid #e2e8f0',
            borderRadius: '14px',
            padding: '14px',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))',
            gap: '12px'
          }}
        >
          <div>
            <label style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '0.74rem', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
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
                border: counterName.trim() ? '1.5px solid #c7d2fe' : '1.5px solid #fca5a5',
                background: '#f8fafc',
                fontSize: '0.86rem',
                fontWeight: 600,
                color: '#0f172a',
                outline: 'none'
              }}
            />
          </div>

          <div>
            <label style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '0.74rem', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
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
                      border: active ? '1.5px solid #4f46e5' : '1px solid #e2e8f0',
                      background: active ? '#eef2ff' : '#ffffff',
                      color: active ? '#4338ca' : '#334155',
                      fontWeight: active ? 800 : 600,
                      fontSize: '0.8rem',
                      cursor: 'pointer',
                      textAlign: 'center'
                    }}
                    title={w.name}
                  >
                    <div>{w.code}</div>
                    <div style={{ fontSize: '0.64rem', fontWeight: 500, opacity: 0.78 }}>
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
            background: '#ffffff',
            border: '1px solid #e2e8f0',
            borderRadius: '14px',
            padding: '12px 14px'
          }}
        >
          <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#64748b', marginBottom: '8px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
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
                      ? `1.5px solid ${isTesting ? '#d97706' : '#4f46e5'}`
                      : '1px solid #e2e8f0',
                    background: active
                      ? isTesting
                        ? '#fffbeb'
                        : '#eef2ff'
                      : '#f8fafc',
                    color: active
                      ? isTesting
                        ? '#b45309'
                        : '#4338ca'
                      : '#334155',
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
              background: feedback.type === 'success' ? '#ecfdf5' : '#fef2f2',
              border: `1px solid ${feedback.type === 'success' ? '#a7f3d0' : '#fecaca'}`,
              color: feedback.type === 'success' ? '#047857' : '#b91c1c'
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
            background: '#ffffff',
            border: '1px solid #e2e8f0',
            borderRadius: '14px',
            padding: '16px',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.88rem', fontWeight: 800, color: '#0f172a' }}>
              <Package size={16} color="#4f46e5" />
              <span>Input Sheet: {sheetDef.label} ({warehouseCode})</span>
            </div>

            {!sheetDef.manualOnly && (
              <div style={{ display: 'inline-flex', padding: '3px', borderRadius: '9px', background: '#f1f5f9' }}>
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
                    background: !isManual ? '#ffffff' : 'transparent',
                    color: !isManual ? '#0f172a' : '#64748b',
                    boxShadow: !isManual ? '0 1px 2px rgba(0,0,0,0.08)' : 'none'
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
                    background: isManual ? '#ffffff' : 'transparent',
                    color: isManual ? '#b45309' : '#64748b',
                    boxShadow: isManual ? '0 1px 2px rgba(0,0,0,0.08)' : 'none'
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
                <Search size={15} style={{ position: 'absolute', left: '11px', top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }} />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={
                    activeSheet === 'KAIN'
                      ? 'Ketik nama kain / warna / kode (misal: bsy hitam, voal basic)...'
                      : 'Cari Nama - Variant (misal: hitam pouch, dusty pink, grade a)...'
                  }
                  style={{
                    width: '100%',
                    padding: '9px 12px 9px 34px',
                    borderRadius: '9px',
                    border: '1px solid #cbd5e1',
                    background: '#f8fafc',
                    fontSize: '0.84rem',
                    color: '#0f172a',
                    outline: 'none'
                  }}
                />
              </div>

              {selectedProduct && (
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: '10px',
                    background: '#eef2ff',
                    border: '1.5px solid #818cf8',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '10px'
                  }}
                >
                  <div>
                    <div style={{ fontSize: '0.7rem', fontWeight: 700, color: '#4338ca' }}>
                      PRODUK TERPILIH {selectedProduct.sku ? `· SKU ${selectedProduct.sku}` : ''}
                    </div>
                    <div style={{ fontSize: '0.84rem', fontWeight: 700, color: '#0f172a' }}>
                      {selectedProduct.display_name}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedProduct(null)}
                    style={{ background: 'transparent', border: 'none', color: '#4338ca', cursor: 'pointer', padding: '4px' }}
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
                  border: '1px solid #e2e8f0',
                  borderRadius: '10px',
                  background: '#ffffff'
                }}
              >
                {loadingProducts ? (
                  <div style={{ padding: '16px', textAlign: 'center', fontSize: '0.78rem', color: '#64748b' }}>
                    Mencari produk di Odoo...
                  </div>
                ) : products.length === 0 ? (
                  <div style={{ padding: '16px', textAlign: 'center', fontSize: '0.78rem', color: '#64748b' }}>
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
                          borderBottom: '1px solid #f1f5f9',
                          background: isSelected ? '#eef2ff' : 'transparent',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '8px'
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: '0.8rem', fontWeight: isSelected ? 700 : 600, color: '#0f172a' }}>
                            {p.display_name}
                          </div>
                          <div style={{ fontSize: '0.7rem', color: '#64748b' }}>
                            {p.sku ? `SKU: ${p.sku} · ` : ''}Satuan: {p.uom}
                            {p.tracking === 'lot' ? ' · Lot/Roll' : ''}
                          </div>
                        </div>
                        {isSelected && <Check size={16} color="#4f46e5" style={{ flexShrink: 0 }} />}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '10px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.74rem', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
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
                    border: '1px solid #cbd5e1',
                    background: '#fffbeb',
                    fontSize: '0.84rem',
                    color: '#0f172a'
                  }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.74rem', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                  Satuan
                </label>
                <select
                  value={manualUom}
                  onChange={(e) => setManualUom(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '9px 10px',
                    borderRadius: '9px',
                    border: '1px solid #cbd5e1',
                    background: '#ffffff',
                    fontSize: '0.84rem',
                    color: '#0f172a'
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
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '10px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '0.74rem', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                Qty Hitung ({isManual || sheetDef.manualOnly ? manualUom : selectedProduct?.uom || sheetDef.defaultUom})
              </label>
              <input
                ref={qtyInputRef}
                type="number"
                step="any"
                min="0"
                required
                value={qty}
                onChange={(e) => setQty(e.target.value)}
                placeholder="0"
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  borderRadius: '9px',
                  border: '1.5px solid #4f46e5',
                  background: '#ffffff',
                  fontSize: '1.05rem',
                  fontWeight: 800,
                  color: '#0f172a',
                  outline: 'none'
                }}
              />
            </div>

            {(sheetDef.showLot || selectedProduct?.tracking === 'lot') && (
              <div>
                <label style={{ display: 'block', fontSize: '0.74rem', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                  No. Lot / Roll (Opsional)
                </label>
                <input
                  type="text"
                  value={lotName}
                  onChange={(e) => setLotName(e.target.value)}
                  placeholder="Contoh: LOT-2026-001"
                  style={{
                    width: '100%',
                    padding: '10px 11px',
                    borderRadius: '9px',
                    border: '1px solid #cbd5e1',
                    background: '#f8fafc',
                    fontSize: '0.84rem',
                    color: '#0f172a'
                  }}
                />
              </div>
            )}

            <div>
              <label style={{ display: 'block', fontSize: '0.74rem', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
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
                  border: '1px solid #cbd5e1',
                  background: '#f8fafc',
                  fontSize: '0.84rem',
                  color: '#0f172a'
                }}
              />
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
            background: '#ffffff',
            border: '1px solid #e2e8f0',
            borderRadius: '14px',
            overflow: 'hidden'
          }}
        >
          <div
            style={{
              padding: '12px 14px',
              borderBottom: '1px solid #e2e8f0',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '8px'
            }}
          >
            <div>
              <div style={{ fontSize: '0.86rem', fontWeight: 800, color: '#0f172a' }}>
                Riwayat Input — {activeSheet} ({warehouseCode})
              </div>
              <div style={{ fontSize: '0.73rem', color: '#64748b' }}>
                {entries.length} baris input · Total sementara: <strong>{formatNum(totalQtySheet)}</strong>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '0.75rem', color: '#475569', cursor: 'pointer' }}>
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
                  border: '1px solid #e2e8f0',
                  background: '#ffffff',
                  fontSize: '0.74rem',
                  fontWeight: 600,
                  color: '#334155',
                  cursor: 'pointer'
                }}
              >
                <RefreshCw size={13} />
                Refresh
              </button>
            </div>
          </div>

          {entries.length === 0 ? (
            <div style={{ padding: '28px 14px', textAlign: 'center', fontSize: '0.8rem', color: '#94a3b8' }}>
              Belum ada input untuk sheet <strong>{activeSheet}</strong> di gudang <strong>{warehouseCode}</strong>.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {entries.map((e) => {
                const isEditing = editingId === e.id;
                return (
                  <div
                    key={e.id}
                    style={{
                      padding: '10px 14px',
                      borderBottom: '1px solid #f1f5f9',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '10px',
                      flexWrap: 'wrap'
                    }}
                  >
                    <div style={{ flex: 1, minWidth: '200px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '0.8rem', fontWeight: 700, color: '#0f172a' }}>
                          {e.product_name}
                        </span>
                        {e.is_manual && (
                          <span style={{ fontSize: '0.64rem', fontWeight: 700, padding: '1px 6px', borderRadius: '999px', background: '#fef3c7', color: '#b45309' }}>
                            MANUAL
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: '0.72rem', color: '#64748b', marginTop: '2px' }}>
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
                          style={{ width: '82px', padding: '5px 7px', borderRadius: '6px', border: '1px solid #4f46e5', fontSize: '0.82rem', fontWeight: 700 }}
                        />
                        <input
                          type="text"
                          value={editNote}
                          onChange={(ev) => setEditNote(ev.target.value)}
                          placeholder="Catatan"
                          style={{ width: '110px', padding: '5px 7px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '0.76rem' }}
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
                          style={{ padding: '5px 8px', borderRadius: '6px', border: '1px solid #e2e8f0', background: '#fff', color: '#64748b', cursor: 'pointer' }}
                        >
                          <X size={14} />
                        </button>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <div style={{ textAlign: 'right' }}>
                          <div style={{ fontSize: '0.94rem', fontWeight: 800, color: '#0f172a', fontVariantNumeric: 'tabular-nums' }}>
                            {formatNum(e.qty)} <span style={{ fontSize: '0.72rem', fontWeight: 600, color: '#64748b' }}>{e.uom}</span>
                          </div>
                          {e.sheet_synced && (
                            <div style={{ fontSize: '0.64rem', color: '#059669', fontWeight: 600 }}>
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
                          style={{ padding: '5px', borderRadius: '7px', border: '1px solid #e2e8f0', background: '#fff', color: '#475569', cursor: 'pointer' }}
                          title="Edit Qty"
                        >
                          <Edit3 size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteEntry(e)}
                          style={{ padding: '5px', borderRadius: '7px', border: '1px solid #fee2e2', background: '#fff', color: '#dc2626', cursor: 'pointer' }}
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
          )}
        </section>
      </main>
    </div>
  );
}
