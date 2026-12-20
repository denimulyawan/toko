import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, TenantAccess } from '../types';
import { requireStoreAccess } from '../lib/auth';
import { auditStatement } from '../lib/audit';
import { uuid } from '../lib/crypto';
import { all, isUniqueConstraintError, nowIso, one } from '../lib/db';
import { AppError, ok, readJson } from '../lib/http';
import { MAX_QTY_MILLI, calculateLine, jakartaDateString } from '../../shared/domain';

function auditType(access: TenantAccess): 'user' | 'platform' {
  return access.platformMode ? 'platform' : 'user';
}

type PurchaseForReturn = { id: string; purchase_no: string; store_id: string; supplier_id: string; received_total: number; returned_total: number; paid_amount: number };
type PurchaseItemForReturn = {
  id: string;
  purchase_id: string;
  product_id: string;
  product_unit_id: string;
  product_name: string;
  unit_name: string;
  conversion_factor_milli: number;
  qty_milli: number;
  qty_received_milli: number;
  unit_cost: number;
  line_total: number;
};

export const purchaseReturnsRoutes = new Hono<AppEnv>();

const returnSchema = z.object({
  idempotencyKey: z.string().trim().min(8).max(120),
  reason: z.string().trim().min(3, 'Alasan retur pembelian wajib diisi.').max(500),
  items: z.array(z.object({ purchaseItemId: z.string().min(1).max(100), qtyMilli: z.number().int().positive('Jumlah retur harus lebih dari nol.').max(MAX_QTY_MILLI) })).min(1, 'Pilih minimal satu barang untuk diretur.').max(100),
});

purchaseReturnsRoutes.post('/stores/:storeId/purchases/:purchaseId/returns', async (c) => {
  const access = c.get('tenantAccess');
  if (!access.permissions.has('store.purchases.return')) throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki izin mencatat retur pembelian.');
  const store = await requireStoreAccess(access, c.req.param('storeId'));
  const purchaseId = c.req.param('purchaseId');
  const body = await readJson(c, returnSchema);
  const existing = await one<{ id: string; purchase_id: string }>(access.db, 'SELECT id, purchase_id FROM purchase_returns WHERE idempotency_key = ?', body.idempotencyKey);
  if (existing) {
    if (existing.purchase_id === purchaseId) return ok(c, { returnId: existing.id, idempotent: true });
    throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'Kunci idempotensi sudah dipakai retur pembelian lain.');
  }
  const purchase = await one<PurchaseForReturn>(access.db, 'SELECT id, purchase_no, store_id, supplier_id, received_total, returned_total, paid_amount FROM purchases WHERE id = ?', purchaseId);
  if (!purchase || purchase.store_id !== store.id) throw new AppError(404, 'PURCHASE_NOT_FOUND', 'Pembelian tidak ditemukan di toko ini.');
  if (new Set(body.items.map((line) => line.purchaseItemId)).size !== body.items.length) throw new AppError(400, 'DUPLICATE_ITEM', 'Baris retur yang sama muncul lebih dari sekali.');
  const items = await all<PurchaseItemForReturn>(access.db, 'SELECT * FROM purchase_items WHERE purchase_id = ?', purchaseId);
  const byId = new Map(items.map((item) => [item.id, item]));
  const lines: { item: PurchaseItemForReturn; qtyMilli: number; qtyBaseMilli: number; lineTotal: number }[] = [];
  let total = 0;
  for (const line of body.items) {
    const item = byId.get(line.purchaseItemId);
    if (!item) throw new AppError(400, 'ITEM_INVALID', 'Baris retur bukan milik pembelian ini.');
    const returned = await one<{ qty: number }>(access.db, 'SELECT COALESCE(SUM(qty_milli), 0) AS qty FROM purchase_return_items WHERE purchase_item_id = ?', item.id);
    const availableToReturn = item.qty_received_milli - (returned?.qty ?? 0);
    if (line.qtyMilli > availableToReturn) throw new AppError(400, 'RETURN_EXCEEDS_RECEIVED', `Jumlah retur ${item.product_name} melebihi barang yang diterima dan belum diretur (${availableToReturn / 1000}).`);
    let calc;
    try { calc = calculateLine(line.qtyMilli, item.conversion_factor_milli, item.unit_cost); }
    catch (error) { throw new AppError(400, 'RETURN_ITEM_INVALID', error instanceof Error ? error.message : 'Baris retur tidak valid.'); }
    const stock = await one<{ qty_milli: number }>(access.db, 'SELECT qty_milli FROM store_stocks WHERE store_id = ? AND product_id = ?', store.id, item.product_id);
    const stockQty = stock?.qty_milli ?? 0;
    if (qtyBaseFor(calc.qtyBaseMilli, lines, item.product_id) > stockQty) {
      throw new AppError(409, 'STOCK_NOT_ENOUGH_FOR_RETURN', `Stok ${item.product_name} di ${store.name} tidak cukup untuk diretur ke pemasok karena sebagian sudah terjual. Tersedia ${stockQty / 1000}.`);
    }
    total += calc.lineTotal;
    lines.push({ item, qtyMilli: line.qtyMilli, qtyBaseMilli: calc.qtyBaseMilli, lineTotal: calc.lineTotal });
  }
  const remainingBefore = Math.max(0, purchase.received_total - purchase.returned_total - purchase.paid_amount);
  const supplierCreditAmount = Math.max(0, total - remainingBefore);
  const period = jakartaDateString();
  const counter = await access.db
    .prepare(`INSERT INTO document_counters (store_id, doc_type, period, last_value) VALUES (?, 'purchase_return', ?, 1)
              ON CONFLICT(store_id, doc_type, period) DO UPDATE SET last_value = last_value + 1
              RETURNING last_value`)
    .bind(store.id, period)
    .first<{ last_value: number }>();
  if (!counter) throw new AppError(500, 'NUMBER_FAILED', 'Nomor retur pembelian gagal dibuat. Silakan coba lagi.');
  const returnNo = `RP-${store.code}-${period}-${String(counter.last_value).padStart(4, '0')}`;
  const returnId = uuid();
  const now = nowIso();
  const statements: D1PreparedStatement[] = [
    access.db
      .prepare('INSERT INTO purchase_returns (id, return_no, idempotency_key, purchase_id, store_id, supplier_id, return_date, reason, total, supplier_credit_amount, created_by, created_by_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(returnId, returnNo, body.idempotencyKey, purchase.id, store.id, purchase.supplier_id, period, body.reason, total, supplierCreditAmount, access.user.id, access.user.name, now),
  ];
  for (const line of lines) {
    statements.push(
      access.db
        .prepare('INSERT INTO purchase_return_items (id, return_id, purchase_item_id, product_id, product_unit_id, product_name, unit_name, qty_milli, qty_base_milli, unit_cost, line_total, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(uuid(), returnId, line.item.id, line.item.product_id, line.item.product_unit_id, line.item.product_name, line.item.unit_name, line.qtyMilli, line.qtyBaseMilli, line.item.unit_cost, line.lineTotal, now),
      access.db
        .prepare(`INSERT INTO stock_movements (id, store_id, product_id, qty_milli, movement_type, ref_type, ref_id, note, allow_negative, created_by, created_at)
                  VALUES (?, ?, ?, ?, 'purchase_return', 'purchase_return', ?, ?, 0, ?, ?)`)
        .bind(uuid(), store.id, line.item.product_id, -line.qtyBaseMilli, returnId, `Retur pembelian ${returnNo}`, access.user.id, now),
    );
  }
  statements.push(
    access.db.prepare('UPDATE purchases SET returned_total = returned_total + ?, updated_at = ? WHERE id = ?').bind(total, now, purchase.id),
    auditStatement(access.db, {
      actorType: auditType(access), actorId: access.user.id, actorName: access.user.name,
      action: 'purchase.returned', entityType: 'purchase', entityId: purchase.id, storeId: store.id,
      detail: { returnNo, purchaseNo: purchase.purchase_no, total, supplierCreditAmount, reason: body.reason },
    }),
  );
  try { await access.db.batch(statements); }
  catch (error) {
    if (isUniqueConstraintError(error)) {
      const raced = await one<{ id: string; purchase_id: string }>(access.db, 'SELECT id, purchase_id FROM purchase_returns WHERE idempotency_key = ?', body.idempotencyKey);
      if (raced && raced.purchase_id === purchase.id) return ok(c, { returnId: raced.id, idempotent: true });
      throw new AppError(409, 'RETURN_CONFLICT', 'Retur pembelian bentrok dengan data lain. Muat ulang lalu coba lagi.');
    }
    const message = error instanceof Error ? error.message : String(error);
    if (/STOCK_NEGATIVE/.test(message)) throw new AppError(409, 'STOCK_NOT_ENOUGH_FOR_RETURN', 'Stok tidak cukup untuk retur ke pemasok.');
    throw error;
  }
  return ok(c, { returnId, idempotent: false }, 201);
});

function qtyBaseFor(newQtyBase: number, lines: { item: PurchaseItemForReturn; qtyBaseMilli: number }[], productId: string): number {
  return lines.filter((line) => line.item.product_id === productId).reduce((sum, line) => sum + line.qtyBaseMilli, 0) + newQtyBase;
}
