'use client';

import { useState, useMemo } from 'react';
import { Search } from 'lucide-react';
import {
  formatDateId,
  formatIntId,
  formatPctId,
  formatSyncedAtWib,
  STATUS_LABELS
} from '@/lib/buyerDashboardClient';

const INITIAL_LIMIT = 50;

const COLOR_SWATCH_RULES = [
  [/black|hitam|jet|charcoal/i, '#1e293b'],
  [/white|putih|bw|broken\s*white/i, '#ffffff'],
  [/ivory|off\s*white|coconut/i, '#f5f2e6'],
  [/cream|krim|vanilla|ecru|oat/i, '#efe5d1'],
  [/nude|beige|sand|khaki|biscuit|latte/i, '#d8bfb0'],
  [/taupe|mocca|mocha|milo|cocoa|coksu|brown|coklat|choco|coffee|espresso/i, '#8b6f5c'],
  [/terracotta|brick|bata|rust|mahogany|maroon|marun|burgundy|wine/i, '#9f3434'],
  [/red|merah|crimson|chili|cabe/i, '#dc2626'],
  [/dusty\s*pink|blush|rose|mauve|salem|salmon/i, '#e3a7b4'],
  [/peach|coral|apricot/i, '#f5b8a8'],
  [/pink|fuschia|magenta/i, '#ec4899'],
  [/navy|dongker|midnight/i, '#1e3a5f'],
  [/denim|slate\s*blue|silver\s*blue|steel\s*blue|sky|baby\s*blue|ice\s*blue/i, '#7da1bf'],
  [/blue|biru|cobalt|royal|wardah|tosca|teal/i, '#2563eb'],
  [/sage|mint|matcha|pistachio/i, '#9caf88'],
  [/olive|army|lumut|moss/i, '#6b7040'],
  [/emerald|bottle|botol|green|hijau/i, '#059669'],
  [/lilac|lavender|taro|violet|purple|ungu|plum/i, '#8b5cf6'],
  [/mustard|kunyit|gold|ochre|amber/i, '#d97706'],
  [/yellow|kuning|lemon/i, '#eab308'],
  [/orange|oranye/i, '#ea580c'],
  [/silver|abu|grey|gray|ash|stone/i, '#94a3b8']
];

function guessColorHex(warna) {
  const s = String(warna || '');
  for (const [re, hex] of COLOR_SWATCH_RULES) {
    if (re.test(s)) return hex;
  }
  return '#cbd5e1';
}

export default function BuyerPoTable({ items = [], syncedAt = null }) {
  const [showAll, setShowAll] = useState(false);
  const [groupedView, setGroupedView] = useState(true);

  const visibleItems = showAll ? items : items.slice(0, INITIAL_LIMIT);
  const hiddenCount = Math.max(0, items.length - visibleItems.length);

  const totalQtyVisible = useMemo(
    () => items.reduce((sum, r) => sum + Number(r.qty_po || 0), 0),
    [items]
  );

  const groupedEntries = useMemo(() => {
    if (!groupedView) return [];
    const map = new Map();
    for (const item of visibleItems) {
      const key = item.no_po_kss || item.no_po_buyer || 'PO';
      if (!map.has(key)) {
        map.set(key, {
          key,
          poBadge: item.no_po_buyer && item.no_po_buyer !== '-' ? item.no_po_buyer : item.no_po_kss,
          poSub: item.no_po_buyer && item.no_po_buyer !== '-' ? item.no_po_kss : '',
          artikel: item.nama_artikel,
          items: [],
          totalQty: 0
        });
      }
      const grp = map.get(key);
      grp.items.push(item);
      grp.totalQty += Number(item.qty_po || 0);
    }
    return Array.from(map.values());
  }, [visibleItems, groupedView]);

  const renderRow = (item) => {
    const barWidth = Math.min(100, Math.max(0, Number(item.pct_finish || 0)));
    const isComplete = item.health_status === 'selesai' || Number(item.pct_finish || 0) >= 100;
    const dateClass =
      item.health_status === 'terlambat'
        ? 'buyer-date-pill late'
        : item.health_status === 'perlu_perhatian'
        ? 'buyer-date-pill warn'
        : 'buyer-date-pill';
    const badgeClass = `buyer-badge buyer-badge-${item.health_status || 'on_track'}`;
    const hasBuyerPo = item.no_po_buyer && item.no_po_buyer !== '-';

    return (
      <tr key={item.id}>
        <td className="buyer-nowrap">
          <span className={dateClass}>{formatDateId(item.plan_delivery)}</span>
          <div className="buyer-cell-sub">PO: {formatDateId(item.tgl_po)}</div>
        </td>
        <td className="buyer-nowrap">
          <div className="buyer-po-primary buyer-mono">
            {hasBuyerPo ? item.no_po_buyer : item.no_po_kss}
          </div>
          {hasBuyerPo && (
            <div className="buyer-po-secondary buyer-mono">{item.no_po_kss}</div>
          )}
        </td>
        <td style={{ maxWidth: '280px' }}>
          <div className="buyer-artikel-name">{item.nama_artikel}</div>
          <div className="buyer-cell-sub buyer-mono">SKU: {item.sku || '—'}</div>
        </td>
        <td className="buyer-nowrap">
          <span className="buyer-color-cell">
            <span
              className="buyer-color-dot"
              style={{ backgroundColor: guessColorHex(item.warna) }}
            />
            {item.warna}
          </span>
        </td>
        <td className="num buyer-nowrap">
          <div className="buyer-qty-main">{formatIntId(item.qty_po)}</div>
          {Number(item.qty_sisa || 0) > 0 && (
            <div className="buyer-cell-sub">Sisa: {formatIntId(item.qty_sisa)}</div>
          )}
        </td>
        <td className="num buyer-nowrap">
          <div className="buyer-progress-col">
            <div className="buyer-progress-top">
              <span className="buyer-progress-pct">{formatPctId(item.pct_finish)}%</span>
              <div className="buyer-progress-track">
                <div
                  className={`buyer-progress-fill ${isComplete ? 'complete' : ''}`}
                  style={{ width: `${barWidth}%` }}
                />
              </div>
            </div>
            <div className="buyer-cell-sub buyer-num">
              SFP: {formatIntId(item.qty_sfp)} · Kirim: {formatIntId(item.qty_delivered)}
            </div>
          </div>
        </td>
        <td className="num buyer-nowrap">
          <div className="buyer-status-stack">
            <span className={badgeClass}>
              <span className="buyer-badge-dot" />
              {STATUS_LABELS[item.health_status] || item.health_status}
            </span>
            <span className="buyer-stage-caption">{item.stage_label}</span>
          </div>
        </td>
      </tr>
    );
  };

  return (
    <section className="buyer-table-card">
      {/* Table Header Bar */}
      <div className="buyer-table-head">
        <div>
          <h2 className="buyer-section-title">
            Daftar PO <span style={{ color: '#94a3b8', fontWeight: 500 }}>({formatIntId(items.length)})</span>
          </h2>
          <p className="buyer-section-sub">
            Urut berdasarkan Plan Delivery terdekat. SKU &amp; Artikel digabung agar nyaman dibaca tanpa geser samping.
          </p>
        </div>

        <div className="buyer-segmented" role="group" aria-label="Mode tampilan tabel">
          <button
            type="button"
            className={`buyer-seg-btn ${groupedView ? 'active' : ''}`}
            onClick={() => setGroupedView(true)}
          >
            Grup per PO
          </button>
          <button
            type="button"
            className={`buyer-seg-btn ${!groupedView ? 'active' : ''}`}
            onClick={() => setGroupedView(false)}
          >
            Semua Baris
          </button>
        </div>
      </div>

      {/* Responsive Table */}
      <div className="buyer-table-wrap">
        {visibleItems.length === 0 ? (
          <div style={{ padding: '44px 16px', textAlign: 'center' }}>
            <div
              style={{
                width: '42px',
                height: '42px',
                borderRadius: '12px',
                background: '#f1f5f9',
                color: '#94a3b8',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                marginBottom: '10px'
              }}
            >
              <Search size={18} />
            </div>
            <div style={{ fontSize: '0.84rem', fontWeight: 600, color: '#334155' }}>
              Tidak ada item PO yang cocok
            </div>
            <div style={{ fontSize: '0.75rem', color: '#64748b', marginTop: '3px' }}>
              Coba ubah kata kunci pencarian atau reset filter Anda.
            </div>
          </div>
        ) : (
          <table className="buyer-table">
            <thead>
              <tr>
                <th>Plan Delivery</th>
                <th>No PO (KSS / Buyer)</th>
                <th>Artikel &amp; SKU</th>
                <th>Warna</th>
                <th className="num">Qty PO (pcs)</th>
                <th className="num">Progres / SFP</th>
                <th className="num">Status / Tahap</th>
              </tr>
            </thead>
            <tbody>
              {groupedView
                ? groupedEntries.map((grp) => (
                    <FragmentGroup key={grp.key} group={grp} renderRow={renderRow} />
                  ))
                : visibleItems.map(renderRow)}
            </tbody>
          </table>
        )}
      </div>

      {hiddenCount > 0 && (
        <div
          style={{
            padding: '10px 18px',
            textAlign: 'center',
            borderTop: '1px solid #f1f5f9',
            background: '#ffffff'
          }}
        >
          <button
            type="button"
            className="buyer-chip-btn"
            onClick={() => setShowAll(true)}
          >
            Tampilkan semua ({formatIntId(items.length)} item · +{formatIntId(hiddenCount)} lainnya)
          </button>
        </div>
      )}

      {/* Table Footer */}
      <div className="buyer-table-footer">
        <span>
          Menampilkan {formatIntId(visibleItems.length)} dari {formatIntId(items.length)} item PO •
          Total Qty: <strong className="buyer-num">{formatIntId(totalQtyVisible)} pcs</strong>
        </span>
        {syncedAt && <span>Terakhir diperbarui: {formatSyncedAtWib(syncedAt)}</span>}
      </div>
    </section>
  );
}

function FragmentGroup({ group, renderRow }) {
  const uniqueArtikels = new Set(group.items.map((i) => i.nama_artikel)).size;
  const headerArtikel =
    uniqueArtikels > 1 ? `${group.artikel} (+${uniqueArtikels - 1} artikel lain)` : group.artikel;

  return (
    <>
      <tr className="buyer-group-row">
        <td colSpan={7} style={{ padding: '8px 18px' }}>
          <div className="buyer-group-bar">
            <div className="buyer-group-left">
              <span className="buyer-group-po-pill buyer-mono">{group.poBadge}</span>
              {group.poSub && (
                <span className="buyer-mono" style={{ fontSize: '0.7rem', color: '#64748b' }}>
                  {group.poSub}
                </span>
              )}
              <span className="buyer-group-title">{headerArtikel}</span>
            </div>
            <div className="buyer-group-right">
              <span>
                <strong>{formatIntId(group.items.length)}</strong> warna
              </span>
              <span style={{ color: '#cbd5e1' }}>|</span>
              <span>
                Total:{' '}
                <strong style={{ color: '#4338ca' }}>{formatIntId(group.totalQty)} pcs</strong>
              </span>
            </div>
          </div>
        </td>
      </tr>
      {group.items.map(renderRow)}
    </>
  );
}
