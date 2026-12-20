-- Kas, rekening bank, shift kasir, dan mutasi kas.
PRAGMA foreign_keys = ON;

CREATE TABLE cash_accounts (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('cash','bank')),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_cash_accounts_store ON cash_accounts(store_id, kind);

CREATE TABLE cash_shifts (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id),
  cashier_id TEXT NOT NULL,
  cashier_name TEXT NOT NULL,
  opening_balance INTEGER NOT NULL CHECK (opening_balance >= 0),
  opened_at TEXT NOT NULL,
  closed_at TEXT,
  counted_balance INTEGER,
  system_balance INTEGER,
  difference INTEGER,
  close_note TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_cash_shifts_store ON cash_shifts(store_id, opened_at);
CREATE UNIQUE INDEX idx_cash_shifts_one_open ON cash_shifts(store_id) WHERE status = 'open';

CREATE TABLE cash_movements (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id),
  account_id TEXT NOT NULL REFERENCES cash_accounts(id),
  shift_id TEXT REFERENCES cash_shifts(id),
  direction TEXT NOT NULL CHECK (direction IN ('in','out')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  category TEXT NOT NULL,
  note TEXT,
  ref_type TEXT,
  ref_id TEXT,
  created_by TEXT NOT NULL,
  created_by_name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_cash_movements_store ON cash_movements(store_id, created_at);
CREATE INDEX idx_cash_movements_account ON cash_movements(account_id, created_at);
CREATE INDEX idx_cash_movements_shift ON cash_movements(shift_id);
