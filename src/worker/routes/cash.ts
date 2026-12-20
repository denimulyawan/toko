import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, TenantAccess } from '../types';
import { requireStoreAccess } from '../lib/auth';
import { auditStatement } from '../lib/audit';
import { uuid } from '../lib/crypto';
import { all, isUniqueConstraintError, nowIso, one } from '../lib/db';
import { AppError, ok, readJson } from '../lib/http';
import { getOpenShift, getOrCreateDefaultAccount } from '../lib/cash';
import { MAX_PRICE } from '../../shared/domain';

function auditType(access: TenantAccess): 'user' | 'platform' {
  return access.platformMode ? 'platform' : 'user';
}
function requirePermission(access: TenantAccess, code: string) {
  if (!access.permissions.has(code)) throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki izin untuk tindakan ini.');
}

type ShiftRow = {
  id: string;
  store_id: string;
  cashier_id: string;
  cashier_name: string;
  opening_balance: number;
  opened_at: string;
  closed_at: string | null;
  counted_balance: number | null;
  system_balance: number | null;
  difference: number | null;
  close_note: string | null;
  status: 'open' | 'closed';
};

function mapShift(row: ShiftRow) {
  return {
    id: row.id,
    storeId: row.store_id,
    cashierId: row.cashier_id,
    cashierName: row.cashier_name,
    openingBalance: row.opening_balance,
    openedAt: row.opened_at,
    closedAt: row.closed_at,
    countedBalance: row.counted_balance,
    systemBalance: row.system_balance,
    difference: row.difference,
    closeNote: row.close_note,
    status: row.status,
  };
}

async function systemCash(db: D1Database, shiftId: string): Promise<number> {
  const row = await one<{ total: number }>(
    db,
    `SELECT COALESCE(SUM(CASE WHEN direction = 'in' THEN amount ELSE -amount END), 0) AS total
       FROM cash_movements WHERE shift_id = ? AND COALESCE(ref_type, '') <> 'shift_close'`,
    shiftId,
  );
  return row?.total ?? 0;
}

export const cashRoutes = new Hono<AppEnv>();

cashRoutes.get('/stores/:storeId/cash', async (c) => {
  const access = c.get('tenantAccess');
  requirePermission(access, 'store.cash.view');
  const store = await requireStoreAccess(access, c.req.param('storeId'));
  await getOrCreateDefaultAccount(access.db, store.id, 'cash');
  await getOrCreateDefaultAccount(access.db, store.id, 'bank');
  const accounts = await all<{ id: string; name: string; kind: 'cash' | 'bank'; balance: number }>(
    access.db,
    `SELECT a.id, a.name, a.kind,
            COALESCE((SELECT SUM(CASE WHEN m.direction = 'in' THEN m.amount ELSE -m.amount END) FROM cash_movements m WHERE m.account_id = a.id), 0) AS balance
       FROM cash_accounts a WHERE a.store_id = ? AND a.is_active = 1 ORDER BY a.kind DESC, a.created_at, a.id`,
    store.id,
  );
  const open = await one<ShiftRow>(access.db, "SELECT * FROM cash_shifts WHERE store_id = ? AND status = 'open' LIMIT 1", store.id);
  const openShift = open ? { ...mapShift(open), systemBalance: await systemCash(access.db, open.id) } : null;
  const movements = await all<{
    id: string; account_name: string; direction: 'in' | 'out'; amount: number; category: string; note: string | null;
    created_by_name: string; created_at: string; shift_id: string | null; ref_type: string | null;
  }>(
    access.db,
    `SELECT m.id, a.name AS account_name, m.direction, m.amount, m.category, m.note, m.created_by_name, m.created_at, m.shift_id, m.ref_type
       FROM cash_movements m JOIN cash_accounts a ON a.id = m.account_id
      WHERE m.store_id = ? ORDER BY m.created_at DESC, m.id DESC LIMIT 100`,
    store.id,
  );
  const recentShifts = await all<ShiftRow>(access.db, 'SELECT * FROM cash_shifts WHERE store_id = ? ORDER BY opened_at DESC LIMIT 20', store.id);
  return ok(c, {
    accounts: accounts.map((row) => ({ id: row.id, name: row.name, kind: row.kind, balance: row.balance })),
    openShift,
    movements: movements.map((row) => ({
      id: row.id, accountName: row.account_name, direction: row.direction, amount: row.amount, category: row.category, note: row.note,
      createdByName: row.created_by_name, createdAt: row.created_at, shiftId: row.shift_id, refType: row.ref_type,
    })),
    recentShifts: recentShifts.map(mapShift),
  });
});

const openShiftSchema = z.object({
  idempotencyKey: z.string().trim().min(8).max(120),
  openingBalance: z.number().int('Saldo awal harus bilangan bulat Rupiah.').min(0).max(MAX_PRICE),
  note: z.string().trim().max(300).nullable().optional(),
});

cashRoutes.post('/stores/:storeId/cash/shifts/open', async (c) => {
  const access = c.get('tenantAccess');
  requirePermission(access, 'store.cash.shift');
  const store = await requireStoreAccess(access, c.req.param('storeId'));
  const body = await readJson(c, openShiftSchema);
  const existingKey = await one<ShiftRow>(access.db, 'SELECT * FROM cash_shifts WHERE idempotency_key = ?', body.idempotencyKey);
  if (existingKey) {
    if (existingKey.store_id === store.id) return ok(c, { shift: mapShift(existingKey), idempotent: true });
    throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'Kunci idempotensi sudah dipakai shift lain.');
  }
  const open = await getOpenShift(access.db, store.id);
  if (open) throw new AppError(409, 'SHIFT_OPEN_EXISTS', 'Masih ada shift terbuka di toko ini. Tutup terlebih dahulu.');
  const account = await getOrCreateDefaultAccount(access.db, store.id, 'cash');
  const shiftId = uuid();
  const now = nowIso();
  const statements: D1PreparedStatement[] = [
    access.db
      .prepare('INSERT INTO cash_shifts (id, store_id, cashier_id, cashier_name, opening_balance, opened_at, status, idempotency_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, \'open\', ?, ?, ?)')
      .bind(shiftId, store.id, access.user.id, access.user.name, body.openingBalance, now, body.idempotencyKey, now, now),
  ];
  if (body.openingBalance > 0) {
    statements.push(
      access.db
        .prepare(`INSERT INTO cash_movements (id, store_id, account_id, shift_id, direction, amount, category, note, ref_type, ref_id, created_by, created_by_name, created_at)
                  VALUES (?, ?, ?, ?, 'in', ?, 'Saldo awal shift', ?, 'shift_open', ?, ?, ?, ?)`)
        .bind(uuid(), store.id, account.id, shiftId, body.openingBalance, body.note?.trim() || null, shiftId, access.user.id, access.user.name, now),
    );
  }
  statements.push(
    auditStatement(access.db, {
      actorType: auditType(access), actorId: access.user.id, actorName: access.user.name,
      action: 'cash.shift_opened', entityType: 'cash_shift', entityId: shiftId, storeId: store.id,
      detail: { openingBalance: body.openingBalance, note: body.note ?? null },
    }),
  );
  try { await access.db.batch(statements); }
  catch (error) {
    if (isUniqueConstraintError(error)) throw new AppError(409, 'SHIFT_OPEN_EXISTS', 'Masih ada shift terbuka di toko ini. Tutup terlebih dahulu.');
    throw error;
  }
  const opened = await one<ShiftRow>(access.db, 'SELECT * FROM cash_shifts WHERE id = ?', shiftId);
  return ok(c, { shift: opened ? mapShift(opened) : null }, 201);
});

const closeShiftSchema = z.object({
  countedBalance: z.number().int('Kas fisik harus bilangan bulat Rupiah.').min(0).max(MAX_PRICE),
  note: z.string().trim().max(500).nullable().optional(),
});

cashRoutes.post('/stores/:storeId/cash/shifts/:shiftId/close', async (c) => {
  const access = c.get('tenantAccess');
  requirePermission(access, 'store.cash.shift');
  const store = await requireStoreAccess(access, c.req.param('storeId'));
  const shiftId = c.req.param('shiftId');
  const body = await readJson(c, closeShiftSchema);
  const shift = await one<ShiftRow>(access.db, 'SELECT * FROM cash_shifts WHERE id = ? AND store_id = ?', shiftId, store.id);
  if (!shift) throw new AppError(404, 'SHIFT_NOT_FOUND', 'Shift tidak ditemukan di toko ini.');
  if (shift.status !== 'open') throw new AppError(409, 'SHIFT_ALREADY_CLOSED', 'Shift ini sudah ditutup.');
  const systemBalance = await systemCash(access.db, shiftId);
  const difference = body.countedBalance - systemBalance;
  const note = body.note?.trim() || null;
  if (difference !== 0 && (!note || note.length < 3)) throw new AppError(400, 'NOTE_REQUIRED', 'Selisih kas wajib diberi alasan minimal 3 karakter.');
  const now = nowIso();
  const statements: D1PreparedStatement[] = [
    access.db
      .prepare("UPDATE cash_shifts SET status = 'closed', closed_at = ?, counted_balance = ?, system_balance = ?, difference = ?, close_note = ?, updated_at = ? WHERE id = ?")
      .bind(now, body.countedBalance, systemBalance, difference, note, now, shiftId),
  ];
  if (difference !== 0) {
    const account = await getOrCreateDefaultAccount(access.db, store.id, 'cash');
    statements.push(
      access.db
        .prepare(`INSERT INTO cash_movements (id, store_id, account_id, shift_id, direction, amount, category, note, ref_type, ref_id, created_by, created_by_name, created_at)
                  VALUES (?, ?, ?, ?, ?, ?, 'Selisih kas shift', ?, 'shift_close', ?, ?, ?, ?)`)
        .bind(uuid(), store.id, account.id, shiftId, difference > 0 ? 'in' : 'out', Math.abs(difference), note, shiftId, access.user.id, access.user.name, now),
    );
  }
  statements.push(
    auditStatement(access.db, {
      actorType: auditType(access), actorId: access.user.id, actorName: access.user.name,
      action: 'cash.shift_closed', entityType: 'cash_shift', entityId: shiftId, storeId: store.id,
      detail: { systemBalance, countedBalance: body.countedBalance, difference, note },
    }),
  );
  await access.db.batch(statements);
  const updated = await one<ShiftRow>(access.db, 'SELECT * FROM cash_shifts WHERE id = ?', shiftId);
  return ok(c, { shift: updated ? mapShift(updated) : null });
});

const movementSchema = z.object({
  accountId: z.string().min(1).max(100),
  direction: z.enum(['in', 'out']),
  amount: z.number().int('Nominal harus bilangan bulat Rupiah.').positive('Nominal harus lebih dari nol.').max(MAX_PRICE),
  category: z.string().trim().min(2, 'Kategori wajib diisi.').max(60),
  note: z.string().trim().min(2, 'Catatan wajib diisi.').max(300),
});

cashRoutes.post('/stores/:storeId/cash/movements', async (c) => {
  const access = c.get('tenantAccess');
  requirePermission(access, 'store.cash.manage');
  const store = await requireStoreAccess(access, c.req.param('storeId'));
  const body = await readJson(c, movementSchema);
  const account = await one<{ id: string; kind: 'cash' | 'bank'; is_active: number }>(access.db, 'SELECT id, kind, is_active FROM cash_accounts WHERE id = ? AND store_id = ?', body.accountId, store.id);
  if (!account || account.is_active !== 1) throw new AppError(400, 'ACCOUNT_INVALID', 'Akun kas/bank tidak ditemukan atau tidak aktif.');
  const shift = account.kind === 'cash' ? await getOpenShift(access.db, store.id) : null;
  const movementId = uuid();
  const now = nowIso();
  await access.db.batch([
    access.db
      .prepare(`INSERT INTO cash_movements (id, store_id, account_id, shift_id, direction, amount, category, note, ref_type, ref_id, created_by, created_by_name, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?, ?)`)
      .bind(movementId, store.id, account.id, shift?.id ?? null, body.direction, body.amount, body.category, body.note, movementId, access.user.id, access.user.name, now),
    auditStatement(access.db, {
      actorType: auditType(access), actorId: access.user.id, actorName: access.user.name,
      action: 'cash.movement_created', entityType: 'cash_movement', entityId: movementId, storeId: store.id,
      detail: { accountId: account.id, direction: body.direction, amount: body.amount, category: body.category, note: body.note },
    }),
  ]);
  return ok(c, { movementId }, 201);
});
