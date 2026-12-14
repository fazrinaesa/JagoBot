import { Request, Response } from 'express';
import * as path from 'path';
import * as fs from 'fs';
import prisma from '../lib/prisma';
import { isCdnConfigured, uploadToCdn } from '../lib/cdn';
import {
    daysRemaining,
    expireStaleSubscriptions,
    getEntitlements,
    getRunningSubscriptions,
    planActivation,
    planDailyTokens,
    planName,
    planPrice,
    planChannels,
    resetDailyCountersIfNeeded,
} from '../lib/subscriptions';

// ─── USER-FACING: Get current subscription ───

const decorate = (row: any) => ({
    ...row,
    planName: planName(row.planType),
    price: planPrice(row.planType),
    channels: planChannels(row.planType),
    daysRemaining: daysRemaining(row.endDate),
});

// ─── USER-FACING: Get primary subscription (kompatibel dengan UI lama) ───

export const getMySubscription = async (req: Request, res: Response) => {
    try {
        const userId = Number((req as any).user.id || (req as any).user.userId);
        await expireStaleSubscriptions(userId);

        const running = await getRunningSubscriptions(userId);
        if (running.length > 0) {
            // Paket aktif dengan masa berlaku paling panjang dipakai sebagai "utama".
            return res.json({ data: decorate({ ...running[running.length - 1], status: 'active' }) });
        }

        const latest = await prisma.subscription.findFirst({
            where: { userId },
            orderBy: { createdAt: 'desc' },
        });
        return res.json({ data: latest ? decorate(latest) : null });
    } catch (error: any) {
        res.status(500).json({ message: 'Gagal mengambil data subscription', error: error.message });
    }
};

// ─── USER-FACING: Semua langganan, dipisah per status ───

export const getMySubscriptions = async (req: Request, res: Response) => {
    try {
        const userId = Number((req as any).user.id || (req as any).user.userId);
        await expireStaleSubscriptions(userId);

        const now = new Date();
        const running = await resetDailyCountersIfNeeded(await getRunningSubscriptions(userId));

        const others = await prisma.subscription.findMany({
            where: {
                userId,
                OR: [
                    { status: { in: ['pending', 'scheduled', 'expired', 'inactive'] } },
                    { status: 'active', endDate: { lte: now } },
                    // Data lama: baris 'active' yang tanggal mulainya masih di masa depan
                    // (efek logika approve lama) tetap ditampilkan sebagai antrean.
                    { status: 'active', startDate: { gt: now } },
                ],
            },
            orderBy: { createdAt: 'desc' },
        });

        const active = running.map((row) => decorate(row));
        const scheduledRows = others.filter(
            (row) =>
                (row.status === 'scheduled' || (row.status === 'active' && row.startDate && row.startDate > now)) &&
                (!row.endDate || row.endDate > now)
        );
        const scheduledIds = new Set(scheduledRows.map((row) => row.id));
        const scheduled = scheduledRows.map(decorate);
        const pending = others.filter((row) => row.status === 'pending').map(decorate);
        const history = others
            .filter((row) => row.status !== 'pending' && !scheduledIds.has(row.id))
            .map(decorate);

        const entitlements = await getEntitlements(userId);

        return res.json({
            data: {
                active,
                scheduled,
                pending,
                history,
                summary: {
                    hasActive: active.length > 0,
                    planTypes: entitlements.planTypes,
                    channels: entitlements.channels,
                    dailyTokenQuota: entitlements.dailyTokenQuota,
                    tokensUsedToday: entitlements.tokensUsedToday,
                    remaining: entitlements.remaining,
                    endsAt: entitlements.endsAt,
                },
            },
        });
    } catch (error: any) {
        res.status(500).json({ message: 'Gagal mengambil daftar langganan', error: error.message });
    }
};

// ─── USER-FACING: Submit payment proof ───

export const submitPaymentProof = async (req: Request, res: Response) => {
    try {
        const userId = (req as any).user.id || (req as any).user.userId;
        const { planType, amount } = req.body;

        const expectedAmount = planPrice(String(planType));
        if (!expectedAmount) return res.status(400).json({ message: 'Paket tidak valid.' });
        if (Number(amount) !== expectedAmount) {
            return res.status(400).json({ message: `Nominal paket harus Rp${expectedAmount.toLocaleString('id-ID')}.` });
        }

        const file = (req as any).file;
        if (!file) return res.status(400).json({ message: 'Unggah bukti transfer terlebih dahulu.' });
        if (!file.buffer?.length) return res.status(400).json({ message: 'Berkas bukti kosong atau tidak terbaca.' });

        const ext = (file.originalname.match(/\.[a-z0-9]+$/i)?.[0] || '.jpg').toLowerCase();
        const proofFileName = `proof-${userId}-${Date.now()}${ext}`;

        // Simpan ke disk server sendiri. Dipakai sebagai fallback bila CDN menolak
        // (mis. 413 Request Entity Too Large untuk gambar > limit CDN).
        const saveLocally = () => {
            const dir = path.join(__dirname, '../../uploads/proofs');
            fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(path.join(dir, proofFileName), file.buffer);
            return `/uploads/proofs/${proofFileName}`;
        };

        let proofUrl: string;
        if (isCdnConfigured()) {
            try {
                const asset = await uploadToCdn(file.buffer, proofFileName, file.mimetype);
                proofUrl = asset.url;
            } catch (cdnError: any) {
                // Jangan gagalkan pembayaran hanya karena CDN; bukti tetap tersimpan.
                console.warn('[Payment] CDN gagal, bukti disimpan lokal:', cdnError?.message);
                proofUrl = saveLocally();
            }
        } else {
            proofUrl = saveLocally();
        }

        const existingPending = await prisma.paymentProof.findFirst({
            where: { userId: Number(userId), status: 'pending' },
            select: { id: true },
        });
        if (existingPending) return res.status(409).json({ message: 'Pembayaran Anda sedang menunggu verifikasi.' });

        const { subscription, proof } = await prisma.$transaction(async (tx) => {
            const subscription = await tx.subscription.create({
                data: {
                    userId: Number(userId),
                    planType: String(planType),
                    status: 'pending',
                    dailyTokenQuota: planDailyTokens(String(planType)) ?? 5000,
                },
            });
            const proof = await tx.paymentProof.create({
                data: {
                    userId: Number(userId),
                    subscriptionId: subscription.id,
                    amount: expectedAmount,
                    proofUrl,
                    status: 'pending',
                },
            });
            return { subscription, proof };
        });

        res.status(201).json({
            message: 'Bukti pembayaran berhasil dikirim. Menunggu konfirmasi admin.',
            data: proof,
            subscriptionId: subscription.id
        });
    } catch (error: any) {
        console.error('[Payment] Submit error:', error);
        res.status(500).json({ message: 'Gagal mengirim bukti pembayaran', error: error.message });
    }
};

// ─── USER-FACING: Get my payment proofs ───

export const getMyPaymentProofs = async (req: Request, res: Response) => {
    try {
        const userId = (req as any).user.id || (req as any).user.userId;
        const proofs = await prisma.paymentProof.findMany({
            where: { userId: Number(userId) },
            orderBy: { createdAt: 'desc' },
            include: { subscription: { select: { planType: true, status: true } } }
        });
        res.json({ data: proofs });
    } catch (error: any) {
        res.status(500).json({ message: 'Gagal mengambil riwayat pembayaran', error: error.message });
    }
};

// ─── USER-FACING: Check token quota ───

export const checkTokenQuota = async (req: Request, res: Response) => {
    try {
        const userId = Number((req as any).user.id || (req as any).user.userId);

        // Kuota harian = jumlah kuota semua paket yang sedang berjalan.
        const running = await resetDailyCountersIfNeeded(await getRunningSubscriptions(userId));

        if (running.length === 0) {
            return res.json({ data: { hasSubscription: false, tokensUsedToday: 0, dailyTokenQuota: 0, remaining: 0, plans: [] } });
        }

        const dailyTokenQuota = running.reduce((total, row) => total + (row.dailyTokenQuota || 0), 0);
        const tokensUsedToday = running.reduce((total, row) => total + (row.tokensUsedToday || 0), 0);
        const endDate = running.reduce<Date | null>((latest, row) => {
            if (!row.endDate) return latest;
            if (!latest || row.endDate > latest) return row.endDate;
            return latest;
        }, null);

        res.json({
            data: {
                hasSubscription: true,
                planType: running.map((row) => row.planType).join('+'),
                planTypes: running.map((row) => row.planType),
                tokensUsedToday,
                dailyTokenQuota,
                remaining: Math.max(dailyTokenQuota - tokensUsedToday, 0),
                endDate,
                plans: running.map((row) => ({
                    id: row.id,
                    planType: row.planType,
                    planName: planName(row.planType),
                    dailyTokenQuota: row.dailyTokenQuota,
                    tokensUsedToday: row.tokensUsedToday,
                    endDate: row.endDate,
                    daysRemaining: daysRemaining(row.endDate),
                })),
            },
        });
    } catch (error: any) {
        res.status(500).json({ message: 'Gagal cek kuota', error: error.message });
    }
};

// ─── ADMIN: List all pending payment proofs ───

export const adminListPaymentProofs = async (req: Request, res: Response) => {
    try {
        const { status } = req.query;
        const proofs = await prisma.paymentProof.findMany({
            where: status ? { status: String(status) } : undefined,
            orderBy: { createdAt: 'desc' },
            include: {
                user: { select: { id: true, nama_toko: true, email: true } },
                subscription: { select: { planType: true, status: true } }
            }
        });

        // Berapa paket aktif yang sudah dimiliki tiap user — penting saat approve
        // supaya admin tahu pembelian ini akan aktif sekarang atau masuk antrean.
        const running = await prisma.subscription.groupBy({
            by: ['userId'],
            where: {
                status: 'active',
                OR: [{ endDate: null }, { endDate: { gt: new Date() } }],
            },
            _count: { _all: true },
        });
        const runningCount = new Map(running.map((row) => [row.userId, row._count._all]));

        res.json({
            data: proofs.map((proof) => ({
                ...proof,
                user: proof.user ? { ...proof.user, activePlans: runningCount.get(proof.userId) ?? 0 } : proof.user,
            })),
        });
    } catch (error: any) {
        res.status(500).json({ message: 'Gagal mengambil data pembayaran', error: error.message });
    }
};

// ─── ADMIN: Approve or reject payment ───

export const adminReviewPayment = async (req: Request, res: Response) => {
    try {
        const { proofId, action, adminNote } = req.body;

        if (!proofId || !action || !['approve', 'reject'].includes(action)) {
            return res.status(400).json({ message: 'proofId dan action (approve/reject) wajib diisi' });
        }

        const proof = await prisma.paymentProof.findUnique({
            where: { id: Number(proofId) },
            include: { subscription: true }
        });

        if (!proof) {
            return res.status(404).json({ message: 'Bukti pembayaran tidak ditemukan' });
        }

        if (proof.status !== 'pending') {
            return res.status(409).json({ message: 'Pembayaran ini sudah pernah diproses.' });
        }
        if (!proof.proofUrl || !proof.subscriptionId || !proof.subscription) {
            return res.status(400).json({ message: 'Bukti atau langganan terkait tidak lengkap.' });
        }

        const expectedAmount = planPrice(proof.subscription.planType);
        if (!expectedAmount || expectedAmount !== proof.amount) {
            return res.status(400).json({ message: 'Nominal bukti tidak sesuai harga paket.' });
        }
        if (proof.subscription.status !== 'pending') {
            return res.status(409).json({ message: 'Status langganan tidak lagi menunggu pembayaran.' });
        }

        if (action === 'approve') {
            const now = new Date();

            const processed = await prisma.$transaction(async (tx) => {
                const claimed = await tx.paymentProof.updateMany({
                    where: { id: proof.id, status: 'pending' },
                    data: { status: 'approved', adminNote: adminNote || null },
                });
                if (claimed.count !== 1) return null;

                // Paket beda → aktif sekarang. Paket sama yang masih berjalan → diantrekan.
                const activation = await planActivation(proof.userId, proof.subscription!.planType, tx);

                const activated = await tx.subscription.updateMany({
                    where: { id: proof.subscriptionId!, status: 'pending' },
                    data: {
                        status: activation.status,
                        startDate: activation.startDate,
                        endDate: activation.endDate,
                        tokensUsedToday: 0,
                        lastQuotaReset: now,
                    },
                });
                if (activated.count !== 1) throw new Error('Langganan tidak lagi berstatus pending.');
                return activation;
            });

            if (!processed) return res.status(409).json({ message: 'Pembayaran sudah diproses oleh admin lain.' });

            const startLabel = processed.startDate.toLocaleDateString('id-ID');
            return res.json({
                message:
                    processed.status === 'scheduled'
                        ? `Pembayaran disetujui. Paket diantrekan dan mulai berjalan ${startLabel}.`
                        : 'Pembayaran disetujui. Subscription diaktifkan.',
                data: { status: processed.status, startDate: processed.startDate, endDate: processed.endDate },
            });
        }

        const processed = await prisma.$transaction(async (tx) => {
            const claimed = await tx.paymentProof.updateMany({
                where: { id: proof.id, status: 'pending' },
                data: { status: 'rejected', adminNote: adminNote || 'Ditolak' },
            });
            if (claimed.count !== 1) return false;
            const rejected = await tx.subscription.updateMany({
                where: { id: proof.subscriptionId!, status: 'pending' },
                data: { status: 'inactive' },
            });
            if (rejected.count !== 1) throw new Error('Langganan tidak lagi berstatus pending.');
            return true;
        });
        if (!processed) return res.status(409).json({ message: 'Pembayaran sudah diproses oleh admin lain.' });
        return res.json({ message: 'Pembayaran ditolak.' });
    } catch (error: any) {
        console.error('[Payment] Admin review error:', error);
        res.status(500).json({ message: 'Gagal memproses review', error: error.message });
    }
};

// ─── ADMIN: Get all subscriptions ───

export const adminListSubscriptions = async (req: Request, res: Response) => {
    try {
        const subscriptions = await prisma.subscription.findMany({
            orderBy: { createdAt: 'desc' },
            include: {
                user: { select: { id: true, nama_toko: true, email: true } },
                paymentProofs: { orderBy: { createdAt: 'desc' }, take: 1 }
            }
        });

        const running = await prisma.subscription.groupBy({
            by: ['userId'],
            where: {
                status: 'active',
                OR: [{ endDate: null }, { endDate: { gt: new Date() } }],
            },
            _count: { _all: true },
        });
        const runningCount = new Map(running.map((row) => [row.userId, row._count._all]));

        res.json({
            data: subscriptions.map((sub) => ({
                ...sub,
                planName: planName(sub.planType),
                daysRemaining: daysRemaining(sub.endDate),
                activePlansForUser: runningCount.get(sub.userId) ?? 0,
            })),
        });
    } catch (error: any) {
        res.status(500).json({ message: 'Gagal mengambil data subscription', error: error.message });
    }
};
