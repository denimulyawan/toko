# Rancangan Hosting — Cloudflare Free

## Keputusan

Tahap development, demo, dan uji coba awal memakai **Cloudflare Free** dengan target biaya **Rp0 per bulan**. Arsitektur tetap disiapkan agar dapat naik ke paket berbayar tanpa dibangun ulang.

Vercel tidak digunakan. Aplikasi dan backend berjalan di Cloudflare Workers.

## Arsitektur

| Kebutuhan | Layanan | Peran |
|---|---|---|
| Domain, HTTPS, keamanan | Cloudflare DNS, SSL, perlindungan dasar | Akses aman dan cepat |
| Aplikasi dan API | Cloudflare Workers | Menjalankan aplikasi tanpa mengelola server |
| Data platform | Satu database D1 kecil | Daftar toko, paket, masa aktif, ringkasan lintas toko |
| Data operasional toko | Satu database D1 per toko | Barang, stok, penjualan, bon, kas, laporan |
| Lampiran | Cloudflare R2 | Foto bukti, ekspor, backup |
| Proses latar | Queues, Workflows, Cron | Pengingat, laporan, impor, backup |
| Email | Cloudflare Email Service | Belum untuk alamat umum pada paket gratis |
| Pemantauan | Workers Logs dan pemantau aplikasi | Mendeteksi gangguan |

## Jumlah database

Rumus kebutuhan ideal: **N + 1 database** untuk N toko.

- 1 database platform.
- 1 database untuk setiap toko.
- Data toko tidak digabung dalam satu database bersama.

Paket D1 gratis memberi maksimal **10 database per akun**. Dengan demikian satu akun gratis cukup untuk 1 database platform dan maksimal 9 toko pilot. Database staging memakai akun Cloudflare gratis yang terpisah.

## Batas paket gratis yang relevan

| Layanan | Batas gratis |
|---|---|
| Workers | 100.000 permintaan per hari; CPU 10 ms per permintaan |
| D1 | 10 database; maksimal 500 MB per database; total 5 GB |
| D1 harian | 5 juta baris dibaca dan 100.000 baris ditulis per hari |
| D1 Time Travel | Riwayat pemulihan 7 hari |
| R2 | 10 GB penyimpanan; 1 juta operasi kelas A dan 10 juta operasi kelas B per bulan; tanpa biaya transfer keluar |
| Queues | 10.000 operasi per hari |
| Workflows | 3.000 langkah per hari |
| Workers.dev | Alamat gratis `namaapp.workers.dev` |

Catatan: R2 dapat meminta metode pembayaran saat diaktifkan. Tidak ada tagihan selama pemakaian masih di dalam kuota gratis.

## Aturan wajib

1. Data inti tidak disimpan di KV; stok, bon, kas, dan penjualan wajib di D1.
2. Penjualan, pengurangan stok, dan pencatatan bon harus tersimpan sekaligus atau gagal sekaligus. Gunakan transaksi batch D1; jangan memecahnya menjadi query terpisah.
3. D1 punya batas 10 GB per database dan memproses query di satu database secara bergantian. Laporan berat, ekspor, dan impor dijalankan lewat antrean atau tabel ringkasan. Jika satu toko tumbuh sangat besar, database toko itu dipindahkan ke PostgreSQL di luar Cloudflare.
4. Lampiran disimpan di R2, bukan di database; aksesnya privat melalui tautan sementara.
5. Backup tidak hanya mengandalkan Cloudflare. Time Travel untuk kesalahan harian; ekspor database ke R2 untuk arsip lebih dari 7 hari; salinan terenkripsi berkala ke penyimpanan milik sendiri; uji restore di staging.
6. Migrasi struktur database harus otomatis dan tercatat per toko, diuji lebih dulu.
7. Verifikasi akun memakai aplikasi authenticator atau aktivasi manual selama paket gratis. Email ke alamat umum belum dapat dikirim bebas.
8. Akun production dan staging dipisah. Staging tidak boleh berisi data toko asli.
9. Data D1 tidak dijamin tersimpan di Indonesia. Petunjuk lokasi Cloudflare hanya tingkat Asia-Pasifik.

## Kapan naik ke paket berbayar

Rekomendasi: aktifkan **Workers Paid US$5 per bulan** segera setelah ada toko nyata pertama yang mulai memakai aplikasi, tidak perlu menunggu batas 9 toko. Pemicu lain:

- Jumlah toko pilot mencapai 9 atau database berikutnya dibutuhkan.
- Batas CPU 10 ms mulai menghambat impor atau laporan.
- Email ke alamat pelanggan diperlukan.
- Pemulihan data lebih dari 7 hari dibutuhkan.
- Batas permintaan, baris tertulis, atau penyimpanan gratis terlampaui.

Paket berbayar menaikkan kuota menjadi antara lain 10 juta permintaan per bulan, CPU hingga 30 detik secara bawaan, 100.000 database D1, Time Travel 30 hari, dan 3.000 email keluar per bulan. Peningkatan dilakukan di akun yang sama.

## Perkiraan biaya tahap awal

- Development dan demo: Rp0 per bulan.
- Setelah toko nyata pertama: sekitar US$5–25 per bulan untuk pemakaian awal, ditambah domain bila dibeli.
- Domain belum diperlukan; alamat sementara memakai `workers.dev`.
