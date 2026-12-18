'use client';

import {
  formatIntId,
  formatWeekShortId,
  formatWeekRangeId
} from '@/lib/buyerDashboardClient';

export default function BuyerCharts({
  stages = [],
  weekly = [],
  unscheduledCount = 0,
  unscheduledQty = 0,
  selectedStage = 'all',
  onToggleStage,
  selectedWeek = 'all',
  onToggleWeek
}) {
  const maxStageQty = Math.max(1, ...stages.map((s) => Number(s.qty_po || 0)));
  const maxWeekQty = Math.max(1, ...weekly.map((w) => Number(w.qty_po || 0)));
  const chartHeightPx = 142;

  const distinctYears = new Set(
    weekly.map((w) => String(w.week_start || '').slice(0, 4)).filter(Boolean)
  );
  const showYearInWeek = distinctYears.size > 1;
  const hasWeekFilter = selectedWeek !== 'all';

  return (
    <section className="buyer-charts-grid">
      {/* Left Card: Posisi Produksi per Tahap */}
      <div className="buyer-card">
        <div className="buyer-card-head">
          <div>
            <h2 className="buyer-section-title">Posisi Produksi per Tahap</h2>
            <p className="buyer-section-sub">
              Qty PO menurut tahap WIP saat ini. Klik tahap untuk memfilter.
            </p>
          </div>
          <span className="buyer-tag-subtle">Interaktif</span>
        </div>

        <div className="buyer-stage-list">
          {stages.map((stage) => {
            const qty = Number(stage.qty_po || 0);
            const pctWidth = qty > 0 ? Math.max(2, Math.round((qty / maxStageQty) * 100)) : 0;
            const isSelected = selectedStage === stage.key;
            const isDone = stage.key === 'selesai';
            const fillClass = isSelected
              ? 'active'
              : qty === 0
              ? 'empty'
              : isDone
              ? 'done'
              : 'default';

            return (
              <button
                key={stage.key}
                type="button"
                className={`buyer-stage-card ${isSelected ? 'active' : ''}`}
                onClick={() => onToggleStage && onToggleStage(stage.key)}
                title={`Klik untuk filter tahap ${stage.label}`}
              >
                <div className="buyer-stage-card-top">
                  <div className="buyer-stage-name-wrap">
                    <span className="buyer-stage-name">{stage.label}</span>
                    {isSelected && <span className="buyer-stage-active-pill">Aktif</span>}
                  </div>
                  <div className="buyer-stage-val">
                    <span className="buyer-stage-qty">{formatIntId(qty)} pcs</span>
                    <span style={{ color: '#cbd5e1', margin: '0 4px' }}>·</span>
                    <span className="buyer-stage-items">{formatIntId(stage.item_count)} item</span>
                  </div>
                </div>
                <div className="buyer-stage-track">
                  <div
                    className={`buyer-stage-fill ${fillClass}`}
                    style={{ width: `${pctWidth}%` }}
                  />
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Right Card: Jadwal Kirim per Minggu */}
      <div className="buyer-card">
        <div className="buyer-card-head">
          <div>
            <h2 className="buyer-section-title">Jadwal Kirim per Minggu</h2>
            <p className="buyer-section-sub">
              Qty PO menurut minggu Plan Delivery (mulai Senin). Klik batang untuk filter.
            </p>
          </div>
          <div className="buyer-legend">
            <span className="buyer-legend-item">
              <span className="buyer-legend-swatch" style={{ background: '#10b981' }} />
              Sudah selesai
            </span>
            <span className="buyer-legend-item">
              <span className="buyer-legend-swatch" style={{ background: '#cbd5e1' }} />
              Sisa
            </span>
          </div>
        </div>

        {weekly.length === 0 ? (
          <div
            style={{
              minHeight: '185px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '0.78rem',
              color: '#94a3b8'
            }}
          >
            Belum ada jadwal Plan Delivery pada filter yang dipilih.
          </div>
        ) : (
          <div className="buyer-weekly-scroll">
            <div style={{ minWidth: weekly.length > 6 ? `${weekly.length * 68}px` : '100%' }}>
              <div className="buyer-weekly-chart">
                {weekly.map((w) => {
                  const total = Number(w.qty_po || 0);
                  const done = Number(w.qty_selesai_capped || 0);
                  const sisa = Number(w.qty_sisa || 0);
                  const totalBarPx = Math.max(8, Math.round((total / maxWeekQty) * chartHeightPx));
                  const donePx = total > 0 ? Math.round((done / total) * totalBarPx) : 0;
                  const sisaPx = Math.max(0, totalBarPx - donePx);
                  const isSelected = selectedWeek === w.week_start;
                  const isDimmed = hasWeekFilter && !isSelected;

                  return (
                    <button
                      key={w.week_start}
                      type="button"
                      className={`buyer-week-col ${isSelected ? 'selected' : ''} ${isDimmed ? 'dimmed' : ''}`}
                      onClick={() => onToggleWeek && onToggleWeek(w.week_start)}
                      title={`Minggu ${formatWeekRangeId(w.week_start)} | Qty PO: ${formatIntId(total)} pcs | Selesai: ${formatIntId(w.qty_selesai_actual)} pcs | Sisa: ${formatIntId(sisa)} pcs (${w.item_count} item) — Klik untuk filter`}
                    >
                      <span className="buyer-week-total">{formatIntId(total)}</span>
                      <div className="buyer-week-stack" style={{ height: `${totalBarPx}px` }}>
                        {sisaPx > 0 && (
                          <div className="buyer-week-sisa" style={{ height: `${sisaPx}px` }} />
                        )}
                        {donePx > 0 && (
                          <div className="buyer-week-done" style={{ height: `${donePx}px` }} />
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="buyer-week-labels">
                {weekly.map((w) => {
                  const isSelected = selectedWeek === w.week_start;
                  return (
                    <button
                      key={w.week_start}
                      type="button"
                      className={`buyer-week-label ${isSelected ? 'selected' : ''}`}
                      onClick={() => onToggleWeek && onToggleWeek(w.week_start)}
                      title={`Filter minggu ${formatWeekRangeId(w.week_start)}`}
                    >
                      {formatWeekShortId(w.week_start, showYearInWeek)}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {unscheduledCount > 0 && (
          <p style={{ margin: '10px 0 0', fontSize: '0.72rem', color: '#94a3b8' }}>
            Catatan: {formatIntId(unscheduledCount)} item ({formatIntId(unscheduledQty)} pcs) belum memiliki tanggal Plan Delivery.
          </p>
        )}
      </div>
    </section>
  );
}
