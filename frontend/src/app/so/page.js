'use client';

import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import Link from 'next/link';
import {
  ClipboardList,
  Search,
  Save,
  CheckCircle2,
  AlertTriangle,
  Trash2,
  Edit3,
  Check,
  X,
  BarChart3,
  FileSpreadsheet,
  RefreshCw,
  UploadCloud,
  User,
  Warehouse,
  ChevronLeft,
  ChevronRight,
  Minus,
  Plus,
  WifiOff,
  Clock
} from 'lucide-react';
import ThemeToggle from '@/components/ThemeToggle';
import {
  DEFAULT_SO_LOT,
  QUICK_SO_LOTS,
  SO_FABRIC_UOMS,
  SO_COUNTERS,
  SO_WAREHOUSES,
  SO_WAREHOUSE_BY_CODE,
  SO_SHEETS,
  SO_SHEET_BY_KEY
} from '@/lib/services/stockOpname/stockOpnameConfig';
import './so.css';

function formatNum(val) {
  const n = Number(val || 0);
  if (!Number.isFinite(n)) return '0';
  return new Intl.NumberFormat('id-ID', { maximumFractionDigits: 3 }).format(n);
}

/**
 * Parse single qty or comma-separated multi-roll qty (decimal uses dot '.').
 * Example: "80.19, 75.5, 82" -> { valid: true, rolls: [80.19, 75.5, 82], total: 237.69 }
 */
function parseMultiRollQty(raw) {
  const text = String(raw || '').trim();
  if (!text) return { valid: false, empty: true, rolls: [], total: 0, invalidTokens: [] };

  const parts = text
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p !== '');

  if (parts.length === 0) {
    return { valid: false, empty: true, rolls: [], total: 0, invalidTokens: [] };
  }

  const rolls = [];
  const invalidTokens = [];

  for (const part of parts) {
    if (!/^\d+(\.\d+)?$/.test(part)) {
      invalidTokens.push(part);
      continue;
    }
    const n = Number(part);
    if (!Number.isFinite(n) || n < 0) {
      invalidTokens.push(part);
      continue;
    }
    rolls.push(Math.round(n * 1000) / 1000);
  }

  const total = Math.round(rolls.reduce((s, n) => s + n, 0) * 1000) / 1000;
  return {
    valid: invalidTokens.length === 0 && rolls.length > 0,
    empty: false,
    rolls,
    total,
    invalidTokens
  };
}

function extractGradeBadge(displayName = '') {
  const upper = String(displayName).toUpperCase();
  if (upper.includes('GRADE A')) return 'Grade A';
  if (upper.includes('GRADE B')) return 'Grade B';
  if (upper.includes('GRADE C')) return 'Grade C';
  return '';
}

function formatTimeWib(iso) {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Jakarta'
  }).format(d);
}

const OFFLINE_QUEUE_KEY = 'kss_so_offline_queue_v1';
const CATALOG_STORAGE_PREFIX = 'kss_so_catalog_v1_';
const LOCAL_CATALOG_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

function readOfflineQueue() {
  try {
    const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function writeOfflineQueue(arr) {
  try {
    localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(arr || []));
  } catch {}
}

function readLocalCatalog(sheet) {
  try {
    const raw = localStorage.getItem(`${CATALOG_STORAGE_PREFIX}${sheet}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.items)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeLocalCatalog(sheet, items) {
  try {
    localStorage.setItem(
      `${CATALOG_STORAGE_PREFIX}${sheet}`,
      JSON.stringify({ ts: Date.now(), items })
    );
  } catch {}
}

function filterProductsLocally(items, query, limit = 40) {
  const tokens = String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return items.slice(0, limit);
  return items
    .filter((p) => {
      const hay = `${p.sku || ''} ${p.display_name || ''}`.toLowerCase();
      return tokens.every((t) => hay.includes(t));
    })
    .slice(0, limit);
}

function generateClientId() {
  return `so_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export default function StockOpnameInputPage() {
  const [counterName, setCounterName] = useState('');
  const [warehouseCode, setWarehouseCode] = useState('WHGB');
  const [activeSheet, setActiveSheet] = useState('KAIN');

  // Session settings modal state
  const [sessionModalOpen, setSessionModalOpen] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [draftWarehouse, setDraftWarehouse] = useState('WHGB');

  // Product selection vs manual mode
  const [isManual, setIsManual] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [products, setProducts] = useState([]);
  const [loadingProducts, setLoadingProducts] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState(null);

  // Manual & qty inputs
  const [manualName, setManualName] = useState('');
  const [manualUom, setManualUom] = useState('yard');
  const [selectedUom, setSelectedUom] = useState('yard');
  const [lotName, setLotName] = useState('');
  const [lotSuggestions, setLotSuggestions] = useState([]);
  const [loadingLots, setLoadingLots] = useState(false);
  const [qty, setQty] = useState('');
  const [areaNote, setAreaNote] = useState('');

  // Entries list, search & pagination
  const [entries, setEntries] = useState([]);
  const [loadingEntries, setLoadingEntries] = useState(false);
  const [onlyMine, setOnlyMine] = useState(false);
  const [historySearch, setHistorySearch] = useState('');
  const [historyPage, setHistoryPage] = useState(1);
  const HISTORY_PAGE_SIZE = 20;
  const [submitting, setSubmitting] = useState(false);
  const [syncingSheet, setSyncingSheet] = useState(false);
  const [sheetConnected, setSheetConnected] = useState(false);
  const [sheetViewUrl, setSheetViewUrl] = useState('');

  // Offline-first state
  const [isOnline, setIsOnline] = useState(true);
  const [offlineQueue, setOfflineQueue] = useState([]);
  const [flushingQueue, setFlushingQueue] = useState(false);
  const [usingOfflineCatalog, setUsingOfflineCatalog] = useState(false);
  const flushingRef = useRef(false);
  const submittingRef = useRef(false);
  const inFlightClientIdsRef = useRef(new Set());

  // Floating toast notification
  const [toast, setToast] = useState(null);
  const toastTimerRef = useRef(null);

  // Inline edit state
  const [editingId, setEditingId] = useState(null);
  const [editQty, setEditQty] = useState('');
  const [editNote, setEditNote] = useState('');

  const qtyInputRef = useRef(null);
  const sheetDef = SO_SHEET_BY_KEY[activeSheet] || SO_SHEETS[0];
  const activeWh = SO_WAREHOUSE_BY_CODE[warehouseCode] || SO_WAREHOUSES[0];
  const isFabricSheet = activeSheet === 'KAIN' || activeSheet === 'GREIGE';
  const activeUom =
    isManual || sheetDef.manualOnly
      ? manualUom
      : isFabricSheet
        ? selectedUom || selectedProduct?.uom || sheetDef.defaultUom
        : selectedProduct?.uom || sheetDef.defaultUom;
  const isRollMode =
    isFabricSheet ||
    ['yard', 'meter', 'roll', 'kg', 'm', 'yd'].includes(String(activeUom || '').toLowerCase());
  const isLotTrackedProduct = !isManual && !sheetDef.manualOnly && selectedProduct?.tracking === 'lot';
  const parsedQty = parseMultiRollQty(qty);

  const showToast = useCallback((text, type = 'success') => {
    setToast({ text, type });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
    }, 3600);
  }, []);

  const handleFullSyncSheet = async () => {
    setSyncingSheet(true);
    try {
      const res = await fetch('/api/stock-opname/recap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'full_sync_sheet' })
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || 'Gagal sinkronisasi ke Google Sheets.');
      showToast(
        `Sync Google Sheets berhasil: ${json.synced_entries} baris & ${json.synced_recaps} rekap (${json.sheets?.length || 10} tab)`,
        'success'
      );
      await loadEntries();
    } catch (err) {
      showToast(`Gagal sync ke Google Sheets: ${err.message}`, 'error');
    } finally {
      setSyncingSheet(false);
    }
  };

  // Restore saved counter name, warehouse & offline queue from localStorage + track online/offline
  useEffect(() => {
    try {
      setIsOnline(typeof navigator !== 'undefined' ? navigator.onLine !== false : true);
      setOfflineQueue(readOfflineQueue());

      const rawSavedName = localStorage.getItem('kss_so_counter_name') || '';
      const savedName = SO_COUNTERS.includes(rawSavedName) ? rawSavedName : '';
      const savedWh = localStorage.getItem('kss_so_warehouse') || 'WHGB';
      if (savedName) setCounterName(savedName);
      if (['WHGB', 'WHSX', 'WHRDM'].includes(savedWh)) {
        setWarehouseCode(savedWh);
      }
      // Open session modal automatically on mobile only if no official counter selected yet
      if (!savedName && typeof window !== 'undefined' && window.innerWidth < 768) {
        setDraftName('');
        setDraftWarehouse(['WHGB', 'WHSX', 'WHRDM'].includes(savedWh) ? savedWh : 'WHGB');
        setSessionModalOpen(true);
      }
    } catch {}
  }, []);

  const handleCounterInlineChange = (val) => {
    setCounterName(val);
    try {
      localStorage.setItem('kss_so_counter_name', val);
    } catch {}
  };

  const handleWarehouseInlineChange = (code) => {
    setWarehouseCode(code);
    try {
      localStorage.setItem('kss_so_warehouse', code);
    } catch {}
  };

  const openSessionModal = () => {
    setDraftName(counterName);
    setDraftWarehouse(warehouseCode);
    setSessionModalOpen(true);
  };

  const handleSaveSession = (e) => {
    e?.preventDefault?.();
    const clean = draftName.trim();
    if (!clean) {
      showToast('Nama petugas wajib diisi.', 'error');
      return;
    }
    setCounterName(clean);
    setWarehouseCode(draftWarehouse);
    try {
      localStorage.setItem('kss_so_counter_name', clean);
      localStorage.setItem('kss_so_warehouse', draftWarehouse);
    } catch {}
    setSessionModalOpen(false);
    showToast(`Sesi aktif: ${clean} • ${draftWarehouse}`, 'success');
  };

  // Switch sheet
  const handleSelectSheet = (key) => {
    const def = SO_SHEET_BY_KEY[key];
    setActiveSheet(key);
    setSelectedProduct(null);
    setSearchQuery('');
    setLotName('');
    setQty('');
    setManualName('');
    setManualUom(def?.defaultUom || 'pcs');
    setSelectedUom(def?.defaultUom || 'pcs');
    setIsManual(Boolean(def?.manualOnly));
  };

  // Stepper & quick-add helpers (for standard non-roll mode)
  const adjustNumericQty = (delta) => {
    const cur = Number(qty || 0);
    const next = Math.max(0, Math.round((Number.isFinite(cur) ? cur + delta : Math.max(0, delta)) * 1000) / 1000);
    setQty(next === 0 ? '' : String(next));
  };

  // Fetch existing Odoo lots in this warehouse whenever a lot-tracked product is selected
  useEffect(() => {
    if (!isLotTrackedProduct || !selectedProduct?.id) {
      setLotSuggestions([]);
      return;
    }
    let cancelled = false;
    setLoadingLots(true);
    fetch(`/api/stock-opname/lots?product_id=${selectedProduct.id}&warehouse=${encodeURIComponent(warehouseCode)}`, {
      cache: 'no-store'
    })
      .then((r) => r.json())
      .then((json) => {
        if (!cancelled && json.success) {
          setLotSuggestions(json.lots || []);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingLots(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isLotTrackedProduct, selectedProduct?.id, warehouseCode]);

  // Fetch products for current sheet + searchQuery (with localStorage offline cache for 9 main sheets!)
  useEffect(() => {
    if (sheetDef.manualOnly || isManual) {
      setProducts([]);
      setUsingOfflineCatalog(false);
      return;
    }

    let cancelled = false;

    // 1. For the 9 cacheable sheets (TESTING, GREIGE, 7 FG): instant local filter + background refresh
    if (!sheetDef.serverSearchOnly) {
      const cached = readLocalCatalog(activeSheet);
      if (cached && cached.items.length > 0) {
        setProducts(filterProductsLocally(cached.items, searchQuery, 40));
        setUsingOfflineCatalog(!isOnline);
        if (Date.now() - cached.ts < LOCAL_CATALOG_TTL_MS || !isOnline) {
          setLoadingProducts(false);
          return;
        }
      }

      if (!isOnline) {
        setUsingOfflineCatalog(true);
        setLoadingProducts(false);
        return;
      }

      setLoadingProducts(!cached);
      fetch(`/api/stock-opname/products?sheet=${encodeURIComponent(activeSheet)}&all=1`, { cache: 'no-store' })
        .then((r) => r.json())
        .then((json) => {
          if (!cancelled && json.success && Array.isArray(json.products)) {
            writeLocalCatalog(activeSheet, json.products);
            setProducts(filterProductsLocally(json.products, searchQuery, 40));
            setUsingOfflineCatalog(false);
          }
        })
        .catch(() => {
          if (!cancelled && cached?.items?.length) {
            setProducts(filterProductsLocally(cached.items, searchQuery, 40));
            setUsingOfflineCatalog(true);
          }
        })
        .finally(() => {
          if (!cancelled) setLoadingProducts(false);
        });

      return () => {
        cancelled = true;
      };
    }

    // 2. For large server-searched sheets (KAIN 30k, LAINNYA 22k): live search + fallback cache when offline
    if (!isOnline) {
      const fallback = readLocalCatalog(activeSheet);
      setProducts(fallback ? filterProductsLocally(fallback.items, searchQuery, 40) : []);
      setUsingOfflineCatalog(true);
      setLoadingProducts(false);
      return;
    }

    const timer = setTimeout(async () => {
      setLoadingProducts(true);
      try {
        const qs = new URLSearchParams({
          sheet: activeSheet,
          q: searchQuery.trim(),
          limit: '40'
        });
        const res = await fetch(`/api/stock-opname/products?${qs.toString()}`, { cache: 'no-store' });
        const json = await res.json();
        if (!cancelled && json.success) {
          const list = json.products || [];
          setProducts(list);
          setUsingOfflineCatalog(false);
          if (list.length > 0) writeLocalCatalog(activeSheet, list);
        }
      } catch {
        if (!cancelled) {
          const fallback = readLocalCatalog(activeSheet);
          if (fallback?.items?.length) {
            setProducts(filterProductsLocally(fallback.items, searchQuery, 40));
            setUsingOfflineCatalog(true);
          }
        }
      } finally {
        if (!cancelled) setLoadingProducts(false);
      }
    }, 280);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [activeSheet, searchQuery, isManual, sheetDef.manualOnly, sheetDef.serverSearchOnly, isOnline]);

  // Fetch recent entries for activeSheet & warehouseCode
  const loadEntries = useCallback(async () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return;
    }
    setLoadingEntries(true);
    try {
      const qs = new URLSearchParams({
        sheet: activeSheet,
        warehouse: warehouseCode,
        limit: '2000'
      });
      if (onlyMine && counterName.trim()) {
        qs.set('counter', counterName.trim());
      }
      const res = await fetch(`/api/stock-opname/entries?${qs.toString()}`, { cache: 'no-store' });
      const json = await res.json();
      if (json.success) {
        setEntries(json.entries || []);
        setSheetConnected(Boolean(json.sheet_connected));
        setSheetViewUrl(json.google_sheet_view_url || '');
      }
    } catch (err) {
      console.warn('Gagal memuat riwayat SO:', err);
    } finally {
      setLoadingEntries(false);
    }
  }, [activeSheet, warehouseCode, onlyMine, counterName]);

  useEffect(() => {
    loadEntries();
  }, [loadEntries]);

  // Background uploader for Offline Queue (with 10s timeout + idempotent client_id)
  const flushOfflineQueue = useCallback(
    async ({ silent = false } = {}) => {
      if (flushingRef.current) return { sent: 0, failed: 0 };
      const currentQueue = readOfflineQueue();
      if (currentQueue.length === 0) {
        setOfflineQueue([]);
        return { sent: 0, failed: 0 };
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        if (!silent) showToast('Masih offline — data tetap aman di antrian HP.', 'warning');
        return { sent: 0, failed: currentQueue.length };
      }

      flushingRef.current = true;
      setFlushingQueue(true);
      let sentCount = 0;
      let syncedSheetsCount = 0;
      let remaining = [...currentQueue];

      try {
        for (const item of currentQueue) {
          // NEVER resend an item that handleSubmit() is currently posting in-flight!
          if (inFlightClientIdsRef.current.has(item.client_id)) {
            continue;
          }
          inFlightClientIdsRef.current.add(item.client_id);
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 12000);
          try {
            const res = await fetch('/api/stock-opname/entries', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(item.payload),
              signal: controller.signal
            });
            clearTimeout(timer);
            const json = await res.json().catch(() => ({}));
            if (res.ok && json.success) {
              sentCount += 1;
              if (json.entry?.sheet_synced) syncedSheetsCount += 1;
              remaining = remaining.filter((q) => q.client_id !== item.client_id);
              writeOfflineQueue(remaining);
              setOfflineQueue(remaining);
            } else if (res.status >= 400 && res.status < 500) {
              // Validation error — drop invalid item so queue doesn't get stuck forever
              remaining = remaining.filter((q) => q.client_id !== item.client_id);
              writeOfflineQueue(remaining);
              setOfflineQueue(remaining);
            } else {
              break; // Server error — retry later
            }
          } catch {
            clearTimeout(timer);
            break; // Network error or timeout — stop flushing and keep remaining safely in queue
          } finally {
            inFlightClientIdsRef.current.delete(item.client_id);
          }
        }
      } finally {
        flushingRef.current = false;
        setFlushingQueue(false);
      }

      if (sentCount > 0) {
        await loadEntries();
        if (!silent) {
          if (syncedSheetsCount === sentCount) {
            showToast(
              `${sentCount} input antrian berhasil terkirim & masuk Google Sheets!`,
              'success'
            );
          } else {
            showToast(
              `${sentCount} input antrian terkirim ke server (${syncedSheetsCount}/${sentCount} masuk Sheets — klik Sync Sheets).`,
              'warning'
            );
          }
        }
      } else if (!silent && remaining.length > 0) {
        showToast(`Sinyal masih lemah (${remaining.length} input tetap aman di antrian HP).`, 'warning');
      }

      return { sent: sentCount, failed: remaining.length };
    },
    [loadEntries, showToast]
  );

  // Listen to browser online/offline events + periodic 25s retry while queue has pending items
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      const q = readOfflineQueue();
      if (q.length > 0) {
        flushOfflineQueue({ silent: false });
      } else {
        loadEntries();
      }
    };
    const handleOffline = () => {
      setIsOnline(false);
      showToast('Koneksi terputus — input tetap bisa lanjut & masuk antrian HP.', 'warning');
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    const interval = setInterval(() => {
      if (navigator.onLine !== false && readOfflineQueue().length > 0) {
        flushOfflineQueue({ silent: false });
      }
    }, 25000);

    // Flush any leftover offline items from previous session on load
    if (typeof navigator !== 'undefined' && navigator.onLine !== false && readOfflineQueue().length > 0) {
      flushOfflineQueue({ silent: false });
    }

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      clearInterval(interval);
    };
  }, [flushOfflineQueue, loadEntries, showToast]);

  const handleRemoveQueuedItem = (clientId) => {
    if (!window.confirm('Batalkan input yang masih menunggu sinyal ini?')) return;
    const next = readOfflineQueue().filter((q) => q.client_id !== clientId);
    writeOfflineQueue(next);
    setOfflineQueue(next);
    showToast('Antrian input dibatalkan.', 'warning');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submittingRef.current) return;

    if (!counterName.trim()) {
      openSessionModal();
      showToast('Isi Nama Petugas terlebih dahulu.', 'error');
      return;
    }

    const useManual = isManual || sheetDef.manualOnly;
    if (!useManual && !selectedProduct) {
      showToast('Pilih produk dari daftar pencarian (atau pindah ke Tulis Manual).', 'error');
      return;
    }
    if (useManual && !manualName.trim()) {
      showToast('Ketik Nama Produk & Varian pada kolom Tulis Manual.', 'error');
      return;
    }

    const parsed = parseMultiRollQty(qty);
    if (parsed.empty || !parsed.valid) {
      showToast(
        parsed.invalidTokens.length > 0
          ? `Format tidak valid: "${parsed.invalidTokens.join(', ')}" — pisah roll pakai (,) desimal pakai (.)`
          : 'Isi angka Qty yang valid.',
        'error'
      );
      return;
    }

    const finalRolls = parsed.rolls.length > 1 || isRollMode ? parsed.rolls : [];
    const rollSummaryText =
      finalRolls.length > 1
        ? `${finalRolls.length} roll: ${finalRolls.join(', ')}`
        : finalRolls.length === 1
          ? `1 roll: ${finalRolls[0]}`
          : '';
    const trimmedNote = areaNote.trim();
    const combinedAreaNote = rollSummaryText
      ? trimmedNote
        ? `${trimmedNote} | ${rollSummaryText}`
        : rollSummaryText
      : trimmedNote;

    const effectiveLotName = lotName.trim() || (isLotTrackedProduct ? DEFAULT_SO_LOT : '');
    const clientId = generateClientId();
    const rollLabel = finalRolls.length >= 1 ? ` (${finalRolls.length} roll)` : '';

    const payload = {
      client_id: clientId,
      sheet: activeSheet,
      warehouse_code: warehouseCode,
      counter_name: counterName.trim(),
      is_manual: useManual,
      odoo_product_id: useManual ? null : selectedProduct.id,
      sku: useManual ? 'MANUAL' : selectedProduct.sku || '',
      product_name: useManual ? manualName.trim() : selectedProduct.display_name,
      lot_name: effectiveLotName,
      qty: parsed.total,
      rolls: finalRolls,
      uom: activeUom,
      area_note: combinedAreaNote
    };

    // 1. Mark clientId in-flight FIRST so flushOfflineQueue NEVER sends a parallel duplicate!
    submittingRef.current = true;
    inFlightClientIdsRef.current.add(clientId);

    const queueItem = {
      client_id: clientId,
      created_at: new Date().toISOString(),
      payload
    };
    const nextQueue = [queueItem, ...readOfflineQueue()];
    writeOfflineQueue(nextQueue);
    setOfflineQueue(nextQueue);

    setQty('');
    setLotName('');
    if (useManual) setManualName('');

    // If explicitly offline, inform immediately and release locks
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      inFlightClientIdsRef.current.delete(clientId);
      submittingRef.current = false;
      showToast(
        `Disimpan di antrian HP (offline): ${formatNum(payload.qty)} ${payload.uom}${rollLabel} — otomatis terkirim saat ada sinyal.`,
        'warning'
      );
      return;
    }

    // 2. Online: try immediate upload with 12s timeout (fallback seamlessly to offline queue if slow/dropped!)
    setSubmitting(true);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const res = await fetch('/api/stock-opname/entries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      clearTimeout(timer);
      const json = await res.json();
      if (!res.ok || !json.success) {
        if (res.status >= 400 && res.status < 500) {
          // Validation error — remove from queue and show error
          const cleaned = readOfflineQueue().filter((q) => q.client_id !== clientId);
          writeOfflineQueue(cleaned);
          setOfflineQueue(cleaned);
          throw new Error(json.message || 'Gagal menyimpan input SO.');
        }
        throw new Error('SERVER_RETRY');
      }

      // Remove from local offline queue on success
      const cleaned = readOfflineQueue().filter((q) => q.client_id !== clientId);
      writeOfflineQueue(cleaned);
      setOfflineQueue(cleaned);

      const saved = json.entry;
      if (saved.sheet_synced) {
        showToast(
          `Berhasil tersimpan & masuk Google Sheets: ${formatNum(saved.qty)} ${saved.uom}${rollLabel}`,
          'success'
        );
      } else {
        showToast(
          `Tersimpan (${formatNum(saved.qty)} ${saved.uom}${rollLabel}), tapi belum masuk Google Sheets — klik Sync Sheets.`,
          'warning'
        );
      }

      await loadEntries();
    } catch (err) {
      clearTimeout(timer);
      if (err.name === 'AbortError' || err.message === 'SERVER_RETRY' || err.message?.includes('fetch')) {
        showToast(
          `Sinyal lemah/putus — ${formatNum(payload.qty)} ${payload.uom}${rollLabel} aman di antrian HP & otomatis terkirim saat ada sinyal.`,
          'warning'
        );
      } else {
        showToast(err.message, 'error');
      }
    } finally {
      inFlightClientIdsRef.current.delete(clientId);
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handleSaveEdit = async (entry) => {
    try {
      const id = entry.id;
      const isFabricEntry =
        entry.sheet === 'KAIN' ||
        entry.sheet === 'GREIGE' ||
        Number(entry.roll_count || 0) > 0 ||
        ['yard', 'meter', 'roll', 'kg', 'm', 'yd'].includes(String(entry.uom || '').toLowerCase());

      let nextQty = Number(editQty);
      let nextRolls;
      if (isFabricEntry || String(editQty).includes(',')) {
        const parsed = parseMultiRollQty(editQty);
        if (!parsed.valid) {
          throw new Error('Format angka/roll tidak valid. Pisah roll pakai (,) dan desimal pakai (.).');
        }
        nextQty = parsed.total;
        nextRolls = parsed.rolls;
      }

      const res = await fetch('/api/stock-opname/entries', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, qty: nextQty, rolls: nextRolls, area_note: editNote })
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message);
      setEditingId(null);
      showToast('Qty diubah — klik tombol Sync Sheets di atas agar Google Sheets ikut terupdate.', 'warning');
      await loadEntries();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const handleDeleteEntry = async (entry) => {
    if (!window.confirm(`Hapus input "${entry.product_name}" (${formatNum(entry.qty)} ${entry.uom})?`)) {
      return;
    }
    try {
      const res = await fetch(`/api/stock-opname/entries?id=${entry.id}`, { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message);
      showToast('Input dihapus — klik tombol Sync Sheets di atas agar Google Sheets ikut terupdate.', 'warning');
      await loadEntries();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const pendingForCurrentView = useMemo(() => {
    return offlineQueue
      .filter(
        (q) =>
          q.payload?.sheet === activeSheet &&
          q.payload?.warehouse_code === warehouseCode
      )
      .map((q) => ({
        id: q.client_id,
        client_id: q.client_id,
        pending_offline: true,
        sheet: q.payload.sheet,
        warehouse_code: q.payload.warehouse_code,
        counter_name: q.payload.counter_name,
        is_manual: Boolean(q.payload.is_manual),
        sku: q.payload.sku || '',
        product_name: q.payload.product_name,
        lot_name: q.payload.lot_name || '',
        qty: Number(q.payload.qty || 0),
        roll_count: Array.isArray(q.payload.rolls) ? q.payload.rolls.length : 0,
        uom: q.payload.uom || 'pcs',
        area_note: q.payload.area_note || '',
        sheet_synced: false,
        created_at: q.created_at
      }));
  }, [offlineQueue, activeSheet, warehouseCode]);

  const combinedEntries = useMemo(() => {
    const serverClientIds = new Set(entries.map((e) => e.client_id).filter(Boolean));
    const uniquePending = pendingForCurrentView.filter((p) => !serverClientIds.has(p.client_id));
    return [...uniquePending, ...entries];
  }, [pendingForCurrentView, entries]);

  const filteredEntries = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return combinedEntries;
    const tokens = q.split(/\s+/).filter(Boolean);
    return combinedEntries.filter((e) => {
      const hay = `${e.sku || ''} ${e.product_name || ''} ${e.counter_name || ''} ${e.lot_name || ''} ${e.area_note || ''}`.toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });
  }, [combinedEntries, historySearch]);

  const historyTotalPages = Math.max(1, Math.ceil(filteredEntries.length / HISTORY_PAGE_SIZE));
  const safeHistoryPage = Math.min(historyPage, historyTotalPages);
  const pagedEntries = useMemo(() => {
    const start = (safeHistoryPage - 1) * HISTORY_PAGE_SIZE;
    return filteredEntries.slice(start, start + HISTORY_PAGE_SIZE);
  }, [filteredEntries, safeHistoryPage]);

  useEffect(() => {
    setHistoryPage(1);
  }, [activeSheet, warehouseCode, onlyMine, historySearch]);

  const totalQtySheet = filteredEntries.reduce((sum, e) => sum + Number(e.qty || 0), 0);
  const totalRollsSheet = filteredEntries.reduce((sum, e) => sum + Number(e.roll_count || 0), 0);
  const selectedGrade = selectedProduct ? extractGradeBadge(selectedProduct.display_name) : '';

  return (
    <div className="so-viewport">
      <div className="so-shell">
        {/* 1. STICKY HEADER & MOBILE COMPACT SESSION BAR */}
        <header className="so-header">
          <div className="so-header-inner">
            <div className="so-header-top">
              <div className="so-brand">
                <div className="so-brand-icon">
                  <ClipboardList size={19} />
                </div>
                <div style={{ minWidth: 0 }}>
                  <h1 className="so-brand-title">Stock Opname</h1>
                  <div className="so-brand-sub">
                    <span>Multi-petugas</span>
                    <span>•</span>
                    {!isOnline ? (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: 'var(--so-amber)', fontWeight: 600 }}>
                        <WifiOff size={11} />
                        Offline (Antri di HP)
                      </span>
                    ) : (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: sheetConnected ? 'var(--so-green)' : 'var(--so-text-muted)' }}>
                        {sheetConnected && <span className="so-status-dot" />}
                        {sheetConnected ? 'Terhubung Sheets' : 'Online'}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="so-header-actions">
                <ThemeToggle />
                {offlineQueue.length > 0 && (
                  <button
                    type="button"
                    onClick={() => flushOfflineQueue({ silent: false })}
                    disabled={flushingQueue}
                    className="so-offline-pill"
                    title="Klik untuk kirim semua antrian offline sekarang"
                  >
                    <Clock size={13} className={flushingQueue ? 'so-spin' : ''} />
                    <span>{flushingQueue ? 'Mengirim...' : `${offlineQueue.length} antri`}</span>
                  </button>
                )}
                {sheetConnected && (
                  <button
                    type="button"
                    onClick={handleFullSyncSheet}
                    disabled={syncingSheet || !isOnline}
                    className="so-sync-btn"
                    title="Sync semua 11 tab & tab REKAP ke Google Sheets"
                  >
                    <UploadCloud size={14} className={syncingSheet ? 'so-spin' : ''} />
                    <span className="so-hide-xs">{syncingSheet ? 'Syncing...' : 'Sync Sheets'}</span>
                  </button>
                )}
                {sheetViewUrl && (
                  <a
                    href={sheetViewUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{
                      height: '36px',
                      width: '36px',
                      borderRadius: '11px',
                      border: '1px solid var(--status-emerald-border)',
                      background: 'var(--status-emerald-bg)',
                      color: 'var(--status-emerald)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      textDecoration: 'none'
                    }}
                    title="Buka Google Sheets"
                  >
                    <FileSpreadsheet size={16} />
                  </a>
                )}
                <Link href="/so/rekap" className="so-rekap-btn">
                  <BarChart3 size={14} />
                  <span>Rekap</span>
                </Link>
              </div>
            </div>

            {/* Compact Session Sub-Bar (Mobile Only) */}
            <div className="so-session-bar-mobile">
              <div className="so-session-info">
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                    fontWeight: 600,
                    color: counterName.trim() ? 'var(--so-text)' : 'var(--so-red)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap'
                  }}
                >
                  <User size={14} style={{ color: 'var(--so-text-muted)', flexShrink: 0 }} />
                  <span>{counterName.trim() || 'Pilih Petugas / Team'}</span>
                </span>
                <span style={{ color: 'var(--so-border-strong)' }}>•</span>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                    color: 'var(--so-text-2)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap'
                  }}
                >
                  <Warehouse size={14} style={{ color: 'var(--so-text-muted)', flexShrink: 0 }} />
                  <span>
                    {activeWh.code} ({activeWh.name.replace('Gudang ', '')})
                  </span>
                </span>
              </div>
              <button type="button" onClick={openSessionModal} className="so-session-change-btn">
                Ganti
              </button>
            </div>
          </div>
        </header>

        {/* MAIN CONTENT */}
        <main className="so-main">
          {/* Desktop Identity Card (tampilan biasa di desktop tetap utuh; di HP digantikan sub-bar + modal) */}
          <section className="so-card so-desktop-identity" style={{ padding: '14px 16px' }}>
            <div>
              <label style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '12px', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '6px' }}>
                <User size={13} />
                <span>Nama Petugas Penginput</span>
              </label>
              <select
                value={counterName}
                onChange={(e) => handleCounterInlineChange(e.target.value)}
                className="so-field-input"
                style={{
                  fontWeight: counterName ? 700 : 500,
                  borderColor: counterName.trim() ? undefined : 'var(--so-red)'
                }}
              >
                <option value="">-- Pilih Petugas / Team --</option>
                {SO_COUNTERS.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '12px', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '6px' }}>
                <Warehouse size={13} />
                <span>Pilih Gudang</span>
              </label>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px' }}>
                {SO_WAREHOUSES.map((w) => {
                  const active = warehouseCode === w.code;
                  return (
                    <button
                      key={w.code}
                      type="button"
                      onClick={() => handleWarehouseInlineChange(w.code)}
                      style={{
                        height: '44px',
                        padding: '4px 6px',
                        borderRadius: '10px',
                        border: active ? '1.5px solid var(--so-accent-bg)' : '1px solid var(--so-border-strong)',
                        background: active ? 'var(--so-accent-bg)' : 'var(--so-surface-subtle)',
                        color: active ? 'var(--so-accent-text)' : 'var(--so-text-2)',
                        fontWeight: active ? 700 : 600,
                        fontSize: '12.5px',
                        cursor: 'pointer',
                        textAlign: 'center',
                        lineHeight: 1.2
                      }}
                    >
                      <div>{w.code}</div>
                      <div style={{ fontSize: '10px', fontWeight: 500, opacity: 0.8 }}>
                        {w.name.replace('Gudang ', '')}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          {/* 2. SHEET PILLS (Horizontal Scroll di HP, Wrap rapi di Desktop) */}
          <section aria-label="Pilih Sheet Kelompok Produk">
            <div className="so-pills-header">
              <h2 className="so-pills-title">Sheet / Kelompok Produk ({SO_SHEETS.length})</h2>
              <span className="so-pills-hint">
                Geser
                <ChevronRight size={12} />
              </span>
            </div>
            <div className="so-pills-track">
              {SO_SHEETS.map((s) => {
                const active = activeSheet === s.key;
                return (
                  <button
                    key={s.key}
                    type="button"
                    onClick={() => handleSelectSheet(s.key)}
                    className={`so-pill${active ? ' active' : ''}`}
                  >
                    {s.label}
                  </button>
                );
              })}
            </div>
          </section>

          {/* 3. MAIN INPUT CARD */}
          <form onSubmit={handleSubmit} className="so-card">
            <div className="so-card-header">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '12px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, fontSize: '14px', fontWeight: 700, color: 'var(--so-text)' }}>
                  <span style={{ width: '7px', height: '7px', borderRadius: '999px', background: 'var(--so-accent-bg)', flexShrink: 0 }} />
                  <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    Input: {sheetDef.label}
                  </span>
                </div>
                <span
                  style={{
                    flexShrink: 0,
                    fontSize: '11px',
                    fontWeight: 700,
                    padding: '2px 8px',
                    borderRadius: '6px',
                    background: 'var(--bg-card-subtle)',
                    border: '1px solid var(--border-default)',
                    color: 'var(--text-secondary)'
                  }}
                >
                  {warehouseCode}
                </span>
              </div>

              {!sheetDef.manualOnly && (
                <div className="so-segment">
                  <button
                    type="button"
                    onClick={() => setIsManual(false)}
                    className={`so-segment-btn${!isManual ? ' active' : ''}`}
                  >
                    Cari Produk Odoo
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsManual(true);
                      setSelectedProduct(null);
                    }}
                    className={`so-segment-btn${isManual ? ' active' : ''}`}
                  >
                    Tulis Manual
                  </button>
                </div>
              )}
            </div>

            <div className="so-card-body">
              {/* MODE 1: CARI PRODUK ODOO */}
              {!isManual && !sheetDef.manualOnly ? (
                selectedProduct ? (
                  <div className="so-selected-card">
                    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '8px' }}>
                      <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: '4px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px' }}>
                          {selectedProduct.sku && (
                            <span style={{ padding: '2px 7px', borderRadius: '6px', fontSize: '10px', fontWeight: 700, background: 'var(--so-accent-bg)', color: 'var(--so-accent-text)' }}>
                              {selectedProduct.sku}
                            </span>
                          )}
                          {selectedGrade && (
                            <span style={{ padding: '2px 7px', borderRadius: '6px', fontSize: '10px', fontWeight: 600, background: 'var(--so-amber-bg)', color: 'var(--so-amber)', border: '1px solid var(--so-amber-border)' }}>
                              {selectedGrade}
                            </span>
                          )}
                          <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--so-text-muted)' }}>Terpilih</span>
                        </div>
                        <div style={{ fontSize: '13.5px', fontWeight: 700, color: 'var(--text-primary)', lineHeight: 1.35 }}>
                          {selectedProduct.display_name}
                        </div>
                        <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                          Satuan Odoo: <strong style={{ color: 'var(--text-primary)' }}>{selectedProduct.uom}</strong>
                          {selectedProduct.tracking === 'lot' ? ' · Lot/Roll' : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedProduct(null)}
                        style={{
                          flexShrink: 0,
                          fontSize: '12px',
                          fontWeight: 600,
                          padding: '6px 10px',
                          borderRadius: '8px',
                          border: '1px solid var(--border-default)',
                          background: 'var(--bg-card)',
                          color: 'var(--text-primary)',
                          cursor: 'pointer'
                        }}
                      >
                        Ganti
                      </button>
                    </div>
                    {isFabricSheet && (
                      <div style={{ marginTop: '10px', paddingTop: '10px', borderTop: '1px solid var(--so-border)' }}>
                        <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--so-text-muted)', marginBottom: '6px' }}>
                          Pilih Satuan Hitung ({activeSheet})
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' }}>
                          {SO_FABRIC_UOMS.map((u) => {
                            const active = String(activeUom || '').toLowerCase() === u;
                            return (
                              <button
                                key={u}
                                type="button"
                                onClick={() => setSelectedUom(u)}
                                style={{
                                  padding: '8px 6px',
                                  borderRadius: '8px',
                                  border: active ? '1.5px solid var(--so-accent-bg)' : '1px solid var(--so-border-strong)',
                                  background: active ? 'var(--so-accent-bg)' : 'var(--so-surface)',
                                  color: active ? 'var(--so-accent-text)' : 'var(--so-text-2)',
                                  fontSize: '12.5px',
                                  fontWeight: active ? 700 : 600,
                                  cursor: 'pointer'
                                }}
                              >
                                {u}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="so-search-box">
                    <div className="so-search-input-wrap">
                      <Search
                        size={16}
                        style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)', color: 'var(--so-text-muted)', pointerEvents: 'none' }}
                      />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder={
                          activeSheet === 'KAIN'
                            ? 'Cari kain, warna, atau SKU...'
                            : activeSheet === 'LAINNYA'
                              ? 'Cari FG Internal / External...'
                              : 'Cari SKU, nama, atau warna...'
                        }
                        className="so-search-input"
                      />
                      {searchQuery && (
                        <button
                          type="button"
                          onClick={() => setSearchQuery('')}
                          aria-label="Bersihkan pencarian"
                          style={{
                            position: 'absolute',
                            right: '10px',
                            top: '50%',
                            transform: 'translateY(-50%)',
                            padding: '4px',
                            border: 'none',
                            background: 'transparent',
                            color: 'var(--text-muted)',
                            cursor: 'pointer'
                          }}
                        >
                          <X size={16} />
                        </button>
                      )}
                    </div>

                    <div className="so-product-list">
                      {usingOfflineCatalog && (
                        <div style={{ padding: '6px 14px', fontSize: '11px', fontWeight: 600, background: 'var(--so-amber-bg)', color: 'var(--so-amber)', borderBottom: '1px solid var(--so-amber-border)' }}>
                          Mode Offline — menampilkan katalog cache di HP (atau gunakan Tulis Manual)
                        </div>
                      )}
                      {loadingProducts ? (
                        <div style={{ padding: '20px', textAlign: 'center', fontSize: '12px', color: 'var(--text-muted)' }}>
                          Mencari produk di Odoo...
                        </div>
                      ) : products.length === 0 ? (
                        <div style={{ padding: '20px', textAlign: 'center', fontSize: '12px', color: 'var(--text-muted)' }}>
                          Tidak ada produk cocok. Coba kata kunci lain atau klik <strong>Tulis Manual</strong>.
                        </div>
                      ) : (
                        products.map((p) => {
                          const grade = extractGradeBadge(p.display_name);
                          return (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => {
                                setSelectedProduct(p);
                                if (isFabricSheet) {
                                  const lowerUom = String(p.uom || '').toLowerCase();
                                  const matched = SO_FABRIC_UOMS.find((u) => lowerUom === u || (u === 'meter' && lowerUom === 'm') || (u === 'yard' && lowerUom === 'yd'));
                                  setSelectedUom(matched || p.uom || sheetDef.defaultUom);
                                }
                                setTimeout(() => qtyInputRef.current?.focus(), 60);
                              }}
                              className="so-product-row"
                            >
                              <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: '3px' }}>
                                {(p.sku || grade || p.tracking === 'lot') && (
                                  <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '5px' }}>
                                    {p.sku && (
                                      <span style={{ padding: '1px 6px', borderRadius: '6px', fontSize: '10px', fontWeight: 700, background: 'var(--bg-card)', border: '1px solid var(--border-default)', color: 'var(--text-primary)' }}>
                                        {p.sku}
                                      </span>
                                    )}
                                    {grade && (
                                      <span style={{ padding: '1px 6px', borderRadius: '6px', fontSize: '10px', fontWeight: 600, background: 'var(--status-amber-bg)', color: 'var(--status-amber)', border: '1px solid var(--status-amber-border)' }}>
                                        {grade}
                                      </span>
                                    )}
                                    {p.tracking === 'lot' && (
                                      <span style={{ padding: '1px 6px', borderRadius: '6px', fontSize: '10px', fontWeight: 600, background: 'var(--so-surface)', color: 'var(--so-text-2)', border: '1px solid var(--so-border-strong)' }}>
                                        Lot
                                      </span>
                                    )}
                                  </div>
                                )}
                                <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--so-text)', lineHeight: 1.3 }}>
                                  {p.display_name}
                                </div>
                                <div style={{ fontSize: '11px', color: 'var(--so-text-muted)' }}>
                                  Satuan: <strong style={{ color: 'var(--so-text-2)' }}>{p.uom}</strong>
                                  {activeSheet === 'LAINNYA' && p.category ? ` · ${p.category}` : ''}
                                </div>
                              </div>
                              <ChevronRight size={16} style={{ color: 'var(--so-text-muted)', flexShrink: 0 }} />
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                )
              ) : (
                /* MODE 2: TULIS MANUAL */
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '6px' }}>
                      Nama Produk / Varian <span style={{ color: '#f43f5e' }}>*</span>
                    </label>
                    <input
                      type="text"
                      value={manualName}
                      onChange={(e) => setManualName(e.target.value)}
                      placeholder="Contoh: Voal Siro Irish — Dusty Pink (Grade A)"
                      className="so-field-input"
                    />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '6px' }}>
                      Satuan Barang
                    </label>
                    {isFabricSheet ? (
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px' }}>
                        {SO_FABRIC_UOMS.map((u) => {
                          const active = String(manualUom || '').toLowerCase() === u;
                          return (
                            <button
                              key={u}
                              type="button"
                              onClick={() => setManualUom(u)}
                              style={{
                                height: '42px',
                                borderRadius: '10px',
                                border: active ? '1.5px solid var(--so-accent-bg)' : '1px solid var(--so-border-strong)',
                                background: active ? 'var(--so-accent-bg)' : 'var(--so-surface-subtle)',
                                color: active ? 'var(--so-accent-text)' : 'var(--so-text-2)',
                                fontSize: '13px',
                                fontWeight: active ? 700 : 600,
                                cursor: 'pointer'
                              }}
                            >
                              {u}
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <select
                        value={manualUom}
                        onChange={(e) => setManualUom(e.target.value)}
                        className="so-field-input"
                      >
                        <option value="pcs">pcs</option>
                        <option value="Units">Units</option>
                        <option value="meter">meter</option>
                        <option value="yard">yard</option>
                        <option value="kg">kg</option>
                        <option value="roll">roll</option>
                      </select>
                    )}
                  </div>
                </div>
              )}

              {/* QTY HITUNG (STEPPER + QUICK ADD untuk standar, MULTI-ROLL COMMA untuk KAIN/GREIGE) */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', paddingTop: '2px' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '6px' }}>
                  <label style={{ fontSize: '12px', fontWeight: 600, color: 'var(--so-text-2)' }}>
                    {isRollMode ? (
                      <>
                        Qty per Roll (<strong style={{ color: 'var(--so-text)' }}>{activeUom}</strong>)
                      </>
                    ) : (
                      <>
                        Qty Hitung (<strong style={{ color: 'var(--so-text)' }}>{activeUom}</strong>)
                      </>
                    )}
                  </label>

                  {!isRollMode ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <button
                        type="button"
                        onClick={() => adjustNumericQty(10)}
                        style={{
                          padding: '3px 9px',
                          borderRadius: '7px',
                          fontSize: '11px',
                          fontWeight: 700,
                          background: 'var(--so-surface-subtle)',
                          color: 'var(--so-text)',
                          border: '1px solid var(--so-border-strong)',
                          cursor: 'pointer'
                        }}
                      >
                        +10
                      </button>
                      <button
                        type="button"
                        onClick={() => adjustNumericQty(50)}
                        style={{
                          padding: '3px 9px',
                          borderRadius: '7px',
                          fontSize: '11px',
                          fontWeight: 700,
                          background: 'var(--so-surface-subtle)',
                          color: 'var(--so-text)',
                          border: '1px solid var(--so-border-strong)',
                          cursor: 'pointer'
                        }}
                      >
                        +50
                      </button>
                    </div>
                  ) : (
                    !parsedQty.empty && parsedQty.valid && parsedQty.rolls.length > 1 && (
                      <span
                        style={{
                          fontSize: '11px',
                          fontWeight: 700,
                          padding: '2px 8px',
                          borderRadius: '999px',
                          background: 'var(--status-emerald-bg)',
                          color: 'var(--status-emerald)',
                          border: '1px solid var(--status-emerald-border)'
                        }}
                      >
                        {parsedQty.rolls.length} roll · Total {formatNum(parsedQty.total)} {activeUom}
                      </span>
                    )
                  )}
                </div>

                {!isRollMode ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <button
                      type="button"
                      onClick={() => adjustNumericQty(-1)}
                      aria-label="Kurangi jumlah"
                      className="so-stepper-btn"
                    >
                      <Minus size={18} />
                    </button>

                    <input
                      ref={qtyInputRef}
                      type="number"
                      inputMode="decimal"
                      step="any"
                      min="0"
                      required
                      value={qty}
                      onChange={(e) => setQty(e.target.value)}
                      placeholder="0"
                      className="so-field-input"
                      style={{
                        height: '48px',
                        textAlign: 'center',
                        fontSize: '20px',
                        fontWeight: 800,
                        fontVariantNumeric: 'tabular-nums'
                      }}
                    />

                    <button
                      type="button"
                      onClick={() => adjustNumericQty(1)}
                      aria-label="Tambah jumlah"
                      className="so-stepper-btn"
                    >
                      <Plus size={18} />
                    </button>
                  </div>
                ) : (
                  <>
                    <input
                      ref={qtyInputRef}
                      type="text"
                      inputMode="text"
                      required
                      value={qty}
                      onChange={(e) => setQty(e.target.value)}
                      placeholder="Contoh: 80.19, 75.5, 82"
                      className="so-field-input"
                      style={{
                        height: '48px',
                        fontSize: '16px',
                        fontWeight: 800,
                        borderColor: !parsedQty.empty && !parsedQty.valid ? 'var(--status-rose)' : undefined
                      }}
                    />

                    {parsedQty.empty && (
                      <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                        Pisah antar roll pakai koma <strong>(,)</strong> · desimal pakai titik <strong>(.)</strong>
                      </div>
                    )}

                    {!parsedQty.empty && !parsedQty.valid && (
                      <div style={{ fontSize: '11.5px', fontWeight: 600, color: 'var(--status-rose)' }}>
                        Format tidak valid: <strong>{parsedQty.invalidTokens.join(', ')}</strong> — pisah roll pakai (,) dan desimal pakai (.)
                      </div>
                    )}

                    {!parsedQty.empty && parsedQty.valid && (
                      <div
                        style={{
                          padding: '9px 10px',
                          borderRadius: '10px',
                          background: 'var(--so-surface-subtle)',
                          border: '1px solid var(--so-border)',
                          display: 'flex',
                          flexWrap: 'wrap',
                          alignItems: 'center',
                          gap: '6px',
                          fontSize: '11.5px'
                        }}
                      >
                        <span style={{ fontWeight: 700, color: 'var(--so-text-2)' }}>
                          {parsedQty.rolls.length} roll:
                        </span>
                        {parsedQty.rolls.map((r, idx) => (
                          <span key={`${idx}-${r}`} className="so-roll-chip">
                            <span className="so-roll-idx">#{idx + 1}</span>
                            <span className="so-roll-val">{r}</span>
                          </span>
                        ))}
                        <span style={{ marginLeft: 'auto', fontWeight: 800, color: 'var(--so-green)' }}>
                          Total: {formatNum(parsedQty.total)} {activeUom}
                        </span>
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* HYBRID LOT SECTION (100% PRESERVED) */}
              {(sheetDef.showLot || isLotTrackedProduct) && (
                <div>
                  <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '4px', fontSize: '12px', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '6px' }}>
                    <span>No. Lot / Roll</span>
                    {isLotTrackedProduct && (
                      <span
                        style={{
                          fontSize: '10px',
                          fontWeight: 700,
                          padding: '2px 7px',
                          borderRadius: '999px',
                          background: 'var(--status-amber-bg)',
                          color: 'var(--status-amber)',
                          border: '1px solid var(--status-amber-border)'
                        }}
                      >
                        Pakai Lot · Kosong = {DEFAULT_SO_LOT}
                      </span>
                    )}
                  </label>
                  <input
                    type="text"
                    value={lotName}
                    onChange={(e) => setLotName(e.target.value)}
                    placeholder={
                      isLotTrackedProduct
                        ? `Kosongkan = otomatis "${DEFAULT_SO_LOT}"`
                        : 'Opsional (misal: 1 atau SO-2026)'
                    }
                    className="so-field-input"
                  />

                  {isLotTrackedProduct && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px', marginTop: '6px', alignItems: 'center' }}>
                      {loadingLots && (
                        <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Memuat lot gudang...</span>
                      )}
                      {lotSuggestions.slice(0, 6).map((l) => {
                        const active = lotName.trim() === l.lot_name;
                        return (
                          <button
                            key={l.lot_name}
                            type="button"
                            onClick={() => setLotName(l.lot_name)}
                            style={{
                              padding: '3px 9px',
                              borderRadius: '999px',
                              border: active ? '1.5px solid var(--so-accent-bg)' : '1px solid var(--so-border-strong)',
                              background: active ? 'var(--so-accent-bg)' : 'var(--so-surface-subtle)',
                              color: active ? 'var(--so-accent-text)' : 'var(--so-text-2)',
                              fontSize: '11px',
                              fontWeight: 700,
                              cursor: 'pointer'
                            }}
                          >
                            Lot {l.lot_name}
                            {l.qty_in_wh > 0 ? ` (${formatNum(l.qty_in_wh)})` : ''}
                          </button>
                        );
                      })}
                      {QUICK_SO_LOTS.filter((q) => !lotSuggestions.some((l) => l.lot_name === q)).map((q) => {
                        const active = lotName.trim() === q;
                        return (
                          <button
                            key={q}
                            type="button"
                            onClick={() => setLotName(q)}
                            style={{
                              padding: '3px 9px',
                              borderRadius: '999px',
                              border: active ? '1.5px solid var(--status-amber)' : '1px dashed var(--status-amber-border)',
                              background: active ? 'var(--status-amber-bg)' : 'transparent',
                              color: 'var(--status-amber)',
                              fontSize: '11px',
                              fontWeight: 700,
                              cursor: 'pointer'
                            }}
                          >
                            {q === DEFAULT_SO_LOT ? `${q} (Default)` : `Lot ${q}`}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* AREA / RAK / CATATAN */}
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '6px' }}>
                  Area / Rak / Catatan <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}>(Opsional)</span>
                </label>
                <input
                  type="text"
                  value={areaNote}
                  onChange={(e) => setAreaNote(e.target.value)}
                  placeholder="Misal: Rak B2 / Karung 4"
                  className="so-field-input"
                />
              </div>

              {/* PRIMARY SAVE BUTTON */}
              <button type="submit" disabled={submitting} className="so-save-btn">
                <Save size={16} />
                <span>{submitting ? 'Menyimpan...' : `Simpan Input ke Sheet ${activeSheet}`}</span>
              </button>
            </div>
          </form>

          {/* 4. RIWAYAT INPUT SECTION */}
          <section style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '6px', padding: '0 2px' }}>
              <h2 style={{ margin: 0, fontSize: '14px', fontWeight: 700, color: 'var(--text-primary)' }}>
                Riwayat Input • {activeSheet} ({warehouseCode})
              </h2>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  padding: '3px 10px',
                  borderRadius: '999px',
                  fontSize: '11px',
                  fontWeight: 700,
                  background: 'var(--so-surface)',
                  color: 'var(--so-text-2)',
                  border: '1px solid var(--so-border-strong)'
                }}
              >
                {filteredEntries.length} baris
                {totalRollsSheet > 0 ? ` • ${formatNum(totalRollsSheet)} roll` : ''} • Total: {formatNum(totalQtySheet)}
              </span>
            </div>

            {/* Compact Toolbar */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <div style={{ position: 'relative', flex: '1 1 140px', minWidth: 0 }}>
                <Search size={14} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)', pointerEvents: 'none' }} />
                <input
                  type="text"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder="Cari riwayat..."
                  style={{
                    width: '100%',
                    height: '36px',
                    padding: '0 10px 0 30px',
                    borderRadius: '12px',
                    border: '1px solid var(--border-default)',
                    background: 'var(--bg-card)',
                    color: 'var(--text-primary)',
                    fontSize: '12.5px',
                    outline: 'none'
                  }}
                />
              </div>

              <label
                style={{
                  flexShrink: 0,
                  height: '36px',
                  padding: '0 10px',
                  borderRadius: '12px',
                  border: '1px solid var(--border-default)',
                  background: 'var(--bg-card)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  cursor: 'pointer',
                  userSelect: 'none'
                }}
              >
                <input
                  type="checkbox"
                  checked={onlyMine}
                  onChange={(e) => setOnlyMine(e.target.checked)}
                />
                <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                  Input saya saja
                </span>
              </label>

              <button
                type="button"
                onClick={loadEntries}
                disabled={loadingEntries}
                aria-label="Segarkan riwayat"
                style={{
                  width: '36px',
                  height: '36px',
                  flexShrink: 0,
                  borderRadius: '12px',
                  border: '1px solid var(--border-default)',
                  background: 'var(--bg-card)',
                  color: 'var(--text-secondary)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer'
                }}
              >
                <RefreshCw size={15} className={loadingEntries ? 'so-spin' : ''} />
              </button>
            </div>

            {/* History Cards */}
            {filteredEntries.length === 0 ? (
              <div
                style={{
                  padding: '28px 16px',
                  borderRadius: '16px',
                  border: '1.5px dashed var(--border-strong)',
                  textAlign: 'center',
                  fontSize: '12.5px',
                  color: 'var(--text-muted)'
                }}
              >
                {entries.length === 0
                  ? `Belum ada riwayat input untuk ${activeSheet} (${warehouseCode}).`
                  : `Tidak ada riwayat cocok dengan "${historySearch}".`}
              </div>
            ) : (
              <>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  {pagedEntries.map((e) => {
                    const isEditing = editingId === e.id;
                    return (
                      <div key={e.id} className="so-history-card">
                        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px' }}>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div className="so-clamp-2" style={{ fontSize: '13px', fontWeight: 700, color: 'var(--text-primary)', lineHeight: 1.35 }}>
                              {e.product_name}
                            </div>

                            <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '5px', marginTop: '4px' }}>
                              {e.is_manual && (
                                <span style={{ fontSize: '10px', fontWeight: 700, padding: '1px 6px', borderRadius: '999px', background: 'var(--status-amber-bg)', color: 'var(--status-amber)', border: '1px solid var(--status-amber-border)' }}>
                                  MANUAL
                                </span>
                              )}
                              {e.roll_count >= 1 && (
                                <span style={{ fontSize: '10px', fontWeight: 700, padding: '1px 6px', borderRadius: '999px', background: 'var(--so-surface-subtle)', color: 'var(--so-text-2)', border: '1px solid var(--so-border-strong)' }}>
                                  {e.roll_count} roll
                                </span>
                              )}
                            </div>

                            <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', marginTop: '4px', lineHeight: 1.4 }}>
                              Oleh <strong style={{ color: 'var(--text-secondary)' }}>{e.counter_name}</strong> • {formatTimeWib(e.created_at)}
                              {e.lot_name ? ` • Lot: ${e.lot_name}` : ''}
                              {e.area_note ? ` • ${e.area_note}` : ''}
                            </div>
                          </div>

                          <div style={{ textAlign: 'right', flexShrink: 0 }}>
                            <div style={{ fontSize: '16px', fontWeight: 800, color: 'var(--so-text)', fontVariantNumeric: 'tabular-nums', lineHeight: 1.2 }}>
                              {formatNum(e.qty)}{' '}
                              <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--so-text-muted)' }}>{e.uom}</span>
                            </div>
                            {e.pending_offline ? (
                              <span
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '3px',
                                  marginTop: '4px',
                                  padding: '1px 7px',
                                  borderRadius: '999px',
                                  fontSize: '10px',
                                  fontWeight: 700,
                                  background: 'var(--so-amber-bg)',
                                  color: 'var(--so-amber)',
                                  border: '1px solid var(--so-amber-border)'
                                }}
                              >
                                <Clock size={10} />
                                Menunggu sinyal
                              </span>
                            ) : e.sheet_synced ? (
                              <span
                                style={{
                                  display: 'inline-block',
                                  marginTop: '4px',
                                  padding: '1px 7px',
                                  borderRadius: '999px',
                                  fontSize: '10px',
                                  fontWeight: 700,
                                  background: 'var(--so-green-bg)',
                                  color: 'var(--so-green)',
                                  border: '1px solid var(--so-green-border)'
                                }}
                              >
                                ✓ Sheets
                              </span>
                            ) : null}
                          </div>
                        </div>

                        {/* Inline Edit or Compact Action Row */}
                        {e.pending_offline ? (
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', marginTop: '8px', paddingTop: '8px', borderTop: '1px solid var(--so-border)' }}>
                            <button
                              type="button"
                              onClick={() => flushOfflineQueue({ silent: false })}
                              disabled={flushingQueue}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                fontSize: '11.5px',
                                fontWeight: 600,
                                color: 'var(--so-amber)',
                                background: 'transparent',
                                border: 'none',
                                padding: '2px 0',
                                cursor: 'pointer'
                              }}
                            >
                              <RefreshCw size={12} className={flushingQueue ? 'so-spin' : ''} />
                              Kirim Sekarang
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemoveQueuedItem(e.client_id)}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                fontSize: '11.5px',
                                fontWeight: 600,
                                color: 'var(--so-red)',
                                background: 'transparent',
                                border: 'none',
                                padding: '2px 0',
                                cursor: 'pointer'
                              }}
                            >
                              <Trash2 size={12} />
                              Batalkan
                            </button>
                          </div>
                        ) : isEditing ? (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '10px', paddingTop: '10px', borderTop: '1px solid var(--border-subtle)', flexWrap: 'wrap' }}>
                            <input
                              type={e.roll_count > 0 || e.sheet === 'KAIN' || e.sheet === 'GREIGE' ? 'text' : 'number'}
                              step="any"
                              value={editQty}
                              onChange={(ev) => setEditQty(ev.target.value)}
                              placeholder={e.roll_count > 0 ? '80.5, 75, 82' : 'Qty'}
                              style={{ width: e.roll_count > 0 ? '150px' : '88px', padding: '6px 8px', borderRadius: '8px', border: '1px solid var(--status-indigo)', background: 'var(--bg-input)', color: 'var(--text-primary)', fontSize: '13px', fontWeight: 700 }}
                            />
                            <input
                              type="text"
                              value={editNote}
                              onChange={(ev) => setEditNote(ev.target.value)}
                              placeholder="Catatan / Rak"
                              style={{ flex: 1, minWidth: '110px', padding: '6px 8px', borderRadius: '8px', border: '1px solid var(--border-strong)', background: 'var(--bg-input)', color: 'var(--text-primary)', fontSize: '12.5px' }}
                            />
                            <button
                              type="button"
                              onClick={() => handleSaveEdit(e)}
                              style={{ padding: '6px 10px', borderRadius: '8px', border: 'none', background: '#10b981', color: '#fff', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '12px', fontWeight: 600 }}
                            >
                              <Check size={14} />
                              Simpan
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              style={{ padding: '6px 8px', borderRadius: '8px', border: '1px solid var(--border-default)', background: 'var(--bg-card-subtle)', color: 'var(--text-muted)', cursor: 'pointer' }}
                            >
                              <X size={14} />
                            </button>
                          </div>
                        ) : (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginTop: '8px', paddingTop: '8px', borderTop: '1px solid var(--border-subtle)' }}>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingId(e.id);
                                setEditQty(Array.isArray(e.rolls) && e.rolls.length > 0 ? e.rolls.join(', ') : String(e.qty));
                                setEditNote(e.area_note || '');
                              }}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                fontSize: '11.5px',
                                fontWeight: 600,
                                color: 'var(--text-secondary)',
                                background: 'transparent',
                                border: 'none',
                                padding: '2px 0',
                                cursor: 'pointer'
                              }}
                            >
                              <Edit3 size={12} />
                              Edit Qty
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteEntry(e)}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                fontSize: '11.5px',
                                fontWeight: 600,
                                color: 'var(--status-rose)',
                                background: 'transparent',
                                border: 'none',
                                padding: '2px 0',
                                cursor: 'pointer'
                              }}
                            >
                              <Trash2 size={12} />
                              Hapus
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Pagination */}
                {historyTotalPages > 1 && (
                  <div
                    style={{
                      padding: '10px 12px',
                      borderRadius: '14px',
                      border: '1px solid var(--border-default)',
                      background: 'var(--bg-card)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '8px',
                      fontSize: '12px',
                      color: 'var(--text-muted)'
                    }}
                  >
                    <span>
                      {(safeHistoryPage - 1) * HISTORY_PAGE_SIZE + 1}–
                      {Math.min(safeHistoryPage * HISTORY_PAGE_SIZE, filteredEntries.length)} / {filteredEntries.length}
                    </span>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                      <button
                        type="button"
                        disabled={safeHistoryPage <= 1}
                        onClick={() => setHistoryPage((p) => Math.max(1, p - 1))}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '2px',
                          padding: '5px 9px',
                          borderRadius: '8px',
                          border: '1px solid var(--border-default)',
                          background: 'var(--bg-card-subtle)',
                          color: 'var(--text-primary)',
                          fontSize: '12px',
                          fontWeight: 600,
                          cursor: safeHistoryPage <= 1 ? 'not-allowed' : 'pointer',
                          opacity: safeHistoryPage <= 1 ? 0.45 : 1
                        }}
                      >
                        <ChevronLeft size={14} />
                        Prev
                      </button>
                      <span style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                        {safeHistoryPage}/{historyTotalPages}
                      </span>
                      <button
                        type="button"
                        disabled={safeHistoryPage >= historyTotalPages}
                        onClick={() => setHistoryPage((p) => Math.min(historyTotalPages, p + 1))}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '2px',
                          padding: '5px 9px',
                          borderRadius: '8px',
                          border: '1px solid var(--border-default)',
                          background: 'var(--bg-card-subtle)',
                          color: 'var(--text-primary)',
                          fontSize: '12px',
                          fontWeight: 600,
                          cursor: safeHistoryPage >= historyTotalPages ? 'not-allowed' : 'pointer',
                          opacity: safeHistoryPage >= historyTotalPages ? 0.45 : 1
                        }}
                      >
                        Next
                        <ChevronRight size={14} />
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </section>
        </main>
      </div>

      {/* MODAL: PENGATURAN SESI INPUT (PETUGAS & GUDANG) */}
      {sessionModalOpen && (
        <div
          className="so-modal-backdrop"
          onClick={() => counterName.trim() && setSessionModalOpen(false)}
        >
          <form
            onSubmit={handleSaveSession}
            className="so-modal-sheet so-slide-up"
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 700, color: 'var(--so-text)' }}>
                  Pengaturan Sesi Input
                </h3>
                <p style={{ margin: '2px 0 0', fontSize: '12px', color: 'var(--so-text-muted)' }}>
                  Pilih nama petugas & lokasi gudang aktif
                </p>
              </div>
              {counterName.trim() && (
                <button
                  type="button"
                  onClick={() => setSessionModalOpen(false)}
                  style={{
                    width: '32px',
                    height: '32px',
                    borderRadius: '8px',
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--so-text-muted)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer'
                  }}
                >
                  <X size={18} />
                </button>
              )}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                  <label style={{ fontSize: '12px', fontWeight: 600, color: 'var(--so-text-2)' }}>
                    Pilih Petugas / Team
                  </label>
                  {draftName && (
                    <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--so-green)' }}>
                      Terpilih: {draftName.split(' - ')[0]}
                    </span>
                  )}
                </div>
                <div className="so-counter-grid">
                  {SO_COUNTERS.map((fullName) => {
                    const active = draftName === fullName;
                    const parts = fullName.split(' - ');
                    const person = parts[0] || fullName;
                    const team = parts.slice(1).join(' - ');
                    return (
                      <button
                        key={fullName}
                        type="button"
                        onClick={() => setDraftName(fullName)}
                        className={`so-counter-btn ${active ? 'active' : ''}`}
                      >
                        <span className="so-counter-btn-name">{person}</span>
                        {team && <span className="so-counter-btn-team">{team}</span>}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: 'var(--so-text-2)', marginBottom: '6px' }}>
                  Pilih Gudang
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px' }}>
                  {SO_WAREHOUSES.map((w) => {
                    const active = draftWarehouse === w.code;
                    return (
                      <button
                        key={w.code}
                        type="button"
                        onClick={() => setDraftWarehouse(w.code)}
                        style={{
                          padding: '10px 6px',
                          borderRadius: '10px',
                          border: active ? '1.5px solid var(--so-accent-bg)' : '1px solid var(--so-border-strong)',
                          background: active ? 'var(--so-accent-bg)' : 'var(--so-surface-subtle)',
                          color: active ? 'var(--so-accent-text)' : 'var(--so-text-2)',
                          fontWeight: active ? 700 : 600,
                          fontSize: '12.5px',
                          cursor: 'pointer',
                          textAlign: 'center'
                        }}
                      >
                        <div>{w.code}</div>
                        <div style={{ fontSize: '10px', fontWeight: 500, opacity: 0.8, marginTop: '2px' }}>
                          {w.name.replace('Gudang ', '')}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <button type="submit" className="so-save-btn" style={{ height: '44px' }}>
              Simpan Sesi
            </button>
          </form>
        </div>
      )}

      {/* FLOATING TOAST NOTIFICATION (Selalu terlihat walau di posisi layar bawah) */}
      {toast && (
        <div className="so-toast-wrap">
          <div
            className="so-slide-up"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              padding: '11px 16px',
              borderRadius: '14px',
              fontSize: '12.5px',
              fontWeight: 600,
              lineHeight: 1.35,
              boxShadow: '0 12px 30px rgba(15, 23, 42, 0.32)',
              background:
                toast.type === 'error'
                  ? '#e11d48'
                  : toast.type === 'warning'
                    ? '#d97706'
                    : '#059669',
              color: '#ffffff'
            }}
          >
            {toast.type === 'error' || toast.type === 'warning' ? (
              <AlertTriangle size={16} style={{ flexShrink: 0 }} />
            ) : (
              <CheckCircle2 size={16} style={{ flexShrink: 0 }} />
            )}
            <span>{toast.text}</span>
          </div>
        </div>
      )}
    </div>
  );
}
