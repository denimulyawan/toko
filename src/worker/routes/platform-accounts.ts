import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { AppEnv, PlatformProfileRow, PlatformUserRow } from '../types';
import { requirePlatformPermission } from '../lib/auth';
import { writePlatformAudit } from '../lib/audit';
import { uuid } from '../lib/crypto';
import { all, isUniqueConstraintError, nowIso, one, run } from '../lib/db';
import { sendAppEmail } from '../lib/email';
import { AppError, ok, readJson } from '../lib/http';
import { buildActivationUrl, issueAuthToken } from '../lib/tokens';
import { PLATFORM_PERMISSION_CODES, isPermissionSubset, unknownPermissions } from '../../shared/permissions';
import { normalizeEmail } from '../../shared/domain';

function originOf(c: Context): string {
  return c.env.APP_BASE_URL?.replace(/\/$/, '') || new URL(c.req.url).origin;
}
function parsePermissions(json: string): string[] {
  try {
    const value = JSON.parse(json);
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
  } catch { return []; }
}
function serializeProfile(row: PlatformProfileRow & { account_count?: number }) {
  return { id: row.id, name: row.name, permissions: parsePermissions(row.permissions_json), accountCount: row.account_count ?? 0, createdAt: row.created_at, updatedAt: row.updated_at };
}
function serializeAccount(row: PlatformUserRow & { profile_name?: string | null }) {
  return {
    id: row.id, name: row.name, email: row.email, isCreator: row.is_creator === 1, profileId: row.profile_id,
    profileName: row.is_creator === 1 ? 'Pembuat Aplikasi (permanen)' : row.profile_name ?? null,
    isActive: row.is_active === 1, activated: row.activated_at !== null, createdAt: row.created_at,
  };
}
async function getProfile(db: D1Database, id: string): Promise<PlatformProfileRow | null> {
  return one<PlatformProfileRow>(db, 'SELECT * FROM platform_profiles WHERE id = ?', id);
}
function profilePermissions(row: PlatformProfileRow): string[] {
  return parsePermissions(row.permissions_json);
}

export const platformAccountsRoutes = new Hono<AppEnv>();

// ---------------------------------------------------------------- Profiles

platformAccountsRoutes.get('/profiles', requirePlatformPermission('platform.profiles.view'), async (c) => {
  const rows = await all<PlatformProfileRow & { account_count: number }>(
    c.env.PLATFORM_DB,
    `SELECT p.*, (SELECT COUNT(*) FROM platform_users u WHERE u.profile_id = p.id) AS account_count
       FROM platform_profiles p ORDER BY p.name, p.id`,
  );
  return ok(c, { profiles: rows.map(serializeProfile) });
});

const profileCreateSchema = z.object({
  name: z.string().trim().min(2, 'Nama profil minimal 2 karakter.').max(80),
  permissions: z.array(z.string().min(1)).min(1, 'Pilih minimal satu izin platform.').max(50),
});

function validatePlatformPermissions(codes: string[], actorPermissions: string[], isCreator: boolean): string[] {
  const unique = [...new Set(codes)];
  const unknown = unknownPermissions(unique, 'platform');
  if (unknown.length > 0) throw new AppError(400, 'UNKNOWN_PERMISSION', `Izin platform tidak dikenal: ${unknown.join(', ')}`);
  if (!isCreator && !isPermissionSubset(unique, actorPermissions)) throw new AppError(403, 'CANNOT_GRANT_PERMISSION', 'Anda tidak dapat memberikan izin platform di luar kewenangan Anda.');
  return unique;
}

platformAccountsRoutes.post('/profiles', requirePlatformPermission('platform.profiles.manage'), async (c) => {
  const access = c.get('platformAccess');
  const body = await readJson(c, profileCreateSchema);
  const permissions = validatePlatformPermissions(body.permissions, [...access.permissions], access.isCreator);
  const id = uuid();
  const now = nowIso();
  try {
    await run(c.env.PLATFORM_DB, 'INSERT INTO platform_profiles (id, name, permissions_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', id, body.name, JSON.stringify(permissions), now, now);
  } catch (error) {
    if (isUniqueConstraintError(error)) throw new AppError(409, 'PROFILE_NAME_TAKEN', 'Nama profil platform sudah dipakai.');
    throw error;
  }
  await writePlatformAudit(c.env.PLATFORM_DB, { actorId: access.user.id, actorName: access.user.name, action: 'platform.profile_created', entityType: 'platform_profile', entityId: id, detail: { name: body.name, permissions } });
  const row = await getProfile(c.env.PLATFORM_DB, id);
  return ok(c, { profile: row ? serializeProfile(row) : null }, 201);
});

const profilePatchSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  permissions: z.array(z.string().min(1)).min(1).max(50).optional(),
}).refine((value) => value.name !== undefined || value.permissions !== undefined, 'Tidak ada perubahan yang dikirim.');

platformAccountsRoutes.patch('/profiles/:id', requirePlatformPermission('platform.profiles.manage'), async (c) => {
  const access = c.get('platformAccess');
  const id = c.req.param('id');
  const existing = await getProfile(c.env.PLATFORM_DB, id);
  if (!existing) throw new AppError(404, 'PROFILE_NOT_FOUND', 'Profil platform tidak ditemukan.');
  if (access.user.profile_id === id) throw new AppError(403, 'CANNOT_EDIT_SELF_PROFILE', 'Anda tidak dapat mengubah profil platform yang sedang Anda pakai sendiri.');
  if (!access.isCreator && !isPermissionSubset(profilePermissions(existing), [...access.permissions])) throw new AppError(403, 'CANNOT_MANAGE_PROFILE', 'Profil ini memiliki izin yang lebih tinggi dari kewenangan Anda.');
  const body = await readJson(c, profilePatchSchema);
  const permissions = body.permissions === undefined ? undefined : validatePlatformPermissions(body.permissions, [...access.permissions], access.isCreator);
  try {
    await run(
      c.env.PLATFORM_DB,
      'UPDATE platform_profiles SET name = ?, permissions_json = ?, updated_at = ? WHERE id = ?',
      body.name ?? existing.name,
      permissions === undefined ? existing.permissions_json : JSON.stringify(permissions),
      nowIso(),
      id,
    );
  } catch (error) {
    if (isUniqueConstraintError(error)) throw new AppError(409, 'PROFILE_NAME_TAKEN', 'Nama profil platform sudah dipakai.');
    throw error;
  }
  await writePlatformAudit(c.env.PLATFORM_DB, { actorId: access.user.id, actorName: access.user.name, action: 'platform.profile_updated', entityType: 'platform_profile', entityId: id, detail: { name: body.name ?? existing.name, permissions } });
  const row = await getProfile(c.env.PLATFORM_DB, id);
  return ok(c, { profile: row ? serializeProfile(row) : null });
});

platformAccountsRoutes.delete('/profiles/:id', requirePlatformPermission('platform.profiles.manage'), async (c) => {
  const access = c.get('platformAccess');
  const id = c.req.param('id');
  const existing = await getProfile(c.env.PLATFORM_DB, id);
  if (!existing) throw new AppError(404, 'PROFILE_NOT_FOUND', 'Profil platform tidak ditemukan.');
  if (access.user.profile_id === id) throw new AppError(403, 'CANNOT_DELETE_SELF_PROFILE', 'Anda tidak dapat menghapus profil platform yang sedang Anda pakai sendiri.');
  if (!access.isCreator && !isPermissionSubset(profilePermissions(existing), [...access.permissions])) throw new AppError(403, 'CANNOT_MANAGE_PROFILE', 'Profil ini memiliki izin yang lebih tinggi dari kewenangan Anda.');
  const used = await one<{ n: number }>(c.env.PLATFORM_DB, 'SELECT COUNT(*) AS n FROM platform_users WHERE profile_id = ?', id);
  if ((used?.n ?? 0) > 0) throw new AppError(409, 'PROFILE_IN_USE', 'Profil platform masih dipakai akun. Pindahkan akun terlebih dahulu.');
  await run(c.env.PLATFORM_DB, 'DELETE FROM platform_profiles WHERE id = ?', id);
  await writePlatformAudit(c.env.PLATFORM_DB, { actorId: access.user.id, actorName: access.user.name, action: 'platform.profile_deleted', entityType: 'platform_profile', entityId: id, detail: { name: existing.name } });
  return ok(c, { deleted: true });
});

// ---------------------------------------------------------------- Accounts

platformAccountsRoutes.get('/accounts', requirePlatformPermission('platform.accounts.view'), async (c) => {
  const rows = await all<PlatformUserRow & { profile_name: string | null }>(
    c.env.PLATFORM_DB,
    `SELECT u.*, p.name AS profile_name FROM platform_users u LEFT JOIN platform_profiles p ON p.id = u.profile_id ORDER BY u.is_creator DESC, u.created_at`,
  );
  return ok(c, { accounts: rows.map(serializeAccount) });
});

const accountCreateSchema = z.object({
  name: z.string().trim().min(2, 'Nama minimal 2 karakter.').max(100),
  email: z.string().trim().max(254).email('Email tidak valid.'),
  profileId: z.string().min(1).max(100),
});

platformAccountsRoutes.post('/accounts', requirePlatformPermission('platform.accounts.manage'), async (c) => {
  const access = c.get('platformAccess');
  const body = await readJson(c, accountCreateSchema);
  const email = normalizeEmail(body.email);
  const profile = await getProfile(c.env.PLATFORM_DB, body.profileId);
  if (!profile) throw new AppError(400, 'PROFILE_INVALID', 'Profil platform yang dipilih tidak ditemukan.');
  if (!access.isCreator && !isPermissionSubset(profilePermissions(profile), [...access.permissions])) throw new AppError(403, 'CANNOT_GRANT_PROFILE', 'Anda tidak dapat memberikan profil platform dengan izin di luar kewenangan Anda.');
  const existingEmail = await one<{ email: string }>(c.env.PLATFORM_DB, 'SELECT email FROM login_directory WHERE email = ?', email);
  if (existingEmail) throw new AppError(409, 'EMAIL_TAKEN', 'Email sudah dipakai akun lain.');
  const id = uuid();
  const now = nowIso();
  try {
    await c.env.PLATFORM_DB.batch([
      c.env.PLATFORM_DB.prepare('INSERT INTO platform_users (id, email, name, password_hash, is_creator, profile_id, is_active, activated_at, created_at, updated_at) VALUES (?, ?, ?, NULL, 0, ?, 1, NULL, ?, ?)').bind(id, email, body.name, profile.id, now, now),
      c.env.PLATFORM_DB.prepare("INSERT INTO login_directory (email, account_type, tenant_id, user_id, created_at) VALUES (?, 'platform', NULL, ?, ?)").bind(email, id, now),
    ]);
  } catch (error) {
    if (isUniqueConstraintError(error)) throw new AppError(409, 'EMAIL_TAKEN', 'Email sudah dipakai akun lain.');
    throw error;
  }
  let emailSent = false;
  try {
    const issued = await issueAuthToken(c.env, { accountType: 'platform', userId: id, purpose: 'activation' });
    await sendAppEmail(c.env, {
      to: email,
      subject: 'Aktivasi akun platform Toko',
      text: `Halo ${body.name},\n\nAkun platform Anda sudah dibuat. Buka tautan berikut untuk mengatur kata sandi (berlaku 7 hari):\n${buildActivationUrl(originOf(c), issued.token)}`,
    });
    emailSent = true;
  } catch (error) { console.error('Gagal membuat/mengirim email aktivasi platform', error); }
  await writePlatformAudit(c.env.PLATFORM_DB, { actorId: access.user.id, actorName: access.user.name, action: 'platform.account_created', entityType: 'platform_user', entityId: id, detail: { email, name: body.name, profileId: profile.id } });
  return ok(c, { account: { id, name: body.name, email, isCreator: false, profileId: profile.id, profileName: profile.name, isActive: true, activated: false, createdAt: now }, emailSent }, 201);
});

const accountPatchSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  profileId: z.string().min(1).max(100).optional(),
  isActive: z.boolean().optional(),
}).refine((value) => value.name !== undefined || value.profileId !== undefined || value.isActive !== undefined, 'Tidak ada perubahan yang dikirim.');

async function getPlatformAccount(db: D1Database, id: string): Promise<PlatformUserRow | null> {
  return one<PlatformUserRow>(db, 'SELECT * FROM platform_users WHERE id = ?', id);
}

platformAccountsRoutes.patch('/accounts/:id', requirePlatformPermission('platform.accounts.manage'), async (c) => {
  const access = c.get('platformAccess');
  const id = c.req.param('id');
  const target = await getPlatformAccount(c.env.PLATFORM_DB, id);
  if (!target) throw new AppError(404, 'ACCOUNT_NOT_FOUND', 'Akun platform tidak ditemukan.');
  if (id === access.user.id) throw new AppError(403, 'CANNOT_EDIT_SELF', 'Anda tidak dapat mengubah akun Anda sendiri melalui pengelolaan akun.');
  if (target.is_creator === 1) throw new AppError(403, 'CANNOT_EDIT_CREATOR', 'Akun pembuat permanen tidak dapat diubah.');
  if (!access.isCreator) {
    const targetProfile = target.profile_id ? await getProfile(c.env.PLATFORM_DB, target.profile_id) : null;
    if (targetProfile && !isPermissionSubset(profilePermissions(targetProfile), [...access.permissions])) throw new AppError(403, 'CANNOT_MANAGE_ACCOUNT', 'Akun ini memiliki izin lebih tinggi dari kewenangan Anda.');
  }
  const body = await readJson(c, accountPatchSchema);
  let nextProfile: PlatformProfileRow | null = null;
  if (body.profileId !== undefined) {
    nextProfile = await getProfile(c.env.PLATFORM_DB, body.profileId);
    if (!nextProfile) throw new AppError(400, 'PROFILE_INVALID', 'Profil platform tidak ditemukan.');
    if (!access.isCreator && !isPermissionSubset(profilePermissions(nextProfile), [...access.permissions])) throw new AppError(403, 'CANNOT_GRANT_PROFILE', 'Anda tidak dapat memberikan profil platform dengan izin di luar kewenangan Anda.');
  }
  const nextActive = body.isActive === undefined ? target.is_active : body.isActive ? 1 : 0;
  await run(
    c.env.PLATFORM_DB,
    'UPDATE platform_users SET name = ?, profile_id = ?, is_active = ?, updated_at = ? WHERE id = ?',
    body.name ?? target.name,
    body.profileId ?? target.profile_id,
    nextActive,
    nowIso(),
    id,
  );
  if (nextActive === 0) await run(c.env.PLATFORM_DB, "DELETE FROM auth_sessions WHERE account_type = 'platform' AND user_id = ?", id);
  await writePlatformAudit(c.env.PLATFORM_DB, { actorId: access.user.id, actorName: access.user.name, action: 'platform.account_updated', entityType: 'platform_user', entityId: id, detail: { name: body.name ?? target.name, profileId: body.profileId ?? target.profile_id, isActive: nextActive === 1 } });
  const updated = await getPlatformAccount(c.env.PLATFORM_DB, id);
  if (!updated) return ok(c, { account: null });
  const profileName = updated.profile_id ? (await getProfile(c.env.PLATFORM_DB, updated.profile_id))?.name ?? null : null;
  return ok(c, { account: serializeAccount({ ...updated, profile_name: profileName }) });
});

platformAccountsRoutes.delete('/accounts/:id', requirePlatformPermission('platform.accounts.manage'), async (c) => {
  const access = c.get('platformAccess');
  const id = c.req.param('id');
  const target = await getPlatformAccount(c.env.PLATFORM_DB, id);
  if (!target) throw new AppError(404, 'ACCOUNT_NOT_FOUND', 'Akun platform tidak ditemukan.');
  if (id === access.user.id) throw new AppError(403, 'CANNOT_DELETE_SELF', 'Anda tidak dapat menghapus akun Anda sendiri.');
  if (target.is_creator === 1) throw new AppError(403, 'CANNOT_DELETE_CREATOR', 'Akun pembuat permanen tidak dapat dihapus.');
  if (!access.isCreator) {
    const targetProfile = target.profile_id ? await getProfile(c.env.PLATFORM_DB, target.profile_id) : null;
    if (targetProfile && !isPermissionSubset(profilePermissions(targetProfile), [...access.permissions])) throw new AppError(403, 'CANNOT_MANAGE_ACCOUNT', 'Akun ini memiliki izin lebih tinggi dari kewenangan Anda.');
  }
  await c.env.PLATFORM_DB.batch([
    c.env.PLATFORM_DB.prepare('DELETE FROM auth_sessions WHERE account_type = ? AND user_id = ?').bind('platform', id),
    c.env.PLATFORM_DB.prepare('DELETE FROM auth_tokens WHERE account_type = ? AND user_id = ?').bind('platform', id),
    c.env.PLATFORM_DB.prepare('DELETE FROM oauth_identities WHERE account_type = ? AND user_id = ?').bind('platform', id),
    c.env.PLATFORM_DB.prepare('DELETE FROM login_directory WHERE account_type = ? AND user_id = ?').bind('platform', id),
    c.env.PLATFORM_DB.prepare('DELETE FROM platform_users WHERE id = ?').bind(id),
  ]);
  await writePlatformAudit(c.env.PLATFORM_DB, { actorId: access.user.id, actorName: access.user.name, action: 'platform.account_deleted', entityType: 'platform_user', entityId: id, detail: { email: target.email, name: target.name } });
  return ok(c, { deleted: true });
});
