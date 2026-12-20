# Design Freeze v1.0 — Akun, Hak Akses, dan Multi-Toko

Status: **dibekukan sebagai acuan implementasi**
Tanggal: 20 Desember 2026

Dokumen ini menggantikan bagian rancangan sebelumnya yang bertentangan, khususnya tentang login, akun, peran, hak akses, dan hubungan tenant–toko. Rancangan modul operasional di [rancangan produk](rancangan-produk.md) tetap berlaku sepanjang tidak bertentangan dengan dokumen ini.

## 1. Prinsip inti

- Di dalam tenant **tidak ada jabatan tetap** seperti pemilik, admin, atau staf. Semua akun setara secara struktur; yang membedakan hanya izin pada profil hak akses masing-masing.
- Ada dua lapisan kendali:
  - **Platform (di luar tenant):** pengelolaan aplikasi, tenant, akun platform, dan hak lintas tenant. Pemegang awalnya adalah akun pembuat.
  - **Tenant (di dalam tenant):** seluruh pengelolaan usaha pelanggan, terbatas pada tenant itu.
- **Tenant** adalah usaha langganan pelanggan. **Toko** adalah outlet di dalam tenant. Satu tenant boleh memiliki banyak toko.
- **Akun hanya ada di level tenant.** Toko tidak memiliki akun sendiri.
- **Satu akun pelanggan = satu tenant.** Akun platform berada di luar tenant.
- Semua keputusan berbasis izin; tidak ada izin yang tersembunyi karena jabatan.

## 2. Login, identitas, dan aktivasi

- Login dilakukan di satu halaman utama aplikasi. Tidak ada slug atau kode toko di URL login.
- Identitas login adalah **email**, dan email wajib untuk setiap akun. Email bersifat unik global: satu email hanya untuk satu akun.
- Tersedia dua cara masuk:
  - email + kata sandi;
  - akun Google dengan email yang sama dengan email akun terdaftar.
- Akun Google yang emailnya belum terdaftar ditolak. Tidak ada pendaftaran lewat Google.
- **Tidak ada pendaftaran publik.**
- Aktivasi akun dan reset kata sandi dikirim melalui tautan ke email terdaftar. Pengguna dapat mengganti dan mereset kata sandinya sendiri lewat email.
- Verifikasi dua langkah (2FA) bersifat opsional.
- Setelah berhasil login:
  - akun platform diarahkan ke area platform;
  - akun tenant diarahkan ke **Ruang Manajemen Tenant**.
- Sesi login dicabut ketika akun dihapus, dinonaktifkan, atau kata sandi direset.

## 3. Akun

- **Akun pertama tenant** dibuat oleh akun platform yang berizin saat tenant dibuat. Akun ini diberi profil akses penuh. Setelah itu ia tidak istimewa: akun lain yang profilnya setara dapat menghapusnya, tetapi ia tidak dapat menghapus dirinya sendiri.
- Pembuatan akun tenant dilakukan oleh akun dalam tenant yang memiliki izin mengelola akun. Akun tersebut dapat membuat akun setara atau lebih rendah; **tidak boleh membuat akun dengan izin lebih tinggi dari dirinya**.
- Akun hanya dapat menghapus akun lain yang izinnya **setara atau lebih rendah**. Setiap akun **tidak dapat menghapus dirinya sendiri**.
- Setiap akun **tidak dapat mengubah profil hak aksesnya sendiri**. Perubahan profil hanya dilakukan oleh akun lain yang berizin.
- Satu akun memakai **satu profil hak akses**. Untuk membuat akun setara, profil yang ada dapat disalin.
- Akun dapat **dinonaktifkan** (login diblokir, riwayat tetap tersimpan) atau **dihapus permanen** sesuai izin.
- **Tidak ada masa pemulihan.** Akun yang dihapus hilang permanen. Aplikasi tetap menampilkan peringatan dan meminta konfirmasi sebelum menghapus.

### Akun platform

- Selain akun pembuat, dapat dibuat akun-akun platform lain dengan profil hak akses platform yang ditentukan pemilik aplikasi.
- Akun platform tidak terikat pada tenant.
- Ada **satu akun pembuat permanen** yang tidak dapat dihapus atau diturunkan oleh siapa pun.
- Akun pembuat dapat melakukan segalanya: melihat dan mengubah data tenant, menghapus tenant beserta seluruh data dan akunnya, menghapus audit log, dan menghapus akun lain. Yang tidak dapat dihapus hanyalah akun pembuat itu sendiri.
- Akun platform lain dapat diberi izin setara atau lebih rendah sesuai profilnya.

## 4. Hak akses

- Aplikasi menyediakan **katalog kemampuan** yang dapat diberikan atau tidak diberikan kepada sebuah akun. Izin mencakup tindakan seperti melihat, menambah, mengubah, menghapus, membatalkan, menyetujui, atau mengekspor, sesuai modulnya.
- **Profil hak akses tenant** dibuat dan diubah di dalam tenant oleh akun yang memiliki izin mengelola hak akses. Nama profil bebas; isinya kombinasi izin.
- **Profil hak akses platform** terpisah dari profil tenant dan hanya berlaku untuk akun platform.
- **Lingkup toko** merupakan bagian dari profil hak akses tenant. Satu profil dapat memberi akses ke satu toko, beberapa toko, atau semua toko dalam tenant. Akun hanya dapat masuk ke toko yang tercakup dalam profilnya.
- **Tidak ada batas nominal atau batas minimum** pada izin. Izin bersifat boleh atau tidak boleh.
- Tidak ada izin platform yang dapat diberikan dari dalam tenant. Profil tenant hanya berlaku di tenant tersebut.
- Perubahan profil berlaku langsung; sesi tidak menyimpan salinan permanen izin lama.

## 5. Alur tenant, manajemen, dan toko

```text
Login
  -> Ruang Manajemen Tenant
       - daftar toko yang boleh dimasuki menurut profil
       - pengaturan tenant
       - pengguna dan profil hak akses
       - katalog barang, pelanggan, pemasok
       - laporan konsolidasi seluruh toko (sesuai izin)
  -> pilih toko
       -> Ruang Toko
            - kasir dan penjualan
            - stok, pembelian, piutang, kas toko
            - laporan toko tersebut
            - kembali ke manajemen / pindah toko
```

- Alur ini berlaku untuk tenant dengan satu toko maupun banyak toko. Bahkan dengan satu toko, pengguna melewati Ruang Manajemen Tenant lalu memilih toko.
- Semua menu di Ruang Manajemen dan Ruang Toko tampil menurut izin akun. Akun tanpa izin pengelolaan tetap melihat pilihan toko yang boleh dimasukinya.

### Data bersama dan data per toko

| Data | Lingkup |
|---|---|
| Katalog barang, pelanggan, pemasok | Bersama dalam satu tenant |
| Harga barang | Ditetapkan di tenant; dapat berbeda per toko |
| Piutang/bon pelanggan | Milik tenant; dapat dibayar di toko mana pun dalam tenant yang sama |
| Stok | Per toko |
| Penjualan, pembelian, kas | Per toko |
| Laporan | Per toko; tersedia laporan konsolidasi seluruh toko di Ruang Manajemen sesuai izin |

## 6. Penghapusan data dan audit

- Akun tenant **tidak dapat menghapus audit log** dan riwayat transaksi. Koreksi transaksi dilakukan melalui pembatalan, retur, atau penyesuaian yang tercatat.
- Barang, pelanggan, atau pemasok yang belum pernah dipakai dalam transaksi boleh dihapus permanen oleh akun yang berizin. Data yang sudah memiliki transaksi hanya dapat dinonaktifkan/diarsipkan.
- Penghapusan tenant hanya dapat dilakukan dari lapisan platform oleh akun yang berizin. Akun tenant tidak dapat menghapus tenant-nya sendiri.
- Tidak ada masa pemulihan untuk penghapusan permanen.
- Akun pembuat platform dapat menghapus audit log dan data apa pun kecuali akun pembuat itu sendiri.

## 7. Stok minus

- Default: penjualan melebihi stok tercatat ditolak.
- Karena semua kendali berbasis izin, aplikasi menyediakan kemampuan opsional “boleh menjual walau stok tercatat kurang”. Kemampuan ini tidak aktif kecuali dimasukkan ke profil akun. Setiap penjualan dengan stok minus wajib tercatat di audit log.

## 8. Yang ditunda

- Harga jual aplikasi, paket langganan, dan pembatasan fitur. Untuk sekarang **semua fitur dibuka untuk semua tenant**.
- Detail modul operasional lanjutan (pembelian, retur, pengiriman, pajak/PPN, kasir offline, dan sebagainya) dibahas saat modulnya masing-masing dikunci.
- Tampilan final tetap ditunda; tampilan sekarang minimal.

## 9. Dampak terhadap implementasi

Fitur yang sudah berjalan di demo lokal masih memakai rancangan lama (login dengan slug toko, peran tetap, mode bantuan hanya baca). Perubahan menuju dokumen ini **belum diterapkan ke kode**. Perubahan kode hanya dimulai setelah dokumen ini disetujui, dan dikerjakan sebagai satu rangkaian perubahan yang teruji.
