/**
 * Uji: apakah halaman Celah Pengetahuan bekerja untuk SUPER_ADMIN?
 * Jalankan: npx tsx scripts/verify-superadmin-gaps.ts
 */
import prisma from '../src/lib/prisma';

const BASE = 'http://localhost:5000/api';

async function main() {
    // Buat akun super admin sementara
    const stamp = Date.now();
    const email = `sa-${stamp}@example.test`;
    const password = 'SuperAdmin123!';

    const reg = await fetch(`${BASE}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nama_toko: 'Platform', email, password, nama_lengkap: 'Super Admin Uji' }),
    });
    const regJson: any = await reg.json();
    await prisma.user.update({ where: { id: regJson.userId }, data: { role: 'SUPER_ADMIN' } });

    const login = await fetch(`${BASE}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
    });
    const loginJson: any = await login.json();
    const token = loginJson.token;
    console.log('  login role:', loginJson.role);

    // Endpoint UMKM (dipakai halaman saat ini)
    const umkm = await fetch(`${BASE}/knowledge/gaps?days=30`, {
        headers: { Authorization: `Bearer ${token}` },
    });
    const umkmJson: any = await umkm.json().catch(() => null);
    console.log('\n  GET /knowledge/gaps (UMKM)  ->', umkm.status, JSON.stringify(umkmJson).slice(0, 90));

    // Endpoint admin (seharusnya dipakai untuk super admin)
    const adm = await fetch(`${BASE}/admin/knowledge-gaps?days=30`, {
        headers: { Authorization: `Bearer ${token}` },
    });
    const admJson: any = await adm.json().catch(() => null);
    console.log('  GET /admin/knowledge-gaps   ->', adm.status,
        'topik=', admJson?.data?.totals?.uniqueTopics, 'gagal=', admJson?.data?.totals?.failed);

    const summary = await fetch(`${BASE}/knowledge/gaps/summary?days=30`, {
        headers: { Authorization: `Bearer ${token}` },
    });
    console.log('  GET /knowledge/gaps/summary ->', summary.status);

    console.log('\n  KESIMPULAN: halaman memanggil /knowledge/gaps ->',
        umkm.status === 404 ? 'GAGAL untuk super admin (404)' : 'ok');

    // Bersihkan
    const bots = await prisma.bot.findMany({ where: { userId: regJson.userId }, select: { id: true } });
    const ids = bots.map((b) => b.id);
    await prisma.chatLog.deleteMany({ where: { botId: { in: ids } } });
    await prisma.conversation.deleteMany({ where: { botId: { in: ids } } });
    await prisma.knowledgeBase.deleteMany({ where: { botId: { in: ids } } });
    await prisma.bot.deleteMany({ where: { userId: regJson.userId } });
    await prisma.user.delete({ where: { id: regJson.userId } });
}

main().catch((e) => { console.error(e); process.exitCode = 1; })
    .finally(async () => { await prisma.$disconnect(); });
