import { Request, Response } from 'express';
import prisma from '../lib/prisma';

/** Label kanal yang ramah dibaca di dashboard. */
const CHANNEL_LABELS: Record<string, string> = {
    playground: 'Playground (uji coba)',
    widget: 'Widget Web',
    widget_web: 'Widget Web',
    app_dashboard: 'Playground (uji coba)',
    telegram: 'Telegram',
    whatsapp: 'WhatsApp',
};

/**
 * Kata yang menandakan pelanggan berniat membeli/memesan.
 *
 * Dipakai untuk "Tingkat Konversi". JagoBot belum punya tabel pesanan, jadi
 * konversi diukur dari percakapan nyata: berapa persen percakapan pelanggan
 * yang berisi niat beli (tanya harga, mau pesan, tanya total, minta antar).
 * Sengaja TIDAK memakai "berapa" saja supaya "jam berapa bukanya?" tidak
 * dihitung sebagai niat beli.
 */
const PURCHASE_INTENT =
    /\b(pesan|memesan|beli|membeli|order|checkout|harga|harganya|total|bayar|pembayaran|transfer|antar|diantar|delivery|ongkir|stok|ready)\b/i;

export const getDashboardStats = async (req: Request, res: Response) => {
    try {
        const idDariToken = (req as any).user.id || (req as any).user.userId;
        const { botId, period } = req.query;

        const userWithBots = await prisma.user.findUnique({
            where: { id: Number(idDariToken) },
            include: { bots: true }
        });

        if (!userWithBots) {
            return res.status(404).json({ message: "User tidak ditemukan" });
        }

        const targetBotIds = botId
            ? [Number(botId)]
            : userWithBots.bots.map(bot => bot.id);

        const activeBot = userWithBots.bots.find(b => b.id === Number(botId));
        const rawName = activeBot ? activeBot.nama_bot : userWithBots.nama_toko;
        const displayName = rawName?.replace(/asisten\s+/gi, "");

        // --- LOGIKA FILTER DINAMIS ---
        const now = new Date();
        let startDate: Date;
        // Penentuan rentang waktu untuk perhitungan tren (periode sebelumnya)
        let pastStartDate: Date;

        const endDate = now;

        if (period === 'minggu') {
            startDate = new Date(now);
            startDate.setDate(now.getDate() - ((now.getDay() + 6) % 7));
            startDate.setHours(0, 0, 0, 0);

            // Past Start Date: 7 hari sebelum startDate
            pastStartDate = new Date(startDate);
            pastStartDate.setDate(pastStartDate.getDate() - 7);
        } else {
            startDate = new Date(now.getFullYear(), now.getMonth(), 1);

            // Past Start Date: 1 bulan sebelum startDate
            pastStartDate = new Date(startDate);
            pastStartDate.setMonth(pastStartDate.getMonth() - 1);
        }

        // --- 1. HITUNG DATA SEKARANG ---
        const totalChatCount = await prisma.chatLog.count({
            where: {
                botId: { in: targetBotIds },
                createdAt: { gte: startDate, lte: endDate }  // ✅ timestamp → createdAt
            }
        });

        // --- 2. HITUNG DATA PERIODE LALU (UNTUK TREN) ---
        const pastChatCount = await prisma.chatLog.count({
            where: {
                botId: { in: targetBotIds },
                createdAt: { gte: pastStartDate, lt: startDate }  // ✅ timestamp → createdAt
            }
        });

        // Logika Persentase Tren
        const chatDiff = totalChatCount - pastChatCount;
        const chatTrend = pastChatCount > 0
            ? ((chatDiff / pastChatCount) * 100).toFixed(1)
            : (totalChatCount > 0 ? "100" : "0");

        // --- 3. HITUNG RATA-RATA WAKTU RESPON ---
        const avgResponseQuery = await prisma.chatLog.aggregate({
            _avg: { response_time_ms: true },
            where: {
                botId: { in: targetBotIds },
                createdAt: { gte: startDate, lte: endDate }
            }
        });
        
        const finalAvgRes = avgResponseQuery._avg.response_time_ms 
            ? (avgResponseQuery._avg.response_time_ms / 1000).toFixed(1) 
            : "0.0";

        // --- 3b. PELANGGAN BARU (real-time dari tabel Conversation) ---
        // Satu Conversation = satu pelanggan yang memulai percakapan.
        // Kanal "playground" adalah uji coba pemilik toko, bukan pelanggan, jadi
        // tidak dihitung.
        const pelangganBaru = await prisma.conversation.count({
            where: {
                botId: { in: targetBotIds },
                createdAt: { gte: startDate, lte: endDate },
                channel: { not: 'playground' },
            },
        });

        // --- 3c. TINGKAT KONVERSI (real-time dari isi pesan pelanggan) ---
        // JagoBot belum punya tabel pesanan, jadi konversi diukur dari percakapan
        // nyata: persentase chat yang berisi niat beli (harga/pesan/antar/bayar).
        // Playground dikecualikan; bila periode itu belum ada chat pelanggan,
        // seluruh chat dipakai agar angkanya tetap terisi.
        const periodMessages = await prisma.chatLog.findMany({
            where: {
                botId: { in: targetBotIds },
                createdAt: { gte: startDate, lte: endDate },
            },
            select: { userMessage: true, channel: true, platform: true },
        });
        const customerMessages = periodMessages.filter(
            (m) => (m.channel ?? m.platform) !== 'playground',
        );
        const conversionBase = customerMessages.length > 0 ? customerMessages : periodMessages;
        const intentCount = conversionBase.filter((m) => PURCHASE_INTENT.test(m.userMessage || '')).length;
        const conversionRate =
            conversionBase.length > 0 ? ((intentCount / conversionBase.length) * 100).toFixed(1) : '0.0';

        // --- 3d. KEPUASAN PELANGGAN (real-time, proksi dari penanda kualitas) ---
        // Belum ada tabel rating/feedback, jadi dipakai rasio pesan yang
        // benar-benar terjawab (`answered = true`). Jujur dan langsung dari
        // data: 100% berarti semua pertanyaan di periode ini terjawab dari
        // knowledge, turun berarti ada celah yang perlu dilengkapi.
        const ratedChats = periodMessages.length;
        const answeredChats = await prisma.chatLog.count({
            where: {
                botId: { in: targetBotIds },
                createdAt: { gte: startDate, lte: endDate },
                answered: true,
            },
        });
        const satisfactionRate =
            ratedChats > 0 ? Math.round((answeredChats / ratedChats) * 100) : 0;

        const chartStartDate = period === 'minggu'
            ? new Date(startDate)
            : new Date(now.getFullYear(), now.getMonth(), 1);

        const recentChats = await prisma.chatLog.findMany({
            where: {
                botId: { in: targetBotIds },
                createdAt: { gte: chartStartDate, lte: now }
            },
            select: { createdAt: true }
        });

        const chartData: { name: string; chats: number; orders: number }[] = [];
        const daysOfWeek = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
        const chartDays = period === 'minggu' ? 7 : now.getDate();
        for (let i = 0; i < chartDays; i++) {
            const d = new Date(chartStartDate);
            d.setDate(chartStartDate.getDate() + i);
            const dayName = daysOfWeek[d.getDay()];
            const localDate = new Date(d.getTime() - (d.getTimezoneOffset() * 60000));
            const dateStr = localDate.toISOString().split('T')[0];
            const count = recentChats.filter(chat => {
                const chatDate = new Date(chat.createdAt.getTime() - (chat.createdAt.getTimezoneOffset() * 60000));
                return chatDate.toISOString().split('T')[0] === dateStr;
            }).length;
            chartData.push({ name: dayName, chats: count, orders: 0 });
        }

        // --- 4. TOP FAQ DINAMIS ---
        const topFaqQuery = await prisma.chatLog.groupBy({
            by: ['userMessage'],
            _count: {
                userMessage: true
            },
            where: {
                botId: { in: targetBotIds },
                createdAt: { gte: startDate, lte: endDate },
                userMessage: { not: '' } // Abaikan pesan kosong
            },
            orderBy: {
                _count: {
                    userMessage: 'desc'
                }
            },
            take: 5
        });

        const topFaq = topFaqQuery.map((faq) => ({
            q: faq.userMessage,
            count: faq._count.userMessage
        }));

        // --- RETURN RESPONSE DENGAN DATA BARU ---
        res.status(200).json({
            nama_toko: displayName || "Toko JagoBot",
            stats: {
                totalChat: totalChatCount,
                chatTrend: `${chatDiff >= 0 ? '+' : ''}${chatTrend}%`,
                isChatPositive: chatDiff >= 0,
                pelangganBaru: pelangganBaru,
                tingkatKonversi: `${conversionRate}%`,
                kepuasanPelanggan: `${satisfactionRate}%`,
                avgResponse: `${finalAvgRes}s`, // Waktu respon real-time
                chartData: chartData,
                topFaq: topFaq
            }
        });

    } catch (error: any) {
        console.error("Prisma Error:", error.message);
        res.status(500).json({
            message: "Gagal mengambil data dashboard",
            error: error.message
        });
    }
};

export const getAnalyticsStats = async (req: Request, res: Response) => {
    try {
        const idDariToken = (req as any).user.id || (req as any).user.userId;
        const { botId, period } = req.query;

        // Verifikasi ownership
        const userWithBots = await prisma.user.findUnique({
            where: { id: Number(idDariToken) },
            include: { bots: true }
        });

        if (!userWithBots) {
            return res.status(404).json({ message: "User tidak ditemukan" });
        }

        const targetBotIds = botId
            ? [Number(botId)]
            : userWithBots.bots.map(bot => bot.id);

        const now = new Date();
        let startDate: Date;
        
        if (period === 'minggu') {
            startDate = new Date(now);
            startDate.setDate(now.getDate() - ((now.getDay() + 6) % 7));
            startDate.setHours(0, 0, 0, 0);
        } else {
            startDate = new Date(now.getFullYear(), now.getMonth(), 1);
        }
        const endDate = now;

        // 1. Total Percakapan
        const totalChats = await prisma.chatLog.count({
            where: {
                botId: { in: targetBotIds },
                createdAt: { gte: startDate, lte: endDate }
            }
        });

        // 2. Waktu Respon
        const avgResponseQuery = await prisma.chatLog.aggregate({
            _avg: { response_time_ms: true },
            where: {
                botId: { in: targetBotIds },
                createdAt: { gte: startDate, lte: endDate }
            }
        });
        const responseTimeSec = avgResponseQuery._avg.response_time_ms 
            ? (avgResponseQuery._avg.response_time_ms / 1000).toFixed(1) 
            : "0.0";

        // 3. Tingkat Penyelesaian
        // Persentase chat yang benar-benar terjawab (`answered = true`).
        const answeredChats = await prisma.chatLog.count({
            where: {
                botId: { in: targetBotIds },
                createdAt: { gte: startDate, lte: endDate },
                answered: true,
            }
        });
        const completionRate = totalChats > 0 ? Math.round((answeredChats / totalChats) * 100) : 0;

        // 4. Volume Chat Harian (Line/Bar Chart)
        const recentChats = await prisma.chatLog.findMany({
            where: {
                botId: { in: targetBotIds },
                createdAt: { gte: startDate, lte: endDate }
            },
            select: { createdAt: true }
        });

        const chatData: { name: string; chats: number }[] = [];
        const daysOfWeek = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
        const numDays = period === 'minggu' ? 7 : now.getDate();
        
        for (let i = numDays - 1; i >= 0; i--) {
            const d = new Date();
            d.setDate(d.getDate() - i);
            let dayName = "";
            if (period === 'minggu') {
                 dayName = daysOfWeek[d.getDay()];
            } else {
                 dayName = d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short' });
            }
            
            const localDate = new Date(d.getTime() - (d.getTimezoneOffset() * 60000));
            const dateStr = localDate.toISOString().split('T')[0];
            const count = recentChats.filter(chat => {
                const chatDate = new Date(chat.createdAt.getTime() - (chat.createdAt.getTimezoneOffset() * 60000));
                return chatDate.toISOString().split('T')[0] === dateStr;
            }).length;
            chatData.push({ name: dayName, chats: count });
        }

        // 5. Sumber Chat (Donut Chart)
        //
        // Nilai `platform` di database adalah "playground", "widget", "telegram"
        // (lihat ChatTurnInput.channel). Versi lama memfilter
        // ['widget_web','app_dashboard','whatsapp','telegram'] — nama yang tidak
        // pernah ditulis — sehingga hasilnya SELALU kosong. Sekarang tidak ada
        // filter nama; semua kanal dikelompokkan lalu diberi label ramah.
        const sources = await prisma.chatLog.groupBy({
            by: ['platform'],
            _count: { platform: true },
            where: {
                botId: { in: targetBotIds },
                createdAt: { gte: startDate, lte: endDate },
            }
        });

        const totalSourceCount = sources.reduce((acc, curr) => acc + curr._count.platform, 0);

        const colors = ["#10b981", "#1800ad", "#94a3b8", "#f59e0b", "#7c3aed"];
        const sourceData = sources
            .map((s, idx) => ({
                name: CHANNEL_LABELS[s.platform] ?? s.platform,
                value: totalSourceCount > 0 ? Math.round((s._count.platform / totalSourceCount) * 100) : 0,
                count: s._count.platform,
                color: colors[idx % colors.length],
            }))
            .sort((a, b) => b.count - a.count);

        res.status(200).json({
            status: "success",
            data: {
                totalChats,
                responseTime: `${responseTimeSec}s`,
                completionRate: `${completionRate}%`,
                chatData,
                sourceData
            }
        });

    } catch (error: any) {
        console.error("Get Analytics Error:", error.message);
        res.status(500).json({ status: "error", message: "Gagal mengambil data analitik" });
    }
};