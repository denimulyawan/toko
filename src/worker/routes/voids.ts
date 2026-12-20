import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, TenantAccess } from '../types';
import { requireStoreAccess } from '../lib/auth';
import { auditStatement } from '../lib/audit';
import { cashMovementStatement, getOpenShift, getOrCreateDefaultAccount } from '../lib/cash';
import { uuid } from '../lib/crypto';
import { all, isUniqueConstraintError, nowIso, one } from '../lib/db';
import { AppError, ok, readJson } from '../lib/http';
import { jakartaDateString, roundHalfUpDiv } from '../../shared/domain';
import { loadSale } from './sales';

function auditType(access: TenantAccess): 'user' | 'platform' {
  return access.platformMode ? 'platform' : 'user';
}

type SaleItemForVoid = {
  id: string;
  product_id: string;
  product_unit_id: string;
  product_name: string;
  unit_name: string;
  qty_base_milli: number;
  line_total: number;
  unit_cost_milli: number;
  cogs_total: number;
  item_type: 'goods' | 'service';
};

function weightedAverageCost(oldQtyMilli: number, oldAvgCostMilli: number, addedQtyMilli: number, addedCostRupiah: number): number {
  if (addedQtyMilli <= 0) return oldAvgCostMilli;
  const oldQty = Math.max(0, oldQtyMilli);
  const totalQty = oldQty + addedQtyMilli;
  if (totalQty <= 0) return oldAvgCostMilli;
  const oldCost = BigInt(oldQty) * BigInt(oldAvgCostMilli);
  const addedCost = BigInt(addedCostRupiah) * 1_000_000n;
  return Number(roundHalfUpDiv(oldCost + addedCost, BigInt(totalQty)));
}

export const voidsRoutes = new Hono<AppEnv>();

const voidSchema = z.object({
  idempotencyKey: z.string().trim().min(8).max(120),
  reason: z.string().trim().min(3, 'Alasan pembatalan wajib diisi.').max(500),
});

voidsRoutes.post('/stores/:storeId/sales/:saleId/void', async (c) => {
  const access = c.get('tenantAccess');
  if (!access.permissions.has('store.sales.void')) throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki izin membatalkan nota.');
  const store = await requireStoreAccess(access, c.req.param('storeId'));
  const saleId = c.req.param('saleId');
  const body = await readJson(c, voidSchema);
  const existing = await one<{ id: string; sale_id: string; store_id: string }>(access.db, 'SELECT id, sale_id, store_id FROM sale_voids WHERE idempotency_key = ?', body.idempotencyKey);
  if (existing) {
    if (existing.sale_id === saleId) return ok(c, { sale: await loadSale(access.db, saleId), idempotent: true });
    throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'Kunci idempotensi sudah dipakai pembatalan lain.');
  }
  const sale = await one<{ id: string; invoice_no: string; store_id: string; sale_type: 'cash' | 'credit'; total: number; paid_amount: number; returned_total: number; status: 'posted' | 'voided' }>(
    access.db, 'SELECT id, invoice_no, store_id, sale_type, total, paid_amount, returned_total, status FROM sales WHERE id = ?', saleId,
  );
  if (!sale || sale.store_id !== store.id) throw new AppError(404, 'SALE_NOT_FOUND', 'Nota tidak ditemukan di toko ini.');
  if (sale.status === 'voided') throw new AppError(409, 'SALE_ALREADY_VOID', 'Nota ini sudah dibatalkan.');
  const returnCount = await one<{ n: number }>(access.db, 'SELECT COUNT(*) AS n FROM sale_returns WHERE sale_id = ?', saleId);
  if ((returnCount?.n ?? 0) > 0) throw new AppError(409, 'SALE_HAS_RETURNS', 'Nota yang sudah memiliki retur tidak dapat dibatalkan. Selesaikan melalui retur.');
  const items = await all<SaleItemForVoid>(
    access.db,
    `SELECT si.id, si.product_id, si.product_unit_id, si.product_name, si.unit_name, si.qty_base_milli, si.line_total,
            si.unit_cost_milli, si.cogs_total, p.item_type
     FROM sale_items si JOIN products p ON p.id = si.product_id WHERE si.sale_id = ? ORDER BY si.rowid`,
    saleId,
  );
  const period = jakartaDateString();
  const counter = await access.db
    .prepare(`INSERT INTO document_counters (store_id, doc_type, period, last_value) VALUES (?, 'sale_void', ?, 1)
              ON CONFLICT(store_id, doc_type, period) DO UPDATE SET last_value = last_value + 1
              RETURNING last_value`)
    .bind(store.id, period)
    .first<{ last_value: number }>();
  if (!counter) throw new AppError(500, 'NUMBER_FAILED', 'Nomor pembatalan gagal dibuat. Silakan coba lagi.');
  const voidNo = `VD-${store.code}-${period}-${String(counter.last_value).padStart(4, '0')}`;
  const voidId = uuid();
  const now = nowIso();
  const statements: D1PreparedStatement[] = [
    access.db
      .prepare('INSERT INTO sale_voids (id, void_no, idempotency_key, sale_id, store_id, reason, cash_refund_amount, created_by, created_by_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(voidId, voidNo, body.idempotencyKey, sale.id, store.id, body.reason, sale.paid_amount, access.user.id, access.user.name, now),
    access.db.prepare("UPDATE sales SET status = 'voided' WHERE id = ?").bind(sale.id),
  ];
  const costByProduct = new Map<string, { qtyBaseMilli: number; cost: number }>();
  for (const item of items) {
    if (item.item_type !== 'goods') continue;
    statements.push(
      access.db
        .prepare(`INSERT INTO stock_movements (id, store_id, product_id, qty_milli, movement_type, ref_type, ref_id, note, allow_negative, created_by, created_at)
                  VALUES (?, ?, ?, ?, 'sale_return', 'sale_void', ?, ?, 0, ?, ?)`)
        .bind(uuid(), store.id, item.product_id, item.qty_base_milli, voidId, `Void ${sale.invoice_no}`, access.user.id, now),
    );
    const current = costByProduct.get(item.product_id) ?? { qtyBaseMilli: 0, cost: 0 };
    current.qtyBaseMilli += item.qty_base_milli;
    current.cost += item.cogs_total;
    costByProduct.set(item.product_id, current);
  }
  for (const [productId, added] of costByProduct) {
    const stock = await one<{ qty_milli: number; avg_cost_milli: number }>(access.db, 'SELECT qty_milli, avg_cost_milli FROM store_stocks WHERE store_id = ? AND product_id = ?', store.id, productId);
    const nextAvg = weightedAverageCost(stock?.qty_milli ?? 0, stock?.avg_cost_milli ?? 0, added.qtyBaseMilli, added.cost);
    statements.push(access.db.prepare('UPDATE store_stocks SET avg_cost_milli = ?, updated_at = ? WHERE store_id = ? AND product_id = ?').bind(nextAvg, now, store.id, productId));
  }
  statements.push(
    auditStatement(access.db, {
      actorType: auditType(access), actorId: access.user.id, actorName: access.user.name,
      action: 'sale.voided', entityType: 'sale', entityId: sale.id, storeId: store.id,
      detail: { voidNo, invoiceNo: sale.invoice_no, reason: body.reason, cashRefundAmount: sale.paid_amount },
    }),
  );
  if (sale.sale_type === 'cash' && sale.paid_amount > 0) {
    const account = await getOrCreateDefaultAccount(access.db, store.id, 'cash');
    const shift = await getOpenShift(access.db, store.id);
    statements.push(cashMovementStatement(access.db, {
      storeId: store.id, accountId: account.id, shiftId: shift?.id ?? null, direction: 'out', amount: sale.paid_amount,
      category: 'Void penjualan tunai', note: `Void ${sale.invoice_no}`, refType: 'sale_void', refId: voidId,
      createdBy: access.user.id, createdByName: access.user.name,
    }));
  }
  try { await access.db.batch(statements); }
  catch (error) {
    if (isUniqueConstraintError(error)) {
      const raced = await one<{ id: string; sale_id: string }>(access.db, 'SELECT id, sale_id FROM sale_voids WHERE idempotency_key = ?', body.idempotencyKey);
      if (raced && raced.sale_id === sale.id) return ok(c, { sale: await loadSale(access.db, sale.id), idempotent: true });
      throw new AppError(409, 'VOID_CONFLICT', 'Pembatalan bentrok dengan data lain. Muat ulang lalu coba lagi.');
    }
    throw error;
  }
  return ok(c, { sale: await loadSale(access.db, sale.id), voidNo });
});
