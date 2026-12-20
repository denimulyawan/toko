import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { AppEnv, StoreRow, TenantRow } from '../types';
import { TENANT_SLOTS } from '../types';
import { requirePlatformAuth, requirePlatformPermission } from '../lib/auth';
import { writePlatformAudit } from '../lib/audit';
import { uuid } from '../lib/crypto';
import { all, isUniqueConstraintError, nowIso, one, run } from '../lib/db';
import { sendAppEmail } from '../lib/email';
import { AppError, ok, readJson } from '../lib/http';
import { buildActivationUrl, issueAuthToken } from '../lib/tokens';
import { TENANT_PERMISSION_CODES } from '../../shared/permissions';
import { isValidSlug, normalizeEmail, normalizeSlug } from '../../shared/domain';

function serializeTenant(row: TenantRow) {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    status: row.status,
    dbSlot: row.db_slot,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function originOf(c: Context): string {
  return c.env.APP_BASE_URL?.replace(/\/$/, '') || new URL(c.req.url).origin;
}

const emailSchema = z.string().trim().max(254).regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Email tidak valid.');

const tenantCreateSchema = z.object({
  name: z.string().trim().min(2, 'Nama tenant minimal 2 karakter.').max(100),
  slug: z.string().trim().max(32).optional(),
  ownerName: z.string().trim().min(2, 'Nama akun pertama minimal 2 karakter.').max(100),
  ownerEmail: emailSchema,
});

const tenantPatchSchema = z
  .object({
    name: z.string().trim().min(2).max(100).optional(),
    status: z.enum(['active', 'suspended']).optional(),
  })
  .refine((v) => v.name !== undefined || v.status !== undefined, 'Tidak ada perubahan yang dikirim.');

export const platformRoutes = new Hono<AppEnv>();
platformRoutes.use('*', requirePlatformAuth);

platformRoutes.get('/me', async (c) => {
  const access = c.get('platformAccess');
  return ok(c, {
    user: {
      id: access.user.id,
      email: access.user.email,
      name: access.user.name,
      isCreator: access.isCreator,
      permissions: [...access.permissions],
    },
  });
});

platformRoutes.get('/tenants', requirePlatformPermission('platform.tenants.view'), async (c) => {
  const rows = await all<TenantRow & { account_count: number }>(
    c.env.PLATFORM_DB,
    `SELECT t.*, (SELECT COUNT(*) FROM login_directory d WHERE d.tenant_id = t.id) AS account_count
     FROM tenants t ORDER BY t.created_at DESC`,
  );
  return ok(c, { tenants: rows.map((row) => ({ ...serializeTenant(row), accountCount: row.account_count })) });
});

platformRoutes.post('/tenants', requirePlatformPermission('platform.tenants.create'), async (c) => {
  const actor = c.get('platformAccess');
  const body = await readJson(c, tenantCreateSchema);
  const ownerEmail = normalizeEmail(body.ownerEmail);
  const slug = body.slug ? normalizeSlug(body.slug) : `tenant-${uuid().slice(0, 6)}`;
  if (!isValidSlug(slug)) throw new AppError(400, 'INVALID_SLUG', 'Kode tenant tidak valid (huruf kecil, angka, tanda hubung; 3–32 karakter).');

  const slugTaken = await one<TenantRow>(c.env.PLATFORM_DB, 'SELECT * FROM tenants WHERE slug = ?', slug);
  if (slugTaken) throw new AppError(409, 'SLUG_TAKEN', 'Kode tenant sudah dipakai.');
  const emailTaken = await one<{ email: string }>(c.env.PLATFORM_DB, 'SELECT email FROM login_directory WHERE email = ?', ownerEmail);
  if (emailTaken) throw new AppError(409, 'EMAIL_TAKEN', 'Email sudah dipakai akun lain.');

  const usedRows = await all<{ db_slot: string }>(c.env.PLATFORM_DB, 'SELECT db_slot FROM tenants');
  const usedSlots = new Set(usedRows.map((row) => row.db_slot));
  const freeSlot = TENANT_SLOTS.find((slot) => !usedSlots.has(slot));
  if (!freeSlot) {
    throw new AppError(409, 'NO_TENANT_SLOT', 'Kapasitas tenant pada paket gratis (9 tenant) sudah penuh. Naikkan paket Cloudflare sebelum menambah tenant.');
  }

  const tenantId = uuid();
  const profileId = uuid();
  const userId = uuid();
  const now = nowIso();
  try {
    await run(
      c.env.PLATFORM_DB,
      `INSERT INTO tenants (id, slug, name, status, db_slot, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, ?, ?)`,
      tenantId,
      slug,
      body.name,
      freeSlot,
      now,
      now,
    );
  } catch (error) {
    if (isUniqueConstraintError(error)) throw new AppError(409, 'SLUG_TAKEN', 'Kode tenant sudah dipakai.');
    throw error;
  }

  const tenantDb = c.env[freeSlot];
  try {
    await tenantDb.batch([
      tenantDb
        .prepare(
          `INSERT INTO profiles (id, name, permissions_json, all_stores, created_at, updated_at)
           VALUES (?, 'Akses Penuh', ?, 1, ?, ?)`,
        )
        .bind(profileId, JSON.stringify(TENANT_PERMISSION_CODES), now, now),
      tenantDb
        .prepare(
          `INSERT INTO users (id, email, name, password_hash, profile_id, is_active, activated_at, created_at, updated_at)
           VALUES (?, ?, ?, NULL, ?, 1, NULL, ?, ?)`,
        )
        .bind(userId, ownerEmail, body.ownerName, profileId, now, now),
      tenantDb
        .prepare(
          `INSERT INTO audit_logs (id, actor_type, actor_id, actor_name, action, entity_type, entity_id, detail, created_at)
           VALUES (?, 'platform', ?, ?, 'tenant.created', 'tenant', ?, ?, ?)`,
        )
        .bind(uuid(), actor.user.id, actor.user.name, tenantId, JSON.stringify({ slug, ownerEmail }), now),
    ]);
  } catch (error) {
    await run(c.env.PLATFORM_DB, 'DELETE FROM tenants WHERE id = ?', tenantId).catch(() => undefined);
    throw error;
  }
  try {
    await c.env.PLATFORM_DB.batch([
      c.env.PLATFORM_DB
        .prepare("INSERT INTO login_directory (email, account_type, tenant_id, user_id, created_at) VALUES (?, 'tenant', ?, ?, ?)")
        .bind(ownerEmail, tenantId, userId, now),
      c.env.PLATFORM_DB
        .prepare(
          `INSERT INTO platform_audit_logs (id, actor_type, actor_id, actor_name, action, entity_type, entity_id, tenant_id, detail, created_at)
           VALUES (?, 'platform', ?, ?, 'tenant.created', 'tenant', ?, ?, ?, ?)`,
        )
        .bind(uuid(), actor.user.id, actor.user.name, tenantId, tenantId, JSON.stringify({ slug, ownerEmail }), now),
    ]);
  } catch (error) {
    try {
      await tenantDb.batch([
        tenantDb.prepare('DELETE FROM profile_stores'),
        tenantDb.prepare('DELETE FROM users'),
        tenantDb.prepare('DELETE FROM profiles'),
        tenantDb.prepare('DELETE FROM audit_logs'),
      ]);
    } catch (cleanupError) {
      console.error('Gagal membersihkan database tenant setelah pendaftaran gagal', cleanupError);
    }
    await run(c.env.PLATFORM_DB, 'DELETE FROM tenants WHERE id = ?', tenantId).catch(() => undefined);
    if (isUniqueConstraintError(error)) throw new AppError(409, 'EMAIL_TAKEN', 'Email sudah dipakai akun lain.');
    throw error;
  }

  let emailSent = false;
  try {
    const issued = await issueAuthToken(c.env, { accountType: 'tenant', tenantId, userId, purpose: 'activation' });
    await sendAppEmail(c.env, {
      to: ownerEmail,
      subject: `Aktivasi tenant ${body.name}`,
      text: `Halo ${body.ownerName},\n\nTenant ${body.name} sudah dibuat. Buka tautan berikut untuk mengatur kata sandi akun pertama (berlaku 7 hari):\n${buildActivationUrl(originOf(c), issued.token)}\n\nAnda juga dapat masuk dengan Google memakai email ini.`,
    });
    emailSent = true;
  } catch (error) {
    console.error('Gagal mengirim email aktivasi tenant', error);
  }

  const tenant = await one<TenantRow>(c.env.PLATFORM_DB, 'SELECT * FROM tenants WHERE id = ?', tenantId);
  return ok(c, { tenant: tenant ? serializeTenant(tenant) : null, ownerEmail, emailSent }, 201);
});

platformRoutes.get('/tenants/:id', requirePlatformPermission('platform.tenants.view'), async (c) => {
  const tenant = await one<TenantRow>(c.env.PLATFORM_DB, 'SELECT * FROM tenants WHERE id = ?', c.req.param('id'));
  if (!tenant) throw new AppError(404, 'TENANT_NOT_FOUND', 'Tenant tidak ditemukan.');
  return ok(c, { tenant: serializeTenant(tenant) });
});

platformRoutes.patch('/tenants/:id', requirePlatformPermission('platform.tenants.manage'), async (c) => {
  const actor = c.get('platformAccess');
  const tenantId = c.req.param('id');
  const body = await readJson(c, tenantPatchSchema);
  const tenant = await one<TenantRow>(c.env.PLATFORM_DB, 'SELECT * FROM tenants WHERE id = ?', tenantId);
  if (!tenant) throw new AppError(404, 'TENANT_NOT_FOUND', 'Tenant tidak ditemukan.');
  const name = body.name ?? tenant.name;
  const status = body.status ?? tenant.status;
  await run(c.env.PLATFORM_DB, 'UPDATE tenants SET name = ?, status = ?, updated_at = ? WHERE id = ?', name, status, nowIso(), tenantId);
  if (status === 'suspended' && tenant.status !== 'suspended') {
    await run(c.env.PLATFORM_DB, "DELETE FROM auth_sessions WHERE account_type = 'tenant' AND tenant_id = ?", tenantId);
  }
  await writePlatformAudit(c.env.PLATFORM_DB, {
    actorId: actor.user.id,
    actorName: actor.user.name,
    action: 'tenant.updated',
    entityType: 'tenant',
    entityId: tenantId,
    tenantId,
    detail: { name, status },
  });
  const updated = await one<TenantRow>(c.env.PLATFORM_DB, 'SELECT * FROM tenants WHERE id = ?', tenantId);
  return ok(c, { tenant: updated ? serializeTenant(updated) : null });
});

platformRoutes.delete('/tenants/:id', requirePlatformPermission('platform.tenants.delete'), async (c) => {
  const actor = c.get('platformAccess');
  const tenantId = c.req.param('id');
  const tenant = await one<TenantRow>(c.env.PLATFORM_DB, 'SELECT * FROM tenants WHERE id = ?', tenantId);
  if (!tenant) throw new AppError(404, 'TENANT_NOT_FOUND', 'Tenant tidak ditemukan.');
  const tenantDb = c.env[tenant.db_slot];

  await run(c.env.PLATFORM_DB, 'DELETE FROM login_directory WHERE tenant_id = ?', tenantId);
  await run(c.env.PLATFORM_DB, "DELETE FROM auth_sessions WHERE account_type = 'tenant' AND tenant_id = ?", tenantId);
  await run(c.env.PLATFORM_DB, "DELETE FROM auth_tokens WHERE account_type = 'tenant' AND tenant_id = ?", tenantId);
  await run(c.env.PLATFORM_DB, 'DELETE FROM oauth_identities WHERE tenant_id = ?', tenantId);

  // Urutan penting karena foreign key. Tambahkan tabel operasional baru di sini saat dibuat.
  const statements: D1PreparedStatement[] = [];
  for (const table of [
    'period_closes',
    'delivery_items',
    'deliveries',
    'stock_transfer_items',
    'stock_transfers',
    'cash_movements',
    'cash_shifts',
    'cash_accounts',
    'sale_voids',
    'purchase_return_items',
    'purchase_returns',
    'stock_opnames',
    'sale_return_items',
    'sale_returns',
    'purchase_receipt_items',
    'purchase_receipts',
    'supplier_payment_allocations',
    'supplier_payments',
    'purchase_items',
    'purchases',
    'payment_allocations',
    'customer_payments',
    'sale_items',
    'sales',
    'stock_movements',
    'store_stocks',
    'document_counters',
    'store_product_prices',
    'customer_product_prices',
    'product_prices',
    'product_units',
    'products',
    'customers',
    'suppliers',
    'profile_stores',
    'users',
    'profiles',
    'stores',
    'audit_logs',
  ]) {
    statements.push(tenantDb.prepare(`DELETE FROM ${table}`));
  }
  await tenantDb.batch(statements);
  await run(c.env.PLATFORM_DB, 'DELETE FROM tenants WHERE id = ?', tenantId);
  await writePlatformAudit(c.env.PLATFORM_DB, {
    actorId: actor.user.id,
    actorName: actor.user.name,
    action: 'tenant.deleted_permanently',
    entityType: 'tenant',
    entityId: tenantId,
    tenantId,
    detail: { slug: tenant.slug, name: tenant.name },
  });
  return ok(c, { deleted: true });
});

platformRoutes.get('/tenants/:id/context', async (c) => {
  const access = c.get('platformAccess');
  const canEdit = access.isCreator || access.permissions.has('platform.tenant_data.edit');
  const canView = canEdit || access.permissions.has('platform.tenant_data.view');
  if (!canView) throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki izin masuk ke data tenant.');
  const tenant = await one<TenantRow>(c.env.PLATFORM_DB, 'SELECT * FROM tenants WHERE id = ?', c.req.param('id'));
  if (!tenant) throw new AppError(404, 'TENANT_NOT_FOUND', 'Tenant tidak ditemukan.');
  const stores = await all<StoreRow>(c.env[tenant.db_slot], 'SELECT * FROM stores ORDER BY is_active DESC, name, id');
  const permissions = canEdit
    ? [...TENANT_PERMISSION_CODES]
    : TENANT_PERMISSION_CODES.filter((code) => code.endsWith('.view'));
  return ok(c, {
    area: 'tenant',
    platformMode: true,
    tenant: { id: tenant.id, slug: tenant.slug, name: tenant.name },
    user: {
      id: access.user.id,
      email: access.user.email,
      name: access.user.name,
      profileId: 'platform-mode',
      profileName: canEdit ? 'Mode Platform (Ubah)' : 'Mode Platform (Lihat)',
      permissions,
      storeIds: 'all',
    },
    stores: stores.map((store) => ({
      id: store.id,
      code: store.code,
      name: store.name,
      address: store.address,
      phone: store.phone,
      isActive: store.is_active === 1,
    })),
  });
});

// Pengelolaan akun/profil platform, mode platform ke data tenant, dan ringkasan dashboard
// ditambahkan pada tahap berikutnya.
