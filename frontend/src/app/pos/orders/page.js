'use client';

import { Fragment, useState, useEffect, useCallback, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import {
  Printer,
  RefreshCw,
  CheckCircle2,
  Clock,
  AlertCircle,
  Search,
  ChevronDown,
  ChevronUp
} from 'lucide-react';
import PosNavbar from '@/components/pos/PosNavbar';
import ThermalReceiptModal from '@/components/pos/ThermalReceiptModal';
import {
  getPosHref,
  formatIDR,
  formatDateTime,
  getSavedOutletId,
  saveOutletId
} from '@/lib/posNavigation';

export default function PosOrdersPage() {
  const router = useRouter();
  const [user, setUser] = useState(null);
  const [outlets, setOutlets] = useState([]);
  const [selectedOutletId, setSelectedOutletId] = useState(null);

  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'synced' | 'pending' | 'failed'
  const [expandedId, setExpandedId] = useState(null);

  const [retryingId, setRetryingId] = useState(null);
  const [batchSyncing, setBatchSyncing] = useState(false);
  const [receiptOrder, setReceiptOrder] = useState(null);

  const [toast, setToast] = useState(null);
  const showToast = useCallback((message, type = 'info') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3200);
  }, []);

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
      } else {
        setLoading(false);
      }
    }
    init();
  }, [router]);

  const loadOrders = useCallback(
    async (outletId) => {
      if (!outletId) return;
      setLoading(true);
      try {
        const res = await fetch(`/api/pos/orders?outlet_id=${outletId}&limit=100`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Gagal memuat riwayat order');
        setOrders(data.orders || []);
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        setLoading(false);
      }
    },
    [showToast]
  );

  useEffect(() => {
    if (selectedOutletId) loadOrders(selectedOutletId);
  }, [selectedOutletId, loadOrders]);

  async function handleRetrySync(orderId) {
    setRetryingId(orderId);
    try {
      const res = await fetch(`/api/pos/orders/${orderId}/sync`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal sync ke Odoo');
      showToast(
        `Sync berhasil! SO: ${data.result?.so_name || '-'} · INV: ${data.result?.invoice_name || '-'}`,
        'success'
      );
      loadOrders(selectedOutletId);
    } catch (err) {
      showToast(err.message, 'error');
      loadOrders(selectedOutletId);
    } finally {
      setRetryingId(null);
    }
  }

  async function handleBatchSync() {
    setBatchSyncing(true);
    try {
      const res = await fetch('/api/pos/admin/sync-orders', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal batch sync');
      showToast(
        `Batch sync selesai: ${data.succeeded || 0} berhasil, ${data.failed || 0} gagal.`,
        data.failed ? 'info' : 'success'
      );
      loadOrders(selectedOutletId);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setBatchSyncing(false);
    }
  }

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => {
      if (statusFilter !== 'all' && o.odoo_sync_status !== statusFilter) return false;
      if (!q) return true;
      return (
        (o.order_number || '').toLowerCase().includes(q) ||
        (o.customer_name || '').toLowerCase().includes(q) ||
        (o.cashier_name || '').toLowerCase().includes(q) ||
        (o.odoo_so_name || '').toLowerCase().includes(q)
      );
    });
  }, [orders, search, statusFilter]);

  const kpi = useMemo(() => {
    let totalSales = 0;
    let synced = 0;
    let pendingOrFailed = 0;
    for (const o of orders) {
      totalSales += Number(o.grand_total || 0);
      if (o.odoo_sync_status === 'synced') synced++;
      else pendingOrFailed++;
    }
    return { count: orders.length, totalSales, synced, pendingOrFailed };
  }, [orders]);

  function renderSyncBadge(order) {
    if (order.odoo_sync_status === 'synced') {
      return (
        <span className="pos-badge pos-badge-success">
          <CheckCircle2 size={12} /> Synced
        </span>
      );
    }
    if (order.odoo_sync_status === 'failed') {
      return (
        <span className="pos-badge pos-badge-danger" title={order.odoo_sync_error || 'Error'}>
          <AlertCircle size={12} /> Failed
        </span>
      );
    }
    return (
      <span className="pos-badge pos-badge-warn">
        <Clock size={12} /> {order.odoo_sync_status || 'pending'}
      </span>
    );
  }

  return (
    <div className="pos-app">
      <PosNavbar
        user={user}
        outlets={outlets}
        selectedOutletId={selectedOutletId}
        onOutletChange={(id) => setSelectedOutletId(id)}
        onRefreshCatalog={() => loadOrders(selectedOutletId)}
        refreshing={loading}
      />

      <div className="pos-page-scroll">
        <div className="pos-page-inner">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div>
              <h1 style={{ margin: 0, fontSize: 20, fontWeight: 800 }}>
                Riwayat Transaksi & Status Sync Odoo
              </h1>
              <p style={{ margin: '2px 0 0', fontSize: 13, color: '#64748B' }}>
                Pantau dokumen SO, Delivery OUT, Invoice, dan Payment di Odoo KSS Retail Store serta cetak ulang struk.
              </p>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              {user?.role === 'pos_super_admin' && kpi.pendingOrFailed > 0 && (
                <button
                  type="button"
                  className="pos-btn pos-btn-teal"
                  disabled={batchSyncing}
                  onClick={handleBatchSync}
                >
                  <RefreshCw size={14} className={batchSyncing ? 'spin' : ''} />
                  {batchSyncing ? 'Menyinkronkan...' : `Sync Pending (${kpi.pendingOrFailed})`}
                </button>
              )}
              <button
                type="button"
                className="pos-btn"
                onClick={() => loadOrders(selectedOutletId)}
              >
                <RefreshCw size={14} /> Refresh
              </button>
            </div>
          </div>

          {/* KPI Summary */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
            <div className="pos-card">
              <div style={{ fontSize: 12, color: '#64748B', fontWeight: 600 }}>Total Transaksi</div>
              <div style={{ fontSize: 24, fontWeight: 800, marginTop: 4 }}>{kpi.count}</div>
            </div>
            <div className="pos-card">
              <div style={{ fontSize: 12, color: '#64748B', fontWeight: 600 }}>Total Penjualan</div>
              <div style={{ fontSize: 24, fontWeight: 800, marginTop: 4, color: '#016368' }}>
                {formatIDR(kpi.totalSales)}
              </div>
            </div>
            <div className="pos-card">
              <div style={{ fontSize: 12, color: '#64748B', fontWeight: 600 }}>Tersinkron ke Odoo</div>
              <div style={{ fontSize: 24, fontWeight: 800, marginTop: 4, color: '#15803D' }}>
                {kpi.synced}
              </div>
            </div>
            <div className="pos-card">
              <div style={{ fontSize: 12, color: '#64748B', fontWeight: 600 }}>Pending / Perlu Retry</div>
              <div
                style={{
                  fontSize: 24,
                  fontWeight: 800,
                  marginTop: 4,
                  color: kpi.pendingOrFailed > 0 ? '#B91C1C' : '#64748B'
                }}
              >
                {kpi.pendingOrFailed}
              </div>
            </div>
          </div>

          {/* Filter & Table */}
          <div className="pos-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
              <div className="pos-search-box" style={{ maxWidth: 380 }}>
                <Search size={15} className="pos-search-icon" />
                <input
                  type="text"
                  className="pos-search-input"
                  placeholder="Cari No. Order, SO Odoo, Kasir, Pelanggan..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                {[
                  { id: 'all', label: 'Semua' },
                  { id: 'synced', label: 'Synced' },
                  { id: 'pending', label: 'Pending' },
                  { id: 'failed', label: 'Failed' }
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    className={`pos-btn pos-btn-sm ${statusFilter === f.id ? 'pos-btn-primary' : ''}`}
                    onClick={() => setStatusFilter(f.id)}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="pos-table-wrap">
              <table className="pos-table">
                <thead>
                  <tr>
                    <th style={{ width: 32 }}></th>
                    <th>No. Order & Waktu</th>
                    <th>Kasir / Pelanggan</th>
                    <th>Metode</th>
                    <th style={{ textAlign: 'right' }}>Total</th>
                    <th>Status & Ref Odoo</th>
                    <th style={{ textAlign: 'right' }}>Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={7} style={{ textAlign: 'center', padding: 28 }}>
                        Memuat riwayat transaksi...
                      </td>
                    </tr>
                  ) : filteredOrders.length === 0 ? (
                    <tr>
                      <td colSpan={7} style={{ textAlign: 'center', padding: 28, color: '#64748B' }}>
                        Belum ada transaksi ditemukan.
                      </td>
                    </tr>
                  ) : (
                    filteredOrders.map((order) => {
                      const isExpanded = expandedId === order.id;
                      return (
                        <Fragment key={order.id}>
                          <tr>
                            <td>
                              <button
                                type="button"
                                className="pos-btn pos-btn-sm"
                                style={{ padding: 4 }}
                                onClick={() => setExpandedId(isExpanded ? null : order.id)}
                              >
                                {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                              </button>
                            </td>
                            <td>
                              <div style={{ fontWeight: 700 }}>{order.order_number}</div>
                              <div style={{ fontSize: 11.5, color: '#64748B' }}>
                                {formatDateTime(order.created_at)}
                              </div>
                            </td>
                            <td>
                              <div style={{ fontWeight: 600 }}>{order.cashier_name}</div>
                              <div style={{ fontSize: 11.5, color: '#64748B' }}>{order.customer_name}</div>
                            </td>
                            <td>
                              <span className="pos-badge pos-badge-purple">
                                {(order.payment_method || 'cash').toUpperCase()}
                              </span>
                            </td>
                            <td style={{ textAlign: 'right', fontWeight: 800 }}>
                              {formatIDR(order.grand_total)}
                            </td>
                            <td>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                                <div>{renderSyncBadge(order)}</div>
                                {order.odoo_so_name && (
                                  <div style={{ fontSize: 11, color: '#475569', fontFamily: 'monospace' }}>
                                    {order.odoo_so_name}
                                    {order.odoo_picking_name ? ` · ${order.odoo_picking_name}` : ''}
                                    {order.odoo_invoice_name ? ` · ${order.odoo_invoice_name}` : ''}
                                  </div>
                                )}
                                {order.odoo_sync_status === 'failed' && order.odoo_sync_error && (
                                  <div style={{ fontSize: 11, color: '#B91C1C', maxWidth: 260 }}>
                                    {order.odoo_sync_error}
                                  </div>
                                )}
                              </div>
                            </td>
                            <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                              <div style={{ display: 'inline-flex', gap: 6 }}>
                                {order.odoo_sync_status !== 'synced' && (
                                  <button
                                    type="button"
                                    className="pos-btn pos-btn-sm pos-btn-teal"
                                    disabled={retryingId === order.id}
                                    onClick={() => handleRetrySync(order.id)}
                                  >
                                    <RefreshCw
                                      size={13}
                                      className={retryingId === order.id ? 'spin' : ''}
                                    />
                                    Retry Sync
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="pos-btn pos-btn-sm"
                                  onClick={() => setReceiptOrder(order)}
                                >
                                  <Printer size={13} /> Struk
                                </button>
                              </div>
                            </td>
                          </tr>
                          {isExpanded && (
                            <tr key={`${order.id}-detail`}>
                              <td colSpan={7} style={{ background: '#F8FAFC', padding: '10px 24px' }}>
                                <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6, color: '#475569' }}>
                                  Detail Item ({(order.lines || []).length} baris):
                                </div>
                                {(order.lines || []).map((l) => (
                                  <div
                                    key={l.id}
                                    style={{
                                      display: 'flex',
                                      justifyContent: 'space-between',
                                      fontSize: 12.5,
                                      padding: '3px 0',
                                      borderBottom: '1px dashed #E2E8F0'
                                    }}
                                  >
                                    <span>
                                      <strong>{l.product_name}</strong> ({l.sku || '-'}) — {l.qty}{' '}
                                      {l.uom} × {formatIDR(l.unit_price)}
                                      {Number(l.discount_pct) > 0 ? ` (-${l.discount_pct}%)` : ''}
                                    </span>
                                    <strong>{formatIDR(l.subtotal)}</strong>
                                  </div>
                                ))}
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      <ThermalReceiptModal
        order={receiptOrder}
        onClose={() => setReceiptOrder(null)}
        closeLabel="Tutup"
      />

      {toast && <div className={`pos-toast ${toast.type}`}>{toast.message}</div>}
    </div>
  );
}
