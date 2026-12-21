# toko

Aplikasi pengelolaan **toko bangunan** multi-tenant. Repo: <https://github.com/denimulyawan/toko>.

Status: implementasi bertahap di branch `feat/final-v1`. `main` masih menyimpan demo lokal lama sampai implementasi final lulus dan digabung.

## Yang sudah diimplementasikan

- Login tunggal berbasis email + kata sandi; aktivasi akun dan reset kata sandi lewat tautan email; sesi terpusat; penangguhan tenant mencabut sesi.
- Akun pembuat permanen, area platform: daftar/buat/detail/tangguh/aktifkan/hapus tenant.
- Pengelolaan profil dan akun platform: profil izin platform, akun platform lain dengan aktivasi email, nonaktif/aktifkan, hapus permanen; akun pembuat permanen tidak dapat diubah/dihapus.
- Mode platform: pemilik aplikasi atau akun platform berizin dapat masuk ke data tenant (lihat/ubah) dengan audit aktor platform.
- Ruang Manajemen Tenant: multi-toko, profil izin bebas (izin per tindakan + lingkup toko), akun tenant dengan aturan subset izin.
- Katalog: barang stok/jasa, multi-satuan jual, harga jual per satuan; pelanggan; pemasok. Harga beli dicatat per transaksi pembelian. Diskon penjualan diisi manual per nota.
- Ruang Toko: stok per toko (stok awal dan penyesuaian), kasir/penjualan tunai dan bon, nota, serta piutang dan pembayaran sebagian/penuh; idempotensi dan nomor nota.
- Pembelian per toko: pesanan, penerimaan bertahap, harga pokok rata-rata bergerak, utang pemasok, dan pembayaran sebagian/penuh.
- Retur penjualan tunai dan bon: kuantitas per baris dibatasi jumlah terjual dikurangi retur sebelumnya, nilai memakai harga saat nota, barang rusak bisa ditandai tidak kembali ke stok, retur bon mengurangi sisa piutang lalu kelebihannya menjadi kredit pelanggan, dan harga pokok rata-rata diperbarui.
- Pembatalan nota (void) beralasan: nota tetap tersimpan berstatus batal, stok kembali; dicatat juga nilai pembayaran yang perlu dikembalikan. Nota yang sudah diretur tidak dapat di-void.
- Retur pembelian: dibatasi barang yang diterima dan belum diretur, dicek terhadap stok tersedia, mengurangi stok dan utang pemasok; kelebihannya menjadi kredit pemasok.
- Stok opname: menghitung selisih saldo sistem dengan hitung fisik, memposting penyesuaian beralasan dengan idempotensi.
- Laporan toko: ringkasan penjualan per periode (nota, subtotal, diskon, total bersih, tunai/bon), penjualan per hari, barang terlaris, total piutang tenant, total utang pemasok toko, dan barang stok menipis.
- Kas & shift kasir: akun Kas Toko/Bank Toko otomatis, buka/tutup shift dengan kas fisik dan selisih beralasan, kas masuk/keluar manual, mutasi kas, serta integrasi penjualan tunai, pembayaran tunai/non-tunai, pembayaran utang, retur tunai, dan void.
- Transfer stok antar-toko: kirim mengurangi stok asal dan tercatat dalam perjalanan; penerimaan menambah stok tujuan sesuai jumlah fisik, harga pokok terbawa, selisih wajib beralasan.
- Pengiriman dari nota penjualan: penerima, alamat, telepon, pengemudi, kendaraan, catatan; status Disiapkan → Dalam perjalanan → Diterima sebagian → Diterima, atau Dibatalkan beralasan. Pengiriman bertahap tidak mengubah stok lagi dan tidak boleh melebihi sisa barang yang dapat dikirim.
- Kunci periode tenant (YYYY-MM): tutup bulan untuk menolak transaksi operasional baru pada bulan itu; buka kembali wajib beralasan dan tercatat di audit.
- Tampilan sengaja minimal (teks, kolom, tombol, tabel hitam-putih).

## Rancangan

- [Design Freeze v1.0 — Akun, Hak Akses, dan Multi-Toko](docs/design-freeze-v1.md)
- [Rancangan Teknis Final](docs/rancangan-teknis-final.md)
- [Aturan Modul Final](docs/aturan-modul-final.md)
- [Katalog Izin Final](docs/katalog-izin-final.md)
- [Rancangan hosting Cloudflare dan checklist persiapan](docs/rancangan-hosting.md)

## Menjalankan lokal

```powershell
npm install
Copy-Item .dev.vars.example .dev.vars   # isi BOOTSTRAP_TOKEN dengan token acak panjang
npm run db:migrate:local
npm run build
npm run dev:api                          # http://127.0.0.1:8787
```

Database lokal memakai D1 lokal di `.wrangler/state/v3/d1`. Email pada tahap lokal masuk ke `email_outbox` di PLATFORM_DB (tautan aktivasi/reset dapat diambil dari sana saat pengujian).

## Pengujian

```powershell
npm run typecheck
npm test
npm run test:foundation     # butuh database kosong dan server lokal
npm run test:e2e:final      # butuh database kosong, server lokal, dan Edge/Chrome
```

Skrip fondasi dan E2E membuat tenant baru, jadi jalankan pada database kosong—bukan database demo yang sudah berisi data pengguna.

## Berikutnya

1. Google OAuth (menunggu alamat deploy untuk callback), email produksi, deploy Cloudflare Free.
2. Impor/ekspor, Google OAuth, email produksi, deploy Cloudflare, dan fitur lanjutan lain di dokumen final. Semua fitur dibuka untuk semua tenant; paket harga belum dipikirkan.

Domain milik pemilik aplikasi tidak dicatat di repository. Petunjuk record DNS dan URL callback Google diberikan saat deploy.
