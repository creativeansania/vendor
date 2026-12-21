'use client';

import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  RefreshCw,
  Download,
  ChevronRight,
  ChevronDown,
  AlertCircle,
  AlertTriangle,
  Check,
  FileText,
  Package,
  CheckCircle2,
  Clock
} from 'lucide-react';
import '@/styles/buyer-dashboard.css';
import {
  computeClientAggregates,
  exportBuyerItemsToCsv,
  formatDateId,
  formatIntId,
  formatPctId,
  formatSyncedAtWib,
  getMondayWeekKeyClient,
  STATUS_LABELS
} from '@/lib/buyerDashboardClient';
import BuyerFilterPanel from './BuyerFilterPanel';
import BuyerCharts from './BuyerCharts';
import BuyerPoTable from './BuyerPoTable';

const STATUS_PILLS = [
  { key: 'selesai', label: 'PO Selesai', accent: '#10b981' },
  { key: 'on_track', label: 'PO On Track', accent: '#4f46e5' },
  { key: 'perlu_perhatian', label: 'Perlu Perhatian', accent: '#f59e0b' },
  { key: 'terlambat', label: 'PO Terlambat', accent: '#ef4444' }
];

const INITIAL_FILTERS = {
  search: '',
  onlyOpen: false,
  status: 'all',
  stage: 'all',
  poNumber: 'all',
  artikel: 'all',
  warna: 'all',
  deliveryMonth: 'all',
  week: 'all',
  planFrom: '',
  planTo: '',
  poFrom: '',
  poTo: ''
};

function matchesCoreFilters(item, f, excludeKeys = []) {
  const skip = new Set(excludeKeys);

  if (!skip.has('onlyOpen') && f.onlyOpen && item.health_status === 'selesai') {
    return false;
  }
  if (!skip.has('status') && f.status !== 'all' && item.health_status !== f.status) {
    return false;
  }
  if (!skip.has('stage') && f.stage !== 'all' && item.stage_key !== f.stage) {
    return false;
  }
  if (!skip.has('poNumber') && f.poNumber !== 'all' && item.no_po_kss !== f.poNumber) {
    return false;
  }
  if (!skip.has('artikel') && f.artikel !== 'all' && item.nama_artikel !== f.artikel) {
    return false;
  }
  if (!skip.has('warna') && f.warna !== 'all' && item.warna !== f.warna) {
    return false;
  }
  if (!skip.has('deliveryMonth') && f.deliveryMonth !== 'all') {
    if (f.deliveryMonth === '__unscheduled__') {
      if (item.plan_delivery) return false;
    } else if (!item.plan_delivery || !item.plan_delivery.startsWith(f.deliveryMonth)) {
      return false;
    }
  }
  if (!skip.has('week') && f.week !== 'all') {
    const wk = getMondayWeekKeyClient(item.plan_delivery);
    if (wk !== f.week) return false;
  }
  if (!skip.has('planRange') && (f.planFrom || f.planTo)) {
    if (!item.plan_delivery) return false;
    if (f.planFrom && item.plan_delivery < f.planFrom) return false;
    if (f.planTo && item.plan_delivery > f.planTo) return false;
  }
  if (!skip.has('poRange') && (f.poFrom || f.poTo)) {
    if (!item.tgl_po) return false;
    if (f.poFrom && item.tgl_po < f.poFrom) return false;
    if (f.poTo && item.tgl_po > f.poTo) return false;
  }
  if (!skip.has('search') && f.search.trim()) {
    const q = f.search.trim().toLowerCase();
    const hay = `${item.no_po_kss} ${item.no_po_buyer} ${item.sku} ${item.nama_artikel} ${item.warna} ${item.stage_label}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }

  return true;
}

export default function BuyerDashboardView({ token }) {
  const [data, setData] = useState(null);
  const [cacheMeta, setCacheMeta] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const [filters, setFilters] = useState(INITIAL_FILTERS);
  const [attentionOpen, setAttentionOpen] = useState(false);
  const [showAllAttention, setShowAllAttention] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState('');
  const toastTimerRef = useRef(null);

  const showToast = useCallback((msg) => {
    setToastMsg(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMsg(''), 3000);
  }, []);

  useEffect(() => {
    document.body.classList.add('buyer-portal-active');
    return () => {
      document.body.classList.remove('buyer-portal-active');
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const loadDashboard = useCallback(
    async (forceRefresh = false) => {
      if (forceRefresh) setRefreshing(true);
      else setLoading(true);
      setError('');

      try {
        const qs = forceRefresh ? '?refresh=1' : '';
        const res = await fetch(`/api/buyer/${encodeURIComponent(token)}${qs}`, {
          cache: 'no-store'
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.success) {
          throw new Error(json.message || 'Gagal memuat dashboard WIP.');
        }
        setData(json.data);
        setCacheMeta(json.cache || null);
        if (forceRefresh) {
          if (json.cache?.status === 'refreshed') {
            showToast('Data WIP terbaru berhasil disinkronkan dari Odoo.');
          } else {
            showToast('Data sudah paling baru (auto-sync tiap 15 menit).');
          }
        }
      } catch (err) {
        if (forceRefresh) {
          showToast(err.message || 'Gagal memperbarui data.');
        } else {
          setError(err.message || 'Terjadi kesalahan saat memuat data.');
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [token, showToast]
  );

  useEffect(() => {
    loadDashboard(false);
  }, [loadDashboard]);

  useEffect(() => {
    if (data?.buyer_name) {
      document.title = `${data.buyer_name} — Monitoring WIP Produksi`;
    }
  }, [data?.buyer_name]);

  const handleChangeFilter = useCallback((key, value) => {
    setFilters((prev) => {
      const next = { ...prev, [key]: value };
      if (key === 'artikel' || key === 'poNumber') {
        next.warna = 'all';
      }
      if (key === 'deliveryMonth' && value !== 'all') {
        next.week = 'all';
      }
      return next;
    });
  }, []);

  const handleResetFilters = useCallback(() => {
    setFilters(INITIAL_FILTERS);
  }, []);

  const allItems = useMemo(() => data?.items || [], [data]);

  const filterOptions = useMemo(() => {
    const poMap = new Map();
    const artikelSet = new Set();
    const monthCountMap = new Map();
    let hasUnscheduled = false;

    for (const item of allItems) {
      if (item.no_po_kss && !poMap.has(item.no_po_kss)) {
        const buyerRef =
          item.no_po_buyer && item.no_po_buyer !== '-' ? ` (${item.no_po_buyer})` : '';
        poMap.set(item.no_po_kss, {
          kss: item.no_po_kss,
          label: `${item.no_po_kss}${buyerRef}`
        });
      }
      if (item.nama_artikel) artikelSet.add(item.nama_artikel);
      if (item.plan_delivery && item.plan_delivery.length >= 7) {
        const ym = item.plan_delivery.slice(0, 7);
        monthCountMap.set(ym, (monthCountMap.get(ym) || 0) + 1);
      } else {
        hasUnscheduled = true;
      }
    }

    const warnaSet = new Set();
    for (const item of allItems) {
      if (filters.poNumber !== 'all' && item.no_po_kss !== filters.poNumber) continue;
      if (filters.artikel !== 'all' && item.nama_artikel !== filters.artikel) continue;
      if (item.warna) warnaSet.add(item.warna);
    }

    return {
      poNumbers: Array.from(poMap.values()).sort((a, b) => a.kss.localeCompare(b.kss)),
      artikels: Array.from(artikelSet).sort((a, b) => a.localeCompare(b)),
      warnas: Array.from(warnaSet).sort((a, b) => a.localeCompare(b)),
      deliveryMonths: Array.from(monthCountMap.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([key, count]) => ({ key, count })),
      hasUnscheduled
    };
  }, [allItems, filters.poNumber, filters.artikel]);

  const filteredItems = useMemo(
    () => allItems.filter((item) => matchesCoreFilters(item, filters)),
    [allItems, filters]
  );

  const itemsForStatusPills = useMemo(
    () => allItems.filter((item) => matchesCoreFilters(item, filters, ['status'])),
    [allItems, filters]
  );
  const itemsForStages = useMemo(
    () => allItems.filter((item) => matchesCoreFilters(item, filters, ['stage'])),
    [allItems, filters]
  );
  const itemsForWeekly = useMemo(
    () => allItems.filter((item) => matchesCoreFilters(item, filters, ['week'])),
    [allItems, filters]
  );

  const agg = useMemo(() => computeClientAggregates(filteredItems), [filteredItems]);
  const statusPillsAgg = useMemo(
    () => computeClientAggregates(itemsForStatusPills),
    [itemsForStatusPills]
  );
  const stagesAgg = useMemo(() => computeClientAggregates(itemsForStages), [itemsForStages]);
  const weeklyAgg = useMemo(() => computeClientAggregates(itemsForWeekly), [itemsForWeekly]);

  const activeFilterCount = useMemo(() => {
    let n = 0;
    if (filters.search.trim()) n++;
    if (filters.onlyOpen) n++;
    if (filters.status !== 'all') n++;
    if (filters.stage !== 'all') n++;
    if (filters.poNumber !== 'all') n++;
    if (filters.artikel !== 'all') n++;
    if (filters.warna !== 'all') n++;
    if (filters.deliveryMonth !== 'all') n++;
    if (filters.week !== 'all') n++;
    if (filters.planFrom || filters.planTo) n++;
    if (filters.poFrom || filters.poTo) n++;
    return n;
  }, [filters]);

  if (loading) {
    return (
      <div className="buyer-portal-backdrop">
        <div className="buyer-portal-container" style={{ textAlign: 'center', paddingTop: '96px' }}>
          <div
            className="spinner"
            style={{
              margin: '0 auto 14px',
              borderColor: '#e2e8f0',
              borderTopColor: '#4f46e5'
            }}
          />
          <p style={{ fontSize: '0.85rem', color: '#64748b' }}>
            Memuat data Monitoring WIP Produksi...
          </p>
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="buyer-portal-backdrop">
        <div className="buyer-portal-container" style={{ maxWidth: '520px', paddingTop: '88px', textAlign: 'center' }}>
          <div
            style={{
              width: '44px',
              height: '44px',
              borderRadius: '12px',
              background: '#fef2f2',
              color: '#dc2626',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 12px'
            }}
          >
            <AlertCircle size={22} />
          </div>
          <h1 style={{ fontSize: '1.15rem', marginBottom: '6px' }}>Dashboard Tidak Tersedia</h1>
          <p style={{ fontSize: '0.82rem', color: '#64748b', lineHeight: 1.5, marginBottom: '16px' }}>
            {error || 'Link dashboard tidak ditemukan atau sudah dinonaktifkan.'}
          </p>
          <button
            type="button"
            className="buyer-btn buyer-btn-secondary"
            style={{ margin: '0 auto' }}
            onClick={() => loadDashboard(false)}
          >
            <RefreshCw size={14} />
            Coba Muat Ulang
          </button>
        </div>
      </div>
    );
  }

  const { summary, attention_items: attentionItems } = agg;
  const pillCounts = statusPillsAgg.summary.status_counts;
  const avgQtyPerItem =
    summary.total_items > 0 ? Math.round(summary.total_qty_po / summary.total_items) : 0;
  const progressBarWidth = Math.min(100, Math.max(0, Number(summary.pct_finish || 0)));

  // Dominant active (non-done) stage for Card 4 footer
  const topActiveStage = [...(agg.stages || [])]
    .filter((s) => s.key !== 'selesai' && Number(s.qty_po || 0) > 0)
    .sort((a, b) => Number(b.qty_po || 0) - Number(a.qty_po || 0))[0];

  const lateCount = summary.status_counts.terlambat || 0;
  const warnCount = summary.status_counts.perlu_perhatian || 0;
  const visibleAttention = showAllAttention ? attentionItems : attentionItems.slice(0, 8);

  const toggleStatusFilter = (key) => {
    handleChangeFilter('status', filters.status === key ? 'all' : key);
  };

  return (
    <div className="buyer-portal-backdrop">
      <div className="buyer-portal-container">
        {/* 1. TOP HEADER */}
        <header className="buyer-header">
          <div className="buyer-header-left">
            <div className="buyer-title-row">
              <h1 className="buyer-title">
                Monitoring WIP Produksi — {data.buyer_name}
              </h1>
              <span className="buyer-live-pill">
                <span className="buyer-live-dot" />
                Data as of {formatSyncedAtWib(data.synced_at)}
                {cacheMeta?.refreshing ? ' · Memperbarui...' : ''}
              </span>
            </div>
            <p className="buyer-subtitle">
              <strong>{data.buyer_name}</strong> • Progres PO dari proses produksi hingga siap kirim ·
              Secara keseluruhan <strong>{formatPctId(summary.pct_finish)}%</strong> dari{' '}
              <strong>{formatIntId(summary.total_qty_po)} pcs</strong> sudah selesai
            </p>
          </div>

          <div className="buyer-header-actions">
            <button
              type="button"
              className="buyer-btn buyer-btn-secondary"
              onClick={() => {
                exportBuyerItemsToCsv(data.buyer_name, filteredItems);
                showToast(`Berhasil mengekspor ${formatIntId(filteredItems.length)} item PO ke CSV.`);
              }}
              disabled={filteredItems.length === 0}
              title="Unduh tabel PO sesuai filter ke file CSV (Excel)"
            >
              <Download size={14} />
              Export CSV
            </button>
            <button
              type="button"
              className="buyer-btn buyer-btn-primary"
              onClick={() => loadDashboard(true)}
              disabled={refreshing}
              title="Perbarui data langsung dari sistem produksi"
            >
              <RefreshCw size={14} className={refreshing ? 'spin' : ''} />
              {refreshing ? 'Memuat...' : 'Refresh'}
            </button>
          </div>
        </header>

        {/* 2. COMPACT / COLLAPSIBLE FILTER BAR */}
        <BuyerFilterPanel
          filters={filters}
          onChangeFilter={handleChangeFilter}
          onResetAll={handleResetFilters}
          options={filterOptions}
          activeFilterCount={activeFilterCount}
        />

        {/* 3. KPI SUMMARY CARDS (4 Columns) */}
        <section className="buyer-kpi-grid">
          {/* Card 1: Total Item PO + Clickable Status Breakdown */}
          <div className="buyer-kpi-card">
            <div className="buyer-kpi-top">
              <div>
                <p className="buyer-kpi-label">Total Item PO</p>
                <p className="buyer-kpi-value">{formatIntId(summary.total_items)}</p>
                <p className="buyer-kpi-sub">
                  dari <strong>{formatIntId(summary.total_po_docs)}</strong> dokumen PO sesuai filter
                </p>
              </div>
              <div className="buyer-kpi-icon indigo">
                <FileText size={18} />
              </div>
            </div>
            <div className="buyer-kpi-footer">
              <button
                type="button"
                className={`buyer-status-inline-btn ${pillCounts.selesai > 0 ? 'selesai' : 'zero'} ${filters.status === 'selesai' ? 'active' : ''}`}
                onClick={() => toggleStatusFilter('selesai')}
                title="Filter PO Selesai"
              >
                {formatIntId(pillCounts.selesai)} selesai
              </button>
              <span className="buyer-status-sep">•</span>
              <button
                type="button"
                className={`buyer-status-inline-btn ${pillCounts.on_track > 0 ? 'on_track' : 'zero'} ${filters.status === 'on_track' ? 'active' : ''}`}
                onClick={() => toggleStatusFilter('on_track')}
                title="Filter PO On Track"
              >
                {formatIntId(pillCounts.on_track)} on track
              </button>
              <span className="buyer-status-sep">•</span>
              <button
                type="button"
                className={`buyer-status-inline-btn ${pillCounts.perlu_perhatian > 0 ? 'perlu_perhatian' : 'zero'} ${filters.status === 'perlu_perhatian' ? 'active' : ''}`}
                onClick={() => toggleStatusFilter('perlu_perhatian')}
                title="Filter PO Perlu Perhatian"
              >
                {formatIntId(pillCounts.perlu_perhatian)} perhatian
              </button>
              <span className="buyer-status-sep">•</span>
              <button
                type="button"
                className={`buyer-status-inline-btn ${pillCounts.terlambat > 0 ? 'terlambat' : 'zero'} ${filters.status === 'terlambat' ? 'active' : ''}`}
                onClick={() => toggleStatusFilter('terlambat')}
                title="Filter PO Terlambat"
              >
                {formatIntId(pillCounts.terlambat)} terlambat
              </button>
            </div>
          </div>

          {/* Card 2: Qty PO (pcs) */}
          <div className="buyer-kpi-card">
            <div className="buyer-kpi-top">
              <div>
                <p className="buyer-kpi-label">Qty PO (pcs)</p>
                <p className="buyer-kpi-value">{formatIntId(summary.total_qty_po)}</p>
                <p className="buyer-kpi-sub">total pesanan sesuai filter</p>
              </div>
              <div className="buyer-kpi-icon blue">
                <Package size={18} />
              </div>
            </div>
            <div className="buyer-kpi-footer">
              Rata-rata <strong className="buyer-num">{formatIntId(avgQtyPerItem)}</strong> pcs per item
            </div>
          </div>

          {/* Card 3: Qty Selesai (pcs) */}
          <div className="buyer-kpi-card">
            <div className="buyer-kpi-top">
              <div>
                <p className="buyer-kpi-label">Qty Selesai (pcs)</p>
                <p className="buyer-kpi-value">{formatIntId(summary.total_qty_selesai)}</p>
                <p className="buyer-kpi-sub">
                  {formatPctId(summary.pct_finish)}% dari total qty PO
                </p>
              </div>
              <div className="buyer-kpi-icon emerald">
                <CheckCircle2 size={18} />
              </div>
            </div>
            <div className="buyer-kpi-progress-wrap">
              <div className="buyer-kpi-progress-track">
                <div
                  className="buyer-kpi-progress-fill"
                  style={{ width: `${progressBarWidth}%` }}
                />
              </div>
              <div className="buyer-kpi-progress-meta buyer-num">
                <span>
                  SFP: <strong>{formatIntId(summary.total_qty_sfp)}</strong>
                </span>
                <span>
                  Terkirim: <strong>{formatIntId(summary.total_qty_delivered)}</strong>
                </span>
              </div>
            </div>
          </div>

          {/* Card 4: Sisa Qty PO (pcs) */}
          <div className="buyer-kpi-card">
            <div className="buyer-kpi-top">
              <div>
                <p className="buyer-kpi-label">Sisa Qty PO (pcs)</p>
                <p className="buyer-kpi-value">{formatIntId(summary.total_qty_sisa)}</p>
                <p className="buyer-kpi-sub">belum selesai diproduksi</p>
              </div>
              <div className="buyer-kpi-icon amber">
                <Clock size={18} />
              </div>
            </div>
            <div className="buyer-kpi-footer">
              {topActiveStage ? (
                <>
                  Tahap aktif:{' '}
                  <strong style={{ color: '#4f46e5' }}>{topActiveStage.label}</strong>
                </>
              ) : (
                <>
                  Status tahap: <strong style={{ color: '#059669' }}>Semua selesai</strong>
                </>
              )}
            </div>
          </div>
        </section>

        {/* 3B. COMPACT 4 STATUS FILTER PILLS */}
        <section className="buyer-status-grid">
          {STATUS_PILLS.map((pill) => {
            const isSelected = filters.status === pill.key;
            return (
              <button
                key={pill.key}
                type="button"
                className={`buyer-status-pill ${isSelected ? 'active' : ''}`}
                style={{ '--pill-accent': pill.accent }}
                onClick={() => toggleStatusFilter(pill.key)}
                title={`Klik untuk filter ${pill.label}`}
              >
                <span className="buyer-status-pill-left">
                  <span className="buyer-status-pill-count">
                    {formatIntId(pillCounts[pill.key] || 0)}
                  </span>
                  <span className="buyer-status-pill-label">{pill.label}</span>
                </span>
                {isSelected && (
                  <span className="buyer-stage-active-pill">Aktif</span>
                )}
              </button>
            );
          })}
        </section>

        {/* 4. SLIM STATUS / ATTENTION BANNER */}
        {attentionItems.length === 0 ? (
          <div className="buyer-banner safe">
            <div className="buyer-banner-head">
              <div className="buyer-banner-left">
                <div className="buyer-banner-icon">
                  <Check size={14} strokeWidth={2.5} />
                </div>
                <span>
                  <strong>Status aman:</strong> Tidak ada PO yang perlu perhatian khusus saat ini{' '}
                  <span style={{ opacity: 0.78 }}>(≤7 hari dengan progres &lt;80%)</span>.
                </span>
              </div>
            </div>
          </div>
        ) : (
          <div className={`buyer-banner ${lateCount > 0 ? 'danger' : 'warn'}`}>
            <div
              className="buyer-banner-head clickable"
              onClick={() => setAttentionOpen((v) => !v)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setAttentionOpen((v) => !v);
                }
              }}
            >
              <div className="buyer-banner-left">
                <div className="buyer-banner-icon">
                  <AlertTriangle size={14} strokeWidth={2.2} />
                </div>
                <span>
                  <strong>Perlu perhatian:</strong>{' '}
                  {lateCount > 0 && (
                    <>
                      <strong>{formatIntId(lateCount)} item</strong> melewati jadwal kirim
                    </>
                  )}
                  {lateCount > 0 && warnCount > 0 && ' · '}
                  {warnCount > 0 && (
                    <>
                      <strong>{formatIntId(warnCount)} item</strong> mendekati deadline (≤7 hari &lt;80%)
                    </>
                  )}
                </span>
              </div>
              <button
                type="button"
                className="buyer-banner-toggle"
                onClick={(e) => {
                  e.stopPropagation();
                  setAttentionOpen((v) => !v);
                }}
              >
                {attentionOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                {attentionOpen ? 'Sembunyikan' : `Lihat detail (${formatIntId(attentionItems.length)})`}
              </button>
            </div>

            {attentionOpen && (
              <div className="buyer-attention-list">
                {visibleAttention.map((item) => {
                  const isLate = item.health_status === 'terlambat';
                  const dayLabel =
                    item.days_remaining === null
                      ? ''
                      : isLate
                      ? `Lewat ${Math.abs(item.days_remaining)} hari`
                      : item.days_remaining === 0
                      ? 'Jatuh tempo hari ini'
                      : `Sisa ${item.days_remaining} hari`;

                  return (
                    <div key={item.id} className="buyer-attention-row">
                      <div className="buyer-attention-main">
                        <div className="buyer-attention-top">
                          <span className={`buyer-badge buyer-badge-${item.health_status}`}>
                            <span className="buyer-badge-dot" />
                            {STATUS_LABELS[item.health_status]}
                            {dayLabel ? ` · ${dayLabel}` : ''}
                          </span>
                          <strong className="buyer-mono" style={{ fontSize: '0.76rem', color: '#0f172a' }}>
                            {item.no_po_kss}
                          </strong>
                          {item.no_po_buyer && item.no_po_buyer !== '-' && (
                            <span className="buyer-mono" style={{ fontSize: '0.72rem', color: '#64748b' }}>
                              ({item.no_po_buyer})
                            </span>
                          )}
                        </div>
                        <div className="buyer-attention-meta">
                          {item.nama_artikel} · {item.warna} · Plan Delivery:{' '}
                          <strong style={{ color: isLate ? '#b91c1c' : '#b45309' }}>
                            {formatDateId(item.plan_delivery)}
                          </strong>
                        </div>
                      </div>

                      <div className="buyer-attention-right buyer-num">
                        <span className="buyer-badge buyer-badge-stage">{item.stage_label}</span>
                        <div style={{ textAlign: 'right' }}>
                          <div style={{ fontWeight: 700, color: '#0f172a' }}>
                            {formatPctId(item.pct_finish)}%
                          </div>
                          <div style={{ fontSize: '0.7rem', color: '#64748b' }}>
                            Sisa {formatIntId(item.qty_sisa)} pcs
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}

                {attentionItems.length > 8 && (
                  <div style={{ padding: '8px 14px', textAlign: 'center', background: '#f8fafc' }}>
                    <button
                      type="button"
                      className="buyer-chip-btn"
                      onClick={() => setShowAllAttention((v) => !v)}
                    >
                      {showAllAttention
                        ? 'Ringkas daftar perhatian'
                        : `Lihat semua ${formatIntId(attentionItems.length)} item`}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* 5. SIDE-BY-SIDE VISUALIZATIONS */}
        <BuyerCharts
          stages={stagesAgg.stages}
          weekly={weeklyAgg.weekly}
          unscheduledCount={weeklyAgg.summary.unscheduled_count}
          unscheduledQty={weeklyAgg.summary.unscheduled_qty}
          selectedStage={filters.stage}
          onToggleStage={(key) =>
            handleChangeFilter('stage', filters.stage === key ? 'all' : key)
          }
          selectedWeek={filters.week}
          onToggleWeek={(wk) =>
            handleChangeFilter('week', filters.week === wk ? 'all' : wk)
          }
        />

        {/* 6. CLEAN, SCANNABLE DATA TABLE */}
        <BuyerPoTable items={filteredItems} syncedAt={data.synced_at} />

        {/* Collapsible Cara membaca dashboard */}
        <section className="buyer-guide-wrap">
          <button
            type="button"
            className="buyer-guide-btn"
            onClick={() => setGuideOpen((v) => !v)}
          >
            {guideOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            Cara membaca dashboard
          </button>

          {guideOpen && (
            <div className="buyer-guide-box">
              <p style={{ margin: 0 }}>
                Dashboard ini menampilkan progres produksi pesanan (PO) Anda secara otomatis dari
                sistem produksi PT Kanti Sehati Sukses (mencakup PO mulai <strong>Juni 2026</strong>{' '}
                ke atas untuk kategori <em>POLOS</em> dan <em>DIGITAL PRINT</em>).
              </p>

              <div className="buyer-guide-heading">1. Arti Angka Qty &amp; % Finish</div>
              <ul>
                <li>
                  <strong>Qty PO (pcs):</strong> jumlah pesanan awal pada dokumen PO.
                </li>
                <li>
                  <strong>Siap Kirim (SFP):</strong> qty barang jadi yang sudah lulus QC dan masuk
                  gudang KSS siap dikirim.
                </li>
                <li>
                  <strong>Terkirim:</strong> qty barang yang sudah dikirim ke buyer sesuai Surat
                  Jalan.
                </li>
                <li>
                  <strong>Qty Selesai, Sisa &amp; % Finish:</strong> <em>Qty selesai</em> mengambil
                  nilai terbesar antara <em>Siap Kirim (SFP)</em> dan <em>Terkirim</em>.
                </li>
              </ul>

              <div className="buyer-guide-heading">2. Status Kesehatan PO</div>
              <ul>
                <li>
                  <strong>Selesai:</strong> progres (<em>% Finish</em>) sudah mencapai ≥ 100% dari
                  Qty PO, <strong>atau</strong> seluruh SPK produksi untuk warna tersebut telah
                  ditutup (tidak ada lagi SPK berstatus <em>draft / confirmed / in progress / to
                  close</em>).
                </li>
                <li>
                  <strong>Terlambat:</strong> masih terdapat WIP saat lewat tgl delivery (belum
                  selesai, sudah melewati <em>Plan Delivery</em>, dan masih ada SPK produksi yang
                  belum close).
                </li>
                <li>
                  <strong>Perlu Perhatian:</strong> belum selesai, belum lewat{' '}
                  <em>Plan Delivery</em>, sisa waktu ≤ 7 hari, dan progres masih di bawah 80%.
                </li>
                <li>
                  <strong>On Track:</strong> produksi masih berjalan sesuai jadwal atau{' '}
                  <em>Plan Delivery</em> belum ditetapkan (<code>—</code>).
                </li>
              </ul>

              <div className="buyer-guide-heading">3. Tahap WIP Produksi &amp; Interaksi</div>
              <ul>
                <li>
                  <strong>Alur Tahap WIP:</strong> <em>Persiapan Bahan</em> →{' '}
                  <em>Dyeing / Printing</em> → <em>Digital Printing</em> →{' '}
                  <em>Cutting, Sewing &amp; Finishing</em> → <em>Close / Selesai</em>.
                </li>
                <li>
                  <strong>Filter &amp; Tampilan Tabel:</strong> klik status pada kartu KPI, tahap
                  WIP, atau batang minggu untuk memfilter langsung. Gunakan toggle{' '}
                  <em>Grup per PO</em> / <em>Semua Baris</em> pada header tabel untuk mengelompokkan
                  warna per dokumen PO.
                </li>
              </ul>
            </div>
          )}
        </section>
      </div>

      {toastMsg && (
        <div className="buyer-toast" role="status" aria-live="polite">
          <Check size={14} color="#34d399" />
          <span>{toastMsg}</span>
        </div>
      )}
    </div>
  );
}
