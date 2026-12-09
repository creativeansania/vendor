import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import bcrypt from 'bcryptjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.resolve(__dirname, '../.env.local');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    if (!line || line.startsWith('#') || !line.includes('=')) continue;
    const idx = line.indexOf('=');
    const k = line.slice(0, idx).trim();
    const v = line.slice(idx + 1).trim().replace(/^['"]|['"]$/g, '');
    if (!process.env[k]) process.env[k] = v;
  }
}

const { supabaseServer } = await import('../src/lib/supabaseServer.js');
const { texansaExec } = await import('../src/lib/odoo/texansaOdooClient.js');

async function main() {
  console.log('=== Seed Texansa POS Initial Outlet & Super Admin ===');

  // 1. Check if pos_outlets table exists in Supabase
  const { error: checkErr } = await supabaseServer.from('pos_outlets').select('id').limit(1);
  if (checkErr) {
    console.error('\n[!] Tabel pos_* belum ada di Supabase.');
    console.error('    Silakan jalankan isi file frontend/supabase-pos-schema.sql di Supabase Dashboard > SQL Editor terlebih dahulu.');
    console.error('    Detail error:', checkErr.message);
    process.exit(1);
  }

  // 2. Ensure Walk-in Customer partner exists in Odoo Company TEXANSA (#11)
  let walkinPartnerId = null;
  const existingPartner = await texansaExec('res.partner', 'search_read', [
    [['name', '=', 'Walk-in Customer POS Texansa']]
  ], { fields: ['id', 'name'], limit: 1 });
  if (existingPartner.length > 0) {
    walkinPartnerId = existingPartner[0].id;
  } else {
    walkinPartnerId = await texansaExec('res.partner', 'create', [{
      name: 'Walk-in Customer POS Texansa',
      company_id: 11,
      customer_rank: 1
    }]);
  }
  console.log('Walk-in Customer Partner ID in Odoo TEXANSA:', walkinPartnerId);

  // 3. Upsert Main Warehouse Outlet (WHTX - TEXANSA AZZH)
  const { data: outlet, error: outErr } = await supabaseServer
    .from('pos_outlets')
    .upsert({
      code: 'WHTX',
      name: 'TEXANSA AZZH (Gudang Utama)',
      address: 'Gudang Utama Texansa',
      receipt_header: 'TEXANSA',
      receipt_footer: 'Terima kasih telah berbelanja di Texansa!',
      odoo_warehouse_id: 83,
      odoo_warehouse_code: 'WHTX',
      odoo_stock_location_id: 773,
      odoo_pricelist_id: 34,
      odoo_pricelist_name: 'Default',
      odoo_default_partner_id: walkinPartnerId,
      odoo_cash_journal_id: 89,
      odoo_bank_journal_id: 86,
      is_main_warehouse: true,
      is_active: true
    }, { onConflict: 'code' })
    .select()
    .single();

  if (outErr) throw new Error('Failed upserting default outlet: ' + outErr.message);
  console.log('Seeded Outlet:', outlet.code, '-', outlet.name, `(id=${outlet.id})`);

  // 4. Upsert default Super Admin POS user
  const adminEmail = 'admin@texansa.id';
  const adminPass = 'texansa123';
  const passwordHash = await bcrypt.hash(adminPass, 10);

  const { data: existingAdmin } = await supabaseServer
    .from('pos_users')
    .select('id, email')
    .eq('email', adminEmail)
    .maybeSingle();

  if (!existingAdmin) {
    const { data: created, error: userErr } = await supabaseServer
      .from('pos_users')
      .insert({
        name: 'Admin Texansa POS',
        email: adminEmail,
        password_hash: passwordHash,
        role: 'pos_super_admin',
        outlet_id: outlet.id,
        is_active: true
      })
      .select('id, name, email, role')
      .single();
    if (userErr) throw new Error('Failed creating admin user: ' + userErr.message);
    console.log('Created Super Admin:', created, '| Default password:', adminPass);
  } else {
    console.log('Super Admin already exists:', existingAdmin.email);
  }

  console.log('\n=== SEED COMPLETE ===');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
