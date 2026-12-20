# Rancangan Teknis Final v1.0

Status: **acuan teknis final untuk implementasi**
Tanggal: 20 Desember 2026

Dokumen ini menggantikan [Rancangan Teknis Demo Pertama](rancangan-teknis-demo-1.md) yang sudah tidak sesuai dengan [Design Freeze v1.0](design-freeze-v1.md). Fokus dokumen ini adalah struktur yang tidak boleh berubah lagi tanpa keputusan sadar: identitas, sesi, database, izin, multi-toko, transaksi, keamanan, dan pengujian.

## 1. Bentuk sistem

- Satu aplikasi web: React + Vite untuk antarmuka, Hono untuk API di Cloudflare Workers, aset SPA dilayani Worker yang sama.
- Database:
  - **PLATFORM_DB** (D1) untuk akun platform, direktori login, sesi, profil platform, tenant, token email, dan audit platform.
  - **TENANT_01 … TENANT_09** (D1) untuk data operasional setiap tenant. Satu tenant satu database.
- Produk, harga, pelanggan, pemasok, dan piutang pelanggan berlaku satu tenant. Stok, penjualan, pembelian, kas, dan laporan toko berlaku per toko.
- Tidak ada Vercel. Tidak ada layanan berbayar pada tahap gratis. Pengiriman email nyata dan Google OAuth disiapkan untuk produksi setelah akun/domain tersedia.
- Lampiran bukti (foto/PDF) disimpan di R2 privat dan diakses lewat tautan sementara; database hanya menyimpan metadata dan referensi dokumen. R2 diaktifkan saat layanan lampiran tersedia.
- ID internal berupa UUID. Waktu disimpan ISO UTC; tanggal bisnis dan tampilan memakai Asia/Jakarta. Uang memakai bilangan bulat Rupiah; kuantitas memakai bilangan bulat per seribu.

## 2. Rute aplikasi

| Rute | Isi |
|---|---|
| `/` | Halaman masuk tunggal (email + kata sandi atau Google). Jika sudah login diarahkan sesuai jenis akun. |
| `/aktivasi`, `/reset-password` | Halaman dari tautan email untuk mengatur kata sandi. |
| `/platform/...` | Area akun platform: tenant, akun platform, profil platform, audit platform. |
| `/app` | Ruang Manajemen Tenant. |
| `/app/stores/:storeId/...` | Ruang Toko untuk toko terpilih: kasir, penjualan, stok, pembelian, piutang, kas, pengiriman, laporan toko. |

Tidak ada slug tenant di URL. Kode/slug tenant hanya atribut internal untuk identifikasi dan tampilan administratif.

## 3. Rute API

- `/api/auth/*` — setup pemilik pertama, login, logout, Google OAuth, me, aktivasi, lupa/reset kata sandi, 2FA.
- `/api/platform/*` — tenant, akun platform, profil platform, ringkasan lintas tenant, audit platform.
- `/api/app/*` — manajemen tenant: pengaturan, toko, akun, profil, katalog, pelanggan, pemasok, laporan konsolidasi, audit tenant.
- `/api/app/stores/:storeId/*` — operasi toko: kasir, penjualan, retur, stok, pembelian, utang, piutang, kas/shift, pengiriman, laporan toko.

Konteks tenant dan toko selalu ditentukan server dari sesi dan `storeId` yang divalidasi terhadap profil. Klien tidak pernah mengirim nama database atau `tenant_id` untuk menentukan akses. Semua endpoint memeriksa izin, bukan hanya menyembunyikan menu.

## 4. Login, email, dan Google

### Email dan kata sandi

- Email wajib dan unik global di tabel `login_directory`. Satu email hanya untuk satu akun (platform atau satu tenant).
- Kata sandi di-hash dengan PBKDF2-HMAC-SHA256 dan salt acak per akun melalui Web Crypto. Iterasi diukur tetap di bawah batas CPU paket gratis.
- Sesi: token acak ≥ 256 bit, hanya hash-nya disimpan di `auth_sessions` pada PLATFORM_DB; cookie `toko_session` bersifat HttpOnly, Secure di HTTPS, SameSite=Lax, berlaku 12 jam.
- Logout, penghapusan akun, penonaktifan akun, reset kata sandi, dan perubahan status tenant mencabut sesi terkait.
- Akun baru berstatus **menunggu aktivasi**. Aktivasi terjadi lewat tautan email atau, untuk akun yang diundang, lewat login Google pertama dengan email terverifikasi yang sama. Akun yang dinonaktifkan/dihapus tidak dapat login.
- Pengguna dapat memilih keluar dari semua perangkat; seluruh sesi milik akunnya dicabut.

### Aktivasi dan reset kata sandi

- Akun dibuat oleh akun yang berizin. Sistem membuat token satu kali pakai, menyimpan hash-nya di `auth_tokens`, dan mengirim tautan ke email terdaftar.
- Aktivasi: pemilik akun menentukan kata sandi sendiri. Reset kata sandi: tautan berlaku singkat (30 menit), satu kali pakai, lalu semua sesi akun dicabut.
- Pengguna dapat meminta reset sendiri dari halaman login. Respons selalu sama agar tidak membocorkan apakah email terdaftar.
- Pengiriman email nyata membutuhkan layanan email. Cloudflare Email Service (kuota termasuk pada Workers Paid) atau penyedia SMTP lain dipilih saat produksi. Pada tahap lokal email ditulis ke log pengembangan.

### Google

- OAuth 2.0 Authorization Code + PKCE. Callback: `/api/auth/google/callback`. State dan nonce diverifikasi; ID token diverifikasi (tanda tangan, issuer, audience, masa berlaku, `email_verified`).
- Akun harus sudah dibuat lebih dulu dengan email yang sama. Email Google belum terdaftar langsung ditolak; tidak ada pembuatan akun dari Google.
- Identitas Google disimpan di `oauth_identities` berdasarkan `sub` dan terhubung ke akun. Jika email akun berubah, tautan `sub` tetap menjadi penghubung.
- Login Google pertama dengan email terverifikasi yang sama mengaktifkan akun berstatus menunggu aktivasi.
- Secret OAuth hanya di secret Cloudflare, tidak pernah di repository.

### 2FA opsional

- Pengguna dapat mengaktifkan TOTP (aplikasi authenticator) untuk akunnya; secret disimpan terenkripsi/dilindungi, kode verifikasi tidak dapat dipakai ulang.
- Selama 2FA belum diaktifkan, login akun hanya memakai faktor pertama. Akun Google mengikuti perlindungan akun Google masing-masing.

## 5. Data model inti

### PLATFORM_DB

- `platform_users` — akun platform; `is_creator` untuk satu akun pembuat permanen; `profile_id` untuk profil platform.
- `platform_profiles` — nama profil dan daftar izin platform.
- `login_directory` — email → jenis akun, tenant, ID pengguna. Unik per email.
- `auth_sessions` — sesi terpusat semua akun.
- `auth_tokens` — token aktivasi/reset kata sandi (hash, tujuan, kedaluwarsa, sudah dipakai).
- `oauth_identities` — tautan ke akun Google.
- `tenants` — daftar tenant dan status (`active`/`suspended`), slot database.
- `platform_audit_logs` — jejak tindakan platform; dapat dihapus oleh akun pembuat atau pemegang izin hapus platform.
- `email_outbox` (opsional untuk antrean pengiriman email).

### TENANT_DB

- `stores` — toko/outlet, alamat, telepon, status aktif.
- `users` — akun tenant: email, nama, password_hash (boleh kosong untuk akun Google saja), profile_id, aktif/nonaktif, waktu dibuat.
- `profiles` — nama profil tenant, daftar izin, `all_stores`, `created_at`; `profile_stores` untuk toko tertentu.
- `products`, `product_units` — katalog; setiap barang memiliki satu satuan dasar stok dan satu atau lebih satuan jual dengan faktor konversi dan `sell_price` (harga jual). Harga beli dicatat pada `purchase_items.unit_cost` saat pembelian dan menjadi dasar harga pokok rata-rata. Barang dapat bertipe barang (stok) atau jasa (tanpa stok).
- Tidak ada tingkat harga grosir/proyek, harga toko, atau harga khusus pelanggan. Diskon penjualan adalah nominal manual per nota pada kolom `sales.discount`.
- `customers`, `suppliers` — data bersama tenant.
- `store_stocks`, `stock_movements` — saldo per toko dan buku mutasi stok.
- `attachments` — metadata lampiran bukti (pembayaran, retur, opname, pembelian); berkasnya di R2.
- `collection_followups` — penugasan penagihan, catatan kunjungan, janji bayar, dan tanggal tindak lanjut.
- `period_closes` — periode yang ditutup per tenant beserta pelaku dan waktunya.
- `sales`, `sale_items`, `sale_returns`, `sale_return_items` — penjualan dan retur.
- `receivables` dapat berupa saldo dari `sales` + `payments`; pembayaran pelanggan disimpan di `customer_payments` dengan alokasi ke nota (`payment_allocations`) agar bisa dibayar di toko mana pun.
- `purchases`, `purchase_items`, `purchase_receipts`, `purchase_receipt_items`, `purchase_returns`, `supplier_payments`.
- `cash_accounts`, `cashier_shifts`, `cash_movements`.
- `deliveries`, `delivery_items`.
- `document_counters`, `audit_logs`, `idempotency_keys`.
- Nama kolom final ditulis pada migrasi SQL saat implementasi. Tabel sesi lama dan kolom peran tetap tidak dipakai lagi.

## 6. Model izin dan aturan pengesahan

- Izin disimpan sebagai kode stabil, misalnya `store.sales.create`. Katalog lengkap ada di [Katalog Izin Final](katalog-izin-final.md).
- Profil platform berisi izin platform. Profil tenant berisi izin tenant dan daftar toko.
- Profil tenant tidak dapat memberikan izin platform. Profil tenant hanya berlaku pada database tenant itu.
- Setiap permintaan memuat sesi → tenant → pengguna → profil. Profil yang sudah berubah berlaku langsung.
- **Aturan pemberian:** akun hanya boleh membuat atau mengubah akun/profil jika semua izin yang diberikan adalah bagian dari izinnya sendiri dan seluruh toko yang diberikan tercakup oleh akses tokonya sendiri. Setara diperbolehkan; lebih tinggi tidak.
- **Aturan penghapusan akun:** akun dapat menghapus akun lain hanya jika seluruh izin dan akses toko akun target tercakup oleh miliknya. Tidak dapat menghapus diri sendiri. Tidak dapat mengubah profil sendiri.
- Akun pembuat permanen (`is_creator`) tidak dapat dihapus, diturunkan, atau kehilangan izin. Ia melewati seluruh pemeriksaan izin, termasuk untuk masuk dan mengubah data tenant.
- Akun platform lain dengan izin `platform.tenant_data.view`/`.edit` dapat membuka area tenant dalam mode platform. Pada mode itu berlaku izin platform tersebut; tindakan tercatat di audit.
- Setiap akun tenant dapat dinonaktifkan oleh akun lain yang berizin; akun yang dinonaktifkan tidak bisa login dan sesinya dicabut.
- Tenant berstatus ditangguhkan tidak dapat diakses akun-akunnya dan seluruh sesi tenant itu dicabut; data tetap tersimpan dan dapat diaktifkan kembali oleh akun platform berizin.

## 7. Multi-toko dan penyajian data

- Setelah login, pengguna tenant masuk `/app` (Ruang Manajemen Tenant). Daftar toko diambil dari profilnya.
- Menu manajemen (pengaturan tenant, akun, profil, katalog, pelanggan, pemasok, laporan konsolidasi, audit) tampil menurut izin. Toko yang dapat dimasuki mengikuti `all_stores` atau `profile_stores`.
- Memilih toko membuka `/app/stores/:storeId/...`. Semua endpoint toko wajib memeriksa ulang `storeId` terhadap profil.
- Data bersama: katalog, pelanggan, pemasok, piutang pelanggan. Data per toko: stok, penjualan, pembelian, kas, laporan toko. Harga dapat berbeda per toko.
- Laporan konsolidasi menggabungkan toko-toko yang diizinkan untuk dilihat akun. Bukan angka rahasia lintas toko di luar izin.
- Tidak ada akun atau login di level toko.

## 8. Aturan transaksi dan konkurensi

- Setiap dokumen keuangan memakai kunci idempotensi untuk mencegah duplikasi saat klik ganda/retry.
- Satu perintah penjualan atau pembayaran = satu batch transaksi D1. Nota, item, mutasi stok, saldo, dan audit tersimpan bersama atau gagal bersama.
- Trigger/CHECK database menjaga stok tidak negatif (kecuali izin stok minus dengan catatan), pembayaran tidak melebihi sisa, dan transaksi tidak boleh diubah diam-diam.
- Nota yang sudah diposting tidak diedit. Koreksi memakai retur, pembatalan nota dengan izin, atau penyesuaian stok yang tercatat.
- Nomor nota unik per toko; nomor yang sudah terpakai tidak dipakai ulang. Kekosongan nomor karena transaksi gagal diperbolehkan.
- Stok dikurangi saat penjualan diposting, bukan saat pengiriman. Pengiriman hanya mencatat pengantaran.
- Semua perubahan sensitif masuk audit log tenant. Audit log tenant tidak dapat dihapus oleh akun tenant mana pun. Akun pembuat dapat menghapus data dan log.

## 9. Keamanan dan pengujian

- Validasi server dengan Zod; semua masukan dianggap tidak tepercaya.
- Permintaan perubahan data memeriksa Origin; cookie SameSite=Lax; tidak ada CORS lintas origin.
- Pembatasan percobaan login (5 kali gagal → terkunci 15 menit), respons generik untuk email tidak terdaftar/salah sandi, token email di-hash, dan tidak ada log yang memuat kata sandi/token.
- Uji wajib:
  - unit: uang, kuantitas, konversi, pembulatan, aturan subset izin;
  - integrasi API: alur penjualan, pembayaran, stok, multi-toko, idempotensi, batas stok;
  - keamanan: akun tidak bisa menaikkan izin sendiri, tidak bisa menghapus diri sendiri, tidak bisa mengakses toko di luar `profile_stores`, tenant A tidak bisa membuka data tenant B, akun nonaktif/dihapus kehilangan sesi;
  - browser: login email/Google (Google diuji saat kredensial tersedia), alur manajemen → pilih toko → kasir → laporan, pembuatan akun/profil, penghapusan tanpa pemulihan;
  - email: aktivasi, reset, tautan kedaluwarsa/sudah dipakai.
- Sebelum rilis, `npm run typecheck`, unit test, API test, E2E browser, dan build harus lulus. `main` di GitHub selalu berisi versi yang lulus.

## 10. Urutan implementasi

1. Ganti fondasi akun lama: PLATFORM_DB (direktori login, sesi terpusat, profil platform, token email), tenant schema (stores, users dengan profil, profiles, profile_stores), bootstrap akun pembuat permanen.
2. API auth lengkap: login email/kata sandi, aktivasi, reset, logout, me; Google OAuth saat kredensial tersedia; 2FA opsional.
3. API platform: tenant, akun platform, profil platform, akses data tenant dengan izin.
4. API manajemen tenant: stores, accounts, profiles, catalog, customers, suppliers, consolidated reports, audit.
5. API toko dan UI: POS tunai/bon, pembayaran piutang lintas toko, stok, pembelian, kas/shift, pengiriman, laporan.
6. Data awal/migrasi, notifikasi dalam aplikasi, ekspor/impor.
7. Pengujian menyeluruh, deploy ke Cloudflare Free, domain/Google/email produksi.

Demo lokal lama (`082136b`) tidak perlu dimigrasikan. Database lokal akan direset dan skema lama boleh diganti; belum ada data pelanggan nyata. Rancangan ini tidak boleh diubah di tengah implementasi tanpa memperbarui dokumen dan menjalankan ulang pengujian yang terdampak.
