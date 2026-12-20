import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, TenantAccess } from '../types';
import { requireTenantPermission } from '../lib/auth';
import { auditStatement } from '../lib/audit';
import { uuid } from '../lib/crypto';
import { all, isUniqueConstraintError, nowIso, one } from '../lib/db';
import { AppError, ok, readJson } from '../lib/http';
import { MAX_PRICE, MAX_QTY_MILLI, normalizeEmail } from '../../shared/domain';

type ProductRow = {
  id: string;
  sku: string;
  name: string;
  category: string | null;
  item_type: 'goods' | 'service';
  base_unit: string | null;
  is_active: number;
  created_at: string;
  updated_at: string;
};
type UnitRow = {
  id: string;
  product_id: string;
  name: string;
  conversion_factor_milli: number;
  is_default: number;
  created_at: string;
  updated_at: string;
};
type PriceRow = { product_unit_id: string; price_level: 'retail' | 'wholesale' | 'project'; price: number };
type CustomerRow = {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  price_level: 'retail' | 'wholesale' | 'project';
  credit_limit: number;
  credit_term_days: number;
  is_active: number;
  created_at: string;
  updated_at: string;
};
type SupplierRow = {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  notes: string | null;
  is_active: number;
  created_at: string;
  updated_at: string;
};

function auditType(access: TenantAccess): 'user' | 'platform' {
  return access.platformMode ? 'platform' : 'user';
}

function serializeCustomer(row: CustomerRow) {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    address: row.address,
    priceLevel: row.price_level,
    creditLimit: row.credit_limit,
    creditTermDays: row.credit_term_days,
    isActive: row.is_active === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function serializeSupplier(row: SupplierRow) {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    address: row.address,
    notes: row.notes,
    isActive: row.is_active === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function productDtos(db: D1Database, rows: ProductRow[]) {
  if (rows.length === 0) return [];
  const units = await all<UnitRow>(db, 'SELECT * FROM product_units ORDER BY is_default DESC, name, id');
  const prices = await all<PriceRow>(db, 'SELECT * FROM product_prices');
  const priceMap = new Map<string, Partial<Record<PriceRow['price_level'], number>>>();
  for (const price of prices) {
    const current = priceMap.get(price.product_unit_id) ?? {};
    current[price.price_level] = price.price;
    priceMap.set(price.product_unit_id, current);
  }
  return rows.map((product) => ({
    id: product.id,
    sku: product.sku,
    name: product.name,
    category: product.category,
    itemType: product.item_type,
    baseUnit: product.base_unit,
    isActive: product.is_active === 1,
    createdAt: product.created_at,
    updatedAt: product.updated_at,
    units: units
      .filter((unit) => unit.product_id === product.id)
      .map((unit) => {
        const p = priceMap.get(unit.id) ?? {};
        return {
          id: unit.id,
          name: unit.name,
          conversionFactorMilli: unit.conversion_factor_milli,
          isDefault: unit.is_default === 1,
          prices: { retail: p.retail ?? null, wholesale: p.wholesale ?? null, project: p.project ?? null },
        };
      }),
  }));
}

// ---------------------------------------------------------------- Products

const priceSchema = z.object({
  retail: z.number().int('Harga harus bilangan bulat Rupiah.').min(0).max(MAX_PRICE),
  wholesale: z.number().int().min(0).max(MAX_PRICE).nullable().optional(),
  project: z.number().int().min(0).max(MAX_PRICE).nullable().optional(),
});
const unitSchema = z.object({
  id: z.string().min(1).max(100).optional(),
  name: z.string().trim().min(1, 'Nama satuan wajib diisi.').max(30),
  conversionFactorMilli: z.number().int('Konversi tidak valid.').positive('Konversi harus lebih dari nol.').max(MAX_QTY_MILLI),
  isDefault: z.boolean().optional(),
  prices: priceSchema,
});
const productCreateSchema = z.object({
  sku: z.string().trim().max(40).optional().nullable(),
  name: z.string().trim().min(2, 'Nama barang minimal 2 karakter.').max(150),
  category: z.string().trim().max(100).nullable().optional(),
  itemType: z.enum(['goods', 'service']),
  baseUnit: z.string().trim().max(30).nullable().optional(),
  isActive: z.boolean().optional(),
  units: z.array(unitSchema).min(1, 'Minimal satu satuan jual.').max(20),
});
const productPatchSchema = productCreateSchema
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Tidak ada perubahan yang dikirim.');

type ProductInput = z.infer<typeof productCreateSchema>;

function normalizedUnits(input: ProductInput) {
  const seenNames = new Set<string>();
  const seenIds = new Set<string>();
  let defaultCount = 0;
  const units = input.units.map((unit) => {
    const key = unit.name.trim().toLowerCase();
    if (seenNames.has(key)) throw new AppError(400, 'DUPLICATE_UNIT', `Nama satuan "${unit.name}" dipakai lebih dari sekali.`);
    seenNames.add(key);
    if (unit.id) {
      if (seenIds.has(unit.id)) throw new AppError(400, 'DUPLICATE_UNIT_ID', 'Satuan yang sama dikirim lebih dari sekali.');
      seenIds.add(unit.id);
    }
    if (unit.isDefault) defaultCount += 1;
    return unit;
  });
  if (defaultCount > 1) throw new AppError(400, 'MULTIPLE_DEFAULT_UNITS', 'Hanya satu satuan jual yang boleh menjadi satuan default.');
  if (defaultCount === 0) units[0] = { ...units[0]!, isDefault: true };
  return units;
}

function validateProductStructure(input: ProductInput) {
  const baseUnit = input.baseUnit?.trim() || null;
  if (input.itemType === 'goods' && !baseUnit) {
    throw new AppError(400, 'BASE_UNIT_REQUIRED', 'Barang stok wajib memiliki satuan dasar.');
  }
  return { ...input, baseUnit: input.itemType === 'goods' ? baseUnit : null, units: normalizedUnits(input) };
}

export const catalogRoutes = new Hono<AppEnv>();

catalogRoutes.get('/products', requireTenantPermission('tenant.catalog.view'), async (c) => {
  const access = c.get('tenantAccess');
  const rows = await all<ProductRow>(access.db, 'SELECT * FROM products ORDER BY is_active DESC, name, id');
  return ok(c, { products: await productDtos(access.db, rows) });
});

catalogRoutes.post('/products', requireTenantPermission('tenant.catalog.manage'), async (c) => {
  const access = c.get('tenantAccess');
  if (!access.permissions.has('tenant.prices.manage')) throw new AppError(403, 'FORBIDDEN', 'Anda juga memerlukan izin mengelola harga.');
  const raw = await readJson(c, productCreateSchema);
  const input = validateProductStructure(raw);
  const id = uuid();
  const now = nowIso();
  const sku = input.sku?.trim() ? input.sku.trim().toUpperCase() : `${input.itemType === 'service' ? 'JSA' : 'BRG'}-${uuid().replace(/-/g, '').slice(0, 8).toUpperCase()}`;
  const statements: D1PreparedStatement[] = [
    access.db
      .prepare(
        `INSERT INTO products (id, sku, name, category, item_type, base_unit, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(id, sku, input.name, input.category?.trim() || null, input.itemType, input.baseUnit, input.isActive === false ? 0 : 1, now, now),
  ];
  for (const unit of input.units) {
    const unitId = uuid();
    statements.push(
      access.db
        .prepare('INSERT INTO product_units (id, product_id, name, conversion_factor_milli, is_default, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(unitId, id, unit.name, unit.conversionFactorMilli, unit.isDefault ? 1 : 0, now, now),
    );
    for (const level of ['retail', 'wholesale', 'project'] as const) {
      const price = unit.prices[level];
      if (price !== undefined && price !== null) {
        statements.push(access.db.prepare('INSERT INTO product_prices (product_unit_id, price_level, price) VALUES (?, ?, ?)').bind(unitId, level, price));
      }
    }
  }
  statements.push(
    auditStatement(access.db, {
      actorType: auditType(access),
      actorId: access.user.id,
      actorName: access.user.name,
      action: 'product.created',
      entityType: 'product',
      entityId: id,
      detail: { sku, name: input.name },
    }),
  );
  try {
    await access.db.batch(statements);
  } catch (error) {
    if (isUniqueConstraintError(error)) throw new AppError(409, 'SKU_TAKEN', 'Kode barang sudah dipakai.');
    throw error;
  }
  const row = await one<ProductRow>(access.db, 'SELECT * FROM products WHERE id = ?', id);
  return ok(c, { product: row ? (await productDtos(access.db, [row]))[0] : null }, 201);
});

catalogRoutes.patch('/products/:id', requireTenantPermission('tenant.catalog.manage'), async (c) => {
  const access = c.get('tenantAccess');
  if (!access.permissions.has('tenant.prices.manage')) throw new AppError(403, 'FORBIDDEN', 'Anda juga memerlukan izin mengelola harga.');
  const productId = c.req.param('id');
  const existing = await one<ProductRow>(access.db, 'SELECT * FROM products WHERE id = ?', productId);
  if (!existing) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Barang tidak ditemukan.');
  const body = await readJson(c, productPatchSchema);
  const next = {
    sku: body.sku !== undefined ? (body.sku?.trim().toUpperCase() || existing.sku) : existing.sku,
    name: body.name ?? existing.name,
    category: body.category === undefined ? existing.category : body.category?.trim() || null,
    itemType: body.itemType ?? existing.item_type,
    baseUnit: body.itemType === 'service' ? null : body.baseUnit === undefined ? existing.base_unit : body.baseUnit?.trim() || null,
    isActive: body.isActive === undefined ? existing.is_active : body.isActive ? 1 : 0,
  };
  if (next.itemType === 'goods' && !next.baseUnit) throw new AppError(400, 'BASE_UNIT_REQUIRED', 'Barang stok wajib memiliki satuan dasar.');
  const now = nowIso();
  const statements: D1PreparedStatement[] = [
    access.db
      .prepare('UPDATE products SET sku = ?, name = ?, category = ?, item_type = ?, base_unit = ?, is_active = ?, updated_at = ? WHERE id = ?')
      .bind(next.sku, next.name, next.category, next.itemType, next.baseUnit, next.isActive, now, productId),
  ];
  if (body.units !== undefined) {
    const input = validateProductStructure({
      name: next.name,
      itemType: next.itemType,
      baseUnit: next.baseUnit ?? undefined,
      units: body.units,
    });
    const existingUnits = await all<UnitRow>(access.db, 'SELECT * FROM product_units WHERE product_id = ?', productId);
    const existingIds = new Set(existingUnits.map((unit) => unit.id));
    for (const unit of input.units) {
      if (unit.id && !existingIds.has(unit.id)) throw new AppError(400, 'UNIT_INVALID', 'Satuan yang diubah bukan milik barang ini.');
      if (!unit.id) continue;
      statements.push(
        access.db
          .prepare('UPDATE product_units SET name = ?, conversion_factor_milli = ?, is_default = ?, updated_at = ? WHERE id = ? AND product_id = ?')
          .bind(unit.name, unit.conversionFactorMilli, unit.isDefault ? 1 : 0, now, unit.id, productId),
      );
    }
    const keptIds = new Set(input.units.map((unit) => unit.id).filter(Boolean));
    for (const unit of input.units) {
      const unitId = unit.id ?? uuid();
      if (!unit.id) {
        statements.push(
          access.db
            .prepare('INSERT INTO product_units (id, product_id, name, conversion_factor_milli, is_default, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .bind(unitId, productId, unit.name, unit.conversionFactorMilli, unit.isDefault ? 1 : 0, now, now),
        );
      }
      statements.push(access.db.prepare('DELETE FROM product_prices WHERE product_unit_id = ?').bind(unitId));
      for (const level of ['retail', 'wholesale', 'project'] as const) {
        const price = unit.prices[level];
        if (price !== undefined && price !== null) {
          statements.push(access.db.prepare('INSERT INTO product_prices (product_unit_id, price_level, price) VALUES (?, ?, ?)').bind(unitId, level, price));
        }
      }
    }
    for (const unit of existingUnits) {
      if (!keptIds.has(unit.id)) statements.push(access.db.prepare('DELETE FROM product_units WHERE id = ?').bind(unit.id));
    }
  }
  statements.push(
    auditStatement(access.db, {
      actorType: auditType(access),
      actorId: access.user.id,
      actorName: access.user.name,
      action: 'product.updated',
      entityType: 'product',
      entityId: productId,
      detail: { sku: next.sku, name: next.name, isActive: next.isActive === 1 },
    }),
  );
  try {
    await access.db.batch(statements);
  } catch (error) {
    if (isUniqueConstraintError(error)) throw new AppError(409, 'SKU_TAKEN', 'Kode barang sudah dipakai.');
    throw error;
  }
  const row = await one<ProductRow>(access.db, 'SELECT * FROM products WHERE id = ?', productId);
  return ok(c, { product: row ? (await productDtos(access.db, [row]))[0] : null });
});

catalogRoutes.delete('/products/:id', requireTenantPermission('tenant.catalog.manage'), async (c) => {
  const access = c.get('tenantAccess');
  const productId = c.req.param('id');
  const existing = await one<ProductRow>(access.db, 'SELECT * FROM products WHERE id = ?', productId);
  if (!existing) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Barang tidak ditemukan.');
  await access.db.batch([
    access.db.prepare('DELETE FROM product_units WHERE product_id = ?').bind(productId),
    access.db.prepare('DELETE FROM products WHERE id = ?').bind(productId),
    auditStatement(access.db, {
      actorType: auditType(access),
      actorId: access.user.id,
      actorName: access.user.name,
      action: 'product.deleted',
      entityType: 'product',
      entityId: productId,
      detail: { sku: existing.sku, name: existing.name },
    }),
  ]);
  return ok(c, { deleted: true });
});

// ---------------------------------------------------------------- Customers

const customerFields = {
  name: z.string().trim().min(2, 'Nama pelanggan minimal 2 karakter.').max(150),
  phone: z.string().trim().max(40).nullable().optional(),
  address: z.string().trim().max(300).nullable().optional(),
  priceLevel: z.enum(['retail', 'wholesale', 'project']),
  creditLimit: z.number().int('Batas bon harus bilangan bulat Rupiah.').min(0).max(MAX_PRICE),
  creditTermDays: z.number().int().min(0).max(365),
  isActive: z.boolean().optional(),
};
const customerCreateSchema = z.object({
  ...customerFields,
  priceLevel: customerFields.priceLevel.default('retail'),
  creditLimit: customerFields.creditLimit.default(0),
  creditTermDays: customerFields.creditTermDays.default(14),
});
const customerPatchSchema = z.object({
  name: customerFields.name.optional(),
  phone: customerFields.phone,
  address: customerFields.address,
  priceLevel: customerFields.priceLevel.optional(),
  creditLimit: customerFields.creditLimit.optional(),
  creditTermDays: customerFields.creditTermDays.optional(),
  isActive: customerFields.isActive,
}).refine((v) => Object.keys(v).length > 0, 'Tidak ada perubahan yang dikirim.');

catalogRoutes.get('/customers', requireTenantPermission('tenant.customers.view'), async (c) => {
  const access = c.get('tenantAccess');
  const rows = await all<CustomerRow>(access.db, 'SELECT * FROM customers ORDER BY is_active DESC, name, id');
  return ok(c, { customers: rows.map(serializeCustomer) });
});

catalogRoutes.post('/customers', requireTenantPermission('tenant.customers.manage'), async (c) => {
  const access = c.get('tenantAccess');
  const body = await readJson(c, customerCreateSchema);
  const id = uuid();
  const now = nowIso();
  await access.db.batch([
    access.db
      .prepare(
        `INSERT INTO customers (id, name, phone, address, price_level, credit_limit, credit_term_days, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(id, body.name, body.phone ?? null, body.address ?? null, body.priceLevel, body.creditLimit, body.creditTermDays, body.isActive === false ? 0 : 1, now, now),
    auditStatement(access.db, {
      actorType: auditType(access),
      actorId: access.user.id,
      actorName: access.user.name,
      action: 'customer.created',
      entityType: 'customer',
      entityId: id,
      detail: { name: body.name },
    }),
  ]);
  const row = await one<CustomerRow>(access.db, 'SELECT * FROM customers WHERE id = ?', id);
  return ok(c, { customer: row ? serializeCustomer(row) : null }, 201);
});

catalogRoutes.patch('/customers/:id', requireTenantPermission('tenant.customers.manage'), async (c) => {
  const access = c.get('tenantAccess');
  const customerId = c.req.param('id');
  const existing = await one<CustomerRow>(access.db, 'SELECT * FROM customers WHERE id = ?', customerId);
  if (!existing) throw new AppError(404, 'CUSTOMER_NOT_FOUND', 'Pelanggan tidak ditemukan.');
  const body = await readJson(c, customerPatchSchema);
  const next = {
    name: body.name ?? existing.name,
    phone: body.phone === undefined ? existing.phone : body.phone,
    address: body.address === undefined ? existing.address : body.address,
    priceLevel: body.priceLevel ?? existing.price_level,
    creditLimit: body.creditLimit ?? existing.credit_limit,
    creditTermDays: body.creditTermDays ?? existing.credit_term_days,
    isActive: body.isActive === undefined ? existing.is_active : body.isActive ? 1 : 0,
  };
  await access.db.batch([
    access.db
      .prepare('UPDATE customers SET name = ?, phone = ?, address = ?, price_level = ?, credit_limit = ?, credit_term_days = ?, is_active = ?, updated_at = ? WHERE id = ?')
      .bind(next.name, next.phone, next.address, next.priceLevel, next.creditLimit, next.creditTermDays, next.isActive, nowIso(), customerId),
    auditStatement(access.db, {
      actorType: auditType(access),
      actorId: access.user.id,
      actorName: access.user.name,
      action: 'customer.updated',
      entityType: 'customer',
      entityId: customerId,
      detail: { name: next.name, isActive: next.isActive === 1 },
    }),
  ]);
  const row = await one<CustomerRow>(access.db, 'SELECT * FROM customers WHERE id = ?', customerId);
  return ok(c, { customer: row ? serializeCustomer(row) : null });
});

catalogRoutes.delete('/customers/:id', requireTenantPermission('tenant.customers.manage'), async (c) => {
  const access = c.get('tenantAccess');
  const customerId = c.req.param('id');
  const existing = await one<CustomerRow>(access.db, 'SELECT * FROM customers WHERE id = ?', customerId);
  if (!existing) throw new AppError(404, 'CUSTOMER_NOT_FOUND', 'Pelanggan tidak ditemukan.');
  await access.db.batch([
    access.db.prepare('DELETE FROM customers WHERE id = ?').bind(customerId),
    auditStatement(access.db, {
      actorType: auditType(access),
      actorId: access.user.id,
      actorName: access.user.name,
      action: 'customer.deleted',
      entityType: 'customer',
      entityId: customerId,
      detail: { name: existing.name },
    }),
  ]);
  return ok(c, { deleted: true });
});

// ---------------------------------------------------------------- Suppliers

const supplierFields = {
  name: z.string().trim().min(2, 'Nama pemasok minimal 2 karakter.').max(150),
  phone: z.string().trim().max(40).nullable().optional(),
  address: z.string().trim().max(300).nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
  isActive: z.boolean().optional(),
};
const supplierCreateSchema = z.object(supplierFields);
const supplierPatchSchema = z.object({
  name: supplierFields.name.optional(),
  phone: supplierFields.phone,
  address: supplierFields.address,
  notes: supplierFields.notes,
  isActive: supplierFields.isActive,
}).refine((v) => Object.keys(v).length > 0, 'Tidak ada perubahan yang dikirim.');

catalogRoutes.get('/suppliers', requireTenantPermission('tenant.suppliers.view'), async (c) => {
  const access = c.get('tenantAccess');
  const rows = await all<SupplierRow>(access.db, 'SELECT * FROM suppliers ORDER BY is_active DESC, name, id');
  return ok(c, { suppliers: rows.map(serializeSupplier) });
});

catalogRoutes.post('/suppliers', requireTenantPermission('tenant.suppliers.manage'), async (c) => {
  const access = c.get('tenantAccess');
  const body = await readJson(c, supplierCreateSchema);
  const id = uuid();
  const now = nowIso();
  await access.db.batch([
    access.db
      .prepare('INSERT INTO suppliers (id, name, phone, address, notes, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, body.name, body.phone ?? null, body.address ?? null, body.notes ?? null, body.isActive === false ? 0 : 1, now, now),
    auditStatement(access.db, {
      actorType: auditType(access),
      actorId: access.user.id,
      actorName: access.user.name,
      action: 'supplier.created',
      entityType: 'supplier',
      entityId: id,
      detail: { name: body.name },
    }),
  ]);
  const row = await one<SupplierRow>(access.db, 'SELECT * FROM suppliers WHERE id = ?', id);
  return ok(c, { supplier: row ? serializeSupplier(row) : null }, 201);
});

catalogRoutes.patch('/suppliers/:id', requireTenantPermission('tenant.suppliers.manage'), async (c) => {
  const access = c.get('tenantAccess');
  const supplierId = c.req.param('id');
  const existing = await one<SupplierRow>(access.db, 'SELECT * FROM suppliers WHERE id = ?', supplierId);
  if (!existing) throw new AppError(404, 'SUPPLIER_NOT_FOUND', 'Pemasok tidak ditemukan.');
  const body = await readJson(c, supplierPatchSchema);
  const next = {
    name: body.name ?? existing.name,
    phone: body.phone === undefined ? existing.phone : body.phone,
    address: body.address === undefined ? existing.address : body.address,
    notes: body.notes === undefined ? existing.notes : body.notes,
    isActive: body.isActive === undefined ? existing.is_active : body.isActive ? 1 : 0,
  };
  await access.db.batch([
    access.db.prepare('UPDATE suppliers SET name = ?, phone = ?, address = ?, notes = ?, is_active = ?, updated_at = ? WHERE id = ?')
      .bind(next.name, next.phone, next.address, next.notes, next.isActive, nowIso(), supplierId),
    auditStatement(access.db, {
      actorType: auditType(access),
      actorId: access.user.id,
      actorName: access.user.name,
      action: 'supplier.updated',
      entityType: 'supplier',
      entityId: supplierId,
      detail: { name: next.name, isActive: next.isActive === 1 },
    }),
  ]);
  const row = await one<SupplierRow>(access.db, 'SELECT * FROM suppliers WHERE id = ?', supplierId);
  return ok(c, { supplier: row ? serializeSupplier(row) : null });
});

catalogRoutes.delete('/suppliers/:id', requireTenantPermission('tenant.suppliers.manage'), async (c) => {
  const access = c.get('tenantAccess');
  const supplierId = c.req.param('id');
  const existing = await one<SupplierRow>(access.db, 'SELECT * FROM suppliers WHERE id = ?', supplierId);
  if (!existing) throw new AppError(404, 'SUPPLIER_NOT_FOUND', 'Pemasok tidak ditemukan.');
  await access.db.batch([
    access.db.prepare('DELETE FROM suppliers WHERE id = ?').bind(supplierId),
    auditStatement(access.db, {
      actorType: auditType(access),
      actorId: access.user.id,
      actorName: access.user.name,
      action: 'supplier.deleted',
      entityType: 'supplier',
      entityId: supplierId,
      detail: { name: existing.name },
    }),
  ]);
  return ok(c, { deleted: true });
});
