import { Request, Response } from 'express';
import prisma from '../lib/prisma';
import { logApiUsage, estimateTokens, resolveBotOwner } from '../lib/usageLog';
import { recordTokenUsage } from '../middleware/quotaMiddleware';
import { runChatTurn } from '../lib/chatEngine';

/**
 * Chat publik dari Widget Web (Live Chat).
 *
 * Tanpa middleware autentikasi JWT — pelanggan toko tidak punya akun JagoBot.
 * Seluruh logika jawaban ada di `lib/chatEngine.ts` (sama dengan playground dan
 * Telegram) sehingga penanda kualitas jawaban ikut tercatat di sini.
 */
export const handlePublicChat = async (req: Request, res: Response) => {
    try {
        const { botId, customerName, message, sessionKey } = req.body;

        if (!botId || !message) {
            return res.status(400).json({ message: 'botId dan message wajib diisi.' });
        }

        const bot = await prisma.bot.findUnique({
            where: { id: Number(botId) },
            select: { id: true, nama_bot: true },
        });
        if (!bot) {
            return res.status(404).json({ message: 'Bot tidak ditemukan atau status tidak aktif.' });
        }

        /**
         * Kunci sesi widget.
         *
         * Widget mengirim `sessionKey` yang disimpan di localStorage browser
         * pelanggan, sehingga pesan berikutnya melanjutkan percakapan yang sama.
         * Bila widget versi lama tidak mengirimnya, dipakai gabungan nama+bot
         * supaya tetap ada pengelompokan (lebih baik daripada tidak sama sekali).
         */
        const resolvedSessionKey =
            String(sessionKey || '').trim() ||
            `${customerName || 'anonim'}-${Number(botId)}`;

        const turn = await runChatTurn({
            botId: Number(botId),
            message: String(message),
            sessionKey: resolvedSessionKey,
            customerName: customerName || null,
            channel: 'widget',
        });

        // Catat pemakaian API (Fase 4). Endpoint publik tidak punya token,
        // jadi pemilik bot dicari dari botId agar tetap bisa diatribusikan.
        const ownerId = await resolveBotOwner(Number(botId));
        if (ownerId) {
            await recordTokenUsage(ownerId, estimateTokens(String(message)) + estimateTokens(turn.reply));
        }
        logApiUsage({
            userId: ownerId,
            botId: Number(botId),
            endpoint: '/api/public/chat',
            promptTokens: estimateTokens(String(message)),
            completionTokens: estimateTokens(turn.reply),
            statusCode: 200,
            latencyMs: turn.responseTimeMs,
        });

        return res.json({
            // ─── Kontrak lama (WAJIB dipertahankan) ───────────────────────────
            // Widget yang sudah tertanam di website UMKM membaca `data.reply`
            // di level atas. Menghapusnya membuat widget rusak diam-diam:
            // balasan bot tidak pernah tampil. Data baru ditambahkan di `data`
            // tanpa mengubah bentuk lama.
            botId: Number(botId),
            customerName: customerName || 'Pelanggan JagoBot',
            reply: turn.reply,

            // ─── Data tambahan (aditif) ───────────────────────────────────────
            data: {
                id: turn.chatLogId,
                botId: Number(botId),
                aiResponse: turn.reply,
                conversationId: turn.conversationId,
                response_time_ms: turn.responseTimeMs,
                answered: turn.answered,
                answerSource: turn.answerSource,
                failReason: turn.failReason,
                matchedKnowledgeTitle: turn.matchedKnowledgeTitle,
                matchScore: turn.matchScore,
                agentSteps: turn.agentSteps,
            },
        });
    } catch (error: any) {
        console.error('[PublicChat] Gagal memproses pesan:', error?.message || error);
        return res.status(500).json({ message: 'Gagal memproses pesan', error: error?.message });
    }
};
