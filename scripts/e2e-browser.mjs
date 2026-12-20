import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const base = process.env.API_BASE ?? 'http://127.0.0.1:8787';
const browserCandidates = [
  process.env.BROWSER_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].filter(Boolean);
const executablePath = browserCandidates.find((candidate) => existsSync(candidate));
if (!executablePath) throw new Error('Tidak menemukan browser Edge/Chrome untuk pengujian.');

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

const pageErrors = [];
const browser = await chromium.launch({ executablePath, headless: true });

async function newPage(contextLabel) {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on('pageerror', (error) => pageErrors.push(`${contextLabel}: ${String(error)}`));
  return { context, page };
}

async function waitText(page, text, timeout = 15000) {
  await page.getByText(text, { exact: false }).first().waitFor({ state: 'visible', timeout });
}

async function expectText(page, text) {
  const count = await page.getByText(text, { exact: false }).count();
  if (count === 0) throw new Error(`Teks tidak ditemukan: ${text}`);
  console.log(`  ok - ${text}`);
}

async function fillLabel(page, label, value) {
  await page.getByLabel(label, { exact: false }).fill(value);
}

async function selectInLabel(page, text, option) {
  await page.locator('label').filter({ hasText: text }).locator('select').first().selectOption(option);
}

async function addProductViaUi(page, product) {
  await page.getByLabel('Kode / SKU (kosongkan untuk otomatis)', { exact: true }).fill(product.sku);
  await fillLabel(page, 'Nama barang', product.name);
  await fillLabel(page, 'Kategori (opsional)', product.category);
  await fillLabel(page, 'Satuan dasar stok', product.baseUnit);
  await fillLabel(page, 'Satuan jual (contoh', product.sellUnit);
  await fillLabel(page, '1 satuan jual = berapa satuan dasar', product.conversion);
  await fillLabel(page, 'Harga eceran (Rp)', product.priceRetail);
  await fillLabel(page, 'Harga grosir (Rp, opsional)', product.priceWholesale ?? '');
  await fillLabel(page, 'Harga proyek (Rp, opsional)', product.priceProject ?? '');
  await fillLabel(page, 'Stok minimum dalam satuan dasar', product.minStock ?? '0');
  await page.getByRole('button', { name: 'Tambah Barang' }).click();
  await page.locator('td', { hasText: product.sku }).first().waitFor({ state: 'visible', timeout: 15000 });
  console.log(`  ok - barang ${product.sku} tersimpan`);
}

async function addCustomerViaUi(page, customer) {
  await fillLabel(page, 'Nama pelanggan', customer.name);
  await fillLabel(page, 'Telepon', customer.phone ?? '');
  await fillLabel(page, 'Alamat', customer.address ?? '');
  await selectInLabel(page, 'Kategori harga', customer.priceLevel);
  await fillLabel(page, 'Batas bon (Rp; 0 = tanpa batas khusus)', String(customer.creditLimit ?? 0));
  await fillLabel(page, 'Tempo pembayaran (hari)', String(customer.creditTermDays ?? 14));
  await page.getByRole('button', { name: 'Tambah Pelanggan' }).click();
  await page.locator('td', { hasText: customer.name }).first().waitFor({ state: 'visible', timeout: 15000 });
  console.log(`  ok - pelanggan ${customer.name} tersimpan`);
}

try {
  console.log('1. Pemilik aplikasi: setup/login dan dua toko lewat tampilan');
  const admin = await newPage('platform');
  await admin.page.goto(`${base}/platform/login`, { waitUntil: 'networkidle' });
  if (await admin.page.getByLabel('Token penyiapan').count()) {
    const token = readDevVar('BOOTSTRAP_TOKEN');
    if (!token) throw new Error('BOOTSTRAP_TOKEN tidak ada');
    await fillLabel(admin.page, 'Token penyiapan', token);
    await fillLabel(admin.page, 'Nama', 'Deni Mulyawan');
    await fillLabel(admin.page, 'Email', 'pemilik@toko.test');
    await fillLabel(admin.page, 'Kata sandi', 'RahasiaDemo123!');
    await admin.page.getByRole('button', { name: 'Buat Pemilik dan Masuk' }).click();
  } else {
    await admin.page.getByLabel('Email', { exact: true }).fill('pemilik@toko.test');
    await admin.page.getByLabel('Kata sandi', { exact: true }).fill('RahasiaDemo123!');
    await admin.page.getByRole('button', { name: 'Masuk', exact: true }).click();
  }
  await admin.page.waitForURL('**/platform', { timeout: 15000 });
  await admin.page.getByRole('heading', { name: 'Daftar Toko Langganan' }).waitFor({ timeout: 15000 });
  console.log('  ok - pemilik aplikasi masuk dan melihat daftar toko');

  const tenants = [
    { name: 'TB Maju Jaya', slug: 'tb-maju-jaya', ownerName: 'Budi Maju', ownerEmail: 'budi@majujaya.test' },
    { name: 'TB Sinar Abadi', slug: 'tb-sinar-abadi', ownerName: 'Sari Sinar', ownerEmail: 'sari@sinarabadi.test' },
  ];
  for (const tenant of tenants) {
    await admin.page.getByRole('link', { name: 'Tambah Toko', exact: true }).first().click();
    await admin.page.getByRole('heading', { name: 'Tambah Toko Langganan' }).waitFor();
    await fillLabel(admin.page, 'Nama toko', tenant.name);
    await fillLabel(admin.page, 'Kode toko', tenant.slug);
    await fillLabel(admin.page, 'Nama pemilik toko', tenant.ownerName);
    await fillLabel(admin.page, 'Email pemilik', tenant.ownerEmail);
    await fillLabel(admin.page, 'Kata sandi awal (minimal 8 karakter)', 'PemilikToko123!');
    await fillLabel(admin.page, 'Ulangi kata sandi awal', 'PemilikToko123!');
    await admin.page.getByRole('button', { name: 'Simpan Toko', exact: true }).click();
    await admin.page.waitForURL('**/platform/tenants/**', { timeout: 15000 });
    await admin.page.getByRole('heading', { name: tenant.name, exact: true }).waitFor({ timeout: 15000 });
    await expectText(admin.page, 'Mode bantuan — hanya baca');
    await admin.page.getByRole('link', { name: '← Kembali ke daftar toko' }).click();
    await admin.page.getByRole('heading', { name: 'Daftar Toko Langganan' }).waitFor();
    if (!(await admin.page.getByRole('cell', { name: tenant.slug, exact: true }).count())) throw new Error(`Toko ${tenant.slug} tidak muncul di daftar`);
    console.log(`  ok - toko ${tenant.name} dibuat lewat tampilan`);
  }

  console.log('2. Pemilik toko A: siapkan cabang, kasir, barang, pelanggan, stok awal');
  const owner = await newPage('ownerA');
  await owner.page.goto(`${base}/t/tb-maju-jaya/login`, { waitUntil: 'networkidle' });
  await fillLabel(owner.page, 'Email', 'budi@majujaya.test');
  await fillLabel(owner.page, 'Kata sandi', 'PemilikToko123!');
  await owner.page.getByRole('button', { name: 'Masuk', exact: true }).click();
  await owner.page.waitForURL('**/t/tb-maju-jaya', { timeout: 15000 });
  await owner.page.getByRole('heading', { name: 'Dashboard Toko' }).waitFor({ timeout: 15000 });
  console.log('  ok - pemilik toko A masuk ke dashboard');

  await owner.page.getByRole('link', { name: 'Cabang & Pengguna', exact: true }).click();
  await owner.page.getByRole('heading', { name: 'Cabang & Pengguna' }).waitFor({ timeout: 15000 });
  await fillLabel(owner.page, 'Kode cabang', 'KEDUA');
  await fillLabel(owner.page, 'Nama cabang', 'Cabang Kedua');
  await fillLabel(owner.page, 'Alamat', 'Jl. Kedua No. 2');
  await fillLabel(owner.page, 'Telepon', '081234567');
  await owner.page.getByRole('button', { name: 'Tambah Cabang', exact: true }).click();
  await owner.page.locator('td', { hasText: 'Cabang Kedua' }).first().waitFor({ timeout: 15000 });
  console.log('  ok - cabang kedua dibuat');

  await owner.page.getByLabel('Nama', { exact: true }).fill('Kasir A');
  await owner.page.getByLabel('Email', { exact: true }).fill('kasir@majujaya.test');
  await owner.page.getByLabel('Kata sandi (minimal 8 karakter)', { exact: true }).fill('KasirToko123!');
  await owner.page.getByRole('checkbox', { name: 'Cabang Utama', exact: false }).check();
  await owner.page.getByRole('button', { name: 'Tambah Pengguna', exact: true }).click();
  await owner.page.locator('td', { hasText: 'kasir@majujaya.test' }).first().waitFor({ timeout: 15000 });
  console.log('  ok - akun kasir dibuat dan ditugaskan ke Cabang Utama');

  await owner.page.getByRole('link', { name: 'Barang', exact: true }).click();
  await owner.page.getByRole('heading', { name: 'Barang', exact: true }).waitFor({ timeout: 15000 });
  await addProductViaUi(owner.page, {
    sku: 'SMN', name: 'Semen Tiga Roda', category: 'Semen', baseUnit: 'kg', sellUnit: 'sak', conversion: '50',
    priceRetail: '65000', priceWholesale: '63000', priceProject: '62000', minStock: '100',
  });
  await addProductViaUi(owner.page, {
    sku: 'PSR', name: 'Pasir Beton', category: 'Material', baseUnit: 'm3', sellUnit: 'm3', conversion: '1',
    priceRetail: '250000', priceWholesale: '', priceProject: '', minStock: '2',
  });
  await addProductViaUi(owner.page, {
    sku: 'CTK', name: 'Cat Tembok 5 kg', category: 'Cat', baseUnit: 'kaleng', sellUnit: 'kaleng', conversion: '1',
    priceRetail: '185000', priceWholesale: '180000', priceProject: '', minStock: '5',
  });

  await owner.page.getByRole('link', { name: 'Pelanggan', exact: true }).click();
  await owner.page.getByRole('heading', { name: 'Pelanggan Toko' }).waitFor({ timeout: 15000 });
  await addCustomerViaUi(owner.page, {
    name: 'CV Bangun Jaya', phone: '0812345', address: 'Proyek Perumahan', priceLevel: 'project', creditLimit: 100000, creditTermDays: 14,
  });
  await addCustomerViaUi(owner.page, {
    name: 'Ibu Siti', phone: '089999', address: 'Pasar', priceLevel: 'retail', creditLimit: 0, creditTermDays: 0,
  });

  await owner.page.getByRole('link', { name: 'Stok', exact: true }).click();
  await owner.page.getByRole('heading', { name: 'Stok', exact: true }).waitFor({ timeout: 15000 });
  await selectInLabel(owner.page, 'Cabang', { label: 'PUSAT — Cabang Utama' });
  await selectInLabel(owner.page, 'Barang', { label: 'SMN — Semen Tiga Roda (kg)' });
  await owner.page.getByLabel(/Jumlah dalam satuan dasar/).fill('500');
  await owner.page.getByLabel('Catatan', { exact: true }).fill('Stok awal gudang');
  await owner.page.getByRole('button', { name: 'Catat Stok Awal', exact: true }).click();
  await waitText(owner.page, 'Stok awal berhasil dicatat.');
  await owner.page.locator('td', { hasText: '500 kg' }).first().waitFor({ timeout: 15000 });
  console.log('  ok - stok awal semen 500 kg tercatat di Cabang Utama');

  console.log('3. Kasir A: penjualan tunai lewat tampilan');
  const cashier = await newPage('cashierA');
  await cashier.page.goto(`${base}/t/tb-maju-jaya/login`, { waitUntil: 'networkidle' });
  await fillLabel(cashier.page, 'Email', 'kasir@majujaya.test');
  await fillLabel(cashier.page, 'Kata sandi', 'KasirToko123!');
  await cashier.page.getByRole('button', { name: 'Masuk', exact: true }).click();
  await cashier.page.waitForURL('**/t/tb-maju-jaya/pos', { timeout: 15000 });
  await cashier.page.getByRole('heading', { name: 'Kasir', exact: true }).waitFor({ timeout: 15000 });
  await selectInLabel(cashier.page, 'Cabang', { label: 'PUSAT — Cabang Utama' });
  const cementRow = cashier.page.locator('tr', { hasText: 'Semen Tiga Roda' }).first();
  await cementRow.waitFor({ timeout: 15000 });
  await cashier.page.getByLabel('Jumlah Semen Tiga Roda').fill('2');
  await cementRow.getByRole('button', { name: 'Tambah', exact: true }).click();
  await fillLabel(cashier.page, 'Uang diterima (Rp)', '150000');
  await waitText(cashier.page, 'Kembalian: Rp20.000');
  await cashier.page.getByRole('button', { name: 'Simpan Penjualan', exact: true }).click();
  await cashier.page.waitForURL('**/t/tb-maju-jaya/sales/**', { timeout: 15000 });
  await cashier.page.locator('h1', { hasText: 'Nota INV-' }).waitFor({ timeout: 15000 });
  await expectText(cashier.page, 'Rp130.000');
  await expectText(cashier.page, 'Rp20.000');
  console.log('  ok - penjualan tunai 2 sak semen tersimpan dan nota tampil');

  console.log('4. Kasir A: penjualan bon, peringatan batas bon, dan pembayaran sebagian');
  await cashier.page.getByRole('link', { name: '← Kembali ke Kasir' }).click();
  await cashier.page.getByRole('heading', { name: 'Kasir', exact: true }).waitFor({ timeout: 15000 });
  await selectInLabel(cashier.page, 'Cabang', { label: 'PUSAT — Cabang Utama' });
  await selectInLabel(cashier.page, 'Pelanggan (wajib untuk bon)', { label: 'CV Bangun Jaya' });
  const cementRow2 = cashier.page.locator('tr', { hasText: 'Semen Tiga Roda' }).first();
  await cementRow2.waitFor({ timeout: 15000 });
  await cashier.page.getByLabel('Jumlah Semen Tiga Roda').fill('3');
  await cementRow2.getByRole('button', { name: 'Tambah', exact: true }).click();
  await cashier.page.getByRole('radio', { name: 'Bon', exact: true }).check();
  await fillLabel(cashier.page, 'DP (Rp, boleh kosong)', '50000');
  await waitText(cashier.page, 'Sisa bon: Rp136.000');
  await cashier.page.getByRole('button', { name: 'Simpan Penjualan', exact: true }).click();
  await cashier.page.waitForURL('**/t/tb-maju-jaya/sales/**', { timeout: 15000 });
  await cashier.page.locator('h1', { hasText: 'Nota INV-' }).waitFor({ timeout: 15000 });
  await expectText(cashier.page, 'Rp136.000');
  await expectText(cashier.page, 'melebihi batas bon');
  console.log('  ok - bon 3 sak tersimpan dengan sisa Rp136.000 dan peringatan batas bon tampil');

  await cashier.page.getByRole('link', { name: 'Piutang', exact: true }).click();
  await cashier.page.getByRole('heading', { name: 'Piutang Belum Lunas' }).waitFor({ timeout: 15000 });
  const receivableRow = cashier.page.locator('tr', { hasText: 'CV Bangun Jaya' }).first();
  await receivableRow.getByRole('button', { name: 'Catat Pembayaran', exact: true }).click();
  await fillLabel(cashier.page, 'Nominal pembayaran (Rp)', '50000');
  await selectInLabel(cashier.page, 'Metode', 'transfer');
  await cashier.page.getByRole('button', { name: 'Simpan Pembayaran', exact: true }).click();
  await waitText(cashier.page, 'Pembayaran Rp50.000');
  await cashier.page.locator('tr', { hasText: 'CV Bangun Jaya' }).first().locator('td', { hasText: 'Rp86.000' }).waitFor({ timeout: 15000 });
  console.log('  ok - pembayaran sebagian Rp50.000 menyisakan Rp86.000');

  console.log('5. Pemilik toko A: laporan menampilkan dua transaksi');
  await owner.page.getByRole('link', { name: 'Laporan', exact: true }).click();
  await owner.page.getByRole('heading', { name: 'Laporan', exact: true }).waitFor({ timeout: 15000 });
  await waitText(owner.page, 'Laporan Penjualan');
  await expectText(owner.page, 'Rp316.000');
  await expectText(owner.page, 'Rp86.000');
  console.log('  ok - laporan penjualan dan piutang terbaru tampil');

  console.log('\nSEMUA PENGUJIAN TAMPILAN DI BROWSER LULUS');
  console.log(JSON.stringify({
    platform: { url: `${base}/platform/login`, email: 'pemilik@toko.test', password: 'RahasiaDemo123!' },
    tokoA: { url: `${base}/t/tb-maju-jaya/login`, ownerEmail: 'budi@majujaya.test', ownerPassword: 'PemilikToko123!', cashierEmail: 'kasir@majujaya.test', cashierPassword: 'KasirToko123!' },
    tokoB: { url: `${base}/t/tb-sinar-abadi/login`, ownerEmail: 'sari@sinarabadi.test', ownerPassword: 'PemilikToko123!' },
  }, null, 2));
} catch (error) {
  console.error('\nE2E GAGAL:', error);
  for (const { page } of []) void page;
  const activePages = browser.contexts().flatMap((context) => context.pages());
  for (const page of activePages) {
    try {
      console.error('URL saat gagal:', page.url());
      console.error((await page.locator('body').innerText()).slice(0, 1800));
      await page.screenshot({ path: join(root, '.tmp', 'e2e-failure.png'), fullPage: true });
    } catch {}
  }
  process.exitCode = 1;
} finally {
  if (pageErrors.length) {
    console.error('Page errors:', pageErrors);
    process.exitCode = 1;
  }
  await browser.close();
}
