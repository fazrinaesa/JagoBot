/**
 * Buat akun SUPER_ADMIN demo untuk memeriksa tampilan lintas toko.
 * Jalankan: npx tsx scripts/seed-superadmin-demo.ts
 */
import * as bcrypt from 'bcryptjs';
import prisma from '../src/lib/prisma';

const EMAIL = 'demo-superadmin@jagobot.test';
const PASSWORD = 'SuperJago123!';

async function main() {
    const old = await prisma.user.findUnique({ where: { email: EMAIL } });
    if (old) {
        const bots = await prisma.bot.findMany({ where: { userId: old.id }, select: { id: true } });
        const ids = bots.map((b) => b.id);
        await prisma.chatLog.deleteMany({ where: { botId: { in: ids } } });
        await prisma.conversation.deleteMany({ where: { botId: { in: ids } } });
        await prisma.knowledgeBase.deleteMany({ where: { botId: { in: ids } } });
        await prisma.bot.deleteMany({ where: { userId: old.id } });
        await prisma.user.delete({ where: { id: old.id } });
    }

    const user = await prisma.user.create({
        data: {
            nama_toko: 'JagoBot Platform',
            email: EMAIL,
            password: await bcrypt.hash(PASSWORD, 10),
            nama_lengkap: 'Super Admin Demo',
            role: 'SUPER_ADMIN',
        },
    });

    // Super admin tidak perlu bot; hapus bot default yang dibuat registrasi
    await prisma.bot.deleteMany({ where: { userId: user.id } });

    console.log('Super Admin demo dibuat:');
    console.log('  email :', EMAIL);
    console.log('  sandi :', PASSWORD);
    console.log('  role  :', user.role);
    console.log('  bots  :', await prisma.bot.count({ where: { userId: user.id } }));
}

main().catch((e) => { console.error(e); process.exitCode = 1; })
    .finally(async () => { await prisma.$disconnect(); });
