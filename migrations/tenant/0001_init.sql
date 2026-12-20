-- Database toko: seluruh data operasional satu tenant.
PRAGMA foreign_keys = ON;

CREATE TABLE branches (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  address TEXT,
  phone TEXT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','admin','cashier')),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE user_branches (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, branch_id)
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  user_agent TEXT
);

CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE products (
  id TEXT PRIMARY KEY,
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT,
  base_unit TEXT NOT NULL,
  sell_unit TEXT NOT NULL,
  conversion_factor_milli INTEGER NOT NULL CHECK (conversion_factor_milli > 0),
  price_retail INTEGER NOT NULL CHECK (price_retail >= 0),
  price_wholesale INTEGER CHECK (price_wholesale IS NULL OR price_wholesale >= 0),
  price_project INTEGER CHECK (price_project IS NULL OR price_project >= 0),
  min_stock_milli INTEGER NOT NULL DEFAULT 0 CHECK (min_stock_milli >= 0),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_products_name ON products(name);

CREATE TABLE customers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT,
  address TEXT,
  price_level TEXT NOT NULL DEFAULT 'retail' CHECK (price_level IN ('retail','wholesale','project')),
  credit_limit INTEGER NOT NULL DEFAULT 0 CHECK (credit_limit >= 0),
  credit_term_days INTEGER NOT NULL DEFAULT 14 CHECK (credit_term_days >= 0),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_customers_name ON customers(name);

CREATE TABLE branch_stocks (
  branch_id TEXT NOT NULL REFERENCES branches(id),
  product_id TEXT NOT NULL REFERENCES products(id),
  qty_milli INTEGER NOT NULL DEFAULT 0 CHECK (qty_milli >= 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (branch_id, product_id)
);

CREATE TABLE stock_movements (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  product_id TEXT NOT NULL REFERENCES products(id),
  qty_milli INTEGER NOT NULL CHECK (qty_milli <> 0),
  movement_type TEXT NOT NULL CHECK (movement_type IN ('opening','sale','adjustment')),
  ref_type TEXT,
  ref_id TEXT,
  note TEXT,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  CHECK (movement_type <> 'opening' OR qty_milli > 0),
  CHECK (movement_type <> 'sale' OR qty_milli < 0)
);

CREATE INDEX idx_stock_movements_branch_product ON stock_movements(branch_id, product_id, created_at);

-- Setiap mutasi stok langsung memperbarui saldo. CHECK qty_milli >= 0 pada branch_stocks
-- membatalkan seluruh transaksi bila saldo akan menjadi minus.
CREATE TRIGGER trg_stock_movements_apply
AFTER INSERT ON stock_movements
BEGIN
  -- Perbarui saldo yang sudah ada lebih dulu. Jangan memakai UPSERT dengan nilai negatif:
  -- SQLite dapat memeriksa CHECK pada baris yang diusulkan sebelum konflik primary key selesai.
  UPDATE branch_stocks
     SET qty_milli = qty_milli + NEW.qty_milli,
         updated_at = NEW.created_at
   WHERE branch_id = NEW.branch_id AND product_id = NEW.product_id;

  INSERT INTO branch_stocks (branch_id, product_id, qty_milli, updated_at)
  SELECT NEW.branch_id, NEW.product_id, NEW.qty_milli, NEW.created_at
   WHERE NOT EXISTS (
     SELECT 1 FROM branch_stocks
      WHERE branch_id = NEW.branch_id AND product_id = NEW.product_id
   );
END;

CREATE TABLE sales (
  id TEXT PRIMARY KEY,
  invoice_no TEXT NOT NULL UNIQUE,
  idempotency_key TEXT NOT NULL UNIQUE,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  cashier_id TEXT NOT NULL REFERENCES users(id),
  customer_id TEXT REFERENCES customers(id),
  sale_type TEXT NOT NULL CHECK (sale_type IN ('cash','credit')),
  subtotal INTEGER NOT NULL CHECK (subtotal >= 0),
  total INTEGER NOT NULL CHECK (total >= 0),
  paid_amount INTEGER NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  cash_received INTEGER,
  change_amount INTEGER NOT NULL DEFAULT 0 CHECK (change_amount >= 0),
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('posted','voided')),
  created_at TEXT NOT NULL,
  CHECK (paid_amount <= total),
  CHECK (subtotal = total),
  CHECK (
    (sale_type = 'cash' AND cash_received IS NOT NULL AND cash_received >= total AND change_amount = cash_received - total AND paid_amount = total)
    OR
    (sale_type = 'credit' AND customer_id IS NOT NULL AND due_date IS NOT NULL AND cash_received IS NULL AND change_amount = 0)
  )
);

CREATE INDEX idx_sales_branch_created ON sales(branch_id, created_at);
CREATE INDEX idx_sales_customer ON sales(customer_id);
CREATE INDEX idx_sales_type ON sales(sale_type);

CREATE TABLE sale_items (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id),
  product_name TEXT NOT NULL,
  sku TEXT NOT NULL,
  sell_unit TEXT NOT NULL,
  base_unit TEXT NOT NULL,
  conversion_factor_milli INTEGER NOT NULL CHECK (conversion_factor_milli > 0),
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  qty_base_milli INTEGER NOT NULL CHECK (qty_base_milli > 0),
  unit_price INTEGER NOT NULL CHECK (unit_price >= 0),
  line_total INTEGER NOT NULL CHECK (line_total >= 0),
  created_at TEXT NOT NULL
);

CREATE INDEX idx_sale_items_sale ON sale_items(sale_id);
CREATE INDEX idx_sale_items_product ON sale_items(product_id);

CREATE TABLE payments (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL REFERENCES sales(id),
  idempotency_key TEXT NOT NULL UNIQUE,
  amount INTEGER NOT NULL CHECK (amount > 0),
  method TEXT NOT NULL CHECK (method IN ('cash','transfer')),
  note TEXT,
  received_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE INDEX idx_payments_sale ON payments(sale_id);

CREATE TRIGGER trg_payments_validate_before
BEFORE INSERT ON payments
WHEN (SELECT status FROM sales WHERE id = NEW.sale_id) IS NOT 'posted'
BEGIN
  SELECT RAISE(ABORT, 'SALE_NOT_PAYABLE');
END;

-- Pembayaran menambah paid_amount. CHECK paid_amount <= total pada sales
-- membatalkan insert pembayaran bila melebihi sisa bon.
CREATE TRIGGER trg_payments_apply
AFTER INSERT ON payments
BEGIN
  UPDATE sales SET paid_amount = paid_amount + NEW.amount WHERE id = NEW.sale_id;
END;

CREATE TABLE document_counters (
  branch_id TEXT NOT NULL REFERENCES branches(id),
  doc_type TEXT NOT NULL,
  period TEXT NOT NULL,
  last_value INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (branch_id, doc_type, period)
);

CREATE TABLE audit_logs (
  id TEXT PRIMARY KEY,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('user','platform')),
  actor_id TEXT NOT NULL,
  actor_name TEXT,
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  detail TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_audit_logs_created ON audit_logs(created_at);
