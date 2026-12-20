-- Harga beli tidak disimpan di katalog; harga beli dicatat per transaksi pembelian.
PRAGMA foreign_keys = ON;

ALTER TABLE product_units DROP COLUMN purchase_price;
