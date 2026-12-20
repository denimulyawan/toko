import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, TenantAccess } from '../types';
import { requireStoreAccess, storeAllowed } from '../lib/auth';
import { auditStatement } from '../lib/audit';
import { cashMovementStatement, getOpenShift, getOrCreateDefaultAccount } from '../lib/cash';
import { uuid } from '../lib/crypto';
import { all, isUniqueConstraintError, nowIso, one } from '../lib/db';
import { AppError, ok, readJson } from '../lib/http';
import {
  MAX_PRICE,
  MAX_QTY_MILLI,
  calculateLine,
  formatQty,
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

type SaleRow = {
  id: string;
  invoice_no: string;
  store_id: string;
  store_code: string;
  store_name: string;
  cashier_id: string;
  cashier_name: string;
  customer_id: string | null;
  customer_name: string | null;
  sale_type: 'cash' | 'credit';
  subtotal: number;
  total: number;
  paid_amount: number;
  returned_total: number;
  discount: number;
  cash_received: number | null;
  change_amount: number;
  due_date: string | null;
  status: 'posted' | 'voided';
  created_at: string;
};
type SaleItemRow = {
  id: string;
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
  created_at: string;
};
type PaymentRow = {
  id: string;
  store_id: string;
  amount: number;
  method: string;
  note: string | null;
  received_by: string;
  received_by_name: string;
  created_at: string;
};
type ReceivableRow = SaleRow & { customer_phone: string | null };
type ProductUnitRow = {
  unit_id: string;
  product_id: string;
  unit_name: string;
  conversion_factor_milli: number;
  product_name: string;
  sku: string;
  item_type: 'goods' | 'service';
  base_unit: string | null;
  is_active: number;
  sell_price: number;
};
type CustomerRow = {
  id: string;
  name: string;
  price_level: 'retail' | 'wholesale' | 'project';
  credit_limit: number;
  is_active: number;
};

const SALE_SELECT = `SELECT s.id, s.invoice_no, s.store_id, st.code AS store_code, st.name AS store_name,
  s.cashier_id, s.cashier_name, s.customer_id, c.name AS customer_name, s.sale_type,
  s.subtotal, s.total, s.paid_amount, s.returned_total, s.discount, s.cash_received, s.change_amount, s.due_date, s.status, s.created_at
  FROM sales s JOIN stores st ON st.id = s.store_id LEFT JOIN customers c ON c.id = s.customer_id`;

function mapSale(row: SaleRow, items?: SaleItemRow[], payments?: PaymentRow[]) {
  return {
    id: row.id,
    invoiceNo: row.invoice_no,
    storeId: row.store_id,
    storeCode: row.store_code,
    storeName: row.store_name,
    cashierId: row.cashier_id,
    cashierName: row.cashier_name,
    customerId: row.customer_id,
    customerName: row.customer_name,
    saleType: row.sale_type,
    subtotal: row.subtotal + row.discount,
    total: row.total,
    paidAmount: row.paid_amount,
    returnedTotal: row.returned_total,
    discount: row.discount,
    remaining: row.status === 'voided' ? 0 : Math.max(0, row.total - row.returned_total - row.paid_amount),
    cashReceived: row.cash_received,
    changeAmount: row.change_amount,
    dueDate: row.due_date,
    status: row.status,
    createdAt: row.created_at,
    ...(items === undefined ? {} : {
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
        qtyBaseMilli: item.qty_base_milli,
        unitPrice: item.unit_price,
        lineTotal: item.line_total,
      })),
    }),
    ...(payments === undefined ? {} : {
      payments: payments.map((p) => ({
        id: p.id,
        storeId: p.store_id,
        amount: p.amount,
        method: p.method,
        note: p.note,
        receivedBy: p.received_by,
        receivedByName: p.received_by_name,
        createdAt: p.created_at,
      })),
    }),
  };
}

export async function loadSale(db: D1Database, id: string) {
  const row = await one<SaleRow>(db, `${SALE_SELECT} WHERE s.id = ?`, id);
  if (!row) return null;
  const items = await all<SaleItemRow>(db, 'SELECT * FROM sale_items WHERE sale_id = ? ORDER BY rowid', id);
  const payments = await all<PaymentRow>(
    db,
    `SELECT cp.id, cp.store_id, cp.amount, cp.method, cp.note, cp.received_by, cp.received_by_name, cp.created_at
     FROM customer_payments cp JOIN payment_allocations pa ON pa.payment_id = cp.id
     WHERE pa.sale_id = ? ORDER BY cp.created_at, cp.id`,
    id,
  );
  return mapSale(row, items, payments);
}

export const salesRoutes = new Hono<AppEnv>();

const saleItemSchema = z.object({
  productId: z.string().min(1).max(100),
  productUnitId: z.string().min(1).max(100),
  qtyMilli: z.number().int('Jumlah tidak valid.').positive('Jumlah harus lebih dari nol.').max(MAX_QTY_MILLI),
});
const saleCreateSchema = z.object({
  idempotencyKey: z.string().trim().min(8, 'Kunci idempotensi tidak valid.').max(120),
  customerId: z.string().min(1).max(100).nullable().optional(),
  saleType: z.enum(['cash', 'credit']),
  items: z.array(saleItemSchema).min(1, 'Keranjang masih kosong.').max(50),
  cashReceived: z.number().int('Uang diterima harus bilangan bulat Rupiah.').min(0).max(MAX_PRICE).nullable().optional(),
  downPayment: z.number().int('DP harus bilangan bulat Rupiah.').min(0).max(MAX_PRICE).optional(),
  dueDate: z.string().nullable().optional(),
  discount: z.number().int('Diskon harus bilangan bulat Rupiah.').min(0).max(MAX_PRICE).optional(),
});

salesRoutes.post('/stores/:storeId/sales', async (c) => {
  const access = c.get('tenantAccess');
  const store = await requireStoreAccess(access, c.req.param('storeId'));
  const body = await readJson(c, saleCreateSchema);
  const neededPermission = body.saleType === 'credit' ? 'store.sales.credit' : 'store.sales.create';
  if (!access.permissions.has(neededPermission)) {
    throw new AppError(403, 'FORBIDDEN', body.saleType === 'credit' ? 'Anda tidak memiliki izin membuat penjualan bon.' : 'Anda tidak memiliki izin membuat penjualan tunai.');
  }
  const existingByKey = await one<{ id: string; store_id: string; cashier_id: string }>(
    access.db,
    'SELECT id, store_id, cashier_id FROM sales WHERE idempotency_key = ?',
    body.idempotencyKey,
  );
  if (existingByKey) {
    if (existingByKey.store_id !== store.id || existingByKey.cashier_id !== access.user.id) {
      throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'Kunci idempotensi sudah dipakai transaksi lain.');
    }
    return ok(c, { sale: await loadSale(access.db, existingByKey.id), idempotent: true });
  }
  if (new Set(body.items.map((item) => item.productId)).size !== body.items.length) {
    throw new AppError(400, 'DUPLICATE_PRODUCT', 'Barang yang sama muncul lebih dari sekali. Gabungkan jumlahnya terlebih dahulu.');
  }

  const customerId = body.customerId?.trim() || null;
  let customer: CustomerRow | null = null;
  if (customerId) {
    customer = await one<CustomerRow>(access.db, 'SELECT id, name, price_level, credit_limit, is_active FROM customers WHERE id = ?', customerId);
    if (!customer || customer.is_active !== 1) throw new AppError(400, 'CUSTOMER_INVALID', 'Pelanggan tidak ditemukan atau tidak aktif.');
  }
  const today = jakartaDateString();
  let dueDate: string | null = null;
  if (body.saleType === 'credit') {
    if (!customer) throw new AppError(400, 'CUSTOMER_REQUIRED', 'Pelanggan wajib dipilih untuk penjualan bon.');
    if (!body.dueDate || !isValidDateOnly(body.dueDate)) throw new AppError(400, 'DUE_DATE_REQUIRED', 'Tanggal jatuh tempo wajib diisi dengan benar.');
    if (body.dueDate < today) throw new AppError(400, 'DUE_DATE_PAST', 'Tanggal jatuh tempo tidak boleh sebelum hari ini.');
    dueDate = body.dueDate;
  }

  const calculated: {
    productId: string;
    unit: ProductUnitRow;
    qtyMilli: number;
    qtyBaseMilli: number;
    lineTotal: number;
    unitPrice: number;
    unitCostMilli: number;
    cogsTotal: number;
  }[] = [];
  for (const item of body.items) {
    const unit = await one<ProductUnitRow>(
      access.db,
      `SELECT pu.id AS unit_id, pu.product_id, pu.name AS unit_name, pu.conversion_factor_milli, pu.sell_price,
              p.name AS product_name, p.sku, p.item_type, p.base_unit, p.is_active
       FROM product_units pu JOIN products p ON p.id = pu.product_id
       WHERE pu.id = ? AND pu.product_id = ?`,
      item.productUnitId,
      item.productId,
    );
    if (!unit || unit.is_active !== 1) throw new AppError(400, 'PRODUCT_INVALID', 'Ada barang yang tidak ditemukan atau sudah tidak aktif.');
    const unitPrice = unit.sell_price;
    let line;
    try {
      line = calculateLine(item.qtyMilli, unit.conversion_factor_milli, unitPrice);
    } catch (error) {
      throw new AppError(400, 'ITEM_INVALID', error instanceof Error ? error.message : 'Item penjualan tidak valid.');
    }
    calculated.push({ productId: unit.product_id, unit, qtyMilli: item.qtyMilli, qtyBaseMilli: line.qtyBaseMilli, lineTotal: line.lineTotal, unitPrice, unitCostMilli: 0, cogsTotal: 0 });
  }
  const subtotal = calculated.reduce((sum, item) => sum + item.lineTotal, 0);
  if (subtotal > MAX_PRICE) throw new AppError(400, 'TOTAL_TOO_LARGE', 'Nilai transaksi melebihi batas yang didukung.');
  const discount = body.discount ?? 0;
  if (discount > subtotal) throw new AppError(400, 'DISCOUNT_TOO_LARGE', 'Diskon tidak boleh melebihi nilai barang.');
  if (discount > 0 && !access.permissions.has('store.sales.discount')) {
    throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki izin memberi diskon.');
  }
  const total = subtotal - discount;

  const canNegative = access.permissions.has('store.stock.allow_negative');
  for (const item of calculated) {
    if (item.unit.item_type !== 'goods') continue;
    const stock = await one<{ qty_milli: number; avg_cost_milli: number }>(access.db, 'SELECT qty_milli, avg_cost_milli FROM store_stocks WHERE store_id = ? AND product_id = ?', store.id, item.productId);
    const available = stock?.qty_milli ?? 0;
    if (item.qtyBaseMilli > available && !canNegative) {
      throw new AppError(409, 'STOCK_INSUFFICIENT', `Stok ${item.unit.product_name} di ${store.name} tidak cukup. Tersedia ${formatQty(available)} ${item.unit.base_unit ?? ''}, dibutuhkan ${formatQty(item.qtyBaseMilli)} ${item.unit.base_unit ?? ''}.`);
    }
    item.unitCostMilli = stock?.avg_cost_milli ?? 0;
    item.cogsTotal = Number(roundHalfUpDiv(BigInt(item.qtyBaseMilli) * BigInt(item.unitCostMilli), 1_000_000n));
  }

  let paidAmount = 0;
  let cashReceived: number | null = null;
  let changeAmount = 0;
  if (body.saleType === 'cash') {
    if (body.cashReceived === null || body.cashReceived === undefined) throw new AppError(400, 'CASH_REQUIRED', 'Uang diterima wajib diisi.');
    if (body.cashReceived < total) throw new AppError(400, 'CASH_INSUFFICIENT', 'Uang diterima kurang dari total belanja.');
    paidAmount = total;
    cashReceived = body.cashReceived;
    changeAmount = cashReceived - total;
  } else {
    const downPayment = body.downPayment ?? 0;
    if (downPayment > total) throw new AppError(400, 'DOWN_PAYMENT_TOO_LARGE', 'DP tidak boleh melebihi total belanja.');
    paidAmount = downPayment;
    if (customer && customer.credit_limit > 0) {
      const outstandingRow = await one<{ total: number }>(
        access.db,
        "SELECT COALESCE(SUM(total - returned_total - paid_amount), 0) AS total FROM sales WHERE customer_id = ? AND sale_type = 'credit' AND status = 'posted' AND total > returned_total + paid_amount",
        customer.id,
      );
      const outstanding = outstandingRow?.total ?? 0;
      if (outstanding + (total - paidAmount) > customer.credit_limit && !access.permissions.has('store.sales.credit_override_limit')) {
        throw new AppError(400, 'CREDIT_LIMIT_EXCEEDED', `Bon pelanggan ${customer.name} akan melebihi batas bon. Diperlukan izin melampaui batas bon.`);
      }
    }
  }

  const period = jakartaDateString();
  let sequence: number | undefined;
  try {
    const counter = await access.db
      .prepare(
        `INSERT INTO document_counters (store_id, doc_type, period, last_value) VALUES (?, 'sale', ?, 1)
         ON CONFLICT(store_id, doc_type, period) DO UPDATE SET last_value = last_value + 1
         RETURNING last_value`,
      )
      .bind(store.id, period)
      .first<{ last_value: number }>();
    sequence = counter?.last_value;
  } catch (error) {
    console.error('Gagal mengambil nomor nota', error);
  }
  if (!sequence) throw new AppError(500, 'INVOICE_NUMBER_FAILED', 'Nomor nota gagal dibuat. Silakan coba lagi.');
  const invoiceNo = `INV-${store.code}-${period}-${String(sequence).padStart(4, '0')}`;
  const saleId = uuid();
  const now = nowIso();
  const statements: D1PreparedStatement[] = [
    access.db
      .prepare(
        `INSERT INTO sales (id, invoice_no, idempotency_key, store_id, cashier_id, cashier_name, customer_id, sale_type,
           subtotal, total, paid_amount, cash_received, change_amount, due_date, discount, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'posted', ?)`,
      )
      .bind(saleId, invoiceNo, body.idempotencyKey, store.id, access.user.id, access.user.name, customer?.id ?? null, body.saleType, total, total, paidAmount, cashReceived, changeAmount, dueDate, discount, now),
  ];
  for (const item of calculated) {
    statements.push(
      access.db
        .prepare(
          `INSERT INTO sale_items (id, sale_id, product_id, product_unit_id, product_name, sku, unit_name, base_unit,
             conversion_factor_milli, qty_milli, qty_base_milli, unit_price, line_total, unit_cost_milli, cogs_total, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(uuid(), saleId, item.productId, item.unit.unit_id, item.unit.product_name, item.unit.sku, item.unit.unit_name, item.unit.base_unit, item.unit.conversion_factor_milli, item.qtyMilli, item.qtyBaseMilli, item.unitPrice, item.lineTotal, item.unitCostMilli, item.cogsTotal, now),
    );
    if (item.unit.item_type === 'goods') {
      statements.push(
        access.db
          .prepare(
            `INSERT INTO stock_movements (id, store_id, product_id, qty_milli, movement_type, ref_type, ref_id, note, allow_negative, created_by, created_at)
             VALUES (?, ?, ?, ?, 'sale', 'sale', ?, ?, ?, ?, ?)`,
          )
          .bind(uuid(), store.id, item.productId, -item.qtyBaseMilli, saleId, `Penjualan ${invoiceNo}`, canNegative ? 1 : 0, access.user.id, now),
      );
    }
  }
  statements.push(
    auditStatement(access.db, {
      actorType: auditType(access),
      actorId: access.user.id,
      actorName: access.user.name,
      action: 'sale.created',
      entityType: 'sale',
      entityId: saleId,
      storeId: store.id,
      detail: { invoiceNo, saleType: body.saleType, total, paidAmount, customerId: customer?.id ?? null },
    }),
  );
  if (body.saleType === 'cash') {
    const account = await getOrCreateDefaultAccount(access.db, store.id, 'cash');
    const shift = await getOpenShift(access.db, store.id);
    statements.push(cashMovementStatement(access.db, {
      storeId: store.id, accountId: account.id, shiftId: shift?.id ?? null, direction: 'in', amount: total,
      category: 'Penjualan tunai', note: `Penjualan ${invoiceNo}`, refType: 'sale', refId: saleId,
      createdBy: access.user.id, createdByName: access.user.name,
    }));
  }
  try {
    await access.db.batch(statements);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/STOCK_NEGATIVE/.test(message)) throw new AppError(409, 'STOCK_INSUFFICIENT', 'Stok salah satu barang tidak cukup di toko ini. Muat ulang data barang lalu coba lagi.');
    if (isUniqueConstraintError(error)) {
      const raced = await one<{ id: string; store_id: string; cashier_id: string }>(access.db, 'SELECT id, store_id, cashier_id FROM sales WHERE idempotency_key = ?', body.idempotencyKey);
      if (raced && raced.store_id === store.id && raced.cashier_id === access.user.id) return ok(c, { sale: await loadSale(access.db, raced.id), idempotent: true });
      throw new AppError(409, 'DUPLICATE_TRANSACTION', 'Transaksi bentrok dengan data lain. Muat ulang halaman lalu coba lagi.');
    }
    if (/CHECK constraint failed/i.test(message)) throw new AppError(400, 'SALE_CONSTRAINT', 'Data penjualan tidak memenuhi aturan. Periksa kembali nominal dan jenis transaksi.');
    throw error;
  }
  return ok(c, { sale: await loadSale(access.db, saleId) }, 201);
});

salesRoutes.get('/stores/:storeId/sales', async (c) => {
  const access = c.get('tenantAccess');
  requirePermission(access, 'store.sales.view');
  const store = await requireStoreAccess(access, c.req.param('storeId'));
  const rows = await all<SaleRow>(access.db, `${SALE_SELECT} WHERE s.store_id = ? ORDER BY s.created_at DESC, s.id DESC LIMIT 100`, store.id);
  return ok(c, { sales: rows.map((row) => mapSale(row)) });
});

salesRoutes.get('/stores/:storeId/sales/:saleId', async (c) => {
  const access = c.get('tenantAccess');
  requirePermission(access, 'store.sales.view');
  await requireStoreAccess(access, c.req.param('storeId'));
  const sale = await loadSale(access.db, c.req.param('saleId'));
  if (!sale) throw new AppError(404, 'SALE_NOT_FOUND', 'Nota tidak ditemukan.');
  if (!storeAllowed(access, sale.storeId)) throw new AppError(403, 'STORE_FORBIDDEN', 'Anda tidak berhak membuka nota toko ini.');
  return ok(c, { sale });
});

salesRoutes.get('/stores/:storeId/receivables', async (c) => {
  const access = c.get('tenantAccess');
  requirePermission(access, 'store.receivables.view');
  await requireStoreAccess(access, c.req.param('storeId'));
  const rows = await all<ReceivableRow>(
    access.db,
    `SELECT s.id, s.invoice_no, s.store_id, st.code AS store_code, st.name AS store_name,
            s.cashier_id, s.cashier_name, s.customer_id, c.name AS customer_name, c.phone AS customer_phone,
            s.sale_type, s.subtotal, s.total, s.paid_amount, s.returned_total, s.discount, s.cash_received, s.change_amount, s.due_date, s.status, s.created_at
     FROM sales s JOIN stores st ON st.id = s.store_id JOIN customers c ON c.id = s.customer_id
     WHERE s.sale_type = 'credit' AND s.status = 'posted' AND s.total > s.paid_amount + s.returned_total
     ORDER BY s.due_date ASC, s.created_at ASC`,
  );
  const today = jakartaDateString();
  return ok(c, {
    receivables: rows.map((row) => ({
      ...mapSale(row),
      customerPhone: row.customer_phone,
      statusLabel: row.due_date !== null && row.due_date < today ? 'overdue' : row.paid_amount > 0 || row.returned_total > 0 ? 'partial' : 'unpaid',
    })),
  });
});

const paymentSchema = z.object({
  idempotencyKey: z.string().trim().min(8, 'Kunci idempotensi tidak valid.').max(120),
  amount: z.number().int('Nominal harus bilangan bulat Rupiah.').positive('Nominal harus lebih dari nol.').max(MAX_PRICE),
  method: z.enum(['cash', 'transfer', 'qris', 'other']),
  note: z.string().trim().max(300).nullable().optional(),
});

salesRoutes.post('/stores/:storeId/sales/:saleId/payments', async (c) => {
  const access = c.get('tenantAccess');
  requirePermission(access, 'store.receivables.payment');
  const store = await requireStoreAccess(access, c.req.param('storeId'));
  const saleId = c.req.param('saleId');
  const body = await readJson(c, paymentSchema);
  const existing = await one<{ id: string; received_by: string }>(access.db, 'SELECT id, received_by FROM customer_payments WHERE idempotency_key = ?', body.idempotencyKey);
  if (existing) {
    const allocation = await one<{ sale_id: string }>(access.db, 'SELECT sale_id FROM payment_allocations WHERE payment_id = ?', existing.id);
    if (allocation?.sale_id === saleId) return ok(c, { sale: await loadSale(access.db, saleId), idempotent: true });
    throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'Kunci idempotensi sudah dipakai pembayaran lain.');
  }
  const sale = await one<SaleRow>(access.db, `${SALE_SELECT} WHERE s.id = ?`, saleId);
  if (!sale) throw new AppError(404, 'SALE_NOT_FOUND', 'Nota tidak ditemukan.');
  if (sale.sale_type !== 'credit') throw new AppError(400, 'NOT_CREDIT_SALE', 'Pembayaran hanya berlaku untuk penjualan bon.');
  if (sale.status !== 'posted') throw new AppError(409, 'SALE_NOT_PAYABLE', 'Nota ini tidak dapat dibayar.');
  if (!sale.customer_id) throw new AppError(400, 'CUSTOMER_REQUIRED', 'Nota bon tidak memiliki pelanggan.');
  const remaining = Math.max(0, sale.total - sale.returned_total - sale.paid_amount);
  if (remaining <= 0) throw new AppError(409, 'SALE_ALREADY_PAID', 'Bon ini sudah lunas.');
  if (body.amount > remaining) throw new AppError(400, 'PAYMENT_EXCEEDS_REMAINING', `Nominal melebihi sisa bon sebesar ${remaining}.`);
  const paymentId = uuid();
  const now = nowIso();
  const paymentAccount = await getOrCreateDefaultAccount(access.db, store.id, body.method === 'cash' ? 'cash' : 'bank');
  const paymentShift = body.method === 'cash' ? await getOpenShift(access.db, store.id) : null;
  try {
    await access.db.batch([
      access.db
        .prepare(
          `INSERT INTO customer_payments (id, store_id, customer_id, idempotency_key, amount, method, note, received_by, received_by_name, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(paymentId, store.id, sale.customer_id, body.idempotencyKey, body.amount, body.method, body.note ?? null, access.user.id, access.user.name, now),
      access.db.prepare('INSERT INTO payment_allocations (payment_id, sale_id, amount) VALUES (?, ?, ?)').bind(paymentId, saleId, body.amount),
      auditStatement(access.db, {
        actorType: auditType(access),
        actorId: access.user.id,
        actorName: access.user.name,
        action: 'payment.created',
        entityType: 'payment',
        entityId: paymentId,
        storeId: store.id,
        detail: { saleId, invoiceNo: sale.invoice_no, amount: body.amount, method: body.method },
      }),
      cashMovementStatement(access.db, {
        storeId: store.id, accountId: paymentAccount.id, shiftId: paymentShift?.id ?? null, direction: 'in', amount: body.amount,
        category: body.method === 'cash' ? 'Pembayaran piutang tunai' : 'Pembayaran piutang non-tunai',
        note: `${sale.invoice_no} · ${body.method}`, refType: 'customer_payment', refId: paymentId,
        createdBy: access.user.id, createdByName: access.user.name,
      }),
    ]);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (isUniqueConstraintError(error)) {
      const raced = await one<{ id: string }>(access.db, 'SELECT id FROM customer_payments WHERE idempotency_key = ?', body.idempotencyKey);
      if (raced) {
        const allocation = await one<{ sale_id: string }>(access.db, 'SELECT sale_id FROM payment_allocations WHERE payment_id = ?', raced.id);
        if (allocation?.sale_id === saleId) return ok(c, { sale: await loadSale(access.db, saleId), idempotent: true });
      }
      throw new AppError(409, 'DUPLICATE_PAYMENT', 'Pembayaran bentrok dengan data lain. Muat ulang lalu coba lagi.');
    }
    if (/CHECK constraint failed/i.test(message)) throw new AppError(409, 'PAYMENT_NOT_ALLOWED', 'Pembayaran tidak dapat disimpan karena bon sudah berubah atau melebihi sisa.');
    throw error;
  }
  return ok(c, { sale: await loadSale(access.db, saleId) }, 201);
});
