/**
 * Uji end-to-end alur chat tanpa RAG + pencatatan celah pengetahuan.
 *
 * Membuat user + bot + knowledge sementara, menjalankan beberapa giliran chat,
 * lalu memeriksa ChatLog dan laporan celah pengetahuan. Semua data uji dihapus
 * di akhir (kecuali `--keep`).
 *
 * Jalankan dari folder jagobot-backend:
 *   npx tsx scripts/verify-chat-e2e.ts
 */
import prisma from '../src/lib/prisma';
import { runChatTurn } from '../src/lib/chatEngine';

const KEEP = process.argv.includes('--keep');

const line = (label: string, value: any) =>
    console.log(`  ${label.padEnd(38)} ${typeof value === 'string' ? value : JSON.stringify(value)}`);

let pass = 0;
let fail = 0;
const check = (name: string, ok: boolean, detail?: any) => {
    if (ok) {
        pass += 1;
        console.log(`  PASS  ${name}`);
    } else {
        fail += 1;
        console.log(`  FAIL  ${name}${detail !== undefined ? ` -> ${JSON.stringify(detail)}` : ''}`);
    }
};

async function main() {
    const stamp = Date.now();
    const email = `e2e-${stamp}@example.test`;

    console.log('\n=== Persiapan data uji ===');
    const user = await prisma.user.create({
        data: {
            nama_toko: 'Toko Uji E2E',
            email,
            password: 'x',
            nama_lengkap: 'Pemilik Uji',
        },
    });
    const bot = await prisma.bot.create({
        data: {
            userId: user.id,
            nama_bot: 'Asisten Uji',
            personality: 'Ramah',
            instructions: 'Jawab singkat dan jelas.',
        },
    });

    const knowledge = await prisma.knowledgeBase.create({
        data: {
            botId: bot.id,
            nama_sumber: 'Info Toko Uji',
            status: 'ready',
            tipe_sumber: 'manual',
            isi_teks: `# Jam Operasional
Kami buka Senin sampai Sabtu pukul 08.00 sampai 17.00 WIB.

# Harga Kaos
Kaos polos Rp75.000 per pcs. Kaos sablon Rp95.000 per pcs.

# Pengiriman
Pengiriman memakai JNE dan SiCepat, estimasi 2 sampai 3 hari kerja.`,
        },
    });
    line('user id', user.id);
    line('bot id', bot.id);
    line('knowledge id', knowledge.id);

    console.log('\n=== 1. Sapaan (tidak boleh jadi celah) ===');
    const greet = await runChatTurn({
        botId: bot.id,
        message: 'halo',
        sessionKey: `e2e-${stamp}`,
        customerName: 'Budi',
        channel: 'widget',
    });
    line('answerSource', greet.answerSource);
    line('answered', greet.answered);
    line('balasan', greet.reply.slice(0, 70) + '...');
    check('sapaan dikenali', greet.answerSource === 'greeting');
    check('sapaan dianggap terjawab', greet.answered === true);
    check('sapaan menyapa nama', greet.reply.includes('Budi'));

    console.log('\n=== 2. Pertanyaan yang ADA di knowledge ===');
    const known = await runChatTurn({
        botId: bot.id,
        message: 'jam buka toko jam berapa?',
        sessionKey: `e2e-${stamp}`,
        channel: 'widget',
    });
    line('answerSource', known.answerSource);
    line('answered', known.answered);
    line('matchedKnowledgeTitle', known.matchedKnowledgeTitle);
    line('matchScore', known.matchScore);
    line('balasan', known.reply.slice(0, 90) + '...');
    check('dijawab dari knowledge', known.answerSource === 'knowledge');
    check('ditandai terjawab', known.answered === true);
    check('entri yang cocok benar', known.matchedKnowledgeTitle === 'Jam Operasional', known.matchedKnowledgeTitle);

    console.log('\n=== 3. Pertanyaan yang TIDAK ada di knowledge -> celah ===');
    const unknown = await runChatTurn({
        botId: bot.id,
        message: 'apakah menerima pembayaran dengan kartu kredit bank antartika?',
        sessionKey: `e2e-${stamp}`,
        channel: 'widget',
    });
    line('answerSource', unknown.answerSource);
    line('answered', unknown.answered);
    line('failReason', unknown.failReason);
    check('ditandai gagal', unknown.answered === false);
    check('sumber fallback', unknown.answerSource === 'fallback');
    check('alasan no_knowledge', unknown.failReason === 'no_knowledge', unknown.failReason);

    console.log('\n=== 4. Percakapan multi-turn (lanjutan sesi yang sama) ===');
    const follow = await runChatTurn({
        botId: bot.id,
        message: 'kalau kaos sablon berapa harganya?',
        sessionKey: `e2e-${stamp}`,
        channel: 'widget',
    });
    line('conversationId sama?', follow.conversationId === known.conversationId);
    line('matchedKnowledgeTitle', follow.matchedKnowledgeTitle);
    line('answerSource', follow.answerSource);
    line('failReason', follow.failReason);
    line('balasan', follow.reply);
    check('satu percakapan berlanjut', follow.conversationId === known.conversationId);
    check('cocok ke entri harga', follow.matchedKnowledgeTitle === 'Harga Kaos', follow.matchedKnowledgeTitle);

    console.log('\n=== 5. Periksa ChatLog tersimpan dengan penanda ===');
    const logs = await prisma.chatLog.findMany({
        where: { botId: bot.id },
        orderBy: { id: 'asc' },
        select: {
            id: true,
            userMessage: true,
            answered: true,
            answerSource: true,
            failReason: true,
            conversationId: true,
            channel: true,
            matchedKnowledgeTitle: true,
        },
    });
    console.log('  ── isi ChatLog ──');
    for (const log of logs) {
        console.log(
            `    #${log.id} [${log.answerSource}] answered=${log.answered} fail=${log.failReason ?? '-'} ` +
                `conv=${log.conversationId} "${log.userMessage.slice(0, 40)}"`,
        );
    }
    check('semua giliran tercatat', logs.length === 4, logs.length);
    check('semua punya answerSource', logs.every((l) => l.answerSource !== null));
    check('semua punya conversationId', logs.every((l) => l.conversationId !== null));
    check('semua punya channel', logs.every((l) => l.channel === 'widget'));

    const conversations = await prisma.conversation.count({ where: { botId: bot.id } });
    line('jumlah percakapan', conversations);
    check('hanya satu percakapan', conversations === 1, conversations);

    console.log('\n=== 6. Laporan celah pengetahuan ===');
    const gaps = await prisma.chatLog.findMany({
        where: { botId: bot.id, answered: false },
        select: { userMessage: true, failReason: true },
    });
    line('jumlah baris gagal', gaps.length);
    for (const gap of gaps) console.log(`    - "${gap.userMessage.slice(0, 50)}" (${gap.failReason})`);
    check('tepat 1 pertanyaan gagal (pertanyaan harga tetap terjawab)', gaps.length === 1, gaps.length);
    check('sapaan TIDAK masuk celah', !gaps.some((g) => g.userMessage === 'halo'));

    console.log('\n=== 7. Pengetahuan kosong -> alasan berbeda ===');
    const botKosong = await prisma.bot.create({
        data: { userId: user.id, nama_bot: 'Bot Tanpa Info', personality: 'Ramah' },
    });
    const empty = await runChatTurn({
        botId: botKosong.id,
        message: 'berapa harga sepatu?',
        sessionKey: `e2e-empty-${stamp}`,
        channel: 'widget',
    });
    line('failReason', empty.failReason);
    check('alasan empty_knowledge', empty.failReason === 'empty_knowledge', empty.failReason);

    console.log('\n=== 8. Baris lama (data sebelum migrasi) tetap aman ===');
    const legacy = await prisma.chatLog.create({
        data: {
            botId: bot.id,
            userMessage: 'pesan lama tanpa penanda',
            aiResponse: 'jawaban lama',
            platform: 'Pelanggan',
        },
    });
    check('baris lama bisa dibuat', legacy.id > 0);
    check('answered NULL (tidak dihitung gagal)', legacy.answered === null);
    const afterLegacy = await prisma.chatLog.count({
        where: { botId: bot.id, answered: false },
    });
    check('baris lama tidak menambah jumlah celah', afterLegacy === gaps.length, {
        sebelum: gaps.length,
        sesudah: afterLegacy,
    });

    if (!KEEP) {
        console.log('\n=== Bersihkan data uji ===');
        // Hapus berurutan: relasi Bot -> KnowledgeBase tidak memakai onDelete cascade.
        const allBots = await prisma.bot.findMany({ where: { userId: user.id }, select: { id: true } });
        const botIds = allBots.map((b) => b.id);
        await prisma.chatLog.deleteMany({ where: { botId: { in: botIds } } });
        await prisma.conversation.deleteMany({ where: { botId: { in: botIds } } });
        await prisma.documentChunk.deleteMany({
            where: { knowledgeBase: { botId: { in: botIds } } },
        });
        await prisma.knowledgeBase.deleteMany({ where: { botId: { in: botIds } } });
        await prisma.bot.deleteMany({ where: { userId: user.id } });
        await prisma.user.delete({ where: { id: user.id } });
        const sisaBot = await prisma.bot.count({ where: { userId: user.id } });
        const sisaConv = await prisma.conversation.count({ where: { botId: bot.id } });
        check('bot terhapus (cascade)', sisaBot === 0, sisaBot);
        check('percakapan terhapus (cascade)', sisaConv === 0, sisaConv);
    } else {
        console.log('\n(--keep: data uji dibiarkan)');
    }

    console.log('\n════════════════════════════════');
    console.log(`  LULUS: ${pass}   GAGAL: ${fail}`);
    console.log('════════════════════════════════\n');
}

main()
    .catch((error) => {
        console.error('Gagal menjalankan uji:', error);
        process.exitCode = 1;
    })
    .finally(async () => {
        await prisma.$disconnect();
    });
