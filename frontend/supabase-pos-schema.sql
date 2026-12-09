-- ========================================================
-- TEXANSA POS (pos.kantiss.com) - SUPABASE POSTGRESQL SCHEMA
-- Eksekusi skrip ini di: Supabase Dashboard > SQL Editor > New query > Run
-- Seluruh tabel menggunakan prefix pos_* agar terisolasi dari tabel Vendor WIP.
-- ========================================================

-- 1. MASTER OUTLET / CABANG POS (Terhubung 1-ke-1 dengan Warehouse & Pricelist di Odoo Company TEXANSA #11)
CREATE TABLE IF NOT EXISTS pos_outlets (
  id SERIAL PRIMARY KEY,
  code VARCHAR(30) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  address TEXT DEFAULT '',
  phone VARCHAR(40) DEFAULT '',
  receipt_header TEXT DEFAULT 'TEXANSA',
  receipt_footer TEXT DEFAULT 'Terima kasih telah berbelanja!',
  odoo_warehouse_id INT NOT NULL,
  odoo_warehouse_code VARCHAR(30) DEFAULT '',
  odoo_stock_location_id INT NOT NULL,
  odoo_pricelist_id INT NULL,
  odoo_pricelist_name VARCHAR(120) DEFAULT '',
  odoo_default_partner_id INT NULL,
  odoo_cash_journal_id INT NULL,
  odoo_bank_journal_id INT NULL,
  is_main_warehouse BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_stock_synced_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE pos_outlets ADD COLUMN IF NOT EXISTS last_stock_synced_at TIMESTAMPTZ NULL;

CREATE INDEX IF NOT EXISTS idx_pos_outlets_wh ON pos_outlets(odoo_warehouse_id);

-- 2. USER KASIR / MANAGER / ADMIN POS
CREATE TABLE IF NOT EXISTS pos_users (
  id SERIAL PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  email VARCHAR(120) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role VARCHAR(40) NOT NULL CHECK (role IN ('pos_super_admin', 'pos_manager', 'pos_cashier')),
  outlet_id INT REFERENCES pos_outlets(id) ON DELETE SET NULL,
  token_version INT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pos_users_outlet ON pos_users(outlet_id);
CREATE INDEX IF NOT EXISTS idx_pos_users_email ON pos_users(email);

-- 3. SHIFT KASIR (BUKA / TUTUP KASIR)
CREATE TABLE IF NOT EXISTS pos_shifts (
  id SERIAL PRIMARY KEY,
  outlet_id INT NOT NULL REFERENCES pos_outlets(id) ON DELETE RESTRICT,
  user_id INT NOT NULL REFERENCES pos_users(id) ON DELETE RESTRICT,
  user_name VARCHAR(100) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  opening_cash NUMERIC(16,2) NOT NULL DEFAULT 0,
  expected_cash NUMERIC(16,2) NOT NULL DEFAULT 0,
  counted_cash NUMERIC(16,2) NULL,
  cash_difference NUMERIC(16,2) NULL,
  total_sales NUMERIC(16,2) NOT NULL DEFAULT 0,
  total_orders INT NOT NULL DEFAULT 0,
  notes TEXT DEFAULT '',
  opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS idx_pos_shifts_outlet_status ON pos_shifts(outlet_id, status);

-- 4. TRANSAKSI PENJUALAN POS
CREATE TABLE IF NOT EXISTS pos_orders (
  id SERIAL PRIMARY KEY,
  order_number VARCHAR(60) NOT NULL UNIQUE,
  outlet_id INT NOT NULL REFERENCES pos_outlets(id) ON DELETE RESTRICT,
  shift_id INT REFERENCES pos_shifts(id) ON DELETE SET NULL,
  cashier_id INT REFERENCES pos_users(id) ON DELETE SET NULL,
  cashier_name VARCHAR(100) NOT NULL,
  customer_name VARCHAR(120) NOT NULL DEFAULT 'Walk-in Customer',
  customer_phone VARCHAR(40) DEFAULT '',
  subtotal NUMERIC(16,2) NOT NULL DEFAULT 0,
  discount_total NUMERIC(16,2) NOT NULL DEFAULT 0,
  tax_total NUMERIC(16,2) NOT NULL DEFAULT 0,
  grand_total NUMERIC(16,2) NOT NULL DEFAULT 0,
  payment_method VARCHAR(30) NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash', 'qris', 'transfer', 'edc')),
  payment_ref VARCHAR(100) DEFAULT '',
  amount_paid NUMERIC(16,2) NOT NULL DEFAULT 0,
  change_amount NUMERIC(16,2) NOT NULL DEFAULT 0,
  status VARCHAR(20) NOT NULL DEFAULT 'paid' CHECK (status IN ('paid', 'voided', 'refunded')),
  notes TEXT DEFAULT '',
  -- Odoo Sync State (Opsi 1: SO -> Delivery -> Invoice -> Payment)
  odoo_sync_status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (odoo_sync_status IN ('pending', 'processing', 'synced', 'failed')),
  odoo_sync_attempts INT NOT NULL DEFAULT 0,
  odoo_sync_error TEXT NULL,
  odoo_so_id INT NULL,
  odoo_so_name VARCHAR(80) NULL,
  odoo_picking_id INT NULL,
  odoo_picking_name VARCHAR(80) NULL,
  odoo_invoice_id INT NULL,
  odoo_invoice_name VARCHAR(80) NULL,
  odoo_payment_id INT NULL,
  odoo_synced_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pos_orders_outlet_created ON pos_orders(outlet_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pos_orders_shift ON pos_orders(shift_id);
CREATE INDEX IF NOT EXISTS idx_pos_orders_sync ON pos_orders(odoo_sync_status);

-- 5. DETAIL ITEM TRANSAKSI POS
CREATE TABLE IF NOT EXISTS pos_order_lines (
  id SERIAL PRIMARY KEY,
  pos_order_id INT NOT NULL REFERENCES pos_orders(id) ON DELETE CASCADE,
  odoo_product_id INT NOT NULL,
  sku VARCHAR(80) DEFAULT '',
  barcode VARCHAR(80) DEFAULT '',
  product_name VARCHAR(255) NOT NULL,
  uom VARCHAR(40) DEFAULT 'pcs',
  qty NUMERIC(12,3) NOT NULL DEFAULT 1,
  unit_price NUMERIC(16,2) NOT NULL DEFAULT 0,
  discount_pct NUMERIC(6,2) NOT NULL DEFAULT 0,
  subtotal NUMERIC(16,2) NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_pos_order_lines_order ON pos_order_lines(pos_order_id);

-- 6. CACHE KATALOG PRODUK PER OUTLET (Hanya produk yg sudah ada stok di gudang cabang + harga Pricelist cabang)
CREATE TABLE IF NOT EXISTS pos_product_cache (
  id SERIAL PRIMARY KEY,
  outlet_id INT NOT NULL REFERENCES pos_outlets(id) ON DELETE CASCADE,
  odoo_product_id INT NOT NULL,
  odoo_tmpl_id INT NULL,
  sku VARCHAR(80) DEFAULT '',
  barcode VARCHAR(80) DEFAULT '',
  name VARCHAR(255) NOT NULL,
  category_name VARCHAR(150) DEFAULT 'Umum',
  uom VARCHAR(40) DEFAULT 'pcs',
  price NUMERIC(16,2) NOT NULL DEFAULT 0,
  qty_available NUMERIC(14,3) NOT NULL DEFAULT 0,
  image_base64 TEXT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_pos_outlet_product UNIQUE (outlet_id, odoo_product_id)
);

CREATE INDEX IF NOT EXISTS idx_pos_cache_outlet ON pos_product_cache(outlet_id);
CREATE INDEX IF NOT EXISTS idx_pos_cache_barcode ON pos_product_cache(outlet_id, barcode);
CREATE INDEX IF NOT EXISTS idx_pos_cache_sku ON pos_product_cache(outlet_id, sku);

-- 7. CACHE TRANSFER MASUK PER OUTLET (Di-push oleh Odoo Webhook / tombol Sync, sehingga POS baca 100% dari Supabase)
CREATE TABLE IF NOT EXISTS pos_transfers (
  id SERIAL PRIMARY KEY,
  outlet_id INT NOT NULL REFERENCES pos_outlets(id) ON DELETE CASCADE,
  odoo_picking_id INT NOT NULL,
  name VARCHAR(100) NOT NULL,
  origin VARCHAR(160) DEFAULT '-',
  state VARCHAR(30) NOT NULL DEFAULT 'assigned',
  scheduled_date TIMESTAMPTZ NULL,
  date_done TIMESTAMPTZ NULL,
  source_location VARCHAR(200) DEFAULT '-',
  dest_location VARCHAR(200) DEFAULT '-',
  partner_name VARCHAR(200) DEFAULT '-',
  lines JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_pos_outlet_picking UNIQUE (outlet_id, odoo_picking_id)
);

CREATE INDEX IF NOT EXISTS idx_pos_transfers_outlet_state ON pos_transfers(outlet_id, state);
CREATE INDEX IF NOT EXISTS idx_pos_transfers_picking ON pos_transfers(odoo_picking_id);

-- 8. LOG MUTASI STOK LOKAL PER CABANG (Audit trail keluar/masuk stok di Supabase)
CREATE TABLE IF NOT EXISTS pos_stock_movements (
  id SERIAL PRIMARY KEY,
  outlet_id INT NOT NULL REFERENCES pos_outlets(id) ON DELETE CASCADE,
  odoo_product_id INT NOT NULL,
  sku VARCHAR(80) DEFAULT '',
  product_name VARCHAR(255) DEFAULT '',
  movement_type VARCHAR(30) NOT NULL CHECK (movement_type IN ('sale', 'transfer_in', 'transfer_out', 'webhook_sync', 'manual_sync', 'adjustment')),
  qty_change NUMERIC(14,3) NOT NULL DEFAULT 0,
  qty_after NUMERIC(14,3) NOT NULL DEFAULT 0,
  reference VARCHAR(120) DEFAULT '',
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pos_stock_mov_outlet ON pos_stock_movements(outlet_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pos_stock_mov_prod ON pos_stock_movements(outlet_id, odoo_product_id);
