# Aturan Modul Final

Status: **acuan aturan bisnis untuk implementasi**
Tanggal: 20 Desember 2026

Dokumen ini melengkapi [Design Freeze v1.0](design-freeze-v1.md), [Rancangan Teknis Final](rancangan-teknis-final.md), dan [Katalog Izin Final](katalog-izin-final.md). Bila ada perbedaan, urutannya: Design Freeze → Rancangan Teknis Final → Katalog Izin → dokumen ini → dokumen lama.

## 1. Aturan umum

- Uang bilangan bulat Rupiah; kuantitas bilangan bulat per seribu; waktu ISO UTC; tanggal bisnis dan tampilan Asia/Jakarta.
- Angka yang tersimpan tidak boleh memakai floating-point untuk uang. Perhitungan baris memakai BigInt lalu disimpan sebagai integer aman.
- Perhitungan baris: `kuantitas × harga satuan`, dibulatkan setengah ke atas ke Rupiah penuh. Kuantitas stok dalam satuan dasar per seribu; konversi memakai faktor berskala 1000.
- Data master yang sudah dipakai transaksi tidak dihapus permanen; cukup dinonaktifkan/diarsipkan. Transaksi dan audit log tidak dapat dihapus oleh akun tenant.
- Setiap dokumen keuangan memakai kunci idempotensi. Nota yang sudah diposting tidak dapat diedit; koreksi memakai retur atau pembatalan nota.
- Semua tindakan mengikuti izin pada profil akun. Tidak ada izin tersembunyi berdasarkan jabatan.

## 2. Tenant, toko, dan pengguna

- Satu akun hanya terdaftar pada satu tenant. Akun platform berada di luar tenant.
- Tenant memiliki banyak toko. Toko memiliki alamat, telepon, dan status aktif/arsip.
- Akun tenant berada di level tenant, memakai satu profil, dan memasuki toko yang diizinkan profilnya.
- Setelah login pengguna masuk `/app`, lalu memilih toko. Pengguna hanya melihat toko yang menjadi lingkup profilnya.
- Penghapusan akun permanen tanpa masa pemulihan; tidak dapat menghapus diri sendiri; tidak dapat mengubah profil sendiri. Akun platform pembuat permanen tidak dapat dihapus.
- Akun yang dinonaktifkan tidak dapat login dan semua sesinya dicabut. Riwayat transaksinya tetap ada.
- Penghapusan tenant hanya dari lapisan platform.

## 3. Katalog, satuan, harga, pelanggan, pemasok

- Katalog barang, kategori, satuan, pelanggan, dan pemasok berlaku untuk seluruh tenant.
- Barang memiliki satu satuan dasar stok dan satu atau lebih satuan jual. Setiap satuan jual memiliki faktor konversi dan harga jual; stok selalu disimpan dalam satuan dasar. Harga beli tidak disimpan di katalog—harga beli dicatat per baris transaksi pembelian dan menjadi dasar harga pokok.
- Barang dapat bertipe **barang** (mengurangi/menambah stok) atau **jasa** (tanpa stok, misalnya ongkos angkut, potong kayu, atau jasa pasang).
- Tidak ada tingkat harga grosir/proyek, harga per toko, atau harga khusus pelanggan. Harga jual satuan jual adalah harga transaksi.
- Kasir dapat memberi diskon nominal manual pada nota bila memiliki izin `store.sales.discount`; diskon tidak boleh melebihi subtotal. Diskon ditentukan manual, tidak ada batas nominal.
- Perubahan harga tidak mengubah nota lama karena nota menyimpan snapshot harga.
- Pelanggan memiliki batas bon, tempo pembayaran, alamat, dan kontak. Batas bon dan piutang dihitung lintas toko dalam tenant.
- Pemasok memiliki kontak dan tempo utang. Data pemasok dipakai bersama tenant.

## 4. Persediaan

- Stok dicatat per barang per toko. Tidak ada stok level tenant.
- Stok awal dicatat sekali per barang per toko oleh akun berizin. Perubahan berikutnya hanya melalui pembelian, penjualan, retur, transfer, opname, atau penyesuaian beralasan.
- Harga pokok memakai rata-rata bergerak per barang per toko. Penerimaan pembelian memperbarui rata-rata; penjualan dan retur mengurangi/menambah sesuai harga pokok saat dokumen.
- Stok tidak boleh minus secara default. Penjualan dengan stok kurang hanya dapat dilakukan dengan izin `store.stock.allow_negative`, wajib beralasan, dan tercatat sebagai peringatan di kartu stok/audit.
- Transfer antar-toko: kirim dari toko asal mengurangi stok tersedia dan dicatat sebagai barang dalam perjalanan; penerimaan di toko tujuan menambah stok. Selisih saat penerimaan menjadi penyesuaian beralasan.
- Stok opname membandingkan saldo sistem dengan hasil hitung fisik; selisih diposting sebagai penyesuaian dengan izin dan alasan.
- Kartu stok mencatat seluruh mutasi: waktu, dokumen sumber, jenis, jumlah, saldo sesudah, petugas.
- Setiap barang di setiap toko dapat memiliki stok minimum; bila saldo turun di bawah minimum, muncul notifikasi stok menipis.

## 5. Penjualan dan kasir

- Jenis penjualan: tunai dan bon. Tunai: uang diterima ≥ total; kembalian = diterima − total. Bon: wajib pelanggan dan jatuh tempo; DP ≥ 0 dan ≤ total; sisa = total − DP.
- Tanggal jatuh tempo bon tidak boleh sebelum tanggal bisnis hari ini.
- Batas bon pelanggan dicek terhadap total sisa bon lintas toko ditambah sisa bon baru. Bila melebihi batas, penjualan ditolak kecuali akun memiliki izin `store.sales.credit_override_limit`; alasan tercatat.
- Harga dihitung server. Kasir tidak dapat mengubah harga tanpa izin `store.sales.price_override`. Diskon hanya dengan izin `store.sales.discount`; tidak ada batas nominal.
- Stok dikurangi saat penjualan diposting, sesuai toko transaksi. Pengiriman tidak mengurangi stok lagi.
- Nomor nota unik per toko dengan urutan nomor per periode harian. Kekosongan nomor karena kegagalan diperbolehkan; nomor terpakai tidak dipakai ulang.
- **Pembatalan nota (void):** hanya untuk nota yang salah posting, wajib izin `store.sales.void` dan alasan; seluruh pengaruh stok, piutang, dan kas dibalik; nota tidak dihapus, diberi status batal.
- **Retur penjualan:** wajib izin `store.sales.return`; kuantitas retur per baris tidak boleh melebihi jumlah terjual dikurangi retur sebelumnya. Barang kembali ke stok toko asal kecuali ditandai rusak. Nilai retur memakai harga satuan saat nota. Retur tunai dianggap pengurang kas; untuk bon, nilai retur mengurangi sisa piutang terlebih dahulu. Kelebihan pengembalian dicatat sebagai kewajiban/kredit pelanggan, bukan uang tunai keluar tanpa jejak.
- Metode pembayaran: tunai, transfer bank, QRIS, dan metode lain yang dicatat manual. Tidak ada integrasi payment gateway pada tahap ini.
- Cetak nota: A4 dan 80 mm dari browser. Data nota memuat nama tenant, toko, nomor, waktu, kasir, pelanggan, item, total, pembayaran, sisa, dan jatuh tempo.

## 6. Piutang pelanggan

- Piutang adalah milik tenant dan dapat dibayar di toko mana pun dalam tenant. Pembayaran mencatat toko penerima dan akun kas/bank penerima.
- Pembayaran dapat sebagian atau penuh, dialokasikan ke nota yang dipilih. Kelebihan bayar ditolak pada alur demo pertama.
- Penagihan dapat ditugaskan kepada akun tertentu: catat kunjungan, hasil penagihan, janji bayar, dan tanggal tindak lanjut. Riwayat penagihan melekat pada piutang pelanggan; hak aksesnya diatur izin `store.receivables.collect`.
- Pembatalan pembayaran (bila diperlukan) tidak menghapus riwayat; dicatat sebagai pembalikan dengan izin `store.receivables.payment`.
- Umur piutang dihitung dari tanggal jatuh tempo: belum jatuh tempo, 1–30, 31–60, 61–90, >90 hari. Laporan tersedia per toko dan konsolidasi tenant.
- Pelanggan dengan bon bisa membayar di toko mana pun; laporan toko mencatat penerimaan di toko tempat pembayaran dicatat.

## 7. Pembelian dan utang pemasok

- Pembelian dibuat per toko. Satu dokumen pembelian dapat diterima penuh atau bertahap; stok dan utang pemasok diakui untuk kuantitas yang sudah diterima.
- Harga beli dicatat per baris; biaya tambahan seperti ongkos angkut dapat dimasukkan sebagai komponen harga beli bila diisi. Rata-rata bergerak barang di toko diperbarui saat penerimaan.
- Utang pemasok memiliki jatuh tempo; pembayaran sebagian/penuh dicatat dengan izin `store.payables.pay`. Kelebihan bayar ditolak.
- Retur pembelian mengurangi stok toko dan utang/klaim ke pemasok sesuai kuantitas yang diretur. Barang yang sudah terjual tidak dapat diretur ke pemasok melebihi saldo yang berasal dari pembelian.
- Faktur pajak masukan/e-Faktur tidak diwajibkan pada rilis awal; kolom referensi faktur pajak disiapkan sebagai teks opsional.

## 8. Kas dan shift

- Setiap toko memiliki akun kas/bank yang dapat dipilih saat menerima pembayaran. Akun kas mencatat saldo dan mutasi.
- Shift kasir: buka shift dengan saldo awal; transaksi tunai masuk ke shift aktif; tutup shift menghitung kas sistem, kas fisik, dan selisih. Selisih wajib beralasan dan tercatat.
- Kas masuk/keluar di luar penjualan memakai izin `store.cash.manage`, jenis kategori, dan catatan; tidak boleh menghapus mutasi.
- Transfer bank tidak menambah kas fisik toko; dicatat ke akun bank toko/tenant yang dipilih.

## 9. Pengiriman

- Pengiriman dibuat dari nota penjualan, memuat alamat, kontak penerima, nama pengemudi, kendaraan opsional, dan daftar barang.
- Satu nota dapat dikirim bertahap. Pengiriman sebagian mencatat kuantitas yang dikirim; tidak mengubah stok lagi.
- Status: disiapkan, dalam perjalanan, diterima sebagian, diterima, dibatalkan dengan alasan. Bukti terima (foto/tanda tangan) menjadi fitur lanjutan.
- Pengiriman tidak boleh melebihi kuantitas terjual.

## 10. Laporan dan ekspor

- Laporan toko: penjualan harian, per barang/kategori, kasir, pelanggan, laba kotor (dengan izin `store.profit.view`), stok/kartu stok, pembelian, utang, piutang, kas/shift, retur, audit toko.
- Laporan konsolidasi tenant menggabungkan toko yang diizinkan dalam profil, dapat difilter per toko dan periode.
- Ekspor CSV/Excel/PDF hanya untuk akun dengan izin ekspor. Isi ekspor mengikuti izin dan lingkup toko akun; tidak boleh membocorkan toko lain.

## 11. Data awal, impor, dan pembersihan

- Impor barang, pelanggan, pemasok, stok awal, saldo bon, dan utang awal dari templat Excel/CSV; validasi per baris; tidak ada impor sebagian—satu berkas diproses sebagai satu kesatuan atau dibatalkan dengan laporan baris gagal.
- Ekspor seluruh data tenant tersedia bagi akun berizin.
- Semua data dan audit log dapat dihapus permanen oleh akun pembuat atau akun platform dengan izin pembersihan. Tidak ada masa pemulihan.

## 12. Kunci periode

- Tenant dapat menutup periode pembukuan (misalnya per bulan) dengan izin `tenant.periods.manage`.
- Setelah periode ditutup, transaksi baru, perubahan, pembatalan, retur, atau pembayaran dengan tanggal bisnis di dalam periode itu ditolak.
- Membuka kembali periode hanya dapat dilakukan akun berizin dengan alasan; seluruh tindakan tercatat di audit.
- Tanggal bisnis transaksi mengikuti tanggal toko (Asia/Jakarta) dan tidak boleh berada di periode yang sudah ditutup. Backdate ke periode terbuka hanya dengan izin terkait dan tercatat.

## 13. Lampiran bukti

- Bukti transfer, foto retur, bukti opname, dan dokumen pembelian dapat dilampirkan pada dokumen terkait. Unggah/hapus lampiran mengikuti izin ubah dokumen induknya; lihat mengikuti izin lihat dokumen induknya.
- Berkas disimpan di R2 privat, tenant-isolated, hanya diakses melalui tautan sementara; database menyimpan metadata (nama, jenis, ukuran, pengunggah, waktu).
- Jenis berkas yang diterima: gambar dan PDF dengan batas ukuran wajar (10 MB per berkas). Berkas tidak boleh dapat diakses publik.
- Lampiran mengikuti status dokumentnya dan tidak menjadi pengganti audit log.
- Bukti serah terima pengiriman berupa tanda tangan/foto tetap ditunda sebagai fitur tersendiri.

## 14. Pajak dan pembulatan

- Pengaturan umum tenant/toko mencakup persentase PPN, harga termasuk/eksklusif PPN, dan pembulatan Rupiah. Nilai pajak ditampilkan terpisah pada nota bila diaktifkan.
- Perhitungan pajak mengikuti setelan toko saat transaksi. Fitur e-Faktur dan pelaporan pajak resmi ditunda.

## 15. Notifikasi

- Notifikasi dalam aplikasi: stok menipis, bon jatuh tempo, utang pemasok jatuh tempo, perubahan hak akses, dan aktivitas sensitif.
- Email/WhatsApp pengingat adalah fitur lanjutan; email aktivasi/reset adalah kebutuhan autentikasi yang lebih dahulu.

## 16. Ditunda atau di luar cakupan rilis awal

Kasir offline, konsinyasi, penawaran proyek, barcode, program loyalitas, integrasi akuntansi, e-Faktur, payment gateway, aplikasi mobile khusus, bukti serah terima dengan tanda tangan/foto, dan alur persetujuan berjenjang. Tindakan sensitif pada rilis awal dikendalikan langsung lewat izin dan audit.
