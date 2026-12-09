import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { supabaseServer } from '@/lib/supabaseServer';
import { POS_COOKIE_NAME, POS_COOKIE_MAX_AGE, signPosToken } from '@/lib/posAuth';

export async function POST(req) {
  try {
    const { email, password } = await req.json();
    if (!email || !password) {
      return NextResponse.json({ error: 'Email dan password wajib diisi.' }, { status: 400 });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const { data: user, error } = await supabaseServer
      .from('pos_users')
      .select(`
        id, name, email, password_hash, role, outlet_id, token_version, is_active,
        outlet:pos_outlets (
          id, code, name, address, phone, receipt_header, receipt_footer,
          odoo_warehouse_id, odoo_warehouse_code, odoo_stock_location_id,
          odoo_pricelist_id, odoo_pricelist_name, is_main_warehouse, is_active
        )
      `)
      .eq('email', cleanEmail)
      .single();

    if (error || !user) {
      return NextResponse.json({ error: 'Email atau password salah.' }, { status: 401 });
    }
    if (!user.is_active) {
      return NextResponse.json({ error: 'Akun POS Anda dinonaktifkan. Hubungi admin.' }, { status: 403 });
    }

    const ok = await bcrypt.compare(String(password), user.password_hash);
    if (!ok) {
      return NextResponse.json({ error: 'Email atau password salah.' }, { status: 401 });
    }

    await supabaseServer
      .from('pos_users')
      .update({ last_login_at: new Date().toISOString() })
      .eq('id', user.id);

    const token = signPosToken(user);
    const { password_hash: _ph, ...safeUser } = user;

    const res = NextResponse.json({ success: true, user: safeUser });
    res.cookies.set(POS_COOKIE_NAME, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: POS_COOKIE_MAX_AGE,
      path: '/'
    });
    return res;
  } catch (err) {
    console.error('[POS Login]', err);
    return NextResponse.json({ error: 'Gagal login POS: ' + err.message }, { status: 500 });
  }
}
