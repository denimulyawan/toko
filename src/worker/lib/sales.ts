import type { Payment, Receivable, Sale, SaleItem } from '../../shared/api';
import { jakartaDateString } from '../../shared/domain';
import { all, one } from './db';

export type SaleJoinRow = {
  id: string;
  invoice_no: string;
  idempotency_key: string;
  branch_id: string;
  branch_name?: string | null;
  cashier_id: string;
  cashier_name?: string | null;
  customer_id: string | null;
  customer_name?: string | null;
  sale_type: 'cash' | 'credit';
  subtotal: number;
  total: number;
  paid_amount: number;
  cash_received: number | null;
  change_amount: number;
  due_date: string | null;
  status: 'posted' | 'voided';
  created_at: string;
};

export const SALE_SELECT = `SELECT s.*, b.name AS branch_name, u.name AS cashier_name, c.name AS customer_name
  FROM sales s
  JOIN branches b ON b.id = s.branch_id
  JOIN users u ON u.id = s.cashier_id
  LEFT JOIN customers c ON c.id = s.customer_id`;

export type SaleItemRow = {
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
};

function toSaleItem(row: SaleItemRow): SaleItem {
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

export function toSale(row: SaleJoinRow): Sale {
  return {
    id: row.id,
    invoiceNo: row.invoice_no,
    branchId: row.branch_id,
    branchName: row.branch_name ?? null,
    cashierId: row.cashier_id,
    cashierName: row.cashier_name ?? null,
    customerId: row.customer_id,
    customerName: row.customer_name ?? null,
    saleType: row.sale_type,
    subtotal: row.subtotal,
    total: row.total,
    paidAmount: row.paid_amount,
    remaining: row.total - row.paid_amount,
    cashReceived: row.cash_received,
    changeAmount: row.change_amount,
    dueDate: row.due_date,
    status: row.status,
    createdAt: row.created_at,
  };
}

export async function loadSale(db: D1Database, id: string): Promise<Sale | null> {
  const row = await one<SaleJoinRow>(db, `${SALE_SELECT} WHERE s.id = ?`, id);
  if (!row) return null;
  const itemRows = await all<SaleItemRow>(db, 'SELECT * FROM sale_items WHERE sale_id = ? ORDER BY rowid', id);
  const paymentRows = await all<{
    id: string;
    sale_id: string;
    amount: number;
    method: 'cash' | 'transfer';
    note: string | null;
    received_by: string;
    received_by_name: string | null;
    created_at: string;
  }>(
    db,
    `SELECT p.id, p.sale_id, p.amount, p.method, p.note, p.received_by, p.created_at, u.name AS received_by_name
     FROM payments p JOIN users u ON u.id = p.received_by
     WHERE p.sale_id = ? ORDER BY p.created_at, p.id`,
    id,
  );
  const sale = toSale(row);
  sale.items = itemRows.map(toSaleItem);
  sale.payments = paymentRows.map<Payment>((p) => ({
    id: p.id,
    saleId: p.sale_id,
    amount: p.amount,
    method: p.method,
    note: p.note,
    receivedBy: p.received_by,
    receivedByName: p.received_by_name,
    createdAt: p.created_at,
  }));
  return sale;
}

export type ReceivableJoinRow = {
  id: string;
  invoice_no: string;
  branch_id: string;
  branch_name: string;
  customer_id: string;
  customer_name: string;
  customer_phone: string | null;
  created_at: string;
  due_date: string;
  total: number;
  paid_amount: number;
};

export const RECEIVABLE_SELECT = `SELECT s.id, s.invoice_no, s.branch_id, b.name AS branch_name,
    s.customer_id, c.name AS customer_name, c.phone AS customer_phone,
    s.created_at, s.due_date, s.total, s.paid_amount
  FROM sales s
  JOIN branches b ON b.id = s.branch_id
  JOIN customers c ON c.id = s.customer_id`;

export function toReceivable(row: ReceivableJoinRow, today: string = jakartaDateString()): Receivable {
  const remaining = row.total - row.paid_amount;
  let status: Receivable['status'] = 'unpaid';
  if (remaining <= 0) status = 'paid';
  else if (row.due_date < today) status = 'overdue';
  else if (row.paid_amount > 0) status = 'partial';
  return {
    id: row.id,
    invoiceNo: row.invoice_no,
    branchId: row.branch_id,
    branchName: row.branch_name,
    customerId: row.customer_id,
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    createdAt: row.created_at,
    dueDate: row.due_date,
    total: row.total,
    paidAmount: row.paid_amount,
    remaining,
    status,
  };
}
