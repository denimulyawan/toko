import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { PLATFORM_PERMISSION_CODES, TENANT_PERMISSION_CODES } from '../../shared/permissions';
import type {
  AppEnv,
  Env,
  PlatformAccess,
  PlatformProfileRow,
  PlatformUserRow,
  StoreRow,
  TenantAccess,
  TenantProfileRow,
  TenantRow,
  TenantUserRow,
} from '../types';
import { addMsIso, all, nowIso, one, run } from './db';
import { randomToken, sha256Hex } from './crypto';
import { AppError } from './http';

export const SESSION_COOKIE = 'toko_session';
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
export const ACTIVATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const RESET_TTL_MS = 30 * 60 * 1000;
export const MAX_FAILED_ATTEMPTS = 5;
export const LOCK_MS = 15 * 60 * 1000;

export type AuthSessionRow = {
  token_hash: string;
  account_type: 'platform' | 'tenant';
  tenant_id: string | null;
  user_id: string;
  expires_at: string;
  created_at: string;
  user_agent: string | null;
};

function isSecureRequest(c: Context): boolean {
  return c.req.url.startsWith('https://');
}

export function clearSessionCookie(c: Context): void {
  deleteCookie(c, SESSION_COOKIE, { path: '/', secure: isSecureRequest(c), httpOnly: true, sameSite: 'Lax' });
}

export function setAuthCookie(c: Context, token: string, expiresAt: string): void {
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: isSecureRequest(c),
    sameSite: 'Lax',
    path: '/',
    expires: new Date(expiresAt),
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

export function parsePermissions(json: string | null | undefined): string[] {
  if (!json) return [];
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) ? [...new Set(value.filter((item): item is string => typeof item === 'string'))] : [];
  } catch {
    return [];
  }
}

export function publicPlatformUserShape(user: PlatformUserRow): { id: string; email: string; name: string } {
  return { id: user.id, email: user.email, name: user.name };
}

export async function createAuthSession(
  env: Env,
  input: { accountType: 'platform' | 'tenant'; tenantId?: string | null; userId: string },
  userAgent: string | null,
): Promise<{ token: string; expiresAt: string }> {
  const token = randomToken(32);
  const tokenHash = await sha256Hex(token);
  const createdAt = nowIso();
  const expiresAt = addMsIso(SESSION_TTL_MS);
  await run(
    env.PLATFORM_DB,
    `INSERT INTO auth_sessions (token_hash, account_type, tenant_id, user_id, expires_at, created_at, user_agent)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    tokenHash,
    input.accountType,
    input.accountType === 'tenant' ? input.tenantId ?? null : null,
    input.userId,
    expiresAt,
    createdAt,
    userAgent ? userAgent.slice(0, 500) : null,
  );
  return { token, expiresAt };
}

export async function revokeCurrentAuthSession(c: Context<AppEnv>): Promise<void> {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) {
    const tokenHash = await sha256Hex(token);
    try {
      await run(c.env.PLATFORM_DB, 'DELETE FROM auth_sessions WHERE token_hash = ?', tokenHash);
    } catch (error) {
      console.error('Gagal mencabut sesi', error);
    }
  }
  clearSessionCookie(c);
}

export async function revokeAllSessions(
  env: Env,
  accountType: 'platform' | 'tenant',
  userId: string,
  tenantId: string | null = null,
): Promise<void> {
  if (accountType === 'tenant') {
    await run(env.PLATFORM_DB, "DELETE FROM auth_sessions WHERE account_type = 'tenant' AND tenant_id = ? AND user_id = ?", tenantId, userId);
  } else {
    await run(env.PLATFORM_DB, "DELETE FROM auth_sessions WHERE account_type = 'platform' AND user_id = ?", userId);
  }
}

/** Mengembalikan sesi aktif atau null. Sesi kedaluwarsa dihapus dan cookie dibersihkan. */
export async function getAuthSession(c: Context<AppEnv>): Promise<AuthSessionRow | null> {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const row = await one<AuthSessionRow>(c.env.PLATFORM_DB, 'SELECT * FROM auth_sessions WHERE token_hash = ?', tokenHash);
  if (!row) return null;
  if (row.expires_at <= nowIso()) {
    await run(c.env.PLATFORM_DB, 'DELETE FROM auth_sessions WHERE token_hash = ?', tokenHash);
    clearSessionCookie(c);
    return null;
  }
  return row;
}

export async function getPlatformAccess(c: Context<AppEnv>): Promise<PlatformAccess | null> {
  const session = await getAuthSession(c);
  if (!session || session.account_type !== 'platform') return null;
  const user = await one<PlatformUserRow>(c.env.PLATFORM_DB, 'SELECT * FROM platform_users WHERE id = ?', session.user_id);
  if (!user || user.is_active !== 1 || !user.activated_at) return null;
  if (user.is_creator === 1) {
    return { user, isCreator: true, permissions: new Set(PLATFORM_PERMISSION_CODES) };
  }
  if (!user.profile_id) return { user, isCreator: false, permissions: new Set() };
  const profile = await one<PlatformProfileRow>(c.env.PLATFORM_DB, 'SELECT * FROM platform_profiles WHERE id = ?', user.profile_id);
  return { user, isCreator: false, permissions: new Set(parsePermissions(profile?.permissions_json)) };
}

export const requirePlatformAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const access = await getPlatformAccess(c);
  if (!access) throw new AppError(401, 'UNAUTHENTICATED', 'Silakan masuk terlebih dahulu.');
  c.set('platformAccess', access);
  await next();
};

export function requirePlatformPermission(code: string): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const access = c.get('platformAccess');
    if (!access.isCreator && !access.permissions.has(code)) {
      throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki izin untuk tindakan ini.');
    }
    await next();
  };
}

export async function loadTenantAccess(db: D1Database, tenant: TenantRow, user: TenantUserRow): Promise<TenantAccess> {
  const profile = await one<TenantProfileRow>(db, 'SELECT * FROM profiles WHERE id = ?', user.profile_id);
  if (!profile) throw new AppError(403, 'PROFILE_MISSING', 'Profil hak akses akun tidak ditemukan.');
  let storeIds: 'all' | Set<string>;
  if (profile.all_stores === 1) {
    storeIds = 'all';
  } else {
    const rows = await all<{ store_id: string }>(db, 'SELECT store_id FROM profile_stores WHERE profile_id = ?', profile.id);
    storeIds = new Set(rows.map((row) => row.store_id));
  }
  return {
    tenant,
    db,
    user,
    profile,
    permissions: new Set(parsePermissions(profile.permissions_json)),
    storeIds,
  };
}

export async function getTenantAccess(c: Context<AppEnv>): Promise<TenantAccess | null> {
  const session = await getAuthSession(c);
  if (session?.account_type === 'tenant' && session.tenant_id) {
    const tenant = await one<TenantRow>(c.env.PLATFORM_DB, 'SELECT * FROM tenants WHERE id = ?', session.tenant_id);
    if (!tenant) return null;
    if (tenant.status !== 'active') {
      throw new AppError(403, 'TENANT_UNAVAILABLE', 'Toko ini sedang tidak aktif. Hubungi pemilik aplikasi.');
    }
    const db = c.env[tenant.db_slot];
    const user = await one<TenantUserRow>(db, 'SELECT * FROM users WHERE id = ?', session.user_id);
    if (!user || user.is_active !== 1 || !user.activated_at) return null;
    return loadTenantAccess(db, tenant, user);
  }
  if (session?.account_type !== 'platform') return null;
  const requestedTenantId = c.req.header('X-Tenant-Id');
  if (!requestedTenantId) return null;
  const platform = await getPlatformAccess(c);
  if (!platform) return null;
  const canEdit = platform.isCreator || platform.permissions.has('platform.tenant_data.edit');
  const canView = canEdit || platform.permissions.has('platform.tenant_data.view');
  if (!canView) return null;
  const tenant = await one<TenantRow>(c.env.PLATFORM_DB, 'SELECT * FROM tenants WHERE id = ?', requestedTenantId);
  if (!tenant) return null;
  const db = c.env[tenant.db_slot];
  const now = nowIso();
  const permissions = canEdit
    ? new Set<string>(TENANT_PERMISSION_CODES)
    : new Set<string>(TENANT_PERMISSION_CODES.filter((code) => code.endsWith('.view')));
  const profile: TenantProfileRow = {
    id: 'platform-mode',
    name: canEdit ? 'Mode Platform (Ubah)' : 'Mode Platform (Lihat)',
    permissions_json: JSON.stringify([...permissions]),
    all_stores: 1,
    created_at: now,
    updated_at: now,
  };
  const user: TenantUserRow = {
    id: platform.user.id,
    email: platform.user.email,
    name: platform.user.name,
    password_hash: null,
    profile_id: profile.id,
    is_active: 1,
    activated_at: now,
    failed_attempts: 0,
    locked_until: null,
    created_at: now,
    updated_at: now,
  };
  return { tenant, db, user, profile, permissions, storeIds: 'all', platformMode: true };
}

export const requireTenantAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const access = await getTenantAccess(c);
  if (!access) throw new AppError(401, 'UNAUTHENTICATED', 'Silakan masuk terlebih dahulu.');
  c.set('tenantAccess', access);
  await next();
};

export function requireTenantPermission(...codes: string[]): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const access = c.get('tenantAccess');
    if (!codes.some((code) => access.permissions.has(code))) {
      throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki izin untuk tindakan ini.');
    }
    await next();
  };
}

export function assertTenantPermission(access: TenantAccess, code: string): void {
  if (!access.permissions.has(code)) {
    throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki izin untuk tindakan ini.');
  }
}

export function storeAllowed(access: TenantAccess, storeId: string): boolean {
  return access.storeIds === 'all' || access.storeIds.has(storeId);
}

export async function accessibleStores(access: TenantAccess): Promise<StoreRow[]> {
  if (access.storeIds === 'all') {
    return all<StoreRow>(access.db, 'SELECT * FROM stores ORDER BY is_active DESC, name, id');
  }
  const ids = [...access.storeIds];
  if (ids.length === 0) return [];
  const placeholders = ids.map(() => '?').join(', ');
  return all<StoreRow>(access.db, `SELECT * FROM stores WHERE id IN (${placeholders}) ORDER BY is_active DESC, name, id`, ...ids);
}

export async function requireStoreAccess(access: TenantAccess, storeId: string): Promise<StoreRow & { is_active: number }> {
  const store = await one<StoreRow>(access.db, 'SELECT * FROM stores WHERE id = ? AND is_active = 1', storeId);
  if (!store) throw new AppError(404, 'STORE_NOT_FOUND', 'Toko tidak ditemukan atau tidak aktif.');
  if (!storeAllowed(access, store.id)) throw new AppError(403, 'STORE_FORBIDDEN', 'Anda tidak memiliki akses ke toko ini.');
  return store;
}

export async function lockMessageIfAny(lockedUntil: string | null): Promise<void> {
  if (lockedUntil && lockedUntil > nowIso()) {
    const until = new Date(lockedUntil).toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' });
    throw new AppError(429, 'LOGIN_LOCKED', `Terlalu banyak percobaan masuk. Coba lagi setelah pukul ${until} WIB.`);
  }
}

export function nextFailedLoginState(failedAttempts: number): { failed: number; lockedUntil: string | null } {
  const failed = failedAttempts + 1;
  if (failed >= MAX_FAILED_ATTEMPTS) return { failed: 0, lockedUntil: addMsIso(LOCK_MS) };
  return { failed, lockedUntil: null };
}
