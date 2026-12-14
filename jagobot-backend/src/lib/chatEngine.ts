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
    looksLikeNotFound,
    stripNotFoundSentences,
} from './answerQuality';
import { findBestMatch, splitIntoEntries, type KnowledgeEntry } from './knowledgeMatch';

export type AnswerSource = 'knowledge' | 'greeting' | 'fallback' | 'error';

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
}

/** Jumlah giliran (pesan) riwayat yang dikirim ke LLM. 6 = 3 pasang tanya-jawab. */
const DEFAULT_HISTORY_LIMIT = 6;

/**
 * Pesan penutup yang dipakai saat pengetahuan tidak memuat jawaban.
 *
 * Sengaja TIDAK menyuruh pelanggan "hubungi admin" tanpa jalan keluar: UMKM
 * bisa mengubahnya lewat `instructions` bot. Ini hanya cadangan.
 */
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
            user: { select: { nama_toko: true } },
        },
    });
    if (!bot) throw new Error('Bot tidak ditemukan');

    const namaBot = bot.nama_bot || 'JagoBot';
    const namaToko = bot.user?.nama_toko || '';
    const gayaBahasa = bot.personality || 'Ramah';
    const instruksiKhusus = bot.instructions?.trim() || DEFAULT_INSTRUCTIONS;

    const conversationId = await resolveConversation(input);

    // ─── 1. Sapaan / terima kasih murni ──────────────────────────────────────
    // Bukan pertanyaan: jangan dicocokkan dengan pengetahuan, dan JANGAN dicatat
    // sebagai celah pengetahuan (kalau dicatat, dashboard penuh "halo").
    if (isGreetingOnly(message)) {
        const greeting =
            `Halo${input.customerName ? ` ${String(input.customerName).split(' ')[0]}` : ''}! ` +
            `Saya ${namaBot}${namaToko ? ` dari ${namaToko}` : ''}. ` +
            `Silakan tanya apa saja tentang produk, harga, atau layanan kami ya.`;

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
        };
    }

    // ─── 2. Cocokkan pengetahuan ─────────────────────────────────────────────
    const entries = await loadKnowledgeEntries(input.botId);
    const match = findBestMatch(message, entries);

    // Tidak ada pengetahuan yang cukup cocok → langsung catat sebagai celah.
    // Tidak perlu memanggil LLM: tanpa dasar, LLM hanya akan mengarang.
    if (!match) {
        const reply = FALLBACK_TEMPLATE(namaBot, namaToko);
        const failReason: FailReason = entries.length === 0 ? 'empty_knowledge' : 'no_knowledge';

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
        };
    }

    // ─── 3. Susun prompt dari pengetahuan yang cocok + riwayat ───────────────
    const history = await loadHistory(conversationId, input.historyLimit ?? DEFAULT_HISTORY_LIMIT);

    const systemPrompt = `
SISTEM / IDENTITAS:
Anda adalah ${namaBot}, asisten cerdas untuk UMKM${namaToko ? ` "${namaToko}"` : ''}.
Gaya bahasa yang WAJIB Anda gunakan: ${gayaBahasa}.
Instruksi khusus dari pemilik toko: "${instruksiKhusus}".

INFORMASI DARI TOKO (satu-satunya sumber fakta yang boleh Anda pakai):
---
${match.entry.content}
---

TUGAS & ATURAN:
1. Jawab HANYA berdasarkan INFORMASI DARI TOKO di atas. Jangan menambah fakta baru.
2. Jika informasi yang ditanyakan tidak ada di sana, katakan dengan sopan bahwa Anda belum memilikinya. Jangan mengarang.
3. Jawab ringkas dan langsung ke inti. Hindari basa-basi panjang.
4. Gunakan gaya bahasa ${gayaBahasa}.
5. Jangan menyebut kata "dokumen", "konteks", "referensi", atau "sistem" kepada pelanggan.
`.trim();

    let reply: string;
    let source: AnswerSource = 'knowledge';
    let failReason: FailReason | null = null;
    let answered = true;

    /**
     * Bersihkan + periksa satu jawaban LLM.
     * Mengembalikan string kosong bila jawaban tidak layak dipakai, sekaligus
     * mencatat alasannya.
     */
    const evaluate = (raw: string): string => {
        const cleaned = stripNotFoundSentences(raw);
        if (looksLikeGarbage(cleaned)) {
            failReason = 'garbled_answer';
            return '';
        }
        if (looksLikeNotFound(cleaned)) {
            failReason = 'no_knowledge';
            return '';
        }
        if (!isAnswerRelevant(message, cleaned)) {
            failReason = 'low_relevance';
            return '';
        }
        return cleaned;
    };

    try {
        const raw = await generateChatCompletion({
            messages: [
                { role: 'system', content: systemPrompt },
                ...history,
                { role: 'user', content: message },
            ],
            temperature: 0.3,
        });

        let cleaned = evaluate(raw);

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
                temperature: 0.3,
            });
            cleaned = evaluate(retryRaw);
        }

        if (cleaned) {
            reply = cleaned;
        } else {
            reply = FALLBACK_TEMPLATE(namaBot, namaToko);
            source = 'fallback';
            answered = false;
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
            matchedKnowledgeId: match.entry.id,
            matchedKnowledgeTitle: match.entry.title,
            matchScore: match.confidence,
        },
        select: { id: true },
    });

    return {
        conversationId,
        reply,
        answered,
        answerSource: source,
        failReason,
        matchedKnowledgeId: match.entry.id,
        matchedKnowledgeTitle: match.entry.title,
        matchScore: match.confidence,
        responseTimeMs: Date.now() - started,
        chatLogId: log.id,
    };
}
