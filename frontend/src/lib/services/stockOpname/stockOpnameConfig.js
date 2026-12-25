export const DEFAULT_SO_LOT = 'SO-2026';
export const QUICK_SO_LOTS = ['SO-2026', '1'];
export const SO_FABRIC_UOMS = ['meter', 'yard', 'kg'];

export const SO_COUNTERS = [
  'LEVI - TEAM 1',
  'REVIANA - TEAM 1',
  'SUCI - TEAM 2',
  'DINDA - TEAM 2',
  'SHANIRA - TEAM 3',
  'HINDA - TEAM 3',
  'LIAH - TEAM 4',
  'YUNIA - TEAM 5',
  'DINI - TEAM KAIN',
  'SITI - TEAM KAIN / GREIGE',
  'JUNI - TEAM GREIGE',
  'KIP - TEAM GREIGE'
];

export const SO_INVENTORY_ACCOUNTS = {
  bahan_baku: { id: 4191, code: '1171', name: '1171 Persediaan Bahan Baku' },
  barang_jadi: { id: 4195, code: '1175', name: '1175 Persediaan Barang Jadi' }
};

export const SO_LOSS_ACCOUNT_OPTIONS = [
  { id: 161, code: '99900006', label: '99900006 Cash Difference Loss (Other Expense)' },
  { id: 152, code: '99900001', label: '99900001 Cash Difference Loss (Expense)' },
  { id: 4379, code: '7299', label: '7299 Biaya Lain-Lain' }
];

export const SO_GAIN_ACCOUNT_OPTIONS = [
  { id: 160, code: '99900005', label: '99900005 Cash Difference Gain (Other Income)' },
  { id: 153, code: '99900002', label: '99900002 Cash Difference Gain (Income)' },
  { id: 4371, code: '7199', label: '7199 Pendapatan Lain-lain' }
];

export const SO_JOURNAL_OPTIONS = [
  { id: 16, code: 'STJ', label: 'STJ — Inventory Valuation' },
  { id: 11, code: 'MISC', label: 'MISC — Miscellaneous Operations' }
];

export function resolveInventoryAccountForItem(sheet, uom = '') {
  const s = String(sheet || '').toUpperCase();
  const u = String(uom || '').toLowerCase();
  if (s === 'GREIGE' || s === 'KAIN' || ['yard', 'meter', 'roll', 'kg', 'm', 'yd'].includes(u)) {
    return SO_INVENTORY_ACCOUNTS.bahan_baku;
  }
  return SO_INVENTORY_ACCOUNTS.barang_jadi;
}

export const SO_WAREHOUSES = [
  { code: 'WHGB', name: 'Gudang Gedebage', locationId: 8, locationName: 'WHGB/Stock' },
  { code: 'WHSX', name: 'Gudang Susantex', locationId: 188, locationName: 'WHSX/Stock' },
  { code: 'WHRDM', name: 'Gudang Raden Mochtar', locationId: 540, locationName: 'WHRDM/Stock' }
];

export const SO_WAREHOUSE_BY_CODE = Object.fromEntries(
  SO_WAREHOUSES.map((w) => [w.code, w])
);

export const SO_SHEETS = [
  {
    key: 'KAIN',
    label: 'KAIN',
    group: 'fabric',
    defaultUom: 'yard',
    showLot: true,
    allowManual: true,
    serverSearchOnly: true,
    odooDomain: [['active', '=', true], ['categ_id.complete_name', 'ilike', 'KAIN / FINISH']]
  },
  {
    key: 'GREIGE',
    label: 'GREIGE',
    group: 'fabric',
    defaultUom: 'meter',
    showLot: true,
    allowManual: true,
    odooDomain: [['active', '=', true], ['categ_id.complete_name', 'ilike', 'RAW MATERIAL / GREY']]
  },
  {
    key: 'ANSANIA BASIC',
    label: 'ANSANIA BASIC',
    group: 'fg',
    defaultUom: 'pcs',
    showLot: false,
    allowManual: true,
    odooDomain: [['active', '=', true], ['product_tmpl_id', 'in', [62992, 65019]]]
  },
  {
    key: 'SHINAR SONIC',
    label: 'SHINAR SONIC',
    group: 'fg',
    defaultUom: 'pcs',
    showLot: false,
    allowManual: true,
    odooDomain: [['active', '=', true], ['product_tmpl_id', 'in', [62889, 67189, 63167]]]
  },
  {
    key: 'ULTRAFINE STIK',
    label: 'ULTRAFINE STIK',
    group: 'fg',
    defaultUom: 'pcs',
    showLot: false,
    allowManual: true,
    odooDomain: [['active', '=', true], ['product_tmpl_id', 'in', [62968]]]
  },
  {
    key: 'VOAL SIRO IRISH',
    label: 'VOAL SIRO IRISH',
    group: 'fg',
    defaultUom: 'pcs',
    showLot: false,
    allowManual: true,
    odooDomain: [['active', '=', true], ['product_tmpl_id', 'in', [63011]]]
  },
  {
    key: 'FORALL PARIS CLASSIC',
    label: 'FORALL PARIS CLASSIC',
    group: 'fg',
    defaultUom: 'pcs',
    showLot: false,
    allowManual: true,
    odooDomain: [['active', '=', true], ['product_tmpl_id', 'in', [63293, 66782]]]
  },
  {
    key: 'PARIS CLASSIC ANSANIA',
    label: 'PARIS CLASSIC ANSANIA',
    group: 'fg',
    defaultUom: 'pcs',
    showLot: false,
    allowManual: true,
    odooDomain: [['active', '=', true], ['product_tmpl_id', 'in', [63570, 64688, 62768]]]
  },
  {
    key: 'MARVEL SONIC',
    label: 'MARVEL SONIC',
    group: 'fg',
    defaultUom: 'pcs',
    showLot: false,
    allowManual: true,
    odooDomain: [['active', '=', true], ['product_tmpl_id', 'in', [63006]]]
  },
  {
    key: 'LAINNYA',
    label: 'LAINNYA (FG Int & Ext)',
    group: 'fg_other',
    defaultUom: 'pcs',
    showLot: false,
    allowManual: true,
    serverSearchOnly: true,
    odooDomain: [['active', '=', true], ['categ_id.complete_name', 'ilike', 'FINISHED GOOD']]
  }
];

export const SO_SHEET_BY_KEY = Object.fromEntries(
  SO_SHEETS.map((s) => [s.key, s])
);

export const GOOGLE_APPS_SCRIPT_TEMPLATE = `/**
 * Google Apps Script Bridge — Stock Opname PT Kanti Sehati Sukses
 * Cara pasang (1 menit):
 * 1. Buka file Google Spreadsheet Anda
 * 2. Klik menu Extensions -> Apps Script
 * 3. Hapus kode lama, paste seluruh script ini, lalu klik Save
 * 4. Klik Deploy -> New deployment -> pilih Type: Web app
 *    - Execute as: Me
 *    - Who has access: Anyone
 * 5. Copy "Web app URL" yang muncul lalu tempel di halaman Rekap Stock Opname (/so/rekap)
 */

const SHEET_HEADERS = [
  'Entry ID',
  'Waktu (WIB)',
  'User Input',
  'Gudang',
  'Mode',
  'SKU',
  'Nama Produk - Variant',
  'No. Lot / Roll',
  'Qty',
  'Satuan',
  'Jumlah Roll',
  'Area / Catatan'
];

const REKAP_HEADERS = [
  'Sheet / Kategori',
  'Gudang',
  'SKU',
  'Nama Produk - Variant',
  'No. Lot / Roll',
  'Total Hitung Fisik',
  'Satuan',
  'Total Roll',
  'Jumlah Input Parsial',
  'Daftar User Penginput'
];

function getOrCreateSheet(ss, name, headers) {
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    sh.getRange(1, 1, 1, headers.length).setFontWeight('bold').setBackground('#e2e8f0');
    sh.setFrozenRows(1);
  }
  return sh;
}

function formatWib(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  if (isNaN(d.getTime())) return String(isoStr);
  return Utilities.formatDate(d, 'Asia/Jakarta', 'yyyy-MM-dd HH:mm:ss');
}

function entryToRow(e) {
  return [
    e.id || '',
    formatWib(e.created_at),
    e.counter_name || '',
    e.warehouse_code || '',
    e.is_manual ? 'MANUAL' : 'ODOO',
    e.sku || '-',
    e.product_name || '',
    e.lot_name || '',
    Number(e.qty || 0),
    e.uom || 'pcs',
    Number(e.roll_count || 0),
    e.area_note || ''
  ];
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const payload = JSON.parse(e.postData.contents || '{}');
    const ss = SpreadsheetApp.getActiveSpreadsheet();

    if (payload.action === 'append_entry' && payload.entry) {
      const ent = payload.entry;
      const sh = getOrCreateSheet(ss, ent.sheet || 'LAINNYA', SHEET_HEADERS);
      // Anti-duplicate guard by Entry ID in column A
      const entryIdStr = String(ent.id || '');
      if (entryIdStr && sh.getLastRow() > 1) {
        const ids = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues();
        for (var i = 0; i < ids.length; i++) {
          if (String(ids[i][0]) === entryIdStr) {
            return ContentService.createTextOutput(JSON.stringify({ ok: true, action: 'append_entry', skipped_dup: true }))
              .setMimeType(ContentService.MimeType.JSON);
          }
        }
      }
      sh.appendRow(entryToRow(ent));
      return ContentService.createTextOutput(JSON.stringify({ ok: true, action: 'append_entry' }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    if (payload.action === 'full_sync') {
      const entries = Array.isArray(payload.entries) ? payload.entries : [];
      const recaps = Array.isArray(payload.recaps) ? payload.recaps : [];
      const sheetNames = Array.isArray(payload.sheets) ? payload.sheets : [];

      const bySheet = {};
      sheetNames.forEach(function (name) { bySheet[name] = []; });
      entries.forEach(function (ent) {
        const key = ent.sheet || 'LAINNYA';
        if (!bySheet[key]) bySheet[key] = [];
        bySheet[key].push(entryToRow(ent));
      });

      Object.keys(bySheet).forEach(function (sheetName) {
        const sh = getOrCreateSheet(ss, sheetName, SHEET_HEADERS);
        sh.clearContents();
        sh.getRange(1, 1, 1, SHEET_HEADERS.length).setValues([SHEET_HEADERS]);
        sh.getRange(1, 1, 1, SHEET_HEADERS.length).setFontWeight('bold').setBackground('#e2e8f0');
        sh.setFrozenRows(1);
        const rows = bySheet[sheetName];
        if (rows.length > 0) {
          sh.getRange(2, 1, rows.length, SHEET_HEADERS.length).setValues(rows);
        }
      });

      const rekapSh = getOrCreateSheet(ss, 'REKAP', REKAP_HEADERS);
      rekapSh.clearContents();
      rekapSh.getRange(1, 1, 1, REKAP_HEADERS.length).setValues([REKAP_HEADERS]);
      rekapSh.getRange(1, 1, 1, REKAP_HEADERS.length).setFontWeight('bold').setBackground('#dbeafe');
      rekapSh.setFrozenRows(1);
      if (recaps.length > 0) {
        const rRows = recaps.map(function (r) {
          return [
            r.sheet || '',
            r.warehouse_code || '',
            r.sku || '-',
            r.product_name || '',
            r.lot_name || '',
            Number(r.total_qty || 0),
            r.uom || 'pcs',
            Number(r.total_rolls || 0),
            Number(r.entry_count || 0),
            (r.counters || []).join(', ')
          ];
        });
        rekapSh.getRange(2, 1, rRows.length, REKAP_HEADERS.length).setValues(rRows);
      }

      return ContentService.createTextOutput(JSON.stringify({ ok: true, action: 'full_sync', synced: entries.length }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    return ContentService.createTextOutput(JSON.stringify({ ok: false, message: 'Unknown action' }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: String(err) }))
      .setMimeType(ContentService.MimeType.JSON);
  } finally {
    lock.releaseLock();
  }
}
`;
