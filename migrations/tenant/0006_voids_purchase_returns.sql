-- Pembatalan nota, retur pembelian, dan opname stok.
PRAGMA foreign_keys = ON;

CREATE TABLE sale_voids (
  id TEXT PRIMARY KEY,
  void_no TEXT NOT NULL UNIQUE,
  idempotency_key TEXT NOT NULL UNIQUE,
  sale_id TEXT NOT NULL UNIQUE REFERENCES sales(id),
  store_id TEXT NOT NULL REFERENCES stores(id),
  reason TEXT NOT NULL,
  cash_refund_amount INTEGER NOT NULL DEFAULT 0 CHECK (cash_refund_amount >= 0),
  created_by TEXT NOT NULL,
  created_by_name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

ALTER TABLE purchases ADD COLUMN returned_total INTEGER NOT NULL DEFAULT 0;

CREATE TABLE purchase_returns (
  id TEXT PRIMARY KEY,
  return_no TEXT NOT NULL UNIQUE,
  idempotency_key TEXT NOT NULL UNIQUE,
  purchase_id TEXT NOT NULL REFERENCES purchases(id),
  store_id TEXT NOT NULL REFERENCES stores(id),
  supplier_id TEXT NOT NULL REFERENCES suppliers(id),
  return_date TEXT NOT NULL,
  reason TEXT NOT NULL,
  total INTEGER NOT NULL CHECK (total >= 0),
  supplier_credit_amount INTEGER NOT NULL DEFAULT 0 CHECK (supplier_credit_amount >= 0),
  created_by TEXT NOT NULL,
  created_by_name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_purchase_returns_purchase ON purchase_returns(purchase_id, created_at);

CREATE TABLE purchase_return_items (
  id TEXT PRIMARY KEY,
  return_id TEXT NOT NULL REFERENCES purchase_returns(id) ON DELETE CASCADE,
  purchase_item_id TEXT NOT NULL REFERENCES purchase_items(id),
  product_id TEXT NOT NULL REFERENCES products(id),
  product_unit_id TEXT NOT NULL REFERENCES product_units(id),
  product_name TEXT NOT NULL,
  unit_name TEXT NOT NULL,
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  qty_base_milli INTEGER NOT NULL CHECK (qty_base_milli > 0),
  unit_cost INTEGER NOT NULL CHECK (unit_cost >= 0),
  line_total INTEGER NOT NULL CHECK (line_total >= 0),
  created_at TEXT NOT NULL
);

CREATE INDEX idx_purchase_return_items_return ON purchase_return_items(return_id);
CREATE INDEX idx_purchase_return_items_purchase_item ON purchase_return_items(purchase_item_id);

CREATE TABLE stock_opnames (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  store_id TEXT NOT NULL REFERENCES stores(id),
  product_id TEXT NOT NULL REFERENCES products(id),
  counted_qty_milli INTEGER NOT NULL CHECK (counted_qty_milli >= 0),
  system_qty_milli INTEGER NOT NULL,
  difference_milli INTEGER NOT NULL,
  note TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_by_name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_stock_opnames_store ON stock_opnames(store_id, created_at);
