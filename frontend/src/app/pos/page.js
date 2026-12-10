'use client';

import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import {
  Search,
  ScanBarcode,
  ShoppingBag,
  User,
  Trash2,
  CreditCard,
  ArrowLeft,
  CheckCircle2,
  Delete,
  Banknote,
  QrCode,
  Building2,
  X,
  AlertTriangle
} from 'lucide-react';
import PosNavbar from '@/components/pos/PosNavbar';
import ThermalReceiptModal from '@/components/pos/ThermalReceiptModal';
import {
  getPosHref,
  formatIDR,
  getSavedOutletId,
  saveOutletId,
  playBeep
} from '@/lib/posNavigation';

const PAYMENT_METHODS = [
  { id: 'cash', label: 'Tunai (Cash)', icon: Banknote },
  { id: 'qris', label: 'QRIS', icon: QrCode },
  { id: 'transfer', label: 'Transfer Bank', icon: Building2 },
  { id: 'edc', label: 'EDC / Kartu', icon: CreditCard }
];

function computeLineTotals(line) {
  const gross = Number(line.qty || 0) * Number(line.unit_price || 0);
  const discAmt = gross * (Number(line.discount_pct || 0) / 100);
  return {
    gross: Math.round(gross),
    discAmt: Math.round(discAmt),
    subtotal: Math.round(gross - discAmt)
  };
}

export default function PosCashierPage() {
  const router = useRouter();

  // Session & Outlet state
  const [user, setUser] = useState(null);
  const [outlets, setOutlets] = useState([]);
  const [selectedOutletId, setSelectedOutletId] = useState(null);
  const [activeOutlet, setActiveOutlet] = useState(null);

  // Catalog & Shift state
  const [products, setProducts] = useState([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [refreshingCatalog, setRefreshingCatalog] = useState(false);
  const [activeShift, setActiveShift] = useState(null);

  // Search & Filter state
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('Semua');

  // Cart & Odoo Numpad state
  const [cart, setCart] = useState([]);
  const [selectedLineId, setSelectedLineId] = useState(null);
  const [numpadMode, setNumpadMode] = useState('qty'); // 'qty' | 'disc' | 'price'
  const [numpadBuffer, setNumpadBuffer] = useState('');

  // Customer & Notes
  const [customerName, setCustomerName] = useState('Walk-in Customer');
  const [customerPhone, setCustomerPhone] = useState('');
  const [orderNotes, setOrderNotes] = useState('');
  const [showCustomerModal, setShowCustomerModal] = useState(false);

  // Payment Screen Overlay
  const [showPayment, setShowPayment] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState('cash');
  const [amountPaidInput, setAmountPaidInput] = useState('');
  const [paymentRef, setPaymentRef] = useState('');
  const [submittingOrder, setSubmittingOrder] = useState(false);

  // Receipt Modal
  const [completedOrder, setCompletedOrder] = useState(null);

  // Shift Modal
  const [showShiftModal, setShowShiftModal] = useState(false);
  const [openingCashInput, setOpeningCashInput] = useState('0');
  const [countedCashInput, setCountedCashInput] = useState('0');
  const [shiftNotes, setShiftNotes] = useState('');
  const [savingShift, setSavingShift] = useState(false);

  // Toast
  const [toast, setToast] = useState(null);
  const toastTimerRef = useRef(null);
  const searchInputRef = useRef(null);

  // Barcode scanner buffer ref
  const scanBufferRef = useRef('');
  const scanLastTimeRef = useRef(0);

  const showToast = useCallback((message, type = 'info') => {
    setToast({ message, type });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 2800);
  }, []);

  // Load authenticated user + outlets
  useEffect(() => {
    let mounted = true;
    async function init() {
      try {
        const res = await fetch('/api/pos/auth/me');
        if (res.status === 401) {
          router.replace(getPosHref('/login'));
          return;
        }
        const data = await res.json();
        if (!mounted) return;
        setUser(data.user);
        setOutlets(data.outlets || []);

        const savedId = getSavedOutletId();
        let initialOutletId = data.user?.outlet_id || null;
        if (data.user?.role === 'pos_super_admin' && data.outlets?.length) {
          const validSaved = data.outlets.find((o) => Number(o.id) === Number(savedId));
          initialOutletId = validSaved ? validSaved.id : data.outlets[0].id;
        }
        if (initialOutletId) {
          setSelectedOutletId(initialOutletId);
          saveOutletId(initialOutletId);
        } else {
          setLoadingCatalog(false);
        }
      } catch {
        if (mounted) showToast('Gagal memuat sesi POS', 'error');
      }
    }
    init();
    return () => {
      mounted = false;
    };
  }, [router, showToast]);

  const loadCatalog = useCallback(
    async (outletId, forceRefresh = false) => {
      if (!outletId) return;
      if (forceRefresh) setRefreshingCatalog(true);
      else setLoadingCatalog(true);

      try {
        const qs = new URLSearchParams({ outlet_id: String(outletId) });
        if (forceRefresh) qs.set('refresh', '1');
        const res = await fetch(`/api/pos/catalog?${qs.toString()}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Gagal memuat katalog');
        setProducts(data.items || []);
        setActiveOutlet(data.outlet || null);
        if (forceRefresh) {
          showToast(`Katalog disinkronkan dari Odoo (${(data.items || []).length} produk tersedia)`, 'success');
        }
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        setLoadingCatalog(false);
        setRefreshingCatalog(false);
      }
    },
    [showToast]
  );

  const loadShift = useCallback(async (outletId) => {
    if (!outletId) return;
    try {
      const res = await fetch(`/api/pos/shifts?outlet_id=${outletId}`);
      const data = await res.json();
      if (res.ok) {
        setActiveShift(data.activeShift || null);
        if (data.activeShift?.liveSummary) {
          setCountedCashInput(String(Math.round(data.activeShift.liveSummary.expected_cash || 0)));
        }
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (!selectedOutletId) return;
    setCart([]);
    setSelectedLineId(null);
    setSelectedCategory('Semua');
    loadCatalog(selectedOutletId, false);
    loadShift(selectedOutletId);
  }, [selectedOutletId, loadCatalog, loadShift]);

  // Add product to cart
  const addProductToCart = useCallback(
    (product, playSound = false) => {
      setCart((prev) => {
        const existing = prev.find((l) => l.odoo_product_id === product.odoo_product_id);
        const currentQty = existing ? existing.qty : 0;
        const maxStock = Number(product.qty_available || 0);

        if (maxStock > 0 && currentQty + 1 > maxStock) {
          showToast(`Stok ${product.name} di cabang tersisa ${maxStock} ${product.uom || 'pcs'}`, 'error');
          if (playSound) playBeep('err');
          return prev;
        }

        if (playSound) playBeep('ok');
        setSelectedLineId(product.odoo_product_id);
        setNumpadBuffer('');

        if (existing) {
          return prev.map((l) =>
            l.odoo_product_id === product.odoo_product_id
              ? { ...l, qty: l.qty + 1 }
              : l
          );
        }
        return [
          ...prev,
          {
            odoo_product_id: product.odoo_product_id,
            sku: product.sku || '',
            barcode: product.barcode || '',
            product_name: product.name,
            uom: product.uom || 'pcs',
            qty: 1,
            unit_price: Number(product.price || 0),
            discount_pct: 0,
            max_stock: maxStock
          }
        ];
      });
    },
    [showToast]
  );

  // Barcode lookup helper
  const handleBarcodeLookup = useCallback(
    (rawCode) => {
      const code = String(rawCode || '').trim().toLowerCase();
      if (!code) return false;
      const found = products.find(
        (p) =>
          (p.barcode && p.barcode.toLowerCase() === code) ||
          (p.sku && p.sku.toLowerCase() === code)
      );
      if (found) {
        addProductToCart(found, true);
        showToast(`+1 ${found.name}`, 'success');
        return true;
      }
      playBeep('err');
      showToast(`Barcode/SKU "${rawCode}" tidak ada di stok cabang ini`, 'error');
      return false;
    },
    [products, addProductToCart, showToast]
  );

  // Global USB/Bluetooth HID Barcode Scanner Listener
  useEffect(() => {
    function onKeyDown(e) {
      if (showPayment || showCustomerModal || showShiftModal || completedOrder) return;
      const tag = (e.target?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;

      const now = Date.now();
      if (now - scanLastTimeRef.current > 100) {
        scanBufferRef.current = '';
      }
      scanLastTimeRef.current = now;

      if (e.key === 'Enter') {
        if (scanBufferRef.current.length >= 3) {
          e.preventDefault();
          const scanned = scanBufferRef.current;
          scanBufferRef.current = '';
          handleBarcodeLookup(scanned);
        }
        return;
      }

      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        scanBufferRef.current += e.key;
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showPayment, showCustomerModal, showShiftModal, completedOrder, handleBarcodeLookup]);

  // Categories derived from available branch catalog
  const categories = useMemo(() => {
    const set = new Set();
    for (const p of products) {
      set.add(p.category_name || 'Umum');
    }
    return ['Semua', ...[...set].sort((a, b) => a.localeCompare(b))];
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((p) => {
      if (selectedCategory !== 'Semua' && (p.category_name || 'Umum') !== selectedCategory) {
        return false;
      }
      if (!q) return true;
      return (
        (p.name || '').toLowerCase().includes(q) ||
        (p.sku || '').toLowerCase().includes(q) ||
        (p.barcode || '').toLowerCase().includes(q)
      );
    });
  }, [products, selectedCategory, searchQuery]);

  // Cart totals
  const cartSummary = useMemo(() => {
    let subtotal = 0;
    let discountTotal = 0;
    let totalItems = 0;
    for (const line of cart) {
      const t = computeLineTotals(line);
      subtotal += t.gross;
      discountTotal += t.discAmt;
      totalItems += Number(line.qty || 0);
    }
    return {
      subtotal,
      discountTotal,
      grandTotal: Math.max(0, subtotal - discountTotal),
      totalItems
    };
  }, [cart]);

  // Odoo Numpad handler
  function handleNumpadKey(key) {
    if (!selectedLineId) return;
    const line = cart.find((l) => l.odoo_product_id === selectedLineId);
    if (!line) return;

    if (key === 'BACKSPACE') {
      if (numpadBuffer.length > 1) {
        const nextBuf = numpadBuffer.slice(0, -1);
        setNumpadBuffer(nextBuf);
        applyNumpadValue(line, Number(nextBuf) || 0);
      } else if (numpadBuffer.length === 1) {
        setNumpadBuffer('');
        applyNumpadValue(line, numpadMode === 'qty' ? 0 : 0);
      } else if (numpadMode === 'qty') {
        // Pressing backspace on selected item with empty buffer removes it (Odoo behavior)
        setCart((prev) => {
          const next = prev.filter((l) => l.odoo_product_id !== selectedLineId);
          setSelectedLineId(next.length ? next[next.length - 1].odoo_product_id : null);
          return next;
        });
      } else {
        applyNumpadValue(line, 0);
      }
      return;
    }

    if (key === '+/-') {
      if (numpadMode === 'qty') {
        const nextQty = Math.max(0, line.qty - 1);
        if (nextQty === 0) {
          setCart((prev) => prev.filter((l) => l.odoo_product_id !== selectedLineId));
          setSelectedLineId(null);
        } else {
          applyNumpadValue(line, nextQty);
        }
      }
      return;
    }

    const nextBuf = numpadBuffer + key;
    const parsed = Number(nextBuf);
    if (Number.isNaN(parsed)) return;
    setNumpadBuffer(nextBuf);
    applyNumpadValue(line, parsed);
  }

  function applyNumpadValue(line, value) {
    setCart((prev) =>
      prev
        .map((l) => {
          if (l.odoo_product_id !== line.odoo_product_id) return l;
          if (numpadMode === 'qty') {
            if (l.max_stock > 0 && value > l.max_stock) {
              showToast(`Maksimal stok cabang: ${l.max_stock} ${l.uom}`, 'error');
              return { ...l, qty: l.max_stock };
            }
            return { ...l, qty: value };
          }
          if (numpadMode === 'disc') {
            return { ...l, discount_pct: Math.min(100, Math.max(0, value)) };
          }
          if (numpadMode === 'price') {
            return { ...l, unit_price: Math.max(0, value) };
          }
          return l;
        })
        .filter((l) => l.qty > 0 || numpadMode !== 'qty')
    );
  }

  function switchNumpadMode(mode) {
    setNumpadMode(mode);
    setNumpadBuffer('');
  }

  function openPaymentScreen() {
    if (cart.length === 0) return;
    setPaymentMethod('cash');
    setAmountPaidInput(String(cartSummary.grandTotal));
    setPaymentRef('');
    setShowPayment(true);
  }

  const paidAmountNum = Number(amountPaidInput || 0);
  const changeAmount =
    paymentMethod === 'cash' ? Math.max(0, paidAmountNum - cartSummary.grandTotal) : 0;
  const remainingDue =
    paymentMethod === 'cash' ? Math.max(0, cartSummary.grandTotal - paidAmountNum) : 0;

  async function handleValidatePayment() {
    if (submittingOrder) return;
    if (paymentMethod === 'cash' && paidAmountNum < cartSummary.grandTotal) {
      showToast('Nominal tunai masih kurang dari total belanja.', 'error');
      return;
    }

    setSubmittingOrder(true);
    try {
      const res = await fetch('/api/pos/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          outlet_id: selectedOutletId,
          shift_id: activeShift?.id || null,
          customer_name: customerName,
          customer_phone: customerPhone,
          notes: orderNotes,
          payment_method: paymentMethod,
          payment_ref: paymentRef,
          amount_paid: paymentMethod === 'cash' ? paidAmountNum : cartSummary.grandTotal,
          lines: cart
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal menyimpan transaksi');

      // Decrement local catalog qty immediately so cashier sees updated stock
      const soldMap = new Map(cart.map((l) => [l.odoo_product_id, l.qty]));
      setProducts((prev) =>
        prev
          .map((p) => {
            const sold = soldMap.get(p.odoo_product_id) || 0;
            if (!sold) return p;
            return { ...p, qty_available: Math.max(0, Number(p.qty_available || 0) - sold) };
          })
          .filter((p) => Number(p.qty_available || 0) > 0)
      );

      setShowPayment(false);
      setCart([]);
      setSelectedLineId(null);
      setCustomerName('Walk-in Customer');
      setCustomerPhone('');
      setOrderNotes('');
      setCompletedOrder(data.order);
      loadShift(selectedOutletId);
      showToast(`Order ${data.order.order_number} berhasil! Sinkronisasi Odoo berjalan di background.`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setSubmittingOrder(false);
    }
  }

  async function handleShiftSubmit(e) {
    e.preventDefault();
    setSavingShift(true);
    try {
      const payload = activeShift
        ? {
            action: 'close',
            outlet_id: selectedOutletId,
            shift_id: activeShift.id,
            counted_cash: Number(countedCashInput || 0),
            notes: shiftNotes
          }
        : {
            action: 'open',
            outlet_id: selectedOutletId,
            opening_cash: Number(openingCashInput || 0),
            notes: shiftNotes
          };

      const res = await fetch('/api/pos/shifts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal memproses shift');

      showToast(activeShift ? 'Shift kasir berhasil ditutup.' : 'Shift kasir dibuka!', 'success');
      setShowShiftModal(false);
      setShiftNotes('');
      loadShift(selectedOutletId);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setSavingShift(false);
    }
  }

  function handleSearchKeyDown(e) {
    if (e.key === 'Enter' && searchQuery.trim()) {
      e.preventDefault();
      const matched = handleBarcodeLookup(searchQuery);
      if (matched) {
        setSearchQuery('');
      }
    }
  }

  return (
    <div className="pos-app">
      <PosNavbar
        user={user}
        outlets={outlets}
        selectedOutletId={selectedOutletId}
        onOutletChange={(id) => setSelectedOutletId(id)}
        activeShift={activeShift}
        onShiftClick={() => setShowShiftModal(true)}
        onRefreshCatalog={() => loadCatalog(selectedOutletId, true)}
        refreshing={refreshingCatalog}
      />

      {/* Main Split-Screen Odoo POS Workspace */}
      <div className="pos-workspace">
        {/* LEFT PANE: Cart + Totals + Odoo Numpad */}
        <section className="pos-left-pane">
          {!activeShift && selectedOutletId && (
            <div className="pos-shift-alert">
              <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                <AlertTriangle size={15} />
                Shift kasir belum dibuka
              </span>
              <button
                type="button"
                className="pos-btn pos-btn-sm pos-btn-primary"
                onClick={() => setShowShiftModal(true)}
              >
                Buka Shift
              </button>
            </div>
          )}

          {/* Order Lines */}
          <div className="pos-cart-list">
            {cart.length === 0 ? (
              <div className="pos-cart-empty">
                <ShoppingBag size={42} strokeWidth={1.5} style={{ opacity: 0.4 }} />
                <div style={{ fontWeight: 700, fontSize: 15, color: '#475569' }}>
                  Keranjang Kosong
                </div>
                <div style={{ fontSize: 12.5 }}>
                  Klik produk di kanan atau scan barcode untuk memulai transaksi
                </div>
              </div>
            ) : (
              cart.map((line) => {
                const t = computeLineTotals(line);
                const selected = line.odoo_product_id === selectedLineId;
                return (
                  <div
                    key={line.odoo_product_id}
                    className={`pos-cart-line ${selected ? 'selected' : ''}`}
                    onClick={() => {
                      setSelectedLineId(line.odoo_product_id);
                      setNumpadBuffer('');
                    }}
                  >
                    <div className="pos-cart-line-top">
                      <span>{line.product_name}</span>
                      <span style={{ whiteSpace: 'nowrap' }}>{formatIDR(t.subtotal)}</span>
                    </div>
                    <div className="pos-cart-line-sub">
                      <span>
                        <strong>{line.qty}</strong> {line.uom} × {formatIDR(line.unit_price)}
                        {line.discount_pct > 0 && (
                          <span
                            className="pos-badge pos-badge-warn"
                            style={{ marginLeft: 6, padding: '1px 6px', fontSize: 10.5 }}
                          >
                            -{line.discount_pct}%
                          </span>
                        )}
                      </span>
                      {line.sku && <span style={{ fontSize: 11 }}>{line.sku}</span>}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Totals */}
          <div className="pos-cart-summary">
            <div className="pos-summary-row">
              <span>Item ({cartSummary.totalItems})</span>
              <span>{formatIDR(cartSummary.subtotal)}</span>
            </div>
            {cartSummary.discountTotal > 0 && (
              <div className="pos-summary-row" style={{ color: '#B45309' }}>
                <span>Diskon</span>
                <span>-{formatIDR(cartSummary.discountTotal)}</span>
              </div>
            )}
            <div className="pos-summary-total">
              <span>Total</span>
              <span style={{ color: '#016368' }}>{formatIDR(cartSummary.grandTotal)}</span>
            </div>
          </div>

          {/* Customer / Clear Action Bar */}
          <div className="pos-action-bar">
            <button
              type="button"
              className="pos-action-btn"
              onClick={() => setShowCustomerModal(true)}
            >
              <User size={15} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {customerName}
              </span>
            </button>
            <button
              type="button"
              className="pos-action-btn"
              onClick={() => {
                setCart([]);
                setSelectedLineId(null);
                setNumpadBuffer('');
              }}
              disabled={cart.length === 0}
              title="Kosongkan Keranjang"
              style={{ color: '#B91C1C' }}
            >
              <Trash2 size={15} />
              <span>Batal</span>
            </button>
          </div>

          {/* Odoo Numpad + Payment Button */}
          <div className="pos-pad-container">
            <button
              type="button"
              className="pos-pay-cta"
              disabled={cart.length === 0}
              onClick={openPaymentScreen}
            >
              <CreditCard size={24} />
              <span>Payment</span>
              <span style={{ fontSize: 12, fontWeight: 600, opacity: 0.9 }}>
                {formatIDR(cartSummary.grandTotal)}
              </span>
            </button>

            <div className="pos-numpad">
              {['1', '2', '3'].map((k) => (
                <button key={k} type="button" className="pos-key" onClick={() => handleNumpadKey(k)}>
                  {k}
                </button>
              ))}
              <button
                type="button"
                className={`pos-key pos-key-mode ${numpadMode === 'qty' ? 'active' : ''}`}
                onClick={() => switchNumpadMode('qty')}
              >
                Qty
              </button>

              {['4', '5', '6'].map((k) => (
                <button key={k} type="button" className="pos-key" onClick={() => handleNumpadKey(k)}>
                  {k}
                </button>
              ))}
              <button
                type="button"
                className={`pos-key pos-key-mode ${numpadMode === 'disc' ? 'active' : ''}`}
                onClick={() => switchNumpadMode('disc')}
              >
                % Disc
              </button>

              {['7', '8', '9'].map((k) => (
                <button key={k} type="button" className="pos-key" onClick={() => handleNumpadKey(k)}>
                  {k}
                </button>
              ))}
              <button
                type="button"
                className={`pos-key pos-key-mode ${numpadMode === 'price' ? 'active' : ''}`}
                onClick={() => switchNumpadMode('price')}
              >
                Price
              </button>

              <button type="button" className="pos-key" onClick={() => handleNumpadKey('+/-')}>
                +/-
              </button>
              <button type="button" className="pos-key" onClick={() => handleNumpadKey('0')}>
                0
              </button>
              <button type="button" className="pos-key" onClick={() => handleNumpadKey('.')}>
                .
              </button>
              <button
                type="button"
                className="pos-key"
                style={{ color: '#B91C1C' }}
                onClick={() => handleNumpadKey('BACKSPACE')}
                title="Hapus"
              >
                <Delete size={18} />
              </button>
            </div>
          </div>
        </section>

        {/* RIGHT PANE: Search/Barcode + Categories + Product Grid */}
        <section className="pos-right-pane">
          <div className="pos-catalog-header">
            <div className="pos-search-row">
              <div className="pos-search-box">
                <Search size={16} className="pos-search-icon" />
                <input
                  ref={searchInputRef}
                  type="text"
                  className="pos-search-input"
                  placeholder="Cari nama produk, SKU, atau scan barcode lalu tekan Enter..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={handleSearchKeyDown}
                />
              </div>
              <div
                className="pos-badge pos-badge-purple"
                style={{ padding: '7px 11px', fontSize: 12 }}
                title="Scanner USB/Bluetooth aktif otomatis kapan saja"
              >
                <ScanBarcode size={15} />
                <span>{filteredProducts.length} SKU</span>
              </div>
            </div>

            <div className="pos-categories">
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  className={`pos-cat-pill ${selectedCategory === cat ? 'active' : ''}`}
                  onClick={() => setSelectedCategory(cat)}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {loadingCatalog ? (
            <div className="pos-cart-empty">
              <div style={{ fontWeight: 700, color: '#475569' }}>
                Memuat stok & harga cabang dari Odoo...
              </div>
            </div>
          ) : filteredProducts.length === 0 ? (
            <div className="pos-cart-empty">
              <ShoppingBag size={44} strokeWidth={1.4} style={{ opacity: 0.35 }} />
              <div style={{ fontWeight: 700, fontSize: 15, color: '#334155' }}>
                {products.length === 0
                  ? 'Belum ada produk berstok di gudang cabang ini'
                  : 'Produk tidak ditemukan'}
              </div>
              <div style={{ fontSize: 13, maxWidth: 420 }}>
                {products.length === 0
                  ? `Hanya produk yang sudah tersedia di lokasi stok ${activeOutlet?.name || 'cabang ini'} yang muncul di POS. Silakan terima barang di menu Terima & Stok atau klik Sync Odoo.`
                  : 'Coba kata kunci atau kategori lain.'}
              </div>
            </div>
          ) : (
            <div className="pos-product-grid">
              {filteredProducts.map((prod) => {
                const qty = Number(prod.qty_available || 0);
                const initials = (prod.name || 'TX').slice(0, 2).toUpperCase();
                return (
                  <button
                    key={prod.odoo_product_id}
                    type="button"
                    className="pos-product-card"
                    onClick={() => addProductToCart(prod, false)}
                  >
                    <div className="pos-product-thumb">
                      {prod.image_base64 ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={prod.image_base64} alt={prod.name} />
                      ) : (
                        <span className="pos-product-initials">{initials}</span>
                      )}
                      <span className={`pos-stock-badge ${qty <= 3 ? 'low' : ''}`}>
                        {qty} {prod.uom || 'pcs'}
                      </span>
                      <span className="pos-price-tag">{formatIDR(prod.price)}</span>
                    </div>
                    <div className="pos-product-info">
                      <div className="pos-product-name" title={prod.name}>
                        {prod.name}
                      </div>
                      <div className="pos-product-sku">{prod.sku || prod.barcode || '-'}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* ODOO PAYMENT SCREEN OVERLAY */}
      {showPayment && (
        <div className="pos-payment-screen">
          <div className="pos-payment-topbar">
            <button
              type="button"
              className="pos-btn"
              onClick={() => setShowPayment(false)}
              disabled={submittingOrder}
            >
              <ArrowLeft size={16} />
              Kembali ke Kasir
            </button>
            <div style={{ fontWeight: 800, fontSize: 17 }}>Pembayaran — {activeOutlet?.name}</div>
            <button
              type="button"
              className="pos-btn pos-btn-teal"
              style={{ padding: '10px 22px', fontSize: 14 }}
              disabled={submittingOrder || (paymentMethod === 'cash' && remainingDue > 0)}
              onClick={handleValidatePayment}
            >
              <CheckCircle2 size={17} />
              {submittingOrder ? 'Memproses...' : 'Validate & Cetak Struk'}
            </button>
          </div>

          <div className="pos-payment-body">
            {/* Left: Payment Methods */}
            <div className="pos-method-list">
              <div style={{ fontSize: 12.5, fontWeight: 700, color: '#64748B', marginBottom: 2 }}>
                PILIH METODE PEMBAYARAN
              </div>
              {PAYMENT_METHODS.map((m) => {
                const Icon = m.icon;
                return (
                  <button
                    key={m.id}
                    type="button"
                    className={`pos-method-btn ${paymentMethod === m.id ? 'active' : ''}`}
                    onClick={() => {
                      setPaymentMethod(m.id);
                      if (m.id !== 'cash') {
                        setAmountPaidInput(String(cartSummary.grandTotal));
                      }
                    }}
                  >
                    <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <Icon size={20} />
                      {m.label}
                    </span>
                    {paymentMethod === m.id && <CheckCircle2 size={18} />}
                  </button>
                );
              })}

              <div className="pos-card" style={{ marginTop: 8 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#64748B', marginBottom: 8 }}>
                  RINGKASAN ORDER
                </div>
                <div className="pos-summary-row">
                  <span>Pelanggan</span>
                  <strong>{customerName}</strong>
                </div>
                <div className="pos-summary-row">
                  <span>Total Item</span>
                  <strong>{cartSummary.totalItems} item</strong>
                </div>
                {cartSummary.discountTotal > 0 && (
                  <div className="pos-summary-row" style={{ color: '#B45309' }}>
                    <span>Diskon</span>
                    <strong>-{formatIDR(cartSummary.discountTotal)}</strong>
                  </div>
                )}
                <div className="pos-summary-row" style={{ fontSize: 15, color: '#0F172A', marginTop: 6 }}>
                  <strong>Total Tagihan</strong>
                  <strong>{formatIDR(cartSummary.grandTotal)}</strong>
                </div>
              </div>
            </div>

            {/* Right: Tendered Amount & Change */}
            <div className="pos-payment-card">
              <div className="pos-amount-display">
                <div style={{ fontSize: 12.5, fontWeight: 700, color: '#64748B' }}>
                  TOTAL YANG HARUS DIBAYAR
                </div>
                <div className="pos-amount-big">{formatIDR(cartSummary.grandTotal)}</div>
              </div>

              {paymentMethod === 'cash' ? (
                <>
                  <div>
                    <label className="pos-label">Nominal Uang Diterima (Rp)</label>
                    <input
                      type="number"
                      className="pos-input"
                      style={{ fontSize: 22, fontWeight: 800, textAlign: 'right', padding: '12px 14px' }}
                      value={amountPaidInput}
                      onChange={(e) => setAmountPaidInput(e.target.value)}
                      min={0}
                      autoFocus
                    />
                  </div>

                  <div className="pos-quick-cash">
                    <button
                      type="button"
                      className="pos-btn"
                      onClick={() => setAmountPaidInput(String(cartSummary.grandTotal))}
                    >
                      Uang Pas
                    </button>
                    <button
                      type="button"
                      className="pos-btn"
                      onClick={() => setAmountPaidInput('50000')}
                    >
                      Rp 50.000
                    </button>
                    <button
                      type="button"
                      className="pos-btn"
                      onClick={() => setAmountPaidInput('100000')}
                    >
                      Rp 100.000
                    </button>
                    <button
                      type="button"
                      className="pos-btn"
                      onClick={() => setAmountPaidInput(String((Number(amountPaidInput) || 0) + 10000))}
                    >
                      +Rp 10.000
                    </button>
                    <button
                      type="button"
                      className="pos-btn"
                      onClick={() => setAmountPaidInput(String((Number(amountPaidInput) || 0) + 20000))}
                    >
                      +Rp 20.000
                    </button>
                    <button
                      type="button"
                      className="pos-btn"
                      onClick={() => setAmountPaidInput(String((Number(amountPaidInput) || 0) + 50000))}
                    >
                      +Rp 50.000
                    </button>
                  </div>

                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '1fr 1fr',
                      gap: 12,
                      padding: 14,
                      borderRadius: 10,
                      background: remainingDue > 0 ? '#FEF2F2' : '#ECFDF5',
                      border: `1px solid ${remainingDue > 0 ? '#FECACA' : '#A7F3D0'}`
                    }}
                  >
                    <div>
                      <div style={{ fontSize: 12, fontWeight: 600, color: '#64748B' }}>
                        Kurang Bayar
                      </div>
                      <div
                        style={{
                          fontSize: 20,
                          fontWeight: 800,
                          color: remainingDue > 0 ? '#B91C1C' : '#64748B'
                        }}
                      >
                        {formatIDR(remainingDue)}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontSize: 12, fontWeight: 600, color: '#64748B' }}>
                        Kembalian
                      </div>
                      <div style={{ fontSize: 22, fontWeight: 800, color: '#15803D' }}>
                        {formatIDR(changeAmount)}
                      </div>
                    </div>
                  </div>
                </>
              ) : (
                <div>
                  <label className="pos-label">
                    Nomor Referensi / Approval Code ({paymentMethod.toUpperCase()}) — Opsional
                  </label>
                  <input
                    type="text"
                    className="pos-input"
                    placeholder="Contoh: QRIS-98231 / Ref BCA"
                    value={paymentRef}
                    onChange={(e) => setPaymentRef(e.target.value)}
                    autoFocus
                  />
                  <div style={{ marginTop: 10, fontSize: 12.5, color: '#475569' }}>
                    Nominal pembayaran otomatis pas sebesar <strong>{formatIDR(cartSummary.grandTotal)}</strong> dan akan dicatat ke Bank Journal Odoo KSS Retail Store.
                  </div>
                </div>
              )}

              <button
                type="button"
                className="pos-btn pos-btn-teal"
                style={{ height: 48, fontSize: 16, marginTop: 'auto' }}
                disabled={submittingOrder || (paymentMethod === 'cash' && remainingDue > 0)}
                onClick={handleValidatePayment}
              >
                <CheckCircle2 size={20} />
                {submittingOrder ? 'Menyimpan & Sync ke Odoo...' : 'Validate & Cetak Struk'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CUSTOMER & NOTES MODAL */}
      {showCustomerModal && (
        <div className="pos-modal-backdrop" onClick={() => setShowCustomerModal(false)}>
          <div className="pos-modal" onClick={(e) => e.stopPropagation()}>
            <div className="pos-modal-header">
              <span>Pelanggan & Catatan Order</span>
              <button
                type="button"
                onClick={() => setShowCustomerModal(false)}
                style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer' }}
              >
                <X size={18} />
              </button>
            </div>
            <div className="pos-modal-body">
              <div>
                <label className="pos-label">Nama Pelanggan</label>
                <input
                  type="text"
                  className="pos-input"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="Walk-in Customer"
                />
              </div>
              <div>
                <label className="pos-label">No. HP / WhatsApp (Opsional)</label>
                <input
                  type="text"
                  className="pos-input"
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  placeholder="08..."
                />
              </div>
              <div>
                <label className="pos-label">Catatan Transaksi (Opsional)</label>
                <textarea
                  className="pos-textarea"
                  rows={2}
                  value={orderNotes}
                  onChange={(e) => setOrderNotes(e.target.value)}
                  placeholder="Catatan tambahan..."
                />
              </div>
            </div>
            <div className="pos-modal-footer">
              <button
                type="button"
                className="pos-btn"
                onClick={() => {
                  setCustomerName('Walk-in Customer');
                  setCustomerPhone('');
                  setOrderNotes('');
                }}
              >
                Reset Walk-in
              </button>
              <button
                type="button"
                className="pos-btn pos-btn-primary"
                onClick={() => setShowCustomerModal(false)}
              >
                Simpan
              </button>
            </div>
          </div>
        </div>
      )}

      {/* OPEN / CLOSE SHIFT MODAL */}
      {showShiftModal && (
        <div className="pos-modal-backdrop" onClick={() => setShowShiftModal(false)}>
          <div className="pos-modal" onClick={(e) => e.stopPropagation()}>
            <div className="pos-modal-header">
              <span>{activeShift ? 'Tutup Shift Kasir' : 'Buka Shift Kasir'}</span>
              <button
                type="button"
                onClick={() => setShowShiftModal(false)}
                style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer' }}
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleShiftSubmit}>
              <div className="pos-modal-body">
                {activeShift ? (
                  <>
                    <div className="pos-card" style={{ background: '#F8FAFC' }}>
                      <div className="pos-summary-row">
                        <span>Kasir Pembuka</span>
                        <strong>{activeShift.user_name}</strong>
                      </div>
                      <div className="pos-summary-row">
                        <span>Modal Kas Awal</span>
                        <strong>{formatIDR(activeShift.opening_cash)}</strong>
                      </div>
                      <div className="pos-summary-row">
                        <span>Total Transaksi</span>
                        <strong>{activeShift.liveSummary?.order_count || 0} order</strong>
                      </div>
                      <div className="pos-summary-row">
                        <span>Penjualan Tunai (Cash)</span>
                        <strong>{formatIDR(activeShift.liveSummary?.by_method?.cash || 0)}</strong>
                      </div>
                      <div className="pos-summary-row">
                        <span>QRIS / Transfer / EDC</span>
                        <strong>
                          {formatIDR(
                            (activeShift.liveSummary?.by_method?.qris || 0) +
                              (activeShift.liveSummary?.by_method?.transfer || 0) +
                              (activeShift.liveSummary?.by_method?.edc || 0)
                          )}
                        </strong>
                      </div>
                      <div
                        className="pos-summary-row"
                        style={{ fontSize: 15, color: '#0F172A', marginTop: 6, paddingTop: 6, borderTop: '1px solid #E2E8F0' }}
                      >
                        <strong>Kas Laci Seharusnya</strong>
                        <strong>{formatIDR(activeShift.liveSummary?.expected_cash || 0)}</strong>
                      </div>
                    </div>

                    <div>
                      <label className="pos-label">Uang Tunai Fisik di Laci (Rp)</label>
                      <input
                        type="number"
                        className="pos-input"
                        value={countedCashInput}
                        onChange={(e) => setCountedCashInput(e.target.value)}
                        required
                      />
                      <div style={{ fontSize: 12, marginTop: 4, color: '#475569' }}>
                        Selisih:{' '}
                        <strong>
                          {formatIDR(
                            Number(countedCashInput || 0) -
                              Number(activeShift.liveSummary?.expected_cash || 0)
                          )}
                        </strong>
                      </div>
                    </div>
                  </>
                ) : (
                  <div>
                    <label className="pos-label">Modal Kas Awal Laci (Rp)</label>
                    <input
                      type="number"
                      className="pos-input"
                      value={openingCashInput}
                      onChange={(e) => setOpeningCashInput(e.target.value)}
                      min={0}
                      required
                      autoFocus
                    />
                  </div>
                )}

                <div>
                  <label className="pos-label">Catatan Shift (Opsional)</label>
                  <input
                    type="text"
                    className="pos-input"
                    value={shiftNotes}
                    onChange={(e) => setShiftNotes(e.target.value)}
                    placeholder="Contoh: Shift Pagi"
                  />
                </div>
              </div>
              <div className="pos-modal-footer">
                <button type="button" className="pos-btn" onClick={() => setShowShiftModal(false)}>
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingShift}
                  className={`pos-btn ${activeShift ? 'pos-btn-danger' : 'pos-btn-teal'}`}
                >
                  {savingShift ? 'Menyimpan...' : activeShift ? 'Tutup Shift' : 'Buka Shift'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* THERMAL RECEIPT MODAL (58mm & 80mm) */}
      <ThermalReceiptModal
        order={completedOrder}
        onClose={() => setCompletedOrder(null)}
        closeLabel="Transaksi Baru"
      />

      {toast && (
        <div className={`pos-toast ${toast.type}`}>
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  );
}
