# Rancangan Produk — Baseline Modul

> Catatan: untuk keputusan akun, login, hak akses, dan hubungan tenant–toko, acuan terbaru adalah [Design Freeze v1.0](design-freeze-v1.md); aturan bisnis final ada di [Aturan Modul Final](aturan-modul-final.md) dan [Katalog Izin Final](katalog-izin-final.md). Bagian di dokumen ini yang bertentangan sudah digantikan.

Dokumen ini menjadi acuan fitur aplikasi. Urutan menu dan bentuk tampilan boleh berkembang, tetapi fungsi utama dalam modul-modul ini tidak boleh hilang tanpa keputusan pemilik aplikasi.

## Keputusan dasar

- **Satu usaha toko = satu tenant/langganan.** Satu tenant boleh memiliki beberapa cabang atau gudang.
- **Pemilik aplikasi** dapat melihat seluruh data semua tenant. Perubahan data operasional toko dilakukan melalui mode bantuan yang tercatat: siapa, kapan, toko mana, alasannya, dan apa yang diubah.
- **Data toko tertutup.** Pelanggan toko, pemasok, stok, penjualan, bon, dan laporan hanya milik tenant tersebut.
- **Rilis pertama bekerja online.** Mode kasir offline adalah pengembangan tersendiri setelah inti stabil.
- **Data tidak langsung dihapus saat langganan berakhir.** Toko masuk masa tenggang lalu dapat dibekukan; data tetap tersimpan dan dapat diaktifkan kembali.
- **Tidak ada penghapusan diam-diam.** Koreksi memakai pembatalan, retur, atau penyesuaian resmi yang tercatat.

## A. Modul milik pemilik aplikasi

1. **Langganan dan Toko Langganan** — menambah toko dan akun pemiliknya, paket dan batas pemakaian, status trial/aktif/tenggang/dibekukan, pencatatan pembayaran dan perpanjangan, riwayat langganan. Pembayaran awalnya dicatat manual; payment gateway menyusul.
2. **Dashboard Lintas Toko** — ringkasan jumlah toko aktif, omzet, transaksi, tunggakan langganan, dan masa aktif yang hampir habis. Pemilik dapat membuka toko tertentu untuk pemeriksaan atau bantuan.
3. **Dukungan dan Pengumuman** — pengumuman ke toko tertentu atau semua toko, bantuan reset akun, dan catatan setiap akses bantuan.

## B. Fondasi setiap toko

4. **Profil Toko, Cabang, dan Pengaturan** — identitas toko, alamat, kontak, cabang, gudang, nomor nota, pengaturan jatuh tempo, pembulatan, dan pajak dasar.
5. **Pengguna, Peran, dan Hak Akses** — pemilik toko, admin, kasir, staf gudang, kolektor. Pengguna hanya membuka cabang dan menu sesuai tugasnya. Pemilik toko dapat menambah, menonaktifkan, dan mengatur ulang akun pegawai.
6. **Barang, Satuan, dan Harga** — barang, kategori, satuan, konversi satuan, harga eceran/grosir/proyek, jasa seperti ongkir atau potong kayu, batas stok minimum, serta menonaktifkan barang tanpa menghapus riwayatnya.
7. **Pelanggan Toko dan Pemasok** — data pelanggan toko dengan alamat, kontak, kategori harga, batas bon, dan tempo pembayaran; data pemasok dengan kontak dan tempo utang. Keduanya hanya terlihat di tenant pemilik data.

## C. Modul operasional inti

8. **Persediaan** — stok per cabang/gudang, barang masuk dan keluar, transfer antar cabang, stok opname, barang rusak atau hilang, kartu stok, peringatan stok menipis. Harga pokok memakai rata-rata bergerak per cabang. Setiap perubahan stok berasal dari dokumen yang jelas.
9. **Pembelian** — pembelian ke pemasok, penerimaan barang penuh atau sebagian, harga beli, retur pembelian, utang pemasok, jatuh tempo, dan pembayaran utang.
10. **Penjualan dan Kasir** — pencarian barang cepat, harga sesuai pelanggan, tunai, transfer, bon, DP, cicilan, ongkir, diskon sesuai kewenangan, cetak nota, dan surat jalan dasar. Pembatalan dan retur penjualan melalui persetujuan dan tercatat.
11. **Piutang dan Penagihan** — buku bon per pelanggan toko, jatuh tempo, umur piutang, pembayaran sebagian, peringatan batas bon, penugasan kolektor, catatan kunjungan, janji bayar, dan statement pelanggan.
12. **Kas dan Shift** — akun kas dan bank, buka/tutup kasir, selisih kas lebih/kurang, kas masuk dan keluar di luar penjualan, serta rekap kas harian per cabang.
13. **Pengiriman** — surat jalan, alamat proyek, nama pengemudi, pengiriman sebagian, status pengiriman, dan konfirmasi barang diterima. Foto atau tanda tangan penerima menjadi penguatan tahap berikutnya.

## D. Laporan dan pengendalian

14. **Laporan** — penjualan harian, per barang, kategori, kasir, cabang, dan pelanggan; laba kotor; stok dan kartu stok; pembelian; utang; piutang; arus kas sederhana; aktivitas pengguna. Dapat diekspor ke PDF/Excel.
15. **Notifikasi** — peringatan stok menipis, bon jatuh tempo, utang pemasok jatuh tempo, dan masa langganan hampir habis. Tahap pertama di dalam aplikasi; WhatsApp menyusul.
16. **Koreksi, Pembatalan, dan Jejak Audit** — perubahan penting tercatat: siapa, kapan, cabang mana, data lama, dan data baru. Pembatalan nota, retur, pembatalan pembayaran, perubahan harga, dan penyesuaian stok memerlukan alasan dan hak akses yang sesuai.

## E. Tambahan yang masuk baseline

17. **Data Awal, Migrasi, dan Ekspor** — impor barang, pelanggan toko, pemasok, stok awal, saldo bon lama, dan utang awal dari template Excel; validasi per baris, pratinjau sebelum simpan, laporan baris gagal; ekspor seluruh data toko kapan pun.
18. **Keamanan Akun dan Sesi** — verifikasi dua langkah untuk pemilik aplikasi dan pemilik toko, riwayat login, keluar dari semua perangkat, dan penguncian sementara setelah percobaan login gagal. Pemilik toko dapat mengatur ulang akses pegawai.

Penguatan pada modul yang sudah ada:

- Harga per cabang dan harga khusus per pelanggan, misalnya harga proyek untuk kontraktor tertentu.
- Lampiran bukti: foto bukti transfer, bukti terima pengiriman, dan kondisi barang retur.
- Batas kewenangan dan persetujuan: diskon di atas batas, harga di bawah harga minimum, bon melebihi batas pelanggan, pembatalan nota, dan koreksi stok harus disetujui pihak berwenang.
- Kunci periode: periode yang sudah ditutup tidak dapat diubah tanpa membuka kunci oleh pemilik toko, dengan alasan tercatat.
- Dashboard pemilik toko: penjualan hari ini, kas, bon jatuh tempo, stok menipis, dan pengiriman tertunda.
- Riwayat harga beli terakhir per barang dan pemasok.

## Prioritas pembangunan

- **Tahap 1 — inti lebih dulu:** Modul 1, 2, 4, 5, 6, 7, 8, 9, 10, 12, 14, dan 16. Surat jalan dasar termasuk dalam Modul 10.
- **Tahap 2 — penguatan operasional:** Modul 3, 11, 13, dan 15, termasuk bukti penerimaan barang, penagihan kolektor, dan notifikasi WhatsApp.
- **Tahap 3 — peningkatan lanjutan:** kasir offline, aplikasi bergerak untuk kolektor, barcode, penawaran proyek, konsinyasi, payment gateway, dan integrasi akuntansi.

Di luar baseline untuk sementara: toko online/marketplace, payroll, akuntansi lengkap, program loyalitas, dan e-Faktur.

## Target demo pertama

Demo pertama belum mencakup seluruh baseline. Targetnya:

- Pemilik aplikasi dapat membuat toko langganan dan akun pemiliknya.
- Pemilik toko dapat menambah cabang, pegawai, barang, satuan, harga, dan stok awal.
- Kasir dapat membuat penjualan tunai dan penjualan bon.
- Bon dapat dibayar sebagian; sisa dan jatuh tempo terlihat.
- Stok berkurang otomatis sesuai cabang.
- Laporan penjualan, stok, dan piutang sederhana tersedia.
- Toko kedua tidak dapat melihat data toko pertama.
