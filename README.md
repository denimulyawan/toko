# toko

Aplikasi pengelolaan **toko bangunan** untuk banyak toko langganan.

- **Pemilik aplikasi:** Deni Mulyawan
- **Repository:** <https://github.com/denimulyawan/toko>
- **Status:** rancangan final (akun, hak akses, multi-toko, teknis, aturan modul, katalog izin) sudah dibekukan. Implementasi baru sesuai rancangan final **belum dimulai**; kode yang ada di repository masih demo lokal lama dan belum di-deploy.
- **Hosting tahap development:** Cloudflare Free (target Rp0 per bulan)
- **Tanggal keputusan awal:** 20 Desember 2026

## Ringkasan produk

Aplikasi ini adalah sistem pengelolaan toko bangunan multi-tenant. Setiap toko langganan memiliki data sendiri yang tertutup dari toko lain. Pemilik aplikasi dapat melihat seluruh toko, sedangkan operasi toko dijalankan oleh pengguna masing-masing toko.

- Satu usaha toko = satu tenant/langganan.
- Satu tenant dapat memiliki beberapa cabang atau gudang.
- Data pelanggan toko, pemasok, stok, penjualan, bon, dan laporan hanya milik tenant tersebut.
- Pemilik aplikasi memegang akses lintas tenant; akses bantuan ke data toko dicatat.
- Fokus produk: toko bangunan terlebih dahulu.

## Keputusan tampilan

Sesuai arahan pemilik aplikasi, **tampilan dibuat seminimal mungkin**: teks, kolom isian, tombol, dan tabel hitam-putih. Tujuan tahap ini adalah memastikan fungsi berjalan lebih dahulu. Perapian tampilan dikerjakan di akhir.

## Yang sudah berjalan di demo pertama

- Login pemilik aplikasi; membuat toko baru beserta akun pemilik toko; menangguhkan dan mengaktifkan toko.
- Mode bantuan pemilik aplikasi: membaca ringkasan toko tanpa mengubah data dan setiap akses dicatat.
- Login pengguna toko; peran pemilik, admin, dan kasir dengan pembatasan cabang.
- Pengelolaan cabang, pengguna, barang dengan satuan dan konversi, harga eceran/grosir/proyek, serta pelanggan.
- Stok awal per cabang; stok berkurang otomatis oleh penjualan; stok tidak dapat minus.
- Penjualan tunai dan bon, DP, jatuh tempo, peringatan batas bon, nota yang bisa dicetak.
- Pembayaran bon sebagian atau penuh; lebih bayar ditolak.
- Laporan ringkasan, penjualan harian, stok, piutang, dan audit log.
- Kunci idempotensi agar klik ganda tidak membuat nota atau pembayaran ganda.
- Isolasi data antar-toko: pengujian API dan browser membuktikan sesi Toko A tidak dapat membaca atau mengubah data Toko B.

### Belum termasuk demo pertama

Pembelian ke pemasok, retur, pembatalan nota, stok opname, transfer antar-cabang, kas dan tutup shift, pengiriman, impor Excel, lampiran R2, notifikasi WhatsApp, 2FA, ekspor laporan, dan kasir offline. Modul-modul itu tetap bagian baseline produk. Aplikasi belum boleh dipakai untuk data toko nyata sebelum paket berbayar, 2FA, backup, dan pengujian keamanan disiapkan.

## Menjalankan di komputer lokal

Prasyarat: Node.js dan npm. Wrangler sudah termasuk dependensi proyek.

```powershell
cd toko
npm install
Copy-Item .dev.vars.example .dev.vars
# Ganti nilai BOOTSTRAP_TOKEN di .dev.vars dengan token acak panjang.
npm run db:migrate:local
npm run build
npm run dev:api
```

Buka <http://127.0.0.1:8787>. Untuk pengembangan antarmuka dengan Vite, gunakan `npm run dev` (API di port 8787, Vite di port 5173).

Hentikan server sebelum mengulang pengujian dari database kosong. Hapus folder `.wrangler/state/v3/d1` lalu jalankan `npm run db:migrate:local` kembali.

### Akun demo lokal saat ini

Akun di bawah ini hanya untuk data fiktif di komputer lokal. **Jangan memakai kata sandi ini di production.**

| Peran | Alamat masuk | Email | Kata sandi |
|---|---|---|---|
| Pemilik aplikasi | `/platform/login` | `pemilik@toko.test` | `RahasiaDemo123!` |
| Pemilik TB Maju Jaya | `/t/tb-maju-jaya/login` | `budi@majujaya.test` | `PemilikToko123!` |
| Kasir TB Maju Jaya | `/t/tb-maju-jaya/login` | `kasir@majujaya.test` | `KasirToko123!` |
| Pemilik TB Sinar Abadi | `/t/tb-sinar-abadi/login` | `sari@sinarabadi.test` | `PemilikToko123!` |

Data contoh toko A: tiga barang (semen, pasir, cat), dua pelanggan, stok awal semen 500 kg, satu penjualan tunai Rp130.000, satu penjualan bon Rp186.000 dengan DP Rp50.000, dan satu pembayaran bon Rp50.000 (sisa Rp86.000). Toko B sengaja kosong untuk membandingkan isolasi data.

## Pengujian

```powershell
npm run typecheck   # TypeScript Worker + React
npm test            # 12 unit test perhitungan uang, kuantitas, tanggal, validasi
npm run test:api    # alur API lengkap; butuh server lokal + database kosong
npm run test:e2e    # alur browser Edge/Chrome headless; butuh server lokal + database kosong
```

`test:api` dan `test:e2e` membuat tenant baru di database lokal, jadi jalankan pada database kosong. `test:e2e` memakai Edge/Chrome yang terpasang di Windows dan mengambil kredensial demo di atas.

## Dokumen

- **[Design Freeze v1.0 — Akun, Hak Akses, dan Multi-Toko](docs/design-freeze-v1.md)** — acuan login, akun, hak akses, dan multi-toko.
- **[Rancangan Teknis Final](docs/rancangan-teknis-final.md)** — arsitektur, database, rute, keamanan, dan urutan implementasi.
- **[Aturan Modul Final](docs/aturan-modul-final.md)** — aturan bisnis semua modul operasional.
- **[Katalog Izin Final](docs/katalog-izin-final.md)** — daftar izin platform dan tenant.
- [Rancangan produk dan baseline modul](docs/rancangan-produk.md) — baseline awal; bagian yang bertentangan sudah digantikan.
- [Rancangan hosting Cloudflare](docs/rancangan-hosting.md)
- [Checklist persiapan akun Cloudflare](docs/checklist-cloudflare.md)
- [Rancangan teknis demo pertama](docs/rancangan-teknis-demo-1.md) — historis, sudah digantikan Rancangan Teknis Final.
- [Peta layar dan alur demo pertama](docs/peta-layar-demo-1.md) — historis, mengikuti demo lama.

## Keputusan hosting

Tahap development dan demo menggunakan **Cloudflare Free** dengan target biaya Rp0 per bulan.

- Satu database D1 kecil untuk data platform; satu database D1 untuk setiap toko.
- Akun gratis membatasi 10 database D1: cukup untuk 1 database platform dan maksimal 9 toko pilot.
- Alamat sementara memakai `workers.dev`; domain belum dihubungkan.
- Vercel tidak digunakan.
- Kode disimpan dalam satu repository GitHub privat.
- Kuota Workers Paid (US$5 per bulan) baru dipertimbangkan saat toko nyata pertama mulai memakai aplikasi.
- Domain milik pemilik aplikasi tidak dicatat di repository. Petunjuk record DNS akan diberikan saat domain akan dihubungkan.

## Langkah berikutnya

1. Deploy ke Cloudflare Free: membuat 10 database D1, mengganti database ID di konfigurasi Wrangler, menerapkan migrasi, mengatur secret `BOOTSTRAP_TOKEN`, dan deploy Worker.
2. Menghubungkan domain dan memberi petunjuk record DNS yang perlu ditambahkan.
3. Uji asap singkat pada alamat `workers.dev`/domain setelah deploy.
4. Setelah itu baru tahap fitur lanjutan dan perapian tampilan.
