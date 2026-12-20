export const TENANT_ROLES = ['owner', 'admin', 'cashier'] as const;
export type TenantRole = (typeof TENANT_ROLES)[number];

export const PRICE_LEVELS = ['retail', 'wholesale', 'project'] as const;
export type PriceLevel = (typeof PRICE_LEVELS)[number];

export const SALE_TYPES = ['cash', 'credit'] as const;
export type SaleType = (typeof SALE_TYPES)[number];

export const PAYMENT_METHODS = ['cash', 'transfer'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const QTY_SCALE = 1000;
export const MAX_QTY_MILLI = 1_000_000_000_000;
export const MAX_PRICE = 1_000_000_000_000;

export function isSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

/** Pembulatan setengah ke atas untuk bilangan positif: numerator / denominator. */
export function roundHalfUpDiv(numerator: bigint, denominator: bigint): bigint {
  if (numerator < 0n || denominator <= 0n) throw new Error('Pembulatan hanya untuk bilangan positif');
  return (numerator * 2n + denominator) / (denominator * 2n);
}

export type LineCalculation = {
  qtyBaseMilli: number;
  lineTotal: number;
};

/**
 * qtyMilli dan conversionFactorMilli sama-sama berskala 1000.
 * Harga satuan dalam Rupiah penuh per satuan jual.
 */
export function calculateLine(
  qtyMilli: number,
  conversionFactorMilli: number,
  unitPrice: number,
): LineCalculation {
  if (!isSafeInteger(qtyMilli) || qtyMilli <= 0) throw new Error('Jumlah harus lebih dari nol');
  if (!isSafeInteger(conversionFactorMilli) || conversionFactorMilli <= 0) {
    throw new Error('Faktor konversi tidak valid');
  }
  if (!isSafeInteger(unitPrice) || unitPrice < 0) throw new Error('Harga tidak valid');

  const qtyBase = roundHalfUpDiv(BigInt(qtyMilli) * BigInt(conversionFactorMilli), 1000n);
  const lineTotal = roundHalfUpDiv(BigInt(qtyMilli) * BigInt(unitPrice), 1000n);

  if (qtyBase <= 0n) throw new Error('Jumlah dalam satuan dasar terlalu kecil');
  if (qtyBase > BigInt(MAX_QTY_MILLI)) throw new Error('Jumlah melebihi batas');
  if (lineTotal > BigInt(MAX_PRICE)) throw new Error('Nilai transaksi melebihi batas');

  return { qtyBaseMilli: Number(qtyBase), lineTotal: Number(lineTotal) };
}

export type PriceSource = {
  priceRetail: number;
  priceWholesale: number | null;
  priceProject: number | null;
};

export function priceForLevel(product: PriceSource, level: PriceLevel): number {
  if (level === 'wholesale' && product.priceWholesale !== null) return product.priceWholesale;
  if (level === 'project' && product.priceProject !== null) return product.priceProject;
  return product.priceRetail;
}

export function toNumberOrNull(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

export function formatRupiah(value: number): string {
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(value));
  return `${sign}Rp${new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(abs)}`;
}

/** Menampilkan kuantitas berskala 1000 dengan maksimal 3 angka desimal. */
export function formatQty(qtyMilli: number): string {
  const sign = qtyMilli < 0 ? '-' : '';
  const abs = Math.abs(qtyMilli);
  const whole = Math.floor(abs / 1000);
  const frac = String(abs % 1000).padStart(3, '0').replace(/0+$/, '');
  const wholeText = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(whole);
  return frac ? `${sign}${wholeText},${frac}` : `${sign}${wholeText}`;
}

/** Mengubah string desimal sederhana (maksimal 3 angka di belakang koma) menjadi qtyMilli. */
export function parseQtyInput(input: string): number | null {
  const text = input.trim().replace(',', '.');
  if (!/^\d{1,12}(\.\d{1,3})?$/.test(text)) return null;
  const [whole, fraction = ''] = text.split('.');
  const milli = Number(whole) * 1000 + Number(fraction.padEnd(3, '0'));
  return Number.isSafeInteger(milli) && milli <= MAX_QTY_MILLI ? milli : null;
}

/** Input Rupiah bilangan bulat non-negatif, boleh memakai titik ribuan. */
export function parseRupiahInput(input: string): number | null {
  const cleaned = input.trim().replace(/[.\s]/g, '').replace(/^Rp/i, '');
  if (!/^\d{1,15}$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isSafeInteger(n) && n <= MAX_PRICE ? n : null;
}

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim()) && value.trim().length <= 254;
}

/** slug: 3–32 karakter, huruf kecil/angka/tanda hubung, tidak diawali/diakhiri tanda hubung. */
export function normalizeSlug(value: string): string {
  return value.trim().toLowerCase();
}

export function isValidSlug(value: string): boolean {
  return /^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/.test(value);
}

/** Tanggal lokal Asia/Jakarta (UTC+7) dalam format YYYY-MM-DD. */
export function jakartaDateString(date: Date = new Date()): string {
  const shifted = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
}

/** Rentang satu hari kalender Asia/Jakarta sebagai ISO UTC [start, end). */
export function jakartaDayRange(date: Date = new Date()): { date: string; startUtc: string; endUtc: string } {
  const localDate = jakartaDateString(date);
  const start = new Date(`${localDate}T00:00:00+07:00`);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { date: localDate, startUtc: start.toISOString(), endUtc: end.toISOString() };
}

export function isValidDateOnly(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(iso));
}

export function formatDateOnly(date: string): string {
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    dateStyle: 'medium',
  }).format(new Date(`${date}T00:00:00+07:00`));
}
