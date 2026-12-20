import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, PlatformUserRow, TenantRow } from '../types';
import { TENANT_SLOTS } from '../types';
import {
  clearSessionCookie,
  createSession,
  getPlatformUser,
  lockMessageIfAny,
  nextFailedLoginState,
  PLATFORM_COOKIE,
  publicPlatformUser,
  requirePlatformAuth,
  revokeSession,
  setSessionCookie,
} from '../lib/auth';
import { getCookie } from 'hono/cookie';
import { all, one, nowIso, run, isUniqueConstraintError } from '../lib/db';
import { constantTimeStringEqual, hashPassword, uuid, verifyPassword } from '../lib/crypto';
import { AppError, ok, readJson } from '../lib/http';
import { serializeTenant } from '../lib/serialize';
import { isValidEmail, isValidSlug, jakartaDayRange, normalizeEmail, normalizeSlug } from '../../shared/domain';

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

const tenantCreateSchema = z.object({
  name: z.string().trim().min(2, 'Nama toko minimal 2 karakter.').max(100),
  slug: z.string().trim().min(3, 'Kode toko minimal 3 karakter.').max(32).refine(isValidSlug, 'Gunakan huruf kecil, angka, atau tanda hubung.'),
  ownerName: z.string().trim().min(2, 'Nama pemilik minimal 2 karakter.').max(100),
  ownerEmail: emailSchema,
  ownerPassword: passwordSchema,
});

const tenantPatchSchema = z
  .object({
    name: z.string().trim().min(2).max(100).optional(),
    status: z.enum(['active', 'suspended']).optional(),
  })
  .refine((v) => v.name !== undefined || v.status !== undefined, 'Tidak ada perubahan yang dikirim.');

export const platformRoutes = new Hono<AppEnv>();

platformRoutes.get('/auth/setup-status', async (c) => {
  const count = await one<{ count: number }>(c.env.PLATFORM_DB, 'SELECT COUNT(*) AS count FROM platform_users');
  return ok(c, { needsBootstrap: (count?.count ?? 0) === 0 });
});

platformRoutes.post('/bootstrap', async (c) => {
  const body = await readJson(c, bootstrapSchema);
  if (!c.env.BOOTSTRAP_TOKEN) {
    throw new AppError(503, 'BOOTSTRAP_DISABLED', 'Pembuatan pemilik pertama belum diatur di server.');
  }
  if (!constantTimeStringEqual(body.token, c.env.BOOTSTRAP_TOKEN)) {
    throw new AppError(403, 'INVALID_BOOTSTRAP_TOKEN', 'Token penyiapan tidak valid.');
  }
  const count = await one<{ count: number }>(c.env.PLATFORM_DB, 'SELECT COUNT(*) AS count FROM platform_users');
  if ((count?.count ?? 0) > 0) {
    throw new AppError(409, 'ALREADY_BOOTSTRAPPED', 'Pemilik aplikasi sudah pernah dibuat. Silakan masuk.');
  }
  const id = uuid();
  const now = nowIso();
  const passwordHash = await hashPassword(body.password);
  await run(
    c.env.PLATFORM_DB,
    'INSERT INTO platform_users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    id,
    normalizeEmail(body.email),
    body.name,
    passwordHash,
    now,
  );
  return ok(c, { user: { id, email: normalizeEmail(body.email), name: body.name } }, 201);
});

platformRoutes.post('/auth/login', async (c) => {
  const body = await readJson(c, loginSchema);
  const email = normalizeEmail(body.email);
  const user = await one<PlatformUserRow>(c.env.PLATFORM_DB, 'SELECT * FROM platform_users WHERE email = ?', email);
  if (!user) throw new AppError(401, 'INVALID_CREDENTIALS', 'Email atau kata sandi tidak sesuai.');
  await lockMessageIfAny(user.locked_until);
  const valid = await verifyPassword(body.password, user.password_hash);
  if (!valid) {
    const next = nextFailedLoginState(user.failed_attempts);
    await run(
      c.env.PLATFORM_DB,
      'UPDATE platform_users SET failed_attempts = ?, locked_until = ? WHERE id = ?',
      next.failed,
      next.lockedUntil,
      user.id,
    );
    if (next.lockedUntil) {
      throw new AppError(429, 'LOGIN_LOCKED', 'Terlalu banyak percobaan masuk. Coba lagi dalam 15 menit.');
    }
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Email atau kata sandi tidak sesuai.');
  }
  await run(c.env.PLATFORM_DB, 'UPDATE platform_users SET failed_attempts = 0, locked_until = NULL WHERE id = ?', user.id);
  const session = await createSession(c.env.PLATFORM_DB, 'platform_sessions', user.id, c.req.header('user-agent') ?? null);
  setSessionCookie(c, PLATFORM_COOKIE, session.token, session.expiresAt);
  return ok(c, { user: publicPlatformUser(user) });
});

platformRoutes.post('/auth/logout', async (c) => {
  await revokeSession(c.env.PLATFORM_DB, 'platform_sessions', getCookie(c, PLATFORM_COOKIE));
  clearSessionCookie(c, PLATFORM_COOKIE);
  return ok(c, { loggedOut: true });
});

platformRoutes.get('/auth/me', async (c) => {
  const user = await getPlatformUser(c);
  if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Silakan masuk terlebih dahulu.');
  return ok(c, { user });
});

platformRoutes.use('/tenants', requirePlatformAuth);
platformRoutes.use('/tenants/*', requirePlatformAuth);

platformRoutes.get('/tenants', async (c) => {
  const tenants = await all<TenantRow>(c.env.PLATFORM_DB, 'SELECT * FROM tenants ORDER BY created_at DESC');
  return ok(c, { tenants: tenants.map(serializeTenant) });
});

platformRoutes.post('/tenants', async (c) => {
  const body = await readJson(c, tenantCreateSchema);
  const slug = normalizeSlug(body.slug);
  const existing = await one<TenantRow>(c.env.PLATFORM_DB, 'SELECT * FROM tenants WHERE slug = ?', slug);
  if (existing) throw new AppError(409, 'SLUG_TAKEN', 'Kode toko sudah dipakai. Gunakan kode lain.');

  const usedRows = await all<{ db_slot: string }>(c.env.PLATFORM_DB, 'SELECT db_slot FROM tenants');
  const usedSlots = new Set(usedRows.map((r) => r.db_slot));
  const freeSlot = TENANT_SLOTS.find((slot) => !usedSlots.has(slot));
  if (!freeSlot) {
    throw new AppError(409, 'NO_TENANT_SLOT', 'Kapasitas paket gratis (9 toko) sudah penuh. Naikkan paket Cloudflare sebelum menambah toko.');
  }

  const id = uuid();
  const now = nowIso();
  const ownerEmail = normalizeEmail(body.ownerEmail);
  try {
    await run(
      c.env.PLATFORM_DB,
      `INSERT INTO tenants (id, slug, name, status, db_slot, owner_email, owner_name, created_at, updated_at)
       VALUES (?, ?, ?, 'provisioning', ?, ?, ?, ?, ?)`,
      id,
      slug,
      body.name,
      freeSlot,
      ownerEmail,
      body.ownerName,
      now,
      now,
    );
  } catch (error) {
    if (isUniqueConstraintError(error)) throw new AppError(409, 'SLUG_TAKEN', 'Kode toko sudah dipakai. Gunakan kode lain.');
    throw error;
  }

  const tenantDb = c.env[freeSlot];
  const ownerId = uuid();
  const branchId = uuid();
  const passwordHash = await hashPassword(body.ownerPassword);
  const ownerAgent = c.get('platformUser');
  try {
    await tenantDb.batch([
      tenantDb
        .prepare(
          `INSERT INTO branches (id, code, name, address, phone, is_active, created_at, updated_at)
           VALUES (?, 'PUSAT', 'Cabang Utama', NULL, NULL, 1, ?, ?)`,
        )
        .bind(branchId, now, now),
      tenantDb
        .prepare(
          `INSERT INTO users (id, email, name, password_hash, role, is_active, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'owner', 1, ?, ?)`,
        )
        .bind(ownerId, ownerEmail, body.ownerName, passwordHash, now, now),
      tenantDb.prepare('INSERT INTO user_branches (user_id, branch_id) VALUES (?, ?)').bind(ownerId, branchId),
      tenantDb
        .prepare(
          `INSERT INTO audit_logs (id, actor_type, actor_id, actor_name, action, entity_type, entity_id, detail, created_at)
           VALUES (?, 'platform', ?, ?, 'tenant.created', 'tenant', ?, ?, ?)`,
        )
        .bind(uuid(), ownerAgent.id, ownerAgent.name, id, JSON.stringify({ slug, ownerEmail }), now),
    ]);
    await run(c.env.PLATFORM_DB, "UPDATE tenants SET status = 'active', updated_at = ? WHERE id = ?", nowIso(), id);
  } catch (error) {
    // Kompensasi: jangan sisakan pendaftaran tenant yang tidak memiliki akun pemilik.
    try {
      await run(c.env.PLATFORM_DB, 'DELETE FROM tenants WHERE id = ?', id);
    } catch (cleanupError) {
      console.error('Gagal membersihkan tenant setengah jadi', cleanupError);
    }
    if (isUniqueConstraintError(error)) {
      throw new AppError(409, 'OWNER_EMAIL_TAKEN', 'Email pemilik sudah terdaftar di toko ini.');
    }
    throw error;
  }

  const tenant = await one<TenantRow>(c.env.PLATFORM_DB, 'SELECT * FROM tenants WHERE id = ?', id);
  return ok(c, { tenant: tenant ? serializeTenant(tenant) : null }, 201);
});

platformRoutes.patch('/tenants/:id', async (c) => {
  const id = c.req.param('id');
  const body = await readJson(c, tenantPatchSchema);
  const tenant = await one<TenantRow>(c.env.PLATFORM_DB, 'SELECT * FROM tenants WHERE id = ?', id);
  if (!tenant) throw new AppError(404, 'TENANT_NOT_FOUND', 'Toko tidak ditemukan.');
  if (tenant.status === 'provisioning') {
    throw new AppError(409, 'TENANT_NOT_READY', 'Toko belum selesai disiapkan.');
  }
  const nextName = body.name ?? tenant.name;
  const nextStatus = body.status ?? tenant.status;
  await run(
    c.env.PLATFORM_DB,
    'UPDATE tenants SET name = ?, status = ?, updated_at = ? WHERE id = ?',
    nextName,
    nextStatus,
    nowIso(),
    id,
  );
  const updated = await one<TenantRow>(c.env.PLATFORM_DB, 'SELECT * FROM tenants WHERE id = ?', id);
  return ok(c, { tenant: updated ? serializeTenant(updated) : null });
});

platformRoutes.get('/tenants/:id/overview', async (c) => {
  const id = c.req.param('id');
  const tenant = await one<TenantRow>(c.env.PLATFORM_DB, 'SELECT * FROM tenants WHERE id = ?', id);
  if (!tenant) throw new AppError(404, 'TENANT_NOT_FOUND', 'Toko tidak ditemukan.');
  const platformUser = c.get('platformUser');
  const tenantDb = c.env[tenant.db_slot];
  const now = nowIso();
  await run(
    c.env.PLATFORM_DB,
    `INSERT INTO support_access_logs (id, platform_user_id, tenant_id, action, created_at) VALUES (?, ?, ?, ?, ?)`,
    uuid(),
    platformUser.id,
    tenant.id,
    'overview.read',
    now,
  );

  const { startUtc, endUtc } = jakartaDayRange(new Date());
  const counts = await one<{ branches: number; users: number; products: number }>(
    tenantDb,
    `SELECT
       (SELECT COUNT(*) FROM branches) AS branches,
       (SELECT COUNT(*) FROM users) AS users,
       (SELECT COUNT(*) FROM products) AS products`,
  );
  const salesToday = await one<{ count: number; total: number }>(
    tenantDb,
    `SELECT COUNT(*) AS count, COALESCE(SUM(total), 0) AS total
     FROM sales WHERE status = 'posted' AND created_at >= ? AND created_at < ?`,
    startUtc,
    endUtc,
  );
  const receivables = await one<{ total: number; count: number }>(
    tenantDb,
    `SELECT COALESCE(SUM(total - paid_amount), 0) AS total, COUNT(*) AS count
     FROM sales WHERE sale_type = 'credit' AND status = 'posted' AND total > paid_amount`,
  );
  const lowStock = await one<{ count: number }>(
    tenantDb,
    `SELECT COUNT(*) AS count
     FROM products p CROSS JOIN branches b
     LEFT JOIN branch_stocks bs ON bs.product_id = p.id AND bs.branch_id = b.id
     WHERE p.is_active = 1 AND b.is_active = 1 AND p.min_stock_milli > 0
       AND COALESCE(bs.qty_milli, 0) < p.min_stock_milli`,
  );
  return ok(c, {
    tenant: serializeTenant(tenant),
    summary: {
      branches: counts?.branches ?? 0,
      users: counts?.users ?? 0,
      products: counts?.products ?? 0,
      salesTodayCount: salesToday?.count ?? 0,
      salesTodayTotal: salesToday?.total ?? 0,
      receivablesTotal: receivables?.total ?? 0,
      receivablesCount: receivables?.count ?? 0,
      lowStockCount: lowStock?.count ?? 0,
    },
  });
});
