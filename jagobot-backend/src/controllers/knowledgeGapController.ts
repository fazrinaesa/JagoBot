import { Response } from 'express';
import prisma from '../lib/prisma';

/**
 * Celah Pengetahuan — daftar pertanyaan yang GAGAL dijawab bot.
 *
 * Ini pengganti cara lama yang menebak kegagalan dari frasa jawaban LLM
 * (lihat `analyticsController.getUnanswered`). Sekarang sumbernya kolom
 * eksplisit `ChatLog.answered = false` yang ditulis oleh `lib/chatEngine.ts`.
 *
 * Dipakai dua audiens:
 *  - UMKM (role USER): hanya bot miliknya sendiri → bisa langsung memperbaiki.
 *  - SUPER_ADMIN: semua toko → bisa memantau & memberi tahu UMKM.
 */

interface RangeOptions {
    from: Date;
    to: Date;
    days: number;
}

/** Ubah query `days` menjadi rentang tanggal. Default 30 hari. */
export function resolveKnowledgeRange(query: any): RangeOptions {
    const days = Math.min(365, Math.max(1, Number(query?.days) || 30));
    const to = new Date();
    const from = new Date(to.getTime() - (days - 1) * 24 * 60 * 60 * 1000);
    from.setHours(0, 0, 0, 0);
    return { from, to, days };
}

/**
 * Normalisasi pertanyaan untuk pengelompokan.
 * "Berapa HARGA kaos?" dan "berapa harga kaos" harus jadi satu baris.
 */
export function normalizeQuestion(text: string): string {
    return (text || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/** Label alasan gagal yang bisa dibaca UMKM (bukan kode teknis). */
const FAIL_REASON_LABEL: Record<string, string> = {
    empty_knowledge: 'Belum ada pengetahuan sama sekali',
    no_knowledge: 'Tidak ada informasi yang cocok',
    low_relevance: 'Jawaban tidak menyinggung pertanyaan',
    garbled_answer: 'Jawaban bot rusak',
    llm_error: 'Layanan AI gagal merespons',
};

export const failReasonLabel = (reason: string | null): string =>
    (reason && FAIL_REASON_LABEL[reason]) || 'Tidak diketahui';

/**
 * Bangun ringkasan celah pengetahuan.
 *
 * @param botIds batas bot yang boleh dilihat. `null` = semua bot (SUPER_ADMIN).
 */
async function buildGapReport(botIds: number[] | null, range: RangeOptions, search?: string) {
    const where: any = {
        createdAt: { gte: range.from, lte: range.to },
        answered: false,
        userMessage: { not: '' },
    };
    if (botIds) where.botId = { in: botIds.length ? botIds : [-1] };

    const rows = await prisma.chatLog.findMany({
        where,
        select: {
            id: true,
            botId: true,
            userMessage: true,
            failReason: true,
            matchScore: true,
            channel: true,
            createdAt: true,
            conversationId: true,
            bot: { select: { nama_bot: true, user: { select: { nama_toko: true } } } },
        },
        orderBy: { createdAt: 'desc' },
        take: 5000,
    });

    // ─── Kelompokkan per topik ────────────────────────────────────────────────
    type Group = {
        key: string;
        question: string;
        count: number;
        firstAskedAt: Date;
        lastAskedAt: Date;
        variants: string[];
        reasons: Set<string>;
        channels: Set<string>;
        stores: Set<string>;
        bots: Set<number>;
        lastChatLogId: number;
        lastConversationId: number | null;
        matchScores: number[];
    };

    const groups = new Map<string, Group>();
    const byDay = new Map<string, number>();
    const byReason = new Map<string, number>();
    const byChannel = new Map<string, number>();

    for (const row of rows) {
        const key = normalizeQuestion(row.userMessage);
        if (!key) continue;

        const reason = row.failReason || 'unknown';
        byReason.set(reason, (byReason.get(reason) ?? 0) + 1);
        const channel = row.channel || row.bot?.nama_bot || 'tidak diketahui';
        byChannel.set(channel, (byChannel.get(channel) ?? 0) + 1);

        const dayKey = row.createdAt.toISOString().slice(0, 10);
        byDay.set(dayKey, (byDay.get(dayKey) ?? 0) + 1);

        const existing = groups.get(key);
        if (!existing) {
            groups.set(key, {
                key,
                question: row.userMessage.trim(),
                count: 1,
                firstAskedAt: row.createdAt,
                lastAskedAt: row.createdAt,
                variants: [row.userMessage.trim()],
                reasons: new Set([reason]),
                channels: new Set([channel]),
                stores: new Set(row.bot?.user?.nama_toko ? [row.bot.user.nama_toko] : []),
                bots: new Set([row.botId]),
                lastChatLogId: row.id,
                lastConversationId: row.conversationId,
                matchScores: typeof row.matchScore === 'number' ? [row.matchScore] : [],
            });
            continue;
        }

        existing.count += 1;
        existing.reasons.add(reason);
        existing.channels.add(channel);
        if (row.bot?.user?.nama_toko) existing.stores.add(row.bot.user.nama_toko);
        existing.bots.add(row.botId);
        if (typeof row.matchScore === 'number') existing.matchScores.push(row.matchScore);
        if (row.createdAt < existing.firstAskedAt) existing.firstAskedAt = row.createdAt;
        if (row.createdAt > existing.lastAskedAt) {
            existing.lastAskedAt = row.createdAt;
            existing.question = row.userMessage.trim();
            existing.lastChatLogId = row.id;
            existing.lastConversationId = row.conversationId;
        }
        if (existing.variants.length < 4 && !existing.variants.includes(row.userMessage.trim())) {
            existing.variants.push(row.userMessage.trim());
        }
    }

    const searchKey = search ? normalizeQuestion(search) : '';
    const all = Array.from(groups.values()).sort((a, b) => {
        if (b.count !== a.count) return b.count - a.count;
        return b.lastAskedAt.getTime() - a.lastAskedAt.getTime();
    });

    const filtered = searchKey
        ? all.filter(
              (item) =>
                  item.key.includes(searchKey) ||
                  item.variants.some((variant) => normalizeQuestion(variant).includes(searchKey)),
          )
        : all;

    const questions = filtered.slice(0, 200).map((item) => ({
        key: item.key,
        question: item.question,
        count: item.count,
        firstAskedAt: item.firstAskedAt,
        lastAskedAt: item.lastAskedAt,
        variants: item.variants,
        reasons: Array.from(item.reasons).map((reason) => ({
            code: reason,
            label: failReasonLabel(reason),
        })),
        channels: Array.from(item.channels),
        stores: Array.from(item.stores),
        botCount: item.bots.size,
        lastChatLogId: item.lastChatLogId,
        lastConversationId: item.lastConversationId,
        avgMatchScore: item.matchScores.length
            ? Math.round(item.matchScores.reduce((a, b) => a + b, 0) / item.matchScores.length)
            : null,
    }));

    const totalFailed = rows.length;
    const uniqueTopics = all.length;
    const days = Math.max(1, range.days);

    return {
        range: {
            from: range.from.toISOString().slice(0, 10),
            to: range.to.toISOString().slice(0, 10),
            days,
        },
        totals: {
            failed: totalFailed,
            uniqueTopics,
            perDayAverage: Math.round((totalFailed / days) * 10) / 10,
            /** Berapa topik yang muncul lebih dari sekali — sinyal paling kuat. */
            repeatedTopics: all.filter((item) => item.count > 1).length,
        },
        byReason: Array.from(byReason.entries())
            .map(([code, count]) => ({ code, label: failReasonLabel(code), count }))
            .sort((a, b) => b.count - a.count),
        byChannel: Array.from(byChannel.entries())
            .map(([name, count]) => ({ name, count }))
            .sort((a, b) => b.count - a.count),
        byDay: Array.from(byDay.entries())
            .map(([date, count]) => ({ date, count }))
            .sort((a, b) => a.date.localeCompare(b.date)),
        questions,
        generatedAt: new Date().toISOString(),
    };
}

/**
 * GET /api/knowledge/gaps?botId=&days=30&search=
 *
 * Untuk UMKM. Hanya bot milik akun yang login yang boleh dilihat — kalau
 * `botId` tidak dikirim, dipakai semua bot milik akun tersebut.
 */
export const getKnowledgeGaps = async (req: any, res: Response) => {
    try {
        const userId = Number(req.user?.userId || req.user?.id);
        if (!Number.isInteger(userId)) {
            return res.status(401).json({ message: 'Sesi tidak valid.' });
        }

        const ownedBots = await prisma.bot.findMany({
            where: { userId },
            select: { id: true },
        });
        if (ownedBots.length === 0) {
            return res.status(404).json({ message: 'Belum ada bot pada akun ini.' });
        }

        const requested = Number(req.query?.botId);
        const botIds = Number.isInteger(requested) && requested > 0
            ? ownedBots.map((bot) => bot.id).filter((id) => id === requested)
            : ownedBots.map((bot) => bot.id);

        if (botIds.length === 0) {
            return res.status(403).json({ message: 'Bot tersebut bukan milik akun Anda.' });
        }

        const range = resolveKnowledgeRange(req.query);
        const report = await buildGapReport(botIds, range, req.query?.search);
        return res.json({ data: report });
    } catch (error: any) {
        console.error('[KnowledgeGaps] Gagal memuat celah pengetahuan:', error?.message || error);
        return res.status(500).json({ message: 'Gagal memuat celah pengetahuan.' });
    }
};

/**
 * GET /api/admin/knowledge-gaps?days=30&search=&botId=
 *
 * Untuk SUPER_ADMIN. Semua toko, atau satu bot bila `botId` diisi.
 */
export const adminGetKnowledgeGaps = async (req: any, res: Response) => {
    try {
        const range = resolveKnowledgeRange(req.query);
        const requested = Number(req.query?.botId);
        const botIds =
            Number.isInteger(requested) && requested > 0 ? [requested] : null;

        const report = await buildGapReport(botIds, range, req.query?.search);
        return res.json({ data: report });
    } catch (error: any) {
        console.error('[KnowledgeGaps] Gagal memuat celah pengetahuan (admin):', error?.message || error);
        return res.status(500).json({ message: 'Gagal memuat celah pengetahuan.' });
    }
};

/** GET /api/knowledge/gaps/export — CSV untuk dilaporkan ke UMKM / dosen. */
export const exportKnowledgeGaps = async (req: any, res: Response) => {
    try {
        const userId = Number(req.user?.userId || req.user?.id);
        const ownedBots = await prisma.bot.findMany({ where: { userId }, select: { id: true } });
        const range = resolveKnowledgeRange(req.query);
        const report = await buildGapReport(
            ownedBots.map((bot) => bot.id),
            range,
            req.query?.search,
        );

        const escape = (value: unknown): string => {
            const text = value === null || value === undefined ? '' : String(value);
            return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
        };

        const header = ['pertanyaan', 'jumlah', 'alasan', 'kanal', 'terakhir_ditanya', 'variasi'];
        const lines = [header.join(',')];
        for (const row of report.questions) {
            lines.push(
                [
                    escape(row.question),
                    String(row.count),
                    escape(row.reasons.map((reason) => reason.label).join(' / ')),
                    escape(row.channels.join(' / ')),
                    row.lastAskedAt.toISOString(),
                    escape(row.variants.join(' | ')),
                ].join(','),
            );
        }

        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader(
            'Content-Disposition',
            `attachment; filename="celah-pengetahuan-${report.range.from}-sd-${report.range.to}.csv"`,
        );
        return res.send(lines.join('\r\n'));
    } catch (error: any) {
        console.error('[KnowledgeGaps] Gagal ekspor CSV:', error?.message || error);
        return res.status(500).json({ message: 'Gagal mengekspor celah pengetahuan.' });
    }
};

/**
 * GET /api/knowledge/gaps/summary
 *
 * Angka ringkas untuk kartu di halaman utama dashboard — supaya UMKM langsung
 * melihat "ada 12 pertanyaan yang belum terjawab" tanpa membuka halaman lain.
 */
export const getKnowledgeGapSummary = async (req: any, res: Response) => {
    try {
        const userId = Number(req.user?.userId || req.user?.id);
        const ownedBots = await prisma.bot.findMany({ where: { userId }, select: { id: true } });
        const botIds = ownedBots.map((bot) => bot.id);

        const range = resolveKnowledgeRange({ days: req.query?.days || 30 });
        const report = await buildGapReport(botIds.length ? botIds : [-1], range);

        return res.json({
            data: {
                failed: report.totals.failed,
                uniqueTopics: report.totals.uniqueTopics,
                repeatedTopics: report.totals.repeatedTopics,
                days: report.range.days,
                topQuestions: report.questions.slice(0, 5).map((row) => ({
                    question: row.question,
                    count: row.count,
                })),
            },
        });
    } catch (error: any) {
        console.error('[KnowledgeGaps] Gagal memuat ringkasan:', error?.message || error);
        return res.status(500).json({ message: 'Gagal memuat ringkasan celah pengetahuan.' });
    }
};
