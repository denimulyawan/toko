-- Harga beli & harga jual per satuan jual, serta diskon nominal penjualan.
PRAGMA foreign_keys = ON;

ALTER TABLE product_units ADD COLUMN purchase_price INTEGER NOT NULL DEFAULT 0 CHECK (purchase_price >= 0);
ALTER TABLE product_units ADD COLUMN sell_price INTEGER NOT NULL DEFAULT 0 CHECK (sell_price >= 0);

UPDATE product_units
   SET sell_price = COALESCE((
     SELECT price FROM product_prices
      WHERE product_unit_id = product_units.id AND price_level = 'retail'
   ), 0);

UPDATE product_units
   SET purchase_price = COALESCE((
     SELECT price FROM product_prices
      WHERE product_unit_id = product_units.id AND price_level = 'wholesale'
   ), 0);

ALTER TABLE sales ADD COLUMN discount INTEGER NOT NULL DEFAULT 0 CHECK (discount >= 0);
