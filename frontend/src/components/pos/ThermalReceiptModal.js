'use client';

import { useState, useEffect } from 'react';
import { Printer, X, CheckCircle2 } from 'lucide-react';
import {
  formatIDR,
  formatDateTime,
  getSavedPaperWidth,
  savePaperWidth
} from '@/lib/posNavigation';

const METHOD_LABELS = {
  cash: 'TUNAI (CASH)',
  qris: 'QRIS',
  transfer: 'TRANSFER BANK',
  edc: 'EDC / KARTU'
};

export default function ThermalReceiptModal({ order, onClose, closeLabel = 'Transaksi Baru' }) {
  const [paperWidth, setPaperWidth] = useState('80mm');

  useEffect(() => {
    setPaperWidth(getSavedPaperWidth());
  }, []);

  if (!order) return null;

  function handleSelectWidth(w) {
    setPaperWidth(w);
    savePaperWidth(w);
  }

  function handlePrint() {
    window.print();
  }

  const outlet = order.outlet || {};
  const lines = order.lines || [];

  return (
    <div className="pos-modal-backdrop" onClick={onClose}>
      {/* Inject dynamic thermal @page width for both 58mm and 80mm printers */}
      <style>{`@media print { @page { size: ${paperWidth} auto; margin: 0; } }`}</style>

      <div
        className="pos-modal"
        style={{ maxWidth: 500 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="pos-modal-header">
          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <CheckCircle2 size={18} />
            Struk Pembayaran — {order.order_number}
          </span>
          <button
            type="button"
            onClick={onClose}
            style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer' }}
          >
            <X size={18} />
          </button>
        </div>

        <div className="pos-modal-body">
          {/* Thermal Paper Size Selector: 58mm & 80mm */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span style={{ fontSize: 12.5, fontWeight: 700, color: '#475569' }}>
              Ukuran Kertas Thermal:
            </span>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className={`pos-btn pos-btn-sm ${paperWidth === '58mm' ? 'pos-btn-primary' : ''}`}
                onClick={() => handleSelectWidth('58mm')}
              >
                58mm (Kecil)
              </button>
              <button
                type="button"
                className={`pos-btn pos-btn-sm ${paperWidth === '80mm' ? 'pos-btn-primary' : ''}`}
                onClick={() => handleSelectWidth('80mm')}
              >
                80mm (Standar)
              </button>
            </div>
          </div>

          {/* Printable Thermal Receipt Preview */}
          <div className="pos-receipt-preview-stage">
            <div
              id="pos-thermal-receipt-print"
              className={`pos-thermal-receipt ${paperWidth === '58mm' ? 'receipt-58mm' : 'receipt-80mm'}`}
            >
              <div className="pos-receipt-center">
                <div className="pos-receipt-title">
                  {outlet.receipt_header || outlet.name || 'TEXANSA POS'}
                </div>
                {outlet.address && <div>{outlet.address}</div>}
                {outlet.phone && <div>Telp: {outlet.phone}</div>}
              </div>

              <hr className="pos-receipt-hr" />

              <div className="pos-receipt-row">
                <span>No</span>
                <span>{order.order_number}</span>
              </div>
              <div className="pos-receipt-row">
                <span>Tgl</span>
                <span>{formatDateTime(order.created_at)}</span>
              </div>
              <div className="pos-receipt-row">
                <span>Kasir</span>
                <span>{order.cashier_name || '-'}</span>
              </div>
              {order.customer_name && order.customer_name !== 'Walk-in Customer' && (
                <div className="pos-receipt-row">
                  <span>Cust</span>
                  <span>{order.customer_name}</span>
                </div>
              )}

              <hr className="pos-receipt-hr" />

              {lines.map((line, idx) => (
                <div key={line.id || idx} className="pos-receipt-item">
                  <div className="pos-receipt-item-name">{line.product_name}</div>
                  <div className="pos-receipt-row">
                    <span>
                      {line.qty} {line.uom || 'pcs'} x {Number(line.unit_price || 0).toLocaleString('id-ID')}
                      {Number(line.discount_pct || 0) > 0 ? ` (-${line.discount_pct}%)` : ''}
                    </span>
                    <span>{Number(line.subtotal || 0).toLocaleString('id-ID')}</span>
                  </div>
                </div>
              ))}

              <hr className="pos-receipt-hr" />

              <div className="pos-receipt-row">
                <span>Subtotal</span>
                <span>{formatIDR(order.subtotal)}</span>
              </div>
              {Number(order.discount_total || 0) > 0 && (
                <div className="pos-receipt-row">
                  <span>Diskon</span>
                  <span>-{formatIDR(order.discount_total)}</span>
                </div>
              )}
              <div className="pos-receipt-row" style={{ fontWeight: 800, fontSize: '1.15em', marginTop: 3 }}>
                <span>TOTAL</span>
                <span>{formatIDR(order.grand_total)}</span>
              </div>

              <hr className="pos-receipt-hr" />

              <div className="pos-receipt-row">
                <span>Bayar ({METHOD_LABELS[order.payment_method] || order.payment_method})</span>
                <span>{formatIDR(order.amount_paid)}</span>
              </div>
              {order.payment_ref && (
                <div className="pos-receipt-row">
                  <span>Ref</span>
                  <span>{order.payment_ref}</span>
                </div>
              )}
              {order.payment_method === 'cash' && (
                <div className="pos-receipt-row" style={{ fontWeight: 700 }}>
                  <span>Kembalian</span>
                  <span>{formatIDR(order.change_amount)}</span>
                </div>
              )}

              <hr className="pos-receipt-hr" />

              <div className="pos-receipt-center" style={{ marginTop: 4 }}>
                <div>{outlet.receipt_footer || 'Terima kasih telah berbelanja!'}</div>
                <div style={{ marginTop: 3, fontSize: '0.85em' }}>*** Texansa POS ***</div>
              </div>
            </div>
          </div>
        </div>

        <div className="pos-modal-footer">
          <button type="button" className="pos-btn" onClick={onClose}>
            {closeLabel}
          </button>
          <button type="button" className="pos-btn pos-btn-teal" onClick={handlePrint}>
            <Printer size={16} />
            Cetak Struk ({paperWidth})
          </button>
        </div>
      </div>
    </div>
  );
}
