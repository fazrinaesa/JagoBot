/**
 * Mesin chat bersama untuk SEMUA kanal (playground dashboard, widget publik,
 * Telegram). Satu sumber kebenaran supaya perilaku bot tidak berbeda antar kanal.
 *
 * Perubahan besar dibanding versi lama:
 *
 *  1. TIDAK memakai RAG / embedding. Pengetahuan UMKM dicocokkan dengan kata
 *     kunci toleran salah ketik (`knowledgeMatch.ts`).
 *  2. Percakapan bersifat multi-turn. Riwayat ikut dikirim supaya pertanyaan
 *     lanjutan ("kalau yang itu berapa?") tetap nyambung.
 *  3. Setiap giliran mencatat status eksplisit: `answered`, `answerSource`,
 *     `failReason`. Dashboard celah pengetahuan membaca kolom ini — bukan
 *     menebak dari frasa yang kebetulan dipakai LLM.
 *  4. Jawaban LLM diperiksa guard (`answerQuality.ts`) sebelum ditampilkan.
 */

import prisma from './prisma';
import { generateChatCompletion } from './llm';
import { DEFAULT_INSTRUCTIONS } from './jagobotPersona';
import {
    isAnswerRelevant,
    isGreetingOnly,
    looksLikeGarbage,
    looksLikeNonAnswer,
    looksLikeNotFound,
    stripNotFoundSentences,
} from './answerQuality';
import { findBestMatch, splitIntoEntries, type KnowledgeEntry } from './knowledgeMatch';
import { runAgent, type AgentStep } from './agentEngine';
import { cancelCustomerOrder, CANCELLATION_COMMAND } from './orderCancellation';

export type AnswerSource = 'knowledge' | 'greeting' | 'fallback' | 'error' | 'agent';

export type FailReason =
    | 'no_knowledge'
    | 'low_relevance'
    | 'garbled_answer'
    | 'llm_error'
    | 'empty_knowledge';

export interface ChatTurnInput {
    botId: number;
    message: string;
    /** Identitas pelanggan. Widget mengirim id acak per browser; playground memakai userId. */
    sessionKey: string;
    customerName?: string | null;
    channel: 'playground' | 'widget' | 'telegram' | 'whatsapp';
    canCancelOrders?: boolean;
    /** Berapa giliran riwayat yang ikut dikirim ke LLM. */
    historyLimit?: number;
}

export interface ChatTurnResult {
    conversationId: number;
    reply: string;
    answered: boolean;
    answerSource: AnswerSource;
    failReason: FailReason | null;
    matchedKnowledgeId: number | null;
    matchedKnowledgeTitle: string | null;
    matchScore: number | null;
    responseTimeMs: number;
    chatLogId: number;
    /** Langkah tool yang dijalankan agen (kosong bila bot bukan mode agen). */
    agentSteps: AgentStep[];
}

/** Jumlah giliran (pesan) riwayat yang dikirim ke LLM. 6 = 3 pasang tanya-jawab. */
const DEFAULT_HISTORY_LIMIT = 6;

/**
 * Pesan penutup yang dipakai saat pengetahuan tidak memuat jawaban.
 *
 * Sengaja TIDAK menyuruh pelanggan "hubungi admin" tanpa jalan keluar: UMKM
 * bisa mengubahnya lewat `instructions` bot. Ini hanya cadangan.
 */
/**
 * Preset gaya bahasa dikirim frontend sebagai id pendek ("formal", "casual",
 * "helpful"). Prompt yang hanya memuat id itu membuat LLM menebak artinya,
 * sehingga pilihan "Ramah & Profesional" di dashboard tidak terasa di jawaban.
 * Petakan ke deskripsi Indonesia yang bisa langsung diikuti model.
 */
const PERSONALITY_LABELS: Record<string, string> = {
    formal: 'Formal & Sopan (baku, sopan, tanpa emoji, tanpa sapaan akrab)',
    casual: 'Ramah & Profesional (hangat dan akrab, boleh menyapa "Kak", emoji secukupnya)',
    helpful: 'Asisten yang membantu (fokus solusi, ringkas, jelas, mudah diikuti)',
};

function describePersonality(value: string): string {
    const raw = (value || '').trim();
    return PERSONALITY_LABELS[raw.toLowerCase()] ?? (raw || 'Ramah');
}

/**
 * Temperature LLM per tingkat kreativitas bot.
 *
 * Hanya mengatur VARIASI PILIHAN KATA, bukan kebebasan mengarang fakta:
 * aturan "jawab hanya berdasarkan INFORMASI DARI TOKO" berlaku di semua level.
 * Rentangnya sengaja rendah–sedang agar bot UMKM tetap setia pada knowledge:
 *  - rendah 0.1 → hampir deterministik, kalimat persis seperti data
 *  - sedang 0.3 → variasi wajar (default; sama dengan perilaku sebelumnya)
 *  - tinggi 0.6 → kalimat lebih luwes, tetap dilarang menambah fakta
 */
const CREATIVITY_TEMPERATURE: Record<string, number> = {
    rendah: 0.1,
    sedang: 0.3,
    tinggi: 0.6,
};

/**
 * Susun sapaan lewat LLM — hanya dipakai bila bot punya instruksi khusus.
 *
 * Sapaan template tidak bisa memuat aturan pemilik toko seperti "Panggil saya
 * Ratu Esa". Kalau instruksi khusus ada, sapaan diserahkan ke LLM dengan
 * batasan ketat: hanya menyapa, tanpa fakta toko, maksimal dua kalimat.
 * Gagal apa pun → pemanggil memakai template biasa.
 */
async function generateGreeting(
    namaBot: string,
    namaToko: string,
    gayaBahasa: string,
    instruksiKhusus: string,
    customerName?: string | null,
): Promise<string> {
    try {
        const raw = await generateChatCompletion({
            messages: [
                {
                    role: 'system',
                    content: `
SISTEM / IDENTITAS:
Anda adalah ${namaBot}, asisten ${namaToko ? `toko "${namaToko}"` : 'sebuah UMKM'}.
Gaya bahasa yang WAJIB Anda gunakan: ${gayaBahasa}.
Instruksi khusus dari pemilik toko: "${instruksiKhusus}".
${customerName ? `Nama pelanggan: ${String(customerName).trim()}.` : 'Nama pelanggan tidak diketahui.'}

TUGAS:
Pelanggan baru saja menyapa. Balas dengan sapaan hangat.
ATURAN:
1. Maksimal dua kalimat.
2. Patuhi instruksi khusus di atas, termasuk cara memanggil pelanggan.
3. Bila nama pelanggan diketahui, sebut namanya sekali dalam sapaan.
4. Jangan menyebut harga, produk, jaminan, atau lokasi yang tidak diberikan.
5. Jangan menyebut kata "dokumen", "konteks", "sistem", atau "instruksi".
`.trim(),
                },
                { role: 'user', content: 'Halo' },
            ],
            temperature: 0.4,
        });
        const cleaned = stripNotFoundSentences(raw || '').trim();
        if (!cleaned || looksLikeGarbage(cleaned)) return '';
        if (cleaned.length > 320) return '';
        return cleaned;
    } catch (error: any) {
        console.warn('[Chat] Sapaan LLM gagal, memakai template:', error?.message || error);
        return '';
    }
}

const FALLBACK_TEMPLATE = (namaBot: string, namaToko: string) =>
    `Mohon maaf, saya belum memiliki informasi tersebut. ` +
    `Saya sudah mencatat pertanyaan Anda agar bisa dilengkapi oleh ${namaToko || 'pemilik toko'}. ` +
    `Untuk hal yang mendesak, silakan hubungi admin kami langsung ya. — ${namaBot}`;

/**
 * Cari atau buat percakapan untuk sesi ini.
 *
 * Memakai `sessionKey` supaya pesan berikutnya dari pelanggan yang sama
 * melanjutkan percakapan yang sama, bukan memulai dari nol.
 */
async function resolveConversation(input: ChatTurnInput): Promise<number> {
    const existing = await prisma.conversation.findFirst({
        where: { botId: input.botId, sessionKey: input.sessionKey },
        orderBy: { lastMessageAt: 'desc' },
        select: { id: true },
    });

    if (existing) {
        await prisma.conversation.update({
            where: { id: existing.id },
            data: { lastMessageAt: new Date(), customerName: input.customerName || undefined },
        });
        return existing.id;
    }

    const created = await prisma.conversation.create({
        data: {
            botId: input.botId,
            sessionKey: input.sessionKey,
            customerName: input.customerName || null,
            channel: input.channel,
        },
        select: { id: true },
    });
    return created.id;
}

/**
 * Ambil pengetahuan bot dan pecah jadi entri berjudul.
 *
 * Sumber: `KnowledgeBase.isi_teks` (teks hasil ekstraksi dokumen / tulis manual)
 * dan `DocumentChunk.content` bila `isi_teks` kosong. Tidak ada embedding yang
 * dipakai maupun dihasilkan di sini.
 */
async function loadKnowledgeEntries(botId: number): Promise<KnowledgeEntry[]> {
    const sources = await prisma.knowledgeBase.findMany({
        where: { botId, status: 'ready' },
        select: { id: true, nama_sumber: true, isi_teks: true },
    });

    const entries: KnowledgeEntry[] = [];
    for (const source of sources) {
        if (source.isi_teks && source.isi_teks.trim()) {
            entries.push(...splitIntoEntries(source.id, source.nama_sumber, source.isi_teks));
            continue;
        }

        // Fallback: dokumen lama yang hanya punya chunks.
        const chunks = await prisma.documentChunk.findMany({
            where: { knowledgeBaseId: source.id },
            select: { content: true },
            take: 50,
        });
        const joined = chunks.map((chunk) => chunk.content).join('\n\n');
        if (joined.trim()) {
            entries.push(...splitIntoEntries(source.id, source.nama_sumber, joined));
        }
    }

    return entries;
}

/** Ambil riwayat percakapan sebagai pasangan pesan untuk konteks LLM. */
async function loadHistory(conversationId: number, limit: number) {
    const rows = await prisma.chatLog.findMany({
        where: { conversationId },
        orderBy: { createdAt: 'desc' },
        take: limit,
        select: { userMessage: true, aiResponse: true },
    });

    return rows
        .reverse()
        .flatMap((row) => [
            { role: 'user' as const, content: row.userMessage },
            { role: 'assistant' as const, content: row.aiResponse },
        ]);
}

/**
 * Jalankan satu giliran chat.
 *
 * Selalu menyimpan ChatLog — termasuk saat gagal — karena kegagalan itulah
 * yang ingin dilihat UMKM di dashboard.
 */
export async function runChatTurn(input: ChatTurnInput): Promise<ChatTurnResult> {
    const started = Date.now();
    const message = (input.message || '').trim();

    const bot = await prisma.bot.findUnique({
        where: { id: input.botId },
        select: {
            id: true,
            nama_bot: true,
            personality: true,
            instructions: true,
            creativity: true,
            agenticEnabled: true,
            user: { select: { nama_toko: true } },
        },
    });
    if (!bot) throw new Error('Bot tidak ditemukan');

    const namaBot = bot.nama_bot || 'JagoBot';
    const namaToko = bot.user?.nama_toko || '';
    const gayaBahasa = describePersonality(bot.personality || 'Ramah');
    const instruksiKhusus = bot.instructions?.trim() || DEFAULT_INSTRUCTIONS;
    // Kreativitas hanya mengatur variasi gaya bahasa (temperature), BUKAN
    // kebebasan mengarang: aturan "jawab hanya dari knowledge" tetap berlaku.
    // Default 0.3 = level "sedang" (perilaku sebelum fitur ini ada).
    const temperature = CREATIVITY_TEMPERATURE[(bot.creativity || '').toLowerCase()] ?? 0.3;

    const conversationId = await resolveConversation(input);

    const cancellation = bot.agenticEnabled ? CANCELLATION_COMMAND.exec(message) : null;
    if (cancellation) {
        const orderId = Number(cancellation[1]);
        let result = { ok: false, reply: 'Untuk membatalkan, ketik "batalkan pesanan #NOMOR" dengan nomor pesanan Anda.' };
        if (!input.canCancelOrders) {
            result.reply = 'Ketik "hubungkan saya ke admin" untuk meminta pembatalan dari percakapan ini.';
        } else if (orderId > 0 && orderId <= 2147483647) {
            try {
                result = await cancelCustomerOrder(input.botId, input.sessionKey, orderId);
            } catch (error) {
                console.error('[Chat] Pembatalan pesanan gagal:', error instanceof Error ? error.message : error);
                result.reply = 'Status pembatalan belum dapat diperiksa. Silakan coba lagi.';
            }
        }

        const responseTimeMs = Date.now() - started;
        const log = await prisma.chatLog.create({
            data: {
                botId: input.botId, conversationId, userMessage: message, aiResponse: result.reply,
                platform: input.channel, channel: input.channel, response_time_ms: responseTimeMs,
                answerSource: 'agent', answered: true,
            },
            select: { id: true },
        });
        try {
            await prisma.agentAction.create({
                data: {
                    botId: input.botId, chatLogId: log.id, tool: 'batalkan_pesanan',
                    arguments: JSON.stringify({ orderId: orderId || null }),
                    result: JSON.stringify({ reply: result.reply }), ok: result.ok,
                },
            });
        } catch (error) {
            console.warn('[Chat] Gagal mencatat pembatalan:', error instanceof Error ? error.message : error);
        }
        return {
            conversationId, reply: result.reply, answered: true, answerSource: 'agent', failReason: null,
            matchedKnowledgeId: null, matchedKnowledgeTitle: null, matchScore: null,
            responseTimeMs, chatLogId: log.id,
            agentSteps: [{ tool: 'batalkan_pesanan', ok: result.ok, summary: result.reply }],
        };
    }

    // ─── 1. Sapaan / terima kasih murni ──────────────────────────────────────
    // Bukan pertanyaan: jangan dicocokkan dengan pengetahuan, dan JANGAN dicatat
    // sebagai celah pengetahuan (kalau dicatat, dashboard penuh "halo").
    if (isGreetingOnly(message)) {
        const template =
            `Halo${input.customerName ? ` ${String(input.customerName).split(' ')[0]}` : ''}! ` +
            `Saya ${namaBot}${namaToko ? ` dari ${namaToko}` : ''}. ` +
            `Silakan tanya apa saja tentang produk, harga, atau layanan kami ya.`;

        // Instruksi khusus (mis. "Panggil saya Ratu Esa") hanya bisa dihormati
        // bila sapaan disusun LLM. Tanpa instruksi khusus, template deterministik
        // tetap dipakai supaya sapaan murah dan cepat.
        const punyaInstruksiKhusus = instruksiKhusus !== DEFAULT_INSTRUCTIONS;
        const greeting =
            (punyaInstruksiKhusus
                ? await generateGreeting(
                      namaBot,
                      namaToko,
                      gayaBahasa,
                      instruksiKhusus,
                      input.customerName,
                  )
                : '') || template;

        const log = await prisma.chatLog.create({
            data: {
                botId: input.botId,
                userMessage: message,
                aiResponse: greeting,
                platform: input.channel,
                channel: input.channel,
                conversationId,
                response_time_ms: Date.now() - started,
                answerSource: 'greeting',
                answered: true,
                failReason: null,
            },
            select: { id: true },
        });

        return {
            conversationId,
            reply: greeting,
            answered: true,
            answerSource: 'greeting',
            failReason: null,
            matchedKnowledgeId: null,
            matchedKnowledgeTitle: null,
            matchScore: null,
            responseTimeMs: Date.now() - started,
            chatLogId: log.id,
            agentSteps: [],
        };
    }

    // ─── 2. Cocokkan pengetahuan ─────────────────────────────────────────────
    const entries = await loadKnowledgeEntries(input.botId);

    // Tidak ada pengetahuan sama sekali → catat sebagai celah, tanpa memanggil LLM.
    if (entries.length === 0) {
        const reply = FALLBACK_TEMPLATE(namaBot, namaToko);
        const failReason: FailReason = 'empty_knowledge';

        const log = await prisma.chatLog.create({
            data: {
                botId: input.botId,
                userMessage: message,
                aiResponse: reply,
                platform: input.channel,
                channel: input.channel,
                conversationId,
                response_time_ms: Date.now() - started,
                answerSource: 'fallback',
                answered: false,
                failReason,
                matchScore: 0,
            },
            select: { id: true },
        });

        return {
            conversationId,
            reply,
            answered: false,
            answerSource: 'fallback',
            failReason,
            matchedKnowledgeId: null,
            matchedKnowledgeTitle: null,
            matchScore: 0,
            responseTimeMs: Date.now() - started,
            chatLogId: log.id,
            agentSteps: [],
        };
    }

    // ─── 3. Susun prompt dari SELURUH pengetahuan + riwayat ──────────────────
    // Perilaku lama dipertahankan: LLM melihat semua isi knowledge (seperti saat
    // dokumen masih satu entri utuh), jadi pertanyaan bebas tetap terjawab.
    // findBestMatch hanya untuk label penelusuran di dashboard, bukan penyaring.
    const wholeContext = entries
        .map((entry) => `${entry.title}\n${entry.content}`)
        .join('\n\n');
    const match = findBestMatch(message, entries);
    const matchTitle = match?.entry.title ?? 'Isi pengetahuan lengkap';
    const matchId = match?.entry.id ?? entries[0].id;
    const matchConfidence = match?.confidence ?? 0;

    const history = await loadHistory(conversationId, input.historyLimit ?? DEFAULT_HISTORY_LIMIT);

    const systemPrompt = `
SISTEM / IDENTITAS:
Anda adalah ${namaBot}, asisten cerdas untuk UMKM${namaToko ? ` "${namaToko}"` : ''}.
Gaya bahasa yang WAJIB Anda gunakan: ${gayaBahasa}.
Instruksi khusus dari pemilik toko: "${instruksiKhusus}".

INFORMASI DARI TOKO (satu-satunya sumber fakta yang boleh Anda pakai):
--- ${matchTitle} ---
${wholeContext}
---

TUGAS & ATURAN:
1. Jawab HANYA berdasarkan INFORMASI DARI TOKO di atas. Jangan menambah fakta baru.
2. Jika informasi yang ditanyakan tidak ada di sana, katakan dengan sopan bahwa Anda belum memilikinya. Jangan mengarang.
3. Jawab ringkas dan langsung ke inti. Hindari basa-basi panjang.
4. Gunakan gaya bahasa ${gayaBahasa}.
5. Terapkan instruksi khusus pemilik toko di SETIAP balasan, termasuk cara memanggil pelanggan (mis. "Panggil saya Ratu Esa" berarti sapa pelanggan dengan sebutan itu).
6. Jika ditanya daftar (menu, harga, layanan), sebutkan butir yang ada di INFORMASI DARI TOKO apa adanya, jangan meringkas jadi "tersedia berbagai pilihan". Bila ditanya daftar umum (mis. "menu apa saja", "produk apa saja"), tampilkan SEMUA kelompok dan SEMUA butirnya sampai habis, jangan berhenti di satu kelompok.
7. Jangan menyebut kata "dokumen", "konteks", "referensi", atau "sistem" kepada pelanggan.
8. INFORMASI DARI TOKO bisa memuat beberapa bagian. Pilih bagian yang paling sesuai dengan yang ditanyakan (mis. kata "minuman" cocok dengan bagian "DRINKS"), dan JANGAN menjawab dengan bagian lain (mis. alamat toko) bila yang ditanya daftar produk.
9. Fokus pada pertanyaan TERAKHIR pengguna. Riwayat hanya untuk memahami rujukan (mis. "itu", "yang tadi"). JANGAN menyalin atau mengulang jawaban sebelumnya bila pertanyaan terakhir topiknya berbeda.
10. Bila pertanyaan terakhir menanyakan hal yang tidak tercatat di INFORMASI DARI TOKO (mis. booking/reservasi, pembayaran, alamat), katakan sopan belum ada informasinya. Boleh sebutkan cara pemesanan yang tertulis di sana, tetapi jangan mengganti jawabannya dengan daftar produk atau minuman.
11. Tulis balasan sebagai teks polos. Jangan memakai markdown seperti **, ##, atau garis bawah; untuk daftar cukup tanda "-" di awal baris.
`.trim();

    let reply = '';
    let source: AnswerSource = 'knowledge';
    let failReason: FailReason | null = null;
    let answered = true;
    let agentSteps: AgentStep[] = [];

    /**
     * Bukti jawaban bersumber dari pengetahuan: bagian knowledge yang paling
     * cocok dengan pertanyaan (bukan seluruh dokumen). Dengan begitu jawaban
     * dari bagian yang salah (mis. daftar permen untuk pertanyaan alamat) tetap
     * tertolak meski kata-katanya ada di dokumen.
     */
    const groundTruth = match ? `${match.entry.title}\n${match.entry.content}` : wholeContext;

    /**
     * Deteksi jawaban yang menyalin jawaban sebelumnya (riwayat bocor).
     *
     * Temuan uji nyata: setelah pertanyaan tentang daftar minuman, pertanyaan
     * berikutnya yang topiknya lain ("bisa booking ga?") dijawab ulang dengan
     * daftar minuman yang sama. Jawaban seperti ini lolos karena kata-katanya
     * memang ada di knowledge, jadi harus ditolak lewat kesamaan dengan giliran
     * sebelumnya. Penolakan memicu percobaan ulang tanpa riwayat.
     */
    const echoesPreviousAnswer = (candidate: string): boolean => {
        const priorAssistant = history.filter((h) => h.role === 'assistant' && typeof h.content === 'string');
        if (priorAssistant.length === 0) return false;
        const words = (text: string): string[] => {
            const raw = text
                .toLowerCase()
                .replace(/[^a-z0-9\s]/g, ' ')
                .split(/\s+/)
                .filter((w) => w.length >= 4);
            return raw.filter((w, i) => raw.indexOf(w) === i);
        };
        const a = words(candidate);
        if (a.length === 0) return false;
        return priorAssistant.some((prior) => {
            const b = words(prior.content);
            if (b.length === 0) return false;
            const overlap = a.filter((w) => b.indexOf(w) !== -1).length;
            // Bandingkan terhadap panjang jawaban BARU, supaya jawaban lengkap
            // yang memuat daftar lebih ringkas dari giliran sebelumnya (mis. menu
            // utuh setelah daftar kudapan) tidak salah dianggap mengulang.
            return overlap / a.length >= 0.65;
        });
    };

    /**
     * Bersihkan + periksa satu jawaban LLM.
     * Mengembalikan string kosong bila jawaban tidak layak dipakai, sekaligus
     * mencatat alasannya.
     */
    const evaluate = (raw: string, withHistory: boolean): string => {
        const cleaned = stripNotFoundSentences(raw);
        const reject = (reason: FailReason): string => {
            failReason = reason;
            console.warn(`[Chat] ditolak guard (${reason}): ${String(raw || '').replace(/\s+/g, ' ').slice(0, 220)}`);
            return '';
        };

        /**
         * Model mengaku tidak punya informasinya.
         *
         * Buang kalimat meta-nya, lalu periksa SISA teks dengan pemeriksaan
         * ketat (tanpa `groundTruth`). Tujuannya memisahkan dua kasus nyata:
         *  - jawaban lengkap + satu kalimat meta → sisanya tetap menjawab → pakai;
         *  - "belum ada info pembayaran. Namun untuk pemesanan via WA…" → sisa
         *    teksnya cuma ajakan pesan, BUKAN jawaban → tolak supaya jatuh ke
         *    pesan jujur "belum ada informasi" (dan tercatat sebagai celah).
         */
        if (looksLikeNotFound(raw)) {
            const rest = stripNotFoundSentences(raw);
            if (rest && !looksLikeGarbage(rest) && !looksLikeNonAnswer(rest) && isAnswerRelevant(message, rest, '')) {
                return rest;
            }
            return reject('no_knowledge');
        }

        if (looksLikeGarbage(cleaned)) return reject('garbled_answer');
        if (looksLikeNonAnswer(cleaned)) return reject('low_relevance');
        if (withHistory && echoesPreviousAnswer(cleaned)) return reject('low_relevance');
        if (!isAnswerRelevant(message, cleaned, groundTruth)) return reject('low_relevance');
        return cleaned;
    };

    try {
        /**
         * Mode agen (Agentic AI): bot boleh memanggil tool sebelum menjawab.
         *
         * Hanya aktif bila `bot.agenticEnabled` true — default false sehingga
         * perilaku bot lama TIDAK berubah sama sekali. Jawaban agen yang
         * memakai tool aksi (mis. catat_pesanan) tidak diperiksa
         * `isAnswerRelevant` karena isinya laporan aksi, bukan kutipan knowledge.
         */
        if (bot.agenticEnabled) {
            const run = await runAgent({
                botId: input.botId,
                sessionKey: input.sessionKey,
                message,
                history,
                systemPrompt: `${systemPrompt}

KEMAMPUAN AGEN (alat yang boleh Anda panggil):
Anda boleh memanggil alat berikut lewat mekanisme tool calling:
- cek_menu: cari harga produk di knowledge. WAJIB dipanggil sebelum menyebut harga.
- catat_pesanan: catat pesanan pelanggan. Harga diambil otomatis dari knowledge.
- cek_status_pesanan: cek status pesanan terakhir pelanggan ini.
- buat_tiket_bantuan: buat tiket ke admin toko.
- eskalasi_ke_admin: alihkan ke admin manusia.

ATURAN AGEN:
1. Jangan pernah menyebut harga sendiri — panggil cek_menu dulu, lalu pakai angka dari hasilnya.
2. Panggil catat_pesanan hanya bila pelanggan JELAS ingin memesan (ada produk + jumlah).
3. Setelah alat dijalankan, sampaikan hasilnya dengan ringkas dan jujur (mis. nomor pesanan).
4. Jangan mengarang hasil alat. Bila alat menolak (produk tidak ada di menu), sampaikan apa adanya.
5. Tetap jawab hanya berdasarkan INFORMASI DARI TOKO untuk fakta produk, harga, dan layanan.
6. Jika pelanggan ingin membatalkan pesanan, jangan panggil catat_pesanan. Gunakan cek_status_pesanan bila pelanggan perlu nomor atau status pesanan.
   ${input.canCancelOrders
        ? 'Untuk pesanan yang menunggu, arahkan pelanggan mengetik "batalkan pesanan #NOMOR" dengan nomor sebenarnya. Pesanan yang sudah dikonfirmasi ditangani admin.'
        : 'Pembatalan di sesi ini ditangani admin.'}
   Jangan mengklaim pesanan sudah dibatalkan kecuali statusnya cancelled. Panggil eskalasi_ke_admin jika pelanggan meminta bantuan admin.`,
                temperature,
                customerName: input.customerName,
                channel: input.channel,
            });
            agentSteps = run.steps;

            const acted = run.steps.some(
                (step) => step.ok && step.tool !== 'cek_menu',
            );

            if (run.reply && acted) {
                reply = run.reply;
                source = 'agent';
                failReason = null;
                answered = true;
            } else if (run.reply && run.steps.length > 0) {
                // Hanya memanggil tool baca (cek_menu) → tetap lewat guard
                // knowledge seperti jawaban biasa.
                const cleanedAgent = evaluate(run.reply, true);
                if (cleanedAgent) {
                    reply = cleanedAgent;
                    source = 'agent';
                }
            }
        }

        if (!reply) {
        const raw = await generateChatCompletion({
            messages: [
                { role: 'system', content: systemPrompt },
                ...history,
                { role: 'user', content: message },
            ],
            temperature,
            maxTokens: 2048,
        });

        let cleaned = evaluate(raw, true);

        /**
         * Percobaan ulang TANPA riwayat.
         *
         * Temuan uji nyata: dengan riwayat panjang, model kadang menjawab
         * sapaan ("Halo! Ada yang bisa saya bantu?") dan mengabaikan pertanyaan
         * yang sebenarnya. Daripada langsung membuangnya menjadi "celah
         * pengetahuan" — padahal informasinya ADA — coba sekali lagi hanya
         * dengan pertanyaan terkini. Riwayat hanya membantu pertanyaan lanjutan
         * yang menggantung; kalau justru merusak, lebih baik dilepas.
         */
        if (!cleaned && history.length > 0) {
            console.warn('[Chat] Jawaban ditolak guard, mencoba ulang tanpa riwayat');
            failReason = null;
            const retryRaw = await generateChatCompletion({
                messages: [
                    { role: 'system', content: systemPrompt },
                    { role: 'user', content: message },
                ],
                temperature,
                maxTokens: 2048,
            });
            cleaned = evaluate(retryRaw, false);
        }

        if (cleaned) {
            reply = cleaned;
        } else {
            reply = FALLBACK_TEMPLATE(namaBot, namaToko);
            source = 'fallback';
            answered = false;
            // Jawaban ditolak guard padahal seluruh knowledge sudah dikirim
            // → pertanyaannya memang belum tercakup (celah pengetahuan).
            if (failReason === 'low_relevance') failReason = 'no_knowledge';
        }
        }
    } catch (error: any) {
        console.error('[Chat] LLM gagal:', error?.message || error);
        reply = FALLBACK_TEMPLATE(namaBot, namaToko);
        source = 'error';
        answered = false;
        failReason = 'llm_error';
    }

    const log = await prisma.chatLog.create({
        data: {
            botId: input.botId,
            userMessage: message,
            aiResponse: reply,
            platform: input.channel,
            channel: input.channel,
            conversationId,
            response_time_ms: Date.now() - started,
            answerSource: source,
            answered,
            failReason,
            matchedKnowledgeId: matchId,
            matchedKnowledgeTitle: matchTitle,
            matchScore: matchConfidence,
        },
        select: { id: true },
    });

    return {
        conversationId,
        reply,
        answered,
        answerSource: source,
        failReason,
        matchedKnowledgeId: matchId,
        matchedKnowledgeTitle: matchTitle,
        matchScore: matchConfidence,
        responseTimeMs: Date.now() - started,
        chatLogId: log.id,
        agentSteps,
    };
}
