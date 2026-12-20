import { Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import { z } from 'zod';
import type { AppEnv, TenantUserRow } from '../types';
import {
  buildTenantUser,
  clearSessionCookie,
  createSession,
  lockMessageIfAny,
  nextFailedLoginState,
  requireTenantAuth,
  revokeSession,
  setSessionCookie,
  TENANT_COOKIE,
} from '../lib/auth';
import { one, run } from '../lib/db';
import { verifyPassword } from '../lib/crypto';
import { AppError, ok, readJson } from '../lib/http';
import { normalizeEmail } from '../../shared/domain';

const loginSchema = z.object({
  email: z.string().trim().max(254).regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Email tidak valid.'),
  password: z.string().min(1, 'Kata sandi wajib diisi.').max(200),
});

export const tenantAuthRoutes = new Hono<AppEnv>();

tenantAuthRoutes.post('/login', async (c) => {
  const db = c.get('tenantDb');
  const body = await readJson(c, loginSchema);
  const email = normalizeEmail(body.email);
  const user = await one<TenantUserRow>(db, 'SELECT * FROM users WHERE email = ?', email);
  if (!user || user.is_active !== 1) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Email atau kata sandi tidak sesuai.');
  }
  await lockMessageIfAny(user.locked_until);
  const valid = await verifyPassword(body.password, user.password_hash);
  if (!valid) {
    const next = nextFailedLoginState(user.failed_attempts);
    await run(db, 'UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?', next.failed, next.lockedUntil, user.id);
    if (next.lockedUntil) {
      throw new AppError(429, 'LOGIN_LOCKED', 'Terlalu banyak percobaan masuk. Coba lagi dalam 15 menit.');
    }
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Email atau kata sandi tidak sesuai.');
  }
  await run(db, 'UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?', user.id);
  const session = await createSession(db, 'sessions', user.id, c.req.header('user-agent') ?? null);
  setSessionCookie(c, TENANT_COOKIE, session.token, session.expiresAt);
  const tenantUser = await buildTenantUser(db, {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  });
  return ok(c, { user: tenantUser, tenant: c.get('tenant') });
});

tenantAuthRoutes.post('/logout', async (c) => {
  const db = c.get('tenantDb');
  await revokeSession(db, 'sessions', getCookie(c, TENANT_COOKIE));
  clearSessionCookie(c, TENANT_COOKIE);
  return ok(c, { loggedOut: true });
});

tenantAuthRoutes.get('/me', requireTenantAuth, async (c) => {
  return ok(c, { user: c.get('tenantUser'), tenant: c.get('tenant') });
});
