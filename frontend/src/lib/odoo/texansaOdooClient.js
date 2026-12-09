import { OdooClient } from './odooXmlRpcClient.js';

export const TEXANSA_COMPANY_ID = Number(process.env.ODOO_TEXANSA_COMPANY_ID || 11);

export const texansaOdooClient = new OdooClient({
  url: process.env.ODOO_URL || 'https://kanti-sehati-sukses.odoo.com',
  db: process.env.ODOO_DB || 'kanti-sehati-sukses',
  username: process.env.ODOO_TEXANSA_USERNAME || 'texansa@kantiss.com',
  password: process.env.ODOO_TEXANSA_PASSWORD || ''
});

export function getTexansaContext(extra = {}) {
  return {
    allowed_company_ids: [TEXANSA_COMPANY_ID],
    company_id: TEXANSA_COMPANY_ID,
    ...extra
  };
}

export async function texansaExec(model, method, args = [], kwargs = {}) {
  const mergedKwargs = {
    ...kwargs,
    context: getTexansaContext(kwargs.context || {})
  };
  return texansaOdooClient.executeKw(model, method, args, mergedKwargs);
}
