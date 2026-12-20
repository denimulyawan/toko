import { describe, expect, it } from 'vitest';
import {
  calculateLine,
  formatQty,
  formatRupiah,
  isValidDateOnly,
  isValidEmail,
  isValidSlug,
  jakartaDateString,
  parseQtyInput,
  parseRupiahInput,
  priceForLevel,
  roundHalfUpDiv,
} from '../src/shared/domain';

describe('perhitungan baris penjualan', () => {
  it('2 sak semen @50 kg dengan harga Rp65.000 menjadi Rp130.000 dan 100 kg', () => {
    expect(calculateLine(2000, 50000, 65000)).toEqual({ qtyBaseMilli: 100000, lineTotal: 130000 });
  });

  it('mendukung kuantitas pecahan 0,5 sak', () => {
    expect(calculateLine(500, 50000, 65000)).toEqual({ qtyBaseMilli: 25000, lineTotal: 32500 });
  });

  it('membulatkan setengah ke atas ke Rupiah penuh', () => {
    expect(roundHalfUpDiv(1500n, 1000n)).toBe(2n);
    expect(roundHalfUpDiv(1499n, 1000n)).toBe(1n);
    expect(calculateLine(1500, 1000, 1).lineTotal).toBe(2);
  });

  it('menolak jumlah nol, negatif, dan faktor konversi tidak valid', () => {
    expect(() => calculateLine(0, 1000, 1000)).toThrow();
    expect(() => calculateLine(-1, 1000, 1000)).toThrow();
    expect(() => calculateLine(1000, 0, 1000)).toThrow();
    expect(() => calculateLine(1000, 1000, -1)).toThrow();
  });

  it('memilih harga sesuai kategori pelanggan dan kembali ke eceran bila kosong', () => {
    const product = { priceRetail: 65000, priceWholesale: 63000, priceProject: 62000 };
    expect(priceForLevel(product, 'retail')).toBe(65000);
    expect(priceForLevel(product, 'wholesale')).toBe(63000);
    expect(priceForLevel(product, 'project')).toBe(62000);
    expect(priceForLevel({ priceRetail: 65000, priceWholesale: null, priceProject: null }, 'project')).toBe(65000);
  });
});

describe('input angka dan format', () => {
  it('mengubah input kuantitas desimal ke per seribu', () => {
    expect(parseQtyInput('2')).toBe(2000);
    expect(parseQtyInput('0,5')).toBe(500);
    expect(parseQtyInput('1.25')).toBe(1250);
    expect(parseQtyInput('')).toBeNull();
    expect(parseQtyInput('1.2345')).toBeNull();
    expect(parseQtyInput('-2')).toBeNull();
    expect(parseQtyInput('1.000')).toBe(1000);
  });

  it('menerima Rupiah dengan titik ribuan dan menolak teks lain', () => {
    expect(parseRupiahInput('150000')).toBe(150000);
    expect(parseRupiahInput('150.000')).toBe(150000);
    expect(parseRupiahInput('Rp 1.250.000')).toBe(1250000);
    expect(parseRupiahInput('12,5')).toBeNull();
    expect(parseRupiahInput('abc')).toBeNull();
  });

  it('memformat Rupiah dan kuantitas', () => {
    expect(formatRupiah(1250000)).toBe('Rp1.250.000');
    expect(formatRupiah(-5000)).toBe('-Rp5.000');
    expect(formatQty(2500)).toBe('2,5');
    expect(formatQty(500)).toBe('0,5');
    expect(formatQty(250000)).toBe('250');
  });
});

describe('validasi dan tanggal toko', () => {
  it('memvalidasi slug', () => {
    expect(isValidSlug('tb-maju-jaya')).toBe(true);
    expect(isValidSlug('toko1')).toBe(true);
    expect(isValidSlug('Toko')).toBe(false);
    expect(isValidSlug('-toko')).toBe(false);
    expect(isValidSlug('ab')).toBe(false);
  });

  it('memvalidasi email sederhana', () => {
    expect(isValidEmail('budi@toko.test')).toBe(true);
    expect(isValidEmail('bukan-email')).toBe(false);
  });

  it('memvalidasi tanggal YYYY-MM-DD', () => {
    expect(isValidDateOnly('2026-12-20')).toBe(true);
    expect(isValidDateOnly('2026-02-30')).toBe(false);
    expect(isValidDateOnly('20-12-2026')).toBe(false);
  });

  it('memakai tanggal Asia/Jakarta, bukan UTC', () => {
    // 20 Des 2026 18:30 UTC = 21 Des 2026 01:30 WIB.
    const instant = new Date('2026-12-20T18:30:00Z');
    expect(jakartaDateString(instant)).toBe('2026-12-21');
    expect(jakartaDateString(new Date('2026-12-20T16:59:59Z'))).toBe('2026-12-20');
  });
});
