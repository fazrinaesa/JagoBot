/**
 * Siapkan akun demo berisi data celah pengetahuan untuk pemeriksaan UI.
 * Jalankan: npx tsx scripts/seed-demo-gaps.ts
 */
import * as bcrypt from 'bcryptjs';
import prisma from '../src/lib/prisma';
import { runChatTurn } from '../src/lib/chatEngine';

const EMAIL = 'demo-gaps@jagobot.test';
const PASSWORD = 'DemoJago123!';

async function main() {
    // Bersihkan demo lama
    const old = await prisma.user.findUnique({ where: { email: EMAIL } });
    if (old) {
        const bots = await prisma.bot.findMany({ where: { userId: old.id }, select: { id: true } });
        const ids = bots.map((b) => b.id);
        await prisma.chatLog.deleteMany({ where: { botId: { in: ids } } });
        await prisma.conversation.deleteMany({ where: { botId: { in: ids } } });
        await prisma.documentChunk.deleteMany({ where: { knowledgeBase: { botId: { in: ids } } } });
        await prisma.knowledgeBase.deleteMany({ where: { botId: { in: ids } } });
        await prisma.bot.deleteMany({ where: { userId: old.id } });
        await prisma.subscription.deleteMany({ where: { userId: old.id } });
        await prisma.user.delete({ where: { id: old.id } });
    }

    const user = await prisma.user.create({
        data: {
            nama_toko: 'Bela Salon',
            email: EMAIL,
            password: await bcrypt.hash(PASSWORD, 10),
            nama_lengkap: 'Bela Demo',
            role: 'USER',
        },
    });
    const bot = await prisma.bot.create({
        data: {
            userId: user.id,
            nama_bot: 'Asisten Bela Salon',
            personality: 'Ramah',
            instructions: 'Jawab singkat, ramah, dan jelas.',
        },
    });

    await prisma.subscription.create({
        data: {
            userId: user.id,
            planType: 'basic',
            status: 'active',
            startDate: new Date(),
            endDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
            dailyTokenQuota: 5000,
        },
    });

    await prisma.knowledgeBase.create({
        data: {
            botId: bot.id,
            nama_sumber: 'Info Bela Salon',
            status: 'ready',
            tipe_sumber: 'manual',
            isi_teks: `# Jam Operasional
Bela Salon buka setiap hari Senin sampai Sabtu, pukul 09.00 sampai 20.00 WIB. Minggu tutup.

# Harga Layanan
Potong rambut Rp50.000. Cuci blow Rp35.000. Creambath Rp75.000. Catok Rp40.000.

# Lokasi
Jl. Sukajadi No. 12, Bandung. Dekat alun-alun, sebelah apotek.

# Pemesanan
Bisa datang langsung atau pesan lewat WhatsApp di 0812-3456-7890.`,
        },
    });

    // Pertanyaan yang ADA di knowledge → terjawab
    const answered = [
        'jam buka salon jam berapa?',
        'berapa harga creambath?',
        'lokasi salon di mana?',
    ];
    // Pertanyaan yang TIDAK ada → jadi celah pengetahuan
    const unanswered = [
        'apakah ada layanan smoothing rambut?',
        'apakah ada layanan smoothing rambut?',
        'apakah ada layanan smoothing rambut?',
        'bisa bayar pakai kartu kredit tidak?',
        'bisa bayar pakai kartu kredit tidak?',
        'apakah menerima reservasi untuk acara pernikahan?',
        'ada promo bulan ini?',
        'ada promo bulan ini?',
        'apakah bisa panggil ke rumah?',
        'berapa biaya untuk anak-anak?',
    ];

    console.log('Menjalankan chat uji (ini memanggil LLM, mohon tunggu)...');
    const sessionKey = `demo-${Date.now()}`;

    for (const message of answered) {
        const turn = await runChatTurn({ botId: bot.id, message, sessionKey, channel: 'widget' });
        console.log(`  [${turn.answerSource}] ${message} -> ${turn.answered}`);
    }
    for (const message of unanswered) {
        const turn = await runChatTurn({ botId: bot.id, message, sessionKey, channel: 'widget' });
        console.log(`  [${turn.answerSource}] ${message} -> ${turn.answered} (${turn.failReason})`);
    }

    // Tambah beberapa dari kanal lain agar dashboard terlihat beragam
    await runChatTurn({
        botId: bot.id,
        message: 'apakah bisa pesan lewat gofood?',
        sessionKey: `demo-tg-${Date.now()}`,
        channel: 'telegram',
    });

    const total = await prisma.chatLog.count({ where: { botId: bot.id } });
    const failed = await prisma.chatLog.count({ where: { botId: bot.id, answered: false } });
    console.log(`\nSelesai: ${total} baris chat, ${failed} gagal dijawab.`);
    console.log(`Akun demo : ${EMAIL}`);
    console.log(`Password  : ${PASSWORD}`);
}

main()
    .catch((e) => {
        console.error(e);
        process.exitCode = 1;
    })
    .finally(async () => {
        await prisma.$disconnect();
    });
