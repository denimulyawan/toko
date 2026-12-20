import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, TenantAccess } from '../types';
import { requireStoreAccess, storeAllowed } from '../lib/auth';
import { auditStatement } from '../lib/audit';
import { uuid } from '../lib/crypto';
import { all, isUniqueConstraintError, nowIso, one } from '../lib/db';
import { AppError, ok, readJson } from '../lib/http';
import { MAX_QTY_MILLI, jakartaDateString, roundHalfUpDiv } from '../../shared/domain';

function auditType(access: TenantAccess): 'user' | 'platform' {
  return access.platformMode ? 'platform' : 'user';
}
function requirePermission(access: TenantAccess, code: string) {
  if (!access.permissions.has(code)) throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki izin untuk tindakan ini.');
}

type TransferRow = {
  id: string; transfer_no: string; source_store_id: string; source_name: string; destination_store_id: string; destination_name: string;
  status: 'in_transit' | 'received'; note: string | null; created_by_name: string; created_at: string;
  received_by_name: string | null; received_at: string | null; receive_note: string | null;
};
type ItemRow = {
  id: string; transfer_id: string; product_id: string; product_name: string; sku: string; base_unit: string;
  qty_sent_milli: number; qty_received_milli: number; unit_cost_milli: number;
};

const TRANSFER_SELECT = `SELECT t.id, t.transfer_no, t.source_store_id, ss.name AS source_name, t.destination_store_id, ds.name AS destination_name,
  t.status, t.note, t.created_by_name, t.created_at, t.received_by_name, t.received_at, t.receive_note
  FROM stock_transfers t JOIN stores ss ON ss.id = t.source_store_id JOIN stores ds ON ds.id = t.destination_store_id`;

async function loadTransfer(db: D1Database, id: string, storeId: string) {
  const row = await one<TransferRow>(db, `${TRANSFER_SELECT} WHERE t.id = ?`, id);
  if (!row) return null;
  const items = await all<ItemRow>(db, 'SELECT * FROM stock_transfer_items WHERE transfer_id = ? ORDER BY rowid', id);
  return {
    id: row.id, transferNo: row.transfer_no, sourceStoreId: row.source_store_id, sourceStoreName: row.source_name,
    destinationStoreId: row.destination_store_id, destinationStoreName: row.destination_name,
    direction: row.source_store_id === storeId ? 'out' : 'in',
    otherStoreName: row.source_store_id === storeId ? row.destination_name : row.source_name,
    status: row.status, note: row.note, createdByName: row.created_by_name, createdAt: row.created_at,
    receivedByName: row.received_by_name, receivedAt: row.received_at, receiveNote: row.receive_note,
    items: items.map((item) => ({
      id: item.id, productId: item.product_id, productName: item.product_name, sku: item.sku, baseUnit: item.base_unit,
      qtySentMilli: item.qty_sent_milli, qtyReceivedMilli: item.qty_received_milli, unitCostMilli: item.unit_cost_milli,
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

export const transfersRoutes = new Hono<AppEnv>();

transfersRoutes.get('/stores/:storeId/stock-transfers', async (c) => {
  const access = c.get('tenantAccess');
  requirePermission(access, 'store.stock.view');
  const store = await requireStoreAccess(access, c.req.param('storeId'));
  const rows = await all<{ id: string }>(access.db, 'SELECT id FROM stock_transfers WHERE source_store_id = ? OR destination_store_id = ? ORDER BY created_at DESC, id DESC LIMIT 100', store.id, store.id);
  const transfers = [];
  for (const row of rows) {
    const transfer = await loadTransfer(access.db, row.id, store.id);
    if (transfer) transfers.push(transfer);
  }
  return ok(c, { transfers });
});

const createSchema = z.object({
  idempotencyKey: z.string().trim().min(8).max(120),
  destinationStoreId: z.string().min(1).max(100),
  note: z.string().trim().max(500).nullable().optional(),
  items: z.array(z.object({ productId: z.string().min(1).max(100), qtyMilli: z.number().int().positive('Jumlah harus lebih dari nol.').max(MAX_QTY_MILLI) })).min(1, 'Pilih minimal satu barang.').max(100),
});

transfersRoutes.post('/stores/:storeId/stock-transfers', async (c) => {
  const access = c.get('tenantAccess');
  requirePermission(access, 'store.stock.transfer');
  const source = await requireStoreAccess(access, c.req.param('storeId'));
  const body = await readJson(c, createSchema);
  if (body.destinationStoreId === source.id) throw new AppError(400, 'SAME_STORE', 'Toko tujuan harus berbeda dari toko asal.');
  const destination = await one<{ id: string; name: string; is_active: number; code: string }>(access.db, 'SELECT id, name, is_active, code FROM stores WHERE id = ?', body.destinationStoreId);
  if (!destination || !storeAllowed(access, destination.id)) throw new AppError(403, 'DESTINATION_FORBIDDEN', 'Anda tidak memiliki akses ke toko tujuan.');
  if (destination.is_active !== 1) throw new AppError(400, 'DESTINATION_INACTIVE', 'Toko tujuan tidak aktif.');
  const existing = await one<{ id: string; source_store_id: string }>(access.db, 'SELECT id, source_store_id FROM stock_transfers WHERE idempotency_key = ?', body.idempotencyKey);
  if (existing) {
    if (existing.source_store_id === source.id) return ok(c, { transfer: await loadTransfer(access.db, existing.id, source.id), idempotent: true });
    throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'Kunci idempotensi sudah dipakai transfer lain.');
  }
  if (new Set(body.items.map((item) => item.productId)).size !== body.items.length) throw new AppError(400, 'DUPLICATE_ITEM', 'Barang yang sama muncul lebih dari sekali.');
  const lines: { productId: string; productName: string; sku: string; baseUnit: string; qtyMilli: number; costMilli: number }[] = [];
  for (const item of body.items) {
    const product = await one<{ id: string; name: string; sku: string; base_unit: string; item_type: string; is_active: number }>(access.db, 'SELECT id, name, sku, base_unit, item_type, is_active FROM products WHERE id = ?', item.productId);
    if (!product || product.is_active !== 1) throw new AppError(400, 'PRODUCT_INVALID', 'Ada barang yang tidak ditemukan atau sudah tidak aktif.');
    if (product.item_type !== 'goods') throw new AppError(400, 'NOT_STOCK_ITEM', 'Transfer hanya untuk barang stok.');
    const stock = await one<{ qty_milli: number; avg_cost_milli: number }>(access.db, 'SELECT qty_milli, avg_cost_milli FROM store_stocks WHERE store_id = ? AND product_id = ?', source.id, product.id);
    const available = stock?.qty_milli ?? 0;
    if (item.qtyMilli > available) throw new AppError(409, 'STOCK_INSUFFICIENT', `Stok ${product.name} di ${source.name} tidak cukup untuk dikirim (${available / 1000} ${product.base_unit}).`);
    lines.push({ productId: product.id, productName: product.name, sku: product.sku, baseUnit: product.base_unit, qtyMilli: item.qtyMilli, costMilli: stock?.avg_cost_milli ?? 0 });
  }
  const period = jakartaDateString();
  const counter = await access.db
    .prepare(`INSERT INTO document_counters (store_id, doc_type, period, last_value) VALUES (?, 'stock_transfer', ?, 1)
              ON CONFLICT(store_id, doc_type, period) DO UPDATE SET last_value = last_value + 1
              RETURNING last_value`)
    .bind(source.id, period)
    .first<{ last_value: number }>();
  if (!counter) throw new AppError(500, 'NUMBER_FAILED', 'Nomor transfer gagal dibuat. Silakan coba lagi.');
  const transferNo = `TR-${source.code}-${period}-${String(counter.last_value).padStart(4, '0')}`;
  const transferId = uuid();
  const now = nowIso();
  const statements: D1PreparedStatement[] = [
    access.db
      .prepare('INSERT INTO stock_transfers (id, transfer_no, idempotency_key, source_store_id, destination_store_id, status, note, created_by, created_by_name, created_at) VALUES (?, ?, ?, ?, ?, \'in_transit\', ?, ?, ?, ?)')
      .bind(transferId, transferNo, body.idempotencyKey, source.id, destination.id, body.note ?? null, access.user.id, access.user.name, now),
  ];
  for (const line of lines) {
    statements.push(
      access.db
        .prepare('INSERT INTO stock_transfer_items (id, transfer_id, product_id, product_name, sku, base_unit, qty_sent_milli, qty_received_milli, unit_cost_milli) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)')
        .bind(uuid(), transferId, line.productId, line.productName, line.sku, line.baseUnit, line.qtyMilli, line.costMilli),
      access.db
        .prepare(`INSERT INTO stock_movements (id, store_id, product_id, qty_milli, movement_type, ref_type, ref_id, note, allow_negative, created_by, created_at)
                  VALUES (?, ?, ?, ?, 'transfer_out', 'stock_transfer', ?, ?, 0, ?, ?)`)
        .bind(uuid(), source.id, line.productId, -line.qtyMilli, transferId, `Transfer ${transferNo} ke ${destination.name}`, access.user.id, now),
    );
  }
  statements.push(
    auditStatement(access.db, {
      actorType: auditType(access), actorId: access.user.id, actorName: access.user.name,
      action: 'stock.transfer_sent', entityType: 'stock_transfer', entityId: transferId, storeId: source.id,
      detail: { transferNo, destinationStoreId: destination.id, items: lines.length },
    }),
  );
  try { await access.db.batch(statements); }
  catch (error) {
    if (isUniqueConstraintError(error)) {
      const raced = await one<{ id: string; source_store_id: string }>(access.db, 'SELECT id, source_store_id FROM stock_transfers WHERE idempotency_key = ?', body.idempotencyKey);
      if (raced && raced.source_store_id === source.id) return ok(c, { transfer: await loadTransfer(access.db, raced.id, source.id), idempotent: true });
      throw new AppError(409, 'TRANSFER_CONFLICT', 'Transfer bentrok dengan data lain. Muat ulang lalu coba lagi.');
    }
    const message = error instanceof Error ? error.message : String(error);
    if (/STOCK_NEGATIVE/.test(message)) throw new AppError(409, 'STOCK_INSUFFICIENT', 'Stok barang tidak cukup untuk transfer.');
    throw error;
  }
  return ok(c, { transfer: await loadTransfer(access.db, transferId, source.id) }, 201);
});

const receiveSchema = z.object({
  note: z.string().trim().max(500).nullable().optional(),
  items: z.array(z.object({ itemId: z.string().min(1).max(100), qtyReceivedMilli: z.number().int('Jumlah diterima tidak valid.').min(0).max(MAX_QTY_MILLI) })).min(1).max(100),
});

transfersRoutes.post('/stores/:storeId/stock-transfers/:transferId/receive', async (c) => {
  const access = c.get('tenantAccess');
  requirePermission(access, 'store.stock.transfer');
  const destination = await requireStoreAccess(access, c.req.param('storeId'));
  const transferId = c.req.param('transferId');
  const body = await readJson(c, receiveSchema);
  const transfer = await one<{ id: string; transfer_no: string; source_store_id: string; destination_store_id: string; status: string }>(access.db, 'SELECT id, transfer_no, source_store_id, destination_store_id, status FROM stock_transfers WHERE id = ?', transferId);
  if (!transfer || transfer.destination_store_id !== destination.id) throw new AppError(404, 'TRANSFER_NOT_FOUND', 'Transfer masuk tidak ditemukan di toko ini.');
  if (transfer.status !== 'in_transit') throw new AppError(409, 'TRANSFER_ALREADY_RECEIVED', 'Transfer ini sudah diterima.');
  const items = await all<ItemRow>(access.db, 'SELECT * FROM stock_transfer_items WHERE transfer_id = ? ORDER BY rowid', transferId);
  if (body.items.length !== items.length || new Set(body.items.map((item) => item.itemId)).size !== body.items.length) throw new AppError(400, 'ITEMS_INCOMPLETE', 'Semua baris barang transfer harus diisi jumlah diterimanya.');
  const byId = new Map(items.map((item) => [item.id, item]));
  let hasDifference = false;
  const received: { item: ItemRow; qtyReceivedMilli: number }[] = [];
  for (const line of body.items) {
    const item = byId.get(line.itemId);
    if (!item) throw new AppError(400, 'ITEM_INVALID', 'Baris penerimaan bukan milik transfer ini.');
    if (line.qtyReceivedMilli > item.qty_sent_milli) throw new AppError(400, 'RECEIVED_EXCEEDS_SENT', `Jumlah diterima ${item.product_name} melebihi jumlah dikirim.`);
    if (line.qtyReceivedMilli < item.qty_sent_milli) hasDifference = true;
    received.push({ item, qtyReceivedMilli: line.qtyReceivedMilli });
  }
  const note = body.note?.trim() || null;
  if (hasDifference && (!note || note.length < 3)) throw new AppError(400, 'DIFFERENCE_NOTE_REQUIRED', 'Ada selisih jumlah diterima; catatan alasan selisih wajib diisi.');
  const now = nowIso();
  const statements: D1PreparedStatement[] = [];
  for (const line of received) {
    statements.push(access.db.prepare('UPDATE stock_transfer_items SET qty_received_milli = ? WHERE id = ?').bind(line.qtyReceivedMilli, line.item.id));
    if (line.qtyReceivedMilli > 0) {
      statements.push(
        access.db
          .prepare(`INSERT INTO stock_movements (id, store_id, product_id, qty_milli, movement_type, ref_type, ref_id, note, allow_negative, created_by, created_at)
                    VALUES (?, ?, ?, ?, 'transfer_in', 'stock_transfer', ?, ?, 0, ?, ?)`)
          .bind(uuid(), destination.id, line.item.product_id, line.qtyReceivedMilli, transferId, `Terima transfer ${transfer.transfer_no}`, access.user.id, now),
      );
      const stock = await one<{ qty_milli: number; avg_cost_milli: number }>(access.db, 'SELECT qty_milli, avg_cost_milli FROM store_stocks WHERE store_id = ? AND product_id = ?', destination.id, line.item.product_id);
      const addedCostRupiah = Number(roundHalfUpDiv(BigInt(line.qtyReceivedMilli) * BigInt(line.item.unit_cost_milli), 1_000_000n));
      const nextAvg = weightedAverageCost(stock?.qty_milli ?? 0, stock?.avg_cost_milli ?? 0, line.qtyReceivedMilli, addedCostRupiah);
      statements.push(access.db.prepare('UPDATE store_stocks SET avg_cost_milli = ?, updated_at = ? WHERE store_id = ? AND product_id = ?').bind(nextAvg, now, destination.id, line.item.product_id));
    }
  }
  statements.push(
    access.db.prepare("UPDATE stock_transfers SET status = 'received', received_by = ?, received_by_name = ?, received_at = ?, receive_note = ? WHERE id = ?").bind(access.user.id, access.user.name, now, note, transferId),
    auditStatement(access.db, {
      actorType: auditType(access), actorId: access.user.id, actorName: access.user.name,
      action: 'stock.transfer_received', entityType: 'stock_transfer', entityId: transferId, storeId: destination.id,
      detail: { transferNo: transfer.transfer_no, note, hasDifference },
    }),
  );
  await access.db.batch(statements);
  return ok(c, { transfer: await loadTransfer(access.db, transferId, destination.id) });
});
