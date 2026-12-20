import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, TenantAccess } from '../types';
import { requireStoreAccess } from '../lib/auth';
import { auditStatement } from '../lib/audit';
import { uuid } from '../lib/crypto';
import { all, nowIso, one } from '../lib/db';
import { AppError, ok, readJson } from '../lib/http';
import { MAX_QTY_MILLI } from '../../shared/domain';

function auditType(access: TenantAccess): 'user' | 'platform' {
  return access.platformMode ? 'platform' : 'user';
}

function requirePermission(access: TenantAccess, code: string) {
  if (!access.permissions.has(code)) throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki izin untuk tindakan ini.');
}

type StockListRow = {
  product_id: string;
  sku: string;
  name: string;
  category: string | null;
  base_unit: string;
  qty_milli: number;
  min_stock_milli: number;
};
type MovementRow = { id: string; qty_milli: number };

async function currentStock(access: TenantAccess, storeId: string, productId: string) {
  const row = await one<{ qty_milli: number; min_stock_milli: number }>(
    access.db,
    'SELECT qty_milli, min_stock_milli FROM store_stocks WHERE store_id = ? AND product_id = ?',
    storeId,
    productId,
  );
  return { qtyMilli: row?.qty_milli ?? 0, minStockMilli: row?.min_stock_milli ?? 0 };
}

export const stockRoutes = new Hono<AppEnv>();

stockRoutes.get('/stores/:storeId/stocks', async (c) => {
  const access = c.get('tenantAccess');
  requirePermission(access, 'store.stock.view');
  const store = await requireStoreAccess(access, c.req.param('storeId'));
  const rows = await all<StockListRow>(
    access.db,
    `SELECT p.id AS product_id, p.sku, p.name, p.category, p.base_unit,
            COALESCE(ss.qty_milli, 0) AS qty_milli,
            COALESCE(ss.min_stock_milli, 0) AS min_stock_milli
     FROM products p
     LEFT JOIN store_stocks ss ON ss.product_id = p.id AND ss.store_id = ?
     WHERE p.item_type = 'goods'
     ORDER BY p.is_active DESC, p.name, p.id`,
    store.id,
  );
  return ok(c, {
    store: { id: store.id, code: store.code, name: store.name },
    stocks: rows.map((row) => ({
      productId: row.product_id,
      sku: row.sku,
      name: row.name,
      category: row.category,
      baseUnit: row.base_unit,
      qtyMilli: row.qty_milli,
      minStockMilli: row.min_stock_milli,
      isLow: row.min_stock_milli > 0 && row.qty_milli < row.min_stock_milli,
    })),
  });
});

const openingSchema = z.object({
  productId: z.string().min(1).max(100),
  qtyMilli: z.number().int('Jumlah harus bilangan bulat berskala 1000.').positive('Jumlah harus lebih dari nol.').max(MAX_QTY_MILLI),
  note: z.string().trim().max(300).optional().nullable(),
});

stockRoutes.post('/stores/:storeId/stocks/opening', async (c) => {
  const access = c.get('tenantAccess');
  requirePermission(access, 'store.stock.opening');
  const store = await requireStoreAccess(access, c.req.param('storeId'));
  const body = await readJson(c, openingSchema);
  const product = await one<{ id: string; name: string; item_type: string; is_active: number }>(
    access.db,
    'SELECT id, name, item_type, is_active FROM products WHERE id = ?',
    body.productId,
  );
  if (!product) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Barang tidak ditemukan.');
  if (product.item_type !== 'goods') throw new AppError(400, 'NOT_STOCK_ITEM', 'Barang jasa tidak memiliki stok.');
  if (product.is_active !== 1) throw new AppError(400, 'PRODUCT_INACTIVE', 'Barang sudah nonaktif.');
  const existing = await one<MovementRow>(
    access.db,
    "SELECT id, qty_milli FROM stock_movements WHERE store_id = ? AND product_id = ? AND movement_type = 'opening' LIMIT 1",
    store.id,
    body.productId,
  );
  if (existing) throw new AppError(409, 'STOCK_OPENING_EXISTS', 'Stok awal barang ini di toko tersebut sudah dicatat.');
  const movementId = uuid();
  const now = nowIso();
  await access.db.batch([
    access.db
      .prepare(
        `INSERT INTO stock_movements (id, store_id, product_id, qty_milli, movement_type, ref_type, ref_id, note, allow_negative, created_by, created_at)
         VALUES (?, ?, ?, ?, 'opening', 'opening', ?, ?, 0, ?, ?)`,
      )
      .bind(movementId, store.id, body.productId, body.qtyMilli, movementId, body.note?.trim() || null, access.user.id, now),
    auditStatement(access.db, {
      actorType: auditType(access),
      actorId: access.user.id,
      actorName: access.user.name,
      action: 'stock.opening_recorded',
      entityType: 'stock',
      entityId: `${store.id}:${product.id}`,
      storeId: store.id,
      detail: { productId: product.id, qtyMilli: body.qtyMilli, note: body.note ?? null },
    }),
  ]);
  return ok(c, { productId: product.id, storeId: store.id, ...(await currentStock(access, store.id, product.id)) }, 201);
});

const adjustSchema = z.object({
  productId: z.string().min(1).max(100),
  qtyMilli: z.number().int('Jumlah tidak valid.').refine((v) => v !== 0, 'Jumlah tidak boleh nol.').refine((v) => Math.abs(v) <= MAX_QTY_MILLI, 'Jumlah terlalu besar.'),
  note: z.string().trim().min(1, 'Catatan alasan penyesuaian wajib diisi.').max(300),
});

stockRoutes.post('/stores/:storeId/stocks/adjust', async (c) => {
  const access = c.get('tenantAccess');
  requirePermission(access, 'store.stock.adjust');
  const store = await requireStoreAccess(access, c.req.param('storeId'));
  const body = await readJson(c, adjustSchema);
  const product = await one<{ id: string; name: string; item_type: string }>(access.db, 'SELECT id, name, item_type FROM products WHERE id = ?', body.productId);
  if (!product) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Barang tidak ditemukan.');
  if (product.item_type !== 'goods') throw new AppError(400, 'NOT_STOCK_ITEM', 'Barang jasa tidak memiliki stok.');
  const mayGoNegative = access.permissions.has('store.stock.allow_negative');
  const movementId = uuid();
  const now = nowIso();
  try {
    await access.db.batch([
      access.db
        .prepare(
          `INSERT INTO stock_movements (id, store_id, product_id, qty_milli, movement_type, ref_type, ref_id, note, allow_negative, created_by, created_at)
           VALUES (?, ?, ?, ?, 'adjustment', 'adjustment', ?, ?, ?, ?, ?)`,
        )
        .bind(movementId, store.id, body.productId, body.qtyMilli, movementId, body.note, mayGoNegative && body.qtyMilli < 0 ? 1 : 0, access.user.id, now),
      auditStatement(access.db, {
        actorType: auditType(access),
        actorId: access.user.id,
        actorName: access.user.name,
        action: 'stock.adjusted',
        entityType: 'stock',
        entityId: `${store.id}:${product.id}`,
        storeId: store.id,
        detail: { productId: product.id, qtyMilli: body.qtyMilli, note: body.note },
      }),
    ]);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/STOCK_NEGATIVE/.test(message)) {
      throw new AppError(409, 'STOCK_INSUFFICIENT', `Stok ${product.name} tidak cukup untuk dikurangi sebesar ${Math.abs(body.qtyMilli) / 1000}.`);
    }
    throw error;
  }
  return ok(c, { productId: product.id, storeId: store.id, ...(await currentStock(access, store.id, product.id)) });
});
