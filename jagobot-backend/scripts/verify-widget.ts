/**
 * Uji endpoint publik yang dipakai widget + kontrak responsnya.
 * Jalankan: npx tsx scripts/verify-widget.ts
 */
import prisma from '../src/lib/prisma';

const BASE = 'http://localhost:5000/api';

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
    const user = await prisma.user.findUnique({
        where: { email: 'demo-gaps@jagobot.test' },
        select: { id: true },
    });
    const bot = user
        ? await prisma.bot.findFirst({ where: { userId: user.id }, select: { id: true } })
        : null;
    if (!bot) {
        console.log('Bot demo tidak ada — jalankan seed-demo-gaps.ts dulu.');
        return;
    }

    const sessionKey = `widget-test-${Date.now()}`;

    console.log('\n=== 1. Widget: pertanyaan yang ADA di knowledge ===');
    const r1 = await fetch(`${BASE}/public/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ botId: bot.id, message: 'jam buka salon jam berapa?', sessionKey }),
    });
    const j1: any = await r1.json();
    console.log('  HTTP', r1.status);
    console.log('  kunci level atas:', Object.keys(j1).join(', '));
    console.log('  reply:', String(j1.reply || '').slice(0, 80));
    check('HTTP 200', r1.status === 200, r1.status);
    check('ADA field "reply" di level atas (kontrak widget lama)', typeof j1.reply === 'string' && j1.reply.length > 0, j1.reply);
    check('ada data tambahan', Boolean(j1.data));
    check('ditandai terjawab', j1.data?.answered === true);
    check('sumber knowledge', j1.data?.answerSource === 'knowledge', j1.data?.answerSource);

    console.log('\n=== 2. Widget: pertanyaan lanjutan (multi-turn) ===');
    const r2 = await fetch(`${BASE}/public/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ botId: bot.id, message: 'kalau creambath berapa?', sessionKey }),
    });
    const j2: any = await r2.json();
    console.log('  reply:', String(j2.reply || '').slice(0, 80));
    console.log('  conversationId:', j2.data?.conversationId, '(sebelumnya', j1.data?.conversationId, ')');
    check('percakapan sama (multi-turn)', j2.data?.conversationId === j1.data?.conversationId, {
        pertama: j1.data?.conversationId,
        kedua: j2.data?.conversationId,
    });

    console.log('\n=== 3. Widget: pertanyaan gagal -> masuk celah ===');
    const r3 = await fetch(`${BASE}/public/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ botId: bot.id, message: 'apakah buka cabang di jepang?', sessionKey }),
    });
    const j3: any = await r3.json();
    console.log('  reply:', String(j3.reply || '').slice(0, 80));
    console.log('  answered:', j3.data?.answered, '| failReason:', j3.data?.failReason);
    check('ditandai gagal', j3.data?.answered === false, j3.data?.answered);
    // Kedua alasan sama-sama berarti "gagal dijawab":
    //   no_knowledge  → tidak ada pengetahuan yang cocok sama sekali
    //   low_relevance → ada kecocokan tipis, LLM dipanggil, jawabannya meleset
    check(
        'alasan gagal tercatat',
        ['no_knowledge', 'low_relevance', 'empty_knowledge'].includes(String(j3.data?.failReason)),
        j3.data?.failReason,
    );

    console.log('\n=== 4. Widget tanpa sessionKey (widget versi lama) ===');
    const r4 = await fetch(`${BASE}/public/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ botId: bot.id, message: 'lokasi salon di mana?' }),
    });
    const j4: any = await r4.json();
    console.log('  reply:', String(j4.reply || '').slice(0, 80));
    check('tetap berfungsi tanpa sessionKey', r4.status === 200 && typeof j4.reply === 'string', r4.status);

    console.log('\n=== 5. Validasi input ===');
    const r5 = await fetch(`${BASE}/public/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ botId: bot.id }),
    });
    check('tanpa message -> 400', r5.status === 400, r5.status);

    // Bersihkan baris uji
    await prisma.chatLog.deleteMany({ where: { botId: bot.id, channel: 'widget', conversation: { sessionKey: { startsWith: 'widget-test-' } } } });
    await prisma.conversation.deleteMany({ where: { botId: bot.id, sessionKey: { startsWith: 'widget-test-' } } });

    console.log('\n════════════════════════════════');
    console.log(`  LULUS: ${pass}   GAGAL: ${fail}`);
    console.log('════════════════════════════════\n');
}

main()
    .catch((e) => {
        console.error(e);
        process.exitCode = 1;
    })
    .finally(async () => {
        await prisma.$disconnect();
    });
