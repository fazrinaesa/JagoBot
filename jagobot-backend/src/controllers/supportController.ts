import { Request, Response } from 'express';
import prisma from '../lib/prisma';
import { deliverAdminReply } from '../lib/ticketDelivery';

/**
 * Pusat Bantuan — tiket bantuan.
 *
 * Menu "Kirim Tiket Bantuan" sebelumnya hanya membuka tautan mailto, sehingga
 * keluhan pengguna tidak pernah tercatat. Controller ini menyimpan tiket ke
 * database agar bisa ditindaklanjuti dan dilihat kembali oleh pengirimnya.
 */

const CATEGORIES = ['umum', 'teknis', 'pembayaran', 'pengetahuan'] as const;
const MAX_SUBJECT = 160;
const MAX_MESSAGE = 4000;

export const createSupportTicket = async (req: Request, res: Response) => {
    try {
        const userId = (req as any).user?.userId || (req as any).user?.id;
        if (!userId) return res.status(401).json({ message: 'Sesi tidak valid. Silakan masuk kembali.' });

        const subject = String(req.body?.subject ?? '').trim();
        const message = String(req.body?.message ?? '').trim();
        const categoryRaw = String(req.body?.category ?? 'umum').trim().toLowerCase();
        const category = (CATEGORIES as readonly string[]).includes(categoryRaw) ? categoryRaw : 'umum';

        if (subject.length < 3) {
            return res.status(400).json({ message: 'Judul tiket minimal 3 karakter.' });
        }
        if (message.length < 10) {
            return res.status(400).json({ message: 'Deskripsi masalah minimal 10 karakter.' });
        }
        if (subject.length > MAX_SUBJECT || message.length > MAX_MESSAGE) {
            return res.status(400).json({ message: 'Tiket terlalu panjang. Ringkas judul atau deskripsinya.' });
        }

        const ticket = await prisma.supportTicket.create({
            data: { userId: Number(userId), subject, message, category },
            select: { id: true, subject: true, category: true, status: true, createdAt: true },
        });

        return res.status(201).json({
            message: 'Tiket bantuan berhasil dikirim. Tim kami akan menghubungi Anda.',
            data: ticket,
        });
    } catch (error: any) {
        console.error('[Support] Gagal membuat tiket:', error?.message || error);
        return res.status(500).json({ message: 'Gagal mengirim tiket bantuan. Coba lagi sebentar.' });
    }
};

export const listSupportTickets = async (req: Request, res: Response) => {
    try {
        const userId = (req as any).user?.userId || (req as any).user?.id;
        if (!userId) return res.status(401).json({ message: 'Sesi tidak valid.' });

        const tickets = await prisma.supportTicket.findMany({
            where: { userId: Number(userId) },
            orderBy: { createdAt: 'desc' },
            take: 20,
            select: {
                id: true, subject: true, message: true, category: true, status: true,
                channel: true, sessionKey: true, createdAt: true,
                messages: { select: { id: true, sender: true, body: true, createdAt: true }, orderBy: { createdAt: 'asc' } },
            },
        });

        return res.json({ data: tickets });
    } catch (error: any) {
        console.error('[Support] Gagal memuat tiket:', error?.message || error);
        return res.status(500).json({ message: 'Gagal memuat daftar tiket.' });
    }
};

/**
 * POST /api/support/tickets/:id/reply — admin membalas pelanggan.
 *
 * Balasan disimpan di TicketMessage lalu dikirim ke kanal asal tiket:
 * Telegram langsung lewat Bot API, widget diambil pelanggan lewat polling.
 */
export const replySupportTicket = async (req: Request, res: Response) => {
    try {
        const userId = (req as any).user?.userId || (req as any).user?.id;
        if (!userId) return res.status(401).json({ message: 'Sesi tidak valid.' });

        const ticketId = Number(req.params.id);
        const body = String(req.body?.body ?? '').trim();
        if (!Number.isInteger(ticketId) || ticketId <= 0) {
            return res.status(400).json({ message: 'id tiket tidak valid.' });
        }
        if (body.length < 1) return res.status(400).json({ message: 'Balasan tidak boleh kosong.' });
        if (body.length > MAX_MESSAGE) return res.status(400).json({ message: 'Balasan terlalu panjang.' });

        const ticket = await prisma.supportTicket.findFirst({
            where: { id: ticketId, userId: Number(userId) },
            select: { id: true, status: true },
        });
        if (!ticket) return res.status(404).json({ message: 'Tiket tidak ditemukan atau bukan milik Anda.' });
        if (ticket.status === 'closed') {
            return res.status(400).json({ message: 'Tiket sudah ditutup. Buka kembali untuk membalas.' });
        }

        const message = await prisma.ticketMessage.create({
            data: { ticketId, sender: 'admin', body },
            select: { id: true, sender: true, body: true, createdAt: true },
        });

        const delivery = await deliverAdminReply(ticketId, body);

        return res.status(201).json({
            message: delivery.delivered
                ? 'Balasan terkirim ke pelanggan.'
                : `Balasan tersimpan, tetapi gagal dikirim (${delivery.reason || 'kanal tidak tersedia'}).`,
            data: { message, delivery },
        });
    } catch (error: any) {
        console.error('[Support] Gagal membalas tiket:', error?.message || error);
        return res.status(500).json({ message: 'Gagal mengirim balasan.' });
    }
};

/** PATCH /api/support/tickets/:id — tutup atau buka kembali tiket. */
export const updateSupportTicketStatus = async (req: Request, res: Response) => {
    try {
        const userId = (req as any).user?.userId || (req as any).user?.id;
        if (!userId) return res.status(401).json({ message: 'Sesi tidak valid.' });

        const ticketId = Number(req.params.id);
        const status = String(req.body?.status ?? '').trim().toLowerCase();
        if (!['open', 'closed'].includes(status)) {
            return res.status(400).json({ message: 'status harus open atau closed.' });
        }

        const ticket = await prisma.supportTicket.findFirst({
            where: { id: ticketId, userId: Number(userId) },
            select: { id: true },
        });
        if (!ticket) return res.status(404).json({ message: 'Tiket tidak ditemukan atau bukan milik Anda.' });

        const updated = await prisma.supportTicket.update({
            where: { id: ticketId },
            data: { status },
            select: { id: true, status: true },
        });
        return res.json({ message: `Tiket #${ticketId} ${status === 'closed' ? 'ditutup' : 'dibuka kembali'}.`, data: updated });
    } catch (error: any) {
        console.error('[Support] Gagal mengubah status tiket:', error?.message || error);
        return res.status(500).json({ message: 'Gagal mengubah status tiket.' });
    }
};
