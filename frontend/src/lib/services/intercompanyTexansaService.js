import { adminOdooClient } from '../odoo/odooClient.js';

const COMPANY_KSS = 1; // PT. KANTI SEHATI SUKSES
const COMPANY_TEXANSA = 11; // TEXANSA
const PARTNER_KSS = 1; // PT. KANTI SEHATI SUKSES partner_id
const PARTNER_TEXANSA = 14334; // TEXANSA partner_id
const TRANSIT_LOCATION_ID = 6; // Virtual Locations/Inter-company transit

const ROUTES = {
  // GUDANG SUSANTEX (PT. KSS) -> TEXANSA (WHTX)
  KTX: {
    sourceCompanyId: COMPANY_KSS,
    targetCompanyId: COMPANY_TEXANSA,
    sourceCompanyName: 'PT. KANTI SEHATI SUKSES (GUDANG SUSANTEX)',
    targetCompanyName: 'TEXANSA',
    targetSequenceCode: 'TSX',
    targetPartnerId: PARTNER_KSS,
  },
  // TEXANSA (WHTX) -> GUDANG SUSANTEX (PT. KSS)
  RSX: {
    sourceCompanyId: COMPANY_TEXANSA,
    targetCompanyId: COMPANY_KSS,
    sourceCompanyName: 'TEXANSA',
    targetCompanyName: 'PT. KANTI SEHATI SUKSES (GUDANG SUSANTEX)',
    targetSequenceCode: 'RTX',
    targetPartnerId: PARTNER_TEXANSA,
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
    console.warn(`[IntercompanyTexansa] Failed to post chatter note on picking #${pickingId}:`, err.message);
  }
}

export const intercompanyTexansaService = {
  async processDonePickings(pickingIds = []) {
    const results = [];
    for (const pickingId of pickingIds) {
      try {
        const res = await this.processSinglePicking(pickingId);
        results.push({ pickingId, ...res });
      } catch (err) {
        console.error(`[IntercompanyTexansa] Error processing picking #${pickingId}:`, err);
        results.push({
          pickingId,
          status: 'error',
          error: err.message || String(err),
        });
      }
    }
    return { processed: results.length, results };
  },

  async processSinglePicking(pickingId) {
    const allCompaniesCtx = { allowed_company_ids: [COMPANY_KSS, COMPANY_TEXANSA] };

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
        ],
        context: allCompaniesCtx,
      }
    );

    if (pickings.length === 0) return { status: 'skipped', reason: 'picking_not_found' };

    const srcPicking = pickings[0];
    if (srcPicking.state !== 'done') return { status: 'skipped', reason: `state_is_${srcPicking.state}` };

    const srcTypeId = srcPicking.picking_type_id?.[0];
    if (!srcTypeId) return { status: 'skipped', reason: 'missing_picking_type' };

    const srcTypes = await exec(
      'stock.picking.type',
      'search_read',
      [[['id', '=', srcTypeId]]],
      { fields: ['id', 'name', 'sequence_code', 'company_id'], context: allCompaniesCtx }
    );
    const seqCode = srcTypes[0]?.sequence_code;
    const route = ROUTES[seqCode];

    if (!route) return { status: 'skipped', reason: `unsupported_sequence_code_${seqCode}` };

    const srcCompanyId = srcPicking.company_id?.[0];
    if (srcCompanyId !== route.sourceCompanyId) {
      return { status: 'skipped', reason: `company_mismatch_${srcCompanyId}` };
    }

    const targetCtx = {
      allowed_company_ids: [route.targetCompanyId, route.sourceCompanyId],
      default_company_id: route.targetCompanyId,
    };

    // Resolve target Operation Type dynamically by sequence_code + company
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
    const targetSrcLocId = targetType.default_location_src_id?.[0] || TRANSIT_LOCATION_ID;
    const targetDestLocId = targetType.default_location_dest_id?.[0];
    if (!targetDestLocId) {
      throw new Error(`Target picking type #${targetType.id} has no default_location_dest_id`);
    }

    // Idempotency check
    const existingReceipts = await exec(
      'stock.picking',
      'search_read',
      [[
        ['origin', '=', srcPicking.name],
        ['picking_type_id', '=', targetType.id],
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

    const srcMoveLines = await exec(
      'stock.move.line',
      'search_read',
      [[
        ['picking_id', '=', srcPicking.id],
        ['quantity', '>', 0],
      ]],
      {
        fields: ['id', 'product_id', 'product_uom_id', 'quantity', 'lot_id', 'lot_name'],
        context: allCompaniesCtx,
      }
    );

    if (srcMoveLines.length === 0) return { status: 'skipped', reason: 'no_positive_done_move_lines' };

    const grouped = new Map();
    for (const ml of srcMoveLines) {
      const productId = ml.product_id[0];
      const uomId = ml.product_uom_id[0];
      const key = `${productId}:${uomId}`;
      if (!grouped.has(key)) {
        grouped.set(key, {
          productId,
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

    const targetPickingId = await exec(
      'stock.picking',
      'create',
      [{
        picking_type_id: targetType.id,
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

    await exec('stock.picking', 'action_confirm', [[targetPickingId]], { context: targetCtx });

    for (const { moveId, group } of moveEntries) {
      const autoMls = await exec('stock.move.line', 'search', [[['move_id', '=', moveId]]], { context: targetCtx });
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

    // Model B check: if receiving into TEXANSA (co 11), check if any shipped product still has Cost (standard_price) = 0 in TEXANSA
    const zeroCostProducts = [];
    if (route.targetCompanyId === COMPANY_TEXANSA) {
      const uniqueProdIds = Array.from(new Set(Array.from(grouped.values()).map(g => g.productId)));
      const texProds = await exec(
        'product.product',
        'search_read',
        [[['id', 'in', uniqueProdIds]]],
        { fields: ['id', 'display_name', 'standard_price'], context: { allowed_company_ids: [COMPANY_TEXANSA] } }
      );
      for (const p of texProds) {
        if (!p.standard_price || Number(p.standard_price) <= 0) {
          zeroCostProducts.push(p.display_name);
        }
      }
    }

    // Full-Auto: immediately validate target Receipt so stock enters destination warehouse right away
    let autoValidated = false;
    let validateError = null;
    try {
      await exec('stock.picking', 'button_validate', [[targetPickingId]], {
        context: { ...targetCtx, skip_backorder: true, skip_sms: true },
      });
      autoValidated = true;
    } catch (err) {
      validateError = err.message || String(err);
      console.error(`[IntercompanyTexansa] Auto-validate failed on picking #${targetPickingId}:`, validateError);
    }

    const created = (await exec(
      'stock.picking',
      'search_read',
      [[['id', '=', targetPickingId]]],
      { fields: ['id', 'name', 'state'], context: targetCtx }
    ))[0];

    const statusDesc = autoValidated && created.state === 'done'
      ? 'otomatis tervalidasi (Done)'
      : `status ${created.state}${validateError ? ` — auto-validate gagal: ${validateError}` : ''}`;

    const zeroCostWarningHtml = zeroCostProducts.length > 0
      ? `<br/><b>⚠️ Perhatian HPP TEXANSA (Rp 0):</b> Produk berikut belum diisi <i>Cost/HPP</i> di company <b>TEXANSA</b> (mohon diisi oleh Accounting agar HPP P&amp;L akurat saat terjual):<ul>${zeroCostProducts.map(n => `<li>${n}</li>`).join('')}</ul>`
      : '';

    await postChatterNote(
      srcPicking.id,
      `<p><b>[Auto Inter-Company]</b> Dokumen penerimaan otomatis dibuat di <b>${route.targetCompanyName}</b> (${targetType.name}): <b>${created.name}</b> — <b>${statusDesc}</b> (${srcMoveLines.length} baris).</p>${zeroCostWarningHtml}`,
      route.sourceCompanyId
    );
    await postChatterNote(
      targetPickingId,
      `<p><b>[Auto Inter-Company]</b> Dibuat &amp; diproses otomatis dari pengiriman <b>${srcPicking.name}</b> (${route.sourceCompanyName}) — <b>${statusDesc}</b>.</p>${zeroCostWarningHtml}`,
      route.targetCompanyId
    );

    return {
      status: autoValidated && created.state === 'done' ? 'created_and_done' : 'created',
      sourcePicking: srcPicking.name,
      targetPickingType: targetType.name,
      targetPickingId: created.id,
      targetPickingName: created.name,
      targetState: created.state,
      autoValidated,
      validateError,
      zeroCostProducts,
      linesCreated: srcMoveLines.length,
    };
  },
};
