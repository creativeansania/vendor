import { supabaseServer } from '@/lib/supabaseServer';
import { texansaExec, TEXANSA_COMPANY_ID } from '@/lib/odoo/texansaOdooClient';

async function ensureDefaultPartner(outlet) {
  if (outlet.odoo_default_partner_id) return outlet.odoo_default_partner_id;
  const partnerName = `Walk-in Customer - ${outlet.name}`;
  const found = await texansaExec('res.partner', 'search_read', [
    [['name', '=', partnerName], ['company_id', 'in', [TEXANSA_COMPANY_ID, false]]]
  ], { fields: ['id'], limit: 1 });

  let pid = found?.[0]?.id;
  if (!pid) {
    pid = await texansaExec('res.partner', 'create', [{
      name: partnerName,
      company_id: TEXANSA_COMPANY_ID,
      customer_rank: 1
    }]);
  }
  await supabaseServer.from('pos_outlets').update({ odoo_default_partner_id: pid }).eq('id', outlet.id);
  return pid;
}

async function resolveJournalId(outlet, paymentMethod) {
  if (paymentMethod === 'cash' && outlet.odoo_cash_journal_id) return outlet.odoo_cash_journal_id;
  if (paymentMethod !== 'cash' && outlet.odoo_bank_journal_id) return outlet.odoo_bank_journal_id;

  const targetType = paymentMethod === 'cash' ? 'cash' : 'bank';
  const found = await texansaExec('account.journal', 'search_read', [
    [['company_id', '=', TEXANSA_COMPANY_ID], ['type', '=', targetType]]
  ], { fields: ['id'], limit: 1 });
  return found?.[0]?.id || null;
}

/**
 * Idempotent 4-step sync of a paid POS order into Odoo Company TEXANSA (#11):
 *   1) Create & Confirm sale.order (on branch warehouse + branch pricelist)
 *   2) Validate outgoing Delivery (stock.picking) -> deducts branch stock
 *   3) Create & Post Customer Invoice (account.move)
 *   4) Register & Reconcile Payment (account.payment.register) -> marks Invoice Paid
 */
export async function syncPosOrderToOdoo(posOrderId) {
  const { data: order, error: ordErr } = await supabaseServer
    .from('pos_orders')
    .select(`
      *,
      lines:pos_order_lines(*),
      outlet:pos_outlets(*)
    `)
    .eq('id', posOrderId)
    .single();

  if (ordErr || !order) throw new Error(`POS Order #${posOrderId} tidak ditemukan.`);
  if (order.odoo_sync_status === 'synced') return { skipped: true, order };
  if (order.status !== 'paid') return { skipped: true, reason: 'Order bukan status paid' };

  const outlet = order.outlet;
  const lines = order.lines || [];
  if (!outlet || lines.length === 0) throw new Error('Outlet atau baris item POS kosong.');

  await supabaseServer
    .from('pos_orders')
    .update({
      odoo_sync_status: 'processing',
      odoo_sync_attempts: (order.odoo_sync_attempts || 0) + 1,
      odoo_sync_error: null,
      updated_at: new Date().toISOString()
    })
    .eq('id', order.id);

  let soId = order.odoo_so_id;
  let soName = order.odoo_so_name;
  let pickingId = order.odoo_picking_id;
  let pickingName = order.odoo_picking_name;
  let invoiceId = order.odoo_invoice_id;
  let invoiceName = order.odoo_invoice_name;
  let paymentId = order.odoo_payment_id;

  try {
    // -----------------------------------------------------------------------
    // STEP 1: Create & Confirm Sales Order (idempotent by client_order_ref)
    // -----------------------------------------------------------------------
    if (!soId) {
      const existingSo = await texansaExec('sale.order', 'search_read', [
        [['company_id', '=', TEXANSA_COMPANY_ID], ['client_order_ref', '=', order.order_number]]
      ], { fields: ['id', 'name', 'state'], limit: 1 });

      if (existingSo?.length > 0) {
        soId = existingSo[0].id;
        soName = existingSo[0].name;
        if (existingSo[0].state === 'draft' || existingSo[0].state === 'sent') {
          await texansaExec('sale.order', 'action_confirm', [[soId]]);
        }
      } else {
        const partnerId = await ensureDefaultPartner(outlet);
        const noteText = [
          `POS Order: ${order.order_number}`,
          `Cabang: ${outlet.name} (${outlet.code})`,
          `Kasir: ${order.cashier_name}`,
          `Customer: ${order.customer_name}${order.customer_phone ? ' / ' + order.customer_phone : ''}`,
          `Metode Bayar: ${String(order.payment_method || 'cash').toUpperCase()}${order.payment_ref ? ' (' + order.payment_ref + ')' : ''}`,
          order.notes ? `Catatan: ${order.notes}` : ''
        ].filter(Boolean).join('\n');

        const orderLineCommands = lines.map((l) => [0, 0, {
          product_id: Number(l.odoo_product_id),
          product_uom_qty: Number(l.qty),
          price_unit: Number(l.unit_price),
          discount: Number(l.discount_pct || 0)
        }]);

        const soPayload = {
          company_id: TEXANSA_COMPANY_ID,
          partner_id: partnerId,
          warehouse_id: outlet.odoo_warehouse_id,
          client_order_ref: order.order_number,
          note: noteText,
          order_line: orderLineCommands
        };
        if (outlet.odoo_pricelist_id) {
          soPayload.pricelist_id = outlet.odoo_pricelist_id;
        }

        soId = await texansaExec('sale.order', 'create', [soPayload]);
        await texansaExec('sale.order', 'action_confirm', [[soId]]);
        const [soRow] = await texansaExec('sale.order', 'read', [[soId]], { fields: ['name'] });
        soName = soRow?.name || `SO#${soId}`;
      }

      await supabaseServer
        .from('pos_orders')
        .update({ odoo_so_id: soId, odoo_so_name: soName, updated_at: new Date().toISOString() })
        .eq('id', order.id);
    }

    // -----------------------------------------------------------------------
    // STEP 2: Validate Outgoing Delivery (deducts branch warehouse stock)
    // -----------------------------------------------------------------------
    if (!pickingId) {
      const [soRow] = await texansaExec('sale.order', 'read', [[soId]], { fields: ['picking_ids'] });
      const pIds = soRow?.picking_ids || [];
      if (pIds.length > 0) {
        const pickings = await texansaExec('stock.picking', 'read', [pIds], {
          fields: ['id', 'name', 'state', 'move_ids']
        });
        const targetPick = pickings.find((p) => p.state !== 'cancel') || pickings[0];
        if (targetPick) {
          pickingId = targetPick.id;
          pickingName = targetPick.name;
          if (targetPick.state !== 'done') {
            if (targetPick.move_ids?.length) {
              const moves = await texansaExec('stock.move', 'read', [targetPick.move_ids], {
                fields: ['id', 'product_uom_qty']
              });
              for (const m of moves || []) {
                await texansaExec('stock.move', 'write', [[m.id], {
                  quantity: Number(m.product_uom_qty || 0),
                  picked: true
                }]);
              }
            }
            const valRes = await texansaExec('stock.picking', 'button_validate', [[pickingId]]);
            if (valRes && typeof valRes === 'object' && valRes.res_model && valRes.res_id) {
              if (['stock.backorder.confirmation', 'stock.immediate.transfer'].includes(valRes.res_model)) {
                await texansaExec(valRes.res_model, 'process', [[valRes.res_id]]);
              }
            }
          }
          await supabaseServer
            .from('pos_orders')
            .update({ odoo_picking_id: pickingId, odoo_picking_name: pickingName, updated_at: new Date().toISOString() })
            .eq('id', order.id);
        }
      }
    }

    // -----------------------------------------------------------------------
    // STEP 3: Create & Post Customer Invoice from Sale Order
    // -----------------------------------------------------------------------
    if (!invoiceId) {
      const [soRow] = await texansaExec('sale.order', 'read', [[soId]], { fields: ['invoice_ids'] });
      let invIds = soRow?.invoice_ids || [];

      if (invIds.length === 0) {
        const wizId = await texansaExec('sale.advance.payment.inv', 'create', [{
          advance_payment_method: 'delivered'
        }], { context: { active_model: 'sale.order', active_ids: [soId], active_id: soId } });

        await texansaExec('sale.advance.payment.inv', 'create_invoices', [[wizId]], {
          context: { active_model: 'sale.order', active_ids: [soId], active_id: soId }
        });

        const [soAfter] = await texansaExec('sale.order', 'read', [[soId]], { fields: ['invoice_ids'] });
        invIds = soAfter?.invoice_ids || [];
      }

      if (invIds.length > 0) {
        invoiceId = invIds[0];
        const [inv] = await texansaExec('account.move', 'read', [[invoiceId]], { fields: ['id', 'name', 'state'] });
        if (inv && inv.state === 'draft') {
          await texansaExec('account.move', 'action_post', [[invoiceId]]);
        }
        const [invPosted] = await texansaExec('account.move', 'read', [[invoiceId]], { fields: ['name'] });
        invoiceName = invPosted?.name || `INV#${invoiceId}`;

        await supabaseServer
          .from('pos_orders')
          .update({ odoo_invoice_id: invoiceId, odoo_invoice_name: invoiceName, updated_at: new Date().toISOString() })
          .eq('id', order.id);
      }
    }

    // -----------------------------------------------------------------------
    // STEP 4: Register & Reconcile Payment on the Invoice
    // -----------------------------------------------------------------------
    if (invoiceId && !paymentId) {
      const [inv] = await texansaExec('account.move', 'read', [[invoiceId]], {
        fields: ['id', 'payment_state', 'amount_residual']
      });
      if (inv && inv.payment_state !== 'paid' && inv.payment_state !== 'in_payment' && Number(inv.amount_residual || 0) > 0) {
        const journalId = await resolveJournalId(outlet, order.payment_method);
        if (journalId) {
          const payWizPayload = {
            journal_id: journalId,
            amount: Number(inv.amount_residual),
            communication: `${order.order_number} (${String(order.payment_method).toUpperCase()})`
          };
          const payWizId = await texansaExec('account.payment.register', 'create', [payWizPayload], {
            context: { active_model: 'account.move', active_ids: [invoiceId] }
          });
          const payRes = await texansaExec('account.payment.register', 'action_create_payments', [[payWizId]], {
            context: { active_model: 'account.move', active_ids: [invoiceId] }
          });
          paymentId = payRes?.res_id || -1;
        }
      } else {
        paymentId = -1; // Already paid
      }
    }

    await supabaseServer
      .from('pos_orders')
      .update({
        odoo_payment_id: paymentId && paymentId > 0 ? paymentId : null,
        odoo_sync_status: 'synced',
        odoo_sync_error: null,
        odoo_synced_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      })
      .eq('id', order.id);

    return {
      success: true,
      odoo_so_id: soId,
      odoo_so_name: soName,
      odoo_picking_id: pickingId,
      odoo_picking_name: pickingName,
      odoo_invoice_id: invoiceId,
      odoo_invoice_name: invoiceName,
      odoo_payment_id: paymentId
    };
  } catch (err) {
    console.error(`[POS Sync Error] Order #${order.id} (${order.order_number}):`, err.message);
    await supabaseServer
      .from('pos_orders')
      .update({
        odoo_sync_status: 'failed',
        odoo_sync_error: String(err.message || err).slice(0, 1000),
        updated_at: new Date().toISOString()
      })
      .eq('id', order.id);
    return { success: false, error: err.message };
  }
}
