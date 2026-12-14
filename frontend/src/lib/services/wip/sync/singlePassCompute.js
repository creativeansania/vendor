import { adminOdooClient } from '../../../odoo/odooClient.js';
import { wipRepo } from '../../wipRepository.js';
import { withWipLock } from '../wipLock.js';
import { classifyMaterialLine } from '../../../utils/materialClassifier.js';
import { resolveFinishing } from './syncMapper.js';
import { fetchVendorPriceFromOdoo } from './vendorPricingSync.js';
import { deriveSpkInduk, syncSpkIndukRecap } from './spkRecapSync.js';

function extractBaseLot(lotStr) {
  if (!lotStr) return 'Tanpa Lot';
  return String(lotStr).replace(/\s*\(\d+\)$/, '').trim() || 'Tanpa Lot';
}

/**
 * Detects whether a stock.picking is a Return transfer:
 * - origin starts with "Return of"
 * - name contains "/RETURN/"
 * - picking_type_id display name contains "(return)"
 * - location direction is reversed (PC/SPB: VD... -> WHGB; SFP: WHGB -> VD...)
 */
export function isReturnPicking(picking, typeHint = 'pc') {
  if (!picking) return false;
  const origin = String(picking.origin || '').trim().toLowerCase();
  const name = String(picking.name || '').trim().toUpperCase();
  const ptName = Array.isArray(picking.picking_type_id)
    ? String(picking.picking_type_id[1] || '').toLowerCase()
    : '';
  if (origin.startsWith('return of')) return true;
  if (name.includes('/RETURN/')) return true;
  if (ptName.includes('(return)')) return true;

  const src = Array.isArray(picking.location_id) ? String(picking.location_id[1] || '').toUpperCase() : '';
  const dest = Array.isArray(picking.location_dest_id) ? String(picking.location_dest_id[1] || '').toUpperCase() : '';
  if (typeHint === 'pc') {
    if (dest.startsWith('WHGB') && src && !src.startsWith('WHGB')) return true;
  } else if (typeHint === 'sfp') {
    if (src.startsWith('WHGB') && dest && !dest.startsWith('WHGB')) return true;
  }
  return false;
}

async function reconcileAndBuildRollLines(wipId, wip, moName, pcMoveLines) {
  const rawRollLines = wip.x_studio_detail_roll_kain && wip.x_studio_detail_roll_kain.length > 0
    ? await adminOdooClient._callObject('x_monitoring_wip_vendo_line_4c93a', 'read', [
        wip.x_studio_detail_roll_kain,
        ['id', 'x_name', 'x_studio_kode_warna_roll', 'x_studio_yards', 'x_studio_uom', 'x_studio_qty_penerimaan', 'x_studio_qty_berat_kg']
      ])
    : [];

  const rollWriteCommands = [];
  const existingRollLines = [];
  const seenRollCounts = new Map();

  for (const line of rawRollLines) {
    const prodName = line.x_name || '';
    const rawLot = (line.x_studio_kode_warna_roll || 'Tanpa Lot').trim() || 'Tanpa Lot';
    const baseLot = extractBaseLot(rawLot);
    const baseKey = `${prodName}:::${baseLot}`;

    const occurrence = (seenRollCounts.get(baseKey) || 0) + 1;
    seenRollCounts.set(baseKey, occurrence);

    // If an existing line in Odoo was duplicated without a suffix (e.g. two lines both named "0008545"),
    // disambiguate the subsequent line to "0008545 (2)" instead of deleting it!
    const expectedLotName = occurrence === 1 ? rawLot : (/\s*\(\d+\)$/.test(rawLot) ? rawLot : `${baseLot} (${occurrence})`);
    if (line.x_studio_kode_warna_roll !== expectedLotName) {
      line.x_studio_kode_warna_roll = expectedLotName;
      rollWriteCommands.push([1, line.id, { x_studio_kode_warna_roll: expectedLotName }]);
    }

    if ((parseFloat(line.x_studio_qty_penerimaan) || 0) === 0 && (parseFloat(line.x_studio_yards) || 0) > 0) {
      line.x_studio_qty_penerimaan = line.x_studio_yards;
      // One2many command [1, id, {...}] batches default Qty Penerimaan into the single parent write!
      rollWriteCommands.push([1, line.id, { x_studio_qty_penerimaan: line.x_studio_yards }]);
    }

    existingRollLines.push(line);
  }

  const newRollLines = [];
  if (existingRollLines.length === 0 && moName.includes('-')) {
    const basePrefix = moName.substring(0, moName.lastIndexOf('-'));
    try {
      const prevWips = await adminOdooClient._callObject('x_monitoring_wip_vendo', 'search_read', [
        [
          ['x_studio_manufacturing_order.name', '=like', `${basePrefix}-%`],
          ['id', '<', wipId],
          ['x_studio_detail_roll_kain', '!=', false]
        ]
      ], { fields: ['id', 'x_studio_detail_roll_kain'], order: 'id desc', limit: 1 });

      if (prevWips && prevWips.length > 0 && prevWips[0].x_studio_detail_roll_kain.length > 0) {
        const prevLines = await adminOdooClient._callObject('x_monitoring_wip_vendo_line_4c93a', 'read', [
          prevWips[0].x_studio_detail_roll_kain,
          ['x_name', 'x_studio_kode_warna_roll', 'x_studio_yards', 'x_studio_uom', 'x_studio_qty_penerimaan', 'x_studio_qty_berat_kg']
        ]);

        for (const l of prevLines) {
          newRollLines.push([0, 0, {
            x_name: l.x_name,
            x_studio_kode_warna_roll: l.x_studio_kode_warna_roll,
            x_studio_yards: l.x_studio_yards,
            x_studio_uom: l.x_studio_uom,
            x_studio_qty_penerimaan: l.x_studio_qty_penerimaan !== undefined ? l.x_studio_qty_penerimaan : l.x_studio_yards,
            x_studio_qty_berat_kg: l.x_studio_qty_berat_kg
          }]);
        }
      }
    } catch (errFamily) {
      console.warn(`[WipSyncService] Backorder copy warning: ${errFamily.message}`);
    }
  }

  if (newRollLines.length === 0 && pcMoveLines.length > 0) {
    // Group existing lines by (prodName:::lotName)
    const existingKeyCounts = new Map();
    for (const l of existingRollLines) {
      const prodName = l.x_name || '';
      const lot = (l.x_studio_kode_warna_roll || 'Tanpa Lot').trim() || 'Tanpa Lot';
      const key = `${prodName}:::${lot}`;
      existingKeyCounts.set(key, (existingKeyCounts.get(key) || 0) + 1);
    }

    const lotOccurrencesInMoves = new Map();
    const matchedExistingKeys = new Map();

    for (const l of pcMoveLines) {
      if ((parseFloat(l.quantity) || 0) <= 0) continue;
      const prodName = l.product_id ? l.product_id[1] : '';
      const rawLot = l.lot_id ? l.lot_id[1] : 'Tanpa Lot';
      const baseLot = extractBaseLot(rawLot);
      const baseKey = `${prodName}:::${baseLot}`;

      const occurrence = (lotOccurrencesInMoves.get(baseKey) || 0) + 1;
      lotOccurrencesInMoves.set(baseKey, occurrence);

      const expectedLotName = occurrence === 1 ? baseLot : `${baseLot} (${occurrence})`;
      const expectedKey = `${prodName}:::${expectedLotName}`;

      const existingCount = existingKeyCounts.get(expectedKey) || 0;
      const matchedCount = matchedExistingKeys.get(expectedKey) || 0;

      if (matchedCount < existingCount) {
        matchedExistingKeys.set(expectedKey, matchedCount + 1);
      } else {
        newRollLines.push([0, 0, {
          x_name: prodName,
          x_studio_kode_warna_roll: expectedLotName,
          x_studio_yards: l.quantity,
          x_studio_uom: l.product_uom_id ? l.product_uom_id[1] : '',
          x_studio_qty_penerimaan: l.quantity,
          x_studio_qty_berat_kg: 0.0
        }]);
      }
    }
  }

  return {
    existingRollLines,
    newRollLines,
    rollCommands: [...rollWriteCommands, ...newRollLines]
  };
}

/**
 * Single-Pass Compute: Synchronizes all data and formulas for a WIP record.
 * Accepts optional `preloadedMo` & `preloadedWorkcenterIds` to avoid duplicate RPC reads.
 */
export async function syncWipFromPickings(wipId, moId, { preloadedMo = null, preloadedWorkcenterIds = null, skipFamilyRecap = false } = {}) {
  const result = await withWipLock(`wip_${wipId}`, async () => {
    console.log(`[WipSyncService] Executing Single-Pass Compute for WIP #${wipId} (MO #${moId})...`);

    const canReuseMo = preloadedMo && Array.isArray(preloadedMo.picking_ids);

    // Parallel read of WIP and MO (when MO not already preloaded)
    const [wips, mos] = await Promise.all([
      adminOdooClient._callObject('x_monitoring_wip_vendo', 'read', [[wipId]], {
        fields: [
          'id', 'x_name', 'x_studio_manufacturing_order', 'x_studio_detail_roll_kain',
          'x_studio_warehouse', 'x_studio_product', 'x_studio_consumption_per_pcs_1',
          'x_studio_qty_kebutuhan_kain', 'x_studio_unit_kain_dari_gudang',
          'x_studio_unit_consumption_per_pcs', 'x_studio_actual_cutting',
          'x_studio_harga', 'x_studio_total_harga', 'x_studio_daftar_transfer',
          'x_studio_many2many_field_869_1k3jdrdl1', 'x_studio_sales_order',
          'x_studio_qty_kirim_a_grade', 'x_studio_qty_kirim_b_grade', 'x_studio_sisa_makloon_kg',
          'x_studio_sisa_potong_panjang', 'x_studio_sisa_potong_sedang', 'x_studio_sisa_potong_pendek',
          'x_studio_related_field_77l_1k5rj70p4', 'x_studio_related_field_52c_1k5rj7ik0',
          'x_studio_qc_pass_1', 'x_studio_qty_qc_pass_1', 'x_studio_qc_status',
          'x_studio_keterangan_qms', 'x_studio_gambar_qc',
          'x_studio_status_produksi', 'x_studio_qty_spk', 'x_studio_start_spk', 'x_studio_deadline_spk'
        ],
        context: { bin_size: true }
      }),
      canReuseMo
        ? Promise.resolve([preloadedMo])
        : adminOdooClient._callObject('mrp.production', 'read', [[moId]], {
            fields: [
              'id', 'name', 'product_id', 'product_qty', 'picking_ids',
              'warehouse_id', 'bom_id', 'workorder_ids', 'company_id',
              'state', 'x_studio_sales_order', 'date_start', 'date_deadline'
            ]
          })
    ]);

    if (!wips || wips.length === 0) {
      throw new Error(`WIP record #${wipId} not found`);
    }
    if (!mos || mos.length === 0) {
      throw new Error(`MO record #${moId} not found`);
    }

    const wip = wips[0];
    const mo = mos[0];
    const moName = mo.name || '';

    const pickingIds = mo.picking_ids || [];

    const allPickings = pickingIds.length > 0
      ? await adminOdooClient._callObject('stock.picking', 'read', [
          pickingIds,
          ['id', 'name', 'state', 'origin', 'date_done', 'move_line_ids', 'picking_type_id', 'location_id', 'location_dest_id']
        ])
      : [];

    const donePickings = allPickings.filter((p) => p.state === 'done');
    const donePcSpbFromMo = donePickings
      .filter((p) => (p.name || '').includes('/PC/') || (p.name || '').includes('/SPB/'))
      .sort((a, b) => (new Date(a.date_done || 0) - new Date(b.date_done || 0)) || (a.id - b.id));

    const outboundPcSpb = [];
    const returnPcSpbMap = new Map();
    for (const p of donePcSpbFromMo) {
      if (isReturnPicking(p, 'pc')) {
        returnPcSpbMap.set(p.id, p);
      } else {
        outboundPcSpb.push(p);
      }
    }

    // Discover any DONE return pickings referencing our outbound PC/SPB (e.g. "Return of VDKWS/PC/05623")
    // even if not linked directly in this backorder MO's picking_ids!
    const outboundPcNames = outboundPcSpb.map((p) => p.name).filter(Boolean);
    if (outboundPcNames.length > 0) {
      const expectedReturnOrigins = outboundPcNames.map((n) => `Return of ${n}`);
      try {
        const extraReturns = await adminOdooClient._callObject('stock.picking', 'search_read', [
          [
            ['state', '=', 'done'],
            ['origin', 'in', expectedReturnOrigins]
          ]
        ], {
          fields: ['id', 'name', 'state', 'origin', 'date_done', 'move_line_ids', 'picking_type_id', 'location_id', 'location_dest_id']
        });
        for (const r of extraReturns || []) {
          if (!returnPcSpbMap.has(r.id)) {
            returnPcSpbMap.set(r.id, r);
          }
        }
      } catch (retErr) {
        console.warn(`[WipSyncService] Non-fatal PC/SPB return lookup warning for ${moName}: ${retErr.message}`);
      }
    }

    const returnPcSpb = Array.from(returnPcSpbMap.values());
    const donePcSpb = [...outboundPcSpb, ...returnPcSpb];

    const outboundMoveLineIds = [...new Set(outboundPcSpb.flatMap((p) => p.move_line_ids || []))];
    const returnMoveLineIds = [...new Set(returnPcSpb.flatMap((p) => p.move_line_ids || []))];

    let outboundKainQty = 0.0;
    let outboundMaterialQty = 0.0;
    let returnKainQty = 0.0;
    let returnMaterialQty = 0.0;
    let pcMoveLines = [];

    if (outboundMoveLineIds.length > 0) {
      pcMoveLines = await adminOdooClient._callObject('stock.move.line', 'read', [
        outboundMoveLineIds,
        ['id', 'product_id', 'lot_id', 'quantity', 'product_uom_id']
      ]);

      const activeMoveLines = (pcMoveLines || []).filter((l) => (parseFloat(l.quantity) || 0) > 0);
      for (const l of activeMoveLines) {
        const q = parseFloat(l.quantity) || 0.0;
        outboundMaterialQty += q;
        const prodName = l.product_id && l.product_id[1] ? l.product_id[1] : '';
        const uomName = Array.isArray(l.product_uom_id) ? l.product_uom_id[1] : '';
        if (classifyMaterialLine(prodName, uomName) === 'kain') {
          outboundKainQty += q;
        }
      }
    }

    if (returnMoveLineIds.length > 0) {
      const retMoveLines = await adminOdooClient._callObject('stock.move.line', 'read', [
        returnMoveLineIds,
        ['id', 'product_id', 'lot_id', 'quantity', 'product_uom_id']
      ]);
      for (const l of (retMoveLines || []).filter((x) => (parseFloat(x.quantity) || 0) > 0)) {
        const q = parseFloat(l.quantity) || 0.0;
        returnMaterialQty += q;
        const prodName = l.product_id && l.product_id[1] ? l.product_id[1] : '';
        const uomName = Array.isArray(l.product_uom_id) ? l.product_uom_id[1] : '';
        if (classifyMaterialLine(prodName, uomName) === 'kain') {
          returnKainQty += q;
        }
      }
    }

    const kainQty = Math.max(0, Math.round((outboundKainQty - returnKainQty) * 100) / 100);
    const totalMaterialQty = Math.max(0, Math.round((outboundMaterialQty - returnMaterialQty) * 100) / 100);
    const accsQty = Math.max(0, Math.round((totalMaterialQty - kainQty) * 100) / 100);
    // Only outbound (non-return) PC/SPB move lines build roll lines so returned fabric is never duplicated as new rolls
    const { existingRollLines, newRollLines, rollCommands } = await reconcileAndBuildRollLines(wipId, wip, moName, pcMoveLines);

    // --- Accurate SFP Finished Goods Calculation ---
    const moProdId = mo.product_id ? mo.product_id[0] : null;
    const spkInduk = deriveSpkInduk(moName);

    // 1. Candidate SFP move lines from direct stock.move.line query
    const sfpCandidateLines = await adminOdooClient._callObject('stock.move.line', 'search_read', [
      [
        ['picking_id.name', 'ilike', '/SFP/'],
        ['state', '=', 'done'],
        ...(moProdId ? [['product_id', '=', moProdId]] : []),
        '|',
        ['origin', '=', moName],
        ['x_studio_manufacturing_order', '=', moId]
      ],
      ['id', 'picking_id', 'product_id', 'quantity', 'origin', 'x_studio_manufacturing_order', 'date']
    ]);

    // 2. Also incorporate any done SFP pickings from mo.picking_ids
    const doneSfpFromMo = donePickings.filter((p) => (p.name || '').includes('/SFP/'));
    const extraSfpLineIds = [...new Set(doneSfpFromMo.flatMap((p) => p.move_line_ids || []))];
    const knownSfpLineIds = new Set((sfpCandidateLines || []).map((l) => l.id));
    const missingLineIds = extraSfpLineIds.filter((id) => !knownSfpLineIds.has(id));

    let extraSfpLines = [];
    if (missingLineIds.length > 0) {
      extraSfpLines = await adminOdooClient._callObject('stock.move.line', 'read', [
        missingLineIds,
        ['id', 'picking_id', 'product_id', 'quantity', 'origin', 'x_studio_manufacturing_order', 'date']
      ]);
    }

    const allSfpLinesMap = new Map();
    for (const l of [...(sfpCandidateLines || []), ...(extraSfpLines || [])]) {
      if (l && l.id) allSfpLinesMap.set(l.id, l);
    }

    // 3. Filter move lines that strictly belong to this specific MO
    const matchingSfpLines = Array.from(allSfpLinesMap.values()).filter((l) => {
      if (!l) return false;
      if (moProdId && l.product_id && l.product_id[0] !== moProdId) return false;

      const lineOrigin = String(l.origin || '').trim();

      // Explicit match to this MO
      if (lineOrigin === moName) return true;

      // If lineOrigin explicitly names another backorder in the same SPK Induk family, skip it!
      if (lineOrigin && lineOrigin !== moName && deriveSpkInduk(lineOrigin) === spkInduk) {
        return false;
      }

      // x_studio_manufacturing_order matches this MO
      if (Array.isArray(l.x_studio_manufacturing_order)) {
        if (l.x_studio_manufacturing_order[0] === moId || l.x_studio_manufacturing_order[1] === moName) {
          return true;
        }
      }

      // Multi-MO origin contains moName
      const originParts = lineOrigin.split(/[,/]/).map((s) => s.trim());
      if (originParts.includes(moName)) return true;

      return false;
    });

    let sfpVals = {};
    let sfpQtyMasuk = 0.0;
    const sfpPickingIds = [];

    if (matchingSfpLines.length > 0) {
      // Check picking metadata so SFP Return transfers subtract qty instead of adding
      const uniqueSfpPickIds = [...new Set(matchingSfpLines.map((l) => l.picking_id?.[0]).filter(Boolean))];
      const sfpPickMeta = uniqueSfpPickIds.length > 0
        ? await adminOdooClient._callObject('stock.picking', 'read', [
            uniqueSfpPickIds,
            ['id', 'name', 'origin', 'picking_type_id', 'location_id', 'location_dest_id']
          ])
        : [];
      const sfpReturnIdSet = new Set(
        (sfpPickMeta || []).filter((p) => isReturnPicking(p, 'sfp')).map((p) => p.id)
      );

      const rawSfpNet = matchingSfpLines.reduce((sum, l) => {
        const q = parseFloat(l.quantity) || 0.0;
        const pId = l.picking_id?.[0];
        return sum + (sfpReturnIdSet.has(pId) ? -q : q);
      }, 0.0);
      sfpQtyMasuk = Math.max(0, Math.round(rawSfpNet * 100) / 100);

      const pickingsMap = new Map();
      for (const l of matchingSfpLines) {
        if (l.picking_id && Array.isArray(l.picking_id)) {
          const pId = l.picking_id[0];
          const pName = l.picking_id[1];
          sfpPickingIds.push(pId);
          if (!pickingsMap.has(pId)) {
            pickingsMap.set(pId, { id: pId, name: pName, date: l.date });
          }
        }
      }

      const uniquePickings = Array.from(pickingsMap.values());
      uniquePickings.sort((a, b) => (new Date(a.date || 0) - new Date(b.date || 0)) || (a.id - b.id));
      const latestPick = uniquePickings[uniquePickings.length - 1];

      sfpVals = {
        x_studio_no_surat_jalan_sfp: uniquePickings.map((p) => p.name).join(', '),
        x_studio_tanggal_sfp: latestPick.date || null,
        x_studio_qty_masuk_sfp: sfpQtyMasuk
      };
    } else {
      sfpVals = {
        x_studio_no_surat_jalan_sfp: false,
        x_studio_tanggal_sfp: false,
        x_studio_qty_masuk_sfp: 0.0
      };
    }

    const validDaftarTransferIds = [
      ...new Set([
        ...donePcSpb.map((p) => p.id),
        ...sfpPickingIds
      ])
    ];

    const consumptionPerPcs = parseFloat(wip.x_studio_consumption_per_pcs_1) || 0.0;
    const unitKain = wip.x_studio_unit_kain_dari_gudang ? (Array.isArray(wip.x_studio_unit_kain_dari_gudang) ? wip.x_studio_unit_kain_dari_gudang[1] : wip.x_studio_unit_kain_dari_gudang) : '';
    const unitCons = wip.x_studio_unit_consumption_per_pcs ? (Array.isArray(wip.x_studio_unit_consumption_per_pcs) ? wip.x_studio_unit_consumption_per_pcs[1] : wip.x_studio_unit_consumption_per_pcs) : '';
    const conversionFactor = (unitKain && unitCons && unitKain !== unitCons) ? 0.9144 : 1.0;

    const estimasiDariSpb = consumptionPerPcs > 0
      ? Math.round((conversionFactor * kainQty) / consumptionPerPcs)
      : 0;

    const targetKebutuhanKain = parseFloat(wip.x_studio_qty_kebutuhan_kain) || 0.0;
    const statusKebutuhanKain = kainQty >= targetKebutuhanKain ? 'Cukup' : 'Kurang';

    const allLinesToSum = [
      ...existingRollLines,
      ...newRollLines.map((r) => r[2])
    ];
    const existingActualCuttingPcs = parseFloat(wip.x_studio_actual_cutting) || 0.0;
    const actualCutting = Math.round(existingActualCuttingPcs > 0
      ? existingActualCuttingPcs
      : allLinesToSum
          .filter((l) => (l.x_name || '').toUpperCase().includes('KAIN'))
          .reduce((sum, l) => sum + (parseFloat(l.x_studio_qty_berat_kg) || 0.0), 0.0));

    const selisihCutting = Math.round(actualCutting - estimasiDariSpb);

    let workcenterIds = Array.isArray(preloadedWorkcenterIds) ? preloadedWorkcenterIds : [];
    if (!preloadedWorkcenterIds && mo.workorder_ids && mo.workorder_ids.length > 0) {
      try {
        const wos = await adminOdooClient._callObject('mrp.workorder', 'read', [
          mo.workorder_ids,
          ['workcenter_id']
        ]);
        workcenterIds = [...new Set(wos.filter((w) => w.workcenter_id).map((w) => w.workcenter_id[0]))];
      } catch (errWo) {
        console.warn(`[WipSyncService] Workcenter fetch error: ${errWo.message}`);
      }
    }

    let hargaVendor = parseFloat(wip.x_studio_harga) || 0.0;
    const warehouseId = mo.warehouse_id ? mo.warehouse_id[0] : (wip.x_studio_warehouse ? wip.x_studio_warehouse[0] : null);
    const productId = mo.product_id ? mo.product_id[0] : (wip.x_studio_product ? wip.x_studio_product[0] : null);

    const wipStatusProduksi = (wip.x_studio_status_produksi || '').trim().toLowerCase();
    if (hargaVendor === 0 && wipStatusProduksi !== 'selesai' && warehouseId && productId) {
      hargaVendor = await fetchVendorPriceFromOdoo(warehouseId, productId, workcenterIds);
    }

    const totalHarga = hargaVendor * sfpQtyMasuk;

    const vals = {
      x_studio_spk_induk: spkInduk,
      x_studio_kain_dari_gudang_qty: kainQty,
      x_studio_accessories_dari_gudang: accsQty,
      x_studio_estimasi_dari_spb: estimasiDariSpb,
      x_studio_status_kebutuhan_kain: statusKebutuhanKain,
      x_studio_actual_cutting: actualCutting,
      x_studio_selisih_hasil_cutting: selisihCutting,
      x_studio_harga: hargaVendor,
      x_studio_total_harga: totalHarga,
      ...sfpVals
    };

    if (validDaftarTransferIds.length > 0) {
      vals.x_studio_daftar_transfer = [[6, 0, validDaftarTransferIds]];
    }
    if (workcenterIds.length > 0) {
      vals.x_studio_many2many_field_869_1k3jdrdl1 = [[6, 0, workcenterIds]];
    }
    if (rollCommands.length > 0) {
      vals.x_studio_detail_roll_kain = rollCommands;
    }

    await adminOdooClient._callObject('x_monitoring_wip_vendo', 'write', [[wipId], vals], {
      context: { tracking_disable: true, no_automation: true }
    });

    try {
      const whId = mo.warehouse_id ? mo.warehouse_id[0] : (wip.x_studio_warehouse ? wip.x_studio_warehouse[0] : null);
      const whName = mo.warehouse_id ? mo.warehouse_id[1] : (wip.x_studio_warehouse ? wip.x_studio_warehouse[1] : 'Unknown');

      const savedId = await wipRepo.upsertWipOrder({
        odoo_wip_id: wipId,
        odoo_mo_id: moId,
        odoo_warehouse_id: whId,
        vendor_name: whName,
        mo_name: moName,
        mo_state: mo.state || 'confirmed',
        sales_order: mo.x_studio_sales_order
          ? (Array.isArray(mo.x_studio_sales_order) ? mo.x_studio_sales_order[1] : String(mo.x_studio_sales_order))
          : (wip.x_studio_sales_order ? (Array.isArray(wip.x_studio_sales_order) ? wip.x_studio_sales_order[1] : String(wip.x_studio_sales_order)) : null),
        product_name: mo.product_id
          ? (Array.isArray(mo.product_id) ? mo.product_id[1] : String(mo.product_id))
          : (wip.x_studio_product ? (Array.isArray(wip.x_studio_product) ? wip.x_studio_product[1] : String(wip.x_studio_product)) : null),
        qty_spk: parseFloat(mo.product_qty || wip.x_studio_qty_spk || 0),
        start_spk: mo.date_start || wip.x_studio_start_spk || null,
        deadline_spk: mo.date_deadline || wip.x_studio_deadline_spk || null,
        qty_kebutuhan_kain: parseFloat(wip.x_studio_qty_kebutuhan_kain || 0),
        kain_dari_gudang: kainQty,
        unit_kain: unitKain || 'yard',
        consumption_per_pcs: consumptionPerPcs,
        consumption_uom: unitCons || null,
        accessories_dari_gudang: accsQty,
        estimasi_dari_spb: estimasiDariSpb,
        status_kebutuhan_kain: statusKebutuhanKain,
        actual_cutting: actualCutting,
        selisih_hasil_cutting: selisihCutting,
        qty_grade_a: parseFloat(wip.x_studio_qty_kirim_a_grade || 0),
        qty_grade_b: parseFloat(wip.x_studio_qty_kirim_b_grade || 0),
        sisa_makloon_kg: parseFloat(wip.x_studio_sisa_makloon_kg || 0),
        sisa_potong_panjang: parseFloat(wip.x_studio_sisa_potong_panjang || 0),
        sisa_potong_sedang: parseFloat(wip.x_studio_sisa_potong_sedang || 0),
        sisa_potong_pendek: parseFloat(wip.x_studio_sisa_potong_pendek || 0),
        finishing: resolveFinishing(wip.x_studio_related_field_77l_1k5rj70p4),
        packing: wip.x_studio_related_field_52c_1k5rj7ik0 || null,
        qc_pass_id: wip.x_studio_qc_pass_1 ? (Array.isArray(wip.x_studio_qc_pass_1) ? wip.x_studio_qc_pass_1[0] : wip.x_studio_qc_pass_1) : null,
        qc_pass_name: wip.x_studio_qc_pass_1 && Array.isArray(wip.x_studio_qc_pass_1) ? wip.x_studio_qc_pass_1[1] : null,
        qty_qc_pass: Number(wip.x_studio_qty_qc_pass_1 || 0),
        qc_status: wip.x_studio_qc_status || null,
        keterangan_qms: wip.x_studio_keterangan_qms || null,
        has_gambar_qc: Boolean(wip.x_studio_gambar_qc),
        no_surat_jalan_sfp: sfpVals.x_studio_no_surat_jalan_sfp || null,
        tanggal_sfp: sfpVals.x_studio_tanggal_sfp || null,
        qty_masuk_sfp: sfpVals.x_studio_qty_masuk_sfp || 0,
        harga_vendor: hargaVendor,
        total_harga: totalHarga,
        status_produksi: wip.x_studio_status_produksi || 'Proses',
        odoo_write_date: new Date().toISOString()
      });

      if (allLinesToSum.length > 0) {
        let linesToSave = existingRollLines;
        if (newRollLines.length > 0 || rollCommands.length > 0) {
          try {
            const freshWip = await adminOdooClient._callObject('x_monitoring_wip_vendo', 'read', [[wipId]], {
              fields: ['x_studio_detail_roll_kain']
            });
            if (freshWip && freshWip[0] && freshWip[0].x_studio_detail_roll_kain && freshWip[0].x_studio_detail_roll_kain.length > 0) {
              linesToSave = await adminOdooClient._callObject('x_monitoring_wip_vendo_line_4c93a', 'read', [
                freshWip[0].x_studio_detail_roll_kain,
                ['id', 'x_name', 'x_studio_kode_warna_roll', 'x_studio_yards', 'x_studio_uom', 'x_studio_qty_penerimaan', 'x_studio_qty_berat_kg']
              ]);
            }
          } catch (refErr) {
            console.warn(`[WipSyncService] Failed to read fresh lines after write: ${refErr.message}`);
          }
        }
        await wipRepo.upsertRollLines(savedId, linesToSave);
      }
    } catch (sbErr) {
      console.warn(`[WipSyncService] Supabase sync warning for WIP #${wipId}: ${sbErr.message}`);
    }

    return {
      wipId,
      moId,
      spkInduk,
      kainQty,
      accsQty,
      estimasiDariSpb,
      statusKebutuhanKain,
      actualCutting,
      selisihCutting,
      hargaVendor,
      totalHarga,
      updated: true
    };
  });

  if (result?.updated && result?.spkInduk && !skipFamilyRecap) {
    try {
      await syncSpkIndukRecap(result.spkInduk);
    } catch (recapErr) {
      console.warn(`[WipSyncService] Non-fatal family recap sync warning for ${result.spkInduk}:`, recapErr.message);
    }
  }

  return result;
}
