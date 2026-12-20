import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, TenantUserRow } from '../types';
import { requireRoles, requireTenantAuth } from '../lib/auth';
import { auditStatement } from '../lib/audit';
import { hashPassword, uuid } from '../lib/crypto';
import { all, isUniqueConstraintError, nowIso, one, placeholders, run } from '../lib/db';
import { AppError, ok, readJson } from '../lib/http';
import {
  serializeBranch,
  serializeCustomer,
  serializeProduct,
  serializeUserRow,
} from '../lib/serialize';
import { listAccessibleBranches, requireActiveBranch } from '../lib/tenant';
import type { BranchRow, CustomerRow, ProductRow } from '../lib/tenant';
import { MAX_PRICE, MAX_QTY_MILLI, normalizeEmail, priceForLevel } from '../../shared/domain';

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const idSchema = z.string().min(1).max(100);
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

// ---------------------------------------------------------------- Cabang

const branchFields = {
  code: z.string().trim().min(2, 'Kode cabang minimal 2 karakter.').max(16).regex(/^[A-Za-z0-9-]+$/, 'Kode cabang hanya huruf, angka, dan tanda hubung.'),
  name: z.string().trim().min(2, 'Nama cabang minimal 2 karakter.').max(100),
  address: optionalText(300),
  phone: optionalText(40),
  isActive: z.boolean().optional(),
};
const branchCreateSchema = z.object(branchFields);
const branchPatchSchema = z
  .object({
    code: branchFields.code.optional(),
    name: branchFields.name.optional(),
    address: optionalText(300),
    phone: optionalText(40),
    isActive: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Tidak ada perubahan yang dikirim.');

export const branchRoutes = new Hono<AppEnv>();
branchRoutes.use('*', requireTenantAuth);

branchRoutes.get('/', async (c) => {
  const branches = await listAccessibleBranches(c.get('tenantDb'), c.get('tenantUser'));
  return ok(c, { branches: branches.map(serializeBranch) });
});

branchRoutes.post('/', requireRoles('owner', 'admin'), async (c) => {
  const db = c.get('tenantDb');
  const user = c.get('tenantUser');
  const body = await readJson(c, branchCreateSchema);
  const id = uuid();
  const now = nowIso();
  const code = body.code.toUpperCase();
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO branches (id, code, name, address, phone, is_active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(id, code, body.name, body.address ?? null, body.phone ?? null, body.isActive === false ? 0 : 1, now, now),
      auditStatement(db, {
        actorType: 'user',
        actorId: user.id,
        actorName: user.name,
        action: 'branch.created',
        entityType: 'branch',
        entityId: id,
        detail: { code, name: body.name },
      }),
    ]);
  } catch (error) {
    if (isUniqueConstraintError(error)) throw new AppError(409, 'BRANCH_CODE_TAKEN', 'Kode cabang sudah dipakai.');
    throw error;
  }
  const row = await one<BranchRow>(db, 'SELECT * FROM branches WHERE id = ?', id);
  return ok(c, { branch: row ? serializeBranch(row) : null }, 201);
});

branchRoutes.patch('/:id', requireRoles('owner', 'admin'), async (c) => {
  const db = c.get('tenantDb');
  const user = c.get('tenantUser');
  const id = c.req.param('id');
  const body = await readJson(c, branchPatchSchema);
  const existing = await one<BranchRow>(db, 'SELECT * FROM branches WHERE id = ?', id);
  if (!existing) throw new AppError(404, 'BRANCH_NOT_FOUND', 'Cabang tidak ditemukan.');
  const code = body.code !== undefined ? body.code.toUpperCase() : existing.code;
  const name = body.name ?? existing.name;
  const address = body.address === undefined ? existing.address : body.address;
  const phone = body.phone === undefined ? existing.phone : body.phone;
  const isActive = body.isActive === undefined ? existing.is_active : body.isActive ? 1 : 0;
  if (existing.is_active === 1 && isActive === 0) {
    const activeCount = await one<{ count: number }>(db, 'SELECT COUNT(*) AS count FROM branches WHERE is_active = 1');
    if ((activeCount?.count ?? 0) <= 1) {
      throw new AppError(409, 'LAST_ACTIVE_BRANCH', 'Minimal harus ada satu cabang aktif.');
    }
  }
  try {
    await db.batch([
      db
        .prepare('UPDATE branches SET code = ?, name = ?, address = ?, phone = ?, is_active = ?, updated_at = ? WHERE id = ?')
        .bind(code, name, address, phone, isActive, nowIso(), id),
      auditStatement(db, {
        actorType: 'user',
        actorId: user.id,
        actorName: user.name,
        action: 'branch.updated',
        entityType: 'branch',
        entityId: id,
        detail: { code, name, isActive: isActive === 1 },
      }),
    ]);
  } catch (error) {
    if (isUniqueConstraintError(error)) throw new AppError(409, 'BRANCH_CODE_TAKEN', 'Kode cabang sudah dipakai.');
    throw error;
  }
  const row = await one<BranchRow>(db, 'SELECT * FROM branches WHERE id = ?', id);
  return ok(c, { branch: row ? serializeBranch(row) : null });
});

// ---------------------------------------------------------------- Pengguna

const userIdsSchema = z.array(idSchema).max(100).default([]);
const userCreateSchema = z
  .object({
    name: z.string().trim().min(2, 'Nama minimal 2 karakter.').max(100),
    email: z.string().trim().max(254).regex(emailPattern, 'Email tidak valid.'),
    password: z.string().min(8, 'Kata sandi minimal 8 karakter.').max(200),
    role: z.enum(['admin', 'cashier']),
    branchIds: userIdsSchema,
  })
  .superRefine((value, ctx) => {
    if (value.role === 'cashier' && new Set(value.branchIds).size === 0) {
      ctx.addIssue({ code: 'custom', path: ['branchIds'], message: 'Pilih minimal satu cabang untuk kasir.' });
    }
  });
const userPatchSchema = z
  .object({
    name: z.string().trim().min(2, 'Nama minimal 2 karakter.').max(100).optional(),
    branchIds: userIdsSchema.optional(),
    isActive: z.boolean().optional(),
    password: z.string().min(8, 'Kata sandi minimal 8 karakter.').max(200).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Tidak ada perubahan yang dikirim.');

type UserListRow = {
  id: string;
  email: string;
  name: string;
  role: string;
  is_active: number;
  created_at: string;
  branch_ids: string | null;
};

export const userRoutes = new Hono<AppEnv>();
userRoutes.use('*', requireTenantAuth);

userRoutes.get('/', requireRoles('owner', 'admin'), async (c) => {
  const db = c.get('tenantDb');
  const rows = await all<UserListRow>(
    db,
    `SELECT u.id, u.email, u.name, u.role, u.is_active, u.created_at,
            GROUP_CONCAT(ub.branch_id) AS branch_ids
     FROM users u LEFT JOIN user_branches ub ON ub.user_id = u.id
     GROUP BY u.id ORDER BY u.is_active DESC, u.name, u.id`,
  );
  return ok(c, { users: rows.map(serializeUserRow) });
});

userRoutes.post('/', requireRoles('owner', 'admin'), async (c) => {
  const db = c.get('tenantDb');
  const actor = c.get('tenantUser');
  const body = await readJson(c, userCreateSchema);
  if (actor.role === 'admin' && body.role !== 'cashier') {
    throw new AppError(403, 'FORBIDDEN', 'Admin hanya dapat menambah akun kasir.');
  }
  const branchIds = [...new Set(body.branchIds)];
  if (branchIds.length > 0) {
    const rows = await all<{ id: string }>(
      db,
      `SELECT id FROM branches WHERE id IN (${placeholders(branchIds.length)})`,
      ...branchIds,
    );
    if (rows.length !== branchIds.length) throw new AppError(400, 'BRANCH_INVALID', 'Cabang yang dipilih tidak ditemukan.');
  }
  const id = uuid();
  const now = nowIso();
  const email = normalizeEmail(body.email);
  const passwordHash = await hashPassword(body.password);
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO users (id, email, name, password_hash, role, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
      )
      .bind(id, email, body.name, passwordHash, body.role, now, now),
    ...branchIds.map((branchId) => db.prepare('INSERT INTO user_branches (user_id, branch_id) VALUES (?, ?)').bind(id, branchId)),
    auditStatement(db, {
      actorType: 'user',
      actorId: actor.id,
      actorName: actor.name,
      action: 'user.created',
      entityType: 'user',
      entityId: id,
      detail: { email, name: body.name, role: body.role, branchIds },
    }),
  ];
  try {
    await db.batch(statements);
  } catch (error) {
    if (isUniqueConstraintError(error)) throw new AppError(409, 'EMAIL_TAKEN', 'Email sudah dipakai pengguna lain.');
    throw error;
  }
  return ok(
    c,
    {
      user: {
        id,
        email,
        name: body.name,
        role: body.role,
        isActive: true,
        branchIds: body.role === 'cashier' ? branchIds : [],
        createdAt: now,
      },
    },
    201,
  );
});

userRoutes.patch('/:id', requireRoles('owner', 'admin'), async (c) => {
  const db = c.get('tenantDb');
  const actor = c.get('tenantUser');
  const id = c.req.param('id');
  const body = await readJson(c, userPatchSchema);
  const target = await one<TenantUserRow>(db, 'SELECT * FROM users WHERE id = ?', id);
  if (!target) throw new AppError(404, 'USER_NOT_FOUND', 'Pengguna tidak ditemukan.');
  if (actor.role === 'admin' && target.role !== 'cashier') {
    throw new AppError(403, 'FORBIDDEN', 'Admin hanya dapat mengubah akun kasir.');
  }
  if (body.isActive === false && target.id === actor.id) {
    throw new AppError(400, 'CANNOT_DEACTIVATE_SELF', 'Anda tidak dapat menonaktifkan akun sendiri.');
  }
  if (body.isActive === false && target.role === 'owner') {
    throw new AppError(400, 'CANNOT_DEACTIVATE_OWNER', 'Akun pemilik toko tidak dapat dinonaktifkan.');
  }
  const name = body.name ?? target.name;
  const isActive = body.isActive === undefined ? target.is_active : body.isActive ? 1 : 0;
  const branchIds = body.branchIds ? [...new Set(body.branchIds)] : null;
  if (branchIds !== null) {
    if (branchIds.length > 0) {
      const rows = await all<{ id: string }>(
        db,
        `SELECT id FROM branches WHERE id IN (${placeholders(branchIds.length)})`,
        ...branchIds,
      );
      if (rows.length !== branchIds.length) throw new AppError(400, 'BRANCH_INVALID', 'Cabang yang dipilih tidak ditemukan.');
    }
    if (target.role === 'cashier' && branchIds.length === 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Kasir harus memiliki minimal satu cabang.', { branchIds: 'Pilih minimal satu cabang.' });
    }
  }
  const updates: D1PreparedStatement[] = [
    db.prepare('UPDATE users SET name = ?, is_active = ?, updated_at = ? WHERE id = ?').bind(name, isActive, nowIso(), id),
  ];
  if (body.password) {
    const hash = await hashPassword(body.password);
    updates.push(db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(hash, id));
  }
  if (branchIds !== null && target.role === 'cashier') {
    updates.push(db.prepare('DELETE FROM user_branches WHERE user_id = ?').bind(id));
    for (const branchId of branchIds) {
      updates.push(db.prepare('INSERT INTO user_branches (user_id, branch_id) VALUES (?, ?)').bind(id, branchId));
    }
  }
  updates.push(
    auditStatement(db, {
      actorType: 'user',
      actorId: actor.id,
      actorName: actor.name,
      action: 'user.updated',
      entityType: 'user',
      entityId: id,
      detail: { name, isActive: isActive === 1, passwordChanged: Boolean(body.password), branchIds: branchIds ?? undefined },
    }),
  );
  await db.batch(updates);
  const rows = await all<UserListRow>(
    db,
    `SELECT u.id, u.email, u.name, u.role, u.is_active, u.created_at,
            GROUP_CONCAT(ub.branch_id) AS branch_ids
     FROM users u LEFT JOIN user_branches ub ON ub.user_id = u.id
     WHERE u.id = ? GROUP BY u.id`,
    id,
  );
  return ok(c, { user: rows[0] ? serializeUserRow(rows[0]) : null });
});

// ---------------------------------------------------------------- Barang

const productFields = {
  name: z.string().trim().min(2, 'Nama barang minimal 2 karakter.').max(150),
  category: optionalText(100),
  baseUnit: z.string().trim().min(1, 'Satuan dasar wajib diisi.').max(20),
  sellUnit: z.string().trim().min(1, 'Satuan jual wajib diisi.').max(20),
  conversionFactorMilli: z.number().int('Konversi harus bilangan bulat berskala 1000.').min(1).max(MAX_QTY_MILLI),
  priceRetail: z.number().int('Harga harus bilangan bulat Rupiah.').min(0).max(MAX_PRICE),
  priceWholesale: z.number().int().min(0).max(MAX_PRICE).nullable().optional(),
  priceProject: z.number().int().min(0).max(MAX_PRICE).nullable().optional(),
  minStockMilli: z.number().int().min(0).max(MAX_QTY_MILLI),
  isActive: z.boolean().optional(),
};
const productCreateSchema = z.object({
  sku: z.string().trim().max(40).optional().nullable(),
  ...productFields,
  minStockMilli: productFields.minStockMilli.default(0),
});
const productPatchSchema = z
  .object({
    sku: z.string().trim().max(40).optional(),
    name: productFields.name.optional(),
    category: optionalText(100),
    baseUnit: productFields.baseUnit.optional(),
    sellUnit: productFields.sellUnit.optional(),
    conversionFactorMilli: productFields.conversionFactorMilli.optional(),
    priceRetail: productFields.priceRetail.optional(),
    priceWholesale: productFields.priceWholesale,
    priceProject: productFields.priceProject,
    minStockMilli: productFields.minStockMilli.optional(),
    isActive: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Tidak ada perubahan yang dikirim.');

export const productRoutes = new Hono<AppEnv>();
productRoutes.use('*', requireTenantAuth);

productRoutes.get('/', async (c) => {
  const db = c.get('tenantDb');
  const search = (c.req.query('search') ?? '').trim();
  const rows = search
    ? await all<ProductRow>(
        db,
        'SELECT * FROM products WHERE name LIKE ? OR sku LIKE ? ORDER BY is_active DESC, name, id',
        `%${search}%`,
        `%${search}%`,
      )
    : await all<ProductRow>(db, 'SELECT * FROM products ORDER BY is_active DESC, name, id');
  return ok(c, { products: rows.map(serializeProduct) });
});

productRoutes.post('/', requireRoles('owner', 'admin'), async (c) => {
  const db = c.get('tenantDb');
  const actor = c.get('tenantUser');
  const body = await readJson(c, productCreateSchema);
  const id = uuid();
  const now = nowIso();
  const sku = body.sku?.trim() ? body.sku.trim().toUpperCase() : `BRG-${uuid().replace(/-/g, '').slice(0, 8).toUpperCase()}`;
  const values = {
    sku,
    name: body.name,
    category: body.category ?? null,
    baseUnit: body.baseUnit,
    sellUnit: body.sellUnit,
    conversionFactorMilli: body.conversionFactorMilli,
    priceRetail: body.priceRetail,
    priceWholesale: body.priceWholesale ?? null,
    priceProject: body.priceProject ?? null,
    minStockMilli: body.minStockMilli,
    isActive: body.isActive === false ? 0 : 1,
  };
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO products (id, sku, name, category, base_unit, sell_unit, conversion_factor_milli,
             price_retail, price_wholesale, price_project, min_stock_milli, is_active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          id,
          values.sku,
          values.name,
          values.category,
          values.baseUnit,
          values.sellUnit,
          values.conversionFactorMilli,
          values.priceRetail,
          values.priceWholesale,
          values.priceProject,
          values.minStockMilli,
          values.isActive,
          now,
          now,
        ),
      auditStatement(db, {
        actorType: 'user',
        actorId: actor.id,
        actorName: actor.name,
        action: 'product.created',
        entityType: 'product',
        entityId: id,
        detail: values,
      }),
    ]);
  } catch (error) {
    if (isUniqueConstraintError(error)) throw new AppError(409, 'SKU_TAKEN', 'Kode barang sudah dipakai.');
    throw error;
  }
  const row = await one<ProductRow>(db, 'SELECT * FROM products WHERE id = ?', id);
  return ok(c, { product: row ? serializeProduct(row) : null }, 201);
});

productRoutes.patch('/:id', requireRoles('owner', 'admin'), async (c) => {
  const db = c.get('tenantDb');
  const actor = c.get('tenantUser');
  const id = c.req.param('id');
  const body = await readJson(c, productPatchSchema);
  const existing = await one<ProductRow>(db, 'SELECT * FROM products WHERE id = ?', id);
  if (!existing) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Barang tidak ditemukan.');
  const sku = body.sku !== undefined ? body.sku.toUpperCase() : existing.sku;
  if (!sku) throw new AppError(400, 'VALIDATION_ERROR', 'Kode barang wajib diisi.', { sku: 'Wajib diisi.' });
  const next = {
    sku,
    name: body.name ?? existing.name,
    category: body.category === undefined ? existing.category : body.category,
    baseUnit: body.baseUnit ?? existing.base_unit,
    sellUnit: body.sellUnit ?? existing.sell_unit,
    conversionFactorMilli: body.conversionFactorMilli ?? existing.conversion_factor_milli,
    priceRetail: body.priceRetail ?? existing.price_retail,
    priceWholesale: body.priceWholesale === undefined ? existing.price_wholesale : body.priceWholesale,
    priceProject: body.priceProject === undefined ? existing.price_project : body.priceProject,
    minStockMilli: body.minStockMilli ?? existing.min_stock_milli,
    isActive: body.isActive === undefined ? existing.is_active : body.isActive ? 1 : 0,
  };
  try {
    await db.batch([
      db
        .prepare(
          `UPDATE products SET sku = ?, name = ?, category = ?, base_unit = ?, sell_unit = ?,
             conversion_factor_milli = ?, price_retail = ?, price_wholesale = ?, price_project = ?,
             min_stock_milli = ?, is_active = ?, updated_at = ? WHERE id = ?`,
        )
        .bind(
          next.sku,
          next.name,
          next.category,
          next.baseUnit,
          next.sellUnit,
          next.conversionFactorMilli,
          next.priceRetail,
          next.priceWholesale,
          next.priceProject,
          next.minStockMilli,
          next.isActive,
          nowIso(),
          id,
        ),
      auditStatement(db, {
        actorType: 'user',
        actorId: actor.id,
        actorName: actor.name,
        action: 'product.updated',
        entityType: 'product',
        entityId: id,
        detail: {
          before: { priceRetail: existing.price_retail, priceWholesale: existing.price_wholesale, priceProject: existing.price_project, isActive: existing.is_active === 1 },
          after: { priceRetail: next.priceRetail, priceWholesale: next.priceWholesale, priceProject: next.priceProject, isActive: next.isActive === 1 },
        },
      }),
    ]);
  } catch (error) {
    if (isUniqueConstraintError(error)) throw new AppError(409, 'SKU_TAKEN', 'Kode barang sudah dipakai.');
    throw error;
  }
  const row = await one<ProductRow>(db, 'SELECT * FROM products WHERE id = ?', id);
  return ok(c, { product: row ? serializeProduct(row) : null });
});

// ---------------------------------------------------------------- Pelanggan

const customerCore = {
  name: z.string().trim().min(2, 'Nama pelanggan minimal 2 karakter.').max(150),
  phone: optionalText(40),
  address: optionalText(300),
  priceLevel: z.enum(['retail', 'wholesale', 'project']),
  creditLimit: z.number().int('Batas bon harus bilangan bulat Rupiah.').min(0).max(MAX_PRICE),
  creditTermDays: z.number().int().min(0).max(365),
  isActive: z.boolean().optional(),
};
const customerCreateSchema = z.object({
  ...customerCore,
  priceLevel: customerCore.priceLevel.default('retail'),
  creditLimit: customerCore.creditLimit.default(0),
  creditTermDays: customerCore.creditTermDays.default(14),
});
const customerPatchSchema = z
  .object({
    name: customerCore.name.optional(),
    phone: optionalText(40),
    address: optionalText(300),
    priceLevel: customerCore.priceLevel.optional(),
    creditLimit: customerCore.creditLimit.optional(),
    creditTermDays: customerCore.creditTermDays.optional(),
    isActive: customerCore.isActive,
  })
  .refine((v) => Object.keys(v).length > 0, 'Tidak ada perubahan yang dikirim.');

export const customerRoutes = new Hono<AppEnv>();
customerRoutes.use('*', requireTenantAuth);

customerRoutes.get('/', async (c) => {
  const db = c.get('tenantDb');
  const search = (c.req.query('search') ?? '').trim();
  const rows = search
    ? await all<CustomerRow>(db, 'SELECT * FROM customers WHERE name LIKE ? OR phone LIKE ? ORDER BY is_active DESC, name, id', `%${search}%`, `%${search}%`)
    : await all<CustomerRow>(db, 'SELECT * FROM customers ORDER BY is_active DESC, name, id');
  return ok(c, { customers: rows.map(serializeCustomer) });
});

customerRoutes.post('/', requireRoles('owner', 'admin'), async (c) => {
  const db = c.get('tenantDb');
  const actor = c.get('tenantUser');
  const body = await readJson(c, customerCreateSchema);
  const id = uuid();
  const now = nowIso();
  await db.batch([
    db
      .prepare(
        `INSERT INTO customers (id, name, phone, address, price_level, credit_limit, credit_term_days, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(id, body.name, body.phone ?? null, body.address ?? null, body.priceLevel, body.creditLimit, body.creditTermDays, body.isActive === false ? 0 : 1, now, now),
    auditStatement(db, {
      actorType: 'user',
      actorId: actor.id,
      actorName: actor.name,
      action: 'customer.created',
      entityType: 'customer',
      entityId: id,
      detail: { name: body.name },
    }),
  ]);
  const row = await one<CustomerRow>(db, 'SELECT * FROM customers WHERE id = ?', id);
  return ok(c, { customer: row ? serializeCustomer(row) : null }, 201);
});

customerRoutes.patch('/:id', requireRoles('owner', 'admin'), async (c) => {
  const db = c.get('tenantDb');
  const actor = c.get('tenantUser');
  const id = c.req.param('id');
  const body = await readJson(c, customerPatchSchema);
  const existing = await one<CustomerRow>(db, 'SELECT * FROM customers WHERE id = ?', id);
  if (!existing) throw new AppError(404, 'CUSTOMER_NOT_FOUND', 'Pelanggan tidak ditemukan.');
  const next = {
    name: body.name ?? existing.name,
    phone: body.phone === undefined ? existing.phone : body.phone,
    address: body.address === undefined ? existing.address : body.address,
    priceLevel: body.priceLevel ?? existing.price_level,
    creditLimit: body.creditLimit ?? existing.credit_limit,
    creditTermDays: body.creditTermDays ?? existing.credit_term_days,
    isActive: body.isActive === undefined ? existing.is_active : body.isActive ? 1 : 0,
  };
  await db.batch([
    db
      .prepare(
        `UPDATE customers SET name = ?, phone = ?, address = ?, price_level = ?, credit_limit = ?,
           credit_term_days = ?, is_active = ?, updated_at = ? WHERE id = ?`,
      )
      .bind(next.name, next.phone, next.address, next.priceLevel, next.creditLimit, next.creditTermDays, next.isActive, nowIso(), id),
    auditStatement(db, {
      actorType: 'user',
      actorId: actor.id,
      actorName: actor.name,
      action: 'customer.updated',
      entityType: 'customer',
      entityId: id,
      detail: { name: next.name, isActive: next.isActive === 1 },
    }),
  ]);
  const row = await one<CustomerRow>(db, 'SELECT * FROM customers WHERE id = ?', id);
  return ok(c, { customer: row ? serializeCustomer(row) : null });
});

// ---------------------------------------------------------------- Stok

const openingStockSchema = z.object({
  branchId: idSchema,
  productId: idSchema,
  qtyMilli: z.number().int('Jumlah harus bilangan bulat berskala 1000.').positive('Jumlah harus lebih dari nol.').max(MAX_QTY_MILLI),
  note: z.string().trim().min(1, 'Catatan wajib diisi.').max(300),
});

export const stockRoutes = new Hono<AppEnv>();
stockRoutes.use('*', requireTenantAuth);

stockRoutes.get('/', async (c) => {
  const db = c.get('tenantDb');
  const user = c.get('tenantUser');
  const branchId = c.req.query('branchId');
  if (!branchId) throw new AppError(400, 'BRANCH_REQUIRED', 'Pilih cabang terlebih dahulu.');
  const branch = await requireActiveBranch(db, user, branchId);
  const rows = await all<{
    product_id: string;
    sku: string;
    name: string;
    category: string | null;
    base_unit: string;
    sell_unit: string;
    conversion_factor_milli: number;
    price_retail: number;
    price_wholesale: number | null;
    price_project: number | null;
    min_stock_milli: number;
    qty_milli: number;
  }>(
    db,
    `SELECT p.id AS product_id, p.sku, p.name, p.category, p.base_unit, p.sell_unit,
            p.conversion_factor_milli, p.price_retail, p.price_wholesale, p.price_project,
            p.min_stock_milli, COALESCE(bs.qty_milli, 0) AS qty_milli
     FROM products p
     LEFT JOIN branch_stocks bs ON bs.product_id = p.id AND bs.branch_id = ?
     WHERE p.is_active = 1 ORDER BY p.name, p.id`,
    branchId,
  );
  return ok(c, {
    branch: serializeBranch(branch),
    stocks: rows.map((r) => ({
      productId: r.product_id,
      sku: r.sku,
      name: r.name,
      category: r.category,
      baseUnit: r.base_unit,
      sellUnit: r.sell_unit,
      conversionFactorMilli: r.conversion_factor_milli,
      priceRetail: r.price_retail,
      priceWholesale: r.price_wholesale,
      priceProject: r.price_project,
      minStockMilli: r.min_stock_milli,
      qtyMilli: r.qty_milli,
      isLow: r.min_stock_milli > 0 && r.qty_milli < r.min_stock_milli,
    })),
  });
});

stockRoutes.post('/opening', requireRoles('owner', 'admin'), async (c) => {
  const db = c.get('tenantDb');
  const user = c.get('tenantUser');
  const body = await readJson(c, openingStockSchema);
  const branch = await requireActiveBranch(db, user, body.branchId);
  const product = await one<ProductRow>(db, 'SELECT * FROM products WHERE id = ? AND is_active = 1', body.productId);
  if (!product) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Barang tidak ditemukan atau tidak aktif.');
  const already = await one<{ id: string }>(
    db,
    "SELECT id FROM stock_movements WHERE branch_id = ? AND product_id = ? AND movement_type = 'opening' LIMIT 1",
    body.branchId,
    body.productId,
  );
  if (already) {
    throw new AppError(409, 'OPENING_STOCK_EXISTS', 'Stok awal barang ini di cabang tersebut sudah dicatat. Gunakan penyesuaian stok pada tahap berikutnya.');
  }
  const id = uuid();
  const now = nowIso();
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO stock_movements (id, branch_id, product_id, qty_milli, movement_type, ref_type, ref_id, note, created_by, created_at)
         VALUES (?, ?, ?, ?, 'opening', 'opening_stock', ?, ?, ?, ?)`,
      )
      .bind(id, branch.id, product.id, body.qtyMilli, id, body.note, user.id, now),
    auditStatement(db, {
      actorType: 'user',
      actorId: user.id,
      actorName: user.name,
      action: 'stock.opening_recorded',
      entityType: 'stock',
      entityId: `${branch.id}:${product.id}`,
      detail: { branchId: branch.id, productId: product.id, qtyMilli: body.qtyMilli, note: body.note },
    }),
  ];
  try {
    await db.batch(statements);
  } catch (error) {
    if (error instanceof Error && /CHECK constraint failed/i.test(error.message)) {
      throw new AppError(400, 'INVALID_STOCK', 'Jumlah stok tidak valid.');
    }
    throw error;
  }
  const stock = await one<{ qty_milli: number }>(
    db,
    'SELECT qty_milli FROM branch_stocks WHERE branch_id = ? AND product_id = ?',
    branch.id,
    product.id,
  );
  return ok(c, { stock: { branchId: branch.id, productId: product.id, qtyMilli: stock?.qty_milli ?? body.qtyMilli } }, 201);
});
