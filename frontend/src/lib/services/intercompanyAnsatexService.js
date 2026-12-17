import { adminOdooClient } from '../odoo/odooClient.js';

const COMPANY_KSS = 1; // PT. KANTI SEHATI SUKSES
const COMPANY_RETAIL = 11; // ANSATEX
const PARTNER_KSS = 1; // PT. KANTI SEHATI SUKSES partner_id
const PARTNER_RETAIL = 14334; // ANSATEX partner_id
const TRANSIT_LOCATION_ID = 6; // Virtual Locations/Inter-company transit

const ROUTES = {
  // Gedebage (PT. KSS) -> ANSATEX
  KANS: {
    sourceCompanyId: COMPANY_KSS,
    targetCompanyId: COMPANY_RETAIL,
    targetCompanyName: 'ANSATEX',
    sourceCompanyName: 'PT. KANTI SEHATI SUKSES',
    targetSequenceCode: 'TGB',
    targetPartnerId: PARTNER_KSS,
  },
  // ANSATEX -> Gedebage (PT. KSS)
  RGB: {
    sourceCompanyId: COMPANY_RETAIL,
    targetCompanyId: COMPANY_KSS,
    targetCompanyName: 'PT. KANTI SEHATI SUKSES',
    sourceCompanyName: 'ANSATEX',
    targetSequenceCode: 'RANS',
    targetPartnerId: PARTNER_RETAIL,
  },
};

function exec(model, method, args = [], kwargs = {}) {
  return adminOdooClient._callObject(model, method, args, kwargs);
}

async function ensureTargetLot(lotName, productId, targetCompanyId, ctx) {
  const existing = await exec(
    'stock.lot',
    'search_read',
    [[
      ['name', '=', lotName],
      ['product_id', '=', productId],
      '|',
      ['company_id', '=', targetCompanyId],
      ['company_id', '=', false],
    ]],
    { fields: ['id', 'name', 'company_id'], limit: 1, context: ctx }
  );
  if (existing.length > 0) return existing[0].id;

  return exec(
    'stock.lot',
    'create',
    [{
      name: lotName,
      product_id: productId,
      company_id: targetCompanyId,
    }],
    { context: ctx }
  );
}

async function postChatterNote(pickingId, body, companyId) {
  try {
    await exec(
      'stock.picking',
      'message_post',
      [[pickingId]],
      {
        body,
        message_type: 'comment',
        subtype_xmlid: 'mail.mt_note',
        context: { allowed_company_ids: [companyId] },
      }
    );
  } catch (err) {
    console.warn(`[IntercompanyAnsatex] Failed to post chatter note on picking #${pickingId}:`, err.message);
  }
}

export const intercompanyAnsatexService = {
  async processDonePickings(pickingIds = []) {
    const results = [];

    for (const pickingId of pickingIds) {
      try {
        const res = await this.processSinglePicking(pickingId);
        results.push({ pickingId, ...res });
      } catch (err) {
        console.error(`[IntercompanyAnsatex] Error processing picking #${pickingId}:`, err);
        results.push({
          pickingId,
          status: 'error',
          error: err.message || String(err),
        });
      }
    }

    return {
      processed: results.length,
      results,
    };
  },

  async processSinglePicking(pickingId) {
    const allCompaniesCtx = { allowed_company_ids: [COMPANY_KSS, COMPANY_RETAIL] };

    const pickings = await exec(
      'stock.picking',
      'search_read',
      [[['id', '=', pickingId]]],
      {
        fields: [
          'id',
          'name',
          'state',
          'company_id',
          'picking_type_id',
          'location_id',
          'location_dest_id',
          'origin',
          'scheduled_date',
          'note',
          'move_ids',
          'x_tujuan_gudang_kss',
        ],
        context: allCompaniesCtx,
      }
    );

    if (pickings.length === 0) {
      return { status: 'skipped', reason: 'picking_not_found' };
    }

    const srcPicking = pickings[0];
    if (srcPicking.state !== 'done') {
      return { status: 'skipped', reason: `state_is_${srcPicking.state}` };
    }

    const srcTypeId = srcPicking.picking_type_id?.[0];
    if (!srcTypeId) {
      return { status: 'skipped', reason: 'missing_picking_type' };
    }

    const srcTypes = await exec(
      'stock.picking.type',
      'search_read',
      [[['id', '=', srcTypeId]]],
      { fields: ['id', 'name', 'sequence_code', 'company_id'], context: allCompaniesCtx }
    );
    const seqCode = srcTypes[0]?.sequence_code;
    const route = ROUTES[seqCode];

    if (!route) {
      return { status: 'skipped', reason: `unsupported_sequence_code_${seqCode}` };
    }

    const srcCompanyId = srcPicking.company_id?.[0];
    if (srcCompanyId !== route.sourceCompanyId) {
      return { status: 'skipped', reason: `company_mismatch_${srcCompanyId}` };
    }

    const targetCtx = {
      allowed_company_ids: [route.targetCompanyId, route.sourceCompanyId],
      default_company_id: route.targetCompanyId,
    };

    // Resolve target Operation Type & destination location dynamically:
    // - For KANS (PT. KSS -> ANSATEX): always ANSATEX: Terima dari PT. KSS (TGB)
    // - For RGB  (ANSATEX -> PT. KSS / Pabrik, Opsi 2B):
    //     * If x_tujuan_gudang_kss is empty or 'WHGB' -> GUDANG GEDEBAGE: Terima dari ANSATEX (RANS)
    //     * If another PT. KSS warehouse/factory (e.g. 'PBSS', 'PBJC', 'WHRDM') -> that factory's own Receipts (in_type_id) & lot_stock_id!
    let targetTypeId = null;
    let targetTypeName = '';
    let targetSrcLocId = TRANSIT_LOCATION_ID;
    let targetDestLocId = null;
    let targetWarehouseLabel = route.targetCompanyName;

    const selectedDestCode = seqCode === 'RGB' ? (srcPicking.x_tujuan_gudang_kss || 'WHGB') : null;

    if (seqCode === 'RGB' && selectedDestCode && selectedDestCode !== 'WHGB') {
      const destWhs = await exec(
        'stock.warehouse',
        'search_read',
        [[
          ['code', '=', selectedDestCode],
          ['company_id', '=', route.targetCompanyId],
          ['active', '=', true],
        ]],
        { fields: ['id', 'name', 'code', 'in_type_id', 'lot_stock_id'], limit: 1, context: targetCtx }
      );
      if (destWhs.length === 0) {
        throw new Error(`Destination warehouse code="${selectedDestCode}" not found in PT. KSS`);
      }
      const destWh = destWhs[0];
      if (!destWh.in_type_id || !destWh.lot_stock_id) {
        throw new Error(`Destination warehouse ${destWh.name} (${destWh.code}) missing in_type_id or lot_stock_id`);
      }
      targetTypeId = destWh.in_type_id[0];
      targetTypeName = destWh.in_type_id[1];
      targetSrcLocId = TRANSIT_LOCATION_ID;
      targetDestLocId = destWh.lot_stock_id[0];
      targetWarehouseLabel = `${destWh.name} (${destWh.code})`;
    } else {
      const targetTypes = await exec(
        'stock.picking.type',
        'search_read',
        [[
          ['sequence_code', '=', route.targetSequenceCode],
          ['company_id', '=', route.targetCompanyId],
          ['active', '=', true],
        ]],
        {
          fields: ['id', 'name', 'default_location_src_id', 'default_location_dest_id'],
          limit: 1,
          context: targetCtx,
        }
      );

      if (targetTypes.length === 0) {
        throw new Error(
          `Target picking type sequence_code="${route.targetSequenceCode}" not found in company ${route.targetCompanyId}`
        );
      }

      const targetType = targetTypes[0];
      targetTypeId = targetType.id;
      targetTypeName = targetType.name;
      targetSrcLocId = targetType.default_location_src_id?.[0] || TRANSIT_LOCATION_ID;
      targetDestLocId = targetType.default_location_dest_id?.[0];
      targetWarehouseLabel = seqCode === 'RGB' ? 'GUDANG GEDEBAGE (WHGB)' : 'ANSATEX (ANSX)';
    }

    if (!targetDestLocId) {
      throw new Error(`Target picking type #${targetTypeId} has no destination stock location`);
    }

    // Idempotency check: has a non-cancelled mirror Receipt already been created for this source picking?
    const existingReceipts = await exec(
      'stock.picking',
      'search_read',
      [[
        ['origin', '=', srcPicking.name],
        ['picking_type_id', '=', targetTypeId],
        ['company_id', '=', route.targetCompanyId],
        ['state', '!=', 'cancel'],
      ]],
      { fields: ['id', 'name', 'state'], limit: 1, context: targetCtx }
    );

    if (existingReceipts.length > 0) {
      return {
        status: 'already_exists',
        sourcePicking: srcPicking.name,
        targetPickingId: existingReceipts[0].id,
        targetPickingName: existingReceipts[0].name,
        targetState: existingReceipts[0].state,
      };
    }

    // Fetch actual done move lines from source picking
    const srcMoveLines = await exec(
      'stock.move.line',
      'search_read',
      [[
        ['picking_id', '=', srcPicking.id],
        ['quantity', '>', 0],
      ]],
      {
        fields: ['id', 'product_id', 'product_uom_id', 'quantity', 'lot_id', 'lot_name', 'move_id'],
        context: allCompaniesCtx,
      }
    );

    if (srcMoveLines.length === 0) {
      return { status: 'skipped', reason: 'no_positive_done_move_lines' };
    }

    // Group move lines by (product_id, product_uom_id) for clean stock.move creation
    const grouped = new Map();
    for (const ml of srcMoveLines) {
      const productId = ml.product_id[0];
      const uomId = ml.product_uom_id[0];
      const key = `${productId}:${uomId}`;
      if (!grouped.has(key)) {
        grouped.set(key, {
          productId,
          productName: ml.product_id[1],
          uomId,
          totalQty: 0,
          lines: [],
        });
      }
      const entry = grouped.get(key);
      const qty = Number(ml.quantity || 0);
      entry.totalQty += qty;
      entry.lines.push({
        qty,
        lotName: ml.lot_id ? ml.lot_id[1] : (ml.lot_name || ''),
      });
    }

    // Create target Receipt picking (Semi-Auto: confirmed -> Ready, awaiting physical Validate)
    const targetPickingId = await exec(
      'stock.picking',
      'create',
      [{
        picking_type_id: targetTypeId,
        company_id: route.targetCompanyId,
        partner_id: route.targetPartnerId,
        location_id: targetSrcLocId,
        location_dest_id: targetDestLocId,
        origin: srcPicking.name,
        scheduled_date: srcPicking.scheduled_date || undefined,
        note: srcPicking.note || false,
      }],
      { context: targetCtx }
    );

    // Create moves + exact move lines (including mirrored Lots in target company)
    const moveEntries = [];
    for (const group of grouped.values()) {
      const moveId = await exec(
        'stock.move',
        'create',
        [{
          picking_id: targetPickingId,
          company_id: route.targetCompanyId,
          product_id: group.productId,
          product_uom_qty: group.totalQty,
          product_uom: group.uomId,
          location_id: targetSrcLocId,
          location_dest_id: targetDestLocId,
          origin: srcPicking.name,
        }],
        { context: targetCtx }
      );
      moveEntries.push({ moveId, group });
    }

    // Confirm picking so Odoo moves it to Ready (assigned)
    await exec('stock.picking', 'action_confirm', [[targetPickingId]], { context: targetCtx });

    // Pre-populate move lines with exact Qty and mirrored Lot/Serial numbers
    for (const { moveId, group } of moveEntries) {
      // Remove any auto-generated placeholder move lines on this move so we write exact lots & quantities cleanly
      const autoMls = await exec(
        'stock.move.line',
        'search',
        [[['move_id', '=', moveId]]],
        { context: targetCtx }
      );
      if (autoMls.length > 0) {
        await exec('stock.move.line', 'unlink', [autoMls], { context: targetCtx });
      }

      for (const line of group.lines) {
        const mlVals = {
          picking_id: targetPickingId,
          move_id: moveId,
          company_id: route.targetCompanyId,
          product_id: group.productId,
          product_uom_id: group.uomId,
          location_id: targetSrcLocId,
          location_dest_id: targetDestLocId,
          quantity: line.qty,
        };
        if (line.lotName) {
          const targetLotId = await ensureTargetLot(line.lotName, group.productId, route.targetCompanyId, targetCtx);
          mlVals.lot_id = targetLotId;
          mlVals.lot_name = line.lotName;
        }
        await exec('stock.move.line', 'create', [mlVals], { context: targetCtx });
      }
    }

    const created = (await exec(
      'stock.picking',
      'search_read',
      [[['id', '=', targetPickingId]]],
      { fields: ['id', 'name', 'state'], context: targetCtx }
    ))[0];

    // Post clear audit notes to Chatter on BOTH pickings
    await postChatterNote(
      srcPicking.id,
      `<p><b>[Auto Inter-Company]</b> Dokumen penerimaan otomatis dibuat di <b>${route.targetCompanyName} — ${targetWarehouseLabel}</b> (${targetTypeName}): <b>${created.name}</b> (Status: <b>${created.state}</b>, ${srcMoveLines.length} baris). Menunggu validasi fisik oleh penerima.</p>`,
      route.sourceCompanyId
    );
    await postChatterNote(
      targetPickingId,
      `<p><b>[Auto Inter-Company]</b> Dibuat otomatis dari pengiriman <b>${srcPicking.name}</b> (${route.sourceCompanyName}) ke <b>${targetWarehouseLabel}</b>. Qty &amp; Lot sudah diisi sesuai pengiriman — silakan cek fisik barang lalu klik <b>Validate</b>.</p>`,
      route.targetCompanyId
    );

    return {
      status: 'created',
      sourcePicking: srcPicking.name,
      targetWarehouse: targetWarehouseLabel,
      targetPickingType: targetTypeName,
      targetPickingId: created.id,
      targetPickingName: created.name,
      targetState: created.state,
      linesCreated: srcMoveLines.length,
    };
  },
};
