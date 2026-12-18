import { Request, Response } from 'express';
import prisma from '../lib/prisma';
import { recordTokenUsage, estimateTokens } from '../middleware/quotaMiddleware';
import { logApiUsage } from '../lib/usageLog';
import { runChatTurn } from '../lib/chatEngine';
import { findOpenTicket } from '../lib/ticketDelivery';

/**
 * Chat dari dashboard (Playground).
 *
 * Sebelumnya controller ini menyusun sendiri prompt + retrieval embedding.
 * Sekarang seluruh logika jawaban ada di `lib/chatEngine.ts` supaya perilaku
 * playground, widget, dan Telegram identik.
 */
export const handleIncomingChat = async (req: Request, res: Response) => {
    try {
        const { botId, customerName, message, sessionKey } = req.body;

        if (!botId || !message) {
            return res.status(400).json({ status: 'error', message: 'botId dan message wajib diisi.' });
        }

        const botExists = await prisma.bot.findUnique({
            where: { id: Number(botId) },
            select: { id: true },
        });
        if (!botExists) {
            return res.status(404).json({ status: 'error', message: 'Bot tidak ditemukan' });
        }

        const userId = (req as any).user?.id || (req as any).user?.userId;
        const ownSessionKey = `playground-${userId || 'anon'}-${botId}`;
        const resolvedSessionKey = String(sessionKey || ownSessionKey);

        /**
         * Handover ke admin: bila sesi ini punya tiket terbuka, pesan masuk
         * TicketMessage dan bot berhenti menjawab — sama seperti widget dan
         * Telegram. Tanpa ini, eskalasi dari Playground tidak dihormati.
         */
        const openTicket = await findOpenTicket(Number(botId), resolvedSessionKey);
        if (openTicket) {
            await prisma.ticketMessage.create({
                data: { ticketId: openTicket.id, sender: 'customer', body: String(message).slice(0, 4000) },
            });
            return res.status(200).json({
                status: 'success',
                data: {
                    id: openTicket.id,
                    botId: Number(botId),
                    userMessage: String(message),
                    aiResponse: 'Terima kasih, pesan Anda sudah diteruskan ke admin kami. Mohon tunggu balasan ya.',
                    platform: 'playground',
                    answered: true,
                    answerSource: 'human_handover',
                    ticketId: openTicket.id,
                    agentSteps: [],
                },
            });
        }

        const turn = await runChatTurn({
            botId: Number(botId),
            message: String(message),
            // Playground: satu percakapan per bot per pengguna dashboard, supaya
            // riwayat uji coba tidak tercampur dengan pelanggan sungguhan.
            sessionKey: resolvedSessionKey,
            customerName: customerName || null,
            channel: 'playground',
            canCancelOrders: Boolean(userId) && resolvedSessionKey === ownSessionKey,
        });

        const tokenCount = estimateTokens(String(message)) + estimateTokens(turn.reply);

        if (userId) {
            recordTokenUsage(Number(userId), tokenCount).catch((err: any) =>
                console.warn('[Quota] Failed to record token usage:', err?.message),
            );
        }

        logApiUsage({
            userId: userId ? Number(userId) : null,
            botId: Number(botId),
            endpoint: '/api/chat/send',
            promptTokens: estimateTokens(String(message)),
            completionTokens: estimateTokens(turn.reply),
            statusCode: 200,
            latencyMs: turn.responseTimeMs,
        });

        return res.status(200).json({
            status: 'success',
            data: {
                id: turn.chatLogId,
                botId: Number(botId),
                userMessage: String(message),
                aiResponse: turn.reply,
                platform: 'playground',
                conversationId: turn.conversationId,
                response_time_ms: turn.responseTimeMs,
                tokenCount,
                // Penanda kualitas — dipakai playground untuk memberi peringatan
                // kecil "bot belum punya info ini" kepada pemilik toko.
                answered: turn.answered,
                answerSource: turn.answerSource,
                failReason: turn.failReason,
                matchedKnowledgeTitle: turn.matchedKnowledgeTitle,
                matchScore: turn.matchScore,
                // Jejak langkah agen (kosong bila bot bukan mode agen).
                agentSteps: turn.agentSteps,
            },
        });
    } catch (error: any) {
        console.error('[Chat] Gagal memproses pesan:', error?.message || error);
        return res.status(500).json({ message: 'Gagal memproses pesan', error: error?.message });
    }
};
