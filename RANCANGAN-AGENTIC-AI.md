# Rancangan Teknis — Agentic AI untuk JagoBot

**Judul:** JagoBot: Platform Generator Chatbot Otomatis Berbasis **Agentic AI** untuk Optimalisasi Layanan Pelanggan UMKM
**Status:** ✅ **DIIMPLEMENTASI** (MVP, 2026-12-16) — lihat §11 untuk catatan implementasi
**Tanggal:** 2026-12-16

---

## 1. Ringkasan

Saat ini JagoBot adalah chatbot **satu langkah**: `runChatTurn` → 1× `generateChatCompletion` → balas.
Agentic AI menambahkan tiga hal: **tool calling**, **loop beberapa langkah**, dan **aksi yang mengubah state** (bukan hanya menjawab).

Setelah perubahan, bot bisa: mencari produk, **mencatat pesanan**, **mengecek status pesanan**, **membuat tiket ke admin**, dan **eskalasi ke manusia** — semuanya diputuskan sendiri oleh LLM, bukan `if/else`.

**Yang TIDAK berubah:** logika knowledge (`knowledgeMatch.ts`, `answerQuality.ts`, prompt `INFORMASI DARI TOKO`, guard anti-echo, `groundTruth`) — dibiarkan utuh agar jawaban tetap bersumber dari knowledge.

---

## 2. Kondisi Kode Saat Ini (titik sambung)

| Berkas | Peran | Perlu diubah? |
|---|---|---|
| `src/lib/llm.ts` | `generateChatCompletion(opts)` → `string`; 9router (OpenAI-compatible) + Gemini fallback | ✅ tambah jalur `chatWithTools()` |
| `src/lib/chatEngine.ts` | `runChatTurn(input)` — sapaan → knowledge → prompt → guard → `ChatLog` | ✅ sisipkan cabang agen (minimal) |
| `src/lib/knowledgeMatch.ts` | pencocokan kata kunci | ❌ tidak |
| `src/lib/answerQuality.ts` | guard `isAnswerRelevant`, `looksLikeNotFound` | ❌ tidak |
| `src/routes/chatRoutes.ts` | `POST /api/chat/send` (playground) | ❌ tidak |
| `src/controllers/integrasiController.ts` | `POST /api/public/chat` (widget) | ❌ tidak |
| `src/controllers/telegramController.ts` | webhook/polling Telegram | ❌ tidak |
| `prisma/schema.prisma` | 14 model | ✅ +`Order`, `OrderItem`, `AgentAction` |

**Tipe yang sudah ada dan akan dipakai ulang:**

```ts
// chatEngine.ts — sudah ada
export type AnswerSource = 'knowledge' | 'greeting' | 'fallback' | 'error';
// → tambah: 'agent'

export type FailReason = 'no_knowledge' | 'low_relevance' | 'garbled_answer' | 'llm_error' | 'empty_knowledge';
```

**Titik sisip di `runChatTurn` (urutan sekarang):**

```
1. sapaan murni            → template / generateGreeting
2. loadKnowledgeEntries()  → entries.length === 0 → fallback empty_knowledge
3. susun systemPrompt (SELURUH knowledge) + history
4. generateChatCompletion → evaluate(raw) → retry tanpa riwayat → fallback
5. simpan ChatLog
```

Sisipan agen diletakkan **di antara langkah 3 dan 4** (lihat §5.4) — hanya aktif bila bot punya tool yang diizinkan.

---

## 3. Arsitektur Target

```
┌──────────────────────────── satu giliran chat ────────────────────────────┐
│  pesan pelanggan                                                          │
│      │                                                                    │
│      ▼                                                                    │
│  [1] GREETING?  ── ya ──► template (tanpa LLM)                            │
│      │ tidak                                                              │
│      ▼                                                                    │
│  [2] AGENT ENABLED?  (bot punya tool aktif)                               │
│      │ tidak ──► jalur lama (full-context + guard) — TIDAK BERUBAH        │
│      │ ya                                                                 │
│      ▼                                                                    │
│  ┌─────────────── AGENT LOOP (maks 4 langkah) ───────────────┐            │
│  │  LLM(prompt + daftar tool)                                │            │
│  │      ├─ tool_calls? ──► eksekusi tool ──► hasil ──┐       │            │
│  │      │                                            │       │            │
│  │      └─ jawaban teks ─────────────────────────────┼───────┘            │
│  └───────────────────────────────────────────────────┘                    │
│      │                                                                    │
│      ▼                                                                    │
│  [3] GUARD (isAnswerRelevant / looksLikeNotFound) — tetap dipakai          │
│      │                                                                    │
│      ▼                                                                    │
│  [4] ChatLog (+ AgentAction tercatat)                                     │
└───────────────────────────────────────────────────────────────────────────┘
```

**Prinsip:** agen **tidak** boleh mengarang fakta. Fakta tetap dari knowledge; tool hanya untuk **melakukan aksi** (catat pesanan, cek status, buat tiket).

---

## 4. Skema Database (aditif)

### 4.1 `Order` dan `OrderItem`

```prisma
model Order {
  id           Int      @id @default(autoincrement())
  botId        Int
  /// Kunci sesi percakapan asal pesanan (Widget: localStorage, Telegram: chat id).
  sessionKey   String
  customerName String?
  status       String   @default("pending") // "pending" | "confirmed" | "cancelled"
  total        Int      @default(0)         // rupiah, dihitung dari harga di knowledge
  note         String?
  createdAt    DateTime @default(now())
  updatedAt    DateTime @updatedAt
  bot          Bot      @relation(fields: [botId], references: [id], onDelete: Cascade)
  items        OrderItem[]

  @@index([botId, sessionKey])
  @@index([botId, status])
}

model OrderItem {
  id         Int      @id @default(autoincrement())
  orderId    Int
  product    String
  qty        Int      @default(1)
  unitPrice  Int?
  lineTotal  Int?
  order      Order    @relation(fields: [orderId], references: [id], onDelete: Cascade)
}
```

### 4.2 `AgentAction` — jejak audit tiap langkah agen

```prisma
model AgentAction {
  id          Int      @id @default(autoincrement())
  botId       Int
  chatLogId   Int?
  tool        String   // "cek_menu" | "catat_pesanan" | "cek_status_pesanan" | ...
  arguments   String   // JSON (string, konsisten dengan pola embedding String)
  result      String   // JSON ringkas hasil tool
  ok          Boolean  @default(true)
  createdAt   DateTime @default(now())
  bot         Bot      @relation(fields: [botId], references: [id], onDelete: Cascade)

  @@index([botId, createdAt])
}
```

**Alasan:** tanpa jejak audit, "agentic" tidak bisa dibuktikan saat sidang — dengan tabel ini, dashboard bisa menampilkan *"Agen memanggil cek_menu → catat_pesanan (2 langkah)"*.

Migrasi: `prisma/migrations/20261217000000_agentic_ai/migration.sql` (aditif, tanpa hapus kolom).

---

## 5. Perubahan Per Berkas

### 5.1 `src/lib/llm.ts` — tambah jalur tool calling

Tambah tipe dan satu fungsi baru; **`generateChatCompletion` lama tidak diubah**.

```ts
export interface ToolDef {
  name: string;
  description: string;
  parameters: Record<string, any>; // JSON Schema
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: string; // JSON string
}

export interface ChatWithToolsResult {
  content: string | null;
  toolCalls: ToolCall[];
  raw?: any;
}

/** Jalur tool calling: OpenAI-compatible (9router / provider DB). */
export const chatWithTools = async (opts: {
  messages: any[];
  tools: ToolDef[];
  temperature?: number;
  maxTokens?: number;
}): Promise<ChatWithToolsResult>;
```

Implementasi:
- **9router / provider DB OpenAI-compatible** → `client.chat.completions.create({ ..., tools, tool_choice: 'auto' })`; baca `choices[0].message.tool_calls`.
- **Gemini fallback** → `toolConfig` + `functionDeclarations`; petakan `functionCall` → `ToolCall`.
- **Bila provider tidak mendukung tools** (error 400/404 soal `tools`) → `chatWithTools` mengembalikan `{ content, toolCalls: [] }` tanpa melempar, supaya agen jatuh ke jalur teks biasa (fail-safe).

### 5.2 `src/lib/agentTools.ts` (baru) — definisi + eksekutor tool

```ts
export interface ToolContext {
  botId: number;
  sessionKey: string;
  customerName?: string | null;
  channel: string;
  chatLogId?: number;
}

export interface ToolResult {
  ok: boolean;
  /** Data yang dikembalikan ke LLM (ringkas, teks/JSON). */
  data: unknown;
  /** Ringkasan untuk AgentAction.result. */
  summary: string;
}

export const AGENT_TOOLS: ToolDef[] = [ /* lihat tabel §6 */ ];
export const executeTool = async (name: string, args: any, ctx: ToolContext): Promise<ToolResult>;
```

Setiap tool **wajib memvalidasi argumen** (zod atau manual) dan **tidak boleh** mempercayai angka dari LLM untuk harga — harga diambil ulang dari knowledge (`findBestMatch` / regex harga) lalu dicocokkan.

### 5.3 `src/lib/agentEngine.ts` (baru) — loop agen

```ts
export interface AgentRunInput {
  botId: number;
  sessionKey: string;
  message: string;
  history: { role: 'user' | 'assistant'; content: string }[];
  systemPrompt: string;       // prompt knowledge yang sudah ada (dari chatEngine)
  temperature: number;
  customerName?: string | null;
  channel: string;
}

export interface AgentRunResult {
  reply: string;
  steps: { tool: string; ok: boolean; summary: string }[];
  usedTools: boolean;
}

export const runAgent = async (input: AgentRunInput): Promise<AgentRunResult>;
```

Loop (maks 4 langkah, `MAX_AGENT_STEPS = 4`):

```
messages = [system, ...history, user]
for step in 1..4:
    res = chatWithTools({ messages, tools: AGENT_TOOLS })
    if res.toolCalls.length === 0:
        return { reply: res.content, steps, usedTools: steps.length > 0 }
    for call in res.toolCalls:
        out = executeTool(call.name, JSON.parse(call.arguments), ctx)
        log AgentAction
        messages.push(assistant tool_calls) ; messages.push(tool result)
// habis langkah → minta ringkasan final tanpa tool
res = chatWithTools({ messages, tools: [] })
return { reply: res.content, steps, usedTools: true }
```

**Batas aman:**
- maks 4 langkah (mencegah loop tak berujung & biaya membengkak)
- tiap tool punya timeout 5 dtk
- bila tool gagal → hasil error dikembalikan ke LLM sebagai `tool` message (LLM memutuskan lanjut/berhenti)

### 5.4 `src/lib/chatEngine.ts` — sisipan minimal

Perubahan **hanya** di blok setelah `systemPrompt` tersusun (langkah 3 → 4), plus perluasan tipe:

```ts
export type AnswerSource = 'knowledge' | 'greeting' | 'fallback' | 'error' | 'agent';
```

```ts
// setelah systemPrompt + history siap:
const agentEnabled = await isAgentEnabled(bot.id);   // bot.agenticEnabled
let reply: string;
let source: AnswerSource = 'knowledge';
let agentSteps: { tool: string; ok: boolean; summary: string }[] = [];

if (agentEnabled) {
    const run = await runAgent({
        botId: bot.id, sessionKey: input.sessionKey, message,
        history, systemPrompt, temperature,
        customerName: input.customerName, channel: input.channel,
    });
    agentSteps = run.steps;
    if (run.usedTools && run.reply) {
        reply = run.reply;         // lewati generateChatCompletion biasa
        source = 'agent';
    }
}
if (!reply) {
    // ── jalur lama, TIDAK DIUBAH ──
}
```

**Yang tidak disentuh:** `groundTruth`, `evaluate()`, `echoesPreviousAnswer`, `isAnswerRelevant`, retry tanpa riwayat, `FALLBACK_TEMPLATE`, penyimpanan `ChatLog` (hanya `answerSource` bisa bernilai `'agent'`).

**Catatan guard:** jawaban agen tetap melewati `evaluate()`/`isAnswerRelevant` **kecuali** jawaban yang menyatakan aksi sukses (`catat_pesanan` → "pesanan tercatat"). Untuk itu tambahkan satu penanda: bila `agentSteps` berisi tool `catat_pesanan` yang `ok`, guard melewati pemeriksaan `isAnswerRelevant` (karena jawabannya memang bukan dari knowledge, melainkan laporan aksi).

### 5.5 `src/lib/agentTools.ts` — daftar tool (MVP)

| Tool | Argumen | Aksi | Sumber harga |
|---|---|---|---|
| `cek_menu` | `{ produk?: string }` | cari produk & harga di knowledge | `findBestMatch` + regex `Rp\s?\d` |
| `catat_pesanan` | `{ items: [{produk, qty}], catatan? }` | buat `Order` + `OrderItem`, hitung total dari harga knowledge | wajib cocok harga di knowledge |
| `cek_status_pesanan` | `{ orderId?: number }` | ambil order terakhir sesi ini + status | `Order` |
| `buat_tiket_bantuan` | `{ judul, pesan }` | buat `SupportTicket` | — |
| `eskalasi_ke_admin` | `{ alasan }` | tandai `ChatLog` + notifikasi ke pemilik | — |

**Aturan keamanan tool:**
- `catat_pesanan` **menolak** item yang harganya tidak ditemukan di knowledge → LLM tidak bisa mengarang harga.
- `cek_status_pesanan` hanya melihat order dengan `sessionKey` yang sama (pelanggan tidak bisa mengintip order orang lain).
- `buat_tiket_bantuan` memakai batas yang sama dengan `supportController` (judul ≥3, pesan ≥10).
- `eskalasi_ke_admin` hanya menandai + notifikasi, tidak mengirim data sensitif.

### 5.6 Kolom baru di `Bot`

```prisma
model Bot {
  ...
  /// Mengaktifkan mode agen (tool calling). Default false agar perilaku lama aman.
  agenticEnabled Boolean @default(false)
}
```

Migrasi aditif. Bisa diaktifkan per bot dari halaman Profil Bot (toggle "Mode Agen").

### 5.7 Endpoint baru (tipis)

| Metode | Jalur | Fungsi |
|---|---|---|
| `GET` | `/api/agent/orders?botId=` | daftar pesanan (dashboard) |
| `PATCH` | `/api/agent/orders/:id` | ubah status `pending → confirmed/cancelled` |
| `GET` | `/api/agent/actions?botId=` | jejak aksi agen (untuk bukti/demo) |

Semua memakai `verifyToken` + cek kepemilikan bot (pola sama dengan `botController`).

### 5.8 Frontend (minimal)

- **Profil Bot**: toggle "Mode Agen (Agentic AI)" + penjelasan singkat.
- **Dashboard**: kartu "Pesanan Masuk" (jumlah `Order` pending) — cukup `StatCard` baru di `DashboardWithAnalytics`.
- **Halaman baru `/dashboard/orders`**: tabel pesanan + tombol konfirmasi/batal.
- **Playground**: badge kecil "Agen memakai 2 langkah: cek_menu → catat_pesanan" di bawah balasan (dari `agentSteps` yang dikembalikan endpoint).

---

## 6. Alur Contoh (yang akan terlihat saat demo)

**Input pelanggan (widget):** `"mau pesen thai tea 1 bisa?"`

```
step 1  LLM → tool_call: cek_menu({ produk: "thai tea" })
        hasil: { produk: "Thai Tea", harga: 15000 }
step 2  LLM → tool_call: catat_pesanan({ items: [{ produk: "Thai Tea", qty: 1 }] })
        hasil: { orderId: 12, total: 15000, status: "pending" }
step 3  LLM → jawaban teks
        "Bisa Kak! Thai Tea 1 gelas Rp15.000 sudah saya catat (pesanan #12).
         Admin akan mengonfirmasi pesanan Anda ya."
```

**Input:** `"pesanan saya sudah diproses belum?"`
```
step 1  LLM → cek_status_pesanan({})
        hasil: { orderId: 12, status: "pending", total: 15000 }
step 2  jawaban: "Pesanan #12 (Thai Tea x1, Rp15.000) masih menunggu konfirmasi admin."
```

**Input:** `"bisa booking ga?"` (topik tidak ada di knowledge)
```
step 1  LLM → tidak ada tool cocok → jawaban teks "belum ada info booking"
        (perilaku sama seperti sekarang; tercatat sebagai celah pengetahuan)
```

---

## 7. Rencana Uji

### 7.1 Skrip baru `scripts/verify-agent.ts`

Asersi minimal (pola sama dengan `verify-chat-quality.ts`):

1. `chatWithTools` mengembalikan `toolCalls` untuk prompt yang meminta pemesanan (mock/provider nyata).
2. `executeTool('cek_menu')` mengembalikan harga yang **sama** dengan isi knowledge.
3. `catat_pesanan` dengan produk **tidak ada** di knowledge → `ok: false` (harga tidak dikarang).
4. `catat_pesanan` sukses → `Order` + `OrderItem` tersimpan, `total` = qty × harga knowledge.
5. `cek_status_pesanan` hanya melihat order `sessionKey` sendiri (order sesi lain → `ok: false`).
6. Loop agen berhenti di `MAX_AGENT_STEPS` (tidak infinite).
7. `runChatTurn` dengan `agenticEnabled=false` → **identik** dengan perilaku lama (regresi).
8. `runChatTurn` dengan `agenticEnabled=true` → `answerSource='agent'`, `AgentAction` tercatat.

### 7.2 Regresi wajib (tidak boleh berubah)

- `verify-chat-quality.ts` → tetap **36/36**
- `verify-chat-e2e.ts` → tetap **24/24**
- `npm run lint`, `npm run build`

### 7.3 Uji manual

- Playground: "mau pesen thai tea 1" → pesanan muncul di `/dashboard/orders`.
- Widget: sama, dengan `sessionKey` berbeda → tidak bisa melihat pesanan sesi lain.
- Telegram: pesan sama → `Order.sessionKey = telegram-<chatId>`.

---

## 8. Estimasi & Urutan Pengerjaan

| # | Pekerjaan | Perkiraan |
|---|---|---|
| 1 | Migrasi `Order`, `OrderItem`, `AgentAction`, `Bot.agenticEnabled` | 0,5 hari |
| 2 | `llm.ts`: `chatWithTools` (9router + Gemini) | 0,5–1 hari |
| 3 | `agentTools.ts`: 5 tool + validasi | 1 hari |
| 4 | `agentEngine.ts`: loop + batas langkah + audit | 0,5 hari |
| 5 | `chatEngine.ts`: sisipan `if (agentEnabled)` | 0,5 hari |
| 6 | Endpoint orders/actions + halaman `/dashboard/orders` + toggle | 1 hari |
| 7 | `verify-agent.ts` + regresi | 0,5 hari |
| | **Total** | **4–5 hari** |

**MVP lebih kecil (bila waktu mepet):** hanya `cek_menu` + `catat_pesanan` + `cek_status_pesanan` (tanpa halaman orders, cukup lihat tabel DB) → **2–3 hari**.

---

## 9. Risiko & Mitigasi

| Risiko | Mitigasi |
|---|---|
| LLM mengarang harga | `catat_pesanan` menolak item yang harga/namanya tidak ada di knowledge |
| LLM memanggil tool berulang tanpa henti | `MAX_AGENT_STEPS = 4` + timeout per tool |
| Provider tidak mendukung `tools` | `chatWithTools` fallback ke teks biasa; agen nonaktif tanpa error |
| Jawaban agen ditolak guard knowledge | lewati `isAnswerRelevant` **hanya** bila ada tool aksi yang `ok` |
| Biaya token naik (multi-langkah) | `enforceTokenQuota` yang sudah ada tetap berlaku; catat `tokenCount` per langkah |
| Pelanggan mengintip pesanan orang lain | `cek_status_pesanan` difilter `sessionKey` |
| Merusak perilaku lama | `agenticEnabled` default `false`; jalur lama tidak diubah satu baris pun |

---

## 10. Yang Perlu Diputuskan Sebelum Implementasi

1. **Aktifkan agen per bot (toggle) atau global?** → rekomendasi: per bot, default `false`.
2. **Apakah `catat_pesanan` langsung `pending` atau perlu konfirmasi admin?** → rekomendasi: `pending`, admin konfirmasi di dashboard.
3. **Apakah harga dihitung otomatis dari knowledge atau pemilik toko mengisi daftar harga terstruktur?** → rekomendasi: dari knowledge (tanpa tabel harga baru) untuk MVP.
4. **Perlu notifikasi ke pemilik saat ada pesanan baru?** → rekomendasi: ya, pakai mekanisme notifikasi chat yang sudah ada.
5. **Apakah `AgentAction` ditampilkan di Playground?** → rekomendasi: ya, badge kecil — ini bukti visual "agentic" saat demo.

---

## 11. Catatan Implementasi (2026-12-16)

Semua lima keputusan di §10 disetujui pemilik proyek dan **sudah dikerjakan**.

### 11.1 Yang dibangun

| Berkas | Isi |
|---|---|
| `prisma/schema.prisma` + migrasi `20261217000000_agentic_ai` | `Order`, `OrderItem`, `AgentAction`, `Bot.agenticEnabled` (default `false`) |
| `src/lib/llm.ts` | `chatWithTools()` — OpenAI-compatible **dan** Gemini function calling; `toGeminiSchema()` pembersih skema |
| `src/lib/agentTools.ts` (baru) | `extractProducts`, `matchProduct`, `executeTool` + 5 definisi tool |
| `src/lib/agentEngine.ts` (baru) | loop agen maks 4 langkah, timeout tool 5 dtk, audit `AgentAction` |
| `src/lib/chatEngine.ts` | cabang `if (bot.agenticEnabled)` + prompt aturan agen; `answerSource: 'agent'`; `agentSteps` di hasil |
| `src/controllers/agentController.ts` + `routes/agentRoutes.ts` (baru) | `GET /api/agent/orders`, `PATCH /api/agent/orders/:id`, `GET /api/agent/actions` |
| `src/controllers/botController.ts` | `PATCH /api/bot/settings` menerima `agenticEnabled` |
| `src/pages/OrdersPage.tsx` (baru) | halaman `/dashboard/orders` — daftar pesanan + Konfirmasi/Batalkan |
| `src/pages/CustomPersonality.tsx` | toggle "Mode Agen (Agentic AI)" |
| `src/pages/ChatbotPlayground.tsx` | badge langkah tool di bawah balasan bot |
| `scripts/verify-agent.ts` (baru) | 40 asersi deterministik (parser harga, penolakan produk karangan, isolasi sesi, dll.) |

### 11.2 Temuan penting saat implementasi

1. **Hanya Gemini tersedia di mesin ini** (`NINEROUTER_*` kosong, tabel `AiProviderConfig` kosong). Karena itu jalur Gemini function calling wajib dibuat — bukan opsional.
2. **Gemini 3 menolak function call tanpa `thoughtSignature`** (HTTP 400 `Function call is missing a thought_signature`). Solusi: `chatWithTools` mengembalikan `geminiParts` mentah dan `agentEngine` mengirim balik parts itu apa adanya pada giliran berikutnya. Membangun ulang parts akan menghilangkan tanda tangan.
3. **Format harga knowledge tidak seragam** (`Thai Tea13.000` menempel, `Teh Susu Boba\tRp16.000` tabel). `extractProducts` menangani keduanya; baris tanpa harga (alamat, jam) diabaikan.

### 11.3 Hasil verifikasi

- `scripts/verify-agent.ts` → **40/40 lulus**
- `scripts/verify-chat-quality.ts` → **36/36** (tidak berubah)
- `scripts/verify-chat-e2e.ts` → **24/24** (tidak berubah)
- `npm run lint` + `npm run build` → lulus
- Uji nyata via HTTP (`POST /api/chat/send`, bot 94, agen aktif):
  - `"mau pesen thai tea 1 gelas"` → `agentSteps: [cek_menu, catat_pesanan]`, `answerSource: agent`, order tersimpan **Rp13.000** (harga dari knowledge)
  - `"pesanan saya sudah diproses belum?"` → `cek_status_pesanan` → status `pending`
  - `"ada teh leci?"` → `cek_menu` → **Rp12.000**
- Uji visual: badge `CEK_MENU` + `CATAT_PESANAN` tampil di Playground; pesanan muncul di `/dashboard/orders`; tombol Konfirmasi mengubah status DB `pending → confirmed`.

### 11.4 Yang belum dikerjakan (opsional, di luar MVP)

- Halaman `/dashboard/agent-actions` untuk melihat jejak audit (endpoint `GET /api/agent/actions` sudah ada)

### 11.5 Tindak lanjut (2026-12-17)

Empat hal yang sebelumnya "setengah jadi" sudah diselesaikan:

| # | Perbaikan | Bukti |
|---|---|---|
| 1 | **Mode agen dinyalakan** untuk bot 94 (Asisten Teh Rona) | `Bot.agenticEnabled = true` di DB |
| 2 | **`eskalasi_ke_admin` kini NYATA** — membuat `SupportTicket` (`subject: "Eskalasi dari <bot>: pelanggan minta admin"`, `category: umum`, `status: open`) dan mengembalikan `ticketId` | `agentTools.ts`; asersi baru di `verify-agent.ts` (44/44) |
| 3 | **Notifikasi pemilik saat pesanan baru** — polling 10 dtk di `DashboardLayout`: badge angka oranye di menu "Pesanan", titik merah di lonceng, entri "N pesanan menunggu konfirmasi" di dropdown notifikasi | Uji visual: badge `2`, dropdown menampilkan entri oranye |
| 4 | **Kartu "Pesanan Masuk" di Dashboard** — banner lebar di bawah KPI, klik → `/dashboard/orders`, ikut refresh tiap 5 dtk | Uji visual: "PESANAN MASUK — 2 menunggu konfirmasi" |

**Verifikasi:** `verify-agent.ts` 44/44, `verify-chat-quality` 36/36, `verify-chat-e2e` 24/24, `npm run lint` lulus, `npm run build` 34,52 s.

### 11.6 Percakapan dua arah dengan admin (2026-12-17)

Eskalasi sebelumnya satu arah: tiket tercatat, tapi admin tidak punya cara membalas
dan tidak tahu harus menghubungi siapa. Sekarang dua kanal didukung.

**Skema (aditif):** `SupportTicket.channel` + `.sessionKey` + `.botId`, tabel baru
`TicketMessage` (`sender: admin|customer`, `body`). Migrasi
`20261218000000_ticket_conversation`.

**Cara kerja:**

| Langkah | Widget | Telegram |
|---|---|---|
| Pelanggan minta admin | agen panggil `eskalasi_ke_admin` → tiket terbuka | `/cs` → tiket terbuka (chat id tersimpan di `sessionKey`) |
| Pesan pelanggan berikutnya | masuk `TicketMessage` (bot **berhenti** menjawab, `answerSource: human_handover`) | sama, dibalas "diteruskan ke admin" |
| Admin balas | modal Tiket Saya → `POST /api/support/tickets/:id/reply` → disimpan + widget polling `GET /api/public/ticket/messages` tiap 5 dtk (gelembung hijau `.jago-msg.admin`) | endpoint sama → `sendMessage` ke chat id lewat token bot |
| Selesai | `PATCH /api/support/tickets/:id {status: closed}` → handover berakhir, bot menjawab lagi | sama |

**Berkas:** `src/lib/ticketDelivery.ts` (baru: `telegramChatId`, `findOpenTicket`,
`deliverAdminReply`), `supportController` (+`replySupportTicket`,
+`updateSupportTicketStatus`), `supportRoutes`, `integrasiController`
(+handover + `getPublicTicketMessages`), `integrasiRoutes`, `telegramController`
(`/cs` buat tiket + handover), `public/widget/jagobot.js` (polling + style admin),
`DashboardLayout.tsx` (modal percakapan + kotak balasan + tutup tiket).

**Verifikasi:** `verify-agent.ts` 47/47, `verify-chat-quality` 36/36,
`verify-chat-e2e` 24/24, lint + build lulus. Uji nyata: eskalasi → pesan pelanggan
masuk tiket → admin balas 201 `delivered: true` → widget polling menerima balasan →
tiket milik orang lain 404 → tiket ditutup → handover selesai.

