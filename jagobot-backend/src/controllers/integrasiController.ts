import { Request, Response } from 'express';
import prisma from '../lib/prisma';
import { logApiUsage, estimateTokens, resolveBotOwner } from '../lib/usageLog';
import { recordTokenUsage } from '../middleware/quotaMiddleware';
import { runChatTurn } from '../lib/chatEngine';
import { findOpenTicket } from '../lib/ticketDelivery';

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

        /**
         * Handover ke admin: bila sesi ini punya tiket terbuka, percakapan
         * dilayani manusia. Pesan pelanggan dicatat sebagai TicketMessage dan
         * bot tidak ikut menjawab — kalau bot tetap menjawab, eskalasi jadi palsu.
         */
        const openTicket = await findOpenTicket(Number(botId), resolvedSessionKey);
        if (openTicket) {
            await prisma.ticketMessage.create({
                data: { ticketId: openTicket.id, sender: 'customer', body: String(message).slice(0, 4000) },
            });
            return res.json({
                botId: Number(botId),
                customerName: customerName || 'Pelanggan JagoBot',
                reply: 'Terima kasih, pesan Anda sudah diteruskan ke admin kami. Mohon tunggu balasan ya.',
                data: {
                    id: openTicket.id,
                    botId: Number(botId),
                    aiResponse: 'Terima kasih, pesan Anda sudah diteruskan ke admin kami. Mohon tunggu balasan ya.',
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
            sessionKey: resolvedSessionKey,
            customerName: customerName || null,
            channel: 'widget',
            canCancelOrders: new RegExp(`^web-${bot.id}-[a-f0-9]{32}$`).test(resolvedSessionKey),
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

/**
 * GET /api/public/ticket/messages?botId=&sessionKey=&after=
 *
 * Polling widget untuk balasan admin. Tanpa ini balasan admin tersimpan di
 * database tetapi tidak pernah sampai ke jendela chat pelanggan.
 */
export const getPublicTicketMessages = async (req: Request, res: Response) => {
    try {
        const botId = Number(req.query.botId);
        const sessionKey = String(req.query.sessionKey || '').trim();
        const after = Number(req.query.after) || 0;

        if (!Number.isInteger(botId) || botId <= 0 || !sessionKey) {
            return res.status(400).json({ message: 'botId dan sessionKey wajib diisi.' });
        }

        const ticket = await prisma.supportTicket.findFirst({
            where: { botId, sessionKey },
            orderBy: { id: 'desc' },
            select: { id: true, status: true },
        });
        if (!ticket) return res.json({ data: { ticketId: null, status: null, messages: [] } });

        const messages = await prisma.ticketMessage.findMany({
            where: { ticketId: ticket.id, id: { gt: after }, sender: 'admin' },
            orderBy: { id: 'asc' },
            take: 20,
            select: { id: true, body: true, createdAt: true },
        });

        return res.json({ data: { ticketId: ticket.id, status: ticket.status, messages } });
    } catch (error: any) {
        console.error('[PublicTicket] Gagal memuat pesan:', error?.message || error);
        return res.status(500).json({ message: 'Gagal memuat pesan tiket.' });
    }
};
