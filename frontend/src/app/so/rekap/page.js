'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  FileSpreadsheet,
  Download,
  RefreshCw,
  UploadCloud,
  CheckCircle2,
  AlertTriangle,
  ExternalLink,
  Database,
  CheckSquare,
  Square,
  Search,
  ChevronLeft,
  ChevronRight,
  ShieldCheck,
  Lock,
  FileCheck2,
  CopyCheck,
  Trash2,
  X
} from 'lucide-react';
import ThemeToggle from '@/components/ThemeToggle';
import {
  SO_WAREHOUSES,
  SO_SHEETS,
  SO_LOSS_ACCOUNT_OPTIONS,
  SO_GAIN_ACCOUNT_OPTIONS,
  SO_JOURNAL_OPTIONS
} from '@/lib/services/stockOpname/stockOpnameConfig';
import '../so.css';

function formatNum(val) {
  if (val === null || val === undefined) return '—';
  const n = Number(val);
  if (!Number.isFinite(n)) return '—';
  return new Intl.NumberFormat('id-ID', { maximumFractionDigits: 3 }).format(n);
}

function formatRp(val) {
  if (val === null || val === undefined) return '—';
  const n = Number(val);
  if (!Number.isFinite(n)) return '—';
  const sign = n > 0 ? '+' : n < 0 ? '-' : '';
  return `${sign}Rp ${new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(Math.abs(n))}`;
}

function formatRpPlain(val) {
  if (val === null || val === undefined) return '—';
  const n = Number(val);
  if (!Number.isFinite(n)) return '—';
  return `Rp ${new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(n)}`;
}

function escapeCsv(val) {
  const s = String(val ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function getTodayWib() {
  return new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function formatWibTime(iso) {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZone: 'Asia/Jakarta'
  }).format(d);
}

function formatGapMs(ms) {
  const n = Number(ms || 0);
  if (n < 1000) return `${n} ms`;
  if (n < 60000) return `${(n / 1000).toFixed(1)} dtk`;
  const min = Math.floor(n / 60000);
  const sec = Math.round((n % 60000) / 1000);
  return sec > 0 ? `${min} mnt ${sec} dtk` : `${min} mnt`;
}

export default function StockOpnameRecapPage() {
  // 2 main views: 'total' (Rekapan Total / Step 1 Accounting) vs 'approved' (Rekapan Sudah ACC Accounting / Step 2 Gudang)
  const [activeRecapTab, setActiveRecapTab] = useState('total');
  const [filterWarehouse, setFilterWarehouse] = useState('');
  const [filterSheet, setFilterSheet] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyDiff, setOnlyDiff] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [includeOdoo, setIncludeOdoo] = useState(true);
  const [includeRefSheet, setIncludeRefSheet] = useState(true);

  const [recaps, setRecaps] = useState([]);
  const [summaryBySheet, setSummaryBySheet] = useState({});
  const [totalEntries, setTotalEntries] = useState(0);
  const [loading, setLoading] = useState(true);

  // Google Sheets status (Sync Sheets tersedia di /so DAN /so/rekap)
  const [sheetConnected, setSheetConnected] = useState(false);
  const [sheetViewUrl, setSheetViewUrl] = useState('');
  const [refSheetConnected, setRefSheetConnected] = useState(false);
  const [refSheetMeta, setRefSheetMeta] = useState(null);
  const [syncingSheet, setSyncingSheet] = useState(false);

  // Shared table SKU selection
  const [selectedKeys, setSelectedKeys] = useState([]);

  // STEP 1: Accounting Check & Draft JE state
  const [checkerName, setCheckerName] = useState('');
  const [accountingPin, setAccountingPin] = useState('');
  const [lossAccountId, setLossAccountId] = useState(161);
  const [gainAccountId, setGainAccountId] = useState(160);
  const [journalId, setJournalId] = useState(16);
  const [jeDate, setJeDate] = useState('');
  const [checkingAccounting, setCheckingAccounting] = useState(false);
  const [lastJeResult, setLastJeResult] = useState(null);

  // STEP 2: Warehouse Physical Inventory Upload state (ONLY Checked SKUs!)
  const [zeroOtherLotsOnSelected, setZeroOtherLotsOnSelected] = useState(true);
  const [zeroUncountedInSheet, setZeroUncountedInSheet] = useState(false);
  const [pushingOdoo, setPushingOdoo] = useState(false);
  const [odooResult, setOdooResult] = useState(null);

  // Floating toast
  const [toast, setToast] = useState(null);
  const toastTimerRef = useRef(null);
  const showToast = useCallback((text, type = 'success') => {
    setToast({ text, type });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 4200);
  }, []);

  // Duplicate Checker modal state (read-only scan; NEVER auto-deletes)
  const [dupModalOpen, setDupModalOpen] = useState(false);
  const [dupWindowSec, setDupWindowSec] = useState(300);
  const [dupLoading, setDupLoading] = useState(false);
  const [dupDeletingId, setDupDeletingId] = useState(null);
  const [dupReport, setDupReport] = useState(null);
  const [dupNeedSheetSync, setDupNeedSheetSync] = useState(false);

  const runDuplicateScan = useCallback(
    async (windowOverride) => {
      const win = windowOverride !== undefined ? windowOverride : dupWindowSec;
      setDupLoading(true);
      try {
        const res = await fetch('/api/stock-opname/recap', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'check_duplicates',
            sheet: filterSheet || '',
            warehouse: filterWarehouse || '',
            window_seconds: win
          })
        });
        const json = await res.json();
        if (!res.ok || !json.success) throw new Error(json.message || 'Gagal mengecek duplikat.');
        setDupReport(json);
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        setDupLoading(false);
      }
    },
    [dupWindowSec, filterSheet, filterWarehouse, showToast]
  );

  const handleOpenDupModal = () => {
    setDupModalOpen(true);
    setDupNeedSheetSync(false);
    runDuplicateScan(dupWindowSec);
  };

  const handleDeleteDuplicateRow = async (item) => {
    if (
      !window.confirm(
        `Hapus baris #${item.id}?\n\n• Produk: ${item.product_name}\n• Qty: ${formatNum(item.qty)} ${item.uom}${item.roll_count > 0 ? ` (${item.roll_count} roll)` : ''}\n• Petugas: ${item.counter_name}\n• Waktu: ${formatWibTime(item.created_at)}\n\nData yang dihapus tidak bisa dibatalkan.`
      )
    ) {
      return;
    }
    setDupDeletingId(item.id);
    try {
      const res = await fetch('/api/stock-opname/recap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete_duplicate_ids', ids: [item.id] })
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || 'Gagal menghapus baris.');
      setDupNeedSheetSync(true);
      showToast(`Baris #${item.id} dihapus. Klik Sync Sheets agar Google Sheets ikut terupdate.`, 'success');
      await Promise.all([runDuplicateScan(dupWindowSec), loadRecap()]);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setDupDeletingId(null);
    }
  };

  const handleDeleteAllExactDuplicates = async () => {
    const extraIds = (dupReport?.exact_groups || []).flatMap((g) => g.items.slice(1).map((x) => x.id));
    if (extraIds.length === 0) return;
    if (
      !window.confirm(
        `Hapus ${extraIds.length} baris DUPLIKAT SISTEM (baris asli pertama di setiap grup tetap disimpan)?\n\nID yang akan dihapus: ${extraIds.join(', ')}`
      )
    ) {
      return;
    }
    setDupDeletingId('BULK_EXACT');
    try {
      const res = await fetch('/api/stock-opname/recap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete_duplicate_ids', ids: extraIds })
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || 'Gagal menghapus duplikat.');
      setDupNeedSheetSync(true);
      showToast(`${json.deleted_count} duplikat sistem dihapus. Klik Sync Sheets agar Google Sheets ikut terupdate.`, 'success');
      await Promise.all([runDuplicateScan(dupWindowSec), loadRecap()]);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setDupDeletingId(null);
    }
  };

  useEffect(() => {
    setJeDate(getTodayWib());
    try {
      const saved = localStorage.getItem('kss_so_accounting_checker') || '';
      if (saved) setCheckerName(saved);
    } catch {}
  }, []);

  const handleCheckerNameChange = (val) => {
    setCheckerName(val);
    try {
      localStorage.setItem('kss_so_accounting_checker', val);
    } catch {}
  };

  const loadRecap = useCallback(
    async (forceRefreshRef = false) => {
      setLoading(true);
      try {
        const qs = new URLSearchParams();
        if (filterWarehouse) qs.set('warehouse', filterWarehouse);
        if (filterSheet) qs.set('sheet', filterSheet);
        if (includeOdoo) qs.set('include_odoo', '1');
        if (!includeRefSheet) qs.set('include_ref', '0');
        if (forceRefreshRef) qs.set('refresh_ref', '1');

        const res = await fetch(`/api/stock-opname/recap?${qs.toString()}`, { cache: 'no-store' });
        const json = await res.json();
        if (!res.ok || !json.success) throw new Error(json.message || 'Gagal memuat rekap.');

        const loaded = json.recaps || [];
        setRecaps(loaded);
        setSummaryBySheet(json.summary_by_sheet || {});
        setTotalEntries(json.total_entries || 0);
        setSheetConnected(Boolean(json.sheet_connected));
        setSheetViewUrl(json.google_sheet_view_url || '');
        setRefSheetConnected(Boolean(json.ref_sheet_connected));
        setRefSheetMeta(json.ref_sheet_meta || null);

        const validKeys = new Set(loaded.filter((r) => r.odoo_product_id).map((r) => r.key));
        setSelectedKeys((prev) => prev.filter((k) => validKeys.has(k)));
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        setLoading(false);
      }
    },
    [filterWarehouse, filterSheet, includeOdoo, includeRefSheet, showToast]
  );

  useEffect(() => {
    loadRecap();
  }, [loadRecap]);

  useEffect(() => {
    if (!filterWarehouse || !filterSheet) {
      setZeroUncountedInSheet(false);
    }
  }, [filterWarehouse, filterSheet]);

  useEffect(() => {
    setPage(1);
    setSelectedKeys([]);
  }, [activeRecapTab]);

  useEffect(() => {
    setPage(1);
  }, [filterWarehouse, filterSheet, filterStatus, searchQuery, onlyDiff, pageSize]);

  const statusCounts = useMemo(() => {
    const counts = { pending: 0, checked: 0, uploaded: 0, stale: 0 };
    for (const r of recaps) {
      if (!r.odoo_product_id) continue;
      const st = r.approval_status || 'pending';
      if (counts[st] !== undefined) counts[st] += 1;
    }
    return counts;
  }, [recaps]);

  const approvedTotalCount = statusCounts.checked + statusCounts.uploaded;

  const baseTabRecaps = useMemo(() => {
    if (activeRecapTab === 'approved') {
      return recaps.filter(
        (r) => r.approval_status === 'checked' || r.approval_status === 'uploaded'
      );
    }
    return recaps;
  }, [recaps, activeRecapTab]);

  const tabValuationSummary = useMemo(() => {
    let totalFisik = 0;
    let totalRolls = 0;
    let bahanBakuNet = 0;
    let barangJadiNet = 0;
    let totalLoss = 0;
    let totalGain = 0;
    for (const r of baseTabRecaps) {
      totalFisik += Number(r.total_qty || 0);
      totalRolls += Number(r.total_rolls || 0);
      const val = Number(r.diff_value || 0);
      if (r.inv_account_code === '1171') bahanBakuNet += val;
      else barangJadiNet += val;
      if (val < 0) totalLoss += Math.abs(val);
      if (val > 0) totalGain += val;
    }
    return {
      count: baseTabRecaps.length,
      totalFisik: Math.round(totalFisik * 1000) / 1000,
      totalRolls,
      bahanBakuNet: Math.round(bahanBakuNet),
      barangJadiNet: Math.round(barangJadiNet),
      totalLoss: Math.round(totalLoss),
      totalGain: Math.round(totalGain)
    };
  }, [baseTabRecaps]);

  const filteredRecaps = useMemo(() => {
    const tokens = searchQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return baseTabRecaps.filter((r) => {
      if (filterStatus && (r.approval_status || 'pending') !== filterStatus) {
        return false;
      }
      if (onlyDiff) {
        const hasDiff =
          (r.diff_qty !== null && r.diff_qty !== 0) ||
          (r.diff_ref_sheet !== null && r.diff_ref_sheet !== 0) ||
          (r.diff_odoo_vs_sheet !== null && r.diff_odoo_vs_sheet !== 0);
        if (!hasDiff) return false;
      }
      if (tokens.length > 0) {
        const hay = `${r.sheet} ${r.warehouse_code} ${r.sku} ${r.product_name} ${r.lot_name} ${(r.counters || []).join(' ')} ${r.approval?.checked_by || ''} ${r.approval?.je_name || ''}`.toLowerCase();
        if (!tokens.every((t) => hay.includes(t))) return false;
      }
      return true;
    });
  }, [baseTabRecaps, filterStatus, searchQuery, onlyDiff]);

  const totalPages = Math.max(1, Math.ceil(filteredRecaps.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedRecaps = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredRecaps.slice(start, start + pageSize);
  }, [filteredRecaps, safePage, pageSize]);

  const selectableRecaps = useMemo(
    () => filteredRecaps.filter((r) => Boolean(r.odoo_product_id)),
    [filteredRecaps]
  );

  const selectedKeySet = useMemo(() => new Set(selectedKeys), [selectedKeys]);
  const allSelectableSelected =
    selectableRecaps.length > 0 && selectableRecaps.every((r) => selectedKeySet.has(r.key));

  const selectedRows = useMemo(
    () => recaps.filter((r) => selectedKeySet.has(r.key)),
    [recaps, selectedKeySet]
  );

  const selectedValuation = useMemo(() => {
    let bahanBakuNet = 0;
    let barangJadiNet = 0;
    let totalLoss = 0;
    let totalGain = 0;
    let approvedCount = 0;
    let unapprovedCount = 0;

    for (const r of selectedRows) {
      if (r.can_upload_odoo) approvedCount += 1;
      else unapprovedCount += 1;

      const val = Number(r.diff_value || 0);
      if (r.inv_account_code === '1171') bahanBakuNet += val;
      else barangJadiNet += val;

      if (val < 0) totalLoss += Math.abs(val);
      if (val > 0) totalGain += val;
    }

    return {
      bahanBakuNet: Math.round(bahanBakuNet),
      barangJadiNet: Math.round(barangJadiNet),
      totalLoss: Math.round(totalLoss),
      totalGain: Math.round(totalGain),
      approvedCount,
      unapprovedCount
    };
  }, [selectedRows]);

  const toggleSelectKey = (key) => {
    setSelectedKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const toggleSelectAll = () => {
    if (allSelectableSelected) {
      const visibleIds = new Set(selectableRecaps.map((r) => r.key));
      setSelectedKeys((prev) => prev.filter((k) => !visibleIds.has(k)));
    } else {
      setSelectedKeys((prev) => Array.from(new Set([...prev, ...selectableRecaps.map((r) => r.key)])));
    }
  };

  const selectOnlyChecked = () => {
    const checkedKeys = filteredRecaps.filter((r) => r.odoo_product_id && r.can_upload_odoo).map((r) => r.key);
    setSelectedKeys(checkedKeys);
    showToast(`${checkedKeys.length} SKU berstatus Checked Accounting dipilih.`, 'success');
  };

  const handleFullSyncSheet = async () => {
    setSyncingSheet(true);
    try {
      const res = await fetch('/api/stock-opname/recap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'full_sync_sheet' })
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message);
      showToast(
        `Sync Google Sheets berhasil: ${json.synced_entries} baris & ${json.synced_recaps} rekap (${json.sheets?.length || 10} tab)`,
        'success'
      );
    } catch (err) {
      showToast(`Gagal sync Google Sheets: ${err.message}`, 'error');
    } finally {
      setSyncingSheet(false);
    }
  };

  // STEP 1: Accounting Check + Optional Auto Draft JE
  const handleAccountingCheck = async (createJe) => {
    if (selectedKeys.length === 0) {
      showToast('Centang minimal 1 SKU di tabel untuk diverifikasi Accounting.', 'error');
      return;
    }
    if (!checkerName.trim()) {
      showToast('Isi Nama Pemeriksa Accounting terlebih dahulu.', 'error');
      return;
    }
    if (!accountingPin.trim()) {
      showToast('Masukkan PIN Accounting terlebih dahulu.', 'error');
      return;
    }

    const confirmText = createJe
      ? `Buat DRAFT Journal Entry di Odoo & tandai ${selectedKeys.length} SKU sebagai "Checked Accounting"?\n\n• 1171 Bahan Baku (Greige/Kain): ${formatRp(selectedValuation.bahanBakuNet)}\n• 1175 Barang Jadi (Kerudung): ${formatRp(selectedValuation.barangJadiNet)}\n• Total Loss: ${formatRpPlain(selectedValuation.totalLoss)}\n• Total Gain: ${formatRpPlain(selectedValuation.totalGain)}\n\nSetelah di-check, Gudang dapat meng-upload Counted SKU tersebut ke Odoo.`
      : `Tandai ${selectedKeys.length} SKU sebagai "Checked Accounting" TANPA membuat Journal Entry baru?`;

    if (!window.confirm(confirmText)) return;

    setCheckingAccounting(true);
    setLastJeResult(null);
    try {
      const res = await fetch('/api/stock-opname/recap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'accounting_check',
          pin: accountingPin.trim(),
          checked_by: checkerName.trim(),
          selected_keys: selectedKeys,
          create_je: createJe,
          loss_account_id: Number(lossAccountId),
          gain_account_id: Number(gainAccountId),
          journal_id: Number(journalId),
          je_date: jeDate
        })
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message);

      if (json.je) setLastJeResult(json.je);

      if (json.je?.created) {
        showToast(
          `Berhasil! Draft JE ${json.je.je_name} dibuat di Odoo & ${json.checked_count} SKU ditandai Checked Accounting.`,
          'success'
        );
      } else {
        showToast(
          `${json.checked_count} SKU ditandai Checked Accounting${json.je?.message ? ` (${json.je.message})` : ''}.`,
          'success'
        );
      }
      await loadRecap();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setCheckingAccounting(false);
    }
  };

  const handleAccountingUncheck = async () => {
    if (selectedKeys.length === 0) {
      showToast('Centang SKU yang ingin dibatalkan status Checked-nya.', 'error');
      return;
    }
    if (!accountingPin.trim()) {
      showToast('Masukkan PIN Accounting untuk membatalkan status Checked.', 'error');
      return;
    }
    if (!window.confirm(`Batalkan status Checked Accounting pada ${selectedKeys.length} SKU terpilih?`)) return;

    setCheckingAccounting(true);
    try {
      const res = await fetch('/api/stock-opname/recap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'accounting_uncheck',
          pin: accountingPin.trim(),
          selected_keys: selectedKeys
        })
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message);
      showToast(`Status Checked pada ${json.unchecked_count} SKU dibatalkan.`, 'success');
      await loadRecap();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setCheckingAccounting(false);
    }
  };

  // STEP 2: Warehouse Physical Inventory Upload (STRICTLY ONLY Checked Accounting SKUs)
  const handlePushSelectedOdoo = async (applyImmediately) => {
    if (selectedKeys.length === 0 && !zeroUncountedInSheet) {
      showToast('Centang minimal 1 SKU berstatus Checked Accounting untuk di-upload.', 'error');
      return;
    }
    if (selectedValuation.unapprovedCount > 0) {
      showToast(
        `${selectedValuation.unapprovedCount} SKU yang dicentang BELUM dicek Accounting (atau qty berubah). Selesaikan Step 1 Accounting dulu.`,
        'error'
      );
      return;
    }

    const whSummary = Array.from(new Set(selectedRows.map((r) => r.warehouse_code))).join(', ') || filterWarehouse;
    const sheetSummary = Array.from(new Set(selectedRows.map((r) => r.sheet))).join(', ') || filterSheet;

    const zeroWarning = zeroUncountedInSheet
      ? `\n\n⚠️ PERHATIAN: Opsi "Nol-kan produk lain di sheet ${filterSheet} (${filterWarehouse})" AKTIF — seluruh stok produk lain di sheet & gudang tersebut yang tidak dicentang akan di-set ke 0!`
      : '';

    const msg = applyImmediately
      ? `STEP 2 GUDANG: Upload & LANGSUNG APPLY ke Physical Inventory Odoo?\n\n• SKU Checked dipilih: ${selectedKeys.length} baris\n• Gudang: ${whSummary}\n• Sheet: ${sheetSummary}${zeroWarning}\n\nStok On Hand Odoo akan langsung berubah!`
      : `STEP 2 GUDANG: Isi kolom Counted di Physical Inventory Odoo (BELUM Apply — bisa direview dulu di Odoo)?\n\n• SKU Checked dipilih: ${selectedKeys.length} baris\n• Gudang: ${whSummary}\n• Sheet: ${sheetSummary}${zeroWarning}`;

    if (!window.confirm(msg)) return;

    setPushingOdoo(true);
    setOdooResult(null);
    try {
      const res = await fetch('/api/stock-opname/recap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'push_selected_odoo',
          selected_keys: selectedKeys,
          zero_other_lots_on_selected: zeroOtherLotsOnSelected,
          zero_uncounted_in_sheet: zeroUncountedInSheet,
          warehouse_code: filterWarehouse,
          sheet: filterSheet,
          apply_immediately: applyImmediately
        })
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message);
      setOdooResult(json);
      showToast(
        `Upload Gudang ke Odoo selesai (${json.updated_count} baris quant${
          json.applied ? ' — sudah di-Apply!' : ' — Counted terisi, siap dicek di Odoo!'
        })`,
        'success'
      );
      await loadRecap();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setPushingOdoo(false);
    }
  };

  const handleExportCsv = () => {
    const headers = [
      'Status Accounting',
      'Checked By',
      'No. Journal Entry',
      'Akun Persediaan',
      'Sheet',
      'Gudang',
      'Mode',
      'SKU',
      'Nama Produk - Variant',
      'No. Lot / Roll',
      'Total Hitung Fisik',
      'Satuan',
      'Total Roll',
      'On Hand Odoo',
      'Selisih (Fisik - Odoo)',
      'Cost (HPP)',
      'Nilai Selisih (Rp)',
      ...(refSheetConnected ? ['Stok Sheet 2027', 'Selisih (Fisik - Sheet)', 'Selisih (Odoo - Sheet)'] : []),
      'Jumlah Input',
      'Petugas'
    ];
    const rows = filteredRecaps.map((r) => [
      r.approval_label || 'Belum Cek Accounting',
      r.approval?.checked_by || '',
      r.approval?.je_name || '',
      r.inv_account_name || '',
      r.sheet,
      r.warehouse_code,
      r.is_manual ? 'MANUAL' : 'ODOO',
      r.sku,
      r.product_name,
      r.lot_name,
      r.total_qty,
      r.uom,
      r.total_rolls || 0,
      r.odoo_on_hand ?? '',
      r.diff_qty ?? '',
      r.unit_cost ?? '',
      r.diff_value ?? '',
      ...(refSheetConnected ? [r.ref_sheet_stock ?? '', r.diff_ref_sheet ?? '', r.diff_odoo_vs_sheet ?? ''] : []),
      r.entry_count,
      (r.counters || []).join('; ')
    ]);
    const csv = '\uFEFF' + [headers, ...rows].map((r) => r.map(escapeCsv).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const prefix = activeRecapTab === 'approved' ? 'Rekap_ACC_Accounting_SO' : 'Rekap_Total_SO';
    a.download = `${prefix}_${filterWarehouse || 'ALL'}_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const canZeroWholeSheet = Boolean(filterWarehouse && filterSheet);
  const warehouseUploadAllowed =
    (selectedKeys.length > 0 && selectedValuation.unapprovedCount === 0) ||
    (selectedKeys.length === 0 && zeroUncountedInSheet);

  return (
    <div className="so-viewport" style={{ paddingBottom: '56px' }}>
      <header className="so-header" style={{ padding: '10px 16px' }}>
        <div style={{ maxWidth: '1240px', margin: '0 auto', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Link
              href="/so"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '7px 11px',
                borderRadius: '9px',
                border: '1px solid var(--so-border-strong)',
                background: 'var(--so-surface-subtle)',
                color: 'var(--so-text)',
                fontSize: '0.78rem',
                fontWeight: 600,
                textDecoration: 'none'
              }}
            >
              <ArrowLeft size={14} />
              <span>Input SO</span>
            </Link>
            <div>
              <h1 style={{ margin: 0, fontSize: '1rem', fontWeight: 700, color: 'var(--so-text)' }}>
                Rekap Stock Opname (2-Step Accounting → Gudang)
              </h1>
              <div style={{ fontSize: '0.73rem', color: 'var(--so-text-muted)' }}>
                {totalEntries} input parsial · {recaps.length} SKU unik · Checked: <strong>{statusCounts.checked}</strong> · Uploaded: <strong>{statusCounts.uploaded}</strong>
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <ThemeToggle />
            {sheetViewUrl && (
              <a
                href={sheetViewUrl}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  padding: '7px 11px',
                  borderRadius: '9px',
                  border: '1px solid var(--so-green-border)',
                  background: 'var(--so-green-bg)',
                  color: 'var(--so-green)',
                  fontSize: '0.78rem',
                  fontWeight: 600,
                  textDecoration: 'none'
                }}
              >
                <ExternalLink size={14} />
                <span>Buka Sheets</span>
              </a>
            )}
            {sheetConnected && (
              <button
                type="button"
                onClick={handleFullSyncSheet}
                disabled={syncingSheet}
                className="so-sync-btn"
              >
                <UploadCloud size={14} className={syncingSheet ? 'so-spin' : ''} />
                <span>{syncingSheet ? 'Syncing...' : 'Sync Sheets'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleOpenDupModal}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                height: '36px',
                padding: '0 12px',
                borderRadius: '9px',
                border: '1px solid var(--so-amber-border)',
                background: 'var(--so-amber-bg)',
                color: 'var(--so-amber)',
                fontSize: '0.78rem',
                fontWeight: 700,
                cursor: 'pointer'
              }}
              title="Scan data mentah untuk mengecek duplikat sistem atau input mirip"
            >
              <CopyCheck size={14} />
              <span>Cek Duplikat</span>
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={filteredRecaps.length === 0}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                height: '36px',
                padding: '0 12px',
                borderRadius: '9px',
                border: '1px solid var(--so-border-strong)',
                background: 'var(--so-surface)',
                color: 'var(--so-text)',
                fontSize: '0.78rem',
                fontWeight: 600,
                cursor: filteredRecaps.length === 0 ? 'not-allowed' : 'pointer',
                opacity: filteredRecaps.length === 0 ? 0.5 : 1
              }}
            >
              <Download size={14} />
              <span>{activeRecapTab === 'approved' ? 'Export CSV (ACC)' : 'Export CSV (Total)'}</span>
            </button>
            <button
              type="button"
              onClick={() => loadRecap(true)}
              disabled={loading}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                height: '36px',
                padding: '0 12px',
                borderRadius: '9px',
                border: 'none',
                background: 'var(--so-accent-bg)',
                color: 'var(--so-accent-text)',
                fontSize: '0.78rem',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              <RefreshCw size={14} className={loading ? 'so-spin' : ''} />
              <span>Refresh</span>
            </button>
          </div>
        </div>
      </header>

      <main style={{ width: '100%', maxWidth: '1240px', margin: '0 auto', padding: '14px', display: 'flex', flexDirection: 'column', gap: '14px', minWidth: 0, overflowX: 'clip' }}>
        {/* 2-TAB SWITCHER: 1. REKAPAN TOTAL | 2. REKAPAN SUDAH ACC ACCOUNTING */}
        <section
          style={{
            width: '100%',
            minWidth: 0,
            background: 'var(--so-surface)',
            border: '1px solid var(--so-border)',
            borderRadius: '12px',
            padding: '6px',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: '6px'
          }}
        >
          <button
            type="button"
            onClick={() => {
              setActiveRecapTab('total');
              setFilterStatus('');
            }}
            style={{
              padding: '10px 14px',
              borderRadius: '9px',
              border: activeRecapTab === 'total' ? '1.5px solid var(--so-accent-bg)' : '1px solid transparent',
              background: activeRecapTab === 'total' ? 'var(--so-accent-bg)' : 'transparent',
              color: activeRecapTab === 'total' ? 'var(--so-accent-text)' : 'var(--so-text-2)',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
              textAlign: 'left',
              transition: 'all 0.14s ease'
            }}
          >
            <div>
              <div style={{ fontSize: '0.84rem', fontWeight: 700 }}>1. Rekapan Total (Step 1 Accounting)</div>
              <div style={{ fontSize: '0.7rem', opacity: 0.78 }}>
                Semua hasil hitung fisik · Cek &amp; buat Draft JE Accounting
              </div>
            </div>
            <span
              style={{
                padding: '3px 9px',
                borderRadius: '999px',
                fontSize: '0.73rem',
                fontWeight: 800,
                background: activeRecapTab === 'total' ? 'rgba(255,255,255,0.18)' : 'var(--so-list-bg)',
                color: activeRecapTab === 'total' ? 'var(--so-accent-text)' : 'var(--so-text)'
              }}
            >
              {recaps.length} SKU
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveRecapTab('approved');
              setFilterStatus('');
            }}
            style={{
              padding: '10px 14px',
              borderRadius: '9px',
              border: activeRecapTab === 'approved' ? '1.5px solid var(--so-green)' : '1px solid transparent',
              background: activeRecapTab === 'approved' ? 'var(--so-green)' : 'transparent',
              color: activeRecapTab === 'approved' ? '#ffffff' : 'var(--so-text-2)',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
              textAlign: 'left',
              transition: 'all 0.14s ease'
            }}
          >
            <div>
              <div style={{ fontSize: '0.84rem', fontWeight: 700 }}>2. Rekapan Sudah ACC Accounting (Step 2 Gudang)</div>
              <div style={{ fontSize: '0.7rem', opacity: 0.85 }}>
                Khusus SKU yang sudah di-ACC · Siap isi Counted ke Odoo
              </div>
            </div>
            <span
              style={{
                padding: '3px 9px',
                borderRadius: '999px',
                fontSize: '0.73rem',
                fontWeight: 800,
                background: activeRecapTab === 'approved' ? 'rgba(255,255,255,0.22)' : 'var(--so-green-bg)',
                color: activeRecapTab === 'approved' ? '#ffffff' : 'var(--so-green)'
              }}
            >
              {approvedTotalCount} SKU
            </span>
          </button>
        </section>

        {/* RINGKASAN ANGKA UNTUK TAB AKTIF */}
        <section
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(155px, 1fr))',
            gap: '8px'
          }}
        >
          <div style={{ background: 'var(--so-surface)', border: '1px solid var(--so-border)', borderRadius: '10px', padding: '10px 12px' }}>
            <div style={{ fontSize: '0.68rem', fontWeight: 600, color: 'var(--so-text-muted)', textTransform: 'uppercase' }}>
              {activeRecapTab === 'approved' ? 'SKU Sudah ACC' : 'Total SKU Terhitung'}
            </div>
            <div style={{ fontSize: '1.05rem', fontWeight: 800, color: 'var(--so-text)', marginTop: '2px' }}>
              {formatNum(tabValuationSummary.count)}{' '}
              <span style={{ fontSize: '0.72rem', fontWeight: 600, color: 'var(--so-text-muted)' }}>
                ({formatNum(tabValuationSummary.totalFisik)} qty
                {tabValuationSummary.totalRolls > 0 ? ` · ${formatNum(tabValuationSummary.totalRolls)} roll` : ''})
              </span>
            </div>
          </div>

          <div style={{ background: 'var(--so-surface)', border: '1px solid var(--so-border)', borderRadius: '10px', padding: '10px 12px' }}>
            <div style={{ fontSize: '0.68rem', fontWeight: 600, color: 'var(--so-text-muted)', textTransform: 'uppercase' }}>
              1171 Bahan Baku (Net)
            </div>
            <div style={{ fontSize: '0.96rem', fontWeight: 800, color: 'var(--so-text)', marginTop: '2px', fontVariantNumeric: 'tabular-nums' }}>
              {formatRp(tabValuationSummary.bahanBakuNet)}
            </div>
          </div>

          <div style={{ background: 'var(--so-surface)', border: '1px solid var(--so-border)', borderRadius: '10px', padding: '10px 12px' }}>
            <div style={{ fontSize: '0.68rem', fontWeight: 600, color: 'var(--so-text-muted)', textTransform: 'uppercase' }}>
              1175 Barang Jadi (Net)
            </div>
            <div style={{ fontSize: '0.96rem', fontWeight: 800, color: 'var(--so-text)', marginTop: '2px', fontVariantNumeric: 'tabular-nums' }}>
              {formatRp(tabValuationSummary.barangJadiNet)}
            </div>
          </div>

          <div style={{ background: 'var(--so-surface)', border: '1px solid var(--so-border)', borderRadius: '10px', padding: '10px 12px' }}>
            <div style={{ fontSize: '0.68rem', fontWeight: 600, color: 'var(--so-text-muted)', textTransform: 'uppercase' }}>
              Total Diff Loss
            </div>
            <div style={{ fontSize: '0.96rem', fontWeight: 800, color: 'var(--so-red)', marginTop: '2px', fontVariantNumeric: 'tabular-nums' }}>
              {formatRpPlain(tabValuationSummary.totalLoss)}
            </div>
          </div>

          <div style={{ background: 'var(--so-surface)', border: '1px solid var(--so-border)', borderRadius: '10px', padding: '10px 12px' }}>
            <div style={{ fontSize: '0.68rem', fontWeight: 600, color: 'var(--so-text-muted)', textTransform: 'uppercase' }}>
              Total Diff Gain
            </div>
            <div style={{ fontSize: '0.96rem', fontWeight: 800, color: 'var(--so-green)', marginTop: '2px', fontVariantNumeric: 'tabular-nums' }}>
              {formatRpPlain(tabValuationSummary.totalGain)}
            </div>
          </div>
        </section>

        {/* ACTION PANEL SESUAI TAB AKTIF */}
        {activeRecapTab === 'total' ? (
          /* STEP 1: ACCOUNTING CHECK & AUTO DRAFT JE */
          <section
            style={{
              background: 'var(--so-surface)',
              border: '1px solid var(--so-border)',
              borderRadius: '12px',
              padding: '14px 16px',
              display: 'flex',
              flexDirection: 'column',
              gap: '11px'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '9px' }}>
                <div
                  style={{
                    width: '32px',
                    height: '32px',
                    borderRadius: '8px',
                    background: 'var(--so-accent-bg)',
                    color: 'var(--so-accent-text)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0
                  }}
                >
                  <ShieldCheck size={17} />
                </div>
                <div>
                  <div style={{ fontSize: '0.86rem', fontWeight: 700, color: 'var(--so-text)' }}>
                    Step 1 · Accounting Check &amp; Draft Journal Entry
                  </div>
                  <div style={{ fontSize: '0.71rem', color: 'var(--so-text-muted)' }}>
                    1171 Bahan Baku (Greige/Kain) · 1175 Barang Jadi (Kerudung) ↔ Diff Loss / Gain
                  </div>
                </div>
              </div>
              <span
                style={{
                  padding: '3px 9px',
                  borderRadius: '999px',
                  background: selectedKeys.length > 0 ? 'var(--so-accent-bg)' : 'var(--so-surface-subtle)',
                  color: selectedKeys.length > 0 ? 'var(--so-accent-text)' : 'var(--so-text-muted)',
                  border: '1px solid var(--so-border-strong)',
                  fontSize: '0.72rem',
                  fontWeight: 700
                }}
              >
                {selectedKeys.length} SKU dicentang
              </span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))', gap: '8px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.7rem', fontWeight: 600, color: 'var(--so-text-muted)', marginBottom: '3px' }}>
                  Nama Accounting
                </label>
                <input
                  type="text"
                  value={checkerName}
                  onChange={(e) => handleCheckerNameChange(e.target.value)}
                  placeholder="Nama pemeriksa..."
                  style={{ width: '100%', padding: '7px 9px', borderRadius: '8px', border: '1px solid var(--so-border-strong)', background: 'var(--so-surface-subtle)', color: 'var(--so-text)', fontSize: '0.8rem' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.7rem', fontWeight: 600, color: 'var(--so-text-muted)', marginBottom: '3px' }}>
                  PIN Accounting
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  value={accountingPin}
                  onChange={(e) => setAccountingPin(e.target.value)}
                  placeholder="Masukkan PIN..."
                  style={{ width: '100%', padding: '7px 9px', borderRadius: '8px', border: '1px solid var(--so-border-strong)', background: 'var(--so-surface-subtle)', color: 'var(--so-text)', fontSize: '0.8rem' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.7rem', fontWeight: 600, color: 'var(--so-text-muted)', marginBottom: '3px' }}>
                  Tanggal JE
                </label>
                <input
                  type="date"
                  value={jeDate}
                  onChange={(e) => setJeDate(e.target.value)}
                  style={{ width: '100%', padding: '6px 8px', borderRadius: '8px', border: '1px solid var(--so-border-strong)', background: 'var(--so-surface-subtle)', color: 'var(--so-text)', fontSize: '0.78rem' }}
                />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '8px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.7rem', fontWeight: 600, color: 'var(--so-text-muted)', marginBottom: '3px' }}>
                  Akun Difference Loss (Fisik &lt; Odoo)
                </label>
                <select
                  value={lossAccountId}
                  onChange={(e) => setLossAccountId(Number(e.target.value))}
                  style={{ width: '100%', padding: '7px 8px', borderRadius: '8px', border: '1px solid var(--so-border-strong)', background: 'var(--so-surface-subtle)', color: 'var(--so-text)', fontSize: '0.74rem' }}
                >
                  {SO_LOSS_ACCOUNT_OPTIONS.map((a) => (
                    <option key={a.id} value={a.id}>{a.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.7rem', fontWeight: 600, color: 'var(--so-text-muted)', marginBottom: '3px' }}>
                  Akun Difference Gain (Fisik &gt; Odoo)
                </label>
                <select
                  value={gainAccountId}
                  onChange={(e) => setGainAccountId(Number(e.target.value))}
                  style={{ width: '100%', padding: '7px 8px', borderRadius: '8px', border: '1px solid var(--so-border-strong)', background: 'var(--so-surface-subtle)', color: 'var(--so-text)', fontSize: '0.74rem' }}
                >
                  {SO_GAIN_ACCOUNT_OPTIONS.map((a) => (
                    <option key={a.id} value={a.id}>{a.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.7rem', fontWeight: 600, color: 'var(--so-text-muted)', marginBottom: '3px' }}>
                  Jurnal
                </label>
                <select
                  value={journalId}
                  onChange={(e) => setJournalId(Number(e.target.value))}
                  style={{ width: '100%', padding: '7px 8px', borderRadius: '8px', border: '1px solid var(--so-border-strong)', background: 'var(--so-surface-subtle)', color: 'var(--so-text)', fontSize: '0.74rem' }}
                >
                  {SO_JOURNAL_OPTIONS.map((j) => (
                    <option key={j.id} value={j.id}>{j.label}</option>
                  ))}
                </select>
              </div>
            </div>

            {/* Live Rupiah Preview for Selected Items */}
            {selectedKeys.length > 0 && (
              <div
                style={{
                  padding: '8px 10px',
                  borderRadius: '9px',
                  background: 'var(--so-list-bg)',
                  border: '1px solid var(--so-border)',
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))',
                  gap: '6px',
                  fontSize: '0.72rem'
                }}
              >
                <div>
                  <div style={{ color: 'var(--so-text-muted)' }}>1171 Bahan Baku</div>
                  <div style={{ fontWeight: 700, color: 'var(--so-text)' }}>{formatRp(selectedValuation.bahanBakuNet)}</div>
                </div>
                <div>
                  <div style={{ color: 'var(--so-text-muted)' }}>1175 Barang Jadi</div>
                  <div style={{ fontWeight: 700, color: 'var(--so-text)' }}>{formatRp(selectedValuation.barangJadiNet)}</div>
                </div>
                <div>
                  <div style={{ color: 'var(--so-text-muted)' }}>Diff Loss</div>
                  <div style={{ fontWeight: 700, color: 'var(--so-red)' }}>{formatRpPlain(selectedValuation.totalLoss)}</div>
                </div>
                <div>
                  <div style={{ color: 'var(--so-text-muted)' }}>Diff Gain</div>
                  <div style={{ fontWeight: 700, color: 'var(--so-green)' }}>{formatRpPlain(selectedValuation.totalGain)}</div>
                </div>
              </div>
            )}

            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <button
                type="button"
                disabled={checkingAccounting || selectedKeys.length === 0}
                onClick={() => handleAccountingCheck(true)}
                style={{
                  flex: '1 1 200px',
                  padding: '9px 12px',
                  borderRadius: '9px',
                  border: 'none',
                  background: 'var(--so-accent-bg)',
                  color: 'var(--so-accent-text)',
                  fontSize: '0.77rem',
                  fontWeight: 700,
                  cursor: checkingAccounting || selectedKeys.length === 0 ? 'not-allowed' : 'pointer',
                  opacity: checkingAccounting || selectedKeys.length === 0 ? 0.45 : 1,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px'
                }}
              >
                <FileCheck2 size={14} />
                <span>{checkingAccounting ? 'Memproses...' : 'Buat Draft JE & Checked'}</span>
              </button>

              <button
                type="button"
                disabled={checkingAccounting || selectedKeys.length === 0}
                onClick={() => handleAccountingCheck(false)}
                style={{
                  padding: '9px 11px',
                  borderRadius: '9px',
                  border: '1px solid var(--so-border-strong)',
                  background: 'var(--so-surface-subtle)',
                  color: 'var(--so-text)',
                  fontSize: '0.75rem',
                  fontWeight: 600,
                  cursor: checkingAccounting || selectedKeys.length === 0 ? 'not-allowed' : 'pointer',
                  opacity: checkingAccounting || selectedKeys.length === 0 ? 0.45 : 1
                }}
              >
                Checked Tanpa JE
              </button>

              <button
                type="button"
                disabled={checkingAccounting || selectedKeys.length === 0}
                onClick={handleAccountingUncheck}
                style={{
                  padding: '9px 10px',
                  borderRadius: '9px',
                  border: '1px solid var(--so-red-border)',
                  background: 'var(--so-red-bg)',
                  color: 'var(--so-red)',
                  fontSize: '0.74rem',
                  fontWeight: 600,
                  cursor: checkingAccounting || selectedKeys.length === 0 ? 'not-allowed' : 'pointer',
                  opacity: checkingAccounting || selectedKeys.length === 0 ? 0.45 : 1
                }}
              >
                Uncheck
              </button>
            </div>

            {lastJeResult?.created && (
              <div
                style={{
                  padding: '9px 11px',
                  borderRadius: '9px',
                  background: 'var(--so-green-bg)',
                  border: '1px solid var(--so-green-border)',
                  color: 'var(--so-green)',
                  fontSize: '0.74rem',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '8px',
                  flexWrap: 'wrap'
                }}
              >
                <span>
                  Draft JE dibuat: <strong>{lastJeResult.je_name}</strong> ({lastJeResult.valued_item_count} SKU · Loss {formatRpPlain(lastJeResult.total_loss)} / Gain {formatRpPlain(lastJeResult.total_gain)})
                </span>
                {lastJeResult.je_url && (
                  <a
                    href={lastJeResult.je_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ fontWeight: 700, color: 'var(--so-green)', textDecoration: 'underline', display: 'inline-flex', alignItems: 'center', gap: '3px' }}
                  >
                    <span>Buka JE di Odoo</span>
                    <ExternalLink size={12} />
                  </a>
                )}
              </div>
            )}
          </section>
        ) : (
          /* STEP 2: WAREHOUSE PHYSICAL INVENTORY UPLOAD (KHUSUS TAB SUDAH ACC ACCOUNTING) */
          <section
            style={{
              background: 'var(--so-surface)',
              border: '1px solid var(--so-green-border)',
              borderRadius: '12px',
              padding: '14px 16px',
              display: 'flex',
              flexDirection: 'column',
              gap: '11px'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '9px' }}>
                <div
                  style={{
                    width: '32px',
                    height: '32px',
                    borderRadius: '8px',
                    background: warehouseUploadAllowed ? 'var(--so-green-bg)' : 'var(--so-surface-subtle)',
                    border: `1px solid ${warehouseUploadAllowed ? 'var(--so-green-border)' : 'var(--so-border-strong)'}`,
                    color: warehouseUploadAllowed ? 'var(--so-green)' : 'var(--so-text-muted)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0
                  }}
                >
                  {warehouseUploadAllowed ? <Database size={17} /> : <Lock size={16} />}
                </div>
                <div>
                  <div style={{ fontSize: '0.86rem', fontWeight: 700, color: 'var(--so-text)' }}>
                    Step 2 · Gudang Isi Counted ke Odoo
                  </div>
                  <div style={{ fontSize: '0.71rem', color: 'var(--so-text-muted)' }}>
                    Terkunci — hanya SKU yang sudah <strong>✓ Checked Accounting</strong> yang bisa di-upload.
                  </div>
                </div>
              </div>

              {statusCounts.checked > 0 && (
                <button
                  type="button"
                  onClick={selectOnlyChecked}
                  style={{
                    padding: '4px 9px',
                    borderRadius: '8px',
                    border: '1px solid var(--so-green-border)',
                    background: 'var(--so-green-bg)',
                    color: 'var(--so-green)',
                    fontSize: '0.71rem',
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                >
                  Pilih yg Checked ({statusCounts.checked})
                </button>
              )}
            </div>

            {selectedKeys.length > 0 && selectedValuation.unapprovedCount > 0 && (
              <div
                style={{
                  padding: '8px 10px',
                  borderRadius: '9px',
                  background: 'var(--so-amber-bg)',
                  border: '1px solid var(--so-amber-border)',
                  color: 'var(--so-amber)',
                  fontSize: '0.74rem',
                  fontWeight: 600,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '7px'
                }}
              >
                <Lock size={14} style={{ flexShrink: 0 }} />
                <span>
                  {selectedValuation.unapprovedCount} dari {selectedKeys.length} SKU yang dicentang <strong>belum Checked Accounting</strong> — tombol upload Gudang terkunci sampai Step 1 selesai.
                </span>
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.76rem', color: 'var(--so-text-2)', fontWeight: 600, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={zeroOtherLotsOnSelected}
                  onChange={(e) => setZeroOtherLotsOnSelected(e.target.checked)}
                />
                Nol-kan lot lama pada produk yang dipilih jika ada lot lain di gudang sama
              </label>

              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  fontSize: '0.76rem',
                  color: canZeroWholeSheet ? 'var(--so-amber)' : 'var(--so-text-muted)',
                  fontWeight: 600,
                  cursor: canZeroWholeSheet ? 'pointer' : 'not-allowed',
                  opacity: canZeroWholeSheet ? 1 : 0.65
                }}
              >
                <input
                  type="checkbox"
                  disabled={!canZeroWholeSheet}
                  checked={zeroUncountedInSheet}
                  onChange={(e) => setZeroUncountedInSheet(e.target.checked)}
                />
                {canZeroWholeSheet
                  ? `Nol-kan juga produk LAIN di sheet ${filterSheet} (${filterWarehouse}) yang tidak terhitung`
                  : 'Filter 1 Gudang + 1 Sheet dulu jika ingin men-nolkan produk lain yang tidak terhitung'}
              </label>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginTop: 'auto' }}>
              <button
                type="button"
                disabled={pushingOdoo || !warehouseUploadAllowed}
                onClick={() => handlePushSelectedOdoo(false)}
                style={{
                  flex: '1 1 180px',
                  padding: '9px 12px',
                  borderRadius: '9px',
                  border: '1px solid var(--so-border-strong)',
                  background: 'var(--so-surface-subtle)',
                  color: 'var(--so-text)',
                  fontSize: '0.76rem',
                  fontWeight: 700,
                  cursor: pushingOdoo || !warehouseUploadAllowed ? 'not-allowed' : 'pointer',
                  opacity: pushingOdoo || !warehouseUploadAllowed ? 0.45 : 1
                }}
              >
                {pushingOdoo ? 'Memproses...' : '1. Isi Counted Odoo Saja'}
              </button>

              <button
                type="button"
                disabled={pushingOdoo || !warehouseUploadAllowed}
                onClick={() => handlePushSelectedOdoo(true)}
                style={{
                  flex: '1 1 180px',
                  padding: '9px 12px',
                  borderRadius: '9px',
                  border: 'none',
                  background: 'var(--so-green)',
                  color: '#ffffff',
                  fontSize: '0.76rem',
                  fontWeight: 700,
                  cursor: pushingOdoo || !warehouseUploadAllowed ? 'not-allowed' : 'pointer',
                  opacity: pushingOdoo || !warehouseUploadAllowed ? 0.45 : 1
                }}
              >
                {pushingOdoo ? 'Memproses...' : '2. Isi Counted + Apply'}
              </button>
            </div>

            {odooResult?.report?.length > 0 && (
              <div
                style={{
                  background: 'var(--so-surface-subtle)',
                  borderRadius: '9px',
                  padding: '8px 10px',
                  border: '1px solid var(--so-border)',
                  maxHeight: '160px',
                  overflowY: 'auto',
                  fontSize: '0.72rem',
                  color: 'var(--so-text)'
                }}
              >
                {odooResult.report.map((r) => (
                  <div
                    key={r.quant_id || `${r.warehouse_code}-${r.product_id}-${r.lot_name || ''}`}
                    style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0', borderBottom: '1px solid var(--so-border)', gap: '8px', flexWrap: 'wrap' }}
                  >
                    <span>
                      <strong>[{r.warehouse_code}] {r.product_name}</strong>
                      {r.lot_name ? ` [Lot: ${r.lot_name}]` : ''}
                    </span>
                    <span>
                      {formatNum(r.previous_on_hand)} → <strong style={{ color: 'var(--so-green)' }}>{formatNum(r.counted_set_to)}</strong>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Status Koneksi Ringkas */}
        {refSheetMeta && (
          <div style={{ fontSize: '0.73rem', color: 'var(--so-text-muted)', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', padding: '0 2px' }}>
            <FileSpreadsheet size={14} style={{ color: 'var(--so-green)' }} />
            <span>
              Google Sheets aktif · Pembanding Sheet 2027: <strong>{formatNum(refSheetMeta.sku_count)} SKU</strong> ({refSheetMeta.tabs_scanned} tab)
            </span>
          </div>
        )}

        {/* Tabel Rekap + Status Accounting + Checkbox */}
        <section
          style={{
            width: '100%',
            minWidth: 0,
            maxWidth: '100%',
            background: 'var(--so-surface)',
            border: '1px solid var(--so-border)',
            borderRadius: '12px',
            overflow: 'hidden'
          }}
        >
          <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--so-border)', display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
              <div style={{ position: 'relative', flex: '1 1 260px', minWidth: '220px' }}>
                <Search size={14} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: 'var(--so-text-muted)' }} />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Cari SKU, Nama Produk, Lot, Pemeriksa, atau No. JE..."
                  style={{
                    width: '100%',
                    padding: '8px 12px 8px 32px',
                    borderRadius: '9px',
                    border: '1px solid var(--so-border-strong)',
                    background: 'var(--so-surface-subtle)',
                    color: 'var(--so-text)',
                    fontSize: '0.88rem',
                    outline: 'none'
                  }}
                />
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <select
                  value={pageSize}
                  onChange={(e) => setPageSize(Number(e.target.value))}
                  style={{
                    padding: '7px 9px',
                    borderRadius: '8px',
                    border: '1px solid var(--so-border-strong)',
                    background: 'var(--so-surface-subtle)',
                    color: 'var(--so-text)',
                    fontSize: '0.76rem',
                    fontWeight: 600
                  }}
                >
                  <option value={25}>25 / hal</option>
                  <option value={50}>50 / hal</option>
                  <option value={100}>100 / hal</option>
                </select>

                {selectableRecaps.length > 0 && (
                  <button
                    type="button"
                    onClick={toggleSelectAll}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '7px 11px',
                      borderRadius: '8px',
                      border: '1px solid var(--so-border-strong)',
                      background: 'var(--so-surface-subtle)',
                      color: 'var(--so-text)',
                      fontSize: '0.75rem',
                      fontWeight: 700,
                      cursor: 'pointer'
                    }}
                  >
                    {allSelectableSelected ? <CheckSquare size={14} /> : <Square size={14} />}
                    <span>{allSelectableSelected ? 'Batal Pilih Semua' : `Pilih Semua (${selectableRecaps.length})`}</span>
                  </button>
                )}
              </div>
            </div>

            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
              <select
                value={filterWarehouse}
                onChange={(e) => setFilterWarehouse(e.target.value)}
                style={{
                  maxWidth: '100%',
                  flex: '1 1 180px',
                  padding: '7px 10px',
                  borderRadius: '8px',
                  border: '1px solid var(--so-border-strong)',
                  background: 'var(--so-surface-subtle)',
                  color: 'var(--so-text)',
                  fontSize: '0.77rem',
                  fontWeight: 600
                }}
              >
                <option value="">Semua Gudang (WHGB, WHSX, WHRDM)</option>
                {SO_WAREHOUSES.map((w) => (
                  <option key={w.code} value={w.code}>{w.code} — {w.name}</option>
                ))}
              </select>

              <select
                value={filterSheet}
                onChange={(e) => setFilterSheet(e.target.value)}
                style={{
                  maxWidth: '100%',
                  flex: '1 1 160px',
                  padding: '7px 10px',
                  borderRadius: '8px',
                  border: '1px solid var(--so-border-strong)',
                  background: 'var(--so-surface-subtle)',
                  color: 'var(--so-text)',
                  fontSize: '0.77rem',
                  fontWeight: 600
                }}
              >
                <option value="">Semua Sheet ({SO_SHEETS.length} Tab)</option>
                {SO_SHEETS.map((s) => {
                  const st = summaryBySheet[s.key];
                  return (
                    <option key={s.key} value={s.key}>
                      {s.label}
                      {st
                        ? ` (${st.entries} input${st.total_rolls > 0 ? ` · ${formatNum(st.total_rolls)} roll` : ''})`
                        : ''}
                    </option>
                  );
                })}
              </select>

              <select
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value)}
                style={{
                  maxWidth: '100%',
                  flex: '1 1 175px',
                  padding: '7px 10px',
                  borderRadius: '8px',
                  border: '1px solid var(--so-border-strong)',
                  background: 'var(--so-surface-subtle)',
                  color: 'var(--so-text)',
                  fontSize: '0.77rem',
                  fontWeight: 600
                }}
              >
                {activeRecapTab === 'approved' ? (
                  <>
                    <option value="">Semua Status ACC ({approvedTotalCount})</option>
                    <option value="checked">✓ Siap Upload Gudang ({statusCounts.checked})</option>
                    <option value="uploaded">✓ Sudah Upload Odoo ({statusCounts.uploaded})</option>
                  </>
                ) : (
                  <>
                    <option value="">Semua Status Accounting</option>
                    <option value="pending">Belum Cek Accounting ({statusCounts.pending})</option>
                    <option value="checked">✓ Checked — Siap Upload ({statusCounts.checked})</option>
                    <option value="uploaded">✓ Sudah Upload Odoo ({statusCounts.uploaded})</option>
                    <option value="stale">⚠ Qty Berubah — Cek Ulang ({statusCounts.stale})</option>
                  </>
                )}
              </select>

              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '0.75rem', color: 'var(--so-text-2)', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={onlyDiff}
                  onChange={(e) => setOnlyDiff(e.target.checked)}
                />
                Hanya selisih
              </label>

              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '0.75rem', color: 'var(--so-text-2)', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={includeOdoo}
                  onChange={(e) => setIncludeOdoo(e.target.checked)}
                />
                Odoo
              </label>

              {refSheetConnected && (
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '0.75rem', color: 'var(--so-text-2)', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={includeRefSheet}
                    onChange={(e) => setIncludeRefSheet(e.target.checked)}
                  />
                  Sheet 2027
                </label>
              )}
            </div>
          </div>

          <div style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
            <table style={{ width: '100%', minWidth: refSheetConnected ? '1120px' : '920px', borderCollapse: 'collapse', fontSize: '0.77rem', textAlign: 'left' }}>
              <thead>
                <tr style={{ background: 'var(--so-surface-subtle)', borderBottom: '1px solid var(--so-border)', color: 'var(--so-text-muted)', fontSize: '0.68rem', textTransform: 'uppercase' }}>
                  <th style={{ padding: '10px 8px 10px 14px', width: '34px' }}>
                    <input
                      type="checkbox"
                      checked={allSelectableSelected}
                      disabled={selectableRecaps.length === 0}
                      onChange={toggleSelectAll}
                    />
                  </th>
                  <th style={{ padding: '10px 8px' }}>Status Accounting</th>
                  <th style={{ padding: '10px 8px' }}>Sheet / Gudang</th>
                  <th style={{ padding: '10px 8px' }}>Produk - Variant</th>
                  <th style={{ padding: '10px 8px' }}>Lot</th>
                  <th style={{ padding: '10px 8px', textAlign: 'right' }}>Total Fisik</th>
                  <th style={{ padding: '10px 8px', textAlign: 'right' }}>Roll</th>
                  <th style={{ padding: '10px 8px', textAlign: 'right' }}>On Hand Odoo</th>
                  <th style={{ padding: '10px 8px', textAlign: 'right' }}>Fisik - Odoo</th>
                  <th style={{ padding: '10px 8px', textAlign: 'right' }}>Nilai Selisih</th>
                  {refSheetConnected && (
                    <>
                      <th style={{ padding: '10px 8px', textAlign: 'right' }}>Sheet 2027</th>
                      <th style={{ padding: '10px 8px', textAlign: 'right' }}>Fisik - Sheet</th>
                      <th style={{ padding: '10px 8px', textAlign: 'right' }}>Odoo - Sheet</th>
                    </>
                  )}
                  <th style={{ padding: '10px 14px 10px 8px' }}>Petugas</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={refSheetConnected ? 14 : 11} style={{ padding: '28px', textAlign: 'center', color: 'var(--so-text-muted)' }}>
                      Memuat data rekap...
                    </td>
                  </tr>
                ) : filteredRecaps.length === 0 ? (
                  <tr>
                    <td colSpan={refSheetConnected ? 14 : 11} style={{ padding: '28px', textAlign: 'center', color: 'var(--so-text-muted)' }}>
                      {activeRecapTab === 'approved' && approvedTotalCount === 0
                        ? 'Belum ada SKU yang di-ACC Accounting. Buka tab "1. Rekapan Total" untuk proses cek & ACC Accounting terlebih dahulu.'
                        : recaps.length === 0
                          ? 'Belum ada data input Stock Opname pada filter ini.'
                          : 'Tidak ada data cocok dengan pencarian / filter status.'}
                    </td>
                  </tr>
                ) : (
                  pagedRecaps.map((r) => {
                    const canSelect = Boolean(r.odoo_product_id);
                    const checked = selectedKeySet.has(r.key);
                    const st = r.approval_status || 'pending';
                    return (
                      <tr
                        key={r.key}
                        onClick={() => canSelect && toggleSelectKey(r.key)}
                        style={{
                          borderBottom: '1px solid var(--so-border)',
                          background: checked ? 'var(--so-list-bg)' : 'transparent',
                          cursor: canSelect ? 'pointer' : 'default'
                        }}
                      >
                        <td style={{ padding: '9px 8px 9px 14px' }} onClick={(e) => e.stopPropagation()}>
                          {canSelect ? (
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleSelectKey(r.key)}
                            />
                          ) : (
                            <span title="Input manual" style={{ color: 'var(--so-text-muted)' }}>—</span>
                          )}
                        </td>

                        {/* Indikator Status Accounting */}
                        <td style={{ padding: '9px 8px', whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                          {!canSelect ? (
                            <span style={{ fontSize: '0.68rem', color: 'var(--so-text-muted)' }}>Manual</span>
                          ) : st === 'uploaded' ? (
                            <div>
                              <span style={{ display: 'inline-block', padding: '2px 7px', borderRadius: '999px', fontSize: '0.67rem', fontWeight: 700, background: 'var(--so-accent-bg)', color: 'var(--so-accent-text)' }}>
                                ✓ {r.approval_label}
                              </span>
                              <div style={{ fontSize: '0.64rem', color: 'var(--so-text-muted)', marginTop: '2px' }}>
                                Cek: {r.approval?.checked_by}
                                {r.approval?.je_url ? (
                                  <>
                                    {' · '}
                                    <a href={r.approval.je_url} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--so-text)', textDecoration: 'underline' }}>
                                      {r.approval.je_name}
                                    </a>
                                  </>
                                ) : r.approval?.je_name ? ` · ${r.approval.je_name}` : ''}
                              </div>
                            </div>
                          ) : st === 'checked' ? (
                            <div>
                              <span style={{ display: 'inline-block', padding: '2px 7px', borderRadius: '999px', fontSize: '0.67rem', fontWeight: 700, background: 'var(--so-green-bg)', color: 'var(--so-green)', border: '1px solid var(--so-green-border)' }}>
                                ✓ Checked Accounting
                              </span>
                              <div style={{ fontSize: '0.64rem', color: 'var(--so-text-muted)', marginTop: '2px' }}>
                                {r.approval?.checked_by}
                                {r.approval?.je_url ? (
                                  <>
                                    {' · '}
                                    <a href={r.approval.je_url} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--so-green)', fontWeight: 600, textDecoration: 'underline' }}>
                                      {r.approval.je_name}
                                    </a>
                                  </>
                                ) : r.approval?.je_name ? ` · ${r.approval.je_name}` : ''}
                              </div>
                            </div>
                          ) : st === 'stale' ? (
                            <div>
                              <span style={{ display: 'inline-block', padding: '2px 7px', borderRadius: '999px', fontSize: '0.67rem', fontWeight: 700, background: 'var(--so-amber-bg)', color: 'var(--so-amber)', border: '1px solid var(--so-amber-border)' }}>
                                ⚠ Qty Berubah
                              </span>
                              <div style={{ fontSize: '0.64rem', color: 'var(--so-amber)', marginTop: '2px' }}>
                                Cek dulu: {formatNum(r.approval?.checked_qty)}
                              </div>
                            </div>
                          ) : (
                            <span style={{ display: 'inline-block', padding: '2px 7px', borderRadius: '999px', fontSize: '0.67rem', fontWeight: 600, background: 'var(--so-surface-subtle)', color: 'var(--so-text-muted)', border: '1px solid var(--so-border-strong)' }}>
                              Belum Cek
                            </span>
                          )}
                        </td>

                        <td style={{ padding: '9px 8px', whiteSpace: 'nowrap' }}>
                          <div style={{ fontWeight: 700, color: 'var(--so-text)' }}>{r.sheet}</div>
                          <div style={{ fontSize: '0.68rem', color: 'var(--so-text-muted)' }}>
                            {r.warehouse_code} · Akun {r.inv_account_code}
                          </div>
                        </td>

                        <td style={{ padding: '9px 8px' }}>
                          <div style={{ fontWeight: 600, color: 'var(--so-text)' }}>{r.product_name}</div>
                          <div style={{ fontSize: '0.67rem', color: 'var(--so-text-muted)' }}>
                            {r.is_manual ? 'INPUT MANUAL' : `SKU: ${r.sku}`}
                            {r.unit_cost !== null ? ` · Cost: ${formatRpPlain(r.unit_cost)}` : ''}
                          </div>
                        </td>

                        <td style={{ padding: '9px 8px', color: 'var(--so-text-2)', whiteSpace: 'nowrap' }}>
                          {r.lot_name || '—'}
                        </td>

                        <td style={{ padding: '9px 8px', textAlign: 'right', fontWeight: 800, color: 'var(--so-text)', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                          {formatNum(r.total_qty)} {r.uom}
                        </td>

                        <td style={{ padding: '9px 8px', textAlign: 'right', fontWeight: 700, color: r.total_rolls > 0 ? 'var(--so-text)' : 'var(--so-text-muted)', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                          {r.total_rolls > 0 ? `${formatNum(r.total_rolls)} roll` : '—'}
                        </td>

                        <td style={{ padding: '9px 8px', textAlign: 'right', color: 'var(--so-text-2)', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                          {formatNum(r.odoo_on_hand)}
                        </td>

                        <td
                          style={{
                            padding: '9px 8px',
                            textAlign: 'right',
                            fontWeight: 700,
                            whiteSpace: 'nowrap',
                            fontVariantNumeric: 'tabular-nums',
                            color: r.diff_qty > 0 ? 'var(--so-green)' : r.diff_qty < 0 ? 'var(--so-red)' : 'var(--so-text-muted)'
                          }}
                        >
                          {r.diff_qty === null ? '—' : `${r.diff_qty > 0 ? '+' : ''}${formatNum(r.diff_qty)}`}
                        </td>

                        <td
                          style={{
                            padding: '9px 8px',
                            textAlign: 'right',
                            fontWeight: 700,
                            whiteSpace: 'nowrap',
                            fontVariantNumeric: 'tabular-nums',
                            color: r.diff_value > 0 ? 'var(--so-green)' : r.diff_value < 0 ? 'var(--so-red)' : 'var(--so-text-muted)'
                          }}
                        >
                          {formatRp(r.diff_value)}
                        </td>

                        {refSheetConnected && (
                          <>
                            <td style={{ padding: '9px 8px', textAlign: 'right', color: 'var(--so-text-2)', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                              {formatNum(r.ref_sheet_stock)}
                              {r.ref_sheet_scope === 'all' && (
                                <span style={{ display: 'block', fontSize: '0.6rem', color: 'var(--so-text-muted)' }}>
                                  total sheet
                                </span>
                              )}
                            </td>
                            <td
                              style={{
                                padding: '9px 8px',
                                textAlign: 'right',
                                fontWeight: 700,
                                whiteSpace: 'nowrap',
                                fontVariantNumeric: 'tabular-nums',
                                color: r.diff_ref_sheet > 0 ? 'var(--so-green)' : r.diff_ref_sheet < 0 ? 'var(--so-red)' : 'var(--so-text-muted)'
                              }}
                            >
                              {r.diff_ref_sheet === null
                                ? '—'
                                : `${r.diff_ref_sheet > 0 ? '+' : ''}${formatNum(r.diff_ref_sheet)}`}
                            </td>
                            <td
                              style={{
                                padding: '9px 8px',
                                textAlign: 'right',
                                fontWeight: 700,
                                whiteSpace: 'nowrap',
                                fontVariantNumeric: 'tabular-nums',
                                color: r.diff_odoo_vs_sheet !== null && r.diff_odoo_vs_sheet !== 0 ? 'var(--so-amber)' : 'var(--so-text-muted)'
                              }}
                            >
                              {r.diff_odoo_vs_sheet === null
                                ? '—'
                                : `${r.diff_odoo_vs_sheet > 0 ? '+' : ''}${formatNum(r.diff_odoo_vs_sheet)}`}
                            </td>
                          </>
                        )}

                        <td style={{ padding: '9px 14px 9px 8px', fontSize: '0.72rem', color: 'var(--so-text-2)' }}>
                          {(r.counters || []).join(', ')} ({r.entry_count}x)
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {filteredRecaps.length > 0 && (
            <div
              style={{
                padding: '10px 16px',
                borderTop: '1px solid var(--so-border)',
                background: 'var(--so-surface-subtle)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '10px',
                flexWrap: 'wrap',
                fontSize: '0.75rem',
                color: 'var(--so-text-muted)'
              }}
            >
              <span>
                Menampilkan <strong>{(safePage - 1) * pageSize + 1}</strong>–
                <strong>{Math.min(safePage * pageSize, filteredRecaps.length)}</strong> dari{' '}
                <strong>{filteredRecaps.length}</strong> item
                {filteredRecaps.length !== recaps.length ? ` (difilter dari ${recaps.length})` : ''}
              </span>

              {totalPages > 1 && (
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '3px',
                      padding: '5px 10px',
                      borderRadius: '7px',
                      border: '1px solid var(--so-border-strong)',
                      background: 'var(--so-surface)',
                      color: 'var(--so-text)',
                      fontSize: '0.74rem',
                      fontWeight: 600,
                      cursor: safePage <= 1 ? 'not-allowed' : 'pointer',
                      opacity: safePage <= 1 ? 0.45 : 1
                    }}
                  >
                    <ChevronLeft size={14} />
                    Prev
                  </button>
                  <span style={{ fontWeight: 700, color: 'var(--so-text)', padding: '0 6px' }}>
                    Halaman {safePage} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '3px',
                      padding: '5px 10px',
                      borderRadius: '7px',
                      border: '1px solid var(--so-border-strong)',
                      background: 'var(--so-surface)',
                      color: 'var(--so-text)',
                      fontSize: '0.74rem',
                      fontWeight: 600,
                      cursor: safePage >= totalPages ? 'not-allowed' : 'pointer',
                      opacity: safePage >= totalPages ? 0.45 : 1
                    }}
                  >
                    Next
                    <ChevronRight size={14} />
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      </main>

      {/* MODAL: CEK DUPLIKAT DATA (Admin Review — Tidak Pernah Hapus Otomatis) */}
      {dupModalOpen && (
        <div
          className="so-modal-backdrop"
          onClick={() => setDupModalOpen(false)}
          style={{ alignItems: 'center', padding: '14px' }}
        >
          <div
            className="so-modal-sheet so-slide-up"
            onClick={(e) => e.stopPropagation()}
            style={{
              maxWidth: '780px',
              width: '100%',
              maxHeight: '88dvh',
              borderRadius: '16px',
              padding: '18px',
              gap: '12px'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '10px' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 800, color: 'var(--so-text)', display: 'flex', alignItems: 'center', gap: '7px' }}>
                  <CopyCheck size={18} />
                  <span>Cek Duplikat Data Stock Opname</span>
                </h3>
                <p style={{ margin: '3px 0 0', fontSize: '0.74rem', color: 'var(--so-text-muted)' }}>
                  Cakupan: <strong>{filterWarehouse || 'Semua Gudang'}</strong> · <strong>{filterSheet || 'Semua Sheet'}</strong>
                  {dupReport ? ` · ${formatNum(dupReport.total_rows_scanned)} baris dicek` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDupModalOpen(false)}
                style={{
                  width: '32px',
                  height: '32px',
                  borderRadius: '8px',
                  border: '1px solid var(--so-border)',
                  background: 'var(--so-surface-subtle)',
                  color: 'var(--so-text-muted)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  flexShrink: 0
                }}
              >
                <X size={16} />
              </button>
            </div>

            {/* Filter rentang waktu & Scan Ulang */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', padding: '8px 10px', borderRadius: '10px', background: 'var(--so-surface-subtle)', border: '1px solid var(--so-border)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', fontSize: '0.75rem', color: 'var(--so-text-2)' }}>
                <span style={{ fontWeight: 600 }}>Rentang cek input mirip:</span>
                {[
                  { label: '5 menit', val: 300 },
                  { label: '30 menit', val: 1800 },
                  { label: 'Semua waktu', val: 0 }
                ].map((opt) => (
                  <button
                    key={opt.val}
                    type="button"
                    onClick={() => {
                      setDupWindowSec(opt.val);
                      runDuplicateScan(opt.val);
                    }}
                    style={{
                      padding: '4px 9px',
                      borderRadius: '7px',
                      border: dupWindowSec === opt.val ? '1.5px solid var(--so-accent-bg)' : '1px solid var(--so-border-strong)',
                      background: dupWindowSec === opt.val ? 'var(--so-accent-bg)' : 'var(--so-surface)',
                      color: dupWindowSec === opt.val ? 'var(--so-accent-text)' : 'var(--so-text-2)',
                      fontSize: '0.72rem',
                      fontWeight: 700,
                      cursor: 'pointer'
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => runDuplicateScan(dupWindowSec)}
                disabled={dupLoading}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  padding: '5px 10px',
                  borderRadius: '7px',
                  border: '1px solid var(--so-border-strong)',
                  background: 'var(--so-surface)',
                  color: 'var(--so-text)',
                  fontSize: '0.73rem',
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                <RefreshCw size={13} className={dupLoading ? 'so-spin' : ''} />
                <span>{dupLoading ? 'Mengecek...' : 'Scan Ulang'}</span>
              </button>
            </div>

            {dupNeedSheetSync && sheetConnected && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', padding: '8px 12px', borderRadius: '10px', background: 'var(--so-green-bg)', border: '1px solid var(--so-green-border)', fontSize: '0.75rem', color: 'var(--so-green)' }}>
                <span style={{ fontWeight: 600 }}>Ada baris yang dihapus — klik Sync Sheets agar Google Sheets ikut terupdate.</span>
                <button
                  type="button"
                  onClick={async () => {
                    await handleFullSyncSheet();
                    setDupNeedSheetSync(false);
                  }}
                  disabled={syncingSheet}
                  className="so-sync-btn"
                  style={{ height: '30px', fontSize: '0.72rem' }}
                >
                  <UploadCloud size={13} className={syncingSheet ? 'so-spin' : ''} />
                  <span>{syncingSheet ? 'Syncing...' : 'Sync Sheets Sekarang'}</span>
                </button>
              </div>
            )}

            {/* Hasil Scan */}
            <div style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '14px', paddingRight: '2px' }}>
              {dupLoading && !dupReport ? (
                <div style={{ padding: '32px', textAlign: 'center', color: 'var(--so-text-muted)', fontSize: '0.82rem' }}>
                  Memindai seluruh baris Stock Opname...
                </div>
              ) : dupReport ? (
                <>
                  {/* LEVEL 1: DUPLIKAT SISTEM (PASTI KEMBAR) */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                      <div style={{ fontSize: '0.8rem', fontWeight: 800, color: dupReport.exact_extra_count > 0 ? 'var(--so-red)' : 'var(--so-green)' }}>
                        1. Duplikat Sistem / Pasti Kembar ({dupReport.exact_extra_count} baris ekstra)
                      </div>
                      {dupReport.exact_extra_count > 0 && (
                        <button
                          type="button"
                          disabled={dupDeletingId !== null}
                          onClick={handleDeleteAllExactDuplicates}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            padding: '5px 10px',
                            borderRadius: '7px',
                            border: 'none',
                            background: 'var(--so-red)',
                            color: '#ffffff',
                            fontSize: '0.72rem',
                            fontWeight: 700,
                            cursor: 'pointer'
                          }}
                        >
                          <Trash2 size={12} />
                          <span>Hapus {dupReport.exact_extra_count} Duplikat Sistem</span>
                        </button>
                      )}
                    </div>

                    {dupReport.exact_groups.length === 0 ? (
                      <div style={{ padding: '10px 12px', borderRadius: '9px', background: 'var(--so-green-bg)', border: '1px solid var(--so-green-border)', color: 'var(--so-green)', fontSize: '0.76rem', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <CheckCircle2 size={15} />
                        <span>Aman! Tidak ditemukan duplikat sistem (1 klik masuk 2x) pada {formatNum(dupReport.total_rows_scanned)} baris.</span>
                      </div>
                    ) : (
                      dupReport.exact_groups.map((grp) => (
                        <div key={grp.group_id} style={{ border: '1px solid var(--so-red-border)', borderRadius: '10px', overflow: 'hidden', background: 'var(--so-surface)' }}>
                          <div style={{ padding: '7px 10px', background: 'var(--so-red-bg)', color: 'var(--so-red)', fontSize: '0.72rem', fontWeight: 700, display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                            <span>{grp.reason_label} · {grp.items[0].sheet} ({grp.items[0].warehouse_code})</span>
                            <span>Jeda: {formatGapMs(grp.gap_ms)}</span>
                          </div>
                          {grp.items.map((item, idx) => (
                            <div
                              key={item.id}
                              style={{
                                padding: '8px 10px',
                                borderTop: idx === 0 ? 'none' : '1px solid var(--so-border)',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: '10px',
                                fontSize: '0.74rem'
                              }}
                            >
                              <div style={{ minWidth: 0, flex: 1 }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                  <span style={{ fontSize: '0.66rem', fontWeight: 800, padding: '1px 6px', borderRadius: '999px', background: idx === 0 ? 'var(--so-green-bg)' : 'var(--so-red-bg)', color: idx === 0 ? 'var(--so-green)' : 'var(--so-red)' }}>
                                    {idx === 0 ? `ASLI #${item.id}` : `KEMBAR #${item.id}`}
                                  </span>
                                  <strong style={{ color: 'var(--so-text)' }}>{item.product_name}</strong>
                                </div>
                                <div style={{ color: 'var(--so-text-muted)', fontSize: '0.7rem', marginTop: '2px' }}>
                                  {formatWibTime(item.created_at)} · {item.counter_name} · <strong>{formatNum(item.qty)} {item.uom}</strong>
                                  {item.roll_count > 0 ? ` (${item.roll_count} roll)` : ''}
                                  {item.area_note ? ` · ${item.area_note.slice(0, 60)}` : ''}
                                </div>
                              </div>
                              <button
                                type="button"
                                disabled={dupDeletingId !== null}
                                onClick={() => handleDeleteDuplicateRow(item)}
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                  padding: '5px 9px',
                                  borderRadius: '7px',
                                  border: '1px solid var(--so-red-border)',
                                  background: idx === 0 ? 'transparent' : 'var(--so-red-bg)',
                                  color: 'var(--so-red)',
                                  fontSize: '0.7rem',
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                  flexShrink: 0
                                }}
                              >
                                <Trash2 size={12} />
                                <span>{dupDeletingId === item.id ? '...' : 'Hapus'}</span>
                              </button>
                            </div>
                          ))}
                        </div>
                      ))
                    )}
                  </div>

                  {/* LEVEL 2: INPUT MIRIP BERDEKATAN (PERLU KONFIRMASI PETUGAS) */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <div style={{ fontSize: '0.8rem', fontWeight: 800, color: 'var(--so-amber)' }}>
                      2. Indikasi Input Mirip Berdekatan ({dupReport.near_groups.length} grup · {dupReport.near_extra_count} baris)
                    </div>
                    <div style={{ fontSize: '0.71rem', color: 'var(--so-text-muted)', marginTop: '-4px' }}>
                      Petugas, produk, qty, dan catatan sama dengan klik Simpan terpisah. <strong>Bisa jadi memang 2 tumpukan/karung fisik berbeda</strong> — konfirmasi dulu ke petugas sebelum menghapus.
                    </div>

                    {dupReport.near_groups.length === 0 ? (
                      <div style={{ padding: '10px 12px', borderRadius: '9px', background: 'var(--so-surface-subtle)', border: '1px solid var(--so-border)', color: 'var(--so-text-muted)', fontSize: '0.75rem' }}>
                        Tidak ada input mirip berdekatan dalam rentang waktu ini.
                      </div>
                    ) : (
                      dupReport.near_groups.map((grp) => (
                        <div key={grp.group_id} style={{ border: '1px solid var(--so-amber-border)', borderRadius: '10px', overflow: 'hidden', background: 'var(--so-surface)' }}>
                          <div style={{ padding: '6px 10px', background: 'var(--so-amber-bg)', color: 'var(--so-amber)', fontSize: '0.71rem', fontWeight: 700, display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                            <span>{grp.items[0].sheet} ({grp.items[0].warehouse_code}) · {grp.items[0].counter_name}</span>
                            <span>{grp.items.length}x input · rentang {formatGapMs(grp.gap_ms)}</span>
                          </div>
                          {grp.items.map((item, idx) => (
                            <div
                              key={item.id}
                              style={{
                                padding: '7px 10px',
                                borderTop: idx === 0 ? 'none' : '1px solid var(--so-border)',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: '10px',
                                fontSize: '0.73rem'
                              }}
                            >
                              <div style={{ minWidth: 0, flex: 1 }}>
                                <div style={{ fontWeight: 700, color: 'var(--so-text)' }}>
                                  #{item.id} · {item.product_name}
                                </div>
                                <div style={{ color: 'var(--so-text-muted)', fontSize: '0.69rem', marginTop: '2px' }}>
                                  {formatWibTime(item.created_at)} · <strong>{formatNum(item.qty)} {item.uom}</strong>
                                  {item.roll_count > 0 ? ` (${item.roll_count} roll)` : ''}
                                  {item.lot_name ? ` · Lot: ${item.lot_name}` : ''}
                                  {item.area_note ? ` · ${item.area_note.slice(0, 60)}` : ''}
                                </div>
                              </div>
                              <button
                                type="button"
                                disabled={dupDeletingId !== null}
                                onClick={() => handleDeleteDuplicateRow(item)}
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                  padding: '5px 9px',
                                  borderRadius: '7px',
                                  border: '1px solid var(--so-border-strong)',
                                  background: 'var(--so-surface-subtle)',
                                  color: 'var(--so-red)',
                                  fontSize: '0.7rem',
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                  flexShrink: 0
                                }}
                              >
                                <Trash2 size={12} />
                                <span>{dupDeletingId === item.id ? '...' : 'Hapus'}</span>
                              </button>
                            </div>
                          ))}
                        </div>
                      ))
                    )}
                  </div>
                </>
              ) : null}
            </div>
          </div>
        </div>
      )}

      {/* Floating Toast Notification */}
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
              fontSize: '0.8rem',
              fontWeight: 600,
              lineHeight: 1.35,
              boxShadow: '0 12px 30px rgba(9, 9, 11, 0.35)',
              background: toast.type === 'error' ? '#b91c1c' : '#15803d',
              color: '#ffffff'
            }}
          >
            {toast.type === 'error' ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}
            <span>{toast.text}</span>
          </div>
        </div>
      )}
    </div>
  );
}
