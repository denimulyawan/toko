import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { AppEnv, StoreRow, TenantAccess, TenantProfileRow, TenantUserRow } from '../types';
import {
  accessibleStores,
  requireTenantAuth,
  requireTenantPermission,
  revokeAllSessions,
  storeAllowed,
} from '../lib/auth';
import { auditStatement } from '../lib/audit';
import { uuid } from '../lib/crypto';
import { all, isUniqueConstraintError, nowIso, one, placeholders, run } from '../lib/db';
import { sendAppEmail } from '../lib/email';
import { AppError, ok, readJson } from '../lib/http';
import { buildActivationUrl, issueAuthToken } from '../lib/tokens';
import {
  actorCanCover,
  actorCoversProfile,
  loadProfileData,
  profileStoreIds,
  validateStoreIdsExist,
} from '../lib/tenant';
import { isPermissionSubset, isTenantPermission, unknownPermissions } from '../../shared/permissions';
import { normalizeEmail } from '../../shared/domain';
import { assertPeriodOpen } from '../lib/periods';
import { catalogRoutes } from './catalog';
import { cashRoutes } from './cash';
import { deliveriesRoutes } from './deliveries';
import { periodsRoutes } from './periods';
import { purchasesRoutes } from './purchases';
import { purchaseReturnsRoutes } from './purchase-returns';
import { reportsRoutes } from './reports';
import { returnsRoutes } from './returns';
import { salesRoutes } from './sales';
import { stockRoutes } from './stock';
import { transfersRoutes } from './transfers';
import { voidsRoutes } from './voids';

const idSchema = z.string().min(1).max(100);
const emailSchema = z.string().trim().max(254).regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Email tidak valid.');

function originOf(c: Context): string {
  return c.env.APP_BASE_URL?.replace(/\/$/, '') || new URL(c.req.url).origin;
}

function serializeStore(store: StoreRow) {
  return {
    id: store.id,
    code: store.code,
    name: store.name,
    address: store.address,
    phone: store.phone,
    isActive: store.is_active === 1,
    createdAt: store.created_at,
    updatedAt: store.updated_at,
  };
}

async function serializeProfile(db: D1Database, profile: TenantProfileRow, accountCount?: number) {
  return {
    id: profile.id,
    name: profile.name,
    permissions: JSON.parse(profile.permissions_json) as string[],
    allStores: profile.all_stores === 1,
    storeIds: profile.all_stores === 1 ? [] : [...((await profileStoreIds(db, profile.id, profile.all_stores)) as Set<string>)],
    ...(accountCount === undefined ? {} : { accountCount }),
    createdAt: profile.created_at,
    updatedAt: profile.updated_at,
  };
}

export const tenantRoutes = new Hono<AppEnv>();
tenantRoutes.use('*', requireTenantAuth);
tenantRoutes.use('/stores/:storeId/*', async (c, next) => {
  if (['POST', 'PATCH', 'DELETE'].includes(c.req.method)) {
    const access = c.get('tenantAccess');
    if (access) await assertPeriodOpen(access.db);
  }
  await next();
});

// ---------------------------------------------------------------- Stores

const storeCreateSchema = z.object({
  code: z.string().trim().min(2, 'Kode toko minimal 2 karakter.').max(16).regex(/^[A-Za-z0-9-]+$/, 'Kode toko hanya huruf, angka, dan tanda hubung.'),
  name: z.string().trim().min(2, 'Nama toko minimal 2 karakter.').max(100),
  address: z.string().trim().max(300).nullable().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
});
const storePatchSchema = z
  .object({
    code: storeCreateSchema.shape.code.optional(),
    name: storeCreateSchema.shape.name.optional(),
    address: z.string().trim().max(300).nullable().optional(),
    phone: z.string().trim().max(40).nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Tidak ada perubahan yang dikirim.');

tenantRoutes.get('/stores', async (c) => {
  const access = c.get('tenantAccess');
  const stores = await accessibleStores(access);
  return ok(c, { stores: stores.map(serializeStore) });
});

tenantRoutes.post('/stores', requireTenantPermission('tenant.stores.create'), async (c) => {
  const access = c.get('tenantAccess');
  const body = await readJson(c, storeCreateSchema);
  const code = body.code.toUpperCase();
  const id = uuid();
  const now = nowIso();
  try {
    await access.db.batch([
      access.db
        .prepare(
          `INSERT INTO stores (id, code, name, address, phone, is_active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
        )
        .bind(id, code, body.name, body.address ?? null, body.phone ?? null, now, now),
      auditStatement(access.db, {
        actorType: access.platformMode ? 'platform' : 'user',
        actorId: access.user.id,
        actorName: access.user.name,
        action: 'store.created',
        entityType: 'store',
        entityId: id,
        detail: { code, name: body.name },
      }),
    ]);
  } catch (error) {
    if (isUniqueConstraintError(error)) throw new AppError(409, 'STORE_CODE_TAKEN', 'Kode toko sudah dipakai.');
    throw error;
  }
  const store = await one<StoreRow>(access.db, 'SELECT * FROM stores WHERE id = ?', id);
  return ok(c, { store: store ? serializeStore(store) : null }, 201);
});

tenantRoutes.patch('/stores/:id', requireTenantPermission('tenant.stores.manage'), async (c) => {
  const access = c.get('tenantAccess');
  const storeId = c.req.param('id');
  const body = await readJson(c, storePatchSchema);
  const store = await one<StoreRow>(access.db, 'SELECT * FROM stores WHERE id = ?', storeId);
  if (!store) throw new AppError(404, 'STORE_NOT_FOUND', 'Toko tidak ditemukan.');
  if (!storeAllowed(access, store.id)) throw new AppError(403, 'STORE_FORBIDDEN', 'Anda tidak memiliki akses ke toko ini.');
  if (body.isActive === false && store.is_active === 1 && !access.permissions.has('tenant.stores.archive')) {
    throw new AppError(403, 'FORBIDDEN', 'Anda memerlukan izin mengarsipkan toko untuk menonaktifkan toko.');
  }
  const next = {
    code: (body.code ?? store.code).toUpperCase(),
    name: body.name ?? store.name,
    address: body.address === undefined ? store.address : body.address,
    phone: body.phone === undefined ? store.phone : body.phone,
    isActive: body.isActive === undefined ? store.is_active : body.isActive ? 1 : 0,
  };
  try {
    await access.db.batch([
      access.db
        .prepare('UPDATE stores SET code = ?, name = ?, address = ?, phone = ?, is_active = ?, updated_at = ? WHERE id = ?')
        .bind(next.code, next.name, next.address, next.phone, next.isActive, nowIso(), store.id),
      auditStatement(access.db, {
        actorType: access.platformMode ? 'platform' : 'user',
        actorId: access.user.id,
        actorName: access.user.name,
        action: 'store.updated',
        entityType: 'store',
        entityId: store.id,
        detail: { code: next.code, name: next.name, isActive: next.isActive === 1 },
      }),
    ]);
  } catch (error) {
    if (isUniqueConstraintError(error)) throw new AppError(409, 'STORE_CODE_TAKEN', 'Kode toko sudah dipakai.');
    throw error;
  }
  const updated = await one<StoreRow>(access.db, 'SELECT * FROM stores WHERE id = ?', storeId);
  return ok(c, { store: updated ? serializeStore(updated) : null });
});

tenantRoutes.delete('/stores/:id', requireTenantPermission('tenant.stores.delete'), async (c) => {
  const access = c.get('tenantAccess');
  const store = await one<StoreRow>(access.db, 'SELECT * FROM stores WHERE id = ?', c.req.param('id'));
  if (!store) throw new AppError(404, 'STORE_NOT_FOUND', 'Toko tidak ditemukan.');
  if (!storeAllowed(access, store.id)) throw new AppError(403, 'STORE_FORBIDDEN', 'Anda tidak memiliki akses ke toko ini.');
  // Tabel operasional (penjualan, stok, dll.) belum ada pada fondasi ini. Pemeriksaan riwayat ditambahkan saat modul tersebut dibuat.
  await access.db.batch([
    access.db.prepare('DELETE FROM stores WHERE id = ?').bind(store.id),
    auditStatement(access.db, {
      actorType: access.platformMode ? 'platform' : 'user',
      actorId: access.user.id,
      actorName: access.user.name,
      action: 'store.deleted',
      entityType: 'store',
      entityId: store.id,
      detail: { code: store.code, name: store.name },
    }),
  ]);
  return ok(c, { deleted: true });
});

// ---------------------------------------------------------------- Profiles

const profileCreateSchema = z.object({
  name: z.string().trim().min(2, 'Nama profil minimal 2 karakter.').max(80),
  permissionCodes: z.array(z.string()).default([]),
  allStores: z.boolean().default(false),
  storeIds: z.array(idSchema).default([]),
});

function cleanPermissionCodes(codes: readonly string[]): string[] {
  const unique = [...new Set(codes)];
  const unknown = unknownPermissions(unique, 'tenant');
  if (unknown.length) throw new AppError(400, 'UNKNOWN_PERMISSION', `Izin tidak dikenal: ${unknown.join(', ')}`);
  if (unique.some((code) => !isTenantPermission(code))) throw new AppError(400, 'UNKNOWN_PERMISSION', 'Ada izin yang bukan izin tenant.');
  return unique;
}

async function validateScopeAndGrant(
  c: Context<AppEnv>,
  permissions: string[],
  allStores: boolean,
  storeIds: string[],
) {
  const access = c.get('tenantAccess');
  const normalizedStoreIds = allStores ? [] : [...new Set(storeIds)];
  if (!allStores) {
    const missing = await validateStoreIdsExist(access.db, normalizedStoreIds);
    if (missing.length) throw new AppError(400, 'STORE_INVALID', 'Ada toko yang dipilih tidak ditemukan.');
  }
  if (!isPermissionSubset(permissions, [...access.permissions])) {
    throw new AppError(403, 'CANNOT_GRANT_PERMISSION', 'Anda tidak dapat memberikan izin yang tidak Anda miliki.');
  }
  if (!actorCanCover(access, permissions, allStores ? 'all' : new Set(normalizedStoreIds))) {
    throw new AppError(403, 'CANNOT_GRANT_STORE', 'Anda tidak dapat memberikan akses toko di luar jangkauan akses Anda.');
  }
  return normalizedStoreIds;
}

tenantRoutes.get('/profiles', requireTenantPermission('tenant.profiles.view'), async (c) => {
  const access = c.get('tenantAccess');
  const rows = await all<TenantProfileRow & { account_count: number }>(
    access.db,
    `SELECT p.*, (SELECT COUNT(*) FROM users u WHERE u.profile_id = p.id) AS account_count
     FROM profiles p ORDER BY p.name, p.id`,
  );
  const profiles = await Promise.all(rows.map((row) => serializeProfile(access.db, row, row.account_count)));
  return ok(c, { profiles });
});

tenantRoutes.post('/profiles', requireTenantPermission('tenant.profiles.manage'), async (c) => {
  const access = c.get('tenantAccess');
  const body = await readJson(c, profileCreateSchema);
  const permissions = cleanPermissionCodes(body.permissionCodes);
  const storeIds = await validateScopeAndGrant(c, permissions, body.allStores, body.storeIds);
  const id = uuid();
  const now = nowIso();
  try {
    const statements: D1PreparedStatement[] = [
      access.db
        .prepare('INSERT INTO profiles (id, name, permissions_json, all_stores, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(id, body.name, JSON.stringify(permissions), body.allStores ? 1 : 0, now, now),
      ...storeIds.map((storeId) => access.db.prepare('INSERT INTO profile_stores (profile_id, store_id) VALUES (?, ?)').bind(id, storeId)),
      auditStatement(access.db, {
        actorType: access.platformMode ? 'platform' : 'user',
        actorId: access.user.id,
        actorName: access.user.name,
        action: 'profile.created',
        entityType: 'profile',
        entityId: id,
        detail: { name: body.name, permissions, allStores: body.allStores, storeIds },
      }),
    ];
    await access.db.batch(statements);
  } catch (error) {
    if (isUniqueConstraintError(error)) throw new AppError(409, 'PROFILE_NAME_TAKEN', 'Nama profil sudah dipakai di tenant ini.');
    throw error;
  }
  const profile = await one<TenantProfileRow>(access.db, 'SELECT * FROM profiles WHERE id = ?', id);
  return ok(c, { profile: profile ? await serializeProfile(access.db, profile, 0) : null }, 201);
});

tenantRoutes.patch('/profiles/:id', requireTenantPermission('tenant.profiles.manage'), async (c) => {
  const access = c.get('tenantAccess');
  const profileId = c.req.param('id');
  if (access.user.profile_id === profileId) throw new AppError(403, 'CANNOT_EDIT_OWN_PROFILE', 'Anda tidak dapat mengubah profil hak akses Anda sendiri.');
  const existing = await loadProfileData(access.db, profileId);
  if (!existing) throw new AppError(404, 'PROFILE_NOT_FOUND', 'Profil tidak ditemukan.');
  if (!actorCoversProfile(access, existing)) throw new AppError(403, 'FORBIDDEN', 'Profil ini memiliki izin atau toko di luar kewenangan Anda.');
  const body = await readJson(
    c,
    profileCreateSchema.partial().refine((v) => Object.keys(v).length > 0, 'Tidak ada perubahan yang dikirim.'),
  ) as { name?: string; permissionCodes?: string[]; allStores?: boolean; storeIds?: string[] };
  const permissions = body.permissionCodes !== undefined ? cleanPermissionCodes(body.permissionCodes) : existing.permissions;
  const allStores = body.allStores !== undefined ? body.allStores : existing.profile.all_stores === 1;
  const storeIds = await validateScopeAndGrant(
    c,
    permissions,
    allStores,
    body.storeIds !== undefined ? body.storeIds : existing.storeIds === 'all' ? [] : [...existing.storeIds],
  );
  const name = body.name ?? existing.profile.name;
  try {
    const statements: D1PreparedStatement[] = [
      access.db
        .prepare('UPDATE profiles SET name = ?, permissions_json = ?, all_stores = ?, updated_at = ? WHERE id = ?')
        .bind(name, JSON.stringify(permissions), allStores ? 1 : 0, nowIso(), profileId),
      access.db.prepare('DELETE FROM profile_stores WHERE profile_id = ?').bind(profileId),
      ...storeIds.map((storeId) => access.db.prepare('INSERT INTO profile_stores (profile_id, store_id) VALUES (?, ?)').bind(profileId, storeId)),
      auditStatement(access.db, {
        actorType: access.platformMode ? 'platform' : 'user',
        actorId: access.user.id,
        actorName: access.user.name,
        action: 'profile.updated',
        entityType: 'profile',
        entityId: profileId,
        detail: { name, permissions, allStores, storeIds },
      }),
    ];
    await access.db.batch(statements);
  } catch (error) {
    if (isUniqueConstraintError(error)) throw new AppError(409, 'PROFILE_NAME_TAKEN', 'Nama profil sudah dipakai di tenant ini.');
    throw error;
  }
  const profile = await one<TenantProfileRow>(access.db, 'SELECT * FROM profiles WHERE id = ?', profileId);
  return ok(c, { profile: profile ? await serializeProfile(access.db, profile) : null });
});

tenantRoutes.delete('/profiles/:id', requireTenantPermission('tenant.profiles.manage'), async (c) => {
  const access = c.get('tenantAccess');
  const profileId = c.req.param('id');
  if (access.user.profile_id === profileId) throw new AppError(403, 'CANNOT_EDIT_OWN_PROFILE', 'Anda tidak dapat menghapus profil hak akses Anda sendiri.');
  const existing = await loadProfileData(access.db, profileId);
  if (!existing) throw new AppError(404, 'PROFILE_NOT_FOUND', 'Profil tidak ditemukan.');
  if (!actorCoversProfile(access, existing)) throw new AppError(403, 'FORBIDDEN', 'Profil ini memiliki izin atau toko di luar kewenangan Anda.');
  const inUse = await one<{ count: number }>(access.db, 'SELECT COUNT(*) AS count FROM users WHERE profile_id = ?', profileId);
  if ((inUse?.count ?? 0) > 0) throw new AppError(409, 'PROFILE_IN_USE', 'Profil masih dipakai akun lain. Pindahkan akun tersebut terlebih dahulu.');
  await access.db.batch([
    access.db.prepare('DELETE FROM profile_stores WHERE profile_id = ?').bind(profileId),
    access.db.prepare('DELETE FROM profiles WHERE id = ?').bind(profileId),
    auditStatement(access.db, {
      actorType: access.platformMode ? 'platform' : 'user',
      actorId: access.user.id,
      actorName: access.user.name,
      action: 'profile.deleted',
      entityType: 'profile',
      entityId: profileId,
      detail: { name: existing.profile.name },
    }),
  ]);
  return ok(c, { deleted: true });
});

// ---------------------------------------------------------------- Accounts

const accountCreateSchema = z.object({
  name: z.string().trim().min(2, 'Nama minimal 2 karakter.').max(100),
  email: emailSchema,
  profileId: idSchema,
});
const accountPatchSchema = z
  .object({
    name: z.string().trim().min(2, 'Nama minimal 2 karakter.').max(100).optional(),
    isActive: z.boolean().optional(),
    profileId: idSchema.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Tidak ada perubahan yang dikirim.');

async function accountRows(access: TenantAccess, profileId?: string) {
  const params = profileId ? [profileId] : [];
  return all<TenantUserRow & { profile_name: string; profile_permissions: string; profile_all_stores: number }>(
    access.db,
    `SELECT u.*, p.name AS profile_name, p.permissions_json AS profile_permissions, p.all_stores AS profile_all_stores
     FROM users u JOIN profiles p ON p.id = u.profile_id
     ${profileId ? 'WHERE u.profile_id = ?' : ''} ORDER BY u.name, u.id`,
    ...params,
  );
}

tenantRoutes.get('/accounts', requireTenantPermission('tenant.accounts.view'), async (c) => {
  const access = c.get('tenantAccess');
  const rows = await accountRows(access);
  return ok(c, {
    accounts: rows.map((row) => ({
      id: row.id,
      email: row.email,
      name: row.name,
      profileId: row.profile_id,
      profileName: row.profile_name,
      isActive: row.is_active === 1,
      activated: Boolean(row.activated_at),
      createdAt: row.created_at,
    })),
  });
});

tenantRoutes.post('/accounts', requireTenantPermission('tenant.accounts.create'), async (c) => {
  const access = c.get('tenantAccess');
  const body = await readJson(c, accountCreateSchema);
  const email = normalizeEmail(body.email);
  const profile = await loadProfileData(access.db, body.profileId);
  if (!profile) throw new AppError(400, 'PROFILE_INVALID', 'Profil yang dipilih tidak ditemukan.');
  if (!actorCoversProfile(access, profile)) {
    throw new AppError(403, 'CANNOT_GRANT_PROFILE', 'Anda tidak dapat memberikan profil dengan izin atau toko di luar kewenangan Anda.');
  }
  const existing = await one<{ email: string }>(c.env.PLATFORM_DB, 'SELECT email FROM login_directory WHERE email = ?', email);
  if (existing) throw new AppError(409, 'EMAIL_TAKEN', 'Email sudah dipakai akun lain.');
  const id = uuid();
  const now = nowIso();
  try {
    await run(
      c.env.PLATFORM_DB,
      "INSERT INTO login_directory (email, account_type, tenant_id, user_id, created_at) VALUES (?, 'tenant', ?, ?, ?)",
      email,
      access.tenant.id,
      id,
      now,
    );
  } catch (error) {
    if (isUniqueConstraintError(error)) throw new AppError(409, 'EMAIL_TAKEN', 'Email sudah dipakai akun lain.');
    throw error;
  }
  try {
    await access.db.batch([
      access.db
        .prepare(
          `INSERT INTO users (id, email, name, password_hash, profile_id, is_active, activated_at, created_at, updated_at)
           VALUES (?, ?, ?, NULL, ?, 1, NULL, ?, ?)`,
        )
        .bind(id, email, body.name, profile.profile.id, now, now),
      auditStatement(access.db, {
        actorType: access.platformMode ? 'platform' : 'user',
        actorId: access.user.id,
        actorName: access.user.name,
        action: 'account.created',
        entityType: 'user',
        entityId: id,
        detail: { email, name: body.name, profileId: profile.profile.id },
      }),
    ]);
  } catch (error) {
    await run(c.env.PLATFORM_DB, 'DELETE FROM login_directory WHERE email = ? AND user_id = ?', email, id);
    if (isUniqueConstraintError(error)) throw new AppError(409, 'EMAIL_TAKEN', 'Email sudah dipakai akun lain.');
    throw error;
  }
  let emailSent = false;
  try {
    const issued = await issueAuthToken(c.env, { accountType: 'tenant', tenantId: access.tenant.id, userId: id, purpose: 'activation' });
    await sendAppEmail(c.env, {
      to: email,
      subject: `Aktivasi akun ${access.tenant.name}`,
      text: `Halo ${body.name},\n\nAkun Anda di ${access.tenant.name} sudah dibuat. Buka tautan berikut untuk mengatur kata sandi (berlaku 7 hari):\n${buildActivationUrl(originOf(c), issued.token)}\n\nAnda juga dapat masuk memakai akun Google dengan email yang sama.`,
    });
    emailSent = true;
  } catch (error) {
    console.error('Gagal membuat/mengirim email aktivasi', error);
  }
  return ok(
    c,
    {
      account: {
        id,
        email,
        name: body.name,
        profileId: profile.profile.id,
        profileName: profile.profile.name,
        isActive: true,
        activated: false,
        createdAt: now,
      },
      emailSent,
    },
    201,
  );
});

tenantRoutes.patch('/accounts/:id', requireTenantPermission('tenant.accounts.update'), async (c) => {
  const access = c.get('tenantAccess');
  const userId = c.req.param('id');
  if (userId === access.user.id) throw new AppError(403, 'CANNOT_EDIT_SELF', 'Anda tidak dapat mengubah akun Anda sendiri melalui pengelolaan akun.');
  const target = await one<TenantUserRow>(access.db, 'SELECT * FROM users WHERE id = ?', userId);
  if (!target) throw new AppError(404, 'ACCOUNT_NOT_FOUND', 'Akun tidak ditemukan.');
  const targetProfile = await loadProfileData(access.db, target.profile_id);
  if (!targetProfile) throw new AppError(500, 'PROFILE_MISSING', 'Profil target tidak ditemukan.');
  if (!actorCoversProfile(access, targetProfile)) throw new AppError(403, 'FORBIDDEN', 'Akun target memiliki izin atau toko di luar kewenangan Anda.');
  const body = await readJson(c, accountPatchSchema);
  let newProfile = targetProfile;
  if (body.profileId !== undefined) {
    const loaded = await loadProfileData(access.db, body.profileId);
    if (!loaded) throw new AppError(400, 'PROFILE_INVALID', 'Profil yang dipilih tidak ditemukan.');
    if (!actorCoversProfile(access, loaded)) throw new AppError(403, 'CANNOT_GRANT_PROFILE', 'Anda tidak dapat memberikan profil dengan izin atau toko di luar kewenangan Anda.');
    newProfile = loaded;
  }
  const isActive = body.isActive === undefined ? target.is_active : body.isActive ? 1 : 0;
  await access.db.batch([
    access.db.prepare('UPDATE users SET name = ?, profile_id = ?, is_active = ?, updated_at = ? WHERE id = ?').bind(
      body.name ?? target.name,
      newProfile.profile.id,
      isActive,
      nowIso(),
      userId,
    ),
    auditStatement(access.db, {
      actorType: access.platformMode ? 'platform' : 'user',
      actorId: access.user.id,
      actorName: access.user.name,
      action: 'account.updated',
      entityType: 'user',
      entityId: userId,
      detail: { name: body.name ?? target.name, profileId: newProfile.profile.id, isActive: isActive === 1 },
    }),
  ]);
  if (isActive === 0) {
    await revokeAllSessions(c.env, 'tenant', userId, access.tenant.id);
  }
  const updated = await one<TenantUserRow>(access.db, 'SELECT * FROM users WHERE id = ?', userId);
  return ok(c, {
    account: updated
      ? {
          id: updated.id,
          email: updated.email,
          name: updated.name,
          profileId: updated.profile_id,
          profileName: newProfile.profile.name,
          isActive: updated.is_active === 1,
          activated: Boolean(updated.activated_at),
          createdAt: updated.created_at,
        }
      : null,
  });
});

tenantRoutes.delete('/accounts/:id', requireTenantPermission('tenant.accounts.delete'), async (c) => {
  const access = c.get('tenantAccess');
  const userId = c.req.param('id');
  if (userId === access.user.id) throw new AppError(403, 'CANNOT_DELETE_SELF', 'Anda tidak dapat menghapus akun Anda sendiri.');
  const target = await one<TenantUserRow>(access.db, 'SELECT * FROM users WHERE id = ?', userId);
  if (!target) throw new AppError(404, 'ACCOUNT_NOT_FOUND', 'Akun tidak ditemukan.');
  const targetProfile = await loadProfileData(access.db, target.profile_id);
  if (!targetProfile) throw new AppError(500, 'PROFILE_MISSING', 'Profil target tidak ditemukan.');
  if (!actorCoversProfile(access, targetProfile)) throw new AppError(403, 'FORBIDDEN', 'Akun target memiliki izin atau toko di luar kewenangan Anda.');
  await run(c.env.PLATFORM_DB, "DELETE FROM auth_sessions WHERE account_type = 'tenant' AND tenant_id = ? AND user_id = ?", access.tenant.id, userId);
  await run(c.env.PLATFORM_DB, "DELETE FROM auth_tokens WHERE account_type = 'tenant' AND tenant_id = ? AND user_id = ?", access.tenant.id, userId);
  await run(c.env.PLATFORM_DB, "DELETE FROM login_directory WHERE account_type = 'tenant' AND tenant_id = ? AND user_id = ?", access.tenant.id, userId);
  await access.db.batch([
    access.db.prepare('DELETE FROM users WHERE id = ?').bind(userId),
    auditStatement(access.db, {
      actorType: access.platformMode ? 'platform' : 'user',
      actorId: access.user.id,
      actorName: access.user.name,
      action: 'account.deleted',
      entityType: 'user',
      entityId: userId,
      detail: { email: target.email, name: target.name },
    }),
  ]);
  return ok(c, { deleted: true });
});

tenantRoutes.route('/', catalogRoutes);
tenantRoutes.route('/', stockRoutes);
tenantRoutes.route('/', salesRoutes);
tenantRoutes.route('/', purchasesRoutes);
tenantRoutes.route('/', returnsRoutes);
tenantRoutes.route('/', voidsRoutes);
tenantRoutes.route('/', purchaseReturnsRoutes);
tenantRoutes.route('/', reportsRoutes);
tenantRoutes.route('/', cashRoutes);
tenantRoutes.route('/', transfersRoutes);
tenantRoutes.route('/', deliveriesRoutes);
tenantRoutes.route('/', periodsRoutes);

// Modul operasional toko ditambahkan pada tahap implementasi berikutnya.
