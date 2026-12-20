import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, TenantAccess } from '../types';
import { requireStoreAccess } from '../lib/auth';
import { auditStatement } from '../lib/audit';
import { cashMovementStatement, getOpenShift, getOrCreateDefaultAccount } from '../lib/cash';
import { uuid } from '../lib/crypto';
import { all, isUniqueConstraintError, nowIso, one } from '../lib/db';
import { AppError, ok, readJson } from '../lib/http';
import { assertPeriodOpen } from '../lib/periods';
import {
  MAX_PRICE,
  MAX_QTY_MILLI,
  calculateLine,
  isValidDateOnly,
  jakartaDateString,
  roundHalfUpDiv,
} from '../../shared/domain';

function auditType(access: TenantAccess): 'user' | 'platform' {
  return access.platformMode ? 'platform' : 'user';
}
function requirePermission(access: TenantAccess, code: string) {
  if (!access.permissions.has(code)) throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki izin untuk tindakan ini.');
}

type PurchaseRow = {
  id: string;
  purchase_no: string;
  idempotency_key: string;
  store_id: string;
  store_code: string;
  store_name: string;
  supplier_id: string;
  supplier_name: string;
  purchase_date: string;
  due_date: string;
  status: 'open' | 'partial' | 'received' | 'cancelled';
  total: number;
  received_total: number;
  returned_total: number;
  paid_amount: number;
  note: string | null;
  created_by: string;
  created_by_name: string;
  created_at: string;
  updated_at: string;
};
type PurchaseItemRow = {
  id: string;
  purchase_id: string;
  product_id: string;
  product_unit_id: string;
  product_name: string;
  sku: string;
  unit_name: string;
  base_unit: string | null;
  conversion_factor_milli: number;
  qty_milli: number;
  qty_received_milli: number;
  unit_cost: number;
  line_total: number;
};
type ReceiptRow = {
  id: string;
  purchase_id: string;
  receipt_no: string;
  store_id: string;
  note: string | null;
  created_by: string;
  created_by_name: string;
  created_at: string;
};
type ReceiptItemRow = {
  id: string;
  receipt_id: string;
  purchase_item_id: string;
  qty_milli: number;
  qty_base_milli: number;
  unit_cost: number;
  line_total: number;
  created_at: string;
};
type SupplierPaymentRow = {
  id: string;
  store_id: string;
  supplier_id: string;
  amount: number;
  method: string;
  note: string | null;
  paid_by: string;
  paid_by_name: string;
  created_at: string;
};

const PURCHASE_SELECT = `SELECT p.id, p.purchase_no, p.idempotency_key, p.store_id, st.code AS store_code, st.name AS store_name,
  p.supplier_id, sp.name AS supplier_name, p.purchase_date, p.due_date, p.status,
  p.total, p.received_total, p.returned_total, p.paid_amount, p.note, p.created_by, p.created_by_name, p.created_at, p.updated_at
  FROM purchases p JOIN stores st ON st.id = p.store_id JOIN suppliers sp ON sp.id = p.supplier_id`;

async function loadPurchase(db: D1Database, id: string) {
  const row = await one<PurchaseRow>(db, `${PURCHASE_SELECT} WHERE p.id = ?`, id);
  if (!row) return null;
  const items = await all<PurchaseItemRow>(db, 'SELECT * FROM purchase_items WHERE purchase_id = ? ORDER BY rowid', id);
  const receipts = await all<ReceiptRow>(db, 'SELECT * FROM purchase_receipts WHERE purchase_id = ? ORDER BY created_at, id', id);
  const receiptItems = await all<ReceiptItemRow>(
    db,
    `SELECT ri.* FROM purchase_receipt_items ri JOIN purchase_receipts r ON r.id = ri.receipt_id
     WHERE r.purchase_id = ? ORDER BY ri.created_at, ri.id`,
    id,
  );
  const payments = await all<SupplierPaymentRow>(
    db,
    `SELECT sp.* FROM supplier_payments sp JOIN supplier_payment_allocations a ON a.payment_id = sp.id
     WHERE a.purchase_id = ? ORDER BY sp.created_at, sp.id`,
    id,
  );
  const returns = await all<{ id: string; return_no: string; reason: string; total: number; supplier_credit_amount: number; created_by_name: string; created_at: string }>(
    db,
    'SELECT id, return_no, reason, total, supplier_credit_amount, created_by_name, created_at FROM purchase_returns WHERE purchase_id = ? ORDER BY created_at, id',
    id,
  );
  const returnItems = await all<{ return_id: string; purchase_item_id: string; qty_milli: number; unit_cost: number; line_total: number }>(
    db,
    `SELECT pri.return_id, pri.purchase_item_id, pri.qty_milli, pri.unit_cost, pri.line_total
     FROM purchase_return_items pri JOIN purchase_returns pr ON pr.id = pri.return_id
     WHERE pr.purchase_id = ? ORDER BY pri.created_at, pri.id`,
    id,
  );
  const returnedByItem = new Map<string, number>();
  for (const row of returnItems) returnedByItem.set(row.purchase_item_id, (returnedByItem.get(row.purchase_item_id) ?? 0) + row.qty_milli);
  return {
    id: row.id,
    purchaseNo: row.purchase_no,
    storeId: row.store_id,
    storeCode: row.store_code,
    storeName: row.store_name,
    supplierId: row.supplier_id,
    supplierName: row.supplier_name,
    purchaseDate: row.purchase_date,
    dueDate: row.due_date,
    status: row.status,
    total: row.total,
    receivedTotal: row.received_total,
    returnedTotal: row.returned_total,
    paidAmount: row.paid_amount,
    remaining: Math.max(0, row.received_total - row.returned_total - row.paid_amount),
    note: row.note,
    createdByName: row.created_by_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    items: items.map((item) => ({
      id: item.id,
      productId: item.product_id,
      productUnitId: item.product_unit_id,
      productName: item.product_name,
      sku: item.sku,
      unitName: item.unit_name,
      baseUnit: item.base_unit,
      conversionFactorMilli: item.conversion_factor_milli,
      qtyMilli: item.qty_milli,
      qtyReceivedMilli: item.qty_received_milli,
      qtyReturnedMilli: returnedByItem.get(item.id) ?? 0,
      unitCost: item.unit_cost,
      lineTotal: item.line_total,
    })),
    receipts: receipts.map((receipt) => ({
      id: receipt.id,
      receiptNo: receipt.receipt_no,
      note: receipt.note,
      createdByName: receipt.created_by_name,
      createdAt: receipt.created_at,
      items: receiptItems
        .filter((item) => item.receipt_id === receipt.id)
        .map((item) => ({
          id: item.id,
          purchaseItemId: item.purchase_item_id,
          qtyMilli: item.qty_milli,
          qtyBaseMilli: item.qty_base_milli,
          unitCost: item.unit_cost,
          lineTotal: item.line_total,
        })),
    })),
    payments: payments.map((payment) => ({
      id: payment.id,
      amount: payment.amount,
      method: payment.method,
      note: payment.note,
      paidByName: payment.paid_by_name,
      createdAt: payment.created_at,
    })),
    returns: returns.map((row) => ({
      id: row.id,
      returnNo: row.return_no,
      reason: row.reason,
      total: row.total,
      supplierCreditAmount: row.supplier_credit_amount,
      createdByName: row.created_by_name,
      createdAt: row.created_at,
      items: returnItems
        .filter((item) => item.return_id === row.id)
        .map((item) => ({ purchaseItemId: item.purchase_item_id, qtyMilli: item.qty_milli, unitCost: item.unit_cost, lineTotal: item.line_total })),
    })),
  };
}

function weightedAverageCost(oldQtyMilli: number, oldAvgCostMilli: number, addedQtyMilli: number, addedCostRupiah: number): number {
  if (addedQtyMilli <= 0) return oldAvgCostMilli;
  const oldQty = Math.max(0, oldQtyMilli);
  const totalQty = oldQty + addedQtyMilli;
  if (totalQty <= 0) return oldAvgCostMilli;
  const oldCost = BigInt(oldQty) * BigInt(oldAvgCostMilli);
  // addedCostRupiah * 1.000.000 = (addedQtyMilli / 1000) * (avgMilli / 1000) * 1.000.000
  const addedCost = BigInt(addedCostRupiah) * 1_000_000n;
  return Number(roundHalfUpDiv(oldCost + addedCost, BigInt(totalQty)));
}

export const purchasesRoutes = new Hono<AppEnv>();

const purchaseItemSchema = z.object({
  productId: z.string().min(1).max(100),
  productUnitId: z.string().min(1).max(100),
  qtyMilli: z.number().int().positive('Jumlah harus lebih dari nol.').max(MAX_QTY_MILLI),
  unitCost: z.number().int('Harga beli harus bilangan bulat Rupiah.').min(0).max(MAX_PRICE),
});
const purchaseCreateSchema = z.object({
  idempotencyKey: z.string().trim().min(8).max(120),
  supplierId: z.string().min(1).max(100),
  purchaseDate: z.string().refine(isValidDateOnly, 'Tanggal pembelian tidak valid.'),
  dueDate: z.string().refine(isValidDateOnly, 'Tanggal jatuh tempo tidak valid.'),
  note: z.string().trim().max(500).nullable().optional(),
  items: z.array(purchaseItemSchema).min(1, 'Daftar barang pembelian masih kosong.').max(100),
});

purchasesRoutes.get('/stores/:storeId/purchases', async (c) => {
  const access = c.get('tenantAccess');
  requirePermission(access, 'store.purchases.view');
  const store = await requireStoreAccess(access, c.req.param('storeId'));
  const rows = await all<{ id: string }>(access.db, 'SELECT id FROM purchases WHERE store_id = ? ORDER BY created_at DESC, id DESC LIMIT 100', store.id);
  const purchases = [];
  for (const row of rows) {
    const purchase = await loadPurchase(access.db, row.id);
    if (purchase) purchases.push(purchase);
  }
  return ok(c, { purchases });
});

purchasesRoutes.get('/stores/:storeId/purchases/:purchaseId', async (c) => {
  const access = c.get('tenantAccess');
  requirePermission(access, 'store.purchases.view');
  const store = await requireStoreAccess(access, c.req.param('storeId'));
  const purchase = await loadPurchase(access.db, c.req.param('purchaseId'));
  if (!purchase || purchase.storeId !== store.id) throw new AppError(404, 'PURCHASE_NOT_FOUND', 'Pembelian tidak ditemukan di toko ini.');
  return ok(c, { purchase });
});

purchasesRoutes.post('/stores/:storeId/purchases', async (c) => {
  const access = c.get('tenantAccess');
  requirePermission(access, 'store.purchases.manage');
  const store = await requireStoreAccess(access, c.req.param('storeId'));
  const body = await readJson(c, purchaseCreateSchema);
  await assertPeriodOpen(access.db, body.purchaseDate);
  if (body.dueDate < body.purchaseDate) throw new AppError(400, 'DUE_DATE_INVALID', 'Tanggal jatuh tempo tidak boleh sebelum tanggal pembelian.');
  const existing = await one<{ id: string; store_id: string; created_by: string }>(access.db, 'SELECT id, store_id, created_by FROM purchases WHERE idempotency_key = ?', body.idempotencyKey);
  if (existing) {
    if (existing.store_id !== store.id || existing.created_by !== access.user.id) throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'Kunci idempotensi sudah dipakai dokumen lain.');
    return ok(c, { purchase: await loadPurchase(access.db, existing.id), idempotent: true });
  }
  const supplier = await one<{ id: string; name: string; is_active: number }>(access.db, 'SELECT id, name, is_active FROM suppliers WHERE id = ?', body.supplierId);
  if (!supplier || supplier.is_active !== 1) throw new AppError(400, 'SUPPLIER_INVALID', 'Pemasok tidak ditemukan atau tidak aktif.');
  if (new Set(body.items.map((item) => item.productUnitId)).size !== body.items.length) {
    throw new AppError(400, 'DUPLICATE_UNIT', 'Satuan barang yang sama muncul lebih dari sekali dalam daftar pembelian.');
  }
  const calculated: { item: (typeof body.items)[number]; unit: { product_name: string; sku: string; unit_name: string; base_unit: string | null; conversion_factor_milli: number }; lineTotal: number }[] = [];
  for (const item of body.items) {
    const unit = await one<{ product_name: string; sku: string; unit_name: string; base_unit: string | null; conversion_factor_milli: number; item_type: string; is_active: number }>(
      access.db,
      `SELECT p.name AS product_name, p.sku, pu.name AS unit_name, p.base_unit, pu.conversion_factor_milli, p.item_type, p.is_active
       FROM product_units pu JOIN products p ON p.id = pu.product_id
       WHERE pu.id = ? AND pu.product_id = ?`,
      item.productUnitId,
      item.productId,
    );
    if (!unit || unit.is_active !== 1) throw new AppError(400, 'PRODUCT_INVALID', 'Ada barang pembelian yang tidak ditemukan atau sudah tidak aktif.');
    if (unit.item_type !== 'goods') throw new AppError(400, 'NOT_STOCK_ITEM', 'Pembelian stok hanya untuk barang, bukan jasa.');
    let line;
    try { line = calculateLine(item.qtyMilli, unit.conversion_factor_milli, item.unitCost); }
    catch (error) { throw new AppError(400, 'PURCHASE_ITEM_INVALID', error instanceof Error ? error.message : 'Baris pembelian tidak valid.'); }
    calculated.push({ item, unit, lineTotal: line.lineTotal });
  }
  const total = calculated.reduce((sum, row) => sum + row.lineTotal, 0);
  if (total > MAX_PRICE) throw new AppError(400, 'TOTAL_TOO_LARGE', 'Nilai pembelian melebihi batas yang didukung.');
  const period = body.purchaseDate;
  const counter = await access.db
    .prepare(`INSERT INTO document_counters (store_id, doc_type, period, last_value) VALUES (?, 'purchase', ?, 1)
              ON CONFLICT(store_id, doc_type, period) DO UPDATE SET last_value = last_value + 1
              RETURNING last_value`)
    .bind(store.id, period)
    .first<{ last_value: number }>();
  if (!counter) throw new AppError(500, 'NUMBER_FAILED', 'Nomor pembelian gagal dibuat. Silakan coba lagi.');
  const purchaseNo = `PO-${store.code}-${period}-${String(counter.last_value).padStart(4, '0')}`;
  const purchaseId = uuid();
  const now = nowIso();
  const statements: D1PreparedStatement[] = [
    access.db
      .prepare(
        `INSERT INTO purchases (id, purchase_no, idempotency_key, store_id, supplier_id, purchase_date, due_date, status,
           total, received_total, paid_amount, note, created_by, created_by_name, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, 0, 0, ?, ?, ?, ?, ?)`,
      )
      .bind(purchaseId, purchaseNo, body.idempotencyKey, store.id, supplier.id, body.purchaseDate, body.dueDate, total, body.note ?? null, access.user.id, access.user.name, now, now),
  ];
  for (const row of calculated) {
    statements.push(
      access.db
        .prepare(
          `INSERT INTO purchase_items (id, purchase_id, product_id, product_unit_id, product_name, sku, unit_name, base_unit,
             conversion_factor_milli, qty_milli, qty_received_milli, unit_cost, line_total, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
        )
        .bind(uuid(), purchaseId, row.item.productId, row.item.productUnitId, row.unit.product_name, row.unit.sku, row.unit.unit_name, row.unit.base_unit, row.unit.conversion_factor_milli, row.item.qtyMilli, row.item.unitCost, row.lineTotal, now),
    );
  }
  statements.push(
    auditStatement(access.db, {
      actorType: auditType(access),
      actorId: access.user.id,
      actorName: access.user.name,
      action: 'purchase.created',
      entityType: 'purchase',
      entityId: purchaseId,
      storeId: store.id,
      detail: { purchaseNo, supplierId: supplier.id, total },
    }),
  );
  try { await access.db.batch(statements); }
  catch (error) {
    if (isUniqueConstraintError(error)) {
      const raced = await one<{ id: string; store_id: string; created_by: string }>(access.db, 'SELECT id, store_id, created_by FROM purchases WHERE idempotency_key = ?', body.idempotencyKey);
      if (raced && raced.store_id === store.id && raced.created_by === access.user.id) return ok(c, { purchase: await loadPurchase(access.db, raced.id), idempotent: true });
      throw new AppError(409, 'DUPLICATE_PURCHASE', 'Pembelian bentrok dengan data lain. Muat ulang lalu coba lagi.');
    }
    throw error;
  }
  return ok(c, { purchase: await loadPurchase(access.db, purchaseId) }, 201);
});

const receiveSchema = z.object({
  idempotencyKey: z.string().trim().min(8).max(120),
  note: z.string().trim().max(500).nullable().optional(),
  items: z.array(z.object({ itemId: z.string().min(1).max(100), qtyMilli: z.number().int().positive('Jumlah diterima harus lebih dari nol.').max(MAX_QTY_MILLI) })).min(1).max(100),
});

purchasesRoutes.post('/stores/:storeId/purchases/:purchaseId/receive', async (c) => {
  const access = c.get('tenantAccess');
  requirePermission(access, 'store.purchases.manage');
  const store = await requireStoreAccess(access, c.req.param('storeId'));
  const purchaseId = c.req.param('purchaseId');
  const body = await readJson(c, receiveSchema);
  const existingReceipt = await one<ReceiptRow>(access.db, 'SELECT * FROM purchase_receipts WHERE idempotency_key = ?', body.idempotencyKey);
  if (existingReceipt) {
    if (existingReceipt.purchase_id === purchaseId) return ok(c, { purchase: await loadPurchase(access.db, purchaseId), idempotent: true });
    throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'Kunci idempotensi sudah dipakai penerimaan lain.');
  }
  const purchase = await one<PurchaseRow>(access.db, `${PURCHASE_SELECT} WHERE p.id = ?`, purchaseId);
  if (!purchase || purchase.store_id !== store.id) throw new AppError(404, 'PURCHASE_NOT_FOUND', 'Pembelian tidak ditemukan di toko ini.');
  if (purchase.status === 'cancelled') throw new AppError(409, 'PURCHASE_CANCELLED', 'Pembelian sudah dibatalkan.');
  if (purchase.status === 'received') throw new AppError(409, 'PURCHASE_COMPLETE', 'Semua barang pada pembelian ini sudah diterima.');
  const items = await all<PurchaseItemRow>(access.db, 'SELECT * FROM purchase_items WHERE purchase_id = ? ORDER BY rowid', purchaseId);
  if (new Set(body.items.map((line) => line.itemId)).size !== body.items.length) throw new AppError(400, 'DUPLICATE_ITEM', 'Baris penerimaan yang sama muncul lebih dari sekali.');
  const byId = new Map(items.map((item) => [item.id, item]));
  let receivedThis = 0;
  const receiptLines: { item: PurchaseItemRow; qtyMilli: number; qtyBaseMilli: number; lineTotal: number }[] = [];
  for (const line of body.items) {
    const item = byId.get(line.itemId);
    if (!item) throw new AppError(400, 'ITEM_INVALID', 'Ada baris penerimaan yang bukan milik pembelian ini.');
    const remaining = item.qty_milli - item.qty_received_milli;
    if (line.qtyMilli > remaining) throw new AppError(400, 'RECEIPT_EXCEEDS_ORDER', `Jumlah diterima ${item.product_name} melebihi sisa pesanan.`);
    let calc;
    try { calc = calculateLine(line.qtyMilli, item.conversion_factor_milli, item.unit_cost); }
    catch (error) { throw new AppError(400, 'RECEIPT_ITEM_INVALID', error instanceof Error ? error.message : 'Baris penerimaan tidak valid.'); }
    receivedThis += calc.lineTotal;
    receiptLines.push({ item, qtyMilli: line.qtyMilli, qtyBaseMilli: calc.qtyBaseMilli, lineTotal: calc.lineTotal });
  }
  if (purchase.received_total + receivedThis > purchase.total) throw new AppError(409, 'RECEIPT_EXCEEDS_TOTAL', 'Nilai penerimaan melebihi nilai pembelian.');
  const afterReceived = new Map(items.map((item) => [item.id, item.qty_received_milli]));
  for (const line of receiptLines) afterReceived.set(line.item.id, (afterReceived.get(line.item.id) ?? 0) + line.qtyMilli);
  const allReceived = items.every((item) => (afterReceived.get(item.id) ?? 0) >= item.qty_milli);
  const status: 'partial' | 'received' = allReceived ? 'received' : 'partial';
  const receiptId = uuid();
  const now = nowIso();
  const period = jakartaDateString();
  const counter = await access.db
    .prepare(`INSERT INTO document_counters (store_id, doc_type, period, last_value) VALUES (?, 'purchase_receipt', ?, 1)
              ON CONFLICT(store_id, doc_type, period) DO UPDATE SET last_value = last_value + 1
              RETURNING last_value`)
    .bind(store.id, period)
    .first<{ last_value: number }>();
  if (!counter) throw new AppError(500, 'NUMBER_FAILED', 'Nomor penerimaan gagal dibuat. Silakan coba lagi.');
  const receiptNo = `GRN-${store.code}-${period}-${String(counter.last_value).padStart(4, '0')}`;
  const statements: D1PreparedStatement[] = [
    access.db
      .prepare('INSERT INTO purchase_receipts (id, purchase_id, receipt_no, idempotency_key, store_id, note, created_by, created_by_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(receiptId, purchaseId, receiptNo, body.idempotencyKey, store.id, body.note ?? null, access.user.id, access.user.name, now),
  ];
  for (const line of receiptLines) {
    statements.push(
      access.db
        .prepare('INSERT INTO purchase_receipt_items (id, receipt_id, purchase_item_id, qty_milli, qty_base_milli, unit_cost, line_total, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(uuid(), receiptId, line.item.id, line.qtyMilli, line.qtyBaseMilli, line.item.unit_cost, line.lineTotal, now),
      access.db.prepare('UPDATE purchase_items SET qty_received_milli = qty_received_milli + ? WHERE id = ?').bind(line.qtyMilli, line.item.id),
      access.db
        .prepare(`INSERT INTO stock_movements (id, store_id, product_id, qty_milli, movement_type, ref_type, ref_id, note, allow_negative, created_by, created_at)
                  VALUES (?, ?, ?, ?, 'purchase', 'purchase', ?, ?, 0, ?, ?)`)
        .bind(uuid(), store.id, line.item.product_id, line.qtyBaseMilli, purchaseId, `Penerimaan ${receiptNo}`, access.user.id, now),
    );
  }
  statements.push(
    access.db.prepare('UPDATE purchases SET received_total = received_total + ?, status = ?, updated_at = ? WHERE id = ?').bind(receivedThis, status, now, purchaseId),
  );
  const costByProduct = new Map<string, { qtyBaseMilli: number; lineTotal: number }>();
  for (const line of receiptLines) {
    const current = costByProduct.get(line.item.product_id) ?? { qtyBaseMilli: 0, lineTotal: 0 };
    current.qtyBaseMilli += line.qtyBaseMilli;
    current.lineTotal += line.lineTotal;
    costByProduct.set(line.item.product_id, current);
  }
  for (const [productId, added] of costByProduct) {
    const stock = await one<{ qty_milli: number; avg_cost_milli: number }>(access.db, 'SELECT qty_milli, avg_cost_milli FROM store_stocks WHERE store_id = ? AND product_id = ?', store.id, productId);
    const nextAvg = weightedAverageCost(stock?.qty_milli ?? 0, stock?.avg_cost_milli ?? 0, added.qtyBaseMilli, added.lineTotal);
    statements.push(
      access.db.prepare('UPDATE store_stocks SET avg_cost_milli = ?, updated_at = ? WHERE store_id = ? AND product_id = ?').bind(nextAvg, now, store.id, productId),
    );
  }
  statements.push(
    auditStatement(access.db, {
      actorType: auditType(access),
      actorId: access.user.id,
      actorName: access.user.name,
      action: 'purchase.received',
      entityType: 'purchase',
      entityId: purchaseId,
      storeId: store.id,
      detail: { purchaseNo: purchase.purchase_no, receiptNo, receivedTotal: receivedThis, status },
    }),
  );
  try { await access.db.batch(statements); }
  catch (error) {
    if (isUniqueConstraintError(error)) {
      const raced = await one<ReceiptRow>(access.db, 'SELECT * FROM purchase_receipts WHERE idempotency_key = ?', body.idempotencyKey);
      if (raced && raced.purchase_id === purchaseId) return ok(c, { purchase: await loadPurchase(access.db, purchaseId), idempotent: true });
      throw new AppError(409, 'DUPLICATE_RECEIPT', 'Penerimaan bentrok dengan data lain. Muat ulang lalu coba lagi.');
    }
    if (/CHECK constraint failed/i.test(error instanceof Error ? error.message : String(error))) {
      throw new AppError(409, 'RECEIPT_CONFLICT', 'Penerimaan tidak dapat disimpan karena data pembelian sudah berubah. Muat ulang lalu coba lagi.');
    }
    throw error;
  }
  return ok(c, { purchase: await loadPurchase(access.db, purchaseId) }, 201);
});

const paymentSchema = z.object({
  idempotencyKey: z.string().trim().min(8).max(120),
  amount: z.number().int('Nominal harus bilangan bulat Rupiah.').positive('Nominal harus lebih dari nol.').max(MAX_PRICE),
  method: z.enum(['cash', 'transfer', 'qris', 'other']),
  note: z.string().trim().max(500).nullable().optional(),
});

purchasesRoutes.post('/stores/:storeId/purchases/:purchaseId/payments', async (c) => {
  const access = c.get('tenantAccess');
  requirePermission(access, 'store.payables.pay');
  const store = await requireStoreAccess(access, c.req.param('storeId'));
  const purchaseId = c.req.param('purchaseId');
  const body = await readJson(c, paymentSchema);
  const existing = await one<{ id: string }>(access.db, 'SELECT id FROM supplier_payments WHERE idempotency_key = ?', body.idempotencyKey);
  if (existing) {
    const allocation = await one<{ purchase_id: string }>(access.db, 'SELECT purchase_id FROM supplier_payment_allocations WHERE payment_id = ?', existing.id);
    if (allocation?.purchase_id === purchaseId) return ok(c, { purchase: await loadPurchase(access.db, purchaseId), idempotent: true });
    throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'Kunci idempotensi sudah dipakai pembayaran lain.');
  }
  const purchase = await one<PurchaseRow>(access.db, `${PURCHASE_SELECT} WHERE p.id = ?`, purchaseId);
  if (!purchase || purchase.store_id !== store.id) throw new AppError(404, 'PURCHASE_NOT_FOUND', 'Pembelian tidak ditemukan di toko ini.');
  const remaining = Math.max(0, purchase.received_total - purchase.returned_total - purchase.paid_amount);
  if (remaining <= 0) throw new AppError(409, 'PAYABLE_NONE', 'Pembelian ini tidak memiliki utang yang perlu dibayar.');
  if (body.amount > remaining) throw new AppError(400, 'PAYMENT_EXCEEDS_REMAINING', `Nominal melebihi sisa utang sebesar ${remaining}.`);
  const paymentId = uuid();
  const now = nowIso();
  const paymentAccount = await getOrCreateDefaultAccount(access.db, store.id, body.method === 'cash' ? 'cash' : 'bank');
  const paymentShift = body.method === 'cash' ? await getOpenShift(access.db, store.id) : null;
  try {
    await access.db.batch([
      access.db
        .prepare('INSERT INTO supplier_payments (id, store_id, supplier_id, idempotency_key, amount, method, note, paid_by, paid_by_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(paymentId, store.id, purchase.supplier_id, body.idempotencyKey, body.amount, body.method, body.note ?? null, access.user.id, access.user.name, now),
      access.db.prepare('INSERT INTO supplier_payment_allocations (payment_id, purchase_id, amount) VALUES (?, ?, ?)').bind(paymentId, purchaseId, body.amount),
      auditStatement(access.db, {
        actorType: auditType(access),
        actorId: access.user.id,
        actorName: access.user.name,
        action: 'purchase.payment_created',
        entityType: 'purchase',
        entityId: purchaseId,
        storeId: store.id,
        detail: { purchaseNo: purchase.purchase_no, paymentId, amount: body.amount, method: body.method },
      }),
      cashMovementStatement(access.db, {
        storeId: store.id, accountId: paymentAccount.id, shiftId: paymentShift?.id ?? null, direction: 'out', amount: body.amount,
        category: body.method === 'cash' ? 'Pembayaran utang tunai' : 'Pembayaran utang non-tunai',
        note: `${purchase.purchase_no} · ${body.method}`, refType: 'supplier_payment', refId: paymentId,
        createdBy: access.user.id, createdByName: access.user.name,
      }),
    ]);
  } catch (error) {
    if (isUniqueConstraintError(error)) throw new AppError(409, 'DUPLICATE_PAYMENT', 'Pembayaran bentrok dengan data lain. Muat ulang lalu coba lagi.');
    if (/CHECK constraint failed/i.test(error instanceof Error ? error.message : String(error))) {
      throw new AppError(409, 'PAYMENT_NOT_ALLOWED', 'Pembayaran tidak dapat disimpan karena nilai utang sudah berubah.');
    }
    throw error;
  }
  return ok(c, { purchase: await loadPurchase(access.db, purchaseId) }, 201);
});
