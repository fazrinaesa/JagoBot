# Perubahan Alur Chat — Celah Pengetahuan

**Tanggal:** 11 Desember 2026
**Sifat:** penyesuaian aditif. Tidak ada fitur lama yang dihapus.

---

## Ringkasan

Tiga hal berubah, semuanya bermuara pada satu tujuan: **UMKM bisa tahu
informasi apa yang belum dimiliki botnya, lalu memperbaikinya.**

| Sebelum | Sesudah |
|---|---|
| Bot menjawab pakai RAG (embedding + cosine similarity) | Bot menjawab dengan **pencocokan kata kunci** dari pengetahuan UMKM |
| Setiap pesan berdiri sendiri | **Percakapan multi-turn** (tabel `Conversation`) |
| "Gagal menjawab" **ditebak** dari frasa jawaban LLM | Gagal dicatat **eksplisit** oleh kode (`ChatLog.answered`) |
| Tidak ada tempat bagi UMKM melihat kegagalan | Halaman **Celah Pengetahuan** per toko |

---

## 1. Tanpa RAG — pencocokan kata kunci

**File baru:** `jagobot-backend/src/lib/knowledgeMatch.ts`

Pengetahuan UMKM (`KnowledgeBase.isi_teks`) dipecah menjadi **entri berjudul**
lewat penanda `# Judul` atau baris diakhiri `:`. Setiap pertanyaan dicocokkan:

| Lokasi cocok | Poin |
|---|---|
| Kata kunci ada di **judul** entri | 2 |
| Kata kunci ada di **isi** entri | 1 |

Ambang minimum: **2 poin**. Toleran salah ketik (Levenshtein: beda 1 huruf untuk
kata ≤8 huruf, 2 untuk lebih panjang) dan bentuk berimbuhan (`poli` ≈ `poliklinik`).

### Aturan penting: kata generik vs kata topik

"berapa **harga** creambath?" → topiknya **creambath**, bukan "harga".

Kata generik (`harga`, `biaya`, `cara`, `promo`, `layanan`, …) **tidak boleh**
sendirian membuat entri dianggap cocok. Tanpa aturan ini, "berapa harga facial?"
akan cocok ke entri "Harga Layanan" hanya karena kata "harga", lalu bot menjawab
hal yang tidak ditanyakan.

**Catatan regresi:** kata `jam`, `buka`, `lokasi`, `alamat` **bukan** kata generik
— itu topik entri. Memasukkannya pernah membuat "lokasi salon di mana?" gagal
padahal jawabannya ada. Tertangkap uji dan sudah diperbaiki.

### Embedding kini opsional

`knowledgeController` dan `googleSheets` masih memanggil `generateEmbedding`,
tetapi kegagalannya **tidak lagi menggagalkan unggahan/sinkronisasi** (`safeEmbedding`).
Sebelumnya satu error dari layanan embedding membuat seluruh unggahan balas 500
padahal teksnya sudah berhasil diekstrak.

---

## 2. Percakapan multi-turn

**Tabel baru:** `Conversation` (id, botId, sessionKey, customerName, channel, …)

`sessionKey` mengikat pesan berurutan ke percakapan yang sama:

| Kanal | sessionKey |
|---|---|
| Playground | `playground-<userId>-<botId>` |
| Widget | dari localStorage browser pelanggan |
| Telegram | `telegram-<chatId>` |

Riwayat 6 pesan terakhir dikirim ke LLM agar pertanyaan lanjutan
("kalau yang itu berapa?") tetap nyambung.

### Percobaan ulang tanpa riwayat

**Temuan uji nyata:** dengan riwayat panjang, model kadang menjawab sapaan
("Halo! Ada yang bisa saya bantu?") dan **mengabaikan pertanyaan sebenarnya**.
Guard menolaknya — benar secara aturan, tetapi hasilnya pertanyaan yang
sebenarnya terjawab malah tercatat sebagai celah pengetahuan.

Karena itu: bila jawaban pertama ditolak, bot mencoba **sekali lagi tanpa
riwayat**. Kalau percobaan kedua berhasil, jawaban dipakai.

---

## 3. Penanda gagal eksplisit

**Kolom baru di `ChatLog`** (semua nullable — baris lama tetap valid):

| Kolom | Isi |
|---|---|
| `answered` | `true` terjawab, `false` celah, `NULL` baris lama (tidak dihitung) |
| `answerSource` | `knowledge` \| `greeting` \| `fallback` \| `error` |
| `failReason` | `empty_knowledge` \| `no_knowledge` \| `low_relevance` \| `garbled_answer` \| `llm_error` |
| `matchedKnowledgeId` / `matchedKnowledgeTitle` | entri yang dipakai |
| `matchScore` | skor kecocokan 0–100 |
| `conversationId` | percakapan induk |
| `channel` | `playground` \| `widget` \| `telegram` |

**Sapaan tidak dihitung celah.** "halo", "makasih" dicatat `answerSource =
greeting`, `answered = true`. Kalau tidak, dashboard akan penuh sapaan yang
bukan masalah.

---

## 4. Guard kualitas jawaban

**File baru:** `jagobot-backend/src/lib/answerQuality.ts`

| Fungsi | Menolak |
|---|---|
| `isAnswerRelevant` | Jawaban tak memuat topik pertanyaan; ditanya "cara" tapi dijawab daftar |
| `looksLikeGarbage` | Bocoran `think>`, blok berulang ≥3×, >6.000 karakter |
| `looksLikeNotFound` | Jawaban mengaku tidak punya informasinya |
| `stripNotFoundSentences` | Buang **kalimat** meta saja, isi jawaban tetap dipakai |

**Pengecualian penting:** pertanyaan kuantitas ("berapa", "harga") yang dijawab
dengan **angka** dianggap relevan. Tanpa ini, jawaban benar seperti "Rp95.000"
ikut terbuang.

---

## 5. Satu mesin untuk semua kanal

**File baru:** `jagobot-backend/src/lib/chatEngine.ts` — `runChatTurn()`

Dipanggil oleh `chatController` (playground), `integrasiController` (widget), dan
`telegramController`. Sebelumnya ketiganya punya logika sendiri-sendiri, sehingga
penanda kualitas hanya akan tercatat di satu kanal.

---

## 6. Endpoint celah pengetahuan

| Endpoint | Akses | Isi |
|---|---|---|
| `GET /api/knowledge/gaps` | UMKM | aktif/terjadwal? tidak — daftar pertanyaan gagal bot sendiri |
| `GET /api/knowledge/gaps/summary` | UMKM | angka ringkas untuk kartu dashboard |
| `GET /api/knowledge/gaps/export` | UMKM | CSV |
| `GET /api/admin/knowledge-gaps` | SUPER_ADMIN | semua toko |

**File:** `jagobot-backend/src/controllers/knowledgeGapController.ts`

Pertanyaan dikelompokkan per teks ternormalisasi, dengan: frekuensi, variasi
penulisan (maks 4), kanal, alasan gagal, skor kecocokan, waktu pertama/terakhir.

### Endpoint lama dipertahankan

`GET /api/admin/analytics/unanswered` **tidak dihapus** (dipakai halaman Analitik
Global), tetapi sudah ditandai sebagai cara lama yang rapuh. Sumber yang benar
adalah endpoint baru di atas.

---

## 7. Halaman frontend

**File baru:** `src/pages/KnowledgeGapsPage.tsx` → route `/dashboard/gaps`

Isi:
- Kartu ringkas: pertanyaan gagal, topik unik, topik berulang, rata-rata/hari
- Grafik tren harian (muncul bila data >1 hari)
- Badge sebaran penyebab
- Daftar pertanyaan: frekuensi, kanal, alasan, variasi penulisan
- Filter 7/30/90 hari + pencarian (debounce 350 ms) + unduh CSV
- Tombol **Lengkapi** → membuka Knowledge Base dengan judul sudah terisi

Menu sidebar: **Celah Pengetahuan**, tampil untuk USER dan SUPER_ADMIN.

---

## 8. Migrasi database

**File:** `prisma/migrations/20261211110000_conversation_and_answer_quality/migration.sql`

Aditif murni: `CREATE TABLE Conversation`, 8 kolom baru di `ChatLog`, 3 indeks,
2 foreign key. Tidak ada tabel/kolom yang dihapus.

Jalankan: `npx prisma migrate deploy`

---

## 9. Verifikasi

| Uji | Hasil |
|---|---|
| `tsc --noEmit` frontend | 0 error |
| `tsc --noEmit` backend | 0 error |
| `npm run build` | sukses |
| `verify-chat-quality.ts` (unit guard + pencocokan) | **33/33** |
| `verify-chat-e2e.ts` (DB nyata) | **24/24** |
| `verify-http.ts` (endpoint HTTP nyata) | **20/20** |
| `verify-gap-closed.ts` (celah → dilengkapi → terjawab) | **PASS** |
| UI browser (login → halaman → tombol Lengkapi → simpan) | terverifikasi |

Skrip uji disimpan di `jagobot-backend/scripts/` supaya bisa dijalankan ulang.

---

## 10. Yang TIDAK diubah

- Langganan, pembayaran, kuota token
- Integrasi Google Sheets (hanya embedding dibuat opsional)
- Autentikasi, OAuth, RBAC
- Telegram (hanya mesin jawabannya dialihkan ke `chatEngine`)
- Tampilan halaman lain

---

## 11. Perbaikan 3 bug langganan (selesai 14 Desember 2026)

Tiga temuan di bagian ini sudah diperbaiki. Ketiganya berakar pada satu hal:
tidak ada proses yang menjalankan siklus hidup langganan, karena aplikasi ini
tidak memakai cron. Solusinya pola *lazy* — dijalankan setiap kali hak akses
dihitung, sama seperti `expireStaleSubscriptions` yang sudah ada.

### Bug 1 — paket `scheduled` tidak pernah berjalan

**Gejala:** user membeli paket, admin menyetujui, halaman pembayaran menampilkan
"Paket berikutnya mulai <tanggal>", tetapi pada tanggal itu paket tidak pernah
aktif. `getRunningSubscriptions` hanya membaca `status: 'active'`, dan tidak ada
satu pun kode yang mengubah `scheduled → active`. Untuk paket yang sama dibeli
dua kali, baris kedua masuk antrean dan berhenti di situ selamanya.

**Perbaikan:** `promoteScheduledSubscriptions(userId)` baru di
`src/lib/subscriptions.ts`. Memakai `updateMany` dengan syarat
`startDate` sudah tiba (atau kosong) **dan** `endDate` belum lewat. Dipanggil
dari `getEntitlements`, jadi cukup satu request setelah tanggalnya tiba untuk
mengaktifkan paket.

### Bug 2 — kuota harian tidak reset lewat `getEntitlements`

**Gejala:** jalur Telegram (dan halaman pembayaran) membaca `tokensUsedToday`
apa adanya. Setelah tengah malam, kuota tampak habis selamanya di layar-layar
tersebut, karena reset hanya terjadi di `enforceTokenQuota` — middleware yang
tidak dilewati jalur Telegram.

**Perbaikan:** `getEntitlements` sekarang memanggil `resetDailyCountersIfNeeded`
setelah membaca baris berjalan. `recordTokenUsage` juga ikut mereset lebih dulu
agar tidak bergantung pada urutan pemanggil. Reset tetap idempoten — tidak ada
penulisan bila hari belum berganti.

### Bug 3 — `scheduled` tidak pernah kedaluwarsa

**Gejala:** baris antrean yang tanggal selesainya sudah lewat tetap berstatus
`scheduled` selamanya — antrean hantu yang tidak pernah tersentuh.

**Perbaikan:** `expireStaleSubscriptions` sekarang menyentuh
`status: { in: ['active', 'scheduled'] }`.

### Urutan lifecycle di `getEntitlements`

```
expireStaleSubscriptions   → buang yang sudah lewat
promoteScheduledSubscriptions → naikkan yang tanggalnya tiba
getRunningSubscriptions    → baca baris berjalan
resetDailyCountersIfNeeded → segarkan penghitung harian
```

Expire dijalankan lebih dulu supaya baris yang sekaligus "sudah mulai" dan
"sudah lewat" tidak ikut dinaikkan menjadi aktif.

### Konsekuensi yang perlu diketahui

- Setiap perhitungan hak akses kini menjalankan dua `UPDATE` tambahan
  (expire + promote). Keduanya tidak menulis bila tidak ada yang cocok, tetapi
  tetap satu roundtrip ke basis data. Pada skala sekarang ini dianggap wajar.
- `fix-scheduled-subscriptions.ts --apply` kini **aman**: baris yang dilabeli
  ulang menjadi `scheduled` akan aktif sendiri saat tanggalnya tiba. Pada basis
  data demo saat ini tidak ada baris seperti itu (`0` baris).
- Skrip ini **tidak** memperbaiki tanggal yang salah akibat logika approve lama.
  Baris yang `startDate`-nya terlanjur diambil dari `endDate` paket lain tetap
  menunggu sampai tanggal itu. Bila diinginkan, bisa ditambah opsi untuk
  memajukan `startDate` ke hari ini — belum dibuat karena mengubah data.

### Bukti

| Berkas uji | Hasil |
|---|---|
| `scripts/verify-subscription-lifecycle.ts` | 29/29 lulus (termasuk replika logika lama sebagai pembanding) |
| `scripts/verify-subscription-http.ts` | 10/10 lulus lewat HTTP sungguhan |

`verify-subscription-http.ts` membuktikan di API nyata: paket antrean yang
tanggalnya tiba membuka akses chat dan statusnya berubah menjadi `active` di
basis data, paket yang belum waktunya ditolak 402, paket kedaluwarsa ditolak dan
menjadi `expired`, serta kuota yang habis kemarin pulih hari ini.

---

## 12. Catatan untuk pengembangan berikutnya

1. **Belum ada cron.** Semua peralihan status bersifat *lazy*: baru terjadi
   ketika ada request yang menghitung hak akses. Bila nanti perlu laporan
   akurat tanpa ada user yang masuk, tambahkan penjadwal yang memanggil
   `expireStaleSubscriptions` + `promoteScheduledSubscriptions` untuk semua user.
2. **Tanggal hasil logika approve lama tidak dikoreksi.** Lihat catatan pada
   bagian 11.
3. **Kartu "Kuota paket ini" bisa melebihi 100%** karena `recordTokenUsage`
   selalu menulis ke baris pertama (paket yang paling cepat berakhir). Perilaku
   ini disengaja, tetapi tampilannya bisa membingungkan.
