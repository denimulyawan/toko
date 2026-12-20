import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { TenantRole } from '../../shared/domain';
import type { AppEnv, PlatformUserRow, PublicPlatformUser, TenantUser } from '../types';
import { addMsIso, all, nowIso, one, run } from './db';
import { randomToken, sha256Hex } from './crypto';
import { AppError } from './http';

export const PLATFORM_COOKIE = 'toko_platform_session';
export const TENANT_COOKIE = 'toko_tenant_session';
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
export const MAX_FAILED_ATTEMPTS = 5;
export const LOCK_MS = 15 * 60 * 1000;

type SessionTable = 'platform_sessions' | 'sessions';

function isSecureRequest(c: Context): boolean {
  return c.req.url.startsWith('https://');
}

export function setSessionCookie(c: Context, name: string, token: string, expiresAt: string): void {
  setCookie(c, name, token, {
    httpOnly: true,
    secure: isSecureRequest(c),
    sameSite: 'Lax',
    path: '/',
    expires: new Date(expiresAt),
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

export function clearSessionCookie(c: Context, name: string): void {
  deleteCookie(c, name, { path: '/', secure: isSecureRequest(c), httpOnly: true, sameSite: 'Lax' });
}

export async function createSession(
  db: D1Database,
  table: SessionTable,
  userId: string,
  userAgent: string | null,
): Promise<{ token: string; expiresAt: string }> {
  const token = randomToken(32);
  const tokenHash = await sha256Hex(token);
  const createdAt = nowIso();
  const expiresAt = addMsIso(SESSION_TTL_MS);
  await run(
    db,
    `INSERT INTO ${table} (token_hash, user_id, expires_at, created_at, user_agent) VALUES (?, ?, ?, ?, ?)`,
    tokenHash,
    userId,
    expiresAt,
    createdAt,
    userAgent ? userAgent.slice(0, 500) : null,
  );
  return { token, expiresAt };
}

export async function revokeSession(db: D1Database, table: SessionTable, token: string | undefined): Promise<void> {
  if (!token) return;
  const tokenHash = await sha256Hex(token);
  await run(db, `DELETE FROM ${table} WHERE token_hash = ?`, tokenHash);
}

export function publicPlatformUser(user: PlatformUserRow): PublicPlatformUser {
  return { id: user.id, email: user.email, name: user.name };
}

export async function getPlatformUser(c: Context<AppEnv>): Promise<PublicPlatformUser | null> {
  const token = getCookie(c, PLATFORM_COOKIE);
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const row = await one<PlatformUserRow & { session_expires_at: string }>(
    c.env.PLATFORM_DB,
    `SELECT u.*, s.expires_at AS session_expires_at
     FROM platform_sessions s JOIN platform_users u ON u.id = s.user_id
     WHERE s.token_hash = ?`,
    tokenHash,
  );
  if (!row) return null;
  if (row.session_expires_at <= nowIso()) {
    await run(c.env.PLATFORM_DB, 'DELETE FROM platform_sessions WHERE token_hash = ?', tokenHash);
    clearSessionCookie(c, PLATFORM_COOKIE);
    return null;
  }
  return publicPlatformUser(row);
}

export const requirePlatformAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const user = await getPlatformUser(c);
  if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Silakan masuk terlebih dahulu.');
  c.set('platformUser', user);
  await next();
};

type TenantSessionRow = TenantUser & {
  password_hash: string;
  is_active: number;
  failed_attempts: number;
  locked_until: string | null;
  created_at: string;
  updated_at: string;
  session_expires_at: string;
};

export async function tenantUserFromSession(c: Context<AppEnv>, db: D1Database): Promise<TenantUser | null> {
  const token = getCookie(c, TENANT_COOKIE);
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const row = await one<TenantSessionRow>(
    db,
    `SELECT u.id, u.email, u.name, u.role, u.is_active, u.password_hash, u.failed_attempts,
            u.locked_until, u.created_at, u.updated_at, s.expires_at AS session_expires_at
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?`,
    tokenHash,
  );
  if (!row) return null;
  if (row.session_expires_at <= nowIso() || row.is_active !== 1) {
    await run(db, 'DELETE FROM sessions WHERE token_hash = ?', tokenHash);
    clearSessionCookie(c, TENANT_COOKIE);
    return null;
  }
  return buildTenantUser(db, {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role as TenantRole,
  });
}

export async function buildTenantUser(
  db: D1Database,
  row: { id: string; email: string; name: string; role: TenantRole },
): Promise<TenantUser> {
  const branchIds = await tenantUserBranchIds(db, row.id, row.role);
  return { id: row.id, email: row.email, name: row.name, role: row.role, branchIds };
}

async function tenantUserBranchIds(db: D1Database, userId: string, role: TenantRole): Promise<string[]> {
  if (role === 'owner' || role === 'admin') {
    const rows = await all<{ id: string }>(db, 'SELECT id FROM branches ORDER BY name, id');
    return rows.map((r) => r.id);
  }
  const rows = await all<{ branch_id: string }>(db, 'SELECT branch_id FROM user_branches WHERE user_id = ?', userId);
  return rows.map((r) => r.branch_id);
}

export const requireTenantAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const db = c.get('tenantDb');
  const user = await tenantUserFromSession(c, db);
  if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Silakan masuk terlebih dahulu.');
  c.set('tenantUser', user);
  await next();
};

export function requireRoles(...roles: TenantRole[]): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const user = c.get('tenantUser');
    if (!roles.includes(user.role)) {
      throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki izin untuk tindakan ini.');
    }
    await next();
  };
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
