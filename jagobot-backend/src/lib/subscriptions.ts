import prisma from './prisma';

/**
 * Sumber tunggal aturan paket & hak akses langganan.
 *
 * Prinsip: satu pembayaran = satu baris Subscription yang berdiri sendiri.
 * Tidak ada baris yang ditimpa; hak akses dihitung sebagai GABUNGAN (union)
 * dari semua baris yang benar-benar aktif hari ini.
 */

export type PlanType = 'basic' | 'whatsapp' | 'telegram' | 'whatsapp+telegram';
export type PlanChannel = 'widget' | 'whatsapp' | 'telegram';

export interface PlanMeta {
    name: string;
    price: number;
    dailyTokens: number;
    channels: PlanChannel[];
    durationMonths: number;
    /** true = paket berulang (bulanan), false = biaya sekali (setup) */
    recurring: boolean;
}

export const PLAN_CATALOG: Record<PlanType, PlanMeta> = {
    basic: {
        name: 'Paket Dasar',
        price: 349000,
        dailyTokens: 5000,
        channels: ['widget'],
        durationMonths: 1,
        recurring: false,
    },
    whatsapp: {
        name: 'Add-on WhatsApp',
        price: 139000,
        dailyTokens: 15000,
        channels: ['widget', 'whatsapp'],
        durationMonths: 1,
        recurring: true,
    },
    telegram: {
        name: 'Add-on Telegram',
        price: 95999,
        dailyTokens: 10000,
        channels: ['widget', 'telegram'],
        durationMonths: 1,
        recurring: true,
    },
    'whatsapp+telegram': {
        name: 'Combo WA + Telegram',
        price: 234999,
        dailyTokens: 20000,
        channels: ['widget', 'whatsapp', 'telegram'],
        durationMonths: 1,
        recurring: true,
    },
};

export const PLAN_TYPES = Object.keys(PLAN_CATALOG) as PlanType[];

export const isPlanType = (value: unknown): value is PlanType =>
    typeof value === 'string' && Object.prototype.hasOwnProperty.call(PLAN_CATALOG, value);

export const planOf = (planType: string): PlanMeta | null =>
    isPlanType(planType) ? PLAN_CATALOG[planType] : null;

export const planPrice = (planType: string): number | null => planOf(planType)?.price ?? null;

export const planDailyTokens = (planType: string): number | null => planOf(planType)?.dailyTokens ?? null;

export const planChannels = (planType: string): PlanChannel[] => planOf(planType)?.channels ?? [];

export const planName = (planType: string): string => planOf(planType)?.name ?? planType;

type SubscriptionRow = {
    id: number;
    userId: number;
    planType: string;
    status: string;
    startDate: Date | null;
    endDate: Date | null;
    dailyTokenQuota: number;
    tokensUsedToday: number;
    lastQuotaReset: Date;
    createdAt: Date;
};

/** Baris dianggap berjalan bila statusnya active, belum kedaluwarsa, dan sudah dimulai. */
export const isRunning = (row: SubscriptionRow, now = new Date()): boolean =>
    row.status === 'active' &&
    (!row.endDate || row.endDate > now) &&
    (!row.startDate || row.startDate <= now);

export const daysRemaining = (endDate: Date | null | undefined, now = new Date()): number | null => {
    if (!endDate) return null;
    const ms = endDate.getTime() - now.getTime();
    return ms <= 0 ? 0 : Math.ceil(ms / (1000 * 60 * 60 * 24));
};

/**
 * Tandai baris yang sudah lewat tanggal sebagai expired (lazy, tanpa cron).
 *
 * WAJIB menyentuh status 'scheduled' juga: baris antrean yang tanggal
 * selesainya sudah lewat tidak boleh dibiarkan 'scheduled' selamanya —
 * sebelumnya baris seperti itu tidak pernah tersentuh sehingga menumpuk
 * sebagai antrean hantu.
 */
export const expireStaleSubscriptions = async (userId: number): Promise<void> => {
    await prisma.subscription.updateMany({
        where: {
            userId,
            status: { in: ['active', 'scheduled'] },
            endDate: { not: null, lte: new Date() },
        },
        data: { status: 'expired' },
    });
};

/**
 * Naikkan baris antrean menjadi aktif saat tanggal mulainya tiba.
 *
 * Tanpa ini, paket yang diantrekan (status 'scheduled') TIDAK PERNAH berjalan:
 * getRunningSubscriptions hanya membaca status 'active', dan tidak ada cron
 * di aplikasi ini. Pola lazy seperti expireStaleSubscriptions — dipanggil
 * setiap kali hak akses dihitung, jadi cukup sekali request setelah tanggalnya
 * lewat untuk mengaktifkannya.
 *
 * Syarat promosi: startDate sudah tiba (atau kosong) DAN belum lewat endDate.
 * Baris yang sudah lewat endDate ditangani expireStaleSubscriptions.
 */
export const promoteScheduledSubscriptions = async (userId: number): Promise<void> => {
    const now = new Date();
    await prisma.subscription.updateMany({
        where: {
            userId,
            status: 'scheduled',
            AND: [
                { OR: [{ startDate: null }, { startDate: { lte: now } }] },
                { OR: [{ endDate: null }, { endDate: { gt: now } }] },
            ],
        },
        data: { status: 'active' },
    });
};

/** Semua baris aktif yang benar-benar sedang berjalan, diurutkan dari yang paling cepat berakhir. */
export const getRunningSubscriptions = async (userId: number): Promise<SubscriptionRow[]> => {
    const now = new Date();
    const rows = await prisma.subscription.findMany({
        where: {
            userId,
            status: 'active',
            OR: [{ endDate: null }, { endDate: { gt: now } }],
            AND: [{ OR: [{ startDate: null }, { startDate: { lte: now } }] }],
        },
        orderBy: [{ endDate: 'asc' }, { createdAt: 'asc' }],
    });
    return rows as SubscriptionRow[];
};

export interface Entitlements {
    hasActive: boolean;
    subscriptions: SubscriptionRow[];
    planTypes: string[];
    channels: PlanChannel[];
    dailyTokenQuota: number;
    tokensUsedToday: number;
    remaining: number;
    endsAt: Date | null;
}

/**
 * Hak akses = gabungan semua paket yang sedang berjalan.
 *
 * Urutan lifecycle WAJIB expire → promote → reset:
 * 1. expire dulu, supaya baris yang sudah lewat tanggal tidak ikut dinaikkan.
 * 2. promote, supaya paket antrean yang tanggalnya tiba langsung berjalan.
 * 3. reset penghitung harian, supaya kuota kemarin tidak terbawa.
 *
 * Sebelumnya langkah 2 dan 3 tidak ada: paket 'scheduled' tidak pernah
 * berjalan, dan kuota harian tampak habis selamanya setelah hari berganti
 * di semua layar yang memakai getEntitlements (halaman pembayaran, Telegram,
 * subscriptionMiddleware) — reset hanya terjadi di enforceTokenQuota.
 */
export const getEntitlements = async (userId: number): Promise<Entitlements> => {
    await expireStaleSubscriptions(userId);
    await promoteScheduledSubscriptions(userId);
    const runningRows = await getRunningSubscriptions(userId);
    const rows = await resetDailyCountersIfNeeded(runningRows);

    const channels = new Set<PlanChannel>();
    for (const row of rows) {
        for (const channel of planChannels(row.planType)) channels.add(channel);
    }

    const dailyTokenQuota = rows.reduce((total, row) => total + (row.dailyTokenQuota || 0), 0);
    const tokensUsedToday = rows.reduce((total, row) => total + (row.tokensUsedToday || 0), 0);
    const endsAt = rows.reduce<Date | null>((latest, row) => {
        if (!row.endDate) return latest;
        if (!latest || row.endDate > latest) return row.endDate;
        return latest;
    }, null);

    return {
        hasActive: rows.length > 0,
        subscriptions: rows,
        planTypes: rows.map((row) => row.planType),
        channels: Array.from(channels),
        dailyTokenQuota,
        tokensUsedToday,
        remaining: Math.max(dailyTokenQuota - tokensUsedToday, 0),
        endsAt,
    };
};

export const hasChannelAccess = async (userId: number, channel: PlanChannel): Promise<boolean> => {
    const entitlements = await getEntitlements(userId);
    return entitlements.channels.includes(channel);
};

/** Reset penghitung harian per baris bila hari sudah berganti. */
export const resetDailyCountersIfNeeded = async (rows: SubscriptionRow[]): Promise<SubscriptionRow[]> => {
    const now = new Date();
    const resetRows: SubscriptionRow[] = [];

    for (const row of rows) {
        if (now.toDateString() === new Date(row.lastQuotaReset).toDateString()) {
            resetRows.push(row);
            continue;
        }
        await prisma.subscription.update({
            where: { id: row.id },
            data: { tokensUsedToday: 0, lastQuotaReset: now },
        });
        resetRows.push({ ...row, tokensUsedToday: 0, lastQuotaReset: now });
    }

    return resetRows;
};

interface ApprovalPlan {
    status: 'active' | 'scheduled';
    startDate: Date;
    endDate: Date;
}

/**
 * Aturan aktivasi saat admin menyetujui pembayaran:
 * - Paket BEDA → langsung aktif sekarang.
 * - Paket SAMA yang masih berjalan → diantrekan (scheduled) mulai saat paket itu habis.
 * - Tidak pernah memakai tanggal paket LAIN sebagai start.
 */
export const planActivation = async (userId: number, planType: string, client: any = prisma): Promise<ApprovalPlan> => {
    const now = new Date();
    const durationMonths = planOf(planType)?.durationMonths ?? 1;

    const samePlanRows = await client.subscription.findMany({
        where: {
            userId,
            planType,
            status: { in: ['active', 'scheduled'] },
            OR: [{ endDate: null }, { endDate: { gt: now } }],
        },
        orderBy: { endDate: 'desc' },
        select: { endDate: true },
    });

    const rows: Array<{ endDate: Date | null }> = samePlanRows;
    const latestEnd = rows.reduce((latest: Date | null, row) => {
        if (!row.endDate) return latest;
        if (!latest || row.endDate > latest) return row.endDate;
        return latest;
    }, null);

    if (latestEnd && latestEnd > now) {
        const endDate = new Date(latestEnd);
        endDate.setMonth(endDate.getMonth() + durationMonths);
        return { status: 'scheduled', startDate: latestEnd, endDate };
    }

    const startDate = now;
    const endDate = new Date(startDate);
    endDate.setMonth(endDate.getMonth() + durationMonths);
    return { status: 'active', startDate, endDate };
};
