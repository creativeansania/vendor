'use client';

import { useState, useRef } from 'react';
import {
  Camera,
  Upload,
  X,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  Trash2,
  Plus,
  Loader2,
  FileText
} from 'lucide-react';
import { fetchApi } from '@/lib/api';

function compressImageToDataUrl(file, maxWidth = 1600, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Format gambar tidak didukung.'));
      img.onload = () => {
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

const CONFIDENCE_BADGE = {
  exact_mo: { label: 'Cocok MO', bg: 'rgba(16, 185, 129, 0.14)', color: '#10b981', border: 'rgba(16, 185, 129, 0.35)' },
  target_order: { label: 'SPK Ini', bg: 'rgba(16, 185, 129, 0.14)', color: '#10b981', border: 'rgba(16, 185, 129, 0.35)' },
  so_color: { label: 'Cocok Warna', bg: 'rgba(56, 189, 248, 0.14)', color: '#0284c7', border: 'rgba(56, 189, 248, 0.35)' },
  artikel_color: { label: 'Cek Ulang', bg: 'rgba(245, 158, 11, 0.16)', color: '#d97706', border: 'rgba(245, 158, 11, 0.4)' },
  unmatched: { label: 'Pilih SPK', bg: 'rgba(239, 68, 68, 0.14)', color: '#dc2626', border: 'rgba(239, 68, 68, 0.35)' }
};

export default function ScanSuratJalanModal({
  open,
  onClose,
  onApply,
  vendorId = null,
  salesOrder = null,
  targetOrderId = null,
  targetOrderLabel = null
}) {
  const cameraInputRef = useRef(null);
  const galleryInputRef = useRef(null);

  const [photos, setPhotos] = useState([]); // Array of { id, dataUrl, name }
  const [scanning, setScanning] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [scanResult, setScanResult] = useState(null);

  // Editable preview fields after OCR
  const [editableSj, setEditableSj] = useState('');
  const [editableItems, setEditableItems] = useState([]);

  if (!open) return null;

  const handleFilesSelected = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    setErrorMsg('');
    const remainingSlots = Math.max(0, 5 - photos.length);
    const toProcess = files.slice(0, remainingSlots);

    if (toProcess.length === 0) {
      setErrorMsg('Maksimal 5 foto dalam sekali scan.');
      return;
    }

    try {
      const compressed = await Promise.all(
        toProcess.map(async (file, idx) => ({
          id: `${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
          name: file.name || `SJ_${photos.length + idx + 1}.jpg`,
          dataUrl: await compressImageToDataUrl(file)
        }))
      );
      setPhotos((prev) => [...prev, ...compressed]);
    } catch (err) {
      setErrorMsg(err.message || 'Gagal memproses gambar.');
    }
  };

  const handleRemovePhoto = (id) => {
    setPhotos((prev) => prev.filter((p) => p.id !== id));
  };

  const handleRunOcr = async () => {
    if (photos.length === 0) {
      setErrorMsg('Silakan ambil atau pilih minimal 1 foto Surat Jalan terlebih dahulu.');
      return;
    }

    setScanning(true);
    setErrorMsg('');
    try {
      const res = await fetchApi('/ocr/surat-jalan', {
        method: 'POST',
        body: JSON.stringify({
          images: photos.map((p) => p.dataUrl),
          vendorId: vendorId || null,
          salesOrder: salesOrder || null,
          targetOrderId: targetOrderId || null
        })
      });

      if (!res?.success || !res?.data) {
        throw new Error(res?.message || 'Gagal membaca foto Surat Jalan.');
      }

      const data = res.data;
      setScanResult(data);
      setEditableSj(data.no_surat_jalan || '');
      setEditableItems(
        (data.items || []).map((it, idx) => ({
          key: `row_${idx}_${Date.now()}`,
          selected: Boolean(it.matched_order_id),
          orderId: it.matched_order_id ? String(it.matched_order_id) : '',
          moName: it.matched_mo_name || it.mo_name || '',
          salesOrder: it.matched_sales_order || it.sales_order || data.resolved_sales_order || '',
          artikel: it.artikel || '',
          warna: it.warna || '',
          qtyGradeA: Number(it.qty_grade_a || 0),
          qtyGradeB: Number(it.qty_grade_b || 0),
          confidence: it.confidence || 'unmatched',
          matchReason: it.match_reason || '',
          rawText: it.raw_text || ''
        }))
      );
    } catch (err) {
      setErrorMsg(err.message || 'Terjadi kesalahan saat membaca foto SJ.');
    } finally {
      setScanning(false);
    }
  };

  const handleItemChange = (key, field, value) => {
    setEditableItems((prev) =>
      prev.map((it) => {
        if (it.key !== key) return it;
        const next = { ...it, [field]: value };
        if (field === 'orderId') {
          const found = (scanResult?.candidate_orders || []).find(
            (c) => String(c.id) === String(value)
          );
          if (found) {
            next.moName = found.mo_name;
            next.salesOrder = found.sales_order || next.salesOrder;
            next.selected = true;
            next.confidence = 'exact_mo';
            next.matchReason = 'Dipilih manual';
          } else {
            next.selected = false;
            next.confidence = 'unmatched';
          }
        }
        return next;
      })
    );
  };

  const handleDeleteRow = (key) => {
    setEditableItems((prev) => prev.filter((it) => it.key !== key));
  };

  const validSelectedItems = editableItems.filter(
    (it) => it.selected && (targetOrderId || it.orderId)
  );

  const handleConfirmApply = () => {
    if (validSelectedItems.length === 0) {
      setErrorMsg('Pilih minimal 1 baris yang sudah memiliki SPK untuk diterapkan ke form.');
      return;
    }

    onApply({
      noSuratJalan: editableSj.trim(),
      tanggalSj: scanResult?.tanggal_sj || null,
      salesOrder: scanResult?.resolved_sales_order || validSelectedItems[0]?.salesOrder || null,
      images: photos.map((p) => p.dataUrl),
      items: validSelectedItems.map((it) => ({
        orderId: Number(targetOrderId || it.orderId),
        moName: it.moName,
        salesOrder: it.salesOrder,
        qtyGradeA: Math.max(0, Number(it.qtyGradeA || 0)),
        qtyGradeB: Math.max(0, Number(it.qtyGradeB || 0))
      }))
    });

    onClose();
  };

  const candidates = scanResult?.candidate_orders || [];

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 120,
        background: 'rgba(15, 23, 42, 0.68)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '12px'
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !scanning) onClose();
      }}
    >
      <div
        className="card"
        style={{
          width: '100%',
          maxWidth: '760px',
          maxHeight: '92vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          background: 'var(--bg-card)',
          border: '1px solid var(--border-default)',
          borderRadius: '14px',
          boxShadow: '0 20px 50px rgba(0,0,0,0.35)'
        }}
      >
        {/* Modal Header */}
        <div
          style={{
            padding: '14px 18px',
            borderBottom: '1px solid var(--border-default)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '10px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
            <div
              style={{
                width: '34px',
                height: '34px',
                borderRadius: '9px',
                background: 'rgba(99, 102, 241, 0.14)',
                color: '#6366f1',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0
              }}
            >
              <Camera size={18} />
            </div>
            <div style={{ minWidth: 0 }}>
              <h2 style={{ margin: 0, fontSize: '0.98rem', fontWeight: 800, color: 'var(--text-primary)' }}>
                Scan / Foto Surat Jalan (Auto-Fill AI)
              </h2>
              <p style={{ margin: '2px 0 0', fontSize: '0.74rem', color: 'var(--text-secondary)' }}>
                {targetOrderLabel
                  ? `Khusus SPK: ${targetOrderLabel}`
                  : 'Foto lembar SJ (+ lampiran rincian warna jika ada) untuk mengisi No. SJ & Qty otomatis.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            className="btn btn-secondary btn-icon"
            onClick={onClose}
            disabled={scanning}
            aria-label="Tutup"
          >
            <X size={16} />
          </button>
        </div>

        {/* Scrollable Body */}
        <div style={{ padding: '16px 18px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {/* Hidden Inputs */}
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={handleFilesSelected}
            style={{ display: 'none' }}
          />
          <input
            ref={galleryInputRef}
            type="file"
            accept="image/*"
            multiple
            onChange={handleFilesSelected}
            style={{ display: 'none' }}
          />

          {/* Step 1: Photo Capture & Thumbnails */}
          <div
            style={{
              padding: '12px 14px',
              borderRadius: '10px',
              background: 'var(--bg-card-subtle)',
              border: '1px dashed var(--border-strong)',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px'
            }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
              <div style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                1. Foto Surat Jalan ({photos.length}/5 halaman)
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ fontSize: '0.78rem', padding: '6px 12px', gap: '6px' }}
                  onClick={() => cameraInputRef.current?.click()}
                  disabled={scanning || photos.length >= 5}
                >
                  <Camera size={14} />
                  <span>{photos.length === 0 ? 'Ambil Foto Kamera' : '+ Foto Halaman Lain'}</span>
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ fontSize: '0.78rem', padding: '6px 12px', gap: '6px' }}
                  onClick={() => galleryInputRef.current?.click()}
                  disabled={scanning || photos.length >= 5}
                >
                  <Upload size={14} />
                  <span>Pilih dari Galeri</span>
                </button>
              </div>
            </div>

            {photos.length > 0 ? (
              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                {photos.map((p, idx) => (
                  <div
                    key={p.id}
                    style={{
                      position: 'relative',
                      width: '108px',
                      height: '108px',
                      borderRadius: '8px',
                      overflow: 'hidden',
                      border: '1.5px solid var(--border-default)',
                      background: '#0f172a'
                    }}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={p.dataUrl}
                      alt={`Foto SJ ${idx + 1}`}
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    />
                    <span
                      style={{
                        position: 'absolute',
                        bottom: '4px',
                        left: '4px',
                        background: 'rgba(15,23,42,0.8)',
                        color: '#fff',
                        fontSize: '0.65rem',
                        fontWeight: 700,
                        padding: '1px 6px',
                        borderRadius: '4px'
                      }}
                    >
                      Hal {idx + 1}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleRemovePhoto(p.id)}
                      disabled={scanning}
                      title="Hapus foto"
                      style={{
                        position: 'absolute',
                        top: '4px',
                        right: '4px',
                        width: '22px',
                        height: '22px',
                        borderRadius: '999px',
                        border: 'none',
                        background: 'rgba(220,38,38,0.9)',
                        color: '#fff',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        cursor: 'pointer'
                      }}
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', lineHeight: 1.45 }}>
                Tips: Pastikan angka &amp; tulisan No. SJ / Warna / MO terbaca jelas. Jika SJ bertuliskan
                <strong> &ldquo;Rincian Terlampir&rdquo;</strong>, tambahkan juga foto lembar rincian warnanya sekaligus.
              </div>
            )}

            {photos.length > 0 && (
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleRunOcr}
                  disabled={scanning}
                  style={{
                    fontSize: '0.82rem',
                    padding: '8px 16px',
                    gap: '7px',
                    background: '#4f46e5',
                    borderColor: '#4f46e5',
                    color: '#ffffff'
                  }}
                >
                  {scanning ? <Loader2 size={15} className="spin" /> : <Sparkles size={15} />}
                  <span>
                    {scanning
                      ? 'Sedang Membaca Foto SJ...'
                      : scanResult
                      ? 'Scan Ulang Semua Foto'
                      : 'Baca Foto SJ dengan AI'}
                  </span>
                </button>
              </div>
            )}
          </div>

          {/* Error Banner */}
          {errorMsg && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: '8px',
                background: 'var(--status-rose-bg)',
                border: '1px solid var(--status-rose-border)',
                color: 'var(--status-rose)',
                fontSize: '0.8rem',
                display: 'flex',
                alignItems: 'center',
                gap: '8px'
              }}
            >
              <AlertTriangle size={16} style={{ flexShrink: 0 }} />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Step 2: OCR Preview & Review */}
          {scanResult && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {/* Warning if "Rincian Terlampir" detected */}
              {scanResult.has_attached_detail_note && (
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: '9px',
                    background: 'rgba(245, 158, 11, 0.12)',
                    border: '1px solid rgba(245, 158, 11, 0.4)',
                    color: '#b45309',
                    fontSize: '0.78rem',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '10px',
                    flexWrap: 'wrap'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: 1 }}>
                    <FileText size={16} style={{ flexShrink: 0 }} />
                    <span>
                      SJ ini bertuliskan <strong>&ldquo;Rincian Terlampir&rdquo;</strong>
                      {scanResult.total_colors ? ` (${scanResult.total_colors} warna)` : ''}. Tambahkan foto
                      lembar lampiran rinciannya lalu klik <strong>Scan Ulang</strong> agar semua warna otomatis terisi!
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ fontSize: '0.74rem', padding: '5px 10px', gap: '5px' }}
                    onClick={() => cameraInputRef.current?.click()}
                    disabled={photos.length >= 5}
                  >
                    <Plus size={13} />
                    <span>Foto Lampiran</span>
                  </button>
                </div>
              )}

              {/* Header Info Row (Editable No. SJ + SO) */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
                  gap: '10px',
                  padding: '10px 12px',
                  borderRadius: '10px',
                  background: 'var(--bg-card-subtle)',
                  border: '1px solid var(--border-default)'
                }}
              >
                <div>
                  <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '4px' }}>
                    No. Surat Jalan (Bisa Diedit)
                  </label>
                  <input
                    type="text"
                    value={editableSj}
                    onChange={(e) => setEditableSj(e.target.value)}
                    placeholder="Contoh: IPT/27/11/26"
                    style={{
                      width: '100%',
                      padding: '7px 10px',
                      borderRadius: '7px',
                      border: '1px solid var(--border-default)',
                      background: 'var(--bg-input)',
                      color: 'var(--text-primary)',
                      fontSize: '0.82rem',
                      fontWeight: 700
                    }}
                  />
                </div>
                <div>
                  <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '4px' }}>
                    Sales Order &amp; Info SJ Terdeteksi
                  </div>
                  <div style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                    {scanResult.resolved_sales_order || scanResult.sales_order || '—'}
                    {scanResult.tanggal_sj ? ` · Tgl ${scanResult.tanggal_sj}` : ''}
                  </div>
                  {scanResult.notes && (
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                      {scanResult.notes}
                    </div>
                  )}
                </div>
              </div>

              {/* Extracted Item Rows */}
              <div style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                2. Periksa Hasil Bacaan ({editableItems.length} baris · {validSelectedItems.length} siap diterapkan)
              </div>

              {editableItems.length === 0 ? (
                <div style={{ padding: '16px', textAlign: 'center', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                  Belum ada baris item yang terbaca. Pastikan foto jelas atau tambah halaman lampiran.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {editableItems.map((row) => {
                    const badge = CONFIDENCE_BADGE[row.confidence] || CONFIDENCE_BADGE.unmatched;
                    return (
                      <div
                        key={row.key}
                        style={{
                          padding: '10px 12px',
                          borderRadius: '10px',
                          border: `1px solid ${row.selected ? 'var(--border-default)' : 'var(--border-subtle)'}`,
                          background: row.selected ? 'var(--bg-card)' : 'var(--bg-card-subtle)',
                          opacity: row.selected ? 1 : 0.72,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '8px'
                        }}
                      >
                        {/* Top line: Checkbox + OCR text + Confidence Badge + Delete */}
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', flex: 1, minWidth: '180px' }}>
                            <input
                              type="checkbox"
                              checked={row.selected}
                              onChange={(e) => handleItemChange(row.key, 'selected', e.target.checked)}
                            />
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                                {row.artikel || 'Item SJ'} {row.warna ? `— ${row.warna}` : ''}
                              </div>
                              <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                                Terbaca: {row.rawText || '-'}
                              </div>
                            </div>
                          </label>

                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <span
                              style={{
                                fontSize: '0.68rem',
                                fontWeight: 700,
                                padding: '2px 8px',
                                borderRadius: '999px',
                                background: badge.bg,
                                color: badge.color,
                                border: `1px solid ${badge.border}`
                              }}
                              title={row.matchReason}
                            >
                              {badge.label}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleDeleteRow(row.key)}
                              title="Hapus baris"
                              style={{
                                background: 'transparent',
                                border: 'none',
                                color: 'var(--text-muted)',
                                cursor: 'pointer',
                                padding: '3px'
                              }}
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>

                        {/* Bottom line: SPK Selector + Qty Grade A + Qty Grade B */}
                        <div
                          style={{
                            display: 'grid',
                            gridTemplateColumns: targetOrderId ? '1fr 1fr' : 'minmax(180px, 2fr) 105px 105px',
                            gap: '8px',
                            alignItems: 'end'
                          }}
                        >
                          {!targetOrderId && (
                            <div>
                              <label style={{ display: 'block', fontSize: '0.68rem', color: 'var(--text-muted)', marginBottom: '3px' }}>
                                Target SPK / MO
                              </label>
                              <select
                                value={row.orderId}
                                onChange={(e) => handleItemChange(row.key, 'orderId', e.target.value)}
                                style={{
                                  width: '100%',
                                  padding: '6px 8px',
                                  borderRadius: '7px',
                                  border: `1px solid ${row.orderId ? 'var(--border-default)' : 'var(--status-rose)'}`,
                                  background: 'var(--bg-input)',
                                  color: 'var(--text-primary)',
                                  fontSize: '0.76rem',
                                  fontWeight: 600
                                }}
                              >
                                <option value="">-- Pilih SPK / MO --</option>
                                {candidates.map((c) => (
                                  <option key={c.id} value={String(c.id)}>
                                    {c.mo_name} · {c.product_name} (Target {c.qty_spk})
                                    {c.mo_state === 'done' ? ' [DONE]' : ''}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}

                          <div>
                            <label style={{ display: 'block', fontSize: '0.68rem', color: 'var(--text-muted)', marginBottom: '3px' }}>
                              Grade A (pcs)
                            </label>
                            <input
                              type="number"
                              min="0"
                              value={row.qtyGradeA}
                              onChange={(e) => handleItemChange(row.key, 'qtyGradeA', e.target.value)}
                              style={{
                                width: '100%',
                                padding: '6px 8px',
                                borderRadius: '7px',
                                border: '1px solid var(--border-default)',
                                background: 'var(--bg-input)',
                                color: 'var(--text-primary)',
                                fontSize: '0.82rem',
                                fontWeight: 700,
                                textAlign: 'right'
                              }}
                            />
                          </div>

                          <div>
                            <label style={{ display: 'block', fontSize: '0.68rem', color: 'var(--text-muted)', marginBottom: '3px' }}>
                              Grade B (pcs)
                            </label>
                            <input
                              type="number"
                              min="0"
                              value={row.qtyGradeB}
                              onChange={(e) => handleItemChange(row.key, 'qtyGradeB', e.target.value)}
                              style={{
                                width: '100%',
                                padding: '6px 8px',
                                borderRadius: '7px',
                                border: '1px solid var(--border-default)',
                                background: 'var(--bg-input)',
                                color: 'var(--text-primary)',
                                fontSize: '0.82rem',
                                fontWeight: 700,
                                textAlign: 'right'
                              }}
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div
          style={{
            padding: '12px 18px',
            borderTop: '1px solid var(--border-default)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '10px',
            flexWrap: 'wrap'
          }}
        >
          <span style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
            Foto SJ juga akan otomatis dilampirkan ke Chatter MO di Odoo saat Anda klik Simpan.
          </span>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onClose}
              disabled={scanning}
            >
              Batal
            </button>
            {scanResult && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleConfirmApply}
                disabled={scanning || validSelectedItems.length === 0}
                style={{ gap: '6px' }}
              >
                <CheckCircle2 size={15} />
                <span>Terapkan ke Form ({validSelectedItems.length})</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
