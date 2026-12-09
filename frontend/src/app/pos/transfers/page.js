'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import {
  PackageCheck,
  Boxes,
  Send,
  RefreshCw,
  CheckCircle2,
  Plus,
  Trash2,
  Search
} from 'lucide-react';
import PosNavbar from '@/components/pos/PosNavbar';
import {
  getPosHref,
  formatIDR,
  formatDateTime,
  getSavedOutletId,
  saveOutletId
} from '@/lib/posNavigation';

const STATE_BADGE = {
  assigned: { label: 'Siap Diterima (Ready)', cls: 'pos-badge-warn' },
  confirmed: { label: 'Menunggu Stok', cls: 'pos-badge-neutral' },
  waiting: { label: 'Menunggu', cls: 'pos-badge-neutral' },
  done: { label: 'Sudah Diterima (Done)', cls: 'pos-badge-success' }
};

export default function PosTransfersPage() {
  const router = useRouter();
  const [user, setUser] = useState(null);
  const [outlets, setOutlets] = useState([]);
  const [allOutlets, setAllOutlets] = useState([]);
  const [selectedOutletId, setSelectedOutletId] = useState(null);
  const [activeTab, setActiveTab] = useState('incoming'); // 'incoming' | 'stock' | 'distribute'

  // Incoming transfers
  const [transfers, setTransfers] = useState([]);
  const [loadingTransfers, setLoadingTransfers] = useState(true);
  const [receivingId, setReceivingId] = useState(null);
  const [qtyEdits, setQtyEdits] = useState({});

  // Branch stock
  const [stockItems, setStockItems] = useState([]);
  const [loadingStock, setLoadingStock] = useState(false);
  const [stockSearch, setStockSearch] = useState('');

  // Distribute form (Gudang Utama -> Cabang)
  const [destOutletId, setDestOutletId] = useState('');
  const [distNote, setDistNote] = useState('');
  const [distLines, setDistLines] = useState([]);
  const [distSearch, setDistSearch] = useState('');
  const [submittingDist, setSubmittingDist] = useState(false);

  const [toast, setToast] = useState(null);
  const showToast = useCallback((message, type = 'info') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3200);
  }, []);

  const canDistribute = user && ['pos_super_admin', 'pos_manager'].includes(user.role);

  useEffect(() => {
    async function init() {
      const res = await fetch('/api/pos/auth/me');
      if (res.status === 401) {
        router.replace(getPosHref('/login'));
        return;
      }
      const data = await res.json();
      setUser(data.user);
      setOutlets(data.outlets || []);

      const savedId = getSavedOutletId();
      let initialId = data.user?.outlet_id || null;
      if (data.user?.role === 'pos_super_admin' && data.outlets?.length) {
        const valid = data.outlets.find((o) => Number(o.id) === Number(savedId));
        initialId = valid ? valid.id : data.outlets[0].id;
      }
      if (initialId) {
        setSelectedOutletId(initialId);
        saveOutletId(initialId);
      }

      if (['pos_super_admin', 'pos_manager'].includes(data.user?.role)) {
        const outRes = await fetch('/api/pos/admin/outlets');
        if (outRes.ok) {
          const outData = await outRes.json();
          setAllOutlets(outData.outlets || []);
        }
      }
    }
    init();
  }, [router]);

  const loadTransfers = useCallback(
    async (outletId, refresh = false) => {
      if (!outletId) return;
      setLoadingTransfers(true);
      try {
        const qs = new URLSearchParams({ outlet_id: String(outletId) });
        if (refresh) qs.set('refresh', '1');
        const res = await fetch(`/api/pos/transfers?${qs.toString()}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Gagal memuat transfer masuk');
        setTransfers(data.transfers || []);
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        setLoadingTransfers(false);
      }
    },
    [showToast]
  );

  const loadStock = useCallback(
    async (outletId, refresh = false) => {
      if (!outletId) return;
      setLoadingStock(true);
      try {
        const qs = new URLSearchParams({ outlet_id: String(outletId) });
        if (refresh) qs.set('refresh', '1');
        const res = await fetch(`/api/pos/catalog?${qs.toString()}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Gagal memuat stok cabang');
        setStockItems(data.items || []);
        if (refresh) showToast(`Stok cabang disinkronkan (${(data.items || []).length} SKU)`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        setLoadingStock(false);
      }
    },
    [showToast]
  );

  useEffect(() => {
    if (!selectedOutletId) return;
    loadTransfers(selectedOutletId);
    loadStock(selectedOutletId, false);
  }, [selectedOutletId, loadTransfers, loadStock]);

  async function handleReceiveTransfer(picking) {
    setReceivingId(picking.id);
    try {
      const customLines = (picking.lines || []).map((l) => ({
        move_id: l.id,
        done_qty: qtyEdits[l.id] !== undefined ? Number(qtyEdits[l.id]) : l.demand_qty
      }));

      const res = await fetch('/api/pos/transfers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'receive',
          outlet_id: selectedOutletId,
          picking_id: picking.id,
          lines: customLines
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal memvalidasi penerimaan');

      showToast(
        `Transfer ${picking.name} diterima! Katalog POS cabang diperbarui (${data.catalog_synced ?? 0} SKU).`,
        'success'
      );
      loadTransfers(selectedOutletId);
      loadStock(selectedOutletId, false);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setReceivingId(null);
    }
  }

  function addDistItem(prod) {
    setDistLines((prev) => {
      if (prev.some((x) => x.odoo_product_id === prod.odoo_product_id)) return prev;
      return [
        ...prev,
        {
          odoo_product_id: prod.odoo_product_id,
          sku: prod.sku,
          name: prod.name,
          uom: prod.uom,
          max_qty: prod.qty_available,
          qty: 1
        }
      ];
    });
  }

  async function handleCreateDistribution(e) {
    e.preventDefault();
    if (!destOutletId || distLines.length === 0) {
      showToast('Pilih outlet tujuan dan minimal 1 item.', 'error');
      return;
    }
    setSubmittingDist(true);
    try {
      const res = await fetch('/api/pos/transfers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'distribute',
          outlet_id: selectedOutletId,
          dest_outlet_id: Number(destOutletId),
          note: distNote,
          items: distLines.map((l) => ({
            odoo_product_id: l.odoo_product_id,
            qty: Number(l.qty)
          }))
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal membuat distribusi');

      showToast(
        `Internal Transfer ${data.picking?.name || ''} dibuat di Odoo! Cabang tujuan sekarang bisa menerimanya.`,
        'success'
      );
      setDistLines([]);
      setDistNote('');
      setDestOutletId('');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setSubmittingDist(false);
    }
  }

  const filteredStock = useMemo(() => {
    const q = stockSearch.trim().toLowerCase();
    if (!q) return stockItems;
    return stockItems.filter(
      (s) =>
        (s.name || '').toLowerCase().includes(q) ||
        (s.sku || '').toLowerCase().includes(q) ||
        (s.barcode || '').toLowerCase().includes(q)
    );
  }, [stockItems, stockSearch]);

  const filteredDistCatalog = useMemo(() => {
    const q = distSearch.trim().toLowerCase();
    if (!q) return stockItems.slice(0, 30);
    return stockItems
      .filter(
        (s) =>
          (s.name || '').toLowerCase().includes(q) ||
          (s.sku || '').toLowerCase().includes(q)
      )
      .slice(0, 30);
  }, [stockItems, distSearch]);

  const destinationOutlets = allOutlets.filter((o) => Number(o.id) !== Number(selectedOutletId));

  return (
    <div className="pos-app">
      <PosNavbar
        user={user}
        outlets={outlets}
        selectedOutletId={selectedOutletId}
        onOutletChange={(id) => setSelectedOutletId(id)}
        onRefreshCatalog={() => {
          loadTransfers(selectedOutletId, true);
          loadStock(selectedOutletId, true);
        }}
        refreshing={loadingStock || loadingTransfers}
      />

      <div className="pos-page-scroll">
        <div className="pos-page-inner">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div>
              <h1 style={{ margin: 0, fontSize: 20, fontWeight: 800 }}>
                Terima Barang, Stok Cabang & Distribusi
              </h1>
              <p style={{ margin: '2px 0 0', fontSize: 13, color: '#64748B' }}>
                Validasi barang masuk dari Gudang Utama / Intercompany agar langsung tampil di kasir cabang.
              </p>
            </div>
            <button
              type="button"
              className="pos-btn pos-btn-primary"
              onClick={() => {
                loadTransfers(selectedOutletId, true);
                loadStock(selectedOutletId, true);
              }}
            >
              <RefreshCw size={15} />
              Sync Live Odoo
            </button>
          </div>

          <div className="pos-tabs">
            <button
              type="button"
              className={`pos-tab-btn ${activeTab === 'incoming' ? 'active' : ''}`}
              onClick={() => setActiveTab('incoming')}
            >
              <PackageCheck size={15} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />
              Terima Barang Masuk ({transfers.filter((t) => t.state !== 'done').length})
            </button>
            <button
              type="button"
              className={`pos-tab-btn ${activeTab === 'stock' ? 'active' : ''}`}
              onClick={() => setActiveTab('stock')}
            >
              <Boxes size={15} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />
              Stok Cabang ({stockItems.length} SKU)
            </button>
            {canDistribute && (
              <button
                type="button"
                className={`pos-tab-btn ${activeTab === 'distribute' ? 'active' : ''}`}
                onClick={() => setActiveTab('distribute')}
              >
                <Send size={15} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />
                Distribusi ke Cabang
              </button>
            )}
          </div>

          {/* TAB 1: INCOMING TRANSFERS */}
          {activeTab === 'incoming' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {loadingTransfers ? (
                <div className="pos-card">Memuat dokumen transfer masuk dari Odoo...</div>
              ) : transfers.length === 0 ? (
                <div className="pos-card" style={{ textAlign: 'center', padding: 36, color: '#64748B' }}>
                  Belum ada dokumen transfer masuk ke lokasi stok cabang ini.
                </div>
              ) : (
                transfers.map((tr) => {
                  const badge = STATE_BADGE[tr.state] || { label: tr.state, cls: 'pos-badge-neutral' };
                  const isDone = tr.state === 'done';
                  return (
                    <div key={tr.id} className="pos-card">
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          flexWrap: 'wrap',
                          gap: 10,
                          marginBottom: 12
                        }}
                      >
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <strong style={{ fontSize: 15 }}>{tr.name}</strong>
                            <span className={`pos-badge ${badge.cls}`}>{badge.label}</span>
                          </div>
                          <div style={{ fontSize: 12.5, color: '#64748B', marginTop: 3 }}>
                            Asal: <strong>{tr.source_location}</strong> → Tujuan:{' '}
                            <strong>{tr.dest_location}</strong> · Ref: {tr.origin} ·{' '}
                            {formatDateTime(tr.date_done || tr.scheduled_date)}
                          </div>
                        </div>

                        {!isDone && (
                          <button
                            type="button"
                            className="pos-btn pos-btn-teal"
                            disabled={receivingId === tr.id}
                            onClick={() => handleReceiveTransfer(tr)}
                          >
                            <CheckCircle2 size={15} />
                            {receivingId === tr.id ? 'Memvalidasi...' : 'Terima & Validasi'}
                          </button>
                        )}
                      </div>

                      <div className="pos-table-wrap">
                        <table className="pos-table">
                          <thead>
                            <tr>
                              <th>Produk</th>
                              <th>UoM</th>
                              <th style={{ textAlign: 'right' }}>Qty Kirim</th>
                              <th style={{ textAlign: 'right', width: 150 }}>Qty Diterima</th>
                            </tr>
                          </thead>
                          <tbody>
                            {(tr.lines || []).map((line) => (
                              <tr key={line.id}>
                                <td style={{ fontWeight: 600 }}>{line.product_name}</td>
                                <td>{line.uom}</td>
                                <td style={{ textAlign: 'right' }}>{line.demand_qty}</td>
                                <td style={{ textAlign: 'right' }}>
                                  {isDone ? (
                                    <strong>{line.done_qty}</strong>
                                  ) : (
                                    <input
                                      type="number"
                                      className="pos-input"
                                      style={{ width: 100, textAlign: 'right', padding: '5px 8px' }}
                                      min={0}
                                      step="any"
                                      value={
                                        qtyEdits[line.id] !== undefined
                                          ? qtyEdits[line.id]
                                          : line.demand_qty
                                      }
                                      onChange={(e) =>
                                        setQtyEdits((prev) => ({
                                          ...prev,
                                          [line.id]: e.target.value
                                        }))
                                      }
                                    />
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* TAB 2: BRANCH STOCK */}
          {activeTab === 'stock' && (
            <div className="pos-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 12, flexWrap: 'wrap' }}>
                <div className="pos-search-box" style={{ maxWidth: 420 }}>
                  <Search size={15} className="pos-search-icon" />
                  <input
                    type="text"
                    className="pos-search-input"
                    placeholder="Cari SKU, barcode, atau nama produk..."
                    value={stockSearch}
                    onChange={(e) => setStockSearch(e.target.value)}
                  />
                </div>
                <span style={{ fontSize: 12.5, color: '#64748B' }}>
                  Menampilkan {filteredStock.length} produk yang tersedia di cabang ini
                </span>
              </div>

              <div className="pos-table-wrap">
                <table className="pos-table">
                  <thead>
                    <tr>
                      <th>SKU</th>
                      <th>Barcode</th>
                      <th>Nama Produk</th>
                      <th>Kategori</th>
                      <th style={{ textAlign: 'right' }}>Harga Pricelist</th>
                      <th style={{ textAlign: 'right' }}>Stok Tersedia</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredStock.length === 0 ? (
                      <tr>
                        <td colSpan={6} style={{ textAlign: 'center', padding: 28, color: '#64748B' }}>
                          Belum ada produk berstok di cabang ini.
                        </td>
                      </tr>
                    ) : (
                      filteredStock.map((s) => (
                        <tr key={s.odoo_product_id}>
                          <td style={{ fontFamily: 'monospace', fontWeight: 600 }}>{s.sku || '-'}</td>
                          <td style={{ fontFamily: 'monospace', color: '#64748B' }}>{s.barcode || '-'}</td>
                          <td style={{ fontWeight: 600 }}>{s.name}</td>
                          <td>
                            <span className="pos-badge pos-badge-neutral">{s.category_name || 'Umum'}</span>
                          </td>
                          <td style={{ textAlign: 'right', fontWeight: 700, color: '#016368' }}>
                            {formatIDR(s.price)}
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            <span className={`pos-badge ${Number(s.qty_available) <= 3 ? 'pos-badge-danger' : 'pos-badge-success'}`}>
                              {s.qty_available} {s.uom}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 3: DISTRIBUTE TO BRANCH */}
          {activeTab === 'distribute' && canDistribute && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
              {/* Left: Pick items from current warehouse stock */}
              <div className="pos-card">
                <h3 style={{ margin: '0 0 10px', fontSize: 15 }}>
                  1. Pilih Produk dari Stok Gudang Saat Ini
                </h3>
                <div className="pos-search-box" style={{ marginBottom: 10 }}>
                  <Search size={15} className="pos-search-icon" />
                  <input
                    type="text"
                    className="pos-search-input"
                    placeholder="Cari produk di gudang asal..."
                    value={distSearch}
                    onChange={(e) => setDistSearch(e.target.value)}
                  />
                </div>
                <div style={{ maxHeight: 420, overflowY: 'auto' }}>
                  {filteredDistCatalog.length === 0 ? (
                    <div style={{ color: '#64748B', fontSize: 13, padding: 16 }}>
                      Tidak ada stok tersedia di gudang ini.
                    </div>
                  ) : (
                    filteredDistCatalog.map((prod) => (
                      <div
                        key={prod.odoo_product_id}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          padding: '8px 6px',
                          borderBottom: '1px solid #F1F5F9',
                          gap: 8
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: 600, fontSize: 13 }}>{prod.name}</div>
                          <div style={{ fontSize: 11.5, color: '#64748B' }}>
                            {prod.sku || '-'} · Stok: <strong>{prod.qty_available} {prod.uom}</strong>
                          </div>
                        </div>
                        <button
                          type="button"
                          className="pos-btn pos-btn-sm pos-btn-primary"
                          onClick={() => addDistItem(prod)}
                        >
                          <Plus size={14} /> Tambah
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Right: Transfer Form */}
              <form className="pos-card" onSubmit={handleCreateDistribution}>
                <h3 style={{ margin: '0 0 12px', fontSize: 15 }}>
                  2. Tujuan & Daftar Kirim (Internal Transfer Odoo)
                </h3>

                <div style={{ marginBottom: 12 }}>
                  <label className="pos-label">Cabang / Gudang Tujuan</label>
                  <select
                    className="pos-select"
                    value={destOutletId}
                    onChange={(e) => setDestOutletId(e.target.value)}
                    required
                  >
                    <option value="">-- Pilih Outlet Tujuan --</option>
                    {destinationOutlets.map((o) => (
                      <option key={o.id} value={o.id}>
                        [{o.code}] {o.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div style={{ marginBottom: 12 }}>
                  <label className="pos-label">Catatan Pengiriman (Opsional)</label>
                  <input
                    type="text"
                    className="pos-input"
                    placeholder="Contoh: Restock mingguan cabang"
                    value={distNote}
                    onChange={(e) => setDistNote(e.target.value)}
                  />
                </div>

                <div style={{ marginBottom: 14 }}>
                  <label className="pos-label">Item yang Akan Dikirim ({distLines.length})</label>
                  {distLines.length === 0 ? (
                    <div style={{ padding: 16, background: '#F8FAFC', borderRadius: 8, fontSize: 12.5, color: '#64748B' }}>
                      Belum ada item dipilih. Klik &quot;Tambah&quot; dari daftar kiri.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {distLines.map((l) => (
                        <div
                          key={l.odoo_product_id}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 8,
                            padding: '8px 10px',
                            background: '#F8FAFC',
                            borderRadius: 8,
                            border: '1px solid #E2E8F0'
                          }}
                        >
                          <div style={{ flex: 1 }}>
                            <div style={{ fontWeight: 600, fontSize: 12.5 }}>{l.name}</div>
                            <div style={{ fontSize: 11, color: '#64748B' }}>
                              Tersedia: {l.max_qty} {l.uom}
                            </div>
                          </div>
                          <input
                            type="number"
                            className="pos-input"
                            style={{ width: 80, textAlign: 'right', padding: '5px 8px' }}
                            min={1}
                            max={l.max_qty}
                            value={l.qty}
                            onChange={(e) =>
                              setDistLines((prev) =>
                                prev.map((x) =>
                                  x.odoo_product_id === l.odoo_product_id
                                    ? { ...x, qty: Number(e.target.value) }
                                    : x
                                )
                              )
                            }
                          />
                          <button
                            type="button"
                            className="pos-btn pos-btn-sm"
                            style={{ color: '#B91C1C' }}
                            onClick={() =>
                              setDistLines((prev) =>
                                prev.filter((x) => x.odoo_product_id !== l.odoo_product_id)
                              )
                            }
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <button
                  type="submit"
                  className="pos-btn pos-btn-teal"
                  style={{ width: '100%', height: 42 }}
                  disabled={submittingDist || distLines.length === 0 || !destOutletId}
                >
                  <Send size={15} />
                  {submittingDist ? 'Membuat Transfer di Odoo...' : 'Buat Internal Transfer ke Cabang'}
                </button>
              </form>
            </div>
          )}
        </div>
      </div>

      {toast && <div className={`pos-toast ${toast.type}`}>{toast.message}</div>}
    </div>
  );
}
