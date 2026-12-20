import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const base = process.env.API_BASE ?? 'http://127.0.0.1:8787';

function readDevVar(name) {
  if (process.env[name]) return process.env[name];
  const text = readFileSync(join(root, '.dev.vars'), 'utf8');
  for (const line of text.split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq > 0 && line.slice(0, eq).trim() === name) return line.slice(eq + 1).trim();
  }
  return undefined;
}

class Client {
  constructor(label) {
    this.label = label;
    this.cookie = '';
  }
  async request(method, path, body, expected) {
    const headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (this.cookie) headers.cookie = this.cookie;
    const response = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const setCookies = response.headers.getSetCookie?.() ?? [];
    for (const raw of setCookies) {
      const first = raw.split(';')[0];
      const [name, value = ''] = first.split('=');
      if (name === 'toko_session' && value) this.cookie = `${name}=${value}`;
    }
    let json = null;
    try { json = await response.json(); } catch {}
    if (expected !== undefined && response.status !== expected) {
      const actual = expected instanceof Array ? expected : [expected];
      if (!actual.includes(response.status)) {
        throw new Error(`${this.label} ${method} ${path} -> ${response.status} (diharapkan ${actual.join('/')})\n${JSON.stringify(json, null, 2)}`);
      }
    }
    return { status: response.status, data: json?.data, error: json?.error };
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(`ASSERTION GAGAL: ${message}`);
  console.log(`  ok - ${message}`);
}

function d1Query(sql) {
  const result = spawnSync(process.execPath, [join(root, 'scripts', 'wrangler-run.mjs'), 'd1', 'execute', 'PLATFORM_DB', '--local', '--json', '--command', sql], {
    cwd: root,
    encoding: 'utf8',
    env: process.env,
  });
  if (result.status !== 0) throw new Error(`D1 query gagal: ${result.stderr}`);
  const text = result.stdout;
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start < 0 || end < 0) throw new Error(`Keluaran D1 tidak dikenali: ${text.slice(0, 300)}`);
  return JSON.parse(text.slice(start, end + 1));
}

function latestEmailTo(email) {
  const rows = d1Query(`SELECT subject, text_body FROM email_outbox WHERE to_email = '${email.replaceAll("'", "''")}' ORDER BY created_at DESC, rowid DESC LIMIT 1`);
  const row = rows[0]?.results?.[0];
  if (!row) throw new Error(`Email untuk ${email} tidak ditemukan di outbox`);
  return row;
}

function tokenFromEmail(email) {
  const mail = latestEmailTo(email);
  const match = /token=([^\s]+)/.exec(mail.text_body);
  if (!match) throw new Error(`Token tidak ditemukan di email ${email}`);
  return decodeURIComponent(match[1]);
}

const platform = new Client('platform');
console.log('1. Bootstrap dan login akun pembuat permanen');
const config = await platform.request('GET', '/api/auth/config', undefined, 200);
assert(config.data.needsBootstrap === true, 'instalasi baru membutuhkan bootstrap');
const bootstrapToken = readDevVar('BOOTSTRAP_TOKEN');
await platform.request('POST', '/api/auth/bootstrap', { token: bootstrapToken, name: 'Deni Mulyawan', email: 'pemilik@toko.test', password: 'RahasiaDemo123!' }, 201);
const platformLogin = await platform.request('POST', '/api/auth/login', { email: 'pemilik@toko.test', password: 'RahasiaDemo123!' }, 200);
assert(platformLogin.data.area === 'platform' && platformLogin.data.user.isCreator === true, 'login pembuat diarahkan ke area platform sebagai creator');
assert(platformLogin.data.user.permissions.includes('platform.tenants.delete'), 'creator memiliki seluruh izin platform');
const pme = await platform.request('GET', '/api/auth/me', undefined, 200);
assert(pme.data.area === 'platform', '/api/auth/me mengenali sesi platform');

console.log('2. Platform membuat tenant + akun pertama (undangan email)');
const createdTenant = await platform.request('POST', '/api/platform/tenants', { name: 'TB Maju Jaya', slug: 'tb-maju-jaya', ownerName: 'Budi Maju', ownerEmail: 'budi@majujaya.test' }, 201);
const tenant = createdTenant.data.tenant;
assert(tenant.dbSlot === 'TENANT_01' && tenant.status === 'active', 'tenant dibuat di slot TENANT_01');
assert(createdTenant.data.emailSent === true, 'email aktivasi masuk antrean');
const tenants = await platform.request('GET', '/api/platform/tenants', undefined, 200);
assert(tenants.data.tenants.length === 1 && tenants.data.tenants[0].accountCount === 1, 'daftar tenant menampilkan tenant dan jumlah akun');

console.log('3. Aktivasi akun pertama lewat token email');
const budiActivation = tokenFromEmail('budi@majujaya.test');
await platform.request('POST', '/api/auth/activate', { token: budiActivation, password: 'PemilikToko123!' }, 200);
const replayActivation = await platform.request('POST', '/api/auth/activate', { token: budiActivation, password: 'PemilikToko123!' }, 400);
assert(replayActivation.error.code === 'TOKEN_INVALID', 'token aktivasi sekali pakai ditolak saat diulang');
const owner = new Client('tenant-owner');
const ownerLogin = await owner.request('POST', '/api/auth/login', { email: 'budi@majujaya.test', password: 'PemilikToko123!' }, 200);
assert(ownerLogin.data.area === 'tenant' && ownerLogin.data.tenant.slug === 'tb-maju-jaya', 'login tenant diarahkan otomatis ke tenantnya tanpa slug');
assert(ownerLogin.data.user.profileName === 'Akses Penuh' && ownerLogin.data.user.permissions.includes('tenant.accounts.delete'), 'akun pertama memakai profil akses penuh');

console.log('4. Multi-toko dan profil izin');
const store1 = await owner.request('POST', '/api/tenant/stores', { code: 'PUSAT', name: 'Toko Pusat', address: 'Jl. Utama' }, 201);
const store2 = await owner.request('POST', '/api/tenant/stores', { code: 'TIMUR', name: 'Toko Timur' }, 201);
const stores = await owner.request('GET', '/api/tenant/stores', undefined, 200);
assert(stores.data.stores.length === 2 && ownerLogin.data.user.storeIds === 'all', 'dua toko dibuat dan akun pemilik mengakses semua toko');

const kasirProfile = await owner.request('POST', '/api/tenant/profiles', { name: 'Kasir', permissionCodes: ['store.dashboard.view', 'store.sales.view', 'store.sales.create'], allStores: true }, 201);
const profileKasir = kasirProfile.data.profile;
assert(profileKasir.allStores === true && profileKasir.permissions.length === 3, 'profil Kasir dibuat dengan izin bebas');
const timurProfile = await owner.request('POST', '/api/tenant/profiles', { name: 'Kasir Toko Timur', permissionCodes: ['store.dashboard.view', 'store.sales.view', 'store.sales.create'], allStores: false, storeIds: [store2.data.store.id] }, 201);
const profileTimur = timurProfile.data.profile;
assert(profileTimur.storeIds.length === 1 && profileTimur.storeIds[0] === store2.data.store.id, 'profil dapat dibatasi ke satu toko');

console.log('5. Membuat akun staf, aktivasi, dan pembatasan akses');
const kasirAccount = await owner.request('POST', '/api/tenant/accounts', { name: 'Kasir A', email: 'kasir@majujaya.test', profileId: profileKasir.id }, 201);
assert(kasirAccount.data.account.activated === false, 'akun staf baru menunggu aktivasi');
await platform.request('POST', '/api/auth/activate', { token: tokenFromEmail('kasir@majujaya.test'), password: 'KasirToko123!' }, 200);
const kasir = new Client('kasir');
const kasirLogin = await kasir.request('POST', '/api/auth/login', { email: 'kasir@majujaya.test', password: 'KasirToko123!' }, 200);
assert(kasirLogin.data.area === 'tenant' && kasirLogin.data.user.permissions.length === 3, 'kasir login dengan izin profilnya');
assert(kasirLogin.data.stores.length === 2, 'profil semua toko membuat kasir melihat dua toko');
const kasirStores = await kasir.request('GET', '/api/tenant/stores', undefined, 200);
assert(kasirStores.data.stores.length === 2, 'kasir dapat melihat daftar toko yang diizinkan');
await kasir.request('POST', '/api/tenant/accounts', { name: 'Hack', email: 'hack@toko.test', profileId: profileKasir.id }, 403);
console.log('  ok - kasir tanpa izin akun ditolak membuat akun');
await kasir.request('GET', '/api/tenant/profiles', undefined, 403);
console.log('  ok - kasir tanpa izin profil ditolak melihat profil');

const timurAccount = await owner.request('POST', '/api/tenant/accounts', { name: 'Kasir Timur', email: 'kasir.timur@majujaya.test', profileId: profileTimur.id }, 201);
await platform.request('POST', '/api/auth/activate', { token: tokenFromEmail('kasir.timur@majujaya.test'), password: 'KasirTimur123!' }, 200);
const kasirTimur = new Client('kasir-timur');
const timurLogin = await kasirTimur.request('POST', '/api/auth/login', { email: 'kasir.timur@majujaya.test', password: 'KasirTimur123!' }, 200);
assert(timurLogin.data.stores.length === 1 && timurLogin.data.stores[0].id === store2.data.store.id, 'profil terbatas hanya membuka Toko Timur');

console.log('6. Larangan mutasi diri dan pengelolaan akun');
const ownerMe = await owner.request('GET', '/api/auth/me', undefined, 200);
await owner.request('DELETE', `/api/tenant/accounts/${ownerMe.data.user.id}`, undefined, 403);
console.log('  ok - akun tidak dapat menghapus dirinya sendiri');
await owner.request('PATCH', `/api/tenant/accounts/${ownerMe.data.user.id}`, { name: 'Nama Lain' }, 403);
console.log('  ok - akun tidak dapat mengubah dirinya lewat pengelolaan akun');
const accounts = await owner.request('GET', '/api/tenant/accounts', undefined, 200);
assert(accounts.data.accounts.length === 3, 'pemilik melihat tiga akun tenant');
await owner.request('DELETE', `/api/tenant/accounts/${timurAccount.data.account.id}`, undefined, 200);
const afterDelete = await owner.request('GET', '/api/tenant/accounts', undefined, 200);
assert(afterDelete.data.accounts.length === 2, 'akun lain dapat dihapus permanen oleh akun yang berizin');
const deletedLogin = await kasirTimur.request('POST', '/api/auth/login', { email: 'kasir.timur@majujaya.test', password: 'KasirTimur123!' }, 401);
assert(deletedLogin.error.code === 'INVALID_CREDENTIALS', 'akun terhapus tidak dapat login lagi');

console.log('7. Reset kata sandi mandiri lewat email');
const forgot = await platform.request('POST', '/api/auth/forgot-password', { email: 'kasir@majujaya.test' }, 200);
assert(forgot.data.requested === true, 'permintaan reset selalu diterima');
const resetToken = tokenFromEmail('kasir@majujaya.test');
await platform.request('POST', '/api/auth/reset-password', { token: resetToken, password: 'KasirBaru123!' }, 200);
const oldSession = await kasir.request('GET', '/api/auth/me', undefined, 401);
assert(oldSession.error.code === 'UNAUTHENTICATED', 'reset kata sandi mencabut sesi lama');
const newLogin = await kasir.request('POST', '/api/auth/login', { email: 'kasir@majujaya.test', password: 'KasirBaru123!' }, 200);
assert(newLogin.data.area === 'tenant', 'login dengan kata sandi baru berhasil');

console.log('8. Penangguhan tenant dan pencabutan sesi');
await platform.request('PATCH', `/api/platform/tenants/${tenant.id}`, { status: 'suspended' }, 200);
const suspended = await owner.request('GET', '/api/auth/me', undefined, 401);
assert(suspended.error.code === 'UNAUTHENTICATED', 'sesi tenant dicabut saat tenant ditangguhkan');
const suspendedLogin = await owner.request('POST', '/api/auth/login', { email: 'budi@majujaya.test', password: 'PemilikToko123!' }, 403);
assert(suspendedLogin.error.code === 'TENANT_UNAVAILABLE', 'login tenant ditangguhkan ditolak dengan jelas');
await platform.request('PATCH', `/api/platform/tenants/${tenant.id}`, { status: 'active' }, 200);
const reactivated = await owner.request('POST', '/api/auth/login', { email: 'budi@majujaya.test', password: 'PemilikToko123!' }, 200);
assert(reactivated.data.area === 'tenant', 'tenant yang diaktifkan kembali dapat dipakai lagi');

console.log('\nSEMUA PENGUJIAN FONDASI FINAL LULUS');
