-- Stok per toko, penjualan, pembayaran piutang, dan nomor nota.
PRAGMA foreign_keys = ON;

CREATE TABLE store_stocks (
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  qty_milli INTEGER NOT NULL DEFAULT 0,
  min_stock_milli INTEGER NOT NULL DEFAULT 0 CHECK (min_stock_milli >= 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (store_id, product_id)
);

CREATE TABLE stock_movements (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id),
  product_id TEXT NOT NULL REFERENCES products(id),
  qty_milli INTEGER NOT NULL CHECK (qty_milli <> 0),
  movement_type TEXT NOT NULL CHECK (movement_type IN ('opening','sale','sale_return','purchase','purchase_return','transfer_out','transfer_in','opname','adjustment')),
  ref_type TEXT,
  ref_id TEXT,
  note TEXT,
  allow_negative INTEGER NOT NULL DEFAULT 0 CHECK (allow_negative IN (0,1)),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_stock_movements_store_product ON stock_movements(store_id, product_id, created_at);

-- Setiap mutasi memperbarui saldo. Saldo negatif hanya diizinkan bila allow_negative = 1
-- dan perintah berasal dari akun yang memiliki izin stok minus.
CREATE TRIGGER trg_stock_movements_apply
AFTER INSERT ON stock_movements
BEGIN
  UPDATE store_stocks
     SET qty_milli = qty_milli + NEW.qty_milli,
         updated_at = NEW.created_at
   WHERE store_id = NEW.store_id AND product_id = NEW.product_id;

  INSERT INTO store_stocks (store_id, product_id, qty_milli, min_stock_milli, updated_at)
  SELECT NEW.store_id, NEW.product_id, NEW.qty_milli, 0, NEW.created_at
   WHERE NOT EXISTS (
     SELECT 1 FROM store_stocks
      WHERE store_id = NEW.store_id AND product_id = NEW.product_id
   );

  SELECT CASE
    WHEN NEW.allow_negative = 0
     AND (SELECT qty_milli FROM store_stocks WHERE store_id = NEW.store_id AND product_id = NEW.product_id) < 0
    THEN RAISE(ABORT, 'STOCK_NEGATIVE')
  END;
END;

CREATE TABLE document_counters (
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  doc_type TEXT NOT NULL,
  period TEXT NOT NULL,
  last_value INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (store_id, doc_type, period)
);

CREATE TABLE sales (
  id TEXT PRIMARY KEY,
  invoice_no TEXT NOT NULL UNIQUE,
  idempotency_key TEXT NOT NULL UNIQUE,
  store_id TEXT NOT NULL REFERENCES stores(id),
  cashier_id TEXT NOT NULL,
  cashier_name TEXT NOT NULL,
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

CREATE INDEX idx_sales_store_created ON sales(store_id, created_at);
CREATE INDEX idx_sales_customer ON sales(customer_id);

CREATE TABLE sale_items (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id),
  product_unit_id TEXT NOT NULL REFERENCES product_units(id),
  product_name TEXT NOT NULL,
  sku TEXT NOT NULL,
  unit_name TEXT NOT NULL,
  base_unit TEXT,
  conversion_factor_milli INTEGER NOT NULL CHECK (conversion_factor_milli > 0),
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  qty_base_milli INTEGER NOT NULL CHECK (qty_base_milli >= 0),
  unit_price INTEGER NOT NULL CHECK (unit_price >= 0),
  line_total INTEGER NOT NULL CHECK (line_total >= 0),
  created_at TEXT NOT NULL
);

CREATE INDEX idx_sale_items_sale ON sale_items(sale_id);

CREATE TABLE customer_payments (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id),
  customer_id TEXT NOT NULL REFERENCES customers(id),
  idempotency_key TEXT NOT NULL UNIQUE,
  amount INTEGER NOT NULL CHECK (amount > 0),
  method TEXT NOT NULL CHECK (method IN ('cash','transfer','qris','other')),
  note TEXT,
  received_by TEXT NOT NULL,
  received_by_name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_customer_payments_customer ON customer_payments(customer_id, created_at);

CREATE TABLE payment_allocations (
  payment_id TEXT NOT NULL REFERENCES customer_payments(id) ON DELETE CASCADE,
  sale_id TEXT NOT NULL REFERENCES sales(id),
  amount INTEGER NOT NULL CHECK (amount > 0),
  PRIMARY KEY (payment_id, sale_id)
);

CREATE INDEX idx_payment_allocations_sale ON payment_allocations(sale_id);

CREATE TRIGGER trg_payment_allocations_apply
AFTER INSERT ON payment_allocations
BEGIN
  UPDATE sales
     SET paid_amount = paid_amount + NEW.amount
   WHERE id = NEW.sale_id;
END;
