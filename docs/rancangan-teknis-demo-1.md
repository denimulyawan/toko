# Rancangan Teknis — Demo Pertama

> Catatan: dokumen ini **historis** untuk demo lama. Acuan teknis terbaru adalah [Rancangan Teknis Final](rancangan-teknis-final.md); keputusan akun/hak akses/multi-toko ada di [Design Freeze v1.0](design-freeze-v1.md); aturan bisnis ada di [Aturan Modul Final](aturan-modul-final.md).

Status: **disetujui sebagai acuan implementasi demo pertama**
Tanggal: 20 Desember 2026

Catatan arah tampilan (20 Desember 2026): pemilik aplikasi meminta antarmuka demo pertama dibuat **seminimal mungkin**—cukup teks, kolom isian, tombol, dan tabel hitam-putih. Fokus tahap ini adalah fungsi yang benar. Perapian tampilan dikerjakan setelah fungsi berjalan.

## 1. Tujuan demo pertama

Membuktikan alur inti toko bangunan berjalan dengan data yang benar dan terisolasi antar-toko:

1. Pemilik aplikasi membuat toko langganan beserta akun pemiliknya.
2. Pemilik toko mengatur cabang, pegawai, barang, satuan, harga, pelanggan, dan stok awal.
3. Kasir membuat penjualan tunai dan penjualan bon.
4. Bon dapat dibayar sebagian atau penuh; sisa dan jatuh tempo terlihat.
5. Stok berkurang otomatis di cabang yang benar.
6. Laporan sederhana penjualan, stok, dan piutang tersedia.
7. Pengguna Toko A tidak dapat melihat atau mengubah data Toko B.

### Belum termasuk demo pertama

Pembelian ke pemasok, retur, pembatalan nota, stok opname, transfer antar-cabang, kas & tutup shift, pengiriman, impor Excel, lampiran R2, notifikasi WhatsApp, 2FA, dan ekspor laporan. Modul-modul itu tetap bagian baseline produk dan dikerjakan setelah alur inti terbukti.

Demo pertama memakai data fiktif. Jangan memakai data toko nyata sebelum paket berbayar, 2FA, backup, dan pengujian keamanan siap.

## 2. Keputusan teknologi

| Bagian | Pilihan | Alasan |
|---|---|---|
| Bahasa | TypeScript di seluruh proyek | Tipe data yang sama dipakai backend dan frontend |
| Antarmuka | React + Vite, React Router, TanStack Query | Ringan, cocok untuk SPA kasir dan dideploy sebagai aset statis Workers |
| Gaya | Tailwind CSS | Cepat membangun tampilan yang konsisten dan responsif |
| Backend | Hono di Cloudflare Workers | Ringan, cocok dengan batas CPU paket gratis |
| Validasi | Zod | Validasi masukan di server, dipakai juga oleh pengujian |
| Database | Cloudflare D1 (SQLite) | Sesuai keputusan hosting; satu database per toko |
| Akses data | SQL D1 langsung dengan helper bertipe + migrasi SQL | Paling ringan untuk Workers Free; aturan penting seperti trigger, CHECK, dan transaksi batch ditulis eksplisit di SQL |
| Autentikasi | Sesi berbasis cookie HttpOnly, server-side | Tidak bergantung pada layanan pihak ketiga berbayar |
| Pengujian | Vitest; pengujian alur API dan isolasi tenant | Perhitungan uang, stok, hak akses, dan isolasi wajib teruji |
| Deployment | Wrangler, satu Worker untuk API + aset SPA | Tidak perlu server atau layanan hosting tambahan; Vercel tidak dipakai |

Paket gratis Cloudflare menjadi sasaran awal. Kode tidak boleh bergantung pada layanan berbayar. Peningkatan ke Workers Paid hanya dibahas saat demo sudah berjalan dan toko nyata pertama siap memakai.

## 3. Bentuk sistem

```text
Browser (React SPA, satu aplikasi)
        |
        | HTTPS, /api/*
        v
Cloudflare Worker (Hono)
  |-- autentikasi & otorisasi
  |-- rute platform  ----> PLATFORM_DB (D1)
  |-- rute toko      ----> TENANT_01 ... TENANT_09 (D1, sesuai slot toko)
  |-- aset SPA
```

- Satu alamat sementara `nama.workers.dev`; domain khusus belum dipakai pada demo.
- Frontend dan API berada di origin yang sama sehingga tidak perlu CORS.
- Production dan staging memakai akun Cloudflare terpisah. Pengembangan lokal memakai D1 lokal.
- Tidak ada data toko asli di lingkungan staging atau pengembangan.

## 4. Pemisahan data dan alokasi database

### Database platform (1 buah)

Menyimpan data yang berlaku lintas toko:

- `platform_users` — akun pemilik aplikasi.
- `platform_sessions` — sesi login pemilik aplikasi.
- `tenants` — daftar toko: `id`, `slug`, `name`, `status`, `db_slot`, waktu dibuat/diubah.
- `support_access_logs` — catatan saat pemilik aplikasi membuka data toko dalam mode bantuan.

### Database toko (satu per toko)

Menyimpan seluruh data operasional toko. Tidak ada tabel toko lain di dalamnya.

**Aturan alokasi demo:** akun gratis hanya memiliki 10 database D1. Sembilan database toko (`TENANT_01` sampai `TENANT_09`) dibuat dan diikatkan ke Worker pada saat deployment. Kolom `tenants.db_slot` menentukan slot mana yang dipakai sebuah toko. Slot kosong dapat dipakai toko baru melalui aplikasi tanpa deployment ulang selama masih ada slot.

**Batas yang harus diketahui:** kuota 100.000 database pada paket berbayar adalah kuota akun, bukan berarti satu Worker dapat mengakses database baru secara dinamis tanpa batas. Pengikatan D1 bersifat statis saat deployment dan satu skrip Worker hanya dapat memuat sekitar 5.000 pengikatan. Karena itu:

- Demo dan pilot gratis memakai kolam 9 database yang sudah diikat.
- Sebelum jumlah toko nyata bertambah besar, jalur data ini harus dievaluasi ulang. Pilihan yang paling masuk akal adalah memindahkan data operasional ke PostgreSQL dengan pemisahan tenant yang ketat, atau mekanisme provisioning otomatis yang sudah teruji. Aplikasi tidak boleh menganggap penambahan toko tak terbatas sudah selesai hanya karena kuota database naik.

### Identifier

- ID internal memakai UUID acak, bukan angka berurutan yang mudah ditebak.
- Semua tabel operasional memiliki `branch_id` bila berlaku.
- `db_slot` tidak pernah diterima dari klien. Klien hanya mengirim kode toko (`slug`); server mencari slot melalui database platform.

## 5. Rute dan sesi

- Pengguna toko membuka `/t/{slug}` lalu login di `/t/{slug}/login`.
- Pemilik aplikasi membuka `/platform/login`.
- API toko berada di `/api/t/{slug}/...`; API platform di `/api/platform/...`.

Langkah setiap permintaan API toko:

1. Ambil `slug` dari URL, cari toko di `PLATFORM_DB`.
2. Tolak bila toko tidak ada atau statusnya tidak aktif.
3. Pilih database toko berdasarkan `db_slot` di sisi server.
4. Verifikasi sesi login pada database toko tersebut.
5. Periksa peran dan cabang yang boleh diakses pengguna.
6. Jalankan operasi; setiap data yang dikembalikan sudah tersaring oleh cabang dan izin.

Sesi memakai token acak yang kuat. Yang disimpan di database hanya hash token. Cookie memakai `HttpOnly`, `Secure` (kecuali pengembangan lokal), dan `SameSite=Lax`. Permintaan yang mengubah data wajib berasal dari origin aplikasi. Peran pengguna selalu diperiksa ulang di server; antarmuka tidak dijadikan dasar keamanan.

## 6. Peran dan izin demo

| Kemampuan | Pemilik aplikasi | Pemilik/Admin toko | Kasir |
|---|---:|---:|---:|
| Mengelola daftar toko langganan | Ya | — | — |
| Membuka mode bantuan toko (hanya baca, tercatat) | Ya | — | — |
| Mengatur cabang, pengguna, barang, pelanggan, stok awal | — | Ya | — |
| Melihat laporan tokonya | Hanya lewat mode bantuan | Ya | Terbatas yang relevan |
| Membuat penjualan tunai/bon | — | Ya | Ya |
| Mencatat pembayaran bon | — | Ya | Ya |

- Pemilik toko dan admin dapat mengakses semua cabang.
- Kasir hanya dapat mengakses cabang yang ditugaskan kepadanya.
- Toko berstatus ditangguhkan tidak dapat diakses penggunanya. Pemilik aplikasi tetap dapat melihat daftar dan membuka mode bantuan baca.
- Semua tindakan mode bantuan dicatat: siapa, toko mana, kapan, dan halaman/data yang dibuka.

## 7. Model data toko

Tabel inti demo (rincian kolom final mengikuti migrasi SQL):

- `branches` — cabang/gudang milik toko.
- `users` — pegawai toko: nama, email, hash kata sandi, peran, status aktif.
- `user_branches` — cabang yang boleh diakses seorang pengguna.
- `sessions` — sesi login pengguna toko.
- `products` — barang: kode, nama, kategori, satuan dasar, satuan jual, faktor konversi, harga eceran/grosir/proyek, stok minimum, status aktif.
- `customers` — pelanggan toko: kontak, alamat, kategori harga, batas bon, tempo pembayaran.
- `branch_stocks` — saldo stok per barang per cabang dalam satuan dasar.
- `stock_movements` — buku mutasi stok: masuk/keluar, referensi dokumen, alasan, petugas, waktu.
- `sales` — nota penjualan: nomor nota, cabang, kasir, pelanggan, jenis tunai/bon, nilai, DP, sisa, jatuh tempo, status.
- `sale_items` — rincian barang terjual dengan snapshot nama, satuan, faktor konversi, kuantitas, harga, dan subtotal.
- `payments` — pembayaran bon setelah penjualan (sebagian atau penuh), kunci idempotensi, metode, penerima, waktu, catatan.
- `document_counters` — nomor urut nota per cabang.
- `audit_logs` — jejak perubahan penting di toko.

Setiap tabel operasional memiliki `created_at`; data transaksi tidak dihapus. Status pembatalan/retur disiapkan di model, tetapi alurnya belum diaktifkan pada demo.

## 8. Aturan uang, kuantitas, dan pembulatan

- **Uang selalu bilangan bulat Rupiah.** Tidak ada `float` untuk uang.
- **Kuantitas disimpan sebagai bilangan bulat per seribu** (`qty_milli`: 1000 berarti 1 satuan jual). Ini mendukung kg, meter kubik, atau pecahan lain tanpa galat pembulatan floating-point.
- **Konversi satuan:** `conversion_factor_milli` = jumlah satuan dasar per satu satuan jual, dikali 1000. Contoh: 1 sak = 50 kg berarti faktor 50.000.
- **Stok selalu dalam satuan dasar per seribu.** Penjualan 2 sak mengurangi stok 100.000 (= 100 kg).
- **Subtotal baris** = `qty_milli × harga_satuan_jual ÷ 1000`, dibulatkan setengah ke atas ke Rupiah terdekat. Total nota = jumlah subtotal baris.
- **Tunai:** uang diterima ≥ total; kembalian = diterima − total; nilai yang mengurangi piutang adalah total.
- **Bon:** wajib memilih pelanggan dan tanggal jatuh tempo; DP ≥ 0 dan tidak boleh melebihi total; sisa = total − DP.
- **Pembayaran bon:** nominal > 0 dan tidak boleh melebihi sisa. Pembayaran sebagian diperbolehkan. Lebih bayar ditolak.
- Batas bon pelanggan ditampilkan sebagai peringatan pada demo. Persetujuan otomatis atau pemblokiran keras masuk penguatan berikutnya.
- Tidak ada pajak dan diskon transaksi pada demo pertama.
- Waktu disimpan dalam UTC; tampilan dan laporan memakai zona waktu Asia/Jakarta. Tanggal jatuh tempo disimpan sebagai tanggal `YYYY-MM-DD`.

## 9. Aturan transaksi yang tidak boleh dilanggar

1. **Satu perintah penjualan = satu transaksi database.** Insert nota, rincian, mutasi stok, pengurangan stok, dan pencatatan bon harus berada dalam satu `batch()` D1. Jika satu gagal, semua dibatalkan.
2. **Stok tidak boleh minus.** Pengurangan stok hanya boleh terjadi bila saldo cukup. Aturan ini dijaga di database (trigger/CHECK), bukan hanya di tampilan atau pengecekan awal di JavaScript.
3. **Pembayaran tidak boleh melebihi sisa bon.** Dijaga dengan constraint database dan diuji dengan permintaan bersamaan.
4. **Setiap perubahan stok wajib memiliki dokumen sumber.** Stok awal → mutasi `opening`; penjualan → mutasi `sale`. Tidak ada edit angka stok langsung tanpa jejak.
5. **Setiap transaksi punya kunci idempotensi** dari klien. Jika tombol Simpan terklik dua kali atau permintaan diulang setelah koneksi putus, nota tidak boleh tercatat dua kali. Permintaan ulang dengan kunci sama mengembalikan nota yang sudah ada.
6. **Nomor nota unik per toko.** Memakai nomor urut per cabang. Boleh ada nomor kosong bila transaksi gagal, tetapi nomor yang sudah terpakai tidak boleh dipakai ulang.
7. **Jejak audit wajib** untuk pembuatan toko, perubahan status toko, mode bantuan, pembukaan stok, perubahan harga, penjualan, dan pembayaran.

## 10. API utama demo

Semua respons memakai amplop yang konsisten: `data` untuk berhasil; `error` berisi kode, pesan bahasa Indonesia, dan detail kolom bila validasi gagal.

**Platform**

- `POST /api/platform/auth/login`, `POST /api/platform/auth/logout`, `GET /api/platform/auth/me`
- `GET /api/platform/tenants` — daftar toko dan statusnya.
- `POST /api/platform/tenants` — membuat toko, memilih slot kosong, dan membuat akun pemilik toko.
- `PATCH /api/platform/tenants/:id` — mengubah nama atau status aktif/ditangguhkan.
- `GET /api/platform/tenants/:id/overview` — mode bantuan baca; selalu mencatat `support_access_logs`.

**Toko**

- `POST /api/t/:slug/auth/login`, `POST .../logout`, `GET .../me`
- `GET/POST/PATCH /api/t/:slug/branches`
- `GET/POST/PATCH /api/t/:slug/users` — pemilik/admin; termasuk penugasan cabang.
- `GET/POST/PATCH /api/t/:slug/products`
- `GET/POST/PATCH /api/t/:slug/customers`
- `GET /api/t/:slug/stocks?branchId=...`
- `POST /api/t/:slug/stocks/opening` — stok awal, hanya pemilik/admin, tercatat.
- `POST /api/t/:slug/sales` — membuat penjualan tunai atau bon dalam satu transaksi.
- `GET /api/t/:slug/sales`, `GET /api/t/:slug/sales/:id` — daftar dan detail nota.
- `GET /api/t/:slug/receivables` — daftar bon beserta sisa dan jatuh tempo.
- `POST /api/t/:slug/receivables/:saleId/payments` — mencatat pembayaran sebagian/penuh.
- `GET /api/t/:slug/reports/summary`, `GET /api/t/:slug/reports/sales`, `GET /api/t/:slug/reports/stock`, `GET /api/t/:slug/reports/receivables`
- `GET /api/t/:slug/audit-logs` — pemilik/admin.

Setiap endpoint toko mengambil konteks toko dari `slug` dan sesi, bukan dari parameter yang dipercaya begitu saja. Semua pencarian dan daftar dibatasi pada toko dan cabang yang berhak.

## 11. Autentikasi dan keamanan aplikasi demo

- Kata sandi di-hash dengan PBKDF2-HMAC-SHA256 dan salt acak per pengguna melalui Web Crypto. Iterasi diukur agar tidak melewati batas CPU Workers Free; bila melewati, naik paket berbayar lebih awal atau gunakan pendekatan lain yang tetap aman.
- Token sesi acak ≥ 256 bit; hanya hash-nya yang disimpan di database. Masa berlaku sesi demo 12 jam dan dapat dicabut saat logout atau pengguna dinonaktifkan.
- Pembatasan percobaan login dicatat dan dikunci sementara setelah percobaan gagal berulang.
- Semua query wajib terikat pada `tenant_id`/database toko yang sudah diverifikasi; tidak ada endpoint yang menerima nama database dari klien.
- Respons error tidak membocorkan keberadaan data toko lain: akses lintas toko dikembalikan sebagai 404/403 yang aman.
- Rahasia aplikasi disimpan sebagai secret Cloudflare, tidak pernah di repository. Berkas `.env` dan `.dev.vars` tidak di-commit.
- Log aplikasi tidak berisi kata sandi, token, atau data pelanggan yang tidak perlu.
- **Belum untuk toko nyata:** 2FA, reset kata sandi mandiri lewat email, dan laporan keamanan independen. Semua itu wajib dituntaskan sebelum onboarding toko berbayar.

## 12. Strategi pengujian

| Jenis | Yang dibuktikan |
|---|---|
| Unit | Perhitungan kuantitas, konversi satuan, subtotal, pembulatan, kembalian, sisa bon |
| Integrasi API | Penjualan tunai mengurangi stok; penjualan bon membuat piutang; DP dan pembayaran sebagian benar |
| Batas & kegagalan | Stok kurang gagal total tanpa nota/mutasi tersisa; lebih bayar ditolak; permintaan ganda tidak membuat nota ganda |
| Isolasi tenant | Sesi/pengguna Toko A tidak bisa membaca/mengubah data Toko B lewat API, ID, cabang, atau laporan |
| Hak akses | Kasir tidak bisa mengelola pengguna/barang; kasir hanya cabang yang ditugaskan; toko ditangguhkan tertolak |
| Hak akses platform | Mode bantuan hanya baca dan tercatat; tidak bisa dipakai untuk menulis data toko pada demo |
| Asap manual | Alur pemilik aplikasi → pemilik toko → kasir → pembayaran → laporan di browser |

Pengujian isolasi tenant adalah syarat rilis. Demo belum dianggap selesai bila hanya tampilan yang benar tetapi batas data belum teruji.

## 13. Data demo

Setelah aplikasi berjalan disiapkan data fiktif:

- Pemilik aplikasi.
- Dua toko: **TB Maju Jaya** dan **TB Sinar Abadi**, masing-masing dengan pemilik dan kasir.
- Barang khas toko bangunan: semen (sak, konversi kg), pasir (kubik), batu bata (biji), cat (kaleng), dan besi beton (batang).
- Pelanggan termasuk kontraktor dengan tempo 14 hari dan satu pelanggan dengan batas bon.
- Stok awal di dua cabang untuk salah satu toko dan stok pembanding yang berbeda di toko lain.
- Kata sandi demo hanya untuk data fiktif dan tidak boleh dipakai di production nyata.

## 14. Rencana implementasi

1. Fondasi repo: Vite + React, Hono + Workers, TypeScript, Tailwind, konfigurasi Wrangler lokal, skrip migrasi dan seed.
2. Skema platform dan skema toko; trigger/constraint stok dan pembayaran; pembuatan kolam database demo di lokal.
3. Autentikasi platform dan toko, pemilihan database berdasarkan slug, otorisasi peran dan cabang.
4. Endpoint dan layar master: cabang, pengguna, barang, pelanggan, stok awal.
5. Endpoint dan layar penjualan, pembayaran bon, laporan.
6. Pengujian unit/integrasi/isolasi, perbaikan, uji asap browser.
7. Deploy ke Cloudflare Free setelah login akun dilakukan pemilik; alamat sementara `workers.dev`.
8. Domain khusus dan data DNS dibahas terpisah saat siap; nama domain tidak perlu disimpan di repository.

## 15. Risiko dan hal yang ditinjau ulang

- **Skalabilitas D1 per toko:** kolam 9 database cocok untuk demo. Sebelum banyak toko nyata, jalur provisioning dan skala database harus dirancang ulang (lihat bagian 4).
- **Batas CPU gratis:** fitur berat seperti impor, PDF, dan hashing harus diukur. Naik ke Workers Paid saat toko nyata pertama.
- **Tanpa RLS:** isolasi bergantung pada database terpisah, otorisasi server yang ketat, dan pengujian. Jangan menambah query yang menerima ID toko/database dari klien.
- **Data di luar Indonesia:** D1 tidak menjamin lokasi data di Jakarta.
- **Backup:** Time Travel gratis 7 hari; ekspor manual terenkripsi wajib untuk data nyata. Backup otomatis di luar Cloudflare belum bagian demo.
- **Keamanan production:** 2FA, reset akun, dan notifikasi belum ada di demo; jangan onboard toko berbayar sebelum selesai.
- **Domain:** pemilik aplikasi sudah memiliki domain; nama domain tidak dicatat di repo. Petunjuk record DNS diberikan hanya saat akan dihubungkan.
