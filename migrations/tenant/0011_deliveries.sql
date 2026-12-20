-- Pengiriman barang dari nota penjualan, bisa bertahap.
PRAGMA foreign_keys = ON;

CREATE TABLE deliveries (
  id TEXT PRIMARY KEY,
  delivery_no TEXT NOT NULL UNIQUE,
  idempotency_key TEXT NOT NULL UNIQUE,
  sale_id TEXT NOT NULL REFERENCES sales(id),
  store_id TEXT NOT NULL REFERENCES stores(id),
  recipient_name TEXT NOT NULL,
  recipient_phone TEXT,
  address TEXT NOT NULL,
  driver_name TEXT NOT NULL,
  vehicle TEXT,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'prepared' CHECK (status IN ('prepared','in_transit','partial','received','cancelled')),
  cancel_reason TEXT,
  created_by TEXT NOT NULL,
  created_by_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_deliveries_store ON deliveries(store_id, created_at);
CREATE INDEX idx_deliveries_sale ON deliveries(sale_id);

CREATE TABLE delivery_items (
  id TEXT PRIMARY KEY,
  delivery_id TEXT NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
  sale_item_id TEXT NOT NULL REFERENCES sale_items(id),
  product_name TEXT NOT NULL,
  unit_name TEXT NOT NULL,
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  qty_received_milli INTEGER NOT NULL DEFAULT 0 CHECK (qty_received_milli >= 0 AND qty_received_milli <= qty_milli)
);

CREATE INDEX idx_delivery_items_delivery ON delivery_items(delivery_id);
