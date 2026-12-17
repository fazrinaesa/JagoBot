/**
 * Pengiriman balasan admin ke pelanggan (tiket bantuan).
 *
 * Dua kanal yang didukung:
 *  - Telegram: kirim langsung lewat Bot API (`sendMessage`) memakai token bot
 *    pemilik tiket. `sessionKey` berbentuk `telegram-<chatId>`.
 *  - Widget: tidak ada koneksi persisten, jadi balasan disimpan di TicketMessage
 *    dan widget mengambilnya lewat polling `GET /api/public/ticket/messages`.
 */

import prisma from './prisma';
import CryptoJS from 'crypto-js';

const telegramSecret = () => {
    const secret = process.env.AI_CONFIG_SECRET || (process.env.JWT_SECRET !== 'jagobot-fallback-secret' ? process.env.JWT_SECRET : '');
    return secret && secret.length >= 32 ? secret : '';
};
const decrypt = (value: string) => CryptoJS.AES.decrypt(value, telegramSecret()).toString(CryptoJS.enc.Utf8);

/** Ambil chat id dari sessionKey `telegram-<id>`. */
export const telegramChatId = (sessionKey?: string | null): number | null => {
    const match = /^telegram-(-?\d+)$/.exec(String(sessionKey || '').trim());
    return match ? Number(match[1]) : null;
};

export interface DeliveryResult {
    delivered: boolean;
    channel: string;
    reason?: string;
}

/**
 * Tiket terbuka untuk sesi ini (bila ada).
 *
 * Selama tiket terbuka, percakapan dilayani admin — pesan pelanggan dicatat
 * sebagai TicketMessage, bukan dijawab LLM. Ini yang membuat eskalasi benar-benar
 * berarti "diserahkan ke manusia".
 */
export const findOpenTicket = async (botId: number, sessionKey: string) => {
    return prisma.supportTicket.findFirst({
        where: { botId, sessionKey, status: 'open' },
        orderBy: { id: 'desc' },
        select: { id: true },
    });
};

/**
 * Kirim balasan admin ke pelanggan sesuai kanal tiket.
 * Kegagalan pengiriman tidak melempar — balasan tetap tersimpan di DB.
 */
export const deliverAdminReply = async (ticketId: number, body: string): Promise<DeliveryResult> => {
    const ticket = await prisma.supportTicket.findUnique({
        where: { id: ticketId },
        select: { channel: true, sessionKey: true, botId: true },
    });
    if (!ticket) return { delivered: false, channel: 'unknown', reason: 'tiket tidak ditemukan' };

    const channel = ticket.channel || 'manual';

    if (channel === 'telegram') {
        const chatId = telegramChatId(ticket.sessionKey);
        if (!chatId || !ticket.botId) return { delivered: false, channel, reason: 'chat id tidak valid' };

        const connection = await prisma.telegramConnection.findUnique({
            where: { botId: ticket.botId },
            select: { botTokenEnc: true, status: true },
        });
        if (!connection || connection.status !== 'connected') {
            return { delivered: false, channel, reason: 'bot Telegram belum terhubung' };
        }

        try {
            const token = decrypt(connection.botTokenEnc);
            const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ chat_id: chatId, text: body.slice(0, 4000) }),
                signal: AbortSignal.timeout(10000),
            });
            const data = (await response.json()) as { ok?: boolean; description?: string };
            if (!response.ok || !data.ok) return { delivered: false, channel, reason: data.description || 'Telegram menolak pesan' };
            return { delivered: true, channel };
        } catch (error: any) {
            return { delivered: false, channel, reason: error?.message || 'gagal menghubungi Telegram' };
        }
    }

    if (channel === 'widget') {
        // Widget mengambil lewat polling — balasan sudah tersimpan di TicketMessage.
        return { delivered: true, channel };
    }

    return { delivered: false, channel, reason: 'kanal tidak mendukung balasan otomatis' };
};
