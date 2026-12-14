/**
 * Koreksi sekali jalan untuk data langganan lama.
 *
 * Logika approve versi lama memakai endDate paket LAIN sebagai startDate paket baru,
 * sehingga ada baris berstatus 'active' yang tanggal mulainya masih di masa depan.
 * Skrip ini hanya MEMBERI LABEL ULANG baris tersebut menjadi 'scheduled' agar tampil
 * di section "Terjadwal" dan tidak dihitung sebagai paket berjalan.
 *
 * Tidak ada baris yang dihapus dan tidak ada tanggal yang diubah.
 *
 * Sejak 14 Desember 2026 skrip ini aman dijalankan: getEntitlements sudah
 * memanggil promoteScheduledSubscriptions, sehingga baris yang dilabeli ulang
 * menjadi 'scheduled' akan aktif sendiri begitu startDate-nya tiba.
 *
 * Catatan: skrip ini TIDAK mengoreksi tanggal yang salah. Baris yang startDate-nya
 * terlanjur diambil dari endDate paket lain tetap menunggu sampai tanggal itu.
 *
 * Jalankan dari folder jagobot-backend:
 *   npx tsx prisma/fix-scheduled-subscriptions.ts            (dry-run)
 *   npx tsx prisma/fix-scheduled-subscriptions.ts --apply    (terapkan)
 */
import prisma from '../src/lib/prisma';

const APPLY = process.argv.includes('--apply');

const format = (value: Date | null) => (value ? value.toISOString().slice(0, 10) : '-');

async function main() {
    const now = new Date();

    const futureActive = await prisma.subscription.findMany({
        where: { status: 'active', startDate: { gt: now } },
        orderBy: [{ userId: 'asc' }, { startDate: 'asc' }],
        select: { id: true, userId: true, planType: true, startDate: true, endDate: true },
    });

    console.log(`Ditemukan ${futureActive.length} baris active dengan startDate di masa depan.`);
    for (const row of futureActive) {
        console.log(
            `  #${row.id} user=${row.userId} paket=${row.planType} mulai=${format(row.startDate)} selesai=${format(row.endDate)}`
        );
    }

    if (futureActive.length > 0) {
        if (APPLY) {
            const result = await prisma.subscription.updateMany({
                where: { id: { in: futureActive.map((row) => row.id) } },
                data: { status: 'scheduled' },
            });
            console.log(`Diperbarui: ${result.count} baris → status 'scheduled'.`);
        } else {
            console.log("Mode dry-run: tambahkan --apply untuk menerapkan perubahan.");
        }
    }

    const multiPlan = await prisma.subscription.groupBy({
        by: ['userId'],
        where: {
            status: 'active',
            OR: [{ endDate: null }, { endDate: { gt: now } }],
        },
        _count: { _all: true },
    });
    const usersWithMultiple = multiPlan.filter((row) => row._count._all > 1);

    console.log(`\nUser dengan lebih dari satu paket aktif: ${usersWithMultiple.length}`);
    for (const row of usersWithMultiple) {
        console.log(`  user=${row.userId} paket aktif=${row._count._all}`);
    }

    console.log("\nTidak ada data yang dihapus.");
}

main()
    .catch((error) => {
        console.error('Gagal menjalankan koreksi:', error);
        process.exitCode = 1;
    })
    .finally(async () => {
        await prisma.$disconnect();
    });
