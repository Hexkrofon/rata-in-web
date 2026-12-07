# Backend Rata.in (Node.js + SQLite)

Backend tanpa dependensi NPM tambahan, menggunakan `node:http`, `node:crypto`, dan `node:sqlite` (Node.js **22.13+** atau 24+). Basis data disimpan di `server/data/ratain.sqlite` secara otomatis. Jalankan dari root proyek:

```bash
npm run server
# di terminal kedua
npm run dev
```

Buat akun pertama melalui aplikasi atau `POST /api/auth/register`. Untuk menjadikannya admin di **lingkungan pengembangan saja**, hentikan server lalu jalankan:

```bash
node server/make-admin.js admin@example.com
```

Kunjungi `http://localhost:3001/api/health` untuk cek API. Frontend menggunakan Vite proxy `/api` dan `/uploads` ke port 3001.

## API

| Metode | Rute | Keterangan |
|---|---|---|
| POST | `/api/auth/register` | `{name,email,password}` |
| POST | `/api/auth/login` | `{email,password}` -> `{token,user}` |
| POST | `/api/auth/google` | `{credential}` (Google ID token) -> setup password untuk akun Google baru/belum setup, atau `{token,user}` untuk akun yang sudah setup |\n| POST | `/api/auth/google/complete-setup` | `{setupToken,password}` -> simpan password dan buat sesi login pertama |
| POST | `/api/auth/password-reset/request` | `{email}` -> kirim kode OTP 4 digit |
| POST | `/api/auth/password-reset/verify` | `{email,otp}` -> validasi OTP |
| POST | `/api/auth/password-reset/complete` | `{email,otp,password}` -> ubah password |
| GET | `/api/auth/me` | Token pengguna |
| POST | `/api/auth/logout` | Token pengguna |
| POST | `/api/reports` | Token; `{street,region,latitude,longitude,damage,severity,note,image}` (`image` dalam format data URL base64) |
| GET | `/api/reports?page=1&limit=20&status=&severity=&search=` | Daftar laporan milik user (semua untuk admin) |
| GET | `/api/reports/:id` | Detail dan riwayat status |
| PATCH | `/api/reports/:id` | Admin; `{status,team,admin_note}` |
| GET | `/api/map` | Titik laporan publik tanpa data identitas |
| GET | `/api/admin/stats` | Statistik (admin) |
| GET | `/uploads/:nama` | File gambar tersimpan |
| GET | `/api/health` | Health check |

Semua endpoint yang membutuhkan token memakai header `Authorization: Bearer TOKEN`. Batas foto 6 MB, mendukung JPEG/PNG/WebP. Status: `Laporan Dikirim` -> `Analisis AI` -> `Diverifikasi` -> `Proses Perbaikan` -> `Selesai`.

## Konfigurasi email reset password

Atur environment variable SMTP pada proses backend sebelum menjalankan `npm run server`:

```dotenv
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_USER=akun-email@example.com
SMTP_PASS=password-aplikasi
SMTP_FROM=Rata.in <akun-email@example.com>
GOOGLE_CLIENT_ID=client-id-aplikasi-google.apps.googleusercontent.com
```

`SMTP_FROM` bersifat opsional dan secara default memakai `SMTP_USER`. Port 465 menggunakan koneksi TLS. Kode OTP disimpan dalam bentuk hash, kedaluwarsa setelah 10 menit, dibatasi maksimal 5 percobaan per kode, dan endpoint permintaan kode memiliki pembatasan laju.

## Google Sign-In

Buat OAuth Client ID bertipe **Web application** di Google Cloud Console. Tambahkan origin frontend lokal dan produksi ke **Authorized JavaScript origins** (contoh `http://localhost:5173` dan domain HTTPS produksi). Tidak perlu menaruh client secret di frontend atau backend untuk alur Google Identity Services ini.

Gunakan Client ID yang sama pada dua environment variable:
- `GOOGLE_CLIENT_ID` pada proses backend untuk memverifikasi tanda tangan ID token menggunakan public keys Google (JWKS).
- `VITE_GOOGLE_CLIENT_ID` pada environment build frontend untuk memuat tombol Google Identity Services. Nilai ini memang bersifat publik.

Backend hanya menerima token dengan audience yang cocok, issuer Google yang valid, token belum kedaluwarsa, dan `email_verified=true`. Pengguna baru dibuat dengan role `warga`. Saat pertama kali masuk melalui Google, pengguna harus membuat password Rata.in satu kali. Setelah password tersimpan, login Google berikutnya langsung membuat sesi. Penanda `google_password_set` ditambahkan melalui migrasi; akun Google lama yang belum memiliki penanda akan diminta membuat password pada login Google berikutnya. Akun lokal yang sudah memakai email yang sama tidak ditautkan otomatis; pengguna harus masuk dengan metode lama terlebih dahulu. Jangan pernah memberi role admin berdasarkan alamat email Google.

## Batasan dan langkah lanjutan

- **AI image classification belum diimplementasikan**: analisis frontend saat ini simulasi, pengguna meninjau hasil sebelum mengirim; backend menyimpan klasifikasi yang dikirim. Integrasikan model vision sungguhan sebelum menyebut hasil AI akurat.
- Google Sign-In sudah memiliki alur frontend/backend, tetapi tetap memerlukan Client ID Google Cloud dan pengujian pada origin lokal/produksi.
- SQLite dan penyimpanan foto lokal cocok untuk demo/satu server. Untuk deployment multi-instance gunakan database dan object storage terkelola; tambah rate limiting, HTTPS, audit, backup, monitoring, dan pengujian keamanan.
- Set `FRONTEND_ORIGIN` pada backend bila origin frontend bukan `http://localhost:5173` dan `PORT` bila port bukan 3001.
- Jangan commit isi `server/data` atau kredensial produksi.
