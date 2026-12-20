import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, TenantAccess } from '../types';
import { requireStoreAccess } from '../lib/auth';
import { auditStatement } from '../lib/audit';
import { cashMovementStatement, getOpenShift, getOrCreateDefaultAccount } from '../lib/cash';
import { uuid } from '../lib/crypto';
import { all, isUniqueConstraintError, nowIso, one } from '../lib/db';
import { AppError, ok, readJson } from '../lib/http';
import { MAX_PRICE, MAX_QTY_MILLI, calculateLine, jakartaDateString, roundHalfUpDiv } from '../../shared/domain';

function auditType(access: TenantAccess): 'user' | 'platform' {
  return access.platformMode ? 'platform' : 'user';
}
function requirePermission(access: TenantAccess, code: string) {
  if (!access.permissions.has(code)) throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki izin untuk tindakan ini.');
}

type SaleForReturn = {
  id: string;
  invoice_no: string;
  store_id: string;
  customer_id: string | null;
  sale_type: 'cash' | 'credit';
  total: number;
  paid_amount: number;
  returned_total: number;
  discount: number;
  status: 'posted' | 'voided';
};
type SaleItemForReturn = {
  id: string;
  sale_id: string;
  product_id: string;
  product_unit_id: string;
  product_name: string;
  sku: string;
  unit_name: string;
  base_unit: string | null;
  conversion_factor_milli: number;
  qty_milli: number;
  qty_base_milli: number;
  unit_price: number;
  line_total: number;
  unit_cost_milli: number;
  cogs_total: number;
  item_type: 'goods' | 'service';
};
type ReturnRow = {
  id: string;
  return_no: string;
  sale_id: string;
  store_id: string;
  customer_id: string | null;
  return_date: string;
  reason: string;
  total: number;
  refund_amount: number;
  customer_credit_amount: number;
  created_by: string;
  created_by_name: string;
  created_at: string;
};
type ReturnItemRow = {
  id: string;
  return_id: string;
  sale_item_id: string;
  product_id: string;
  product_unit_id: string;
  product_name: string;
  unit_name: string;
  qty_milli: number;
  qty_base_milli: number;
  unit_price: number;
  line_total: number;
  restock: number;
  created_at: string;
};

async function loadReturn(db: D1Database, id: string) {
  const row = await one<ReturnRow>(db, 'SELECT * FROM sale_returns WHERE id = ?', id);
  if (!row) return null;
  const items = await all<ReturnItemRow>(db, 'SELECT * FROM sale_return_items WHERE return_id = ? ORDER BY rowid', id);
  return {
    id: row.id,
    returnNo: row.return_no,
    saleId: row.sale_id,
    storeId: row.store_id,
    customerId: row.customer_id,
    returnDate: row.return_date,
    reason: row.reason,
    total: row.total,
    refundAmount: row.refund_amount,
    customerCreditAmount: row.customer_credit_amount,
    createdByName: row.created_by_name,
    createdAt: row.created_at,
    items: items.map((item) => ({
      id: item.id,
      saleItemId: item.sale_item_id,
      productId: item.product_id,
      productUnitId: item.product_unit_id,
      productName: item.product_name,
      unitName: item.unit_name,
      qtyMilli: item.qty_milli,
      qtyBaseMilli: item.qty_base_milli,
      unitPrice: item.unit_price,
      lineTotal: item.line_total,
      restock: item.restock === 1,
    })),
  };
}

function weightedAverageCost(oldQtyMilli: number, oldAvgCostMilli: number, addedQtyMilli: number, addedCostRupiah: number): number {
  if (addedQtyMilli <= 0) return oldAvgCostMilli;
  const oldQty = Math.max(0, oldQtyMilli);
  const totalQty = oldQty + addedQtyMilli;
  if (totalQty <= 0) return oldAvgCostMilli;
  const oldCost = BigInt(oldQty) * BigInt(oldAvgCostMilli);
  const addedCost = BigInt(addedCostRupiah) * 1_000_000n;
  return Number(roundHalfUpDiv(oldCost + addedCost, BigInt(totalQty)));
}

export const returnsRoutes = new Hono<AppEnv>();

const returnSchema = z.object({
  idempotencyKey: z.string().trim().min(8).max(120),
  reason: z.string().trim().min(3, 'Alasan retur wajib diisi.').max(500),
  items: z.array(z.object({
    saleItemId: z.string().min(1).max(100),
    qtyMilli: z.number().int().positive('Jumlah retur harus lebih dari nol.').max(MAX_QTY_MILLI),
    restock: z.boolean().optional(),
  })).min(1, 'Pilih minimal satu barang yang diretur.').max(100),
});

returnsRoutes.post('/stores/:storeId/sales/:saleId/returns', async (c) => {
  const access = c.get('tenantAccess');
  requirePermission(access, 'store.sales.return');
  const store = await requireStoreAccess(access, c.req.param('storeId'));
  const saleId = c.req.param('saleId');
  const body = await readJson(c, returnSchema);
  const existing = await one<{ id: string; sale_id: string }>(access.db, 'SELECT id, sale_id FROM sale_returns WHERE idempotency_key = ?', body.idempotencyKey);
  if (existing) {
    if (existing.sale_id === saleId) return ok(c, { return: await loadReturn(access.db, existing.id), idempotent: true });
    throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'Kunci idempotensi sudah dipakai retur lain.');
  }
  const sale = await one<SaleForReturn>(access.db, 'SELECT id, invoice_no, store_id, customer_id, sale_type, total, paid_amount, returned_total, discount, status FROM sales WHERE id = ?', saleId);
  if (!sale || sale.store_id !== store.id) throw new AppError(404, 'SALE_NOT_FOUND', 'Nota tidak ditemukan di toko ini.');
  if (sale.status !== 'posted') throw new AppError(409, 'SALE_NOT_RETURNABLE', 'Nota yang sudah dibatalkan tidak dapat diretur.');
  if (sale.returned_total >= sale.total) throw new AppError(409, 'SALE_FULLY_RETURNED', 'Seluruh nilai nota ini sudah diretur.');
  if (new Set(body.items.map((line) => line.saleItemId)).size !== body.items.length) throw new AppError(400, 'DUPLICATE_ITEM', 'Baris retur yang sama muncul lebih dari sekali.');
  const itemRows = await all<SaleItemForReturn>(
    access.db,
    `SELECT si.id, si.sale_id, si.product_id, si.product_unit_id, si.product_name, si.sku, si.unit_name, si.base_unit,
            si.conversion_factor_milli, si.qty_milli, si.qty_base_milli, si.unit_price, si.line_total, si.unit_cost_milli, si.cogs_total,
            p.item_type
     FROM sale_items si JOIN products p ON p.id = si.product_id WHERE si.sale_id = ?`,
    saleId,
  );
  const byId = new Map(itemRows.map((item) => [item.id, item]));
  const lines: { item: SaleItemForReturn; qtyMilli: number; qtyBaseMilli: number; lineTotal: number; restock: boolean; costRupiah: number }[] = [];
  let total = 0;
  for (const line of body.items) {
    const item = byId.get(line.saleItemId);
    if (!item) throw new AppError(400, 'ITEM_INVALID', 'Barang retur bukan bagian dari nota ini.');
    const returned = await one<{ qty: number }>(access.db, 'SELECT COALESCE(SUM(qty_milli), 0) AS qty FROM sale_return_items WHERE sale_item_id = ?', item.id);
    const available = item.qty_milli - (returned?.qty ?? 0);
    if (line.qtyMilli > available) throw new AppError(400, 'RETURN_EXCEEDS_SOLD', `Jumlah retur ${item.product_name} melebihi sisa yang dapat diretur (${available / 1000}).`);
    let calc;
    try { calc = calculateLine(line.qtyMilli, item.conversion_factor_milli, item.unit_price); }
    catch (error) { throw new AppError(400, 'RETURN_ITEM_INVALID', error instanceof Error ? error.message : 'Baris retur tidak valid.'); }
    const restock = item.item_type === 'goods' && line.restock !== false;
    const costRupiah = item.item_type === 'goods' ? Number(roundHalfUpDiv(BigInt(calc.qtyBaseMilli) * BigInt(item.unit_cost_milli), 1_000_000n)) : 0;
    const grossTotal = sale.total + sale.discount;
    const returnLineTotal = sale.discount > 0 && grossTotal > 0
      ? Number(roundHalfUpDiv(BigInt(calc.lineTotal) * BigInt(sale.total), BigInt(grossTotal)))
      : calc.lineTotal;
    total += returnLineTotal;
    lines.push({ item, qtyMilli: line.qtyMilli, qtyBaseMilli: calc.qtyBaseMilli, lineTotal: returnLineTotal, restock, costRupiah });
  }
  if (total > MAX_PRICE) throw new AppError(400, 'TOTAL_TOO_LARGE', 'Nilai retur melebihi batas yang didukung.');
  if (sale.returned_total + total > sale.total) {
    throw new AppError(409, 'RETURN_EXCEEDS_TOTAL', 'Nilai retur melebihi nilai nota.');
  }
  const remainingBefore = Math.max(0, sale.total - sale.returned_total - sale.paid_amount);
  const refundAmount = sale.sale_type === 'cash' ? total : 0;
  const customerCreditAmount = sale.sale_type === 'credit' ? Math.max(0, total - remainingBefore) : 0;
  const period = jakartaDateString();
  const counter = await access.db
    .prepare(`INSERT INTO document_counters (store_id, doc_type, period, last_value) VALUES (?, 'sale_return', ?, 1)
              ON CONFLICT(store_id, doc_type, period) DO UPDATE SET last_value = last_value + 1
              RETURNING last_value`)
    .bind(store.id, period)
    .first<{ last_value: number }>();
  if (!counter) throw new AppError(500, 'NUMBER_FAILED', 'Nomor retur gagal dibuat. Silakan coba lagi.');
  const returnNo = `RT-${store.code}-${period}-${String(counter.last_value).padStart(4, '0')}`;
  const returnId = uuid();
  const now = nowIso();
  const statements: D1PreparedStatement[] = [
    access.db
      .prepare(
        `INSERT INTO sale_returns (id, return_no, idempotency_key, sale_id, store_id, customer_id, return_date, reason, total, refund_amount, customer_credit_amount, created_by, created_by_name, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(returnId, returnNo, body.idempotencyKey, sale.id, store.id, sale.customer_id, period, body.reason, total, refundAmount, customerCreditAmount, access.user.id, access.user.name, now),
  ];
  for (const line of lines) {
    statements.push(
      access.db
        .prepare(
          `INSERT INTO sale_return_items (id, return_id, sale_item_id, product_id, product_unit_id, product_name, unit_name, qty_milli, qty_base_milli, unit_price, line_total, restock, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(uuid(), returnId, line.item.id, line.item.product_id, line.item.product_unit_id, line.item.product_name, line.item.unit_name, line.qtyMilli, line.qtyBaseMilli, line.item.unit_price, line.lineTotal, line.restock ? 1 : 0, now),
    );
    if (line.restock) {
      statements.push(
        access.db
          .prepare(`INSERT INTO stock_movements (id, store_id, product_id, qty_milli, movement_type, ref_type, ref_id, note, allow_negative, created_by, created_at)
                    VALUES (?, ?, ?, ?, 'sale_return', 'sale_return', ?, ?, 0, ?, ?)`)
          .bind(uuid(), store.id, line.item.product_id, line.qtyBaseMilli, returnId, `Retur ${returnNo}`, access.user.id, now),
      );
    }
  }
  statements.push(
    access.db.prepare('UPDATE sales SET returned_total = returned_total + ? WHERE id = ?').bind(total, sale.id),
  );
  const costByProduct = new Map<string, { qtyBaseMilli: number; cost: number }>();
  for (const line of lines) {
    if (!line.restock) continue;
    const current = costByProduct.get(line.item.product_id) ?? { qtyBaseMilli: 0, cost: 0 };
    current.qtyBaseMilli += line.qtyBaseMilli;
    current.cost += line.costRupiah;
    costByProduct.set(line.item.product_id, current);
  }
  for (const [productId, added] of costByProduct) {
    const stock = await one<{ qty_milli: number; avg_cost_milli: number }>(access.db, 'SELECT qty_milli, avg_cost_milli FROM store_stocks WHERE store_id = ? AND product_id = ?', store.id, productId);
    const nextAvg = weightedAverageCost(stock?.qty_milli ?? 0, stock?.avg_cost_milli ?? 0, added.qtyBaseMilli, added.cost);
    statements.push(access.db.prepare('UPDATE store_stocks SET avg_cost_milli = ?, updated_at = ? WHERE store_id = ? AND product_id = ?').bind(nextAvg, now, store.id, productId));
  }
  statements.push(
    auditStatement(access.db, {
      actorType: auditType(access),
      actorId: access.user.id,
      actorName: access.user.name,
      action: 'sale.returned',
      entityType: 'sale',
      entityId: sale.id,
      storeId: store.id,
      detail: { returnNo, invoiceNo: sale.invoice_no, total, refundAmount, customerCreditAmount },
    }),
  );
  if (refundAmount > 0) {
    const account = await getOrCreateDefaultAccount(access.db, store.id, 'cash');
    const shift = await getOpenShift(access.db, store.id);
    statements.push(cashMovementStatement(access.db, {
      storeId: store.id, accountId: account.id, shiftId: shift?.id ?? null, direction: 'out', amount: refundAmount,
      category: 'Retur penjualan tunai', note: `Retur ${returnNo} · ${sale.invoice_no}`,
      refType: 'sale_return', refId: returnId, createdBy: access.user.id, createdByName: access.user.name,
    }));
  }
  try { await access.db.batch(statements); }
  catch (error) {
    if (isUniqueConstraintError(error)) {
      const raced = await one<{ id: string; sale_id: string }>(access.db, 'SELECT id, sale_id FROM sale_returns WHERE idempotency_key = ?', body.idempotencyKey);
      if (raced && raced.sale_id === sale.id) return ok(c, { return: await loadReturn(access.db, raced.id), idempotent: true });
      throw new AppError(409, 'DUPLICATE_RETURN', 'Retur bentrok dengan data lain. Muat ulang lalu coba lagi.');
    }
    if (/CHECK constraint failed/i.test(error instanceof Error ? error.message : String(error))) {
      throw new AppError(409, 'RETURN_NOT_ALLOWED', 'Retur tidak dapat disimpan karena data nota sudah berubah.');
    }
    throw error;
  }
  return ok(c, { return: await loadReturn(access.db, returnId) }, 201);
});

returnsRoutes.get('/stores/:storeId/sales/:saleId/returns', async (c) => {
  const access = c.get('tenantAccess');
  requirePermission(access, 'store.sales.view');
  const store = await requireStoreAccess(access, c.req.param('storeId'));
  const saleId = c.req.param('saleId');
  const sale = await one<{ id: string; store_id: string }>(access.db, 'SELECT id, store_id FROM sales WHERE id = ?', saleId);
  if (!sale || sale.store_id !== store.id) throw new AppError(404, 'SALE_NOT_FOUND', 'Nota tidak ditemukan di toko ini.');
  const rows = await all<{ id: string }>(access.db, 'SELECT id FROM sale_returns WHERE sale_id = ? ORDER BY created_at, id', saleId);
  const returns = [];
  for (const row of rows) {
    const data = await loadReturn(access.db, row.id);
    if (data) returns.push(data);
  }
  return ok(c, { returns });
});
