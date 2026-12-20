import type { TenantAccess, TenantProfileRow, TenantUserRow, StoreRow } from '../types';
import { all, one, placeholders } from './db';
import { parsePermissions } from './auth';

export type ProfileData = {
  profile: TenantProfileRow;
  permissions: string[];
  storeIds: 'all' | Set<string>;
};

export async function profileStoreIds(db: D1Database, profileId: string, allStores: number): Promise<'all' | Set<string>> {
  if (allStores === 1) return 'all';
  const rows = await all<{ store_id: string }>(db, 'SELECT store_id FROM profile_stores WHERE profile_id = ?', profileId);
  return new Set(rows.map((row) => row.store_id));
}

export async function loadProfileData(db: D1Database, profileId: string): Promise<ProfileData | null> {
  const profile = await one<TenantProfileRow>(db, 'SELECT * FROM profiles WHERE id = ?', profileId);
  if (!profile) return null;
  const permissions = parsePermissions(profile.permissions_json);
  const storeIds = await profileStoreIds(db, profile.id, profile.all_stores);
  return { profile, permissions, storeIds };
}

export function actorCanCover(
  access: TenantAccess,
  permissions: readonly string[],
  storeIds: 'all' | ReadonlySet<string>,
): boolean {
  const actorPermissions = access.permissions;
  if ([...new Set(permissions)].some((code) => !actorPermissions.has(code))) return false;
  if (access.storeIds === 'all') return true;
  if (storeIds === 'all') return false;
  for (const storeId of storeIds) {
    if (!access.storeIds.has(storeId)) return false;
  }
  return true;
}

export function actorCoversProfile(access: TenantAccess, profile: ProfileData): boolean {
  return actorCanCover(access, profile.permissions, profile.storeIds);
}

export async function validateStoreIdsExist(db: D1Database, storeIds: readonly string[]): Promise<string[]> {
  const unique = [...new Set(storeIds)];
  if (unique.length === 0) return [];
  const rows = await all<{ id: string }>(db, `SELECT id FROM stores WHERE id IN (${placeholders(unique.length)})`, ...unique);
  const existing = new Set(rows.map((row) => row.id));
  return unique.filter((id) => !existing.has(id));
}

export async function getUserWithProfile(
  db: D1Database,
  userId: string,
): Promise<{ user: TenantUserRow; profile: ProfileData } | null> {
  const user = await one<TenantUserRow>(db, 'SELECT * FROM users WHERE id = ?', userId);
  if (!user) return null;
  const profile = await loadProfileData(db, user.profile_id);
  if (!profile) return null;
  return { user, profile };
}

export async function activeStoreRows(access: TenantAccess): Promise<StoreRow[]> {
  if (access.storeIds === 'all') {
    return all<StoreRow>(access.db, 'SELECT * FROM stores ORDER BY name, id');
  }
  const ids = [...access.storeIds];
  if (ids.length === 0) return [];
  return all<StoreRow>(access.db, `SELECT * FROM stores WHERE id IN (${placeholders(ids.length)}) ORDER BY name, id`, ...ids);
}
