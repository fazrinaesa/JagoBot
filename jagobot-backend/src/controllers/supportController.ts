import { Request, Response } from 'express';
import prisma from '../lib/prisma';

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
            select: { id: true, subject: true, message: true, category: true, status: true, createdAt: true },
        });

        return res.json({ data: tickets });
    } catch (error: any) {
        console.error('[Support] Gagal memuat tiket:', error?.message || error);
        return res.status(500).json({ message: 'Gagal memuat daftar tiket.' });
    }
};
