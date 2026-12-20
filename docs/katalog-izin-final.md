# Katalog Izin Final

Status: **acuan katalog izin untuk implementasi**
Tanggal: 20 Desember 2026

Katalog ini adalah daftar kemampuan yang dapat dicentang oleh pembuat profil. Tidak ada jabatan tetap. Izin yang tidak dicentang berarti tindakan itu tidak boleh dilakukan. Tidak ada batas nominal/batas minimum pada izin.

## Aturan umum

- Izin platform hanya dapat diberikan kepada akun platform. Izin tenant hanya berlaku di tenant pemilik profil.
- Profil tenant memiliki `all_stores` atau daftar toko tertentu. Akses ke toko mengikuti profil. Izin manajemen tenant (tanpa awalan `store.`) berlaku di seluruh tenant, bukan per toko.
- Akun hanya dapat memberikan izin yang juga dimilikinya dan toko yang juga dapat diaksesnya. Setara diperbolehkan, lebih tinggi tidak.
- Akun pembuat permanen tidak memerlukan profil; seluruh pemeriksaan izin dilewati untuknya.
- Kode izin adalah kunci stabil untuk API dan UI. Nama tampilan dapat berubah.

## A. Izin platform

| Kode | Kemampuan |
|---|---|
| `platform.dashboard.view` | Melihat ringkasan lintas tenant |
| `platform.tenants.view` | Melihat daftar dan detail tenant |
| `platform.tenants.create` | Membuat tenant baru beserta akun pertamanya |
| `platform.tenants.manage` | Mengubah identitas/status tenant (aktif, ditangguhkan) |
| `platform.tenants.delete` | Menghapus permanen tenant beserta seluruh data dan akunnya |
| `platform.tenant_data.view` | Melihat data operasional tenant melalui mode platform |
| `platform.tenant_data.edit` | Masuk dan mengubah data tenant melalui mode platform |
| `platform.accounts.view` | Melihat akun platform |
| `platform.accounts.manage` | Membuat, mengubah, menonaktifkan, dan menghapus akun platform lain sesuai aturan subset |
| `platform.profiles.view` | Melihat profil izin platform |
| `platform.profiles.manage` | Membuat dan mengubah profil izin platform sesuai aturan subset |
| `platform.audit.view` | Melihat audit platform |
| `platform.data.purge` | Menghapus permanen audit log, log email, dan data platform lain |
| `platform.settings.manage` | Mengubah pengaturan platform (tanpa harga/paket yang belum ada) |

Catatan: akun pembuat permanen memiliki semua kemampuan dan tidak dapat diubah/dihapus oleh siapa pun.

## B. Izin manajemen tenant

### Pengaturan tenant

| Kode | Kemampuan |
|---|---|
| `tenant.settings.view` | Melihat profil dan pengaturan tenant |
| `tenant.settings.manage` | Mengubah nama, alamat, kontak, pengaturan umum tenant |

### Toko/outlet

| Kode | Kemampuan |
|---|---|
| `tenant.stores.view` | Melihat daftar dan detail toko |
| `tenant.stores.create` | Menambah toko/outlet |
| `tenant.stores.manage` | Mengubah identitas dan pengaturan toko |
| `tenant.stores.archive` | Mengarsipkan/menonaktifkan toko yang sudah punya riwayat |
| `tenant.stores.delete` | Menghapus permanen toko yang belum pernah dipakai transaksi |

### Akun dan profil hak akses

| Kode | Kemampuan |
|---|---|
| `tenant.accounts.view` | Melihat daftar akun tenant |
| `tenant.accounts.create` | Membuat akun baru di tenant dan mengirim aktivasi |
| `tenant.accounts.update` | Mengubah nama, status aktif, dan penugasan profil akun lain |
| `tenant.accounts.delete` | Menghapus permanen akun lain sesuai aturan subset |
| `tenant.accounts.reset_password` | Mengirim tautan reset kata sandi untuk akun lain |
| `tenant.profiles.view` | Melihat profil dan daftar izinnya |
| `tenant.profiles.manage` | Membuat, menyalin, mengubah, dan menghapus profil tenant |

Akun tidak dapat mengubah profilnya sendiri, tidak dapat menghapus dirinya sendiri, dan tidak dapat memberikan izin melebihi miliknya.

### Katalog dan induk data

| Kode | Kemampuan |
|---|---|
| `tenant.catalog.view` | Melihat katalog barang, kategori, satuan, dan harga |
| `tenant.catalog.manage` | Menambah/mengubah barang, kategori, satuan, dan konversi |
| `tenant.prices.manage` | Mengatur harga dasar, harga per toko, dan harga khusus pelanggan |
| `tenant.customers.view` | Melihat daftar pelanggan tenant |
| `tenant.customers.manage` | Menambah/mengubah/menonaktifkan pelanggan, batas bon, dan tempo |
| `tenant.suppliers.view` | Melihat daftar pemasok |
| `tenant.suppliers.manage` | Menambah/mengubah/menonaktifkan pemasok |
| `tenant.data.import` | Impor data awal dari Excel/CSV |
| `tenant.reports.consolidated.view` | Melihat laporan gabungan toko yang diizinkan |
| `tenant.reports.export` | Mengekspor laporan |
| `tenant.audit.view` | Melihat audit log tenant |
| `tenant.periods.manage` | Menutup dan membuka kembali periode pembukuan tenant dengan alasan |

## C. Izin operasional toko

Izin berikut hanya berlaku pada toko yang tercakup dalam profil.

### Kasir dan penjualan

| Kode | Kemampuan |
|---|---|
| `store.dashboard.view` | Melihat dashboard toko |
| `store.sales.view` | Melihat daftar dan detail nota toko |
| `store.sales.create` | Membuat penjualan tunai |
| `store.sales.credit` | Membuat penjualan bon/kredit |
| `store.sales.discount` | Memberikan diskon pada penjualan (tanpa batas nominal) |
| `store.sales.price_override` | Mengubah harga jual di bawah harga daftar |
| `store.sales.credit_override_limit` | Melanjutkan bon melebihi batas bon pelanggan |
| `store.sales.void` | Membatalkan nota yang salah posting dengan alasan |
| `store.sales.return` | Mencatat retur penjualan dan pengembalian dana/stok |
| `store.cost.view` | Melihat harga modal dan nilai persediaan |
| `store.profit.view` | Melihat laba kotor |
| `store.reports.view` | Melihat laporan toko |
| `store.reports.export` | Mengekspor laporan toko |

### Stok dan pembelian

| Kode | Kemampuan |
|---|---|
| `store.stock.view` | Melihat saldo dan kartu stok toko |
| `store.stock.opening` | Mencatat stok awal |
| `store.stock.adjust` | Menyesuaikan stok dengan alasan |
| `store.stock.opname` | Membuat dan memposting stok opname |
| `store.stock.allow_negative` | Menjual walau stok tercatat kurang |
| `store.stock.transfer` | Mengirim/menerima transfer stok antar-toko |
| `store.purchases.view` | Melihat pembelian dan utang pemasok |
| `store.purchases.manage` | Membuat pesanan/pembelian dan menerima barang |
| `store.purchases.return` | Mencatat retur pembelian |
| `store.payables.pay` | Mencatat pembayaran utang pemasok |

### Piutang, kas, dan pengiriman

| Kode | Kemampuan |
|---|---|
| `store.receivables.view` | Melihat piutang pelanggan |
| `store.receivables.payment` | Mencatat pembayaran bon pelanggan |
| `store.receivables.collect` | Menugaskan penagihan, mencatat kunjungan, janji bayar, dan tindak lanjut |
| `store.cash.view` | Melihat kas, shift, dan mutasi kas toko |
| `store.cash.shift` | Membuka/menutup shift kasir |
| `store.cash.manage` | Mengelola kas masuk/keluar dan akun kas toko |
| `store.delivery.view` | Melihat pengiriman |
| `store.delivery.manage` | Membuat dan memperbarui pengiriman |
| `store.audit.view` | Melihat audit log tindakan di toko |

## D. Perilaku bawaan tanpa izin

- Tanpa izin apa pun, akun tetap dapat login, mengubah kata sandi sendiri, dan keluar.
- Tanpa izin `store.*` yang sesuai, akun tidak dapat membuka data toko. Toko yang tercakup di profil tetap tampil di Ruang Manajemen sebagai pintu masuk ke Ruang Toko; izin `tenant.stores.view` mengatur halaman pengelolaan daftar toko, bukan pintu masuk tersebut.
- Semua izin yang diberikan tercatat dalam audit. Perubahan izin berlaku pada permintaan berikutnya, bukan menunggu login ulang.
