-- Transfer stok antar-toko dengan barang dalam perjalanan.
PRAGMA foreign_keys = ON;

CREATE TABLE stock_transfers (
  id TEXT PRIMARY KEY,
  transfer_no TEXT NOT NULL UNIQUE,
  idempotency_key TEXT NOT NULL UNIQUE,
  source_store_id TEXT NOT NULL REFERENCES stores(id),
  destination_store_id TEXT NOT NULL REFERENCES stores(id),
  status TEXT NOT NULL DEFAULT 'in_transit' CHECK (status IN ('in_transit','received')),
  note TEXT,
  created_by TEXT NOT NULL,
  created_by_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  received_by TEXT,
  received_by_name TEXT,
  received_at TEXT,
  receive_note TEXT,
  CHECK (source_store_id <> destination_store_id)
);

CREATE INDEX idx_stock_transfers_source ON stock_transfers(source_store_id, created_at);
CREATE INDEX idx_stock_transfers_destination ON stock_transfers(destination_store_id, created_at);

CREATE TABLE stock_transfer_items (
  id TEXT PRIMARY KEY,
  transfer_id TEXT NOT NULL REFERENCES stock_transfers(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id),
  product_name TEXT NOT NULL,
  sku TEXT NOT NULL,
  base_unit TEXT NOT NULL,
  qty_sent_milli INTEGER NOT NULL CHECK (qty_sent_milli > 0),
  qty_received_milli INTEGER NOT NULL DEFAULT 0 CHECK (qty_received_milli >= 0),
  unit_cost_milli INTEGER NOT NULL DEFAULT 0 CHECK (unit_cost_milli >= 0)
);

CREATE INDEX idx_stock_transfer_items_transfer ON stock_transfer_items(transfer_id);
