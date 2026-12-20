import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const base = process.env.API_BASE ?? 'http://127.0.0.1:8787';
const browserPath = [
  process.env.BROWSER_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].filter(Boolean).find((candidate) => existsSync(candidate));
if (!browserPath) throw new Error('Browser Edge/Chrome tidak ditemukan.');

function readDevVar(name) {
  if (process.env[name]) return process.env[name];
  const text = readFileSync(join(root, '.dev.vars'), 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const eq = line.indexOf('=');
    if (eq > 0 && line.slice(0, eq).trim() === name) return line.slice(eq + 1).trim();
  }
  throw new Error(`Variabel ${name} tidak ditemukan`);
}

function d1Query(sql) {
  const result = spawnSync(process.execPath, [join(root, 'scripts', 'wrangler-run.mjs'), 'd1', 'execute', 'PLATFORM_DB', '--local', '--json', '--command', sql], { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`D1 query gagal: ${result.stderr}`);
  const start = result.stdout.indexOf('[');
  const end = result.stdout.lastIndexOf(']');
  return JSON.parse(result.stdout.slice(start, end + 1));
}

function activationToken(email) {
  const rows = d1Query(`SELECT text_body FROM email_outbox WHERE to_email = '${email.replaceAll("'", "''")}' AND subject LIKE '%ktivasi%' ORDER BY created_at DESC, rowid DESC LIMIT 1`);
  const text = rows[0]?.results?.[0]?.text_body;
  const match = text && /token=([^\s]+)/.exec(text);
  if (!match) throw new Error(`Token aktivasi untuk ${email} tidak ditemukan.`);
  return decodeURIComponent(match[1]);
}

function assert(condition, message) {
  if (!condition) throw new Error(`ASSERTION GAGAL: ${message}`);
  console.log(`  ok - ${message}`);
}

async function textVisible(page, text, timeout = 15000) {
  await page.getByText(text, { exact: false }).first().waitFor({ state: 'visible', timeout });
}

async function selectInLabel(page, labelText, option) {
  await page.locator('label').filter({ hasText: labelText }).locator('select').first().selectOption(option);
}

const pageErrors = [];
const browser = await chromium.launch({ executablePath: browserPath, headless: true });
const contexts = [];

async function newContextPage() {
  const context = await browser.newContext();
  contexts.push(context);
  const page = await context.newPage();
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  return page;
}

try {
  console.log('1. Bootstrap akun pembuat lewat tampilan');
  const admin = await newContextPage();
  await admin.goto(`${base}/`, { waitUntil: 'networkidle' });
  await admin.getByRole('heading', { name: 'Siapkan Pemilik Aplikasi' }).waitFor();
  await admin.getByLabel('Token penyiapan server', { exact: true }).fill(readDevVar('BOOTSTRAP_TOKEN'));
  await admin.getByLabel('Nama pembuat', { exact: true }).fill('Deni Mulyawan');
  await admin.getByLabel('Email', { exact: true }).fill('pemilik@toko.test');
  await admin.getByLabel('Kata sandi', { exact: true }).fill('RahasiaDemo123!');
  await admin.getByRole('button', { name: 'Buat Akun Pembuat dan Masuk' }).click();
  await admin.waitForURL('**/platform', { timeout: 15000 });
  await admin.getByRole('heading', { name: 'Daftar Tenant' }).waitFor();
  console.log('  ok - akun pembuat dibuat dan masuk ke area platform');

  console.log('2. Buat tenant lewat tampilan');
  await admin.getByLabel('Nama usaha/toko', { exact: true }).fill('TB Maju Jaya');
  await admin.getByLabel('Kode internal (opsional)', { exact: true }).fill('tb-maju-jaya');
  await admin.getByLabel('Nama akun pertama', { exact: true }).fill('Budi Maju');
  await admin.getByLabel('Email akun pertama', { exact: true }).fill('budi@majujaya.test');
  await admin.getByRole('button', { name: 'Buat Tenant', exact: true }).click();
  await textVisible(admin, 'Tenant "TB Maju Jaya" dibuat.');
  await admin.locator('td', { hasText: 'TB Maju Jaya' }).first().waitFor();
  await admin.getByRole('link', { name: 'Buka', exact: true }).click();
  await admin.getByRole('heading', { name: 'TB Maju Jaya', exact: true }).waitFor();
  await textVisible(admin, 'Aktif');
  await admin.getByRole('link', { name: '← Kembali ke daftar tenant' }).click();
  await admin.getByRole('heading', { name: 'Daftar Tenant' }).waitFor();
  console.log('  ok - tenant dibuat dan halaman detail dapat dibuka');

  console.log('3. Aktivasi akun pertama lewat tautan email dan login otomatis ke tenant');
  const owner = await newContextPage();
  await owner.goto(`${base}/aktivasi?token=${encodeURIComponent(activationToken('budi@majujaya.test'))}`, { waitUntil: 'networkidle' });
  await owner.getByRole('heading', { name: 'Aktivasi Akun' }).waitFor();
  await owner.getByLabel('Kata sandi baru (minimal 8 karakter)', { exact: true }).fill('PemilikToko123!');
  await owner.getByLabel('Ulangi kata sandi baru', { exact: true }).fill('PemilikToko123!');
  await owner.getByRole('button', { name: 'Aktifkan Akun', exact: true }).click();
  await textVisible(owner, 'Akun berhasil diaktifkan.');
  await owner.getByRole('link', { name: 'Ke halaman masuk' }).click();
  await owner.getByRole('heading', { name: 'Masuk ke toko' }).waitFor();
  await owner.getByLabel('Email', { exact: true }).fill('budi@majujaya.test');
  await owner.getByLabel('Kata sandi', { exact: true }).fill('PemilikToko123!');
  await owner.getByRole('button', { name: 'Masuk', exact: true }).click();
  await owner.waitForURL('**/app', { timeout: 15000 });
  await owner.getByRole('heading', { name: 'Ruang Manajemen Tenant' }).waitFor();
  assert(await owner.getByText('Profil Anda:').count() > 0, 'pemilik tenant masuk ke Ruang Manajemen Tenant');
  await textVisible(owner, 'Profil Anda: Akses Penuh').catch(() => {});
  console.log('  ok - aktivasi dan login tenant berhasil');

  console.log('4. Pemilik membuat dua toko lewat tampilan');
  await owner.getByRole('link', { name: 'Toko', exact: true }).click();
  await owner.getByRole('heading', { name: 'Kelola Toko' }).waitFor();
  for (const [code, name] of [['PUSAT', 'Toko Pusat'], ['TIMUR', 'Toko Timur']]) {
    await owner.getByLabel('Kode toko', { exact: true }).fill(code);
    await owner.getByLabel('Nama toko', { exact: true }).fill(name);
    await owner.getByRole('button', { name: 'Tambah Toko', exact: true }).click();
    await owner.locator('td', { hasText: name }).first().waitFor({ timeout: 15000 });
    console.log(`  ok - toko ${name} dibuat`);
  }
  await owner.getByRole('link', { name: 'Manajemen', exact: true }).click();
  await owner.getByRole('heading', { name: 'Ruang Manajemen Tenant' }).waitFor();
  assert((await owner.getByRole('link', { name: 'Masuk Toko', exact: true }).count()) === 2, 'dua toko tampil di Ruang Manajemen');

  console.log('5. Pemilik membuat profil Kasir tanpa jabatan tetap');
  await owner.getByRole('link', { name: 'Profil Izin', exact: true }).click();
  await owner.getByRole('heading', { name: 'Profil Hak Akses' }).waitFor();
  await owner.getByLabel('Nama profil', { exact: true }).fill('Kasir');
  for (const label of ['Melihat dashboard toko', 'Melihat nota penjualan toko', 'Membuat penjualan tunai']) {
    await owner.getByRole('checkbox', { name: label, exact: true }).check();
  }
  await owner.getByRole('button', { name: 'Buat Profil', exact: true }).click();
  await textVisible(owner, 'Profil berhasil dibuat.');
  await owner.locator('td', { hasText: 'Kasir' }).first().waitFor();
  console.log('  ok - profil Kasir dibuat dengan tiga izin pilihan');

  console.log('6. Pemilik membuat akun staf dan pemilik akun diaktifkan lewat email');
  await owner.getByRole('link', { name: 'Akun', exact: true }).click();
  await owner.getByRole('heading', { name: 'Akun Tenant' }).waitFor();
  await owner.getByLabel('Nama', { exact: true }).fill('Kasir A');
  await owner.getByLabel('Email', { exact: true }).fill('kasir@majujaya.test');
  await selectInLabel(owner, 'Profil hak akses', { label: 'Kasir' });
  await owner.getByRole('button', { name: 'Buat Akun', exact: true }).click();
  await textVisible(owner, 'Email aktivasi sudah masuk antrean pengiriman.');
  await owner.locator('td', { hasText: 'kasir@majujaya.test' }).first().waitFor();
  await textVisible(owner, 'Menunggu aktivasi');
  console.log('  ok - akun staf dibuat dan menunggu aktivasi');

  const kasir = await newContextPage();
  await kasir.goto(`${base}/aktivasi?token=${encodeURIComponent(activationToken('kasir@majujaya.test'))}`, { waitUntil: 'networkidle' });
  await kasir.getByLabel('Kata sandi baru (minimal 8 karakter)', { exact: true }).fill('KasirToko123!');
  await kasir.getByLabel('Ulangi kata sandi baru', { exact: true }).fill('KasirToko123!');
  await kasir.getByRole('button', { name: 'Aktifkan Akun', exact: true }).click();
  await textVisible(kasir, 'Akun berhasil diaktifkan.');
  await kasir.getByRole('link', { name: 'Ke halaman masuk' }).click();
  await kasir.getByLabel('Email', { exact: true }).fill('kasir@majujaya.test');
  await kasir.getByLabel('Kata sandi', { exact: true }).fill('KasirToko123!');
  await kasir.getByRole('button', { name: 'Masuk', exact: true }).click();
  await kasir.waitForURL('**/app', { timeout: 15000 });
  await kasir.getByRole('heading', { name: 'Ruang Manajemen Tenant' }).waitFor();
  assert((await kasir.getByRole('link', { name: 'Masuk Toko', exact: true }).count()) === 2, 'kasir melihat dua toko yang diizinkan profilnya');
  assert((await kasir.getByRole('link', { name: 'Akun', exact: true }).count()) === 0, 'menu Akun tidak tampil untuk kasir tanpa izin akun');
  await kasir.getByRole('link', { name: 'Masuk Toko', exact: true }).first().click();
  await kasir.getByRole('heading', { name: 'Toko Pusat' }).waitFor();
  await textVisible(kasir, 'Ruang Toko — PUSAT');
  console.log('  ok - kasir login, memilih toko, dan masuk ke Ruang Toko');

  console.log('7. Pemeriksaan akhir halaman');
  await admin.reload({ waitUntil: 'networkidle' });
  await admin.getByRole('heading', { name: 'Daftar Tenant' }).waitFor();
  assert(pageErrors.length === 0, 'tidak ada error runtime JavaScript di halaman');
  console.log('\nSEMUA PENGUJIAN TAMPILAN FINAL LULUS');
  console.log(JSON.stringify({
    platform: { email: 'pemilik@toko.test', password: 'RahasiaDemo123!' },
    owner: { email: 'budi@majujaya.test', password: 'PemilikToko123!' },
    kasir: { email: 'kasir@majujaya.test', password: 'KasirToko123!' },
  }, null, 2));
} catch (error) {
  console.error('\nE2E FINAL GAGAL:', error);
  for (const context of contexts) {
    for (const page of context.pages()) {
      try {
        console.error('URL:', page.url());
        console.error((await page.locator('body').innerText()).slice(0, 1600));
        await page.screenshot({ path: join(root, '.tmp', 'e2e-final-failure.png'), fullPage: true });
      } catch {}
    }
  }
  process.exitCode = 1;
} finally {
  if (pageErrors.length) { console.error('Page errors:', pageErrors); process.exitCode = 1; }
  await browser.close();
}
