import type { PaymentMethod, PriceLevel, SaleType, TenantRole } from './domain';

export type ApiErrorPayload = {
  error: {
    code: string;
    message: string;
    fields?: Record<string, string>;
  };
};

export type PlatformUser = {
  id: string;
  email: string;
  name: string;
};

export type TenantSummary = {
  id: string;
  slug: string;
  name: string;
  status: 'provisioning' | 'active' | 'suspended';
  dbSlot: string;
  ownerEmail: string;
  ownerName: string;
  createdAt: string;
  updatedAt: string;
};

export type TenantOverview = {
  tenant: TenantSummary;
  summary: {
    branches: number;
    users: number;
    products: number;
    salesTodayCount: number;
    salesTodayTotal: number;
    receivablesTotal: number;
    receivablesCount: number;
    lowStockCount: number;
  };
};

export type Branch = {
  id: string;
  code: string;
  name: string;
  address: string | null;
  phone: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

export type Product = {
  id: string;
  sku: string;
  name: string;
  category: string | null;
  baseUnit: string;
  sellUnit: string;
  conversionFactorMilli: number;
  priceRetail: number;
  priceWholesale: number | null;
  priceProject: number | null;
  minStockMilli: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

export type Customer = {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  priceLevel: PriceLevel;
  creditLimit: number;
  creditTermDays: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

export type TenantUser = {
  id: string;
  email: string;
  name: string;
  role: TenantRole;
  isActive: boolean;
  branchIds: string[];
  createdAt?: string;
};

export type StockRow = {
  productId: string;
  sku: string;
  name: string;
  category: string | null;
  baseUnit: string;
  sellUnit: string;
  conversionFactorMilli: number;
  priceRetail: number;
  priceWholesale: number | null;
  priceProject: number | null;
  minStockMilli: number;
  qtyMilli: number;
  isLow: boolean;
};

export type SaleItem = {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  sellUnit: string;
  baseUnit: string;
  conversionFactorMilli: number;
  qtyMilli: number;
  qtyBaseMilli: number;
  unitPrice: number;
  lineTotal: number;
};

export type Payment = {
  id: string;
  saleId: string;
  amount: number;
  method: PaymentMethod;
  note: string | null;
  receivedBy: string;
  receivedByName?: string | null;
  createdAt: string;
};

export type Sale = {
  id: string;
  invoiceNo: string;
  branchId: string;
  branchName?: string | null;
  cashierId: string;
  cashierName?: string | null;
  customerId: string | null;
  customerName?: string | null;
  saleType: SaleType;
  subtotal: number;
  total: number;
  paidAmount: number;
  remaining: number;
  cashReceived: number | null;
  changeAmount: number;
  dueDate: string | null;
  status: 'posted' | 'voided';
  createdAt: string;
  items?: SaleItem[];
  payments?: Payment[];
};

export type Receivable = {
  id: string;
  invoiceNo: string;
  branchId: string;
  branchName: string;
  customerId: string;
  customerName: string;
  customerPhone: string | null;
  createdAt: string;
  dueDate: string;
  total: number;
  paidAmount: number;
  remaining: number;
  status: 'unpaid' | 'partial' | 'overdue' | 'paid';
};

export type ReportSummary = {
  date: string;
  branchId: string | null;
  salesCount: number;
  salesTotal: number;
  receivablesTotal: number;
  receivablesCount: number;
  lowStockCount: number;
  recentSales: Sale[];
  dueReceivables: Receivable[];
};

export type AuditLogRow = {
  id: string;
  actorType: string;
  actorName: string | null;
  action: string;
  entityType: string | null;
  entityId: string | null;
  detail: string | null;
  createdAt: string;
};

export type ApiEnvelope<T> = { data: T };
