import jwt from 'jsonwebtoken';
import { supabaseServer } from './supabaseServer.js';

export const POS_COOKIE_NAME = 'pos_token';
export const POS_COOKIE_MAX_AGE = 60 * 60 * 24 * 7; // 7 days

function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET environment variable belum dikonfigurasi.');
  return secret;
}

export function signPosToken(user) {
  return jwt.sign(
    {
      scope: 'texansa_pos',
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      outlet_id: user.outlet_id,
      token_version: user.token_version || 0
    },
    getJwtSecret(),
    { expiresIn: '7d' }
  );
}

export function verifyPosJwt(token) {
  if (!token) return null;
  try {
    const decoded = jwt.verify(token, getJwtSecret());
    if (decoded?.scope !== 'texansa_pos') return null;
    return decoded;
  } catch {
    return null;
  }
}

function extractPosToken(req) {
  const cookieToken = req.cookies?.get?.(POS_COOKIE_NAME)?.value;
  if (cookieToken) return cookieToken;

  const rawCookie = req.headers?.get?.('cookie');
  if (rawCookie) {
    const match = rawCookie
      .split(';')
      .map((p) => p.trim())
      .find((p) => p.startsWith(`${POS_COOKIE_NAME}=`));
    if (match) {
      const val = decodeURIComponent(match.substring(POS_COOKIE_NAME.length + 1));
      if (val) return val;
    }
  }

  const authHeader = req.headers?.get?.('authorization');
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.substring(7).trim();
  }
  return null;
}

export async function authenticatePosRequest(req, allowedRoles = null) {
  const token = extractPosToken(req);
  if (!token) {
    return { error: 'Sesi POS tidak ditemukan. Silakan login kembali.', status: 401 };
  }

  const decoded = verifyPosJwt(token);
  if (!decoded) {
    return { error: 'Token POS tidak valid atau kadaluarsa.', status: 401 };
  }

  const { data: user, error } = await supabaseServer
    .from('pos_users')
    .select(`
      id, name, email, role, outlet_id, token_version, is_active,
      outlet:pos_outlets (
        id, code, name, address, phone, receipt_header, receipt_footer,
        odoo_warehouse_id, odoo_warehouse_code, odoo_stock_location_id,
        odoo_pricelist_id, odoo_pricelist_name, odoo_default_partner_id,
        odoo_cash_journal_id, odoo_bank_journal_id, is_main_warehouse, is_active
      )
    `)
    .eq('id', decoded.id)
    .single();

  if (error || !user || !user.is_active) {
    return { error: 'Akun POS tidak aktif atau tidak ditemukan.', status: 401 };
  }

  if (user.token_version !== decoded.token_version) {
    return { error: 'Sesi login POS telah kadaluarsa. Silakan login ulang.', status: 401 };
  }

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return { error: 'Anda tidak memiliki akses untuk fitur ini.', status: 403 };
  }

  return { user };
}
