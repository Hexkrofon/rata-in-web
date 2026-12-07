# Rata.in — Pelaporan & Pemantauan Kerusakan Jalan

**Rata.in** adalah aplikasi web untuk pelaporan kerusakan jalan oleh warga dan pemantauan tindak lanjut oleh pengelola. Cakupan layanan pengembangan saat ini berfokus pada **Batam**. Aplikasi menggabungkan alur unggah foto, pemilihan titik lokasi, analisis kerusakan melalui API **YOLO11s ONNX**, peta interaktif, pelacakan status, serta dashboard admin.

> **Status proyek:** dalam pengembangan. Integrasi API AI dan alur end-to-end perlu diuji pada environment masing-masing sebelum deployment publik. Jangan menggunakan sistem sebagai keputusan inspeksi/perbaikan jalan tanpa verifikasi petugas.

## Fitur

### Warga

- Registrasi, login, logout, serta profil berisi nama, email, dan riwayat laporan akun.
- **Ingat Saya:** sesi login disimpan di `localStorage` hingga maksimal 30 hari; tanpa opsi ini, token disimpan di `sessionStorage` sehingga hilang saat sesi tab berakhir. Backend memberi masa berlaku maksimum 1 hari untuk sesi tanpa Ingat Saya.
- **Ingat Email:** alamat email login terakhir disimpan di `localStorage` dan ditampilkan kembali pada kolom email.
- **Pengisian password otomatis:** kolom login memakai atribut autocomplete standar (`username` dan `current-password`) agar browser/password manager dapat menawarkan penyimpanan dan pengisian password. Rata.in tidak menyimpan password login dalam bentuk teks biasa di browser.
- Pelaporan melalui **unggah foto → pilih lokasi Batam → analisis AI → konfirmasi dan kirim**.
- Deteksi jenis dan tingkat kerusakan dari foto menggunakan API AI; menampilkan bounding box, confidence, prioritas, dan rekomendasi jika tersedia.
- Melihat perkembangan laporan: **Laporan Dikirim → Diverifikasi → Proses Perbaikan → Selesai**.
- Peta sebaran laporan aktif dengan marker berdasarkan tingkat keparahan (**Berat: merah, Sedang: oranye, Ringan: hijau**). Marker laporan yang selesai tidak ditampilkan; datanya tetap tersimpan.

### Admin

- Login akun ber-role `admin` dan pengalihan ke `/admin`.
- Dashboard statistik dan daftar laporan dari database; filter, pencarian, detail, ekspor CSV, serta pembaruan status penanganan.

### Backend dan keamanan

- REST API Node.js dan database SQLite; autentikasi berbasis opaque bearer token serta password hashing `scrypt`.
- Query SQL berparameter, verifikasi role pada endpoint admin, pembatasan request/login/registrasi, serta cooldown pengiriman laporan.
- Validasi koordinat area layanan Batam pada backend memakai **bounding box** (bukan batas administratif/polygon resmi).
- Validasi dasar foto dan URL gambar bertanda tangan yang memiliki masa berlaku.

> **Batasan saat ini:** Hasil `damage` dan `severity` dari AI dapat ikut tersimpan bersama laporan, tetapi seluruh bounding box, confidence, dan priority score belum disimpan permanen dalam SQLite. Reset password menggunakan OTP email dan memerlukan konfigurasi SMTP; Google Sign-In memerlukan konfigurasi Client ID dan pengujian pada origin yang didaftarkan. Foto dikirim ke layanan AI eksternal saat dianalisis, sehingga perlu perhatian pada privasi dan persetujuan pengguna.

## Teknologi

| Bagian | Teknologi |
| --- | --- |
| Frontend | React 19, Vite 8, Tailwind CSS 4, React Router |
| Peta | Leaflet, React Leaflet, OpenStreetMap |
| Backend | Node.js (`node:http`, `node:sqlite`, `node:crypto`) |
| Database | SQLite (file lokal, dibuat otomatis) |
| AI | YOLO11s ONNX melalui API tim AI |

## Prasyarat

- **Node.js 22.13+** (atau versi lebih baru yang mendukung `node:sqlite` yang digunakan backend).
- npm.
- Koneksi internet untuk tiles peta dan analisis AI eksternal.

Cek versi:

```bash
node -v
npm -v
```

## Instalasi dan menjalankan secara lokal

```bash
git clone https://github.com/NBFiidly/rata-in-web.git
cd rata-in-web
npm install
```

Salin `.env.example` menjadi `.env`, lalu isi `VITE_GOOGLE_CLIENT_ID` dan `GOOGLE_CLIENT_ID` dengan Google OAuth Web Client ID yang sama. Isi konfigurasi SMTP bila ingin mengaktifkan reset password melalui email. File `.env` tidak boleh di-commit.

```bash
cp .env.example .env
```

Jalankan **dua terminal** dari direktori proyek:

**Terminal 1 — Backend**

```bash
npm run server
```

Backend berjalan secara default di `http://localhost:3001`. Untuk pemeriksaan cepat buka `http://localhost:3001/api/health`. Endpoint `/` pada backend tidak digunakan sebagai halaman web.

**Terminal 2 — Frontend**

```bash
npm run dev
```

Buka `http://localhost:5173`. Pada development, Vite meneruskan request `/api` dan `/uploads` ke backend lokal.

### Konfigurasi opsional

Backend membaca environment variable berikut:

| Variabel | Default | Fungsi |
| --- | --- | --- |
| `PORT` | `3001` | Port API Node.js |
| `FRONTEND_ORIGIN` | `http://localhost:5173` | Origin frontend yang diizinkan |
| `DATA_DIR` | `server/data` | Direktori database dan unggahan |
| `VITE_RATAIN_AI_URL` | `https://rataindeploy.onrender.com` | Base URL API deteksi AI (Vite) |
| `VITE_GOOGLE_CLIENT_ID` | — | Google OAuth Web Client ID untuk tombol Sign-In (publik) |
| `GOOGLE_CLIENT_ID` | — | Client ID yang sama, dibaca backend untuk verifikasi token |

Contoh untuk environment Vite (opsional, **jangan commit `.env.local`**):

```dotenv
VITE_RATAIN_AI_URL=https://rataindeploy.onrender.com
```

Jangan simpan password, token privat, atau kunci layanan pada variabel berawalan `VITE_`, karena nilainya dibundel ke frontend. `VITE_GOOGLE_CLIENT_ID` adalah pengecualian yang memang merupakan identifier publik, bukan client secret.

Untuk Google Sign-In, buat OAuth Client ID bertipe Web application di Google Cloud Console dan daftarkan origin frontend lokal serta domain HTTPS produksi pada Authorized JavaScript origins. Set `VITE_GOOGLE_CLIENT_ID` saat build frontend dan `GOOGLE_CLIENT_ID` pada backend dengan nilai yang sama. `npm run server` membaca file `.env` secara otomatis pada Node.js 22.13+.

## Akun admin (hanya untuk pengembangan)

1. Buat akun melalui halaman `/register`.
2. Hentikan backend sementara dan tutup editor database jika sedang membuka transaksi.
3. Ubah role menggunakan script lokal:

```bash
node server/make-admin.js admin@ratain.in
```

4. Jalankan ulang `npm run server`, kemudian login menggunakan akun tadi. Akun dengan role `admin` dapat mengakses `/admin`.

**Catatan:** Script perubahan role adalah fasilitas pengembangan lokal. Lindungi akses terminal dan database pada server produksi. Jangan menaruh akun/password demo di repositori.

## Halaman aplikasi

| Rute | Keterangan |
| --- | --- |
| `/` | Beranda |
| `/register` | Registrasi |
| `/login` | Login |
| `/report` | Pelaporan kerusakan jalan |
| `/status` | Riwayat dan status laporan warga |
| `/peta` | Peta kerusakan jalan |
| `/admin` | Dashboard pengelola (memerlukan role admin) |
| `/forgot-password` | Pemulihan akun menggunakan OTP email dan penggantian password |

## Endpoint backend utama

| Metode | Endpoint | Keterangan |
| --- | --- | --- |
| GET | `/api/health` | Status server |
| POST | `/api/auth/register` | Registrasi akun |
| POST | `/api/auth/login` | Login |
| GET | `/api/auth/me` | Data akun saat ini (login) |
| POST | `/api/auth/logout` | Logout |
| POST | `/api/reports` | Buat laporan (login, cooldown berlaku) |
| GET | `/api/reports` | Daftar laporan sesuai hak akses |
| GET | `/api/reports/:id` | Detail laporan |
| PATCH | `/api/reports/:id` | Update status oleh admin |
| GET | `/api/map` | Data lokasi laporan untuk peta |
| GET | `/api/admin/stats` | Statistik dashboard admin |

Endpoint terproteksi menggunakan header `Authorization: Bearer <token>`. Foto laporan dikirim ke backend sesuai kontrak aplikasi (data URL/base64 pada JSON untuk versi ini). Untuk rincian API lihat `server/index.js`.

### API AI

- Base URL: `https://rataindeploy.onrender.com`
- Dokumentasi: https://rataindeploy.onrender.com/docs
- Health check: `GET /health`
- Deteksi: `POST /v1/detect` dengan `multipart/form-data` field **`file`**.
- Parameter default: `conf=0.35`, `iou=0.45`, `agnostic_nms=true`.
- Jenis kerusakan sesuai kontrak API mencakup *Pothole*, *Alligator Cracking*, *Lateral Cracking*, dan *Longitudinal Cracking* dalam kategori Ringan, Sedang, Berat.
- Jangan set header `Content-Type` multipart secara manual; browser akan mengisi boundary-nya.

Saat API tidak tersedia atau tidak mendeteksi kerusakan, frontend tidak boleh membuat hasil klasifikasi palsu. Perhatikan bahwa layanan eksternal dapat memiliki latensi atau ketersediaan yang berubah.

## Struktur folder ringkas

```text
rata-in-web/
├── public/                       # aset publik
├── src/
│   ├── components/               # komponen layout dan autentikasi
│   ├── features/report/          # upload, lokasi, analisis AI, konfirmasi
│   ├── lib/
│   │   ├── api.js                 # client API backend lokal
│   │   └── ratainAI.js            # client API YOLO11s
│   ├── pages/                     # halaman warga, peta, admin
│   └── App.jsx
├── server/
│   ├── index.js                   # API Node.js
│   ├── make-admin.js              # utilitas admin lokal
│   └── data/                      # SQLite, uploads, signing key (DIABAIKAN Git)
├── package.json
├── package-lock.json
├── vite.config.js
└── .gitignore
```

## Database dan perlindungan data

Saat backend pertama dijalankan, SQLite membuat database lokal di `server/data/ratain.sqlite` (atau direktori sesuai `DATA_DIR`). Folder yang sama dapat menyimpan upload, file `-wal`/`-shm`, dan kunci penandatanganan URL gambar.

**Jangan commit** `server/data/`, file SQLite, foto pengguna, `.env*` berisi rahasia, maupun token. Gitignore yang disertakan mengabaikan data runtime tersebut tetapi tetap menyertakan source code, `package-lock.json`, dan aset proyek.

Jika file sensitif **sudah terlanjur dilacak Git**, menambah `.gitignore` saja tidak menghapusnya dari indeks atau riwayat commit. Hentikan tracking lalu tinjau riwayat dan rotasi rahasia yang sempat terungkap:

```bash
git rm -r --cached --ignore-unmatch server/data
```

Lakukan backup database sebelum mengubah skema, menghapus laporan, atau memperbarui backend.

## Pengujian sederhana

```bash
npm run lint
npm run build
```

Uji manual: registrasi/login, role admin, unggah foto dan hasil AI, lokasi di dalam/luar batas Batam, kirim laporan, cooldown 60 detik, riwayat akun, filter peta, hilangnya marker saat status Selesai, dan statistik admin.

## Catatan keamanan & deployment

- Rate limiting, validasi input, password hashing, dan prepared statement membantu, tetapi **bukan jaminan bebas serangan**. Lakukan audit XSS, CSRF bila menggunakan cookie, pengujian upload, dan pentest sebelum produksi.
- Batam saat ini dibatasi dengan **kotak koordinat** (`0.92..1.25` lintang dan `103.72..104.32` bujur), **bukan polygon batas administrasi resmi**.
- URL foto bertanda tangan berlaku terbatas tetapi tetap dapat dibagikan selama aktif; evaluasi privasi lokasi dan foto pengguna.
- Gunakan HTTPS, konfigurasi CORS/origin yang tepat, backup terjadwal, monitoring, dan penyimpanan data persisten. SQLite lokal cocok untuk pengembangan/satu instance, bukan deployment multi-instance tanpa arsitektur tambahan.
- Simpan data produksi dan kunci privat di luar repository. Perbarui dependensi secara rutin.

## Kontribusi

Issue dan pull request dapat diajukan melalui repository [NBFiidly/rata-in-web](https://github.com/NBFiidly/rata-in-web). Jelaskan perubahan, langkah pengujian, dan jangan sertakan database/berkas pribadi saat melaporkan bug.

## Lisensi

Belum ada berkas `LICENSE` yang diverifikasi pada versi proyek ini. Hak penggunaan dan redistribusi mengikuti ketentuan pemilik repository sampai lisensi resmi ditambahkan.


## Login, Ingat Saya, dan pengisian otomatis

- Email login terakhir disimpan pada key `ratain_last_email` di `localStorage`, sehingga dapat ditampilkan kembali pada kolom email setelah tab/browser ditutup.
- Jika **Ingat Saya** dicentang, token disimpan pada `localStorage` dan masa berlaku sesi backend maksimal 30 hari.
- Jika **Ingat Saya** tidak dicentang, token disimpan pada `sessionStorage` sehingga tidak dipertahankan setelah sesi tab berakhir; masa berlaku backend untuk token ini maksimal 1 hari sebagai batas tambahan.
- Form login menggunakan `autocomplete="username"` untuk email dan `autocomplete="current-password"` untuk password. Browser/password manager yang mendukung dapat menawarkan penyimpanan dan pengisian password. Password tidak disimpan sebagai teks biasa oleh aplikasi di `localStorage` atau `sessionStorage`.
- Logout menghapus token sesi dari kedua storage, tetapi tidak menghapus email login terakhir.

## OTP Lupa Password

Fitur reset password mengirim OTP **4 digit** ke email pengguna.

- Masa berlaku OTP: **10 menit**, diverifikasi oleh backend.
- Maksimal percobaan verifikasi: **5 kali** untuk setiap kode. Setelah batas tercapai, kode dihapus dan pengguna perlu meminta kode baru.
- Batas permintaan OTP: maksimal **3 permintaan per 15 menit per alamat email** dan **10 permintaan per 15 menit per IP**. Implementasi saat ini tidak menerapkan jeda terpisah 60 detik.
- OTP disimpan dalam bentuk hash di SQLite, bukan sebagai kode asli.
- Setelah password berhasil diubah, OTP dihapus dan seluruh sesi aktif milik akun tersebut dihapus sehingga pengguna perlu login kembali.
- Respons permintaan OTP dibuat generik agar tidak mengungkap apakah suatu alamat email terdaftar.

### Konfigurasi email

Salin `.env.example` menjadi `.env`, lalu isi `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, dan `SMTP_FROM`. Contoh untuk Gmail:

```dotenv
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=alamatgmail@gmail.com
SMTP_PASS=GOOGLE_APP_PASSWORD
SMTP_FROM=Rata.in <alamatgmail@gmail.com>
```

Untuk Gmail, aktifkan Verifikasi 2 Langkah dan buat **App Password** khusus Rata.in. Gunakan App Password, bukan password login Gmail biasa. Jangan commit atau membagikan file `.env`; simpan kredensial SMTP hanya di environment backend.
