/**
 * Uji HTTP siklus hidup langganan — memastikan perbaikan berlaku di API nyata,
 * bukan hanya di unit test.
 *
 * Skenario:
 *  A. Hanya punya paket 'scheduled' yang tanggalnya SUDAH tiba  → chat harus lolos.
 *  B. Hanya punya paket 'scheduled' yang tanggalnya BELUM tiba  → chat harus ditolak.
 *  C. Paket 'active' yang sudah lewat tanggal                    → chat harus ditolak.
 *  D. Kuota harian habis kemarin                                 → chat harus lolos hari ini.
 *
 * Jalankan setelah backend hidup di :5000
 *   npx tsx scripts/verify-subscription-http.ts
 */
import prisma from '../src/lib/prisma';

const BASE = 'http://localhost:5000/api';
const hari = (n: number) => new Date(Date.now() + n * 24 * 60 * 60 * 1000);

let pass = 0;
let fail = 0;
const check = (name: string, ok: boolean, detail?: any) => {
    if (ok) {
        pass++;
        console.log(`  PASS  ${name}`);
    } else {
        fail++;
        console.log(`  FAIL  ${name}${detail !== undefined ? ` -> ${JSON.stringify(detail)}` : ''}`);
    }
};

const post = async (path: string, body: any, token?: string) => {
    const res = await fetch(`${BASE}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
};

async function main() {
    const stamp = Date.now();
    const email = `verify-lifecycle-${stamp}@example.test`;
    const password = 'UjiCoba123!';

    console.log('\n=== Persiapan akun uji ===');
    const reg = await post('/auth/register', {
        nama_toko: 'Toko Siklus Uji',
        email,
        password,
        nama_lengkap: 'Pemilik Siklus',
    });
    const userId = Number(reg.body?.userId);
    check('akun uji terdaftar', Boolean(userId), reg.status);

    const login = await post('/auth/login', { email, password });
    const token = login.body?.token || login.body?.data?.token;
    check('login dapat token', Boolean(token));
    if (!userId || !token) return;

    // /chat/send mewajibkan botId milik akun (dicek middleware sebelum gerbang langganan).
    const botsRes = await fetch(`${BASE}/dashboard/user-bots`, {
        headers: { Authorization: `Bearer ${token}` },
    });
    const botsBody = await botsRes.json().catch(() => null);
    const botList = botsBody?.data || botsBody || [];
    const botId = Array.isArray(botList) && botList.length ? botList[0].id : null;
    check('punya bot default', Boolean(botId), botsRes.status);
    if (!botId) return;

    const pesan = { botId, message: 'jam buka toko kapan?' };

    try {
        // ── A. Paket antrean yang tanggalnya sudah tiba ────────────────────────
        console.log("\nA. Paket 'scheduled' yang tanggalnya sudah tiba → harus terbuka");
        await prisma.subscription.deleteMany({ where: { userId } });
        await prisma.subscription.create({
            data: {
                userId,
                planType: 'basic',
                status: 'scheduled',
                startDate: hari(-1),
                endDate: hari(20),
                dailyTokenQuota: 5000,
            },
        });
        const a = await post('/chat/send', pesan, token);
        check('chat lolos (bukan 402/403)', a.status !== 402 && a.status !== 403, a.status);
        const row = await prisma.subscription.findFirst({ where: { userId }, orderBy: { id: 'desc' } });
        check("status di DB sudah dipromosikan ke 'active'", row?.status === 'active', row?.status);

        // ── B. Paket antrean yang belum waktunya ───────────────────────────────
        console.log("\nB. Paket 'scheduled' yang belum waktunya → harus ditolak");
        await prisma.subscription.deleteMany({ where: { userId } });
        await prisma.subscription.create({
            data: {
                userId,
                planType: 'basic',
                status: 'scheduled',
                startDate: hari(10),
                endDate: hari(40),
                dailyTokenQuota: 5000,
            },
        });
        const b = await post('/chat/send', pesan, token);
        check('chat ditolak 402/403', b.status === 402 || b.status === 403, b.status);

        // ── C. Paket yang sudah kedaluwarsa ────────────────────────────────────
        console.log('\nC. Paket aktif yang sudah lewat tanggal → harus ditolak');
        await prisma.subscription.deleteMany({ where: { userId } });
        await prisma.subscription.create({
            data: {
                userId,
                planType: 'basic',
                status: 'active',
                startDate: hari(-60),
                endDate: hari(-5),
                dailyTokenQuota: 5000,
            },
        });
        const c = await post('/chat/send', pesan, token);
        check('chat ditolak 402/403', c.status === 402 || c.status === 403, c.status);
        const expiredRow = await prisma.subscription.findFirst({ where: { userId } });
        check("status di DB menjadi 'expired'", expiredRow?.status === 'expired', expiredRow?.status);

        // ── D. Kuota habis kemarin, hari ini harus pulih ────────────────────────
        console.log('\nD. Kuota habis kemarin → hari ini harus pulih');
        await prisma.subscription.deleteMany({ where: { userId } });
        await prisma.subscription.create({
            data: {
                userId,
                planType: 'basic',
                status: 'active',
                startDate: hari(-10),
                endDate: hari(20),
                dailyTokenQuota: 5000,
                tokensUsedToday: 5000,
                lastQuotaReset: hari(-1),
            },
        });
        const d = await post('/chat/send', pesan, token);
        check('chat lolos walau kemarin habis', d.status !== 402 && d.status !== 403, d.status);
        const afterD = await prisma.subscription.findFirst({ where: { userId } });
        check('penghitung ter-reset ke pemakaian hari ini saja',
            (afterD?.tokensUsedToday ?? 99999) < 5000, afterD?.tokensUsedToday);
    } finally {
        const u = await prisma.user.findUnique({ where: { email } });
        if (u) {
            // ChatLog lebih dulu: FK ke Bot tanpa cascade.
            await prisma.chatLog.deleteMany({ where: { bot: { userId: u.id } } });
            await prisma.conversation.deleteMany({ where: { bot: { userId: u.id } } });
            await prisma.paymentProof.deleteMany({ where: { userId: u.id } });
            await prisma.subscription.deleteMany({ where: { userId: u.id } });
            await prisma.bot.deleteMany({ where: { userId: u.id } });
            await prisma.user.delete({ where: { id: u.id } });
        }
        console.log('\nAkun uji dibersihkan.');
    }

    console.log(`\nLULUS: ${pass}   GAGAL: ${fail}`);
    if (fail > 0) process.exitCode = 1;
}

main()
    .catch((error) => {
        console.error('Verifikasi HTTP gagal dijalankan:', error);
        process.exitCode = 1;
    })
    .finally(async () => {
        await prisma.$disconnect();
    });
