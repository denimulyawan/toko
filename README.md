# toko

Rancangan dan pengembangan aplikasi pengelolaan **toko bangunan** untuk banyak toko langganan.

- **Pemilik aplikasi:** Deni Mulyawan
- **Repository:** <https://github.com/denimulyawan/toko>
- **Status:** tahap perancangan teknis; kode aplikasi belum dibuat
- **Hosting tahap development:** Cloudflare Free
- **Tanggal keputusan awal:** 20 Desember 2026

## Ringkasan produk

Aplikasi ini adalah sistem pengelolaan toko bangunan multi-tenant. Setiap toko langganan memiliki data sendiri yang tertutup dari toko lain. Pemilik aplikasi dapat melihat seluruh toko, sedangkan operasi toko dijalankan oleh pengguna masing-masing toko.

- Satu usaha toko = satu tenant/langganan.
- Satu tenant dapat memiliki beberapa cabang atau gudang.
- Data pelanggan toko, pemasok, stok, penjualan, bon, dan laporan hanya milik tenant tersebut.
- Pemilik aplikasi memegang akses lintas tenant; akses bantuan ke data toko dicatat.
- Fokus produk: toko bangunan terlebih dahulu.

## Dokumen

- [Rancangan produk dan baseline modul](docs/rancangan-produk.md)
- [Rancangan hosting Cloudflare](docs/rancangan-hosting.md)
- [Checklist persiapan akun Cloudflare](docs/checklist-cloudflare.md)

## Keputusan hosting

Tahap development dan demo menggunakan **Cloudflare Free** dengan target biaya Rp0 per bulan.

- Satu database D1 kecil untuk data platform.
- Satu database D1 untuk setiap toko.
- Alamat sementara memakai `workers.dev`; domain belum dibeli.
- Vercel tidak digunakan.
- Kode disimpan dalam satu repository GitHub privat.

Kebutuhan database ideal untuk **N toko** adalah **N + 1 database**. Paket gratis Cloudflare membatasi 10 database D1 per akun, sehingga cukup untuk 1 database platform ditambah maksimal 9 toko pilot. Untuk toko nyata pertama, rekomendasi paket adalah Workers Paid US$5 per bulan, tidak perlu menunggu mencapai 9 toko.

## Langkah berikutnya

1. Menyusun rancangan teknis: pilihan teknologi, pembagian database, aturan transaksi, hak akses, dan pengujian isolasi tenant.
2. Memetakan layar untuk demo pertama.
3. Menetapkan lingkup demo pertama sebelum mulai menulis kode aplikasi.
