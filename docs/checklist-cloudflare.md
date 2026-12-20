# Checklist Persiapan Cloudflare

Akun Cloudflare sudah dimiliki. Tahap sekarang tidak perlu membeli atau mengaktifkan layanan berbayar.

## Yang perlu dilakukan pemilik akun

1. **Pastikan paket Workers masih Free.** Jangan mengaktifkan Workers Paid terlebih dahulu.
2. **Aktifkan verifikasi dua langkah (2FA)** pada akun Cloudflare.
3. **Jangan membeli domain dulu.** Alamat sementara akan memakai `workers.dev`.
4. **Jangan membuat database atau resource secara manual dulu.** Pembuatan resource akan dilakukan bersama saat mulai deployment agar penamaan dan pemisahannya rapi.
5. **R2 belum wajib sekarang.** R2 dibutuhkan untuk lampiran/backup; aktivasi dapat meminta metode pembayaran. Kita tunda sampai fitur lampiran mulai dikerjakan.
6. **Saat diperlukan nanti, login ke Cloudflare dilakukan lewat browser di perangkat sendiri** (Wrangler OAuth). Jangan mengirim kata sandi, kode OTP, atau Global API Key ke chat atau ke repository.
7. **Staging** nanti memakai akun Cloudflare gratis terpisah. Untuk sekarang belum perlu dibuat.

## Yang tidak perlu

- Tidak perlu akun Vercel.
- Tidak perlu membeli VPS/server.
- Tidak perlu membeli domain.
- Tidak perlu mengaktifkan paket berbayar.
- Tidak perlu membuat API token global; bila token diperlukan, gunakan token terbatas dengan izin seminimal mungkin.

## Yang disiapkan saat mulai deployment

- Nama Worker untuk alamat sementara `nama.workers.dev`.
- Waktu singkat untuk login Cloudflare lewat browser.
- Data contoh toko bangunan bila sudah tersedia.

## Status

- [x] Akun Cloudflare tersedia
- [ ] Paket Workers Free dikonfirmasi
- [ ] 2FA aktif
- [ ] Login browser untuk Wrangler
- [ ] Deployment pertama
- [ ] Akun staging terpisah
