import type { Branch, Customer, Product, SaleItem, TenantSummary } from '../../shared/api';
import type { PriceLevel, TenantRole } from '../../shared/domain';
import type { TenantRow } from '../types';
import type { BranchRow, CustomerRow, ProductRow } from './tenant';

export function serializeTenant(row: TenantRow): TenantSummary {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    status: row.status,
    dbSlot: row.db_slot,
    ownerEmail: row.owner_email,
    ownerName: row.owner_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function serializeBranch(row: BranchRow): Branch {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    address: row.address,
    phone: row.phone,
    isActive: row.is_active === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function serializeProduct(row: ProductRow): Product {
  return {
    id: row.id,
    sku: row.sku,
    name: row.name,
    category: row.category,
    baseUnit: row.base_unit,
    sellUnit: row.sell_unit,
    conversionFactorMilli: row.conversion_factor_milli,
    priceRetail: row.price_retail,
    priceWholesale: row.price_wholesale,
    priceProject: row.price_project,
    minStockMilli: row.min_stock_milli,
    isActive: row.is_active === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function serializeCustomer(row: CustomerRow): Customer {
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

export function serializeUserRow(row: {
  id: string;
  email: string;
  name: string;
  role: string;
  is_active: number;
  created_at?: string;
  branch_ids?: string | null;
}) {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role as TenantRole,
    isActive: row.is_active === 1,
    branchIds: row.branch_ids ? row.branch_ids.split(',').filter(Boolean) : [],
    ...(row.created_at ? { createdAt: row.created_at } : {}),
  };
}

export function serializeSaleItem(row: {
  id: string;
  product_id: string;
  product_name: string;
  sku: string;
  sell_unit: string;
  base_unit: string;
  conversion_factor_milli: number;
  qty_milli: number;
  qty_base_milli: number;
  unit_price: number;
  line_total: number;
}): SaleItem {
  return {
    id: row.id,
    productId: row.product_id,
    productName: row.product_name,
    sku: row.sku,
    sellUnit: row.sell_unit,
    baseUnit: row.base_unit,
    conversionFactorMilli: row.conversion_factor_milli,
    qtyMilli: row.qty_milli,
    qtyBaseMilli: row.qty_base_milli,
    unitPrice: row.unit_price,
    lineTotal: row.line_total,
  };
}

export function priceLevel(value: string): PriceLevel {
  if (value === 'wholesale' || value === 'project') return value;
  return 'retail';
}
