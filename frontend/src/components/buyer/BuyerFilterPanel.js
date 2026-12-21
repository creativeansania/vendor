'use client';

import { useState } from 'react';
import {
  Search,
  SlidersHorizontal,
  X,
  ChevronDown,
  ChevronUp
} from 'lucide-react';
import {
  WIP_STAGES_CLIENT,
  STATUS_LABELS,
  formatMonthId,
  formatDateId,
  formatWeekRangeId
} from '@/lib/buyerDashboardClient';

export default function BuyerFilterPanel({
  filters,
  onChangeFilter,
  onResetAll,
  options,
  activeFilterCount
}) {
  // Compact & collapsed by default so KPIs, charts, and table stay immediately visible
  const [expanded, setExpanded] = useState(false);

  const chips = [];
  if (filters.onlyOpen) {
    chips.push({
      key: 'onlyOpen',
      label: 'Belum selesai saja',
      onClear: () => onChangeFilter('onlyOpen', false)
    });
  }
  if (filters.status !== 'all') {
    chips.push({
      key: 'status',
      label: `Status: ${STATUS_LABELS[filters.status] || filters.status}`,
      onClear: () => onChangeFilter('status', 'all')
    });
  }
  if (filters.stage !== 'all') {
    const st = WIP_STAGES_CLIENT.find((s) => s.key === filters.stage);
    chips.push({
      key: 'stage',
      label: `Tahap: ${st?.label || filters.stage}`,
      onClear: () => onChangeFilter('stage', 'all')
    });
  }
  if (filters.deliveryMonth !== 'all') {
    const label =
      filters.deliveryMonth === '__unscheduled__'
        ? 'Plan Delivery: Belum dijadwalkan'
        : `Bulan Kirim: ${formatMonthId(filters.deliveryMonth)}`;
    chips.push({
      key: 'deliveryMonth',
      label,
      onClear: () => onChangeFilter('deliveryMonth', 'all')
    });
  }
  if (filters.week !== 'all') {
    chips.push({
      key: 'week',
      label: `Minggu Kirim: ${formatWeekRangeId(filters.week)}`,
      onClear: () => onChangeFilter('week', 'all')
    });
  }
  if (filters.planFrom || filters.planTo) {
    const fromTxt = filters.planFrom ? formatDateId(filters.planFrom) : 'Awal';
    const toTxt = filters.planTo ? formatDateId(filters.planTo) : 'Akhir';
    chips.push({
      key: 'planRange',
      label: `Plan Delivery: ${fromTxt} – ${toTxt}`,
      onClear: () => {
        onChangeFilter('planFrom', '');
        onChangeFilter('planTo', '');
      }
    });
  }
  if (filters.poFrom || filters.poTo) {
    const fromTxt = filters.poFrom ? formatDateId(filters.poFrom) : 'Awal';
    const toTxt = filters.poTo ? formatDateId(filters.poTo) : 'Akhir';
    chips.push({
      key: 'poRange',
      label: `Tgl PO: ${fromTxt} – ${toTxt}`,
      onClear: () => {
        onChangeFilter('poFrom', '');
        onChangeFilter('poTo', '');
      }
    });
  }
  if (filters.poNumber !== 'all') {
    chips.push({
      key: 'poNumber',
      label: `PO: ${filters.poNumber}`,
      onClear: () => onChangeFilter('poNumber', 'all')
    });
  }
  if (filters.artikel !== 'all') {
    chips.push({
      key: 'artikel',
      label: `Artikel: ${filters.artikel}`,
      onClear: () => onChangeFilter('artikel', 'all')
    });
  }
  if (filters.warna !== 'all') {
    chips.push({
      key: 'warna',
      label: `Warna: ${filters.warna}`,
      onClear: () => onChangeFilter('warna', 'all')
    });
  }

  return (
    <section className="buyer-filter-panel">
      {/* Main Compact Row: Search + Controls */}
      <div className="buyer-toolbar">
        <div className="buyer-search-wrap">
          <Search size={15} className="buyer-search-icon" />
          <input
            type="text"
            className="buyer-search-input"
            value={filters.search}
            onChange={(e) => onChangeFilter('search', e.target.value)}
            placeholder="Cari No PO KSS, No PO Buyer, SKU, artikel, atau warna..."
          />
          {filters.search && (
            <button
              type="button"
              className="buyer-search-clear"
              onClick={() => onChangeFilter('search', '')}
              aria-label="Hapus pencarian"
            >
              <X size={14} />
            </button>
          )}
        </div>

        <div className="buyer-toolbar-controls">
          <button
            type="button"
            className={`buyer-chip-btn ${filters.onlyOpen ? 'active' : ''}`}
            onClick={() => onChangeFilter('onlyOpen', !filters.onlyOpen)}
          >
            <span className="buyer-pill-dot" />
            Belum selesai saja
          </button>

          <button
            type="button"
            className={`buyer-chip-btn ${expanded ? 'active' : ''}`}
            onClick={() => setExpanded((v) => !v)}
            title={expanded ? 'Sembunyikan filter lanjutan' : 'Tampilkan filter lanjutan'}
          >
            <SlidersHorizontal size={14} />
            Filter
            {activeFilterCount > 0 && (
              <span className="buyer-filter-count-badge">{activeFilterCount}</span>
            )}
            {expanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>

          <button
            type="button"
            className="buyer-chip-btn ghost"
            onClick={onResetAll}
            disabled={activeFilterCount === 0}
            title="Hapus semua filter aktif"
          >
            Reset
          </button>
        </div>
      </div>

      {/* Active Removable Filter Chips */}
      {chips.length > 0 && (
        <div className="buyer-active-chips">
          <span className="buyer-active-chips-label">Filter aktif:</span>
          {chips.map((chip) => (
            <button
              key={chip.key}
              type="button"
              className="buyer-active-chip"
              onClick={chip.onClear}
              title="Klik untuk hapus filter ini"
            >
              <span>{chip.label}</span>
              <X size={11} />
            </button>
          ))}
        </div>
      )}

      {/* Expandable Advanced Filter Panel (4x2 Grid) */}
      {expanded && (
        <div className="buyer-filter-grid">
          <div className="buyer-filter-field">
            <label className="buyer-filter-label" htmlFor="bf-po">
              No PO (KSS / Buyer)
            </label>
            <select
              id="bf-po"
              className="buyer-select"
              value={filters.poNumber}
              onChange={(e) => onChangeFilter('poNumber', e.target.value)}
            >
              <option value="all">Semua PO ({options.poNumbers.length})</option>
              {options.poNumbers.map((po) => (
                <option key={po.kss} value={po.kss}>
                  {po.label}
                </option>
              ))}
            </select>
          </div>

          <div className="buyer-filter-field">
            <label className="buyer-filter-label" htmlFor="bf-artikel">
              Nama Artikel
            </label>
            <select
              id="bf-artikel"
              className="buyer-select"
              value={filters.artikel}
              onChange={(e) => onChangeFilter('artikel', e.target.value)}
            >
              <option value="all">Semua Artikel ({options.artikels.length})</option>
              {options.artikels.map((art) => (
                <option key={art} value={art}>
                  {art}
                </option>
              ))}
            </select>
          </div>

          <div className="buyer-filter-field">
            <label className="buyer-filter-label" htmlFor="bf-warna">
              Warna
            </label>
            <select
              id="bf-warna"
              className="buyer-select"
              value={filters.warna}
              onChange={(e) => onChangeFilter('warna', e.target.value)}
            >
              <option value="all">Semua Warna ({options.warnas.length})</option>
              {options.warnas.map((w) => (
                <option key={w} value={w}>
                  {w}
                </option>
              ))}
            </select>
          </div>

          <div className="buyer-filter-field">
            <label className="buyer-filter-label" htmlFor="bf-stage">
              Tahap WIP Produksi
            </label>
            <select
              id="bf-stage"
              className="buyer-select"
              value={filters.stage}
              onChange={(e) => onChangeFilter('stage', e.target.value)}
            >
              <option value="all">Semua Tahap</option>
              {WIP_STAGES_CLIENT.map((st) => (
                <option key={st.key} value={st.key}>
                  {st.label}
                </option>
              ))}
            </select>
          </div>

          <div className="buyer-filter-field">
            <label className="buyer-filter-label" htmlFor="bf-month">
              Bulan Plan Delivery
            </label>
            <select
              id="bf-month"
              className="buyer-select"
              value={filters.deliveryMonth}
              onChange={(e) => onChangeFilter('deliveryMonth', e.target.value)}
            >
              <option value="all">Semua Bulan ({options.deliveryMonths.length})</option>
              {options.deliveryMonths.map((m) => (
                <option key={m.key} value={m.key}>
                  {formatMonthId(m.key)} ({m.count} item)
                </option>
              ))}
              {options.hasUnscheduled && (
                <option value="__unscheduled__">Belum dijadwalkan</option>
              )}
            </select>
          </div>

          <div className="buyer-filter-field">
            <label className="buyer-filter-label" htmlFor="bf-status">
              Status PO
            </label>
            <select
              id="bf-status"
              className="buyer-select"
              value={filters.status}
              onChange={(e) => onChangeFilter('status', e.target.value)}
            >
              <option value="all">Semua Status</option>
              <option value="selesai">Selesai</option>
              <option value="on_track">On Track</option>
              <option value="perlu_perhatian">Perlu Perhatian</option>
              <option value="terlambat">{STATUS_LABELS.terlambat}</option>
            </select>
          </div>

          <div className="buyer-filter-field">
            <label className="buyer-filter-label">Rentang Plan Delivery</label>
            <div className="buyer-date-pair">
              <input
                type="date"
                aria-label="Plan Delivery Dari"
                className="buyer-date-input"
                value={filters.planFrom}
                onChange={(e) => onChangeFilter('planFrom', e.target.value)}
              />
              <input
                type="date"
                aria-label="Plan Delivery Sampai"
                className="buyer-date-input"
                value={filters.planTo}
                onChange={(e) => onChangeFilter('planTo', e.target.value)}
              />
            </div>
          </div>

          <div className="buyer-filter-field">
            <label className="buyer-filter-label">Rentang Tanggal PO</label>
            <div className="buyer-date-pair">
              <input
                type="date"
                aria-label="Tanggal PO Dari"
                className="buyer-date-input"
                value={filters.poFrom}
                onChange={(e) => onChangeFilter('poFrom', e.target.value)}
              />
              <input
                type="date"
                aria-label="Tanggal PO Sampai"
                className="buyer-date-input"
                value={filters.poTo}
                onChange={(e) => onChangeFilter('poTo', e.target.value)}
              />
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
