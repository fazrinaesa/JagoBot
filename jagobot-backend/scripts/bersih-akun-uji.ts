/**
 * Hapus residu akun uji (@example.test) yang tertinggal dari skrip verifikasi.
 * Akun demo (*@jagobot.test) TIDAK disentuh.
 * Jalankan: npx tsx scripts/bersih-akun-uji.ts [--apply]
 */
import prisma from '../src/lib/prisma';

const APPLY = process.argv.includes('--apply');

async function main() {
    const users = await prisma.user.findMany({
        where: { email: { endsWith: '@example.test' } },
        select: { id: true, email: true, nama_toko: true },
    });

    console.log(`Akun uji ditemukan: ${users.length}`);
    for (const u of users) console.log(` - ${u.id} | ${u.email} | ${u.nama_toko}`);

    if (!users.length || !APPLY) {
        console.log(APPLY ? 'Tidak ada yang perlu dihapus.' : 'Dry-run. Tambahkan --apply untuk menghapus.');
        return;
    }

    const ids = users.map((u) => u.id);
    const bots = await prisma.bot.findMany({ where: { userId: { in: ids } }, select: { id: true } });
    const botIds = bots.map((b) => b.id);

    const res = await prisma.$transaction([
        prisma.chatLog.deleteMany({ where: { botId: { in: botIds } } }),
        prisma.conversation.deleteMany({ where: { botId: { in: botIds } } }),
        prisma.apiUsageLog.deleteMany({ where: { botId: { in: botIds } } }),
        prisma.knowledgeBase.deleteMany({ where: { botId: { in: botIds } } }),
        prisma.subscription.deleteMany({ where: { userId: { in: ids } } }),
        prisma.paymentProof.deleteMany({ where: { userId: { in: ids } } }),
        prisma.bot.deleteMany({ where: { userId: { in: ids } } }),
        prisma.user.deleteMany({ where: { id: { in: ids } } }),
    ]);

    console.log(`Dihapus: ${res[res.length - 1].count} pengguna, ${res[res.length - 2].count} bot, ${res[0].count} chat log.`);
}

main().finally(() => prisma.$disconnect());
