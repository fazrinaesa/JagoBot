# Product Requirements Document (PRD)
# JagoBot — Platform Chatbot AI untuk UMKM Indonesia

**Versi Dokumen:** 1.0  
**Tanggal:** 27 Juli 2026  
**Status:** Draft  
**Dibuat oleh:** Tim Pengembang JagoBot  

---

## 1. Ringkasan Eksekutif

### 1.1 Latar Belakang

Usaha Mikro, Kecil, dan Menengah (UMKM) di Indonesia menghadapi tantangan besar dalam memberikan layanan pelanggan yang responsif. Keterbatasan sumber daya manusia dan biaya operasional yang tinggi membuat banyak UMKM tidak mampu menyediakan layanan tanya jawab pelanggan secara 24 jam. Akibatnya, banyak pertanyaan pelanggan terlambat direspons, yang berpotensi mengurangi konversi penjualan dan kepuasan pelanggan.

### 1.2 Solusi

**JagoBot** adalah platform Software-as-a-Service (SaaS) berbasis kecerdasan buatan (AI) yang memungkinkan pemilik UMKM untuk membuat, melatih, dan mengaktifkan chatbot berbasis AI secara mandiri tanpa keahlian teknis. JagoBot menggunakan pendekatan **Retrieval-Augmented Generation (RAG)** yang dikombinasikan dengan model bahasa besar (LLM) Gemini dari Google untuk menghasilkan respons yang akurat dan kontekstual berdasarkan data milik bisnis pengguna.

### 1.3 Tujuan Produk

- Menurunkan biaya operasional layanan pelanggan UMKM.
- Menyediakan respons otomatis 24/7 tanpa intervensi manusia.
- Memudahkan UMKM mengadopsi teknologi AI tanpa keahlian teknis.
- Mendukung integrasi ke platform yang sudah ada (Website, WhatsApp).

---

## 2. Identifikasi Pengguna (User Personas)

### 2.1 Persona Utama: Pemilik/Admin UMKM

| Atribut | Detail |
|---|---|
| **Nama Persona** | Pemilik Toko / Admin Bot |
| **Deskripsi** | Pelaku UMKM (toko online, warung, jasa, salon, dll.) yang ingin mengotomatisasi layanan pertanyaan pelanggan |
| **Keahlian Teknis** | Rendah hingga menengah — terbiasa dengan smartphone & media sosial, tapi tidak familiar dengan koding |
| **Kebutuhan Utama** | Bisa melatih bot dengan data toko sendiri tanpa perlu coding; bot bisa menjawab pertanyaan produk, harga, dan jadwal secara otomatis |
| **Pain Point** | Sering kehabisan waktu merespons chat pelanggan; kehilangan pelanggan karena respons terlambat |
| **Tujuan** | Meningkatkan penjualan dan kepuasan pelanggan tanpa menambah karyawan |

### 2.2 Persona Sekunder: Pelanggan Akhir (End User)

| Atribut | Detail |
|---|---|
| **Nama Persona** | Pelanggan Toko |
| **Deskripsi** | Konsumen yang berinteraksi dengan chatbot JagoBot melalui widget website atau WhatsApp milik UMKM |
| **Kebutuhan** | Mendapatkan jawaban cepat atas pertanyaan produk, harga, ketersediaan, dan jam operasional |

---

## 3. Ruang Lingkup Produk

### 3.1 Fitur yang Termasuk dalam Scope (In-Scope)

| No | Modul | Deskripsi Singkat |
|---|---|---|
| 1 | Autentikasi | Register, Login, Forgot Password, Reset Password |
| 2 | Manajemen Project (Bot) | Buat, pilih, dan kelola beberapa project chatbot |
| 3 | Knowledge Base | Input data teks manual dan upload dokumen (PDF) sebagai basis pengetahuan bot |
| 4 | Profil Bot & Kepribadian | Konfigurasi nama, instruksi khusus, dan gaya bahasa bot |
| 5 | Chatbot Playground | Uji coba interaksi langsung dengan bot sebelum dipublikasikan |
| 6 | Integrasi | Embed widget chat ke website via snippet `<script>`, koneksi WhatsApp Business API |
| 7 | Analitik | Dashboard statistik percakapan, total interaksi, dan performa bot |
| 8 | Profil Pengguna | Kelola data profil akun (nama toko, kontak, foto avatar) |
| 9 | Notifikasi | Pusat notifikasi aktivitas sistem |

### 3.2 Fitur yang Tidak Termasuk dalam Scope (Out-of-Scope)

- Integrasi dengan platform Telegram dan Discord (direncanakan untuk versi berikutnya).
- Fitur multi-admin / kolaborasi tim dalam satu akun.
- Pembayaran dan manajemen langganan (billing) secara otomatis.
- Dukungan bahasa selain Bahasa Indonesia dan Bahasa Inggris.

---

## 4. Spesifikasi Fungsional (Functional Requirements)

### FR-01: Autentikasi Pengguna

**Deskripsi:** Sistem harus menyediakan mekanisme autentikasi yang aman untuk mengakses semua fitur aplikasi.

| ID | Requirement |
|---|---|
| FR-01.1 | Pengguna dapat mendaftar akun baru dengan mengisi nama toko, email, dan password. |
| FR-01.2 | Sistem memvalidasi keunikan email saat pendaftaran dan menampilkan pesan error jika sudah terdaftar. |
| FR-01.3 | Pengguna dapat login menggunakan email dan password yang terdaftar. |
| FR-01.4 | Sistem menolak login dengan kredensial yang salah dan menampilkan pesan error yang informatif. |
| FR-01.5 | Pengguna dapat meminta link reset password melalui email. |
| FR-01.6 | Sistem mengirimkan link reset password ke email terdaftar dan menampilkan pesan generik untuk melindungi privasi. |
| FR-01.7 | Pengguna dapat mengatur password baru melalui halaman reset password yang diakses via link email. |
| FR-01.8 | Pengguna dapat logout dari sesi aktif, yang akan menghapus token autentikasi dari penyimpanan lokal. |

---

### FR-02: Manajemen Project (Bot)

**Deskripsi:** Setiap pengguna dapat membuat dan mengelola beberapa project bot independen.

| ID | Requirement |
|---|---|
| FR-02.1 | Pengguna dapat membuat project bot baru dengan memasukkan nama project. |
| FR-02.2 | Daftar semua project milik pengguna ditampilkan di halaman Dashboard. |
| FR-02.3 | Pengguna dapat berpindah antar project melalui dropdown selector di navbar. |
| FR-02.4 | Semua data (Knowledge Base, Profil Bot, Analitik) terisolasi per project. |
| FR-02.5 | Dashboard menampilkan ringkasan data project aktif (jumlah percakapan, knowledge base, dll.). |

---

### FR-03: Knowledge Base (Basis Pengetahuan Bot)

**Deskripsi:** Pengguna dapat menginput dan mengelola sumber pengetahuan yang akan digunakan bot untuk menjawab pertanyaan pelanggan.

| ID | Requirement |
|---|---|
| FR-03.1 | Pengguna dapat menambahkan sumber pengetahuan berupa teks manual (judul + isi konten). |
| FR-03.2 | Pengguna dapat mengunggah dokumen dalam format PDF sebagai sumber pengetahuan. |
| FR-03.3 | Sistem memproses sumber pengetahuan yang diunggah melalui pipeline AI embedding (chunking + vectorization) menggunakan Google Gemini Embedding API. |
| FR-03.4 | Status pemrosesan setiap sumber pengetahuan ditampilkan kepada pengguna (`processing` → `ready`). |
| FR-03.5 | Pengguna dapat menghapus sumber pengetahuan yang sudah ada. |
| FR-03.6 | Pengguna dapat memperbarui isi sumber pengetahuan yang sudah ada, yang akan memicu proses re-embedding. |
| FR-03.7 | Sistem menyimpan chunks dokumen beserta vector embedding-nya di database (PostgreSQL dengan ekstensi pgvector). |

---

### FR-04: Profil Bot & Kepribadian

**Deskripsi:** Pengguna dapat mengkustomisasi identitas dan perilaku bot agar sesuai dengan karakter bisnis mereka.

| ID | Requirement |
|---|---|
| FR-04.1 | Pengguna dapat mengubah nama bot yang akan ditampilkan kepada pelanggan. |
| FR-04.2 | Pengguna dapat menulis instruksi khusus (system prompt) untuk mengarahkan perilaku dan batasan bot. |
| FR-04.3 | Pengguna dapat memilih gaya bahasa (personality) bot dari pilihan yang tersedia (mis: Ramah, Formal, Ceria). |
| FR-04.4 | Perubahan pada profil bot langsung diterapkan pada respons bot berikutnya tanpa perlu proses training ulang. |

---

### FR-05: Chatbot Playground

**Deskripsi:** Menyediakan antarmuka percakapan untuk menguji bot sebelum dipublikasikan ke pelanggan nyata.

| ID | Requirement |
|---|---|
| FR-05.1 | Pengguna dapat mengirimkan pesan teks ke bot melalui antarmuka playground. |
| FR-05.2 | Bot merespons menggunakan konteks dari Knowledge Base yang sudah dilatih melalui proses RAG (Retrieval-Augmented Generation). |
| FR-05.3 | Bot menolak menjawab pertanyaan yang berada di luar konteks Knowledge Base sesuai instruksi yang ditetapkan. |
| FR-05.4 | Riwayat percakapan dalam playground ditampilkan secara berurutan dalam format bubble chat. |
| FR-05.5 | Waktu respons bot ditampilkan atau dicatat untuk keperluan pemantauan performa. |

---

### FR-06: Integrasi

**Deskripsi:** Pengguna dapat mengintegrasikan bot ke platform eksternal untuk melayani pelanggan nyata.

| ID | Requirement |
|---|---|
| FR-06.1 | Sistem menyediakan snippet kode HTML (`<script>`) yang unik per bot untuk dipasang di website klien. |
| FR-06.2 | Pengguna dapat menyalin snippet kode tersebut ke clipboard melalui tombol "Salin Kode". |
| FR-06.3 | Widget chat dapat diakses oleh pengunjung website eksternal via endpoint API publik (`/api/public`). |
| FR-06.4 | Halaman Integrasi menampilkan status koneksi WhatsApp Business API (terhubung/belum terhubung). |
| FR-06.5 | Fitur integrasi Telegram dan Discord tersedia sebagai placeholder untuk pengembangan masa depan. |

---

### FR-07: Analitik

**Deskripsi:** Menyediakan data statistik untuk memantau performa dan penggunaan bot.

| ID | Requirement |
|---|---|
| FR-07.1 | Dashboard analitik menampilkan total jumlah percakapan yang ditangani bot. |
| FR-07.2 | Data percakapan divisualisasikan dalam bentuk grafik (bar chart) berdasarkan rentang waktu. |
| FR-07.3 | Sistem mencatat setiap interaksi chat log, termasuk pesan pengguna, respons AI, platform, dan waktu respons. |
| FR-07.4 | Data analitik hanya menampilkan data untuk project bot yang sedang aktif dipilih. |

---

### FR-08: Profil Pengguna

**Deskripsi:** Pengguna dapat mengelola informasi profil akun mereka.

| ID | Requirement |
|---|---|
| FR-08.1 | Pengguna dapat mengubah nama toko, nama lengkap, nomor WhatsApp, dan alamat pada halaman profil. |
| FR-08.2 | Pengguna dapat mengunggah foto avatar profil. |
| FR-08.3 | Perubahan nama/inisial pada profil langsung tercermin di komponen navbar tanpa perlu reload halaman penuh. |

---

## 5. Spesifikasi Non-Fungsional (Non-Functional Requirements)

| ID | Kategori | Requirement |
|---|---|---|
| NFR-01 | **Performa** | Waktu respons AI chatbot tidak melebihi 10 detik dalam kondisi jaringan normal. |
| NFR-02 | **Ketersediaan** | Backend API tersedia minimal 99% uptime saat masa pengujian. |
| NFR-03 | **Keamanan** | Password pengguna disimpan dalam bentuk hash (bcrypt). Token autentikasi menggunakan JWT. |
| NFR-04 | **Keamanan** | API backend yang membutuhkan autentikasi dilindungi oleh middleware verifikasi JWT. |
| NFR-05 | **Skalabilitas** | Sistem menggunakan arsitektur cloud (Supabase/PostgreSQL + Vercel) yang dapat diskalakan sesuai kebutuhan. |
| NFR-06 | **Reliabilitas** | Sistem memiliki mekanisme retry otomatis (max 3 kali) saat terjadi rate limiting dari Gemini API (error 429). |
| NFR-07 | **Kompatibilitas** | Antarmuka frontend kompatibel dengan browser modern (Chrome, Firefox, Edge, Safari versi terbaru). |
| NFR-08 | **Usability** | Antarmuka harus bisa dioperasikan oleh pengguna tanpa latar belakang teknis berdasarkan hasil uji coba pengguna. |
| NFR-09 | **Maintainability** | Konfigurasi URL API backend terpusat melalui environment variable (`VITE_API_URL`). |

---

## 6. Arsitektur Sistem

### 6.1 Gambaran Umum Arsitektur

```
[Browser Pengguna / Widget Klien]
         │
         ▼
[Frontend: React + Vite + TypeScript]
 - Routing: React Router DOM
 - State: React Hooks (useState, useEffect)
 - UI Library: Tailwind CSS + Lucide Icons
 - Animation: Motion/React
 - Chart: Recharts
         │  (REST API via Axios)
         ▼
[Backend: Node.js + Express + TypeScript]
 - Auth Routes    → /api/auth
 - Dashboard      → /api/dashboard
 - Chat Engine    → /api/chat
 - Knowledge Base → /api/knowledge
 - Bot Config     → /api/bot
 - User Profile   → /api/user
 - Public Widget  → /api/public
         │  (ORM: Prisma)
         ▼
[Database: PostgreSQL via Supabase]
 - Tabel: User, Bot, KnowledgeBase, DocumentChunk, ChatLog
 - Ekstensi: pgvector (untuk similarity search embedding)
         │
         ▼
[Google AI: Gemini API]
 - Model Generasi: gemini-2.5-flash
 - Model Embedding: text-embedding
 - Fungsi: Generate respons + Vectorize chunks
```

### 6.2 Alur Kerja RAG (Retrieval-Augmented Generation)

```
1. [Input Pengguna] Pertanyaan pelanggan diterima
         │
2. [Embedding] Pertanyaan dikonversi menjadi vektor via Gemini Embedding API
         │
3. [Retrieval] Fungsi SQL `match_document_chunks` mencari top-5 chunk paling
   relevan dari tabel DocumentChunk menggunakan cosine similarity (pgvector)
         │
4. [Augmentation] Chunk relevan digabung sebagai konteks dalam prompt ke LLM
         │
5. [Generation] Gemini Flash menghasilkan respons berdasarkan konteks + personality bot
         │
6. [Logging] Interaksi disimpan ke tabel ChatLog untuk analitik
```

### 6.3 Model Data (Database Schema)

| Model | Field Utama | Relasi |
|---|---|---|
| `User` | id, nama_toko, email, password, nama_lengkap, avatarUrl | Memiliki banyak `Bot` |
| `Bot` | id, userId, nama_bot, personality, instructions | Milik `User`, punya banyak `KnowledgeBase` & `ChatLog` |
| `KnowledgeBase` | id, botId, nama_sumber, isi_teks, file_path, status, tipe_sumber | Milik `Bot`, punya banyak `DocumentChunk` |
| `DocumentChunk` | id, knowledgeBaseId, content, embedding (vector) | Milik `KnowledgeBase` |
| `ChatLog` | id, botId, userMessage, aiResponse, platform, response_time_ms | Milik `Bot` |

---

## 7. Struktur Halaman Aplikasi (Sitemap)

```
/ (Landing Page)
├── /login
├── /register
├── /forgot-password
└── /reset-password

/dashboard (Protected - Requires Auth)
├── /dashboard                  → Dashboard Home & Project Overview
├── /dashboard/knowledge        → Knowledge Base Management
├── /dashboard/personality      → Bot Profile & Personality Settings
├── /dashboard/playground       → Chatbot Testing Playground
├── /dashboard/integration      → Integration Settings (Widget & WhatsApp)
├── /dashboard/analytics        → Analytics Dashboard
├── /dashboard/profile          → User Profile Settings
└── /dashboard/notifications    → Notification Center
```

---

## 8. Model Bisnis & Paket Harga

| Paket | Harga | Fitur Utama |
|---|---|---|
| **Gratis** | Rp 0/bulan | 70 Chat/Bulan, 1 Knowledge Base, Integrasi Website, Support Komunitas |
| **Pro** | Rp 149.000/bulan | Unlimited Chat, 10 Knowledge Base, Integrasi WhatsApp, Upload Dokumen PDF, Analitik Lengkap |
| **Premium** | Rp 499.000/bulan | Semua Fitur Pro + API Access + Custom Branding + Multi-Admin Dashboard + Dedicated Support 24/7 |

---

## 9. Kriteria Penerimaan (Acceptance Criteria)

Produk dinyatakan siap rilis apabila memenuhi seluruh kriteria berikut:

| No | Kriteria | Metode Verifikasi |
|---|---|---|
| 1 | Semua 22 test case fungsional (TC-LGN, TC-REG, TC-FP, TC-DSH, TC-PRJ, TC-KB, TC-SET, TC-PLY, TC-INT, TC-ANL, TC-PRF, TC-NAV) lulus (PASS). | Pengujian otomatis dengan Katalon Studio |
| 2 | Bot mampu menjawab pertanyaan yang ada dalam Knowledge Base dengan respons yang relevan dan akurat. | Pengujian manual via Playground |
| 3 | Bot menolak menjawab pertanyaan yang berada di luar konteks Knowledge Base. | Pengujian manual via Playground |
| 4 | Widget chat berhasil tertanam di halaman HTML eksternal dan merespons pertanyaan pengguna akhir. | Pengujian integrasi manual |
| 5 | Data analitik (total chat, grafik) muncul dengan akurat sesuai riwayat percakapan di database. | Verifikasi data manual |
| 6 | Alur reset password berfungsi end-to-end (email terkirim, link valid, password berhasil diubah). | Pengujian manual |
| 7 | Tidak ada data pengguna yang bocor antar-project atau antar-akun. | Review code & pengujian isolasi data |

---

## 10. Dependensi & Teknologi

### 10.1 Frontend

| Teknologi | Versi | Kegunaan |
|---|---|---|
| React | ^19.0.0 | Library UI utama |
| TypeScript | ~5.8.2 | Type safety |
| Vite | ^6.2.0 | Build tool & dev server |
| React Router DOM | ^7.13.1 | Client-side routing |
| Tailwind CSS | ^4.2.4 | Utility-first CSS framework |
| Lucide React | ^0.546.0 | Icon library |
| Motion/React | ^12.23.24 | Animasi UI |
| Recharts | ^3.8.0 | Visualisasi grafik |
| Axios | ^1.13.6 | HTTP client |

### 10.2 Backend

| Teknologi | Versi | Kegunaan |
|---|---|---|
| Node.js + Express | ^4.21.2 | Runtime & web framework |
| TypeScript | ~5.8.2 | Type safety |
| Prisma | ^6.19.2 | ORM untuk PostgreSQL |
| @google/generative-ai | (via Gemini API) | AI generasi teks & embedding |
| JSON Web Token (JWT) | ^9.0.3 | Autentikasi berbasis token |
| bcryptjs | ^3.0.3 | Hashing password |
| Multer | (via express) | File upload handler |

### 10.3 Infrastruktur

| Layanan | Kegunaan |
|---|---|
| Supabase (PostgreSQL) | Database utama + pgvector extension |
| Vercel | Hosting frontend & serverless backend |
| Google Gemini API | LLM untuk generasi respons & embedding |

---

## 11. Risiko & Mitigasi

| No | Risiko | Dampak | Mitigasi |
|---|---|---|---|
| R-01 | Rate limiting dari Google Gemini API saat traffic tinggi | Chatbot tidak merespons | Implementasi retry logic (max 3x dengan exponential backoff) |
| R-02 | Akurasi bot rendah jika Knowledge Base tidak lengkap | Kepuasan pengguna akhir menurun | Panduan pelatihan bot + validasi status `ready` sebelum deployment |
| R-03 | Keterlambatan proses embedding dokumen besar (PDF) | Pengalaman pengguna terganggu | Status indicator `processing` → `ready` + notifikasi pengguna |
| R-04 | Keamanan API publik widget yang dapat disalahgunakan | Biaya API membengkak | Rate limiting per botId pada endpoint `/api/public` |
| R-05 | Ketergantungan penuh pada satu provider AI (Google) | Gangguan jika Gemini API down | Dokumentasikan rencana fallback ke provider alternatif (OpenAI/Anthropic) |

---

## 12. Riwayat Perubahan Dokumen

| Versi | Tanggal | Perubahan | Penulis |
|---|---|---|---|
| 1.0 | 27 Juli 2026 | Dokumen PRD awal dibuat berdasarkan analisis codebase JagoBot versi saat ini | Tim Pengembang |

---

*Dokumen ini merupakan draft awal dan dapat direvisi sesuai perkembangan produk dan masukan dari pemangku kepentingan.*
