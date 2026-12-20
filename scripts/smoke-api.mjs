import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const base = process.env.API_BASE ?? 'http://127.0.0.1:8787';

function readDevVar(name) {
  if (process.env[name]) return process.env[name];
  try {
    const text = readFileSync(join(root, '.dev.vars'), 'utf8');
    for (const line of text.split(/\r?\n/)) {
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq > 0 && line.slice(0, eq).trim() === name) return line.slice(eq + 1).trim();
    }
  } catch {}
  return undefined;
}

class Client {
  constructor(label) {
    this.label = label;
    this.cookies = new Map();
  }
  async request(method, path, body, { expected } = {}) {
    const headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (this.cookies.size) headers.cookie = [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    const response = await fetch(`${base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const setCookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
    for (const raw of setCookies) {
      const first = raw.split(';')[0];
      const eq = first.indexOf('=');
      const name = first.slice(0, eq);
      const value = first.slice(eq + 1);
      if (!value) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    let json = null;
    try { json = await response.json(); } catch {}
    if (expected !== undefined && response.status !== expected) {
      throw new Error(`${this.label} ${method} ${path} -> ${response.status} (diharapkan ${expected})\n${JSON.stringify(json, null, 2)}`);
    }
    return { status: response.status, data: json?.data, error: json?.error };
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(`ASSERTION GAGAL: ${message}`);
  console.log(`  ok - ${message}`);
}

const stamp = Date.now().toString(36);
const slugA = `tb-maju-${stamp}`.slice(0, 32);
const slugB = `tb-sinar-${stamp}`.slice(0, 32);
const platformEmail = 'pemilik@toko.test';
const platformPassword = 'RahasiaDemo123!';
const platform = new Client('platform');

console.log('1. Bootstrap dan login pemilik aplikasi');
const setup = await platform.request('GET', '/api/platform/auth/setup-status', undefined, { expected: 200 });
if (setup.data.needsBootstrap) {
  const token = readDevVar('BOOTSTRAP_TOKEN');
  if (!token) throw new Error('BOOTSTRAP_TOKEN tidak ditemukan di .dev.vars');
  await platform.request('POST', '/api/platform/bootstrap', { token, name: 'Deni Mulyawan', email: platformEmail, password: platformPassword }, { expected: 201 });
  console.log('  ok - pemilik aplikasi pertama dibuat');
} else {
  console.log('  ok - platform sudah memiliki pemilik, lanjut login');
}
await platform.request('POST', '/api/platform/auth/login', { email: platformEmail, password: platformPassword }, { expected: 200 });
const me = await platform.request('GET', '/api/platform/auth/me', undefined, { expected: 200 });
assert(me.data.user.email === platformEmail, 'sesi pemilik aplikasi aktif');

console.log('2. Pemilik aplikasi membuat dua toko');
const ownerPassword = 'PemilikToko123!';
const createdA = await platform.request('POST', '/api/platform/tenants', {
  name: `TB Maju ${stamp}`, slug: slugA, ownerName: 'Budi Maju', ownerEmail: `budi.${stamp}@toko.test`, ownerPassword,
}, { expected: 201 });
const tenantA = createdA.data.tenant;
assert(tenantA.status === 'active' && /^TENANT_0[1-9]$/.test(tenantA.dbSlot), `toko A aktif di slot ${tenantA.dbSlot}`);
const createdB = await platform.request('POST', '/api/platform/tenants', {
  name: `TB Sinar ${stamp}`, slug: slugB, ownerName: 'Sari Sinar', ownerEmail: `sari.${stamp}@toko.test`, ownerPassword,
}, { expected: 201 });
const tenantB = createdB.data.tenant;
assert(tenantB.status === 'active' && tenantB.dbSlot !== tenantA.dbSlot, `toko B aktif di slot ${tenantB.dbSlot}`);
const duplicate = await platform.request('POST', '/api/platform/tenants', {
  name: 'Duplikat', slug: slugA, ownerName: 'Pemilik Duplikat', ownerEmail: `x.${stamp}@toko.test`, ownerPassword,
}, { expected: 409 });
assert(duplicate.error.code === 'SLUG_TAKEN', 'kode toko duplikat ditolak');

console.log('3. Pemilik toko A menyiapkan cabang, pengguna, barang, pelanggan, stok');
const ownerA = new Client('ownerA');
await ownerA.request('POST', `/api/t/${slugA}/auth/login`, { email: `budi.${stamp}@toko.test`, password: ownerPassword }, { expected: 200 });
const meA = await ownerA.request('GET', `/api/t/${slugA}/auth/me`, undefined, { expected: 200 });
assert(meA.data.user.role === 'owner', 'pemilik toko A login sebagai owner');
let branches = (await ownerA.request('GET', `/api/t/${slugA}/branches`, undefined, { expected: 200 })).data.branches;
assert(branches.length === 1 && branches[0].code === 'PUSAT', 'cabang utama otomatis dibuat');
const mainBranch = branches[0];
const secondBranch = (await ownerA.request('POST', `/api/t/${slugA}/branches`, { code: 'KEDUA', name: 'Cabang Kedua', address: 'Jl. Kedua', phone: '08123' }, { expected: 201 })).data.branch;
const cashierEmail = `kasir.${stamp}@toko.test`;
const cashier = (await ownerA.request('POST', `/api/t/${slugA}/users`, {
  name: 'Kasir A', email: cashierEmail, password: 'KasirToko123!', role: 'cashier', branchIds: [mainBranch.id],
}, { expected: 201 })).data.user;
assert(cashier.branchIds.length === 1, 'kasir ditugaskan ke satu cabang');
const products = {};
for (const input of [
  { sku: 'SMN', name: 'Semen Tiga Roda', category: 'Semen', baseUnit: 'kg', sellUnit: 'sak', conversionFactorMilli: 50000, priceRetail: 65000, priceWholesale: 63000, priceProject: 62000, minStockMilli: 100000 },
  { sku: 'PSR', name: 'Pasir Beton', category: 'Material', baseUnit: 'm3', sellUnit: 'm3', conversionFactorMilli: 1000, priceRetail: 250000, priceWholesale: null, priceProject: null, minStockMilli: 2000 },
  { sku: 'CTK', name: 'Cat Tembok 5 kg', category: 'Cat', baseUnit: 'kaleng', sellUnit: 'kaleng', conversionFactorMilli: 1000, priceRetail: 185000, priceWholesale: 180000, priceProject: null, minStockMilli: 5000 },
  { sku: 'BET', name: 'Besi Beton 10 mm', category: 'Besi', baseUnit: 'batang', sellUnit: 'batang', conversionFactorMilli: 1000, priceRetail: 78000, priceWholesale: null, priceProject: null, minStockMilli: 0 },
]) {
  const product = (await ownerA.request('POST', `/api/t/${slugA}/products`, input, { expected: 201 })).data.product;
  products[input.sku] = product;
}
assert(Object.keys(products).length === 4, 'empat barang dibuat');
const contractor = (await ownerA.request('POST', `/api/t/${slugA}/customers`, {
  name: 'CV Bangun Jaya', phone: '0812345', address: 'Proyek Perumahan', priceLevel: 'project', creditLimit: 100000, creditTermDays: 14,
}, { expected: 201 })).data.customer;
const walkIn = (await ownerA.request('POST', `/api/t/${slugA}/customers`, {
  name: 'Ibu Siti', phone: '089999', address: 'Pasar', priceLevel: 'retail', creditLimit: 0, creditTermDays: 0,
}, { expected: 201 })).data.customer;
await ownerA.request('POST', `/api/t/${slugA}/stocks/opening`, { branchId: mainBranch.id, productId: products.SMN.id, qtyMilli: 500000, note: 'Stok awal gudang' }, { expected: 201 });
const duplicateOpening = await ownerA.request('POST', `/api/t/${slugA}/stocks/opening`, { branchId: mainBranch.id, productId: products.SMN.id, qtyMilli: 1000, note: 'Ulangi' }, { expected: 409 });
assert(duplicateOpening.error.code === 'OPENING_STOCK_EXISTS', 'stok awal tidak dapat ditimpa dari layar stok awal');
await ownerA.request('POST', `/api/t/${slugA}/stocks/opening`, { branchId: mainBranch.id, productId: products.PSR.id, qtyMilli: 10000, note: 'Stok awal' }, { expected: 201 });
await ownerA.request('POST', `/api/t/${slugA}/stocks/opening`, { branchId: mainBranch.id, productId: products.CTK.id, qtyMilli: 20000, note: 'Stok awal' }, { expected: 201 });
await ownerA.request('POST', `/api/t/${slugA}/stocks/opening`, { branchId: secondBranch.id, productId: products.SMN.id, qtyMilli: 100000, note: 'Stok awal cabang kedua' }, { expected: 201 });

console.log('4. Kasir A membuat penjualan tunai dan bon');
const cashierA = new Client('cashierA');
await cashierA.request('POST', `/api/t/${slugA}/auth/login`, { email: cashierEmail, password: 'KasirToko123!' }, { expected: 200 });
const cashKey = `cash-${stamp}`;
const cashBody = {
  idempotencyKey: cashKey, branchId: mainBranch.id, saleType: 'cash', customerId: null,
  items: [{ productId: products.SMN.id, qtyMilli: 2000 }], cashReceived: 150000,
};
const cashSale = await cashierA.request('POST', `/api/t/${slugA}/sales`, cashBody, { expected: 201 });
assert(cashSale.data.sale.total === 130000, 'total tunai 2 sak semen = Rp130.000');
assert(cashSale.data.sale.changeAmount === 20000, 'kembalian tunai = Rp20.000');
const cashRepeat = await cashierA.request('POST', `/api/t/${slugA}/sales`, cashBody, { expected: 200 });
assert(cashRepeat.data.idempotent === true && cashRepeat.data.sale.id === cashSale.data.sale.id, 'permintaan ulang tidak membuat nota ganda');
let stock = (await cashierA.request('GET', `/api/t/${slugA}/stocks?branchId=${mainBranch.id}`, undefined, { expected: 200 })).data.stocks;
let cementStock = stock.find((row) => row.productId === products.SMN.id);
assert(cementStock.qtyMilli === 400000, 'stok semen berkurang dari 500 kg menjadi 400 kg');

const due = new Date(Date.now() + 14 * 86400000);
const dueDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(due);
const creditBody = {
  idempotencyKey: `credit-${stamp}`, branchId: mainBranch.id, customerId: contractor.id, saleType: 'credit',
  items: [{ productId: products.SMN.id, qtyMilli: 3000 }], downPayment: 50000, dueDate,
};
const creditSale = await cashierA.request('POST', `/api/t/${slugA}/sales`, creditBody, { expected: 201 });
assert(creditSale.data.sale.total === 186000, 'total bon 3 sak harga proyek = Rp186.000');
assert(creditSale.data.sale.remaining === 136000, 'sisa bon setelah DP = Rp136.000');
assert(typeof creditSale.data.warning === 'string' && creditSale.data.warning.includes('batas bon'), 'peringatan batas bon muncul tanpa memblokir');
stock = (await cashierA.request('GET', `/api/t/${slugA}/stocks?branchId=${mainBranch.id}`, undefined, { expected: 200 })).data.stocks;
assert(stock.find((row) => row.productId === products.SMN.id).qtyMilli === 250000, 'stok semen berkurang 150 kg menjadi 250 kg');

console.log('5. Piutang, pembayaran sebagian, lebih bayar, dan pelunasan');
let receivables = (await cashierA.request('GET', `/api/t/${slugA}/receivables`, undefined, { expected: 200 })).data.receivables;
assert(receivables.length === 1 && receivables[0].remaining === 136000, 'bon tampil di daftar piutang');
const pay1 = await cashierA.request('POST', `/api/t/${slugA}/receivables/${creditSale.data.sale.id}/payments`, { idempotencyKey: `pay1-${stamp}`, amount: 50000, method: 'transfer' }, { expected: 201 });
assert(pay1.data.sale.remaining === 86000, 'pembayaran sebagian mengurangi sisa menjadi Rp86.000');
const overpay = await cashierA.request('POST', `/api/t/${slugA}/receivables/${creditSale.data.sale.id}/payments`, { idempotencyKey: `pay-over-${stamp}`, amount: 100000, method: 'cash' }, { expected: 400 });
assert(overpay.error.code === 'PAYMENT_EXCEEDS_REMAINING', 'pembayaran melebihi sisa ditolak');
const pay2 = await cashierA.request('POST', `/api/t/${slugA}/receivables/${creditSale.data.sale.id}/payments`, { idempotencyKey: `pay2-${stamp}`, amount: 86000, method: 'cash' }, { expected: 201 });
assert(pay2.data.sale.remaining === 0, 'bon lunas setelah pembayaran kedua');
const pay2Repeat = await cashierA.request('POST', `/api/t/${slugA}/receivables/${creditSale.data.sale.id}/payments`, { idempotencyKey: `pay2-${stamp}`, amount: 86000, method: 'cash' }, { expected: 200 });
assert(pay2Repeat.data.idempotent === true && pay2Repeat.data.sale.paidAmount === 186000, 'pembayaran ulang tidak menggandakan pelunasan');
receivables = (await cashierA.request('GET', `/api/t/${slugA}/receivables`, undefined, { expected: 200 })).data.receivables;
assert(receivables.length === 0, 'bon lunas hilang dari daftar piutang belum lunas');

console.log('6. Batas stok dan bukti atomik');
const beforeCount = (await ownerA.request('GET', `/api/t/${slugA}/sales`, undefined, { expected: 200 })).data.sales.length;
const tooMuch = await cashierA.request('POST', `/api/t/${slugA}/sales`, {
  idempotencyKey: `oversell-${stamp}`, branchId: mainBranch.id, saleType: 'cash', items: [{ productId: products.SMN.id, qtyMilli: 100000 }], cashReceived: 999999999,
}, { expected: 409 });
assert(tooMuch.error.code === 'STOCK_INSUFFICIENT', 'penjualan melebihi stok ditolak');
const afterCount = (await ownerA.request('GET', `/api/t/${slugA}/sales`, undefined, { expected: 200 })).data.sales.length;
assert(beforeCount === afterCount, 'tidak ada nota tersimpan dari penjualan yang gagal');
const branchForbidden = await cashierA.request('POST', `/api/t/${slugA}/stocks/opening`, { branchId: mainBranch.id, productId: products.PSR.id, qtyMilli: 1000, note: 'Coba' }, { expected: 403 });
assert(branchForbidden.error.code === 'FORBIDDEN', 'kasir tidak dapat mencatat stok awal');

console.log('7. Laporan pemilik toko');
const summary = (await ownerA.request('GET', `/api/t/${slugA}/reports/summary`, undefined, { expected: 200 })).data.summary;
assert(summary.salesCount === 2 && summary.salesTotal === 316000, 'ringkasan hari ini menghitung 2 transaksi Rp316.000');
assert(summary.receivablesTotal === 0, 'piutang lunas tidak dihitung');
const reportSales = (await ownerA.request('GET', `/api/t/${slugA}/reports/sales`, undefined, { expected: 200 })).data.sales;
assert(reportSales.length === 2, 'laporan penjualan menampilkan dua nota');
const reportStock = (await ownerA.request('GET', `/api/t/${slugA}/reports/stock`, undefined, { expected: 200 })).data.stocks;
assert(reportStock.some((row) => row.branchId === secondBranch.id && row.qtyMilli === 100000), 'stok cabang kedua tetap terpisah');
const audit = (await ownerA.request('GET', `/api/t/${slugA}/audit-logs`, undefined, { expected: 200 })).data.auditLogs;
assert(audit.some((row) => row.action === 'sale.created') && audit.some((row) => row.action === 'payment.created'), 'audit mencatat penjualan dan pembayaran');

console.log('8. Isolasi data antar-toko');
const ownerB = new Client('ownerB');
await ownerB.request('POST', `/api/t/${slugB}/auth/login`, { email: `sari.${stamp}@toko.test`, password: ownerPassword }, { expected: 200 });
const productsB = (await ownerB.request('GET', `/api/t/${slugB}/products`, undefined, { expected: 200 })).data.products;
assert(productsB.length === 0, 'toko B tidak melihat barang toko A');
const crossSale = await ownerB.request('GET', `/api/t/${slugB}/sales/${cashSale.data.sale.id}`, undefined, { expected: 404 });
assert(crossSale.error.code === 'SALE_NOT_FOUND', 'ID nota toko A tidak dapat dibuka lewat toko B');
const crossToken = await ownerA.request('GET', `/api/t/${slugB}/products`, undefined, { expected: 401 });
assert(crossToken.error.code === 'UNAUTHENTICATED', 'sesi toko A ditolak di toko B');
const crossReceivable = await ownerB.request('POST', `/api/t/${slugB}/receivables/${creditSale.data.sale.id}/payments`, { idempotencyKey: `cross-${stamp}`, amount: 1000, method: 'cash' }, { expected: 404 });
assert(crossReceivable.error.code === 'SALE_NOT_FOUND', 'pembayaran lintas toko lewat ID ditolak');
const cashierManager = await cashierA.request('POST', `/api/t/${slugA}/users`, { name: 'Coba Admin', email: `xadmin.${stamp}@toko.test`, password: 'KasirToko123!', role: 'admin', branchIds: [] }, { expected: 403 });
assert(cashierManager.error.code === 'FORBIDDEN', 'kasir tidak dapat membuat pengguna');

console.log('9. Mode bantuan pemilik aplikasi dan penangguhan toko');
const overview = await platform.request('GET', `/api/platform/tenants/${tenantA.id}/overview`, undefined, { expected: 200 });
assert(overview.data.summary.products === 4 && overview.data.summary.salesTodayCount === 2, 'mode bantuan membaca ringkasan toko A dengan benar');
const suspended = await platform.request('PATCH', `/api/platform/tenants/${tenantB.id}`, { status: 'suspended' }, { expected: 200 });
assert(suspended.data.tenant.status === 'suspended', 'pemilik aplikasi menangguhkan toko B');
const blocked = await ownerB.request('GET', `/api/t/${slugB}/products`, undefined, { expected: 403 });
assert(blocked.error.code === 'TENANT_UNAVAILABLE', 'pengguna toko yang ditangguhkan tidak dapat mengakses data');
await platform.request('PATCH', `/api/platform/tenants/${tenantB.id}`, { status: 'active' }, { expected: 200 });

console.log('\nSEMUA PENGUJIAN API LULUS');
console.log(JSON.stringify({ slugA, slugB, platformEmail, platformPassword, ownerEmailA: `budi.${stamp}@toko.test`, ownerEmailB: `sari.${stamp}@toko.test`, ownerPassword, cashierEmailA: cashierEmail, cashierPassword: 'KasirToko123!' }, null, 2));
