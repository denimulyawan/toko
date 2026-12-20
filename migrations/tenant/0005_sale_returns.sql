-- Retur penjualan dan pengurangan piutang.
PRAGMA foreign_keys = ON;

ALTER TABLE sales ADD COLUMN returned_total INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sale_items ADD COLUMN unit_cost_milli INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sale_items ADD COLUMN cogs_total INTEGER NOT NULL DEFAULT 0;

CREATE TABLE sale_returns (
  id TEXT PRIMARY KEY,
  return_no TEXT NOT NULL UNIQUE,
  idempotency_key TEXT NOT NULL UNIQUE,
  sale_id TEXT NOT NULL REFERENCES sales(id),
  store_id TEXT NOT NULL REFERENCES stores(id),
  customer_id TEXT REFERENCES customers(id),
  return_date TEXT NOT NULL,
  reason TEXT NOT NULL,
  total INTEGER NOT NULL CHECK (total >= 0),
  refund_amount INTEGER NOT NULL DEFAULT 0 CHECK (refund_amount >= 0),
  customer_credit_amount INTEGER NOT NULL DEFAULT 0 CHECK (customer_credit_amount >= 0),
  created_by TEXT NOT NULL,
  created_by_name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_sale_returns_sale ON sale_returns(sale_id, created_at);

CREATE TABLE sale_return_items (
  id TEXT PRIMARY KEY,
  return_id TEXT NOT NULL REFERENCES sale_returns(id) ON DELETE CASCADE,
  sale_item_id TEXT NOT NULL REFERENCES sale_items(id),
  product_id TEXT NOT NULL REFERENCES products(id),
  product_unit_id TEXT NOT NULL REFERENCES product_units(id),
  product_name TEXT NOT NULL,
  unit_name TEXT NOT NULL,
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  qty_base_milli INTEGER NOT NULL CHECK (qty_base_milli > 0),
  unit_price INTEGER NOT NULL CHECK (unit_price >= 0),
  line_total INTEGER NOT NULL CHECK (line_total >= 0),
  restock INTEGER NOT NULL DEFAULT 1 CHECK (restock IN (0,1)),
  created_at TEXT NOT NULL
);

CREATE INDEX idx_sale_return_items_return ON sale_return_items(return_id);
CREATE INDEX idx_sale_return_items_sale_item ON sale_return_items(sale_item_id);
