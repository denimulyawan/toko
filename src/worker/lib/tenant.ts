import type { PriceLevel, TenantRole } from '../../shared/domain';
import type { TenantUser } from '../types';
import { all, one } from './db';
import { AppError } from './http';

export type BranchRow = {
  id: string;
  code: string;
  name: string;
  address: string | null;
  phone: string | null;
  is_active: number;
  created_at: string;
  updated_at: string;
};

export type ProductRow = {
  id: string;
  sku: string;
  name: string;
  category: string | null;
  base_unit: string;
  sell_unit: string;
  conversion_factor_milli: number;
  price_retail: number;
  price_wholesale: number | null;
  price_project: number | null;
  min_stock_milli: number;
  is_active: number;
  created_at: string;
  updated_at: string;
};

export type CustomerRow = {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  price_level: PriceLevel;
  credit_limit: number;
  credit_term_days: number;
  is_active: number;
  created_at: string;
  updated_at: string;
};

export function isManager(user: Pick<TenantUser, 'role'>): boolean {
  return user.role === 'owner' || user.role === 'admin';
}

export async function requireActiveBranch(db: D1Database, user: TenantUser, branchId: string): Promise<BranchRow> {
  const branch = await one<BranchRow>(db, 'SELECT * FROM branches WHERE id = ? AND is_active = 1', branchId);
  if (!branch) throw new AppError(404, 'BRANCH_NOT_FOUND', 'Cabang tidak ditemukan atau tidak aktif.');
  if (user.role === 'cashier') {
    const assigned = await one<{ ok: number }>(
      db,
      'SELECT 1 AS ok FROM user_branches WHERE user_id = ? AND branch_id = ?',
      user.id,
      branchId,
    );
    if (!assigned) throw new AppError(403, 'BRANCH_FORBIDDEN', 'Anda tidak ditugaskan di cabang ini.');
  }
  return branch;
}

export async function listAccessibleBranches(db: D1Database, user: TenantUser): Promise<BranchRow[]> {
  if (isManager(user)) {
    return all<BranchRow>(db, 'SELECT * FROM branches ORDER BY is_active DESC, name, id');
  }
  return all<BranchRow>(
    db,
    `SELECT b.* FROM branches b JOIN user_branches ub ON ub.branch_id = b.id
     WHERE ub.user_id = ? AND b.is_active = 1 ORDER BY b.name, b.id`,
    user.id,
  );
}

export async function listAccessibleBranchIds(db: D1Database, user: TenantUser): Promise<string[]> {
  const rows = await listAccessibleBranches(db, user);
  return rows.filter((b) => b.is_active === 1).map((b) => b.id);
}

/**
 * Mengembalikan potongan SQL untuk membatasi kolom branch_id pada query laporan.
 * alias harus berupa identifier tetap dari kode, bukan masukan pengguna.
 */
export async function branchScope(
  db: D1Database,
  user: TenantUser,
  alias: string,
  requestedBranchId?: string | null,
): Promise<{ sql: string; params: unknown[] }> {
  if (requestedBranchId) {
    await requireActiveBranch(db, user, requestedBranchId);
    return { sql: ` AND ${alias}.branch_id = ?`, params: [requestedBranchId] };
  }
  if (user.role === 'cashier') {
    return {
      sql: ` AND ${alias}.branch_id IN (
        SELECT ub.branch_id FROM user_branches ub JOIN branches b ON b.id = ub.branch_id
        WHERE ub.user_id = ? AND b.is_active = 1
      )`,
      params: [user.id],
    };
  }
  return { sql: '', params: [] };
}

export function roleLabel(role: TenantRole): string {
  if (role === 'owner') return 'Pemilik Toko';
  if (role === 'admin') return 'Admin';
  return 'Kasir';
}

export function publicUser(row: { id: string; email: string; name: string; role: TenantRole; is_active: number }) {
  return { id: row.id, email: row.email, name: row.name, role: row.role, isActive: row.is_active === 1 };
}
