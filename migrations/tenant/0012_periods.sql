-- Kunci periode pembukuan tenant (format YYYY-MM).
PRAGMA foreign_keys = ON;

CREATE TABLE period_closes (
  period TEXT PRIMARY KEY,
  note TEXT,
  closed_by TEXT NOT NULL,
  closed_by_name TEXT NOT NULL,
  closed_at TEXT NOT NULL
);
