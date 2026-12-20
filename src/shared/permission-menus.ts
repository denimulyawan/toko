import { TENANT_PERMISSIONS } from './permissions';

export type PermissionMenuAction = {
  label: string;
  codes: string[];
  /** Aksi "Lihat" pada menu; otomatis dicentang bila aksi lain di menu dipilih. */
  view?: boolean;
};

export type PermissionMenu = {
  menu: string;
  description: string;
  actions: PermissionMenuAction[];
};

/** Pengelompokan izin menurut menu yang dilihat pengguna, bukan kode teknis. */
export const TENANT_PERMISSION_MENUS: readonly PermissionMenu[] = [
  {
    menu: 'Dashboard Toko',
    description: 'Ringkasan operasional toko.',
    actions: [{ label: 'Lihat', codes: ['store.dashboard.view'], view: true }],
  },
  {
    menu: 'Penjualan / Kasir',
    description: 'Nota penjualan, kasir, dan tindakan atas nota.',
    actions: [
      { label: 'Lihat nota penjualan', codes: ['store.sales.view'], view: true },
      { label: 'Buat penjualan tunai', codes: ['store.sales.create'] },
      { label: 'Buat penjualan bon', codes: ['store.sales.credit'] },
      { label: 'Memberi diskon', codes: ['store.sales.discount'] },
      { label: 'Mengubah harga jual', codes: ['store.sales.price_override'] },
      { label: 'Bon melebihi batas pelanggan', codes: ['store.sales.credit_override_limit'] },
      { label: 'Retur penjualan', codes: ['store.sales.return'] },
      { label: 'Membatalkan nota (void)', codes: ['store.sales.void'] },
    ],
  },
  {
    menu: 'Stok',
    description: 'Saldo, stok awal, penyesuaian, dan opname.',
    actions: [
      { label: 'Lihat stok', codes: ['store.stock.view'], view: true },
      { label: 'Catat stok awal', codes: ['store.stock.opening'] },
      { label: 'Penyesuaian stok', codes: ['store.stock.adjust'] },
      { label: 'Stok opname', codes: ['store.stock.opname'] },
      { label: 'Menjual walau stok kurang', codes: ['store.stock.allow_negative'] },
      { label: 'Transfer stok antar-toko', codes: ['store.stock.transfer'] },
    ],
  },
  {
    menu: 'Pembelian & Utang Pemasok',
    description: 'Pesanan pembelian, penerimaan barang, retur, dan pembayaran utang.',
    actions: [
      { label: 'Lihat pembelian dan utang', codes: ['store.purchases.view'], view: true },
      { label: 'Buat pembelian dan terima barang', codes: ['store.purchases.manage'] },
      { label: 'Retur pembelian', codes: ['store.purchases.return'] },
      { label: 'Bayar utang pemasok', codes: ['store.payables.pay'] },
    ],
  },
  {
    menu: 'Piutang Pelanggan',
    description: 'Bon pelanggan, pembayaran, dan penagihan.',
    actions: [
      { label: 'Lihat piutang', codes: ['store.receivables.view'], view: true },
      { label: 'Catat pembayaran piutang', codes: ['store.receivables.payment'] },
      { label: 'Catat penagihan dan tindak lanjut', codes: ['store.receivables.collect'] },
    ],
  },
  {
    menu: 'Kas & Shift',
    description: 'Kas toko, kas masuk/keluar, dan shift kasir.',
    actions: [
      { label: 'Lihat kas dan shift', codes: ['store.cash.view'], view: true },
      { label: 'Buka dan tutup shift', codes: ['store.cash.shift'] },
      { label: 'Kas masuk/keluar', codes: ['store.cash.manage'] },
    ],
  },
  {
    menu: 'Laporan & Audit Toko',
    description: 'Laporan toko, laba, modal, dan audit tindakan toko.',
    actions: [
      { label: 'Lihat laporan toko', codes: ['store.reports.view'], view: true },
      { label: 'Ekspor laporan toko', codes: ['store.reports.export'] },
      { label: 'Lihat laba kotor', codes: ['store.profit.view'] },
      { label: 'Lihat harga modal dan nilai persediaan', codes: ['store.cost.view'] },
      { label: 'Lihat audit toko', codes: ['store.audit.view'] },
    ],
  },
  {
    menu: 'Pengiriman',
    description: 'Pengiriman barang dari nota penjualan.',
    actions: [
      { label: 'Lihat pengiriman', codes: ['store.delivery.view'], view: true },
      { label: 'Kelola pengiriman', codes: ['store.delivery.manage'] },
    ],
  },
  {
    menu: 'Toko',
    description: 'Data toko/outlet dalam tenant.',
    actions: [
      { label: 'Lihat daftar toko', codes: ['tenant.stores.view'], view: true },
      { label: 'Tambah toko', codes: ['tenant.stores.create'] },
      { label: 'Ubah data toko', codes: ['tenant.stores.manage'] },
      { label: 'Arsipkan atau nonaktifkan toko', codes: ['tenant.stores.archive'] },
      { label: 'Hapus toko kosong', codes: ['tenant.stores.delete'] },
    ],
  },
  {
    menu: 'Katalog Barang & Harga',
    description: 'Data barang, kategori, satuan, dan harga.',
    actions: [
      { label: 'Lihat katalog', codes: ['tenant.catalog.view'], view: true },
      { label: 'Tambah/ubah/hapus barang', codes: ['tenant.catalog.manage'] },
      { label: 'Atur harga barang', codes: ['tenant.prices.manage'] },
    ],
  },
  {
    menu: 'Pelanggan',
    description: 'Data pelanggan bersama seluruh toko.',
    actions: [
      { label: 'Lihat pelanggan', codes: ['tenant.customers.view'], view: true },
      { label: 'Tambah/ubah/hapus pelanggan', codes: ['tenant.customers.manage'] },
    ],
  },
  {
    menu: 'Pemasok',
    description: 'Data pemasok bersama seluruh toko.',
    actions: [
      { label: 'Lihat pemasok', codes: ['tenant.suppliers.view'], view: true },
      { label: 'Tambah/ubah/hapus pemasok', codes: ['tenant.suppliers.manage'] },
    ],
  },
  {
    menu: 'Akun Tenant',
    description: 'Akun pengguna di dalam tenant.',
    actions: [
      { label: 'Lihat akun', codes: ['tenant.accounts.view'], view: true },
      { label: 'Tambah akun', codes: ['tenant.accounts.create'] },
      { label: 'Ubah akun lain', codes: ['tenant.accounts.update'] },
      { label: 'Hapus akun lain', codes: ['tenant.accounts.delete'] },
      { label: 'Kirim reset kata sandi', codes: ['tenant.accounts.reset_password'] },
    ],
  },
  {
    menu: 'Profil Izin',
    description: 'Profil hak akses yang diberikan ke akun.',
    actions: [
      { label: 'Lihat profil izin', codes: ['tenant.profiles.view'], view: true },
      { label: 'Buat/ubah profil izin', codes: ['tenant.profiles.manage'] },
    ],
  },
  {
    menu: 'Pengaturan Tenant',
    description: 'Identitas dan pengaturan tingkat tenant.',
    actions: [
      { label: 'Lihat pengaturan', codes: ['tenant.settings.view'], view: true },
      { label: 'Ubah pengaturan', codes: ['tenant.settings.manage'] },
    ],
  },
  {
    menu: 'Data & Laporan Tenant',
    description: 'Impor, laporan konsolidasi, audit, ekspor, dan kunci periode.',
    actions: [
      { label: 'Impor data awal', codes: ['tenant.data.import'] },
      { label: 'Lihat laporan konsolidasi', codes: ['tenant.reports.consolidated.view'] },
      { label: 'Ekspor laporan tenant', codes: ['tenant.reports.export'] },
      { label: 'Lihat audit tenant', codes: ['tenant.audit.view'] },
      { label: 'Kunci/buka periode', codes: ['tenant.periods.manage'] },
    ],
  },
];

export const PERMISSION_MENU_CODES: readonly string[] = TENANT_PERMISSION_MENUS.flatMap((menu) => menu.actions.flatMap((action) => action.codes));
// Penjaga agar katalog izin dan pengelompokan menu tidak saling tertinggal.
export const UNGROUPED_PERMISSION_CODES: readonly string[] = TENANT_PERMISSIONS.map((permission) => permission.code).filter((code) => !PERMISSION_MENU_CODES.includes(code));
