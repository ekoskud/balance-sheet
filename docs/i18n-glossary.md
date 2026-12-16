# NyuciYuk Suite i18n glossary (English → Indonesian)

Shared by every app in the suite (hub, Balance Sheet, Kartu Kredit, Garasi). Keep this file identical in all repos.

## Conventions

- Languages: `en` (default) and `id`. Never auto-detected. The choice lives in `localStorage["suite-lang"]` (`en` / `id`),
  shared by every app on the same origin and synced across tabs (`storage` event). `<html lang>` follows it.
- Core: `public/i18n.js` (byte-identical in every app) exposes `I18N.t(key, vars)`, `I18N.srv(msg)`, `I18N.lang`,
  `I18N.locale` (`en-US` / `id-ID`), `I18N.onChange(fn)`, `I18N.add(dicts, serverRules)`. App strings live in `public/strings.js`.
- Toggle: `<button class="iconbtn lang-btn" data-lang-toggle>` right after the theme toggle (sidebar tools, `.auth-tools`,
  mobile top bar). Text is the current code, `EN` / `ID`; `title` / `aria-label` = `t('lang.label')` ("Language" / "Bahasa").
- Plurals: `{ one: '{count} account', other: '{count} accounts' }`. Indonesian never inflects: give only `other`
  (`'{count} rekening'`).
- Dates and month names follow the language (`Intl` with `I18N.locale`). Money formatting does not change with the language.
- Tone (id): standard but friendly, like a good Indonesian fintech app. Address the user as **Anda** (not "kamu"),
  short imperative verbs on buttons ("Simpan", "Tambah kartu"), sentence case, no exclamation marks.
  Keep established loanwords/brand terms: PIN, CSV, PDF, e-wallet, paylater, dashboard. The suite name
  "NyuciYuk Suite" is never translated.
- Server error messages stay English in the API (backward compatible); clients map known messages with `I18N.srv()`.
- Theme follows the same model: `localStorage["suite-theme"]` (`system` / `light` / `dark`), shared by every app on the
  same origin and synced across tabs. Vanilla apps use `public/theme.js` (byte-identical, loaded in `<head>`), which also
  copies an old per-app theme key over once.
- Settings page: section titles and row labels in sentence case; language names in the Language row are endonyms and
  are never translated (`English`, `Bahasa Indonesia`).

## Navigation & shell

| English | Indonesian |
|---|---|
| Dashboard (hub link) | Dasbor |
| Overview | Ringkasan |
| Settings | Pengaturan |
| Language | Bahasa |
| English / Bahasa Indonesia (language names) | English / Bahasa Indonesia (never translated) |
| Theme | Tema |
| System / Light / Dark | Sistem / Terang / Gelap |
| Theme: Dark. Switch to light | Tema: Gelap. Ganti ke terang |
| Lock | Kunci |
| Lock and sign out | Kunci dan keluar |
| Lock now | Kunci sekarang |
| About | Tentang |
| Danger zone | Zona berbahaya |
| Sign in | Masuk |
| Sign out | Keluar |
| Sign out others | Keluarkan perangkat lain |
| Other devices | Perangkat lain |
| Pages | Halaman |
| Close | Tutup |
| Loading | Memuat |
| Something went wrong | Terjadi kesalahan |
| Try again | Coba lagi |
| A new version is available. | Versi baru sudah tersedia. |
| Update (load the new version) | Perbarui |
| Not now | Nanti saja |
| This app needs JavaScript to run. | Aplikasi ini memerlukan JavaScript. |
| Your data stays on your own server. | Data Anda tetap di server Anda sendiri. |
| Private · Self-hosted | Privat · Self-hosted |
| Good morning / afternoon / evening | Selamat pagi / siang / malam (afternoon until 15:00 = siang, then sore until 18:00) |

## PIN & security

| English | Indonesian |
|---|---|
| PIN | PIN |
| Unlock | Buka |
| Welcome back | Selamat datang kembali |
| Enter your 6-digit PIN to unlock. | Masukkan 6 digit PIN untuk membuka. |
| Create your PIN | Buat PIN Anda |
| Choose your PIN | Pilih PIN Anda |
| Choose a 6-digit PIN to protect your data. | Pilih 6 digit PIN untuk melindungi data Anda. |
| New PIN / Confirm PIN / Current PIN | PIN baru / Konfirmasi PIN / PIN saat ini |
| Confirm new PIN | Konfirmasi PIN baru |
| Old password | Kata sandi lama |
| Save PIN | Simpan PIN |
| Change PIN | Ubah PIN |
| Incorrect PIN / Wrong PIN | PIN salah |
| PINs do not match | PIN tidak cocok |
| Use a PIN of exactly 6 digits. | Gunakan PIN tepat 6 digit. |
| Security | Keamanan |
| Auto-lock | Kunci otomatis |
| Off | Mati |
| Your session ended. Sign in again to continue. | Sesi Anda berakhir. Masuk lagi untuk melanjutkan. |
| Too many attempts. Try again in a few minutes. | Terlalu banyak percobaan. Coba lagi dalam beberapa menit. |

## Actions

| English | Indonesian |
|---|---|
| Save | Simpan |
| Save changes | Simpan perubahan |
| Cancel | Batal |
| Delete | Hapus |
| Confirm delete | Ya, hapus |
| Edit | Ubah |
| Add | Tambah |
| Add account / card / asset | Tambah rekening / kartu / aset |
| New … | … baru (e.g. "Kartu baru") |
| Remove | Hapus |
| Search | Cari |
| Clear search | Hapus pencarian |
| Clear (selection / filter) | Bersihkan |
| Done | Selesai |
| Actions | Aksi |
| Sort | Urutkan |
| Filter | Filter |
| View all | Lihat semua |
| Export | Ekspor |
| Download | Unduh |
| Backup | Cadangan |
| Download backup | Unduh cadangan |
| Restore | Pulihkan |
| Restore from backup | Pulihkan dari cadangan |
| Replace everything | Ganti semuanya |
| This cannot be undone. | Tindakan ini tidak bisa dibatalkan. |
| Load sample data | Muat data contoh |
| Show amounts / Hide amounts | Tampilkan nominal / Sembunyikan nominal |
| … added / updated / deleted | … ditambahkan / diperbarui / dihapus |
| … saved | … disimpan |

## Data & money

| English | Indonesian |
|---|---|
| Total | Total |
| Amount | Jumlah |
| Balance | Saldo |
| Date | Tanggal |
| Description | Keterangan |
| Note | Catatan |
| Optional | Opsional |
| Type | Jenis |
| Category | Kategori |
| Label | Label |
| Status | Status |
| Name | Nama |
| Currency | Mata uang |
| Base currency | Mata uang dasar |
| Exchange rate | Kurs |
| Net worth | Kekayaan bersih |
| Account (bank) | Rekening |
| Bank or wallet | Bank atau e-wallet |
| Asset | Aset |
| Debt | Utang |
| Lender | Pemberi pinjaman |
| Interest | Bunga |
| Last updated | Terakhir diperbarui |
| Updated today / yesterday / N days ago | Diperbarui hari ini / kemarin / N hari lalu |
| Entry / entries | entri |
| Record(s) | data |
| No … yet | Belum ada … |
| Nothing matches "x". | Tidak ada yang cocok dengan "x". |
| All | Semua |
| Other | Lainnya |
| Card (credit card) | Kartu |
| Transaction | Transaksi |
| Statement | Tagihan |
| Billing | Tagihan |
| Due date | Jatuh tempo |
| Due soon / Due today | Segera jatuh tempo / Jatuh tempo hari ini |
| Overdue | Lewat jatuh tempo |
| Paid | Lunas |
| Minimum payment | Pembayaran minimum |
| Payment | Pembayaran |
| Purchase | Pembelian |
| Refund | Refund |
| Fee/Interest | Biaya/Bunga |
| Remaining / Still owed | Sisa / Masih terutang |
| Credit limit | Limit kredit |
| Spent this month | Pengeluaran bulan ini |
| Page / Next page / Previous page | Halaman / Halaman berikutnya / Halaman sebelumnya |
| Rows per page | Baris per halaman |
| Rows | Baris |
| Statement closing day | Tanggal cetak tagihan |
| Annual fee | Iuran tahunan |
| Issuer | Penerbit |
| Utilization | Pemakaian |
| Upcoming | Mendatang |
| Min paid | Min. dibayar |
| Outstanding | Belum dibayar |
| Cash & bank | Kas & bank |
| You own / You owe | Milik Anda / Utang Anda |
| Acquired date | Tanggal perolehan |
| Estimated value | Perkiraan nilai |
| Amount owed | Jumlah utang |
| Savings / Checking / Time deposit / Cash | Tabungan / Giro / Deposito / Tunai |
| Mortgage / Car loan / Personal loan / Pay later | KPR / Kredit kendaraan / Pinjaman pribadi / Paylater |
| Stored on this device only. | Hanya disimpan di perangkat ini. |
| Appearance | Tampilan |
| Data & backup | Data & cadangan |
| Hide amounts | Sembunyikan nominal |
| e.g. … | mis. … |
