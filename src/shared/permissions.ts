export type PermissionDefinition = {
  code: string;
  label: string;
  group: string;
};

export const PLATFORM_PERMISSIONS: readonly PermissionDefinition[] = [
  { code: 'platform.dashboard.view', label: 'Melihat ringkasan lintas tenant', group: 'Platform' },
  { code: 'platform.tenants.view', label: 'Melihat daftar dan detail tenant', group: 'Tenant' },
  { code: 'platform.tenants.create', label: 'Membuat tenant baru', group: 'Tenant' },
  { code: 'platform.tenants.manage', label: 'Mengubah identitas dan status tenant', group: 'Tenant' },
  { code: 'platform.tenants.delete', label: 'Menghapus permanen tenant dan datanya', group: 'Tenant' },
  { code: 'platform.tenant_data.view', label: 'Melihat data operasional tenant', group: 'Akses tenant' },
  { code: 'platform.tenant_data.edit', label: 'Mengubah data operasional tenant', group: 'Akses tenant' },
  { code: 'platform.accounts.view', label: 'Melihat akun platform', group: 'Akun platform' },
  { code: 'platform.accounts.manage', label: 'Mengelola akun platform lain', group: 'Akun platform' },
  { code: 'platform.profiles.view', label: 'Melihat profil platform', group: 'Akun platform' },
  { code: 'platform.profiles.manage', label: 'Mengelola profil platform', group: 'Akun platform' },
  { code: 'platform.audit.view', label: 'Melihat audit platform', group: 'Audit dan data' },
  { code: 'platform.data.purge', label: 'Menghapus permanen log dan data platform', group: 'Audit dan data' },
  { code: 'platform.settings.manage', label: 'Mengubah pengaturan platform', group: 'Platform' },
];

export const TENANT_MANAGEMENT_PERMISSIONS: readonly PermissionDefinition[] = [
  { code: 'tenant.settings.view', label: 'Melihat pengaturan tenant', group: 'Pengaturan' },
  { code: 'tenant.settings.manage', label: 'Mengubah pengaturan tenant', group: 'Pengaturan' },
  { code: 'tenant.stores.view', label: 'Melihat daftar toko', group: 'Toko' },
  { code: 'tenant.stores.create', label: 'Menambah toko', group: 'Toko' },
  { code: 'tenant.stores.manage', label: 'Mengubah data toko', group: 'Toko' },
  { code: 'tenant.stores.archive', label: 'Mengarsipkan toko', group: 'Toko' },
  { code: 'tenant.stores.delete', label: 'Menghapus permanen toko kosong', group: 'Toko' },
  { code: 'tenant.accounts.view', label: 'Melihat akun tenant', group: 'Akun dan profil' },
  { code: 'tenant.accounts.create', label: 'Membuat akun tenant', group: 'Akun dan profil' },
  { code: 'tenant.accounts.update', label: 'Mengubah akun tenant lain', group: 'Akun dan profil' },
  { code: 'tenant.accounts.delete', label: 'Menghapus permanen akun tenant lain', group: 'Akun dan profil' },
  { code: 'tenant.accounts.reset_password', label: 'Mengirim reset kata sandi akun lain', group: 'Akun dan profil' },
  { code: 'tenant.profiles.view', label: 'Melihat profil izin tenant', group: 'Akun dan profil' },
  { code: 'tenant.profiles.manage', label: 'Membuat dan mengubah profil izin tenant', group: 'Akun dan profil' },
  { code: 'tenant.catalog.view', label: 'Melihat katalog barang', group: 'Katalog dan induk' },
  { code: 'tenant.catalog.manage', label: 'Mengelola barang, kategori, satuan', group: 'Katalog dan induk' },
  { code: 'tenant.prices.manage', label: 'Mengelola harga barang', group: 'Katalog dan induk' },
  { code: 'tenant.customers.view', label: 'Melihat pelanggan tenant', group: 'Katalog dan induk' },
  { code: 'tenant.customers.manage', label: 'Mengelola pelanggan tenant', group: 'Katalog dan induk' },
  { code: 'tenant.suppliers.view', label: 'Melihat pemasok tenant', group: 'Katalog dan induk' },
  { code: 'tenant.suppliers.manage', label: 'Mengelola pemasok tenant', group: 'Katalog dan induk' },
  { code: 'tenant.data.import', label: 'Impor data awal', group: 'Data dan laporan' },
  { code: 'tenant.reports.consolidated.view', label: 'Melihat laporan konsolidasi tenant', group: 'Data dan laporan' },
  { code: 'tenant.reports.export', label: 'Mengekspor laporan tenant', group: 'Data dan laporan' },
  { code: 'tenant.audit.view', label: 'Melihat audit tenant', group: 'Data dan laporan' },
  { code: 'tenant.periods.manage', label: 'Menutup dan membuka periode', group: 'Data dan laporan' },
];

export const STORE_PERMISSIONS: readonly PermissionDefinition[] = [
  { code: 'store.dashboard.view', label: 'Melihat dashboard toko', group: 'Umum' },
  { code: 'store.sales.view', label: 'Melihat nota penjualan toko', group: 'Penjualan' },
  { code: 'store.sales.create', label: 'Membuat penjualan tunai', group: 'Penjualan' },
  { code: 'store.sales.credit', label: 'Membuat penjualan bon', group: 'Penjualan' },
  { code: 'store.sales.discount', label: 'Memberi diskon penjualan', group: 'Penjualan' },
  { code: 'store.sales.price_override', label: 'Mengubah harga jual di bawah harga daftar', group: 'Penjualan' },
  { code: 'store.sales.credit_override_limit', label: 'Bon melebihi batas pelanggan', group: 'Penjualan' },
  { code: 'store.sales.void', label: 'Membatalkan nota', group: 'Penjualan' },
  { code: 'store.sales.return', label: 'Mencatat retur penjualan', group: 'Penjualan' },
  { code: 'store.cost.view', label: 'Melihat harga modal dan nilai persediaan', group: 'Penjualan' },
  { code: 'store.profit.view', label: 'Melihat laba kotor', group: 'Penjualan' },
  { code: 'store.reports.view', label: 'Melihat laporan toko', group: 'Laporan' },
  { code: 'store.reports.export', label: 'Mengekspor laporan toko', group: 'Laporan' },
  { code: 'store.stock.view', label: 'Melihat saldo dan kartu stok', group: 'Stok' },
  { code: 'store.stock.opening', label: 'Mencatat stok awal', group: 'Stok' },
  { code: 'store.stock.adjust', label: 'Menyesuaikan stok', group: 'Stok' },
  { code: 'store.stock.opname', label: 'Melakukan stok opname', group: 'Stok' },
  { code: 'store.stock.allow_negative', label: 'Menjual walau stok kurang', group: 'Stok' },
  { code: 'store.stock.transfer', label: 'Transfer stok antar-toko', group: 'Stok' },
  { code: 'store.purchases.view', label: 'Melihat pembelian dan utang pemasok', group: 'Pembelian' },
  { code: 'store.purchases.manage', label: 'Membuat pesanan/pembelian dan penerimaan', group: 'Pembelian' },
  { code: 'store.purchases.return', label: 'Mencatat retur pembelian', group: 'Pembelian' },
  { code: 'store.payables.pay', label: 'Membayar utang pemasok', group: 'Pembelian' },
  { code: 'store.receivables.view', label: 'Melihat piutang pelanggan', group: 'Piutang' },
  { code: 'store.receivables.payment', label: 'Mencatat pembayaran piutang', group: 'Piutang' },
  { code: 'store.receivables.collect', label: 'Mencatat penagihan dan tindak lanjut', group: 'Piutang' },
  { code: 'store.cash.view', label: 'Melihat kas dan shift', group: 'Kas' },
  { code: 'store.cash.shift', label: 'Membuka dan menutup shift kasir', group: 'Kas' },
  { code: 'store.cash.manage', label: 'Mengelola kas masuk/keluar', group: 'Kas' },
  { code: 'store.delivery.view', label: 'Melihat pengiriman', group: 'Pengiriman' },
  { code: 'store.delivery.manage', label: 'Mengelola pengiriman', group: 'Pengiriman' },
  { code: 'store.audit.view', label: 'Melihat audit tindakan toko', group: 'Laporan' },
];

export const TENANT_PERMISSIONS: readonly PermissionDefinition[] = [
  ...TENANT_MANAGEMENT_PERMISSIONS,
  ...STORE_PERMISSIONS,
];

export const PLATFORM_PERMISSION_CODES: readonly string[] = PLATFORM_PERMISSIONS.map((p) => p.code);
export const TENANT_PERMISSION_CODES: readonly string[] = TENANT_PERMISSIONS.map((p) => p.code);

const platformSet = new Set(PLATFORM_PERMISSION_CODES);
const tenantSet = new Set(TENANT_PERMISSION_CODES);

export function isPlatformPermission(code: string): boolean {
  return platformSet.has(code);
}

export function isTenantPermission(code: string): boolean {
  return tenantSet.has(code);
}

/** Mengembalikan kode tidak dikenal dari sebuah daftar izin. */
export function unknownPermissions(codes: readonly string[], area: 'platform' | 'tenant'): string[] {
  const valid = area === 'platform' ? platformSet : tenantSet;
  return [...new Set(codes)].filter((code) => !valid.has(code));
}

/** Semua izin yang diberikan harus dimiliki pemberi izin. */
export function isPermissionSubset(granted: readonly string[], actor: readonly string[]): boolean {
  const actorSet = new Set(actor);
  return [...new Set(granted)].every((code) => actorSet.has(code));
}

/** Target dapat dikelola bila seluruh izin dan toko target tercakup oleh pengelola. */
export function dominatesAccess(
  actor: { permissions: readonly string[]; storeIds: ReadonlySet<string> | 'all' },
  target: { permissions: readonly string[]; storeIds: ReadonlySet<string> | 'all' },
): boolean {
  if (!isPermissionSubset(target.permissions, actor.permissions)) return false;
  if (actor.storeIds === 'all') return true;
  if (target.storeIds === 'all') return false;
  for (const storeId of target.storeIds) {
    if (!actor.storeIds.has(storeId)) return false;
  }
  return true;
}

/** Pemberi izin hanya boleh memberikan toko yang juga dapat diaksesnya. */
export function isStoreScopeSubset(
  grantedStoreIds: readonly string[] | 'all',
  actorStoreIds: ReadonlySet<string> | 'all',
): boolean {
  if (actorStoreIds === 'all') return true;
  if (grantedStoreIds === 'all') return false;
  return grantedStoreIds.every((storeId) => actorStoreIds.has(storeId));
}
