-- PLATFORM_DB — implementasi Design Freeze v1.0 / Rancangan Teknis Final.
PRAGMA foreign_keys = ON;

CREATE TABLE platform_profiles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  permissions_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE platform_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT,
  is_creator INTEGER NOT NULL DEFAULT 0 CHECK (is_creator IN (0,1)),
  profile_id TEXT REFERENCES platform_profiles(id),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  activated_at TEXT,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (is_creator = 0 OR (profile_id IS NULL AND is_active = 1))
);

-- Hanya satu akun pembuat permanen.
CREATE UNIQUE INDEX idx_one_platform_creator ON platform_users(is_creator) WHERE is_creator = 1;

CREATE TABLE tenants (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  db_slot TEXT NOT NULL UNIQUE
    CHECK (db_slot IN ('TENANT_01','TENANT_02','TENANT_03','TENANT_04','TENANT_05','TENANT_06','TENANT_07','TENANT_08','TENANT_09')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Direktori login global. Satu email hanya untuk satu akun.
CREATE TABLE login_directory (
  email TEXT PRIMARY KEY,
  account_type TEXT NOT NULL CHECK (account_type IN ('platform', 'tenant')),
  tenant_id TEXT REFERENCES tenants(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  CHECK (
    (account_type = 'platform' AND tenant_id IS NULL)
    OR (account_type = 'tenant' AND tenant_id IS NOT NULL)
  )
);

CREATE INDEX idx_login_directory_tenant ON login_directory(tenant_id);

CREATE TABLE auth_sessions (
  token_hash TEXT PRIMARY KEY,
  account_type TEXT NOT NULL CHECK (account_type IN ('platform', 'tenant')),
  tenant_id TEXT REFERENCES tenants(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  user_agent TEXT,
  CHECK (
    (account_type = 'platform' AND tenant_id IS NULL)
    OR (account_type = 'tenant' AND tenant_id IS NOT NULL)
  )
);

CREATE INDEX idx_auth_sessions_tenant ON auth_sessions(tenant_id);
CREATE INDEX idx_auth_sessions_user ON auth_sessions(account_type, user_id);

CREATE TABLE auth_tokens (
  token_hash TEXT PRIMARY KEY,
  account_type TEXT NOT NULL CHECK (account_type IN ('platform', 'tenant')),
  tenant_id TEXT REFERENCES tenants(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('activation', 'password_reset')),
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL,
  CHECK (
    (account_type = 'platform' AND tenant_id IS NULL)
    OR (account_type = 'tenant' AND tenant_id IS NOT NULL)
  )
);

CREATE INDEX idx_auth_tokens_user ON auth_tokens(account_type, user_id);

CREATE TABLE oauth_identities (
  provider TEXT NOT NULL CHECK (provider IN ('google')),
  subject TEXT NOT NULL,
  account_type TEXT NOT NULL CHECK (account_type IN ('platform', 'tenant')),
  tenant_id TEXT REFERENCES tenants(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  email TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (provider, subject),
  CHECK (
    (account_type = 'platform' AND tenant_id IS NULL)
    OR (account_type = 'tenant' AND tenant_id IS NOT NULL)
  )
);

CREATE INDEX idx_oauth_identities_user ON oauth_identities(account_type, user_id);

CREATE TABLE platform_audit_logs (
  id TEXT PRIMARY KEY,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('platform', 'system')),
  actor_id TEXT,
  actor_name TEXT,
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  tenant_id TEXT,
  store_id TEXT,
  detail TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_platform_audit_created ON platform_audit_logs(created_at);
CREATE INDEX idx_platform_audit_tenant ON platform_audit_logs(tenant_id, created_at);

-- Antrean email keluar. Pada development tanpa penyedia email, isi tabel ini dapat dipakai
-- untuk mengambil tautan aktivasi/reset. Pada production, worker mengirim dan memperbarui status.
CREATE TABLE email_outbox (
  id TEXT PRIMARY KEY,
  to_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  text_body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed')),
  error TEXT,
  created_at TEXT NOT NULL,
  sent_at TEXT
);

CREATE INDEX idx_email_outbox_status ON email_outbox(status, created_at);
