import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { AppEnv, PlatformUserRow, TenantRow, TenantUserRow } from '../types';
import {
  accessibleStores,
  createAuthSession,
  getAuthSession,
  getPlatformAccess,
  getTenantAccess,
  loadTenantAccess,
  lockMessageIfAny,
  nextFailedLoginState,
  parsePermissions,
  publicPlatformUserShape,
  revokeAllSessions,
  revokeCurrentAuthSession,
  setAuthCookie,
} from '../lib/auth';
import { constantTimeStringEqual, hashPassword, uuid, verifyPassword } from '../lib/crypto';
import { isUniqueConstraintError, nowIso, one, run } from '../lib/db';
import { sendAppEmail } from '../lib/email';
import { AppError, ok, readJson } from '../lib/http';
import { buildActivationUrl, buildResetUrl, consumeAuthToken, issueAuthToken } from '../lib/tokens';
import { normalizeEmail } from '../../shared/domain';
import { PLATFORM_PERMISSION_CODES } from '../../shared/permissions';

const emailSchema = z.string().trim().max(254).regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Email tidak valid.');
const passwordSchema = z.string().min(8, 'Kata sandi minimal 8 karakter.').max(200, 'Kata sandi terlalu panjang.');

const bootstrapSchema = z.object({
  token: z.string().min(1, 'Token wajib diisi.'),
  name: z.string().trim().min(2, 'Nama minimal 2 karakter.').max(100),
  email: emailSchema,
  password: passwordSchema,
});

const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Kata sandi wajib diisi.').max(200),
});

const tokenPasswordSchema = z.object({
  token: z.string().min(20, 'Tautan tidak valid.'),
  password: passwordSchema,
});

const forgotSchema = z.object({ email: emailSchema });

type DirectoryRow = {
  email: string;
  account_type: 'platform' | 'tenant';
  tenant_id: string | null;
  user_id: string;
};

function originOf(c: Context): string {
  return c.env.APP_BASE_URL?.replace(/\/$/, '') || new URL(c.req.url).origin;
}

export function platformMePayload(user: PlatformUserRow, permissions: Set<string>, isCreator: boolean) {
  return {
    area: 'platform' as const,
    user: {
      ...publicPlatformUserShape(user),
      isCreator,
      permissions: [...permissions],
    },
  };
}

export async function tenantMePayload(
  access: Awaited<ReturnType<typeof loadTenantAccess>>,
) {
  const stores = await accessibleStores(access);
  return {
    area: 'tenant' as const,
    tenant: { id: access.tenant.id, slug: access.tenant.slug, name: access.tenant.name },
    user: {
      id: access.user.id,
      email: access.user.email,
      name: access.user.name,
      profileId: access.profile.id,
      profileName: access.profile.name,
      permissions: [...access.permissions],
      storeIds: access.storeIds === 'all' ? ('all' as const) : [...access.storeIds],
    },
    stores: stores.map((store) => ({
      id: store.id,
      code: store.code,
      name: store.name,
      address: store.address,
      phone: store.phone,
      isActive: store.is_active === 1,
    })),
  };
}

export const authRoutes = new Hono<AppEnv>();

authRoutes.get('/config', async (c) => {
  const count = await one<{ count: number }>(c.env.PLATFORM_DB, 'SELECT COUNT(*) AS count FROM platform_users');
  return ok(c, {
    needsBootstrap: (count?.count ?? 0) === 0,
    googleEnabled: Boolean(c.env.GOOGLE_CLIENT_ID && c.env.GOOGLE_CLIENT_SECRET),
  });
});

authRoutes.post('/bootstrap', async (c) => {
  const body = await readJson(c, bootstrapSchema);
  if (!c.env.BOOTSTRAP_TOKEN) throw new AppError(503, 'BOOTSTRAP_DISABLED', 'Pembuatan pemilik aplikasi belum diatur di server.');
  if (!constantTimeStringEqual(body.token, c.env.BOOTSTRAP_TOKEN)) throw new AppError(403, 'INVALID_BOOTSTRAP_TOKEN', 'Token penyiapan tidak valid.');
  const count = await one<{ count: number }>(c.env.PLATFORM_DB, 'SELECT COUNT(*) AS count FROM platform_users');
  if ((count?.count ?? 0) > 0) throw new AppError(409, 'ALREADY_BOOTSTRAPPED', 'Akun pembuat sudah ada. Silakan masuk.');
  const email = normalizeEmail(body.email);
  const existing = await one<{ email: string }>(c.env.PLATFORM_DB, 'SELECT email FROM login_directory WHERE email = ?', email);
  if (existing) throw new AppError(409, 'EMAIL_TAKEN', 'Email sudah dipakai akun lain.');
  const id = uuid();
  const now = nowIso();
  const passwordHash = await hashPassword(body.password);
  try {
    await c.env.PLATFORM_DB.batch([
      c.env.PLATFORM_DB
        .prepare(
          `INSERT INTO platform_users (id, email, name, password_hash, is_creator, profile_id, is_active, activated_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, 1, NULL, 1, ?, ?, ?)`,
        )
        .bind(id, email, body.name, passwordHash, now, now, now),
      c.env.PLATFORM_DB
        .prepare("INSERT INTO login_directory (email, account_type, tenant_id, user_id, created_at) VALUES (?, 'platform', NULL, ?, ?)")
        .bind(email, id, now),
    ]);
  } catch (error) {
    if (isUniqueConstraintError(error)) throw new AppError(409, 'EMAIL_TAKEN', 'Email sudah dipakai akun lain.');
    throw error;
  }
  return ok(c, { user: { id, email, name: body.name } }, 201);
});

authRoutes.post('/login', async (c) => {
  const body = await readJson(c, loginSchema);
  const email = normalizeEmail(body.email);
  const directory = await one<DirectoryRow>(c.env.PLATFORM_DB, 'SELECT * FROM login_directory WHERE email = ?', email);
  if (!directory) throw new AppError(401, 'INVALID_CREDENTIALS', 'Email atau kata sandi tidak sesuai.');

  if (directory.account_type === 'platform') {
    const user = await one<PlatformUserRow>(c.env.PLATFORM_DB, 'SELECT * FROM platform_users WHERE id = ?', directory.user_id);
    if (!user || user.is_active !== 1 || !user.activated_at) throw new AppError(401, 'INVALID_CREDENTIALS', 'Email atau kata sandi tidak sesuai.');
    if (!user.password_hash) throw new AppError(401, 'GOOGLE_ONLY', 'Akun ini hanya dapat masuk dengan Google.');
    await lockMessageIfAny(user.locked_until);
    const valid = await verifyPassword(body.password, user.password_hash);
    if (!valid) {
      const next = nextFailedLoginState(user.failed_attempts);
      await run(c.env.PLATFORM_DB, 'UPDATE platform_users SET failed_attempts = ?, locked_until = ? WHERE id = ?', next.failed, next.lockedUntil, user.id);
      if (next.lockedUntil) throw new AppError(429, 'LOGIN_LOCKED', 'Terlalu banyak percobaan masuk. Coba lagi dalam 15 menit.');
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Email atau kata sandi tidak sesuai.');
    }
    await run(c.env.PLATFORM_DB, 'UPDATE platform_users SET failed_attempts = 0, locked_until = NULL WHERE id = ?', user.id);
    const session = await createAuthSession(c.env, { accountType: 'platform', userId: user.id }, c.req.header('user-agent') ?? null);
    setAuthCookie(c, session.token, session.expiresAt);
    const isCreator = user.is_creator === 1;
    const permissions = new Set<string>(isCreator ? PLATFORM_PERMISSION_CODES : []);
    if (!isCreator && user.profile_id) {
      const profile = await one<{ permissions_json: string }>(c.env.PLATFORM_DB, 'SELECT permissions_json FROM platform_profiles WHERE id = ?', user.profile_id);
      for (const item of parsePermissions(profile?.permissions_json)) {
        if (PLATFORM_PERMISSION_CODES.includes(item)) permissions.add(item);
      }
    }
    return ok(c, platformMePayload(user, permissions, isCreator));
  }

  const tenant = directory.tenant_id ? await one<TenantRow>(c.env.PLATFORM_DB, 'SELECT * FROM tenants WHERE id = ?', directory.tenant_id) : null;
  if (!tenant) throw new AppError(401, 'INVALID_CREDENTIALS', 'Email atau kata sandi tidak sesuai.');
  if (tenant.status !== 'active') throw new AppError(403, 'TENANT_UNAVAILABLE', 'Toko ini sedang tidak aktif. Hubungi pemilik aplikasi.');
  const db = c.env[tenant.db_slot];
  const user = await one<TenantUserRow>(db, 'SELECT * FROM users WHERE id = ? AND email = ?', directory.user_id, email);
  if (!user || user.is_active !== 1 || !user.activated_at) throw new AppError(401, 'INVALID_CREDENTIALS', 'Email atau kata sandi tidak sesuai.');
  if (!user.password_hash) throw new AppError(401, 'GOOGLE_ONLY', 'Akun ini hanya dapat masuk dengan Google.');
  await lockMessageIfAny(user.locked_until);
  const valid = await verifyPassword(body.password, user.password_hash);
  if (!valid) {
    const next = nextFailedLoginState(user.failed_attempts);
    await run(db, 'UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?', next.failed, next.lockedUntil, user.id);
    if (next.lockedUntil) throw new AppError(429, 'LOGIN_LOCKED', 'Terlalu banyak percobaan masuk. Coba lagi dalam 15 menit.');
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Email atau kata sandi tidak sesuai.');
  }
  await run(db, 'UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?', user.id);
  const session = await createAuthSession(c.env, { accountType: 'tenant', tenantId: tenant.id, userId: user.id }, c.req.header('user-agent') ?? null);
  setAuthCookie(c, session.token, session.expiresAt);
  const access = await loadTenantAccess(db, tenant, user);
  return ok(c, await tenantMePayload(access));
});

authRoutes.post('/logout', async (c) => {
  await revokeCurrentAuthSession(c);
  return ok(c, { loggedOut: true });
});

authRoutes.get('/me', async (c) => {
  const session = await getAuthSession(c);
  if (!session) throw new AppError(401, 'UNAUTHENTICATED', 'Silakan masuk terlebih dahulu.');
  if (session.account_type === 'platform') {
    const access = await getPlatformAccess(c);
    if (!access) throw new AppError(401, 'UNAUTHENTICATED', 'Silakan masuk terlebih dahulu.');
    return ok(c, platformMePayload(access.user, access.permissions, access.isCreator));
  }
  const access = await getTenantAccess(c);
  if (!access) throw new AppError(401, 'UNAUTHENTICATED', 'Silakan masuk terlebih dahulu.');
  return ok(c, await tenantMePayload(access));
});

authRoutes.post('/activate', async (c) => {
  const body = await readJson(c, tokenPasswordSchema);
  const token = await consumeAuthToken(c.env, body.token, 'activation');
  if (!token) throw new AppError(400, 'TOKEN_INVALID', 'Tautan aktivasi tidak valid atau sudah kedaluwarsa.');
  const now = nowIso();
  const passwordHash = await hashPassword(body.password);
  if (token.account_type === 'platform') {
    await run(c.env.PLATFORM_DB, 'UPDATE platform_users SET password_hash = ?, activated_at = COALESCE(activated_at, ?), is_active = 1, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?', passwordHash, now, now, token.user_id);
  } else {
    if (!token.tenant_id) throw new AppError(400, 'TOKEN_INVALID', 'Tautan aktivasi tidak valid.');
    const tenant = await one<TenantRow>(c.env.PLATFORM_DB, 'SELECT * FROM tenants WHERE id = ?', token.tenant_id);
    if (!tenant || tenant.status !== 'active') throw new AppError(403, 'TENANT_UNAVAILABLE', 'Toko ini sedang tidak aktif.');
    await run(c.env[tenant.db_slot], 'UPDATE users SET password_hash = ?, activated_at = COALESCE(activated_at, ?), is_active = 1, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?', passwordHash, now, now, token.user_id);
  }
  return ok(c, { activated: true });
});

authRoutes.post('/forgot-password', async (c) => {
  const body = await readJson(c, forgotSchema);
  const email = normalizeEmail(body.email);
  const directory = await one<DirectoryRow>(c.env.PLATFORM_DB, 'SELECT * FROM login_directory WHERE email = ?', email);
  if (directory) {
    let canReset = false;
    if (directory.account_type === 'platform') {
      const user = await one<PlatformUserRow>(c.env.PLATFORM_DB, 'SELECT * FROM platform_users WHERE id = ?', directory.user_id);
      canReset = Boolean(user && user.is_active === 1 && user.activated_at);
    } else {
      const tenant = directory.tenant_id ? await one<TenantRow>(c.env.PLATFORM_DB, 'SELECT * FROM tenants WHERE id = ?', directory.tenant_id) : null;
      if (tenant?.status === 'active') {
        const user = await one<TenantUserRow>(c.env[tenant.db_slot], 'SELECT * FROM users WHERE id = ?', directory.user_id);
        canReset = Boolean(user && user.is_active === 1 && user.activated_at);
      }
    }
    if (canReset) {
      const issued = await issueAuthToken(c.env, {
        accountType: directory.account_type,
        tenantId: directory.tenant_id,
        userId: directory.user_id,
        purpose: 'password_reset',
      });
      await sendAppEmail(c.env, {
        to: email,
        subject: 'Reset kata sandi toko',
        text: `Buka tautan berikut untuk membuat kata sandi baru (berlaku 30 menit):\n${buildResetUrl(originOf(c), issued.token)}\n\nAbaikan email ini bila Anda tidak memintanya.`,
      });
    }
  }
  return ok(c, { requested: true, message: 'Jika email terdaftar, tautan reset telah dikirim.' });
});

authRoutes.post('/reset-password', async (c) => {
  const body = await readJson(c, tokenPasswordSchema);
  const token = await consumeAuthToken(c.env, body.token, 'password_reset');
  if (!token) throw new AppError(400, 'TOKEN_INVALID', 'Tautan reset tidak valid atau sudah kedaluwarsa.');
  const now = nowIso();
  const passwordHash = await hashPassword(body.password);
  if (token.account_type === 'platform') {
    await run(c.env.PLATFORM_DB, 'UPDATE platform_users SET password_hash = ?, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?', passwordHash, now, token.user_id);
    await revokeAllSessions(c.env, 'platform', token.user_id);
  } else {
    if (!token.tenant_id) throw new AppError(400, 'TOKEN_INVALID', 'Tautan reset tidak valid.');
    const tenant = await one<TenantRow>(c.env.PLATFORM_DB, 'SELECT * FROM tenants WHERE id = ?', token.tenant_id);
    if (!tenant) throw new AppError(400, 'TOKEN_INVALID', 'Tautan reset tidak valid.');
    await run(c.env[tenant.db_slot], 'UPDATE users SET password_hash = ?, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?', passwordHash, now, token.user_id);
    await revokeAllSessions(c.env, 'tenant', token.user_id, tenant.id);
  }
  return ok(c, { reset: true });
});

// Google OAuth dan ubah kata sandi terautentikasi ditambahkan pada tahap berikutnya.
