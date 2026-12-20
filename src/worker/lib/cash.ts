import { uuid } from './crypto';
import { nowIso, one } from './db';

export type CashAccountKind = 'cash' | 'bank';
export type CashAccountRow = {
  id: string;
  store_id: string;
  name: string;
  kind: CashAccountKind;
  is_active: number;
};

export async function getOrCreateDefaultAccount(db: D1Database, storeId: string, kind: CashAccountKind): Promise<CashAccountRow> {
  const existing = await one<CashAccountRow>(db, 'SELECT * FROM cash_accounts WHERE store_id = ? AND kind = ? AND is_active = 1 ORDER BY created_at, id LIMIT 1', storeId, kind);
  if (existing) return existing;
  const id = uuid();
  const now = nowIso();
  const name = kind === 'cash' ? 'Kas Toko' : 'Bank Toko';
  await db.prepare('INSERT INTO cash_accounts (id, store_id, name, kind, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)').bind(id, storeId, name, kind, now, now).run();
  return { id, store_id: storeId, name, kind, is_active: 1 };
}

export async function getOpenShift(db: D1Database, storeId: string): Promise<{ id: string } | null> {
  return one<{ id: string }>(db, "SELECT id FROM cash_shifts WHERE store_id = ? AND status = 'open' ORDER BY opened_at DESC LIMIT 1", storeId);
}

export type CashMovementInput = {
  storeId: string;
  accountId: string;
  shiftId?: string | null;
  direction: 'in' | 'out';
  amount: number;
  category: string;
  note?: string | null;
  refType?: string | null;
  refId?: string | null;
  createdBy: string;
  createdByName: string;
};

export function cashMovementStatement(db: D1Database, entry: CashMovementInput): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO cash_movements (id, store_id, account_id, shift_id, direction, amount, category, note, ref_type, ref_id, created_by, created_by_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      uuid(),
      entry.storeId,
      entry.accountId,
      entry.shiftId ?? null,
      entry.direction,
      entry.amount,
      entry.category,
      entry.note ?? null,
      entry.refType ?? null,
      entry.refId ?? null,
      entry.createdBy,
      entry.createdByName,
      nowIso(),
    );
}
