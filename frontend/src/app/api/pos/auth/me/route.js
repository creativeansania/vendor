import { NextResponse } from 'next/server';
import { authenticatePosRequest } from '@/lib/posAuth';
import { supabaseServer } from '@/lib/supabaseServer';

export async function GET(req) {
  const auth = await authenticatePosRequest(req);
  if (auth.error) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { user } = auth;
  let outlets = [];
  if (user.role === 'pos_super_admin') {
    const { data } = await supabaseServer
      .from('pos_outlets')
      .select('*')
      .eq('is_active', true)
      .order('is_main_warehouse', { ascending: false })
      .order('name', { ascending: true });
    outlets = data || [];
  } else if (user.outlet) {
    outlets = [user.outlet];
  }

  return NextResponse.json({ user, outlets });
}
