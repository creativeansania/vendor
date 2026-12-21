'use client';

import { useState } from 'react';
import { Camera } from 'lucide-react';
import SewingSummaryCard from './sewing/SewingSummaryCard';
import SewingRincianSection from './sewing/SewingRincianSection';
import ScanSuratJalanModal from '../ScanSuratJalanModal';

export default function SewingTab({
  order,
  targetSpkQty,
  currentActualCutting,
  totalYieldPcs,
  gradeA,
  setGradeA,
  gradeB,
  setGradeB,
  noSuratJalanGradeA,
  setNoSuratJalanGradeA,
  noSuratJalanGradeB,
  setNoSuratJalanGradeB,
  sjImages = [],
  setSjImages,
  setPresetGradeA,
  canEditGradeA,
  canEditGradeB,
  gradeBSubmitCount = 0,
  saving,
  handleRequestSubmitGradeA,
  handleRequestSubmitGradeB
}) {
  const [scanOpen, setScanOpen] = useState(false);

  const handleApplyScan = (scanData) => {
    const sjNo = (scanData.noSuratJalan || '').trim();
    const first = scanData.items?.[0];
    if (sjNo && canEditGradeA) {
      setNoSuratJalanGradeA(sjNo);
    }
    if (first) {
      if (canEditGradeA && Number(first.qtyGradeA || 0) > 0) {
        setGradeA(String(first.qtyGradeA));
      }
      if (canEditGradeB && Number(first.qtyGradeB || 0) > 0) {
        setGradeB(String(first.qtyGradeB));
        if (sjNo) setNoSuratJalanGradeB(sjNo);
      }
    }
    if (setSjImages && Array.isArray(scanData.images) && scanData.images.length > 0) {
      setSjImages(scanData.images);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      {(canEditGradeA || canEditGradeB) && (
        <div
          className="card"
          style={{
            padding: '12px 14px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '10px',
            flexWrap: 'wrap',
            background: 'var(--bg-card)',
            border: '1px solid var(--border-default)'
          }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--text-primary)' }}>
              Isi Otomatis dari Foto Surat Jalan
            </div>
            <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
              {sjImages.length > 0
                ? `${sjImages.length} foto SJ siap dilampirkan ke Odoo saat Anda kirim Grade A.`
                : 'Foto SJ vendor untuk langsung mengisi No. Surat Jalan & Qty Grade A/B.'}
            </div>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setScanOpen(true)}
            style={{
              fontSize: '0.78rem',
              padding: '7px 13px',
              gap: '6px',
              background: '#4f46e5',
              borderColor: '#4f46e5',
              color: '#ffffff'
            }}
          >
            <Camera size={14} />
            <span>{sjImages.length > 0 ? `Scan Ulang SJ (${sjImages.length})` : 'Foto / Scan SJ'}</span>
          </button>
        </div>
      )}

      {/* SUMMARY CARD: HASIL JAHIT */}
      <SewingSummaryCard
        order={order}
        targetSpkQty={targetSpkQty}
        currentActualCutting={currentActualCutting}
        totalYieldPcs={totalYieldPcs}
        gradeA={gradeA}
        gradeB={gradeB}
      />

      {/* SECTION: RINCIAN & TRIGGER BUTTONS (GRADE A & GRADE B) */}
      <SewingRincianSection
        targetSpkQty={targetSpkQty}
        totalYieldPcs={totalYieldPcs}
        gradeA={gradeA}
        setGradeA={setGradeA}
        gradeB={gradeB}
        setGradeB={setGradeB}
        noSuratJalanGradeA={noSuratJalanGradeA}
        setNoSuratJalanGradeA={setNoSuratJalanGradeA}
        noSuratJalanGradeB={noSuratJalanGradeB}
        setNoSuratJalanGradeB={setNoSuratJalanGradeB}
        setPresetGradeA={setPresetGradeA}
        canEditGradeA={canEditGradeA}
        canEditGradeB={canEditGradeB}
        gradeBSubmitCount={gradeBSubmitCount}
        saving={saving}
        onSubmitGradeA={handleRequestSubmitGradeA}
        onSubmitGradeB={handleRequestSubmitGradeB}
      />

      <ScanSuratJalanModal
        open={scanOpen}
        onClose={() => setScanOpen(false)}
        onApply={handleApplyScan}
        vendorId={order?.vendor_id || null}
        salesOrder={order?.sales_order || null}
        targetOrderId={order?.id || null}
        targetOrderLabel={order ? `${order.mo_name} · ${order.product_name}` : null}
      />
    </div>
  );
}
