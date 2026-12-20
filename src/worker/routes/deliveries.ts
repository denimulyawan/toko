import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, TenantAccess } from '../types';
import { requireStoreAccess } from '../lib/auth';
import { auditStatement } from '../lib/audit';
import { uuid } from '../lib/crypto';
import { all, isUniqueConstraintError, nowIso, one } from '../lib/db';
import { AppError, ok, readJson } from '../lib/http';
import { MAX_QTY_MILLI, jakartaDateString } from '../../shared/domain';

function auditType(access: TenantAccess): 'user' | 'platform' {
  return access.platformMode ? 'platform' : 'user';
}
function requirePermission(access: TenantAccess, code: string) {
  if (!access.permissions.has(code)) throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki izin untuk tindakan ini.');
}

type DeliveryRow = {
  id: string; delivery_no: string; sale_id: string; invoice_no: string; customer_name: string | null; store_id: string; store_name: string;
  recipient_name: string; recipient_phone: string | null; address: string; driver_name: string; vehicle: string | null; note: string | null;
  status: 'prepared' | 'in_transit' | 'partial' | 'received' | 'cancelled'; cancel_reason: string | null;
  created_by_name: string; created_at: string; updated_at: string;
};
type DeliveryItemRow = {
  id: string; delivery_id: string; sale_item_id: string; product_name: string; unit_name: string;
  qty_milli: number; qty_received_milli: number;
};

const DELIVERY_SELECT = `SELECT d.id, d.delivery_no, d.sale_id, s.invoice_no, c.name AS customer_name, d.store_id, st.name AS store_name,
  d.recipient_name, d.recipient_phone, d.address, d.driver_name, d.vehicle, d.note, d.status, d.cancel_reason,
  d.created_by_name, d.created_at, d.updated_at
  FROM deliveries d JOIN sales s ON s.id = d.sale_id JOIN stores st ON st.id = d.store_id LEFT JOIN customers c ON c.id = s.customer_id`;

async function loadDelivery(db: D1Database, id: string) {
  const row = await one<DeliveryRow>(db, `${DELIVERY_SELECT} WHERE d.id = ?`, id);
  if (!row) return null;
  const items = await all<DeliveryItemRow>(db, 'SELECT * FROM delivery_items WHERE delivery_id = ? ORDER BY rowid', id);
  return {
    id: row.id, deliveryNo: row.delivery_no, saleId: row.sale_id, invoiceNo: row.invoice_no, customerName: row.customer_name,
    storeId: row.store_id, storeName: row.store_name, recipientName: row.recipient_name, recipientPhone: row.recipient_phone,
    address: row.address, driverName: row.driver_name, vehicle: row.vehicle, note: row.note, status: row.status,
    cancelReason: row.cancel_reason, createdByName: row.created_by_name, createdAt: row.created_at, updatedAt: row.updated_at,
    items: items.map((item) => ({
      id: item.id, saleItemId: item.sale_item_id, productName: item.product_name, unitName: item.unit_name,
      qtyMilli: item.qty_milli, qtyReceivedMilli: item.qty_received_milli,
    })),
  };
}

export const deliveriesRoutes = new Hono<AppEnv>();

deliveriesRoutes.get('/stores/:storeId/deliveries', async (c) => {
  const access = c.get('tenantAccess');
  requirePermission(access, 'store.delivery.view');
  const store = await requireStoreAccess(access, c.req.param('storeId'));
  const rows = await all<{ id: string }>(access.db, 'SELECT id FROM deliveries WHERE store_id = ? ORDER BY created_at DESC, id DESC LIMIT 100', store.id);
  const deliveries = [];
  for (const row of rows) {
    const delivery = await loadDelivery(access.db, row.id);
    if (delivery) deliveries.push(delivery);
  }
  return ok(c, { deliveries });
});

const createSchema = z.object({
  idempotencyKey: z.string().trim().min(8).max(120),
  saleId: z.string().min(1).max(100),
  recipientName: z.string().trim().min(2, 'Nama penerima wajib diisi.').max(150),
  recipientPhone: z.string().trim().max(40).nullable().optional(),
  address: z.string().trim().min(3, 'Alamat pengiriman wajib diisi.').max(500),
  driverName: z.string().trim().min(2, 'Nama pengemudi wajib diisi.').max(150),
  vehicle: z.string().trim().max(100).nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
  items: z.array(z.object({ saleItemId: z.string().min(1).max(100), qtyMilli: z.number().int().positive('Jumlah kirim harus lebih dari nol.').max(MAX_QTY_MILLI) })).min(1, 'Pilih minimal satu barang untuk dikirim.').max(100),
});

deliveriesRoutes.post('/stores/:storeId/deliveries', async (c) => {
  const access = c.get('tenantAccess');
  requirePermission(access, 'store.delivery.manage');
  const store = await requireStoreAccess(access, c.req.param('storeId'));
  const body = await readJson(c, createSchema);
  const existing = await one<{ id: string; store_id: string }>(access.db, 'SELECT id, store_id FROM deliveries WHERE idempotency_key = ?', body.idempotencyKey);
  if (existing) {
    if (existing.store_id === store.id) return ok(c, { delivery: await loadDelivery(access.db, existing.id), idempotent: true });
    throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'Kunci idempotensi sudah dipakai pengiriman lain.');
  }
  const sale = await one<{ id: string; invoice_no: string; store_id: string; status: string }>(access.db, 'SELECT id, invoice_no, store_id, status FROM sales WHERE id = ?', body.saleId);
  if (!sale || sale.store_id !== store.id) throw new AppError(404, 'SALE_NOT_FOUND', 'Nota tidak ditemukan di toko ini.');
  if (sale.status !== 'posted') throw new AppError(409, 'SALE_NOT_DELIVERABLE', 'Nota yang sudah dibatalkan tidak dapat dikirim.');
  if (new Set(body.items.map((item) => item.saleItemId)).size !== body.items.length) throw new AppError(400, 'DUPLICATE_ITEM', 'Baris barang kirim yang sama muncul lebih dari sekali.');
  const saleItems = await all<{ id: string; product_name: string; unit_name: string; qty_milli: number }>(access.db, 'SELECT id, product_name, unit_name, qty_milli FROM sale_items WHERE sale_id = ?', sale.id);
  const itemMap = new Map(saleItems.map((item) => [item.id, item]));
  for (const line of body.items) {
    const item = itemMap.get(line.saleItemId);
    if (!item) throw new AppError(400, 'ITEM_INVALID', 'Baris kirim bukan bagian dari nota ini.');
    const returned = await one<{ qty: number }>(access.db, 'SELECT COALESCE(SUM(qty_milli), 0) AS qty FROM sale_return_items WHERE sale_item_id = ?', item.id);
    const planned = await one<{ qty: number }>(
      access.db,
      `SELECT COALESCE(SUM(di.qty_milli), 0) AS qty FROM delivery_items di JOIN deliveries d ON d.id = di.delivery_id
        WHERE di.sale_item_id = ? AND d.status <> 'cancelled'`,
      item.id,
    );
    const available = item.qty_milli - (returned?.qty ?? 0) - (planned?.qty ?? 0);
    if (line.qtyMilli > available) throw new AppError(400, 'DELIVERY_EXCEEDS_SOLD', `Jumlah kirim ${item.product_name} melebihi sisa yang dapat dikirim (${available / 1000} ${item.unit_name}).`);
  }
  const period = jakartaDateString();
  const counter = await access.db
    .prepare(`INSERT INTO document_counters (store_id, doc_type, period, last_value) VALUES (?, 'delivery', ?, 1)
              ON CONFLICT(store_id, doc_type, period) DO UPDATE SET last_value = last_value + 1
              RETURNING last_value`)
    .bind(store.id, period)
    .first<{ last_value: number }>();
  if (!counter) throw new AppError(500, 'NUMBER_FAILED', 'Nomor pengiriman gagal dibuat. Silakan coba lagi.');
  const deliveryNo = `SJ-${store.code}-${period}-${String(counter.last_value).padStart(4, '0')}`;
  const deliveryId = uuid();
  const now = nowIso();
  const statements: D1PreparedStatement[] = [
    access.db
      .prepare(
        `INSERT INTO deliveries (id, delivery_no, idempotency_key, sale_id, store_id, recipient_name, recipient_phone, address, driver_name, vehicle, note, status, created_by, created_by_name, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'prepared', ?, ?, ?, ?)`,
      )
      .bind(deliveryId, deliveryNo, body.idempotencyKey, sale.id, store.id, body.recipientName, body.recipientPhone ?? null, body.address, body.driverName, body.vehicle ?? null, body.note ?? null, access.user.id, access.user.name, now, now),
  ];
  for (const line of body.items) {
    const item = itemMap.get(line.saleItemId)!;
    statements.push(
      access.db
        .prepare('INSERT INTO delivery_items (id, delivery_id, sale_item_id, product_name, unit_name, qty_milli, qty_received_milli) VALUES (?, ?, ?, ?, ?, ?, 0)')
        .bind(uuid(), deliveryId, item.id, item.product_name, item.unit_name, line.qtyMilli),
    );
  }
  statements.push(
    auditStatement(access.db, {
      actorType: auditType(access), actorId: access.user.id, actorName: access.user.name,
      action: 'delivery.created', entityType: 'delivery', entityId: deliveryId, storeId: store.id,
      detail: { deliveryNo, invoiceNo: sale.invoice_no, recipientName: body.recipientName, driverName: body.driverName },
    }),
  );
  try { await access.db.batch(statements); }
  catch (error) {
    if (isUniqueConstraintError(error)) {
      const raced = await one<{ id: string; store_id: string }>(access.db, 'SELECT id, store_id FROM deliveries WHERE idempotency_key = ?', body.idempotencyKey);
      if (raced && raced.store_id === store.id) return ok(c, { delivery: await loadDelivery(access.db, raced.id), idempotent: true });
      throw new AppError(409, 'DELIVERY_CONFLICT', 'Pengiriman bentrok dengan data lain. Muat ulang lalu coba lagi.');
    }
    throw error;
  }
  return ok(c, { delivery: await loadDelivery(access.db, deliveryId) }, 201);
});

async function requireDelivery(access: TenantAccess, storeId: string, deliveryId: string) {
  const delivery = await one<{ id: string; delivery_no: string; store_id: string; status: string; sale_id: string }>(access.db, 'SELECT id, delivery_no, store_id, status, sale_id FROM deliveries WHERE id = ? AND store_id = ?', deliveryId, storeId);
  if (!delivery) throw new AppError(404, 'DELIVERY_NOT_FOUND', 'Pengiriman tidak ditemukan di toko ini.');
  return delivery;
}

deliveriesRoutes.post('/stores/:storeId/deliveries/:deliveryId/dispatch', async (c) => {
  const access = c.get('tenantAccess');
  requirePermission(access, 'store.delivery.manage');
  const store = await requireStoreAccess(access, c.req.param('storeId'));
  const delivery = await requireDelivery(access, store.id, c.req.param('deliveryId'));
  if (delivery.status !== 'prepared') throw new AppError(409, 'DELIVERY_NOT_PREPARED', 'Hanya pengiriman berstatus disiapkan yang dapat dikirim.');
  const now = nowIso();
  await access.db.batch([
    access.db.prepare("UPDATE deliveries SET status = 'in_transit', updated_at = ? WHERE id = ?").bind(now, delivery.id),
    auditStatement(access.db, {
      actorType: auditType(access), actorId: access.user.id, actorName: access.user.name,
      action: 'delivery.dispatched', entityType: 'delivery', entityId: delivery.id, storeId: store.id,
      detail: { deliveryNo: delivery.delivery_no },
    }),
  ]);
  return ok(c, { delivery: await loadDelivery(access.db, delivery.id) });
});

const receiveSchema = z.object({
  items: z.array(z.object({ deliveryItemId: z.string().min(1).max(100), qtyMilli: z.number().int().positive('Jumlah diterima harus lebih dari nol.').max(MAX_QTY_MILLI) })).min(1).max(100),
});

deliveriesRoutes.post('/stores/:storeId/deliveries/:deliveryId/receive', async (c) => {
  const access = c.get('tenantAccess');
  requirePermission(access, 'store.delivery.manage');
  const store = await requireStoreAccess(access, c.req.param('storeId'));
  const delivery = await requireDelivery(access, store.id, c.req.param('deliveryId'));
  if (!['in_transit', 'partial'].includes(delivery.status)) throw new AppError(409, 'DELIVERY_NOT_ARRIVED', 'Pengiriman harus dalam perjalanan atau diterima sebagian untuk dicatat penerimaannya.');
  const body = await readJson(c, receiveSchema);
  const items = await all<DeliveryItemRow>(access.db, 'SELECT * FROM delivery_items WHERE delivery_id = ?', delivery.id);
  const byId = new Map(items.map((item) => [item.id, item]));
  if (new Set(body.items.map((line) => line.deliveryItemId)).size !== body.items.length) throw new AppError(400, 'DUPLICATE_ITEM', 'Baris penerimaan yang sama muncul lebih dari sekali.');
  const updated = new Map(items.map((item) => [item.id, item.qty_received_milli]));
  for (const line of body.items) {
    const item = byId.get(line.deliveryItemId);
    if (!item) throw new AppError(400, 'ITEM_INVALID', 'Baris penerimaan bukan milik pengiriman ini.');
    const remaining = item.qty_milli - item.qty_received_milli;
    if (line.qtyMilli > remaining) throw new AppError(400, 'RECEIVED_EXCEEDS_SENT', `Jumlah diterima ${item.product_name} melebihi sisa kirim (${remaining / 1000} ${item.unit_name}).`);
    updated.set(item.id, (updated.get(item.id) ?? 0) + line.qtyMilli);
  }
  const allReceived = items.every((item) => (updated.get(item.id) ?? 0) >= item.qty_milli);
  const status = allReceived ? 'received' : 'partial';
  const now = nowIso();
  const statements: D1PreparedStatement[] = [];
  for (const line of body.items) statements.push(access.db.prepare('UPDATE delivery_items SET qty_received_milli = qty_received_milli + ? WHERE id = ?').bind(line.qtyMilli, line.deliveryItemId));
  statements.push(
    access.db.prepare('UPDATE deliveries SET status = ?, updated_at = ? WHERE id = ?').bind(status, now, delivery.id),
    auditStatement(access.db, {
      actorType: auditType(access), actorId: access.user.id, actorName: access.user.name,
      action: 'delivery.received', entityType: 'delivery', entityId: delivery.id, storeId: store.id,
      detail: { deliveryNo: delivery.delivery_no, status, items: body.items.length },
    }),
  );
  await access.db.batch(statements);
  return ok(c, { delivery: await loadDelivery(access.db, delivery.id) });
});

deliveriesRoutes.post('/stores/:storeId/deliveries/:deliveryId/cancel', async (c) => {
  const access = c.get('tenantAccess');
  requirePermission(access, 'store.delivery.manage');
  const store = await requireStoreAccess(access, c.req.param('storeId'));
  const delivery = await requireDelivery(access, store.id, c.req.param('deliveryId'));
  if (['received', 'cancelled'].includes(delivery.status)) throw new AppError(409, 'DELIVERY_NOT_CANCELLABLE', 'Pengiriman yang sudah diterima atau dibatalkan tidak dapat dibatalkan.');
  const body = await readJson(c, z.object({ reason: z.string().trim().min(3, 'Alasan pembatalan pengiriman wajib diisi.').max(500) }));
  const now = nowIso();
  await access.db.batch([
    access.db.prepare("UPDATE deliveries SET status = 'cancelled', cancel_reason = ?, updated_at = ? WHERE id = ?").bind(body.reason, now, delivery.id),
    auditStatement(access.db, {
      actorType: auditType(access), actorId: access.user.id, actorName: access.user.name,
      action: 'delivery.cancelled', entityType: 'delivery', entityId: delivery.id, storeId: store.id,
      detail: { deliveryNo: delivery.delivery_no, reason: body.reason },
    }),
  ]);
  return ok(c, { delivery: await loadDelivery(access.db, delivery.id) });
});
