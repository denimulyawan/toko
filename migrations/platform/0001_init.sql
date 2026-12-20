-- Database platform: data yang berlaku lintas tenant.
PRAGMA foreign_keys = ON;

CREATE TABLE platform_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE platform_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  user_agent TEXT
);

CREATE INDEX idx_platform_sessions_user ON platform_sessions(user_id);

CREATE TABLE tenants (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'provisioning'
    CHECK (status IN ('provisioning', 'active', 'suspended')),
  db_slot TEXT NOT NULL UNIQUE
    CHECK (db_slot IN ('TENANT_01','TENANT_02','TENANT_03','TENANT_04','TENANT_05','TENANT_06','TENANT_07','TENANT_08','TENANT_09')),
  owner_email TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE support_access_logs (
  id TEXT PRIMARY KEY,
  platform_user_id TEXT NOT NULL REFERENCES platform_users(id),
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  action TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_support_access_tenant ON support_access_logs(tenant_id, created_at);
