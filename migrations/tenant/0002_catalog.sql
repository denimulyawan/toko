-- Katalog barang, satuan jual, harga, pelanggan, dan pemasok.
PRAGMA foreign_keys = ON;

CREATE TABLE products (
  id TEXT PRIMARY KEY,
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT,
  item_type TEXT NOT NULL DEFAULT 'goods' CHECK (item_type IN ('goods', 'service')),
  base_unit TEXT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (item_type = 'service' OR (base_unit IS NOT NULL AND length(trim(base_unit)) > 0))
);

CREATE INDEX idx_products_name ON products(name);

CREATE TABLE product_units (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  conversion_factor_milli INTEGER NOT NULL CHECK (conversion_factor_milli > 0),
  is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (product_id, name)
);

CREATE INDEX idx_product_units_product ON product_units(product_id);

CREATE TABLE product_prices (
  product_unit_id TEXT NOT NULL REFERENCES product_units(id) ON DELETE CASCADE,
  price_level TEXT NOT NULL CHECK (price_level IN ('retail','wholesale','project')),
  price INTEGER NOT NULL CHECK (price >= 0),
  PRIMARY KEY (product_unit_id, price_level)
);

CREATE TABLE store_product_prices (
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  product_unit_id TEXT NOT NULL REFERENCES product_units(id) ON DELETE CASCADE,
  price_level TEXT NOT NULL CHECK (price_level IN ('retail','wholesale','project')),
  price INTEGER NOT NULL CHECK (price >= 0),
  PRIMARY KEY (store_id, product_unit_id, price_level)
);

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

CREATE TABLE customer_product_prices (
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  product_unit_id TEXT NOT NULL REFERENCES product_units(id) ON DELETE CASCADE,
  price INTEGER NOT NULL CHECK (price >= 0),
  PRIMARY KEY (customer_id, product_unit_id)
);

CREATE TABLE suppliers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT,
  address TEXT,
  notes TEXT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_suppliers_name ON suppliers(name);
