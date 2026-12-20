import { Hono } from 'hono';
import type { AppEnv } from '../types';
import { requireStoreAccess } from '../lib/auth';
import { all, one } from '../lib/db';
import { AppError, ok } from '../lib/http';
import { isValidDateOnly, jakartaDateString } from '../../shared/domain';

export const reportsRoutes = new Hono<AppEnv>();

reportsRoutes.get('/stores/:storeId/reports/summary', async (c) => {
  const access = c.get('tenantAccess');
  if (!access.permissions.has('store.reports.view')) throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki izin melihat laporan toko.');
  const store = await requireStoreAccess(access, c.req.param('storeId'));
  const today = jakartaDateString();
  const from = c.req.query('from') ?? `${today.slice(0, 8)}01`;
  const to = c.req.query('to') ?? today;
  if (!isValidDateOnly(from) || !isValidDateOnly(to)) throw new AppError(400, 'DATE_INVALID', 'Tanggal laporan tidak valid.');
  if (from > to) throw new AppError(400, 'DATE_RANGE_INVALID', 'Tanggal awal tidak boleh setelah tanggal akhir.');
  const range = [from, to];
  const summary = await one<{ count: number; gross: number; discount: number; net: number; cash_count: number; cash_total: number; credit_count: number; credit_total: number }>(
    access.db,
    `SELECT COUNT(*) AS count,
            COALESCE(SUM(total + discount), 0) AS gross,
            COALESCE(SUM(discount), 0) AS discount,
            COALESCE(SUM(total), 0) AS net,
            COALESCE(SUM(CASE WHEN sale_type = 'cash' THEN 1 ELSE 0 END), 0) AS cash_count,
            COALESCE(SUM(CASE WHEN sale_type = 'cash' THEN total ELSE 0 END), 0) AS cash_total,
            COALESCE(SUM(CASE WHEN sale_type = 'credit' THEN 1 ELSE 0 END), 0) AS credit_count,
            COALESCE(SUM(CASE WHEN sale_type = 'credit' THEN total ELSE 0 END), 0) AS credit_total
       FROM sales
      WHERE store_id = ? AND status = 'posted'
        AND date(created_at, '+7 hours') BETWEEN ? AND ?`,
    store.id,
    ...range,
  );
  const daily = await all<{ day: string; count: number; total: number }>(
    access.db,
    `SELECT date(created_at, '+7 hours') AS day, COUNT(*) AS count, COALESCE(SUM(total), 0) AS total
       FROM sales WHERE store_id = ? AND status = 'posted'
        AND date(created_at, '+7 hours') BETWEEN ? AND ?
      GROUP BY date(created_at, '+7 hours') ORDER BY day DESC`,
    store.id,
    ...range,
  );
  const topProducts = await all<{ product_id: string; product_name: string; unit_name: string; qty_milli: number; total: number }>(
    access.db,
    `SELECT si.product_id, si.product_name, si.unit_name, COALESCE(SUM(si.qty_milli), 0) AS qty_milli, COALESCE(SUM(si.line_total), 0) AS total
       FROM sale_items si JOIN sales s ON s.id = si.sale_id
      WHERE s.store_id = ? AND s.status = 'posted'
        AND date(s.created_at, '+7 hours') BETWEEN ? AND ?
      GROUP BY si.product_id, si.product_name, si.unit_name
      ORDER BY total DESC, si.product_name LIMIT 10`,
    store.id,
    ...range,
  );
  const receivables = await one<{ total: number }>(
    access.db,
    `SELECT COALESCE(SUM(total - returned_total - paid_amount), 0) AS total
       FROM sales WHERE sale_type = 'credit' AND status = 'posted' AND total > returned_total + paid_amount`,
  );
  const payables = await one<{ total: number }>(
    access.db,
    `SELECT COALESCE(SUM(received_total - returned_total - paid_amount), 0) AS total
       FROM purchases WHERE store_id = ? AND status IN ('partial', 'received') AND received_total > returned_total + paid_amount`,
    store.id,
  );
  const lowStock = await one<{ count: number }>(
    access.db,
    `SELECT COUNT(*) AS count FROM store_stocks
      WHERE store_id = ? AND min_stock_milli > 0 AND qty_milli < min_stock_milli`,
    store.id,
  );
  return ok(c, {
    store: { id: store.id, code: store.code, name: store.name },
    range: { from, to },
    summary: {
      count: summary?.count ?? 0,
      gross: summary?.gross ?? 0,
      discount: summary?.discount ?? 0,
      net: summary?.net ?? 0,
      cashCount: summary?.cash_count ?? 0,
      cashTotal: summary?.cash_total ?? 0,
      creditCount: summary?.credit_count ?? 0,
      creditTotal: summary?.credit_total ?? 0,
    },
    daily: daily.map((row) => ({ date: row.day, count: row.count, total: row.total })),
    topProducts: topProducts.map((row) => ({ productId: row.product_id, productName: row.product_name, unitName: row.unit_name, qtyMilli: row.qty_milli, total: row.total })),
    receivablesTotal: receivables?.total ?? 0,
    payablesTotal: payables?.total ?? 0,
    lowStockCount: lowStock?.count ?? 0,
  });
});
