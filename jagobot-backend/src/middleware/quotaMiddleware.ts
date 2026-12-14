import { Request, Response, NextFunction } from 'express';
import prisma from '../lib/prisma';
import { getRunningSubscriptions, resetDailyCountersIfNeeded } from '../lib/subscriptions';

/**
 * Middleware kuota token.
 *
 * Kuota harian user = JUMLAH kuota semua paket yang sedang berjalan.
 * Pemakaian dicatat ke paket yang paling cepat berakhir supaya sisa paket
 * lain tidak "hilang" saat user punya lebih dari satu langganan.
 */
export const enforceTokenQuota = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const userId = (req as any).user?.id || (req as any).user?.userId || (req as any).botOwnerId;
        if (!userId) {
            return res.status(402).json({ status: 'subscription_required', message: 'Langganan aktif diperlukan.' });
        }

        const rows = await resetDailyCountersIfNeeded(await getRunningSubscriptions(Number(userId)));
        if (rows.length === 0) {
            return res.status(402).json({ status: 'subscription_required', message: 'Langganan aktif diperlukan.' });
        }

        const dailyTokenQuota = rows.reduce((total, row) => total + (row.dailyTokenQuota || 0), 0);
        const tokensUsedToday = rows.reduce((total, row) => total + (row.tokensUsedToday || 0), 0);

        if (dailyTokenQuota > 0 && tokensUsedToday >= dailyTokenQuota) {
            return res.status(429).json({
                status: 'quota_exceeded',
                message: 'Kuota token harian telah habis. Silakan upgrade paket atau tunggu reset besok.',
                tokensUsedToday,
                dailyTokenQuota,
            });
        }

        (req as any).subscription = rows[0];
        (req as any).quota = {
            tokensUsedToday,
            dailyTokenQuota,
            remaining: Math.max(dailyTokenQuota - tokensUsedToday, 0),
            plans: rows.map((row) => ({ id: row.id, planType: row.planType, dailyTokenQuota: row.dailyTokenQuota, tokensUsedToday: row.tokensUsedToday })),
        };
        return next();
    } catch (error) {
        console.error('[Quota] Middleware error:', error);
        return res.status(503).json({ message: 'Kuota tidak dapat diverifikasi. Coba lagi.' });
    }
};

/** Dipanggil setelah LLM menjawab — menambah pemakaian pada paket yang paling cepat berakhir. */
export const recordTokenUsage = async (userId: number, tokenCount: number) => {
    try {
        // Reset dulu bila hari sudah berganti. Tanpa ini, pemakaian pesan pertama
        // setelah tengah malam bisa menumpuk di atas angka kemarin pada jalur yang
        // tidak melewati enforceTokenQuota.
        const rows = await resetDailyCountersIfNeeded(await getRunningSubscriptions(Number(userId)));
        if (rows.length === 0) return;

        await prisma.subscription.update({
            where: { id: rows[0].id },
            data: { tokensUsedToday: { increment: tokenCount } },
        });
    } catch (error) {
        console.error('[Quota] Failed to record token usage:', error);
    }
};

/** Estimasi kasar: 1 token ≈ 4 karakter untuk teks Indonesia/Inggris. */
export const estimateTokens = (text: string): number => Math.ceil(text.length / 4);
