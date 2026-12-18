import { Request, Response } from 'express';
import prisma from '../lib/prisma';

/**
 * Pesanan hasil agen (Agentic AI) + jejak aksi tool.
 *
 * Semua endpoint memverifikasi kepemilikan bot lebih dulu — sama seperti
 * botController — supaya user tidak bisa melihat pesanan bot milik akun lain.
 */

const ownerId = (req: Request) => Number((req as any).user?.userId || (req as any).user?.id);

async function assertBotOwner(req: Request, res: Response, botId: number): Promise<boolean> {
    if (!Number.isInteger(botId) || botId <= 0) {
        res.status(400).json({ message: 'botId tidak valid.' });
        return false;
    }
    const bot = await prisma.bot.findFirst({
        where: { id: botId, userId: ownerId(req) },
        select: { id: true },
    });
    if (!bot) {
        res.status(404).json({ message: 'Bot tidak ditemukan atau bukan milik akun Anda.' });
        return false;
    }
    return true;
}

const ORDER_STATUSES = ['pending', 'confirmed', 'cancelled'] as const;

export const listOrders = async (req: Request, res: Response) => {
    try {
        const botId = Number(req.query.botId);
        if (!(await assertBotOwner(req, res, botId))) return;

        const status = typeof req.query.status === 'string' ? req.query.status : '';
        const orders = await prisma.order.findMany({
            where: { botId, ...(ORDER_STATUSES.includes(status as any) ? { status } : {}) },
            orderBy: { id: 'desc' },
            take: 100,
            select: {
                id: true,
                sessionKey: true,
                customerName: true,
                status: true,
                total: true,
                note: true,
                createdAt: true,
                items: { select: { id: true, product: true, qty: true, unitPrice: true, lineTotal: true } },
            },
        });

        const pending = await prisma.order.count({ where: { botId, status: 'pending' } });
        return res.json({ data: orders, pending });
    } catch (error: any) {
        console.error('[Agent] listOrders gagal:', error?.message || error);
        return res.status(500).json({ message: 'Gagal memuat pesanan.' });
    }
};

export const updateOrderStatus = async (req: Request, res: Response) => {
    try {
        const orderId = Number(req.params.id);
        const status = String(req.body?.status || '').toLowerCase();
        if (!Number.isInteger(orderId) || orderId <= 0) {
            return res.status(400).json({ message: 'id pesanan tidak valid.' });
        }
        if (!(ORDER_STATUSES as readonly string[]).includes(status)) {
            return res.status(400).json({ message: 'status harus pending, confirmed, atau cancelled.' });
        }

        const order = await prisma.order.findUnique({
            where: { id: orderId },
            select: { id: true, bot: { select: { userId: true } } },
        });
        if (!order || order.bot.userId !== ownerId(req)) {
            return res.status(404).json({ message: 'Pesanan tidak ditemukan atau bukan milik akun Anda.' });
        }

        const [updated] = await prisma.order.updateManyAndReturn({
            where: {
                id: orderId,
                ...(status === 'confirmed' ? { status: { in: ['pending', 'confirmed'] } } : {}),
            },
            data: { status },
            select: { id: true, status: true, total: true },
        });
        if (!updated) {
            return res.status(409).json({ message: 'Pesanan sudah dibatalkan. Daftar pesanan telah berubah.' });
        }
        return res.json({ message: `Status pesanan #${orderId} diubah menjadi ${status}.`, data: updated });
    } catch (error: any) {
        console.error('[Agent] updateOrderStatus gagal:', error?.message || error);
        return res.status(500).json({ message: 'Gagal mengubah status pesanan.' });
    }
};

export const listAgentActions = async (req: Request, res: Response) => {
    try {
        const botId = Number(req.query.botId);
        if (!(await assertBotOwner(req, res, botId))) return;

        const actions = await prisma.agentAction.findMany({
            where: { botId },
            orderBy: { id: 'desc' },
            take: 100,
            select: { id: true, tool: true, arguments: true, result: true, ok: true, createdAt: true },
        });
        return res.json({ data: actions });
    } catch (error: any) {
        console.error('[Agent] listAgentActions gagal:', error?.message || error);
        return res.status(500).json({ message: 'Gagal memuat jejak aksi agen.' });
    }
};
