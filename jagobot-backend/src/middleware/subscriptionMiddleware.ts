import { Request, Response, NextFunction } from 'express';
import prisma from '../lib/prisma';
import { getEntitlements } from '../lib/subscriptions';

/**
 * Semua gate langganan memakai GABUNGAN paket aktif.
 * Satu user boleh punya beberapa paket berjalan sekaligus (WhatsApp + Telegram),
 * dan semuanya dihitung — bukan hanya baris terbaru.
 */

/** Fail-closed: bot publik hanya boleh melayani bila pemiliknya punya paket berjalan. */
export const requireActiveBotSubscription = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const botId = Number(req.body?.botId);
        if (!Number.isInteger(botId) || botId <= 0) {
            return res.status(400).json({ message: 'botId tidak valid.' });
        }

        const bot = await prisma.bot.findUnique({
            where: { id: botId },
            select: { id: true, userId: true },
        });
        if (!bot) return res.status(404).json({ message: 'Bot tidak ditemukan.' });

        const entitlements = await getEntitlements(bot.userId);
        if (!entitlements.hasActive) {
            return res.status(402).json({
                status: 'subscription_required',
                message: 'Langganan belum aktif. Selesaikan pembayaran dan tunggu verifikasi sebelum memakai integrasi.',
            });
        }

        (req as any).botOwnerId = bot.userId;
        (req as any).subscription = entitlements.subscriptions[0] ?? null;
        (req as any).entitlements = entitlements;
        return next();
    } catch (error) {
        console.error('[Subscription] Gate error:', error);
        return res.status(503).json({ message: 'Status langganan tidak dapat diverifikasi. Coba lagi.' });
    }
};

/** Chat dari dashboard: bot harus milik akun ini DAN akun harus punya paket berjalan. */
export const requireOwnedActiveBotSubscription = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const botId = Number(req.body?.botId);
        const userId = Number((req as any).user?.userId || (req as any).user?.id);
        if (!Number.isInteger(botId) || botId <= 0 || !Number.isInteger(userId)) {
            return res.status(400).json({ message: 'botId tidak valid.' });
        }

        const bot = await prisma.bot.findFirst({
            where: { id: botId, userId },
            select: { id: true, userId: true },
        });
        if (!bot) return res.status(404).json({ message: 'Bot tidak ditemukan atau bukan milik akun Anda.' });

        const entitlements = await getEntitlements(userId);
        if (!entitlements.hasActive) {
            return res.status(402).json({
                status: 'subscription_required',
                message: 'Langganan belum aktif. Selesaikan pembayaran dan tunggu verifikasi sebelum memakai bot.',
            });
        }

        (req as any).botOwnerId = userId;
        (req as any).subscription = entitlements.subscriptions[0] ?? null;
        (req as any).entitlements = entitlements;
        return next();
    } catch (error) {
        console.error('[Subscription] Gate error:', error);
        return res.status(503).json({ message: 'Status langganan tidak dapat diverifikasi. Coba lagi.' });
    }
};

/** Aksi integrasi yang butuh auth: cukup punya minimal satu paket berjalan. */
export const requireUserActiveSubscription = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const userId = Number((req as any).user?.userId || (req as any).user?.id);
        const entitlements = await getEntitlements(userId);
        if (!entitlements.hasActive) {
            return res.status(402).json({
                status: 'subscription_required',
                message: 'Langganan belum aktif. Selesaikan pembayaran dan tunggu verifikasi sebelum memakai integrasi.',
            });
        }
        (req as any).entitlements = entitlements;
        return next();
    } catch (error) {
        console.error('[Subscription] Gate error:', error);
        return res.status(503).json({ message: 'Status langganan tidak dapat diverifikasi. Coba lagi.' });
    }
};

export const requireActiveSubscription = requireUserActiveSubscription;
