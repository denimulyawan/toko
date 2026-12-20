import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, TenantUserRow } from '../types';
import { requireRoles, requireTenantAuth } from '../lib/auth';
import { auditStatement } from '../lib/audit';
import { uuid } from '../lib/crypto';
import {
  all,
  isStockConstraintError,
  isUniqueConstraintError,
  nowIso,
  one,
  placeholders,
} from '../lib/db';
import { AppError, ok, readJson } from '../lib/http';
import {
  RECEIVABLE_SELECT,
  SALE_SELECT,
  loadSale,
  toReceivable,
  toSale,
  type ReceivableJoinRow,
  type SaleJoinRow,
} from '../lib/sales';
import { branchScope, requireActiveBranch } from '../lib/tenant';
import type { BranchRow, CustomerRow, ProductRow } from '../lib/tenant';
import {
  MAX_PRICE,
  MAX_QTY_MILLI,
  calculateLine,
  formatQty,
  isValidDateOnly,
  jakartaDateString,
  jakartaDayRange,
  priceForLevel,
} from '../../shared/domain';

const idSchema = z.string().min(1).max(100);
const idempotencySchema = z.string().trim().min(8, 'Kunci idempotensi tidak valid.').max(120);

const saleItemSchema = z.object({
  productId: idSchema,
  qtyMilli: z.number().int('Jumlah tidak valid.').positive('Jumlah harus lebih dari nol.').max(MAX_QTY_MILLI),
});

const saleCreateSchema = z.object({
  idempotencyKey: idempotencySchema,
  branchId: idSchema,
  customerId: idSchema.nullable().optional(),
  saleType: z.enum(['cash', 'credit']),
  items: z.array(saleItemSchema).min(1, 'Keranjang masih kosong.').max(100),
  cashReceived: z.number().int('Uang diterima harus bilangan bulat Rupiah.').min(0).max(MAX_PRICE).nullable().optional(),
  downPayment: z.number().int('DP harus bilangan bulat Rupiah.').min(0).max(MAX_PRICE).optional(),
  dueDate: z.string().nullable().optional(),
});

const paymentCreateSchema = z.object({
  idempotencyKey: idempotencySchema,
  amount: z.number().int('Nominal harus bilangan bulat Rupiah.').positive('Nominal harus lebih dari nol.').max(MAX_PRICE),
  method: z.enum(['cash', 'transfer']),
  note: z.string().trim().max(300).nullable().optional(),
});

function localDateRange(dateOnly: string): { startUtc: string; endUtc: string } {
  const start = new Date(`${dateOnly}T00:00:00+07:00`);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { startUtc: start.toISOString(), endUtc: end.toISOString() };
}

export const saleRoutes = new Hono<AppEnv>();
saleRoutes.use('*', requireTenantAuth);

saleRoutes.post('/', async (c) => {
  const db = c.get('tenantDb');
  const user = c.get('tenantUser');
  const body = await readJson(c, saleCreateSchema);
  const branch = await requireActiveBranch(db, user, body.branchId);

  const existingByKey = await one<{ id: string; cashier_id: string }>(
    db,
    'SELECT id, cashier_id FROM sales WHERE idempotency_key = ?',
    body.idempotencyKey,
  );
  if (existingByKey) {
    if (existingByKey.cashier_id !== user.id) {
      throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'Kunci idempotensi sudah dipakai transaksi lain.');
    }
    return ok(c, { sale: await loadSale(db, existingByKey.id), idempotent: true });
  }

  if (new Set(body.items.map((item) => item.productId)).size !== body.items.length) {
    throw new AppError(400, 'DUPLICATE_ITEM', 'Barang yang sama muncul lebih dari sekali. Gabungkan jumlahnya terlebih dahulu.');
  }

  const customerId = body.customerId?.trim() || null;
  let customer: CustomerRow | null = null;
  if (customerId) {
    customer = await one<CustomerRow>(db, 'SELECT * FROM customers WHERE id = ? AND is_active = 1', customerId);
    if (!customer) throw new AppError(400, 'CUSTOMER_INVALID', 'Pelanggan tidak ditemukan atau tidak aktif.', { customerId: 'Pilih pelanggan yang aktif.' });
  }

  const productIds = body.items.map((item) => item.productId);
  const products = await all<ProductRow>(
    db,
    `SELECT * FROM products WHERE id IN (${placeholders(productIds.length)})`,
    ...productIds,
  );
  const productMap = new Map(products.map((product) => [product.id, product]));
  for (const item of body.items) {
    const product = productMap.get(item.productId);
    if (!product || product.is_active !== 1) {
      throw new AppError(400, 'PRODUCT_INVALID', 'Ada barang yang tidak ditemukan atau sudah tidak aktif.');
    }
  }

  const today = jakartaDateString();
  let dueDate: string | null = null;
  if (body.saleType === 'credit') {
    if (!customer) {
      throw new AppError(400, 'CUSTOMER_REQUIRED', 'Pelanggan wajib dipilih untuk penjualan bon.', { customerId: 'Wajib dipilih untuk bon.' });
    }
    if (!body.dueDate || !isValidDateOnly(body.dueDate)) {
      throw new AppError(400, 'DUE_DATE_REQUIRED', 'Tanggal jatuh tempo wajib diisi dengan benar.', { dueDate: 'Tanggal jatuh tempo tidak valid.' });
    }
    if (body.dueDate < today) {
      throw new AppError(400, 'DUE_DATE_PAST', 'Tanggal jatuh tempo tidak boleh sebelum hari ini.', { dueDate: 'Tidak boleh sebelum hari ini.' });
    }
    dueDate = body.dueDate;
  }

  const priceLevel = customer?.price_level ?? 'retail';
  const calculated = body.items.map((item) => {
    const product = productMap.get(item.productId)!;
    const unitPrice = priceForLevel(
      { priceRetail: product.price_retail, priceWholesale: product.price_wholesale, priceProject: product.price_project },
      priceLevel,
    );
    const line = calculateLine(item.qtyMilli, product.conversion_factor_milli, unitPrice);
    return { ...item, product, unitPrice, ...line };
  });
  const total = calculated.reduce((sum, item) => sum + item.lineTotal, 0);
  if (total > MAX_PRICE) throw new AppError(400, 'TOTAL_TOO_LARGE', 'Nilai transaksi melebihi batas yang didukung.');
  const subtotal = total;

  // Pastikan stok cukup sebelum menyentuh database. Trigger/CHECK tetap menjadi pengaman terakhir saat balapan.
  const stockRows = await all<{ product_id: string; qty_milli: number }>(
    db,
    `SELECT product_id, qty_milli FROM branch_stocks WHERE branch_id = ? AND product_id IN (${placeholders(productIds.length)})`,
    branch.id,
    ...productIds,
  );
  const stockMap = new Map(stockRows.map((row) => [row.product_id, row.qty_milli]));
  for (const item of calculated) {
    const available = stockMap.get(item.product.id) ?? 0;
    if (item.qtyBaseMilli > available) {
      throw new AppError(
        409,
        'STOCK_INSUFFICIENT',
        `Stok ${item.product.name} di ${branch.name} tidak cukup. Tersedia ${formatQty(available)} ${item.product.base_unit}, dibutuhkan ${formatQty(item.qtyBaseMilli)} ${item.product.base_unit}.`,
      );
    }
  }

  let paidAmount = 0;
  let cashReceived: number | null = null;
  let changeAmount = 0;
  if (body.saleType === 'cash') {
    if (body.cashReceived === null || body.cashReceived === undefined) {
      throw new AppError(400, 'CASH_REQUIRED', 'Uang diterima wajib diisi.', { cashReceived: 'Wajib diisi.' });
    }
    if (body.cashReceived < total) {
      throw new AppError(400, 'CASH_INSUFFICIENT', 'Uang diterima kurang dari total belanja.', { cashReceived: 'Uang diterima kurang dari total.' });
    }
    paidAmount = total;
    cashReceived = body.cashReceived;
    changeAmount = cashReceived - total;
  } else {
    const downPayment = body.downPayment ?? 0;
    if (downPayment > total) {
      throw new AppError(400, 'DOWN_PAYMENT_TOO_LARGE', 'DP tidak boleh melebihi total belanja.', { downPayment: 'DP melebihi total.' });
    }
    paidAmount = downPayment;
  }

  let creditWarning: string | null = null;
  if (customer && customer.credit_limit > 0) {
    const outstandingRow = await one<{ total: number }>(
      db,
      `SELECT COALESCE(SUM(total - paid_amount), 0) AS total FROM sales
       WHERE customer_id = ? AND sale_type = 'credit' AND status = 'posted' AND total > paid_amount`,
      customer.id,
    );
    const outstanding = outstandingRow?.total ?? 0;
    const newRemaining = total - paidAmount;
    if (outstanding + newRemaining > customer.credit_limit) {
      creditWarning = `Bon ${customer.name} setelah transaksi ini melebihi batas bon sebesar Rp${new Intl.NumberFormat('id-ID').format(customer.credit_limit)}.`;
    }
  }

  const now = nowIso();
  const period = jakartaDateString();
  let seq: number | undefined;
  try {
    const counter = await db
      .prepare(
        `INSERT INTO document_counters (branch_id, doc_type, period, last_value)
         VALUES (?, 'sale', ?, 1)
         ON CONFLICT(branch_id, doc_type, period) DO UPDATE SET last_value = last_value + 1
         RETURNING last_value`,
      )
      .bind(branch.id, period)
      .first<{ last_value: number }>();
    seq = counter?.last_value;
  } catch (error) {
    console.error('Gagal mengambil nomor nota', error);
  }
  if (!seq) throw new AppError(500, 'INVOICE_NUMBER_FAILED', 'Nomor nota gagal dibuat. Silakan coba lagi.');
  const invoiceNo = `INV-${branch.code}-${period}-${String(seq).padStart(4, '0')}`;

  const saleId = uuid();
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO sales (id, invoice_no, idempotency_key, branch_id, cashier_id, customer_id, sale_type,
           subtotal, total, paid_amount, cash_received, change_amount, due_date, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'posted', ?)`,
      )
      .bind(
        saleId,
        invoiceNo,
        body.idempotencyKey,
        branch.id,
        user.id,
        customer?.id ?? null,
        body.saleType,
        subtotal,
        total,
        paidAmount,
        cashReceived,
        changeAmount,
        dueDate,
        now,
      ),
  ];

  for (const item of calculated) {
    statements.push(
      db
        .prepare(
          `INSERT INTO sale_items (id, sale_id, product_id, product_name, sku, sell_unit, base_unit,
             conversion_factor_milli, qty_milli, qty_base_milli, unit_price, line_total, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          uuid(),
          saleId,
          item.product.id,
          item.product.name,
          item.product.sku,
          item.product.sell_unit,
          item.product.base_unit,
          item.product.conversion_factor_milli,
          item.qtyMilli,
          item.qtyBaseMilli,
          item.unitPrice,
          item.lineTotal,
          now,
        ),
      db
        .prepare(
          `INSERT INTO stock_movements (id, branch_id, product_id, qty_milli, movement_type, ref_type, ref_id, note, created_by, created_at)
           VALUES (?, ?, ?, ?, 'sale', 'sale', ?, ?, ?, ?)`,
        )
        .bind(
          uuid(),
          branch.id,
          item.product.id,
          -item.qtyBaseMilli,
          saleId,
          `Penjualan ${invoiceNo}`,
          user.id,
          now,
        ),
    );
  }

  statements.push(
    auditStatement(db, {
      actorType: 'user',
      actorId: user.id,
      actorName: user.name,
      action: 'sale.created',
      entityType: 'sale',
      entityId: saleId,
      detail: { invoiceNo, saleType: body.saleType, total, paidAmount, branchId: branch.id, customerId: customer?.id ?? null },
    }),
  );

  try {
    await db.batch(statements);
  } catch (error) {
    console.error('Sale batch failed', error);
    if (isUniqueConstraintError(error)) {
      const raced = await one<{ id: string; cashier_id: string }>(
        db,
        'SELECT id, cashier_id FROM sales WHERE idempotency_key = ?',
        body.idempotencyKey,
      );
      if (raced && raced.cashier_id === user.id) {
        return ok(c, { sale: await loadSale(db, raced.id), idempotent: true });
      }
      throw new AppError(409, 'DUPLICATE_TRANSACTION', 'Transaksi bentrok dengan data lain. Muat ulang halaman lalu coba lagi.');
    }
    if (isStockConstraintError(error)) {
      throw new AppError(409, 'STOCK_INSUFFICIENT', 'Stok salah satu barang tidak cukup di cabang ini. Muat ulang data barang lalu coba lagi.');
    }
    if (error instanceof Error && /CHECK constraint failed/i.test(error.message)) {
      console.error('Check constraint saat penjualan', error);
      throw new AppError(400, 'SALE_CONSTRAINT', 'Data penjualan tidak memenuhi aturan. Periksa kembali nominal dan jenis transaksi.');
    }
    throw error;
  }

  const sale = await loadSale(db, saleId);
  return ok(c, { sale, warning: creditWarning }, 201);
});

saleRoutes.get('/', async (c) => {
  const db = c.get('tenantDb');
  const user = c.get('tenantUser');
  const requestedBranch = c.req.query('branchId') ?? null;
  const scope = await branchScope(db, user, 's', requestedBranch);
  const rows = await all<SaleJoinRow>(
    db,
    `${SALE_SELECT} WHERE s.status = 'posted'${scope.sql} ORDER BY s.created_at DESC, s.id DESC LIMIT 100`,
    ...scope.params,
  );
  return ok(c, { sales: rows.map(toSale) });
});

saleRoutes.get('/:id', async (c) => {
  const db = c.get('tenantDb');
  const user = c.get('tenantUser');
  const sale = await loadSale(db, c.req.param('id'));
  if (!sale) throw new AppError(404, 'SALE_NOT_FOUND', 'Nota tidak ditemukan.');
  if (!user.branchIds.includes(sale.branchId)) throw new AppError(403, 'BRANCH_FORBIDDEN', 'Anda tidak berhak membuka nota cabang ini.');
  return ok(c, { sale });
});

// ---------------------------------------------------------------- Piutang

export const receivableRoutes = new Hono<AppEnv>();
receivableRoutes.use('*', requireTenantAuth);

receivableRoutes.get('/', async (c) => {
  const db = c.get('tenantDb');
  const user = c.get('tenantUser');
  const requestedBranch = c.req.query('branchId') ?? null;
  const scope = await branchScope(db, user, 's', requestedBranch);
  const rows = await all<ReceivableJoinRow>(
    db,
    `${RECEIVABLE_SELECT}
     WHERE s.sale_type = 'credit' AND s.status = 'posted' AND s.total > s.paid_amount${scope.sql}
     ORDER BY s.due_date ASC, s.created_at ASC`,
    ...scope.params,
  );
  return ok(c, { receivables: rows.map((row) => toReceivable(row)) });
});

receivableRoutes.post('/:saleId/payments', async (c) => {
  const db = c.get('tenantDb');
  const user = c.get('tenantUser');
  const saleId = c.req.param('saleId');
  const body = await readJson(c, paymentCreateSchema);
  const existingPayment = await one<{ id: string; sale_id: string; received_by: string }>(
    db,
    'SELECT id, sale_id, received_by FROM payments WHERE idempotency_key = ?',
    body.idempotencyKey,
  );
  if (existingPayment) {
    if (existingPayment.sale_id !== saleId || existingPayment.received_by !== user.id) {
      throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'Kunci idempotensi sudah dipakai transaksi lain.');
    }
    return ok(c, { sale: await loadSale(db, saleId), idempotent: true });
  }

  const saleRow = await one<SaleJoinRow>(db, `${SALE_SELECT} WHERE s.id = ?`, saleId);
  if (!saleRow) throw new AppError(404, 'SALE_NOT_FOUND', 'Nota tidak ditemukan.');
  if (!user.branchIds.includes(saleRow.branch_id)) {
    throw new AppError(403, 'BRANCH_FORBIDDEN', 'Anda tidak berhak mencatat pembayaran untuk cabang ini.');
  }
  if (saleRow.sale_type !== 'credit') throw new AppError(400, 'NOT_CREDIT_SALE', 'Pembayaran bon hanya berlaku untuk penjualan bon.');
  if (saleRow.status !== 'posted') throw new AppError(409, 'SALE_NOT_PAYABLE', 'Nota ini tidak dapat dibayar.');
  const remaining = saleRow.total - saleRow.paid_amount;
  if (remaining <= 0) throw new AppError(409, 'SALE_ALREADY_PAID', 'Bon ini sudah lunas.');
  if (body.amount > remaining) {
    throw new AppError(400, 'PAYMENT_EXCEEDS_REMAINING', `Nominal melebihi sisa bon sebesar Rp${new Intl.NumberFormat('id-ID').format(remaining)}.`, {
      amount: 'Melebihi sisa bon.',
    });
  }

  const now = nowIso();
  const paymentId = uuid();
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO payments (id, sale_id, idempotency_key, amount, method, note, received_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(paymentId, saleId, body.idempotencyKey, body.amount, body.method, body.note ?? null, user.id, now),
      auditStatement(db, {
        actorType: 'user',
        actorId: user.id,
        actorName: user.name,
        action: 'payment.created',
        entityType: 'payment',
        entityId: paymentId,
        detail: { saleId, invoiceNo: saleRow.invoice_no, amount: body.amount, method: body.method },
      }),
    ]);
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      const raced = await one<{ id: string; sale_id: string; received_by: string }>(
        db,
        'SELECT id, sale_id, received_by FROM payments WHERE idempotency_key = ?',
        body.idempotencyKey,
      );
      if (raced && raced.sale_id === saleId && raced.received_by === user.id) {
        return ok(c, { sale: await loadSale(db, saleId), idempotent: true });
      }
      throw new AppError(409, 'DUPLICATE_PAYMENT', 'Pembayaran bentrok dengan data lain. Muat ulang lalu coba lagi.');
    }
    if (error instanceof Error && /CHECK constraint failed|SALE_NOT_PAYABLE/i.test(error.message)) {
      throw new AppError(409, 'PAYMENT_NOT_ALLOWED', 'Pembayaran tidak dapat disimpan karena bon sudah berubah atau melebihi sisa. Muat ulang data bon.');
    }
    throw error;
  }
  return ok(c, { sale: await loadSale(db, saleId) }, 201);
});

// ---------------------------------------------------------------- Laporan

export const reportRoutes = new Hono<AppEnv>();
reportRoutes.use('*', requireTenantAuth);
reportRoutes.use('*', requireRoles('owner', 'admin'));

reportRoutes.get('/summary', async (c) => {
  const db = c.get('tenantDb');
  const user = c.get('tenantUser');
  const branchId = c.req.query('branchId') || null;
  if (branchId) await requireActiveBranch(db, user, branchId);
  const branchFilter = branchId ? ' AND s.branch_id = ?' : '';
  const branchParams = branchId ? [branchId] : [];
  const { date, startUtc, endUtc } = jakartaDayRange(new Date());

  const salesToday = await one<{ count: number; total: number }>(
    db,
    `SELECT COUNT(*) AS count, COALESCE(SUM(s.total), 0) AS total FROM sales s
     WHERE s.status = 'posted' AND s.created_at >= ? AND s.created_at < ?${branchFilter}`,
    startUtc,
    endUtc,
    ...branchParams,
  );
  const receivables = await one<{ count: number; total: number }>(
    db,
    `SELECT COUNT(*) AS count, COALESCE(SUM(s.total - s.paid_amount), 0) AS total FROM sales s
     WHERE s.sale_type = 'credit' AND s.status = 'posted' AND s.total > s.paid_amount${branchFilter}`,
    ...branchParams,
  );
  const lowStock = await one<{ count: number }>(
    db,
    `SELECT COUNT(*) AS count
     FROM products p JOIN branches b ON b.is_active = 1
     LEFT JOIN branch_stocks bs ON bs.product_id = p.id AND bs.branch_id = b.id
     WHERE p.is_active = 1 AND p.min_stock_milli > 0 AND COALESCE(bs.qty_milli, 0) < p.min_stock_milli
     ${branchId ? 'AND b.id = ?' : ''}`,
    ...branchParams,
  );
  const recentSales = await all<SaleJoinRow>(
    db,
    `${SALE_SELECT} WHERE s.status = 'posted'${branchFilter} ORDER BY s.created_at DESC, s.id DESC LIMIT 5`,
    ...branchParams,
  );
  const dueReceivables = await all<ReceivableJoinRow>(
    db,
    `${RECEIVABLE_SELECT}
     WHERE s.sale_type = 'credit' AND s.status = 'posted' AND s.total > s.paid_amount${branchFilter}
     ORDER BY s.due_date ASC, s.created_at ASC LIMIT 5`,
    ...branchParams,
  );
  return ok(c, {
    summary: {
      date,
      branchId,
      salesCount: salesToday?.count ?? 0,
      salesTotal: salesToday?.total ?? 0,
      receivablesTotal: receivables?.total ?? 0,
      receivablesCount: receivables?.count ?? 0,
      lowStockCount: lowStock?.count ?? 0,
      recentSales: recentSales.map(toSale),
      dueReceivables: dueReceivables.map((row) => toReceivable(row)),
    },
  });
});

reportRoutes.get('/sales', async (c) => {
  const db = c.get('tenantDb');
  const user = c.get('tenantUser');
  const requestedBranch = c.req.query('branchId') || null;
  const date = c.req.query('date') || jakartaDateString();
  if (!isValidDateOnly(date)) throw new AppError(400, 'INVALID_DATE', 'Tanggal laporan tidak valid.');
  if (requestedBranch) await requireActiveBranch(db, user, requestedBranch);
  const { startUtc, endUtc } = localDateRange(date);
  const branchFilter = requestedBranch ? ' AND s.branch_id = ?' : '';
  const params = requestedBranch ? [startUtc, endUtc, requestedBranch] : [startUtc, endUtc];
  const rows = await all<SaleJoinRow>(
    db,
    `${SALE_SELECT} WHERE s.status = 'posted' AND s.created_at >= ? AND s.created_at < ?${branchFilter}
     ORDER BY s.created_at DESC, s.id DESC LIMIT 500`,
    ...params,
  );
  return ok(c, { date, sales: rows.map(toSale) });
});

reportRoutes.get('/stock', async (c) => {
  const db = c.get('tenantDb');
  const user = c.get('tenantUser');
  const requestedBranch = c.req.query('branchId') || null;
  if (requestedBranch) await requireActiveBranch(db, user, requestedBranch);
  const branchFilter = requestedBranch ? ' AND b.id = ?' : '';
  const params = requestedBranch ? [requestedBranch] : [];
  const rows = await all<{
    branch_id: string;
    branch_name: string;
    product_id: string;
    sku: string;
    product_name: string;
    base_unit: string;
    sell_unit: string;
    min_stock_milli: number;
    qty_milli: number;
  }>(
    db,
    `SELECT b.id AS branch_id, b.name AS branch_name, p.id AS product_id, p.sku, p.name AS product_name,
            p.base_unit, p.sell_unit, p.min_stock_milli, COALESCE(bs.qty_milli, 0) AS qty_milli
     FROM branches b CROSS JOIN products p
     LEFT JOIN branch_stocks bs ON bs.branch_id = b.id AND bs.product_id = p.id
     WHERE b.is_active = 1 AND p.is_active = 1${branchFilter}
     ORDER BY b.name, p.name`,
    ...params,
  );
  return ok(c, {
    stocks: rows.map((r) => ({
      branchId: r.branch_id,
      branchName: r.branch_name,
      productId: r.product_id,
      sku: r.sku,
      productName: r.product_name,
      baseUnit: r.base_unit,
      sellUnit: r.sell_unit,
      minStockMilli: r.min_stock_milli,
      qtyMilli: r.qty_milli,
      isLow: r.min_stock_milli > 0 && r.qty_milli < r.min_stock_milli,
    })),
  });
});

// ---------------------------------------------------------------- Audit log

export const auditRoutes = new Hono<AppEnv>();
auditRoutes.use('*', requireTenantAuth);
auditRoutes.use('*', requireRoles('owner', 'admin'));
auditRoutes.get('/', async (c) => {
  const db = c.get('tenantDb');
  const rows = await all<{
    id: string;
    actor_type: string;
    actor_name: string | null;
    action: string;
    entity_type: string | null;
    entity_id: string | null;
    detail: string | null;
    created_at: string;
  }>(db, 'SELECT * FROM audit_logs ORDER BY created_at DESC, id DESC LIMIT 100');
  return ok(c, {
    auditLogs: rows.map((r) => ({
      id: r.id,
      actorType: r.actor_type,
      actorName: r.actor_name,
      action: r.action,
      entityType: r.entity_type,
      entityId: r.entity_id,
      detail: r.detail,
      createdAt: r.created_at,
    })),
  });
});
