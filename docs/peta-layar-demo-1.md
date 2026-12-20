# Peta Layar dan Alur — Demo Pertama

> Catatan: untuk keputusan akun, login, hak akses, dan hubungan tenant–toko, acuan terbaru adalah [Design Freeze v1.0](design-freeze-v1.md). Bagian di dokumen ini yang bertentangan sudah digantikan.

Dokumen ini menjelaskan layar yang dibangun pada demo pertama. Acuan fungsi ada di [rancangan produk](rancangan-produk.md), sedangkan keputusan teknis ada di [rancangan teknis](rancangan-teknis-demo-1.md).

## Prinsip tampilan

- Bahasa Indonesia, istilah yang biasa dipakai toko bangunan.
- Desktop lebih diutamakan untuk kasir dan pemilik; tata letak tetap dapat dipakai di tablet.
- Uang selalu tampil format Rupiah, misalnya `Rp1.250.000`.
- Aksi utama jelas: satu tombol utama per bagian, warna tegas untuk Simpan/Bayar.
- Tidak ada hapus data transaksi. Aksi berisiko memakai konfirmasi dan alasan.
- Setiap daftar punya keadaan kosong yang menjelaskan langkah berikutnya.
- Pesan kesalahan memakai bahasa manusia, bukan kode teknis. Contoh: “Stok semen habis di Cabang Utama. Kurangi jumlah atau pilih cabang lain.”
- Tidak ada data toko lain yang tampil di layar mana pun.

## Peta navigasi

```text
Aplikasi
|-- /platform/login                         [P1] Login pemilik aplikasi
|-- /platform                               [P2] Dashboard lintas toko
|    |-- /platform/tenants/new              [P3] Tambah toko langganan
|    `-- /platform/tenants/:id              [P4] Detail toko / mode bantuan (baca)
|
|-- /t/:slug/login                          [T1] Login pengguna toko
`-- /t/:slug                                 [T2] Dashboard pemilik toko
     |-- /t/:slug/pos                         [T3] Kasir
     |    `-- /t/:slug/sales/:id              [T4] Nota / cetak
     |-- /t/:slug/products                    [T5] Barang
     |-- /t/:slug/customers                   [T6] Pelanggan toko
     |-- /t/:slug/branches-users              [T7] Cabang dan pengguna
     |-- /t/:slug/stock                       [T8] Stok
     |-- /t/:slug/receivables                 [T9] Piutang dan pembayaran
     `-- /t/:slug/reports                     [T10] Laporan
```

## Alur utama

### Alur A — Pemilik aplikasi menambah toko

```text
P1 Login pemilik aplikasi
  -> P2 Dashboard lintas toko
  -> P3 Tambah toko: nama toko, kode toko, nama pemilik, email, kata sandi awal
  -> sistem memilih database toko kosong dan membuat akun pemilik toko
  -> P4 Detail toko menampilkan ringkasan dan status
```

Hasil: pemilik toko dapat login di `/t/{slug}/login`. Kode toko unik, huruf kecil, tanpa spasi.

### Alur B — Pemilik toko menyiapkan tokonya

```text
T1 Login -> T2 Dashboard
  -> T7 Cabang dan pengguna: buat cabang, buat akun kasir, tetapkan cabang
  -> T5 Barang: buat barang dan harga
  -> T6 Pelanggan: buat pelanggan
  -> T8 Stok: isi stok awal per cabang
  -> T2 Dashboard siap dipakai
```

### Alur C — Kasir melayani penjualan tunai

```text
T1 Login kasir -> T3 Kasir
  -> pilih cabang
  -> cari/pilih barang, isi jumlah
  -> sistem menghitung subtotal
  -> pilih Tunai, isi uang diterima
  -> Kembalian tampil
  -> Simpan Penjualan
  -> sistem menyimpan nota + mengurangi stok secara atomik
  -> T4 Nota tampil, dapat dicetak
```

### Alur D — Kasir melayani penjualan bon

```text
T3 Kasir -> pilih pelanggan (wajib)
  -> pilih Bon
  -> isi DP bila ada dan tanggal jatuh tempo
  -> sisa bon tampil otomatis
  -> Simpan Penjualan
  -> stok berkurang dan piutang tercatat
  -> T4 Nota tampil dengan sisa dan jatuh tempo
```

### Alur E — Penerimaan pembayaran bon

```text
T2 Dashboard / T9 Piutang
  -> pilih bon yang belum lunas
  -> Catat Pembayaran
  -> isi nominal, metode Tunai/Transfer, catatan
  -> sistem menolak nominal kosong, nol, negatif, atau melebihi sisa
  -> simpan -> sisa dan status bon diperbarui
```

### Alur F — Pemilik aplikasi membuka mode bantuan

```text
P2 Dashboard lintas toko -> P4 Detail toko
  -> pilih "Buka ringkasan toko (mode bantuan)"
  -> sistem mencatat akses
  -> ringkasan baca saja tampil
```

Pada demo, mode bantuan tidak dapat mengubah data toko.

---

## Daftar layar

### P1 — Login Pemilik Aplikasi

- **Tujuan:** masuk ke area pengelolaan platform.
- **Isi:** judul aplikasi, email, kata sandi, tombol Masuk, tautan ke login toko.
- **Akses:** publik.
- **Hasil berhasil:** P2.
- **Gagal:** pesan “Email atau kata sandi tidak sesuai.” tanpa membocorkan mana yang salah.

### P2 — Dashboard Lintas Toko

- **Tujuan:** melihat semua toko langganan dan keadaannya.
- **Isi utama:**
  - Kartu ringkasan: jumlah toko aktif, toko ditangguhkan, total toko.
  - Tabel toko: nama, kode toko, status, pemilik, tanggal dibuat, aksi.
  - Tombol utama **Tambah Toko**.
- **Aksi:** buka detail toko, ubah status aktif/ditangguhkan dengan konfirmasi.
- **Akses:** pemilik aplikasi.
- **Keadaan kosong:** “Belum ada toko. Tambahkan toko pertama untuk mulai.”

### P3 — Tambah Toko Langganan

- **Tujuan:** membuat tenant baru beserta akun pemiliknya dalam satu langkah.
- **Isi:** nama toko, kode toko, nama pemilik, email pemilik, kata sandi awal, konfirmasi kata sandi.
- **Validasi:** kode toko unik, huruf kecil/angka/tanda hubung, email valid, kata sandi minimum.
- **Aksi:** Simpan Toko; setelah berhasil langsung ke P4.
- **Catatan:** bila seluruh slot database gratis terpakai, tampil pesan bahwa kapasitas pilot tercapai; tidak ada data yang setengah jadi.

### P4 — Detail Toko dan Mode Bantuan

- **Tujuan:** melihat informasi toko dan membuka ringkasan baca-saja untuk bantuan.
- **Isi:** identitas toko, status, pemilik, jumlah cabang/barang/pengguna (bila dapat dihitung aman), tombol **Buka Ringkasan Toko (Mode Bantuan)**, tombol aktifkan/tangguhkan.
- **Mode bantuan:** banner jelas “Mode bantuan — hanya baca”; kartu penjualan hari ini, total piutang, stok menipis, daftar pengguna (tanpa hash sandi). Setiap pembukaan tercatat.
- **Akses:** pemilik aplikasi.

### T1 — Login Pengguna Toko

- **Tujuan:** masuk ke toko tertentu.
- **Isi:** nama/kode toko ditampilkan, email, kata sandi, tombol Masuk, tautan ke login pemilik aplikasi.
- **Validasi:** toko tidak ada/ditangguhkan menampilkan pesan yang aman dan tidak membocorkan data toko lain.
- **Hasil berhasil:** T2 untuk pemilik/admin, T3 untuk kasir; kasir tidak perlu melihat menu pengaturan.

### T2 — Dashboard Pemilik Toko

- **Tujuan:** ringkasan keadaan toko hari ini dan jalan cepat ke pekerjaan.
- **Isi:**
  - Sapaan dan nama toko.
  - Kartu: penjualan hari ini, jumlah transaksi hari ini, total piutang, jumlah barang stok menipis.
  - Tombol cepat: **Kasir**, **Barang**, **Pelanggan**, **Stok**, **Piutang**, **Laporan**.
  - Daftar bon jatuh tempo terdekat/terlambat.
  - Penjualan terakhir.
- **Akses:** pemilik/admin. Kasir memakai T3 sebagai halaman awal.
- **Keadaan kosong:** panduan singkat “Mulai dengan menambah barang dan stok awal.”

### T3 — Kasir (POS)

Tata letak desktop dua kolom; pada layar sempit menjadi bertumpuk.

- **Kolom kiri — pencarian dan barang:**
  - Pilih cabang di bagian atas.
  - Kotak cari nama/kode barang.
  - Daftar barang aktif beserta harga jual sesuai kategori harga pelanggan dan stok tersisa di cabang.
  - Tombol tambah barang ke keranjang.
- **Kolom kanan — keranjang:**
  - Daftar baris: nama barang, satuan jual, jumlah, harga satuan, subtotal, tombol kurang/tambah/hapus baris.
  - Pemilih pelanggan (opsional untuk tunai, wajib untuk bon).
  - Ringkasan subtotal dan total.
  - Pilihan **Tunai** atau **Bon**.
  - Tunai: uang diterima, kembalian.
  - Bon: DP, tanggal jatuh tempo, sisa bon, peringatan bila melebihi batas bon pelanggan.
  - Tombol utama **Simpan Penjualan**; dinonaktifkan ketika keranjang kosong atau data belum lengkap.
- **Validasi tampil di dekat kolom bermasalah:** stok tidak cukup, jumlah nol, tunai kurang, pelanggan belum dipilih untuk bon, jatuh tempo wajib.
- **Saat menyimpan:** tombol dinonaktifkan sementara dan permintaan memakai kunci idempotensi. Bila berhasil, buka T4. Bila gagal, keranjang tetap ada dan pesan jelas tampil.
- **Akses:** owner/admin/kasir pada cabang yang ditugaskan.
- **Data harga:** memakai harga eceran untuk pelanggan eceran/default, harga grosir untuk pelanggan grosir, harga proyek untuk pelanggan proyek bila diisi; jika kosong jatuh ke harga eceran. Harga dikirim server dan ditampilkan dari server, bukan dihitung di browser.

### T4 — Nota / Cetak

- **Tujuan:** bukti penjualan yang dapat dicetak dan rujukan pembayaran bon.
- **Isi:** nama toko, cabang, nomor nota, tanggal/waktu lokal, kasir, pelanggan bila ada, baris barang, jumlah, harga, subtotal, total, jenis transaksi, jumlah dibayar/DP, sisa, jatuh tempo bila bon, status lunas/belum lunas.
- **Aksi:** Kembali ke Kasir, Cetak (CSS cetak ramah kertas 80 mm; A4 juga dapat).
- **Akses:** pengguna toko yang berhak. Kasir hanya untuk nota cabangnya.

### T5 — Barang

- **Tujuan:** mengelola daftar barang dan harga.
- **Daftar:** pencarian, kolom kode, nama, kategori, satuan jual, harga eceran, stok minimum, status aktif. Aksi Tambah Barang dan Ubah.
- **Form barang:**
  - Nama, kode opsional (otomatis bila kosong), kategori opsional.
  - Satuan dasar stok (contoh kg, pcs, m3).
  - Satuan jual (contoh sak, biji, batang).
  - Konversi: 1 satuan jual = berapa satuan dasar.
  - Harga eceran (wajib), harga grosir, harga proyek.
  - Stok minimum (boleh 0).
  - Aktif/nonaktif.
- **Catatan:** perubahan harga tidak menghapus harga pada nota lama karena nota menyimpan snapshot. Perubahan harga dicatat di audit log.
- **Akses:** owner/admin. Kasir hanya melihat daftar melalui T3.

### T6 — Pelanggan Toko

- **Tujuan:** mengelola pelanggan yang boleh berbon.
- **Daftar:** nama, telepon, alamat singkat, kategori harga, batas bon, tempo, status. Pencarian.
- **Form:** nama (wajib), telepon, alamat, kategori harga (eceran/grosir/proyek), batas bon Rupiah (0 berarti tanpa batas khusus), tempo hari (default 14), catatan.
- **Akses:** owner/admin. Kasir memilih pelanggan dari data ini di T3.

### T7 — Cabang dan Pengguna

- **Tujuan:** mengatur cabang dan akun pegawai.
- **Bagian Cabang:** daftar nama, kode, alamat, telepon, status. Tambah/Ubah. Tidak ada hapus bila sudah dipakai transaksi.
- **Bagian Pengguna:** daftar nama, email, peran, cabang yang ditugaskan, status aktif. Tambah/Ubah; atur kata sandi baru.
- **Peran:** Pemilik Toko, Admin, Kasir. Pemilik tidak dapat menonaktifkan dirinya sendiri atau menghapus pemilik terakhir.
- **Akses:** owner/admin. Admin tidak dapat menaikkan perannya sendiri atau menonaktifkan pemilik.

### T8 — Stok

- **Tujuan:** melihat saldo stok nyata per cabang dan mencatat stok awal.
- **Isi:**
  - Pilih cabang.
  - Tabel: barang, satuan dasar, stok saat ini, stok minimum, status menipis.
  - Tombol **Catat Stok Awal** untuk owner/admin.
- **Form stok awal:** pilih cabang, pilih barang, jumlah dalam satuan jual atau satuan dasar (tampilan mengonversi ke satuan dasar), catatan wajib. Stok awal dicatat sebagai mutasi `opening`; tidak boleh ada stok minus. Bila stok barang di cabang sudah pernah tercatat, stok awal tidak dapat ditimpa dari layar ini.
- **Akses lihat:** owner/admin/kasir (cabangnya). Stok awal: owner/admin.

### T9 — Piutang dan Pembayaran

- **Tujuan:** memantau bon belum lunas dan mencatat pembayaran.
- **Ringkasan atas:** total piutang, jumlah bon belum lunas, jumlah yang lewat jatuh tempo.
- **Daftar:** nomor nota, pelanggan, tanggal, jatuh tempo, total, sudah dibayar, sisa, status (Belum jatuh tempo / Jatuh tempo hari ini / Terlambat / Lunas). Pencarian pelanggan/nomor nota. Filter sederhana: semua/belum lunas/terlambat.
- **Aksi:** Catat Pembayaran pada baris belum lunas.
- **Dialog pembayaran:** ringkasan bon, sisa saat ini, nominal (wajib > 0 dan ≤ sisa), metode Tunai/Transfer, catatan opsional. Tombol Simpan Pembayaran. Setelah berhasil, daftar diperbarui dan pembayaran tampil di riwayat bon.
- **Akses:** owner/admin/kasir untuk cabangnya.
- **Keadaan kosong:** “Belum ada piutang. Penjualan bon akan tampil di sini.”

### T10 — Laporan

- **Tujuan:** laporan sederhana yang dapat diperiksa pemilik.
- **Tab/tabel:**
  - **Ringkasan:** penjualan hari ini, jumlah transaksi, total piutang, stok menipis.
  - **Penjualan:** daftar nota (nomor, waktu, cabang, kasir, pelanggan, jenis, total, status). Bisa dibuka ke T4.
  - **Stok:** saldo per cabang.
  - **Piutang:** daftar bon beserta umur/ jatuh tempo dan sisa.
- **Filter demo:** cabang dan tanggal lokal hari ini; tanpa ekspor pada demo pertama.
- **Akses:** owner/admin. Kasir hanya melihat ringkasan penjualannya sendiri melalui T3/T4 bila diperlukan.

---

## Matriks hak akses layar

| Layar | Pemilik aplikasi | Pemilik/Admin toko | Kasir |
|---|---:|---:|---:|
| P1–P4 | Ya | — | — |
| T1–T2 | — | Ya | Tidak (diarahkan ke T3) |
| T3 Kasir | — | Ya | Ya, cabangnya |
| T4 Nota | Mode bantuan baca | Ya | Nota cabangnya |
| T5 Barang | Mode bantuan baca | Ya | Lihat via kasir |
| T6 Pelanggan | Mode bantuan baca | Ya | Pilih di kasir |
| T7 Cabang & Pengguna | Mode bantuan baca | Ya | — |
| T8 Stok | Mode bantuan baca | Ya | Lihat cabangnya |
| T9 Piutang | Mode bantuan baca | Ya | Ya, cabangnya |
| T10 Laporan | Mode bantuan baca | Ya | Terbatas |

## Keadaan kosong dan pesan penting

- Toko baru belum punya barang: arahkan pemilik ke **Barang**.
- Belum ada cabang: tambah cabang dahulu sebelum kasir dapat dipakai.
- Belum ada stok: tampilkan stok 0 dan larang penjualan melebihi stok.
- Keranjang kosong: tombol Simpan Penjualan tidak aktif.
- Stok kurang: jelaskan sisa stok di cabang terpilih.
- Bon melebihi batas: tampilkan peringatan di layar; demo belum memblokir.
- Gagal jaringan: data tidak dianggap tersimpan; tombol dapat dicoba lagi dengan kunci idempotensi yang sama.
- Toko ditangguhkan: pengguna toko melihat halaman pemberitahuan dan tidak dapat membuka data.

## Rencana uji asap manual

1. Login pemilik aplikasi, buat toko A dan toko B, lihat keduanya di dashboard.
2. Login pemilik toko A, buat dua cabang, satu kasir, lima barang, dua pelanggan, isi stok awal.
3. Login kasir toko A, buat penjualan tunai; pastikan kembalian, nota, stok berkurang, laporan bertambah.
4. Buat penjualan bon dengan DP; pastikan sisa dan jatuh tempo benar.
5. Catat pembayaran sebagian; coba lebih bayar dan pastikan ditolak; lunasi; status Lunas.
6. Login pemilik toko B; pastikan tidak ada data toko A yang terlihat.
7. Sebagai pemilik aplikasi, tangguhkan toko B; pastikan pengguna toko B tidak dapat masuk.
