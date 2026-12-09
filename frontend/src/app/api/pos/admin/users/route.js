import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { authenticatePosRequest } from '@/lib/posAuth';
import { supabaseServer } from '@/lib/supabaseServer';

export async function GET(req) {
  const auth = await authenticatePosRequest(req, ['pos_super_admin']);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { data, error } = await supabaseServer
    .from('pos_users')
    .select('id, name, email, role, outlet_id, is_active, last_login_at, created_at, outlet:pos_outlets(id, code, name)')
    .order('created_at', { ascending: false });

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ users: data || [] });
}

export async function POST(req) {
  const auth = await authenticatePosRequest(req, ['pos_super_admin']);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  try {
    const b = await req.json();
    if (!b.name || !b.email || !b.password || !b.role) {
      return NextResponse.json({ error: 'Nama, email, password, dan role wajib diisi.' }, { status: 400 });
    }
    if (b.role !== 'pos_super_admin' && !b.outlet_id) {
      return NextResponse.json({ error: 'Untuk role Kasir / Kepala Cabang, wajib memilih 1 gudang/cabang.' }, { status: 400 });
    }
    const passwordHash = await bcrypt.hash(String(b.password), 10);
    const { data, error } = await supabaseServer
      .from('pos_users')
      .insert({
        name: String(b.name).trim(),
        email: String(b.email).trim().toLowerCase(),
        password_hash: passwordHash,
        role: b.role,
        outlet_id: b.outlet_id ? Number(b.outlet_id) : null,
        is_active: true
      })
      .select('id, name, email, role, outlet_id, is_active')
      .single();

    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({ success: true, user: data });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function PATCH(req) {
  const auth = await authenticatePosRequest(req, ['pos_super_admin']);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  try {
    const b = await req.json();
    if (!b.id) return NextResponse.json({ error: 'id user wajib diisi.' }, { status: 400 });

    const updates = { updated_at: new Date().toISOString() };
    if (b.name !== undefined) updates.name = String(b.name).trim();
    if (b.role !== undefined) updates.role = b.role;
    if (b.outlet_id !== undefined) updates.outlet_id = b.outlet_id ? Number(b.outlet_id) : null;

    const targetRole = updates.role || (await supabaseServer.from('pos_users').select('role').eq('id', Number(b.id)).single()).data?.role;
    const targetOutlet = updates.outlet_id !== undefined
      ? updates.outlet_id
      : (await supabaseServer.from('pos_users').select('outlet_id').eq('id', Number(b.id)).single()).data?.outlet_id;
    if (targetRole !== 'pos_super_admin' && !targetOutlet) {
      return NextResponse.json({ error: 'Untuk role Kasir / Kepala Cabang, wajib terikat ke 1 gudang/cabang.' }, { status: 400 });
    }
    if (b.is_active !== undefined) updates.is_active = Boolean(b.is_active);
    if (b.password) {
      updates.password_hash = await bcrypt.hash(String(b.password), 10);
      // Invalidate old sessions when password changes
      const { data: curr } = await supabaseServer.from('pos_users').select('token_version').eq('id', Number(b.id)).single();
      updates.token_version = (curr?.token_version || 0) + 1;
    }

    const { data, error } = await supabaseServer
      .from('pos_users')
      .update(updates)
      .eq('id', Number(b.id))
      .select('id, name, email, role, outlet_id, is_active')
      .single();

    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({ success: true, user: data });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
