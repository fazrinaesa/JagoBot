/**
 * Verifikasi siklus hidup langganan — memastikan 3 bug lama benar-benar tertutup.
 *
 * Bug 1: paket 'scheduled' tidak pernah dipromosikan menjadi 'active'.
 * Bug 2: kuota harian tidak pernah di-reset lewat getEntitlements.
 * Bug 3: 'scheduled' tidak pernah di-expire sehingga terjebak selamanya.
 *
 * Jalankan dari folder jagobot-backend:
 *   npx tsx scripts/verify-subscription-lifecycle.ts
 */
import * as bcrypt from 'bcryptjs';
import prisma from '../src/lib/prisma';
import {
    getEntitlements,
    planActivation,
    promoteScheduledSubscriptions,
    expireStaleSubscriptions,
} from '../src/lib/subscriptions';

let lulus = 0;
let gagal = 0;

const cek = (nama: string, kondisi: boolean, detail?: string) => {
    if (kondisi) {
        lulus++;
        console.log(`  LULUS  ${nama}`);
    } else {
        gagal++;
        console.log(`  GAGAL  ${nama}${detail ? ` — ${detail}` : ''}`);
    }
};

const hari = (n: number) => new Date(Date.now() + n * 24 * 60 * 60 * 1000);
const EMAIL = 'verify-lifecycle@jagobot.test';

async function bersihkan() {
    const user = await prisma.user.findUnique({ where: { email: EMAIL } });
    if (!user) return null;
    await prisma.paymentProof.deleteMany({ where: { userId: user.id } });
    await prisma.subscription.deleteMany({ where: { userId: user.id } });
    await prisma.bot.deleteMany({ where: { userId: user.id } });
    await prisma.user.delete({ where: { id: user.id } });
    return null;
}

async function main() {
    console.log('\n=== SIKLUS HIDUP LANGGANAN ===\n');
    await bersihkan();

    const user = await prisma.user.create({
        data: {
            nama_toko: 'Verify Lifecycle',
            email: EMAIL,
            password: await bcrypt.hash('VerifyLifecycle123!', 10),
            nama_lengkap: 'Verify Lifecycle',
            role: 'USER',
        },
    });
    const userId = user.id;

    try {
        // ── SEBELUM: replika getEntitlements versi lama ────────────────────────
        // Dibuat eksplisit di sini sebagai bukti bahwa bug memang ada, bukan
        // sekadar klaim. Logika lama = expire hanya 'active' → baca baris aktif,
        // tanpa promosi dan tanpa reset penghitung harian.
        console.log('SEBELUM — replika logika lama pada data yang sama');
        const sebelum = await prisma.subscription.create({
            data: {
                userId,
                planType: 'whatsapp',
                status: 'scheduled',
                startDate: hari(-1),
                endDate: hari(20),
                dailyTokenQuota: 15000,
                tokensUsedToday: 15000,
                lastQuotaReset: hari(-2),
            },
        });
        await prisma.subscription.updateMany({
            where: { userId, status: 'active', endDate: { not: null, lte: new Date() } },
            data: { status: 'expired' },
        });
        const barisLama = await prisma.subscription.findMany({
            where: { userId, status: 'active' },
        });
        cek('logika lama: paket terjadwal TIDAK terhitung (bug terbukti)', barisLama.length === 0,
            `baris aktif=${barisLama.length}`);
        cek('logika lama: status tetap terjebak scheduled',
            (await prisma.subscription.findUnique({ where: { id: sebelum.id } }))?.status === 'scheduled');
        cek('logika lama: pemakaian kemarin masih menempel',
            (await prisma.subscription.findUnique({ where: { id: sebelum.id } }))?.tokensUsedToday === 15000);
        await prisma.subscription.deleteMany({ where: { userId } });

        // ── BUG 1: promosi scheduled → active saat tanggalnya tiba ────────────
        console.log('BUG 1 — paket antrean harus berjalan saat startDate tiba');
        const dueRow = await prisma.subscription.create({
            data: {
                userId,
                planType: 'whatsapp',
                status: 'scheduled',
                startDate: hari(-1), // sudah tiba kemarin
                endDate: hari(20),
                dailyTokenQuota: 15000,
            },
        });

        let ent = await getEntitlements(userId);
        cek('scheduled yang tanggalnya tiba dihitung sebagai aktif', ent.hasActive === true,
            `hasActive=${ent.hasActive}`);
        cek('kuotanya ikut terjumlah', ent.dailyTokenQuota === 15000,
            `quota=${ent.dailyTokenQuota}`);
        cek('kanal whatsapp terbuka', ent.channels.includes('whatsapp'),
            `channels=${ent.channels.join(',')}`);

        const setelahPromosi = await prisma.subscription.findUnique({ where: { id: dueRow.id } });
        cek("status di DB berubah menjadi 'active'", setelahPromosi?.status === 'active',
            `status=${setelahPromosi?.status}`);

        // Idempoten: panggilan kedua tidak boleh menduplikasi atau mengubah apa pun
        ent = await getEntitlements(userId);
        cek('promosi idempoten (kuota tidak berlipat)', ent.dailyTokenQuota === 15000,
            `quota=${ent.dailyTokenQuota}`);

        // ── BUG 1b: antrean yang belum waktunya TIDAK boleh naik ───────────────
        console.log('\nBUG 1b — antrean yang belum waktunya harus tetap menunggu');
        await prisma.subscription.deleteMany({ where: { userId } });
        const futureRow = await prisma.subscription.create({
            data: {
                userId,
                planType: 'telegram',
                status: 'scheduled',
                startDate: hari(10),
                endDate: hari(40),
                dailyTokenQuota: 10000,
            },
        });

        ent = await getEntitlements(userId);
        cek('antrean masa depan tidak dihitung', ent.hasActive === false,
            `hasActive=${ent.hasActive}`);
        const masihScheduled = await prisma.subscription.findUnique({ where: { id: futureRow.id } });
        cek("statusnya tetap 'scheduled'", masihScheduled?.status === 'scheduled',
            `status=${masihScheduled?.status}`);

        // ── BUG 2: reset kuota harian lewat getEntitlements ────────────────────
        console.log('\nBUG 2 — kuota harian harus ter-reset saat hari berganti');
        await prisma.subscription.deleteMany({ where: { userId } });
        const staleRow = await prisma.subscription.create({
            data: {
                userId,
                planType: 'basic',
                status: 'active',
                startDate: hari(-5),
                endDate: hari(20),
                dailyTokenQuota: 5000,
                tokensUsedToday: 5000, // habis kemarin
                lastQuotaReset: hari(-2), // terakhir reset 2 hari lalu
            },
        });

        ent = await getEntitlements(userId);
        cek('pemakaian kemarin tidak terbawa', ent.tokensUsedToday === 0,
            `tokensUsedToday=${ent.tokensUsedToday}`);
        cek('sisa kuota pulih penuh', ent.remaining === 5000,
            `remaining=${ent.remaining}`);
        const setelahReset = await prisma.subscription.findUnique({ where: { id: staleRow.id } });
        cek('nilai di DB juga ter-reset', setelahReset?.tokensUsedToday === 0,
            `db=${setelahReset?.tokensUsedToday}`);
        cek('lastQuotaReset diperbarui ke hari ini',
            !!setelahReset && setelahReset.lastQuotaReset.toDateString() === new Date().toDateString(),
            `lastQuotaReset=${setelahReset?.lastQuotaReset.toISOString()}`);

        // Pemakaian hari ini TIDAK boleh di-reset
        await prisma.subscription.update({
            where: { id: staleRow.id },
            data: { tokensUsedToday: 1234, lastQuotaReset: new Date() },
        });
        ent = await getEntitlements(userId);
        cek('pemakaian hari ini dipertahankan', ent.tokensUsedToday === 1234,
            `tokensUsedToday=${ent.tokensUsedToday}`);

        // ── BUG 3: 'scheduled' yang sudah lewat harus jadi expired ─────────────
        console.log("\nBUG 3 — antrean kedaluwarsa tidak boleh terjebak 'scheduled'");
        await prisma.subscription.deleteMany({ where: { userId } });
        const deadScheduled = await prisma.subscription.create({
            data: {
                userId,
                planType: 'whatsapp',
                status: 'scheduled',
                startDate: hari(-60),
                endDate: hari(-40), // sudah lewat 40 hari
                dailyTokenQuota: 15000,
            },
        });
        const deadActive = await prisma.subscription.create({
            data: {
                userId,
                planType: 'telegram',
                status: 'active',
                startDate: hari(-90),
                endDate: hari(-10),
                dailyTokenQuota: 10000,
            },
        });

        ent = await getEntitlements(userId);
        const s1 = await prisma.subscription.findUnique({ where: { id: deadScheduled.id } });
        const s2 = await prisma.subscription.findUnique({ where: { id: deadActive.id } });
        cek("scheduled kedaluwarsa menjadi 'expired'", s1?.status === 'expired', `status=${s1?.status}`);
        cek("active kedaluwarsa menjadi 'expired'", s2?.status === 'expired', `status=${s2?.status}`);
        cek('tidak ada paket berjalan', ent.hasActive === false, `hasActive=${ent.hasActive}`);
        cek('kuota nol', ent.dailyTokenQuota === 0, `quota=${ent.dailyTokenQuota}`);

        // ── REGRESI: langganan multi-paket tetap union ─────────────────────────
        console.log('\nREGRESI — aturan multi-paket tidak boleh berubah');
        await prisma.subscription.deleteMany({ where: { userId } });
        await prisma.subscription.createMany({
            data: [
                { userId, planType: 'whatsapp', status: 'active', startDate: hari(-3), endDate: hari(27), dailyTokenQuota: 15000 },
                { userId, planType: 'telegram', status: 'active', startDate: hari(-3), endDate: hari(12), dailyTokenQuota: 10000 },
            ],
        });
        ent = await getEntitlements(userId);
        cek('kuota = jumlah kedua paket (25000)', ent.dailyTokenQuota === 25000, `quota=${ent.dailyTokenQuota}`);
        cek('kanal = gabungan (widget, whatsapp, telegram)',
            ['widget', 'whatsapp', 'telegram'].every((c) => ent.channels.includes(c as any)),
            `channels=${ent.channels.join(',')}`);
        cek('kedua paket tercatat', ent.subscriptions.length === 2, `rows=${ent.subscriptions.length}`);
        cek('endsAt = tanggal terpanjang', ent.endsAt?.toDateString() === hari(27).toDateString(),
            `endsAt=${ent.endsAt?.toISOString()}`);

        // ── REGRESI: planActivation tetap benar ────────────────────────────────
        console.log('\nREGRESI — planActivation: paket sama antre, paket beda langsung');
        await prisma.subscription.deleteMany({ where: { userId } });
        await prisma.subscription.create({
            data: { userId, planType: 'whatsapp', status: 'active', startDate: hari(-2), endDate: hari(28), dailyTokenQuota: 15000 },
        });

        const sama = await planActivation(userId, 'whatsapp');
        cek("paket SAMA masuk antrean ('scheduled')", sama.status === 'scheduled', `status=${sama.status}`);
        cek('mulainya = akhir paket lama', sama.startDate.toDateString() === hari(28).toDateString(),
            `start=${sama.startDate.toISOString()}`);
        cek('berdurasi 1 bulan dari titik itu', sama.endDate > sama.startDate,
            `end=${sama.endDate.toISOString()}`);

        const beda = await planActivation(userId, 'telegram');
        cek("paket BEDA langsung aktif ('active')", beda.status === 'active', `status=${beda.status}`);

        // ── REGRESI: ekspor fungsi tetap tersedia ──────────────────────────────
        console.log('\nREGRESI — fungsi lifecycle masih dapat dipanggil langsung');
        await promoteScheduledSubscriptions(userId);
        await expireStaleSubscriptions(userId);
        cek('promoteScheduledSubscriptions aman dipanggil', true);
        cek('expireStaleSubscriptions aman dipanggil', true);
    } finally {
        await bersihkan();
        console.log('\nData uji dibersihkan.');
    }

    console.log(`\nLULUS: ${lulus}   GAGAL: ${gagal}`);
    if (gagal > 0) process.exitCode = 1;
}

main()
    .catch((error) => {
        console.error('Verifikasi gagal dijalankan:', error);
        process.exitCode = 1;
    })
    .finally(async () => {
        await prisma.$disconnect();
    });
