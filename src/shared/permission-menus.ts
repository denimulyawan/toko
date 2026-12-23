import { PLATFORM_PERMISSIONS, TENANT_PERMISSIONS } from './permissions';

export type CrudKey = 'create' | 'read' | 'edit' | 'delete';

export type PermissionMenuAction = {
  key: CrudKey;
  label: string;
  codes: string[];
};

export type PermissionMenu = {
  menu: string;
  description: string;
  actions: PermissionMenuAction[];
};

export const CRUD_ORDER: readonly CrudKey[] = ['create', 'read', 'edit', 'delete'];
export const CRUD_LABELS: Record<CrudKey, string> = {
  create: 'Create',
  read: 'Read',
  edit: 'Edit',
  delete: 'Delete',
};

function menu(menuName: string, description: string, codes: Record<CrudKey, string[]>): PermissionMenu {
  return {
    menu: menuName,
    description,
    actions: CRUD_ORDER.map((key) => ({ key, label: CRUD_LABELS[key], codes: codes[key] })),
  };
}

/**
 * Pengelompokan izin menurut menu dengan empat centang: Create, Read, Edit, Delete.
 * Sebagian menu memakai satu izin "kelola" di backend sehingga beberapa centang dapat
 * bergerak bersama; itu hanya detail teknis dan tidak ditampilkan sebagai izin terpisah.
 */
export const TENANT_PERMISSION_MENUS: readonly PermissionMenu[] = [
  menu('Dashboard Toko', 'Ringkasan operasional toko.', {
    create: [], read: ['store.dashboard.view'], edit: [], delete: [],
  }),
  menu('Penjualan / Kasir', 'Nota penjualan, kasir, dan tindakan atas nota.', {
    create: ['store.sales.create', 'store.sales.credit', 'store.sales.credit_override_limit'],
    read: ['store.sales.view'],
    edit: ['store.sales.discount', 'store.sales.price_override', 'store.sales.return'],
    delete: ['store.sales.void'],
  }),
  menu('Stok', 'Saldo, stok awal, penyesuaian, transfer, dan opname.', {
    create: ['store.stock.opening', 'store.stock.transfer'],
    read: ['store.stock.view'],
    edit: ['store.stock.adjust', 'store.stock.opname', 'store.stock.allow_negative'],
    delete: [],
  }),
  menu('Pembelian & Utang Pemasok', 'Pesanan pembelian, penerimaan barang, retur, dan pembayaran utang.', {
    create: ['store.purchases.manage'],
    read: ['store.purchases.view'],
    edit: ['store.purchases.return', 'store.payables.pay'],
    delete: [],
  }),
  menu('Piutang Pelanggan', 'Bon pelanggan, pembayaran, dan penagihan.', {
    create: ['store.receivables.payment'],
    read: ['store.receivables.view'],
    edit: ['store.receivables.collect'],
    delete: [],
  }),
  menu('Kas & Shift', 'Kas toko, kas masuk/keluar, dan shift kasir.', {
    create: ['store.cash.shift'],
    read: ['store.cash.view'],
    edit: ['store.cash.manage'],
    delete: [],
  }),
  menu('Laporan & Audit Toko', 'Laporan toko, laba, modal, ekspor, dan audit tindakan toko.', {
    create: ['store.reports.export'],
    read: ['store.reports.view', 'store.profit.view', 'store.cost.view', 'store.audit.view'],
    edit: [],
    delete: [],
  }),
  menu('Pengiriman', 'Pengiriman barang dari nota penjualan.', {
    create: ['store.delivery.manage'],
    read: ['store.delivery.view'],
    edit: ['store.delivery.manage'],
    delete: ['store.delivery.manage'],
  }),
  menu('Toko', 'Data toko/outlet dalam tenant.', {
    create: ['tenant.stores.create'],
    read: ['tenant.stores.view'],
    edit: ['tenant.stores.manage', 'tenant.stores.archive'],
    delete: ['tenant.stores.delete'],
  }),
  menu('Katalog Barang & Harga', 'Data barang, kategori, satuan, dan harga.', {
    create: ['tenant.catalog.manage', 'tenant.prices.manage'],
    read: ['tenant.catalog.view'],
    edit: ['tenant.catalog.manage', 'tenant.prices.manage'],
    delete: ['tenant.catalog.manage', 'tenant.prices.manage'],
  }),
  menu('Pelanggan', 'Data pelanggan bersama seluruh toko.', {
    create: ['tenant.customers.manage'],
    read: ['tenant.customers.view'],
    edit: ['tenant.customers.manage'],
    delete: ['tenant.customers.manage'],
  }),
  menu('Pemasok', 'Data pemasok bersama seluruh toko.', {
    create: ['tenant.suppliers.manage'],
    read: ['tenant.suppliers.view'],
    edit: ['tenant.suppliers.manage'],
    delete: ['tenant.suppliers.manage'],
  }),
  menu('Akun Tenant', 'Akun pengguna di dalam tenant.', {
    create: ['tenant.accounts.create'],
    read: ['tenant.accounts.view'],
    edit: ['tenant.accounts.update', 'tenant.accounts.reset_password'],
    delete: ['tenant.accounts.delete'],
  }),
  menu('Profil Izin', 'Profil hak akses yang diberikan ke akun.', {
    create: ['tenant.profiles.manage'],
    read: ['tenant.profiles.view'],
    edit: ['tenant.profiles.manage'],
    delete: ['tenant.profiles.manage'],
  }),
  menu('Pengaturan Tenant', 'Identitas dan pengaturan tingkat tenant.', {
    create: [],
    read: ['tenant.settings.view'],
    edit: ['tenant.settings.manage'],
    delete: [],
  }),
  menu('Data & Laporan Tenant', 'Impor, laporan konsolidasi, audit, ekspor, dan kunci periode.', {
    create: ['tenant.data.import'],
    read: ['tenant.reports.consolidated.view', 'tenant.audit.view'],
    edit: ['tenant.reports.export', 'tenant.periods.manage'],
    delete: [],
  }),
];

export const PERMISSION_MENU_CODES: readonly string[] = [...new Set(TENANT_PERMISSION_MENUS.flatMap((item) => item.actions.flatMap((action) => action.codes)))];
// Penjaga agar katalog izin dan pengelompokan menu tidak saling tertinggal.
export const UNGROUPED_PERMISSION_CODES: readonly string[] = TENANT_PERMISSIONS.map((permission) => permission.code).filter((code) => !PERMISSION_MENU_CODES.includes(code));

/** Pengelompokan izin area platform, juga hanya empat centang per menu. */
export const PLATFORM_PERMISSION_MENUS: readonly PermissionMenu[] = [
  menu('Dashboard Platform', 'Ringkasan lintas tenant.', {
    create: [], read: ['platform.dashboard.view'], edit: [], delete: [],
  }),
  menu('Tenant', 'Daftar, buat, ubah, dan hapus tenant.', {
    create: ['platform.tenants.create'],
    read: ['platform.tenants.view'],
    edit: ['platform.tenants.manage'],
    delete: ['platform.tenants.delete'],
  }),
  menu('Data Tenant (Mode Platform)', 'Melihat atau mengubah data operasional tenant dari area platform.', {
    create: [],
    read: ['platform.tenant_data.view'],
    edit: ['platform.tenant_data.edit'],
    delete: [],
  }),
  menu('Akun Platform', 'Melihat dan mengelola akun platform.', {
    create: ['platform.accounts.manage'],
    read: ['platform.accounts.view'],
    edit: ['platform.accounts.manage'],
    delete: ['platform.accounts.manage'],
  }),
  menu('Profil Platform', 'Melihat dan mengelola profil izin platform.', {
    create: ['platform.profiles.manage'],
    read: ['platform.profiles.view'],
    edit: ['platform.profiles.manage'],
    delete: ['platform.profiles.manage'],
  }),
  menu('Audit Platform', 'Melihat log audit platform.', {
    create: [], read: ['platform.audit.view'], edit: [], delete: [],
  }),
  menu('Data Platform', 'Menghapus permanen log dan data platform.', {
    create: [], read: [], edit: [], delete: ['platform.data.purge'],
  }),
  menu('Pengaturan Platform', 'Mengubah pengaturan platform.', {
    create: [], read: [], edit: ['platform.settings.manage'], delete: [],
  }),
];

export const PLATFORM_PERMISSION_MENU_CODES: readonly string[] = [...new Set(PLATFORM_PERMISSION_MENUS.flatMap((item) => item.actions.flatMap((action) => action.codes)))];
export const UNGROUPED_PLATFORM_PERMISSION_CODES: readonly string[] = PLATFORM_PERMISSIONS.map((permission) => permission.code).filter((code) => !PLATFORM_PERMISSION_MENU_CODES.includes(code));
