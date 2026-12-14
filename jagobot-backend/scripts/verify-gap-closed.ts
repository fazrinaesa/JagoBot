/**
 * Bukti alur tertutup: setelah UMKM melengkapi celah pengetahuan,
 * pertanyaan yang sama harus terjawab.
 *
 * Jalankan: npx tsx scripts/verify-gap-closed.ts
 */
import prisma from '../src/lib/prisma';
import { runChatTurn } from '../src/lib/chatEngine';

async function main() {
    const user = await prisma.user.findUnique({
        where: { email: 'demo-gaps@jagobot.test' },
        select: { id: true },
    });
    if (!user) {
        console.log('Akun demo tidak ada — jalankan seed-demo-gaps.ts dulu.');
        return;
    }
    const bot = await prisma.bot.findFirst({ where: { userId: user.id }, select: { id: true } });
    if (!bot) {
        console.log('Bot demo tidak ada.');
        return;
    }

    const pertanyaan = 'apakah ada layanan smoothing rambut?';
    console.log(`\nPertanyaan: "${pertanyaan}"\n`);

    const turn = await runChatTurn({
        botId: bot.id,
        message: pertanyaan,
        sessionKey: `verify-closed-${Date.now()}`,
        channel: 'widget',
    });

    console.log('  answerSource          :', turn.answerSource);
    console.log('  answered              :', turn.answered);
    console.log('  matchedKnowledgeTitle :', turn.matchedKnowledgeTitle);
    console.log('  matchScore            :', turn.matchScore);
    console.log('  balasan               :', turn.reply.slice(0, 160));

    const ok = turn.answered === true && turn.answerSource === 'knowledge';
    console.log(`\n  ${ok ? 'PASS' : 'FAIL'} — pertanyaan yang tadinya celah kini terjawab\n`);

    // Bersihkan baris uji ini agar data demo tidak bertambah
    await prisma.chatLog.deleteMany({ where: { botId: bot.id, conversation: { sessionKey: { startsWith: 'verify-closed-' } } } });
    await prisma.conversation.deleteMany({ where: { botId: bot.id, sessionKey: { startsWith: 'verify-closed-' } } });

    process.exitCode = ok ? 0 : 1;
}

main()
    .catch((e) => {
        console.error(e);
        process.exitCode = 1;
    })
    .finally(async () => {
        await prisma.$disconnect();
    });
