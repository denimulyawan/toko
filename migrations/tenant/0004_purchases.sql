-- Pembelian, penerimaan bertahap, harga pokok rata-rata, dan utang pemasok.
PRAGMA foreign_keys = ON;

ALTER TABLE store_stocks ADD COLUMN avg_cost_milli INTEGER NOT NULL DEFAULT 0;

CREATE TABLE purchases (
  id TEXT PRIMARY KEY,
  purchase_no TEXT NOT NULL UNIQUE,
  idempotency_key TEXT NOT NULL UNIQUE,
  store_id TEXT NOT NULL REFERENCES stores(id),
  supplier_id TEXT NOT NULL REFERENCES suppliers(id),
  purchase_date TEXT NOT NULL,
  due_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','partial','received','cancelled')),
  total INTEGER NOT NULL CHECK (total >= 0),
  received_total INTEGER NOT NULL DEFAULT 0 CHECK (received_total >= 0),
  paid_amount INTEGER NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  note TEXT,
  created_by TEXT NOT NULL,
  created_by_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (paid_amount <= received_total),
  CHECK (received_total <= total)
);

CREATE INDEX idx_purchases_store ON purchases(store_id, created_at);
CREATE INDEX idx_purchases_supplier ON purchases(supplier_id);

CREATE TABLE purchase_items (
  id TEXT PRIMARY KEY,
  purchase_id TEXT NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id),
  product_unit_id TEXT NOT NULL REFERENCES product_units(id),
  product_name TEXT NOT NULL,
  sku TEXT NOT NULL,
  unit_name TEXT NOT NULL,
  base_unit TEXT,
  conversion_factor_milli INTEGER NOT NULL CHECK (conversion_factor_milli > 0),
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  qty_received_milli INTEGER NOT NULL DEFAULT 0 CHECK (qty_received_milli >= 0 AND qty_received_milli <= qty_milli),
  unit_cost INTEGER NOT NULL CHECK (unit_cost >= 0),
  line_total INTEGER NOT NULL CHECK (line_total >= 0),
  created_at TEXT NOT NULL,
  UNIQUE (purchase_id, product_unit_id)
);

CREATE INDEX idx_purchase_items_purchase ON purchase_items(purchase_id);

CREATE TABLE purchase_receipts (
  id TEXT PRIMARY KEY,
  purchase_id TEXT NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  receipt_no TEXT NOT NULL UNIQUE,
  idempotency_key TEXT NOT NULL UNIQUE,
  store_id TEXT NOT NULL REFERENCES stores(id),
  note TEXT,
  created_by TEXT NOT NULL,
  created_by_name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_purchase_receipts_purchase ON purchase_receipts(purchase_id, created_at);

CREATE TABLE purchase_receipt_items (
  id TEXT PRIMARY KEY,
  receipt_id TEXT NOT NULL REFERENCES purchase_receipts(id) ON DELETE CASCADE,
  purchase_item_id TEXT NOT NULL REFERENCES purchase_items(id),
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  qty_base_milli INTEGER NOT NULL CHECK (qty_base_milli > 0),
  unit_cost INTEGER NOT NULL CHECK (unit_cost >= 0),
  line_total INTEGER NOT NULL CHECK (line_total >= 0),
  created_at TEXT NOT NULL
);

CREATE INDEX idx_purchase_receipt_items_receipt ON purchase_receipt_items(receipt_id);

CREATE TABLE supplier_payments (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id),
  supplier_id TEXT NOT NULL REFERENCES suppliers(id),
  idempotency_key TEXT NOT NULL UNIQUE,
  amount INTEGER NOT NULL CHECK (amount > 0),
  method TEXT NOT NULL CHECK (method IN ('cash','transfer','qris','other')),
  note TEXT,
  paid_by TEXT NOT NULL,
  paid_by_name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_supplier_payments_supplier ON supplier_payments(supplier_id, created_at);

CREATE TABLE supplier_payment_allocations (
  payment_id TEXT NOT NULL REFERENCES supplier_payments(id) ON DELETE CASCADE,
  purchase_id TEXT NOT NULL REFERENCES purchases(id),
  amount INTEGER NOT NULL CHECK (amount > 0),
  PRIMARY KEY (payment_id, purchase_id)
);

CREATE INDEX idx_supplier_payment_allocations_purchase ON supplier_payment_allocations(purchase_id);

CREATE TRIGGER trg_supplier_payment_allocations_apply
AFTER INSERT ON supplier_payment_allocations
BEGIN
  UPDATE purchases
     SET paid_amount = paid_amount + NEW.amount
   WHERE id = NEW.purchase_id;
END;
