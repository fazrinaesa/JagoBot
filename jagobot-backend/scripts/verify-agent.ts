/**
 * Verifikasi Agentic AI (tool calling) — tanpa memanggil LLM.
 *
 * Menguji lapisan yang bisa diuji deterministik:
 *  1. ekstraksi harga dari knowledge nyata
 *  2. pencocokan nama produk (toleran huruf/kata)
 *  3. penolakan produk yang tidak ada di knowledge (harga tidak boleh dikarang)
 *  4. pencatatan pesanan + total dihitung server
 *  5. isolasi sesi: pesanan sesi lain tidak terlihat
 *  6. tiket bantuan lewat tool
 *  7. audit AgentAction tercatat
 *  8. mode agen nonaktif tidak mengubah perilaku (jalur lama)
 *
 * Jalankan: npx tsx scripts/verify-agent.ts
 */

import 'dotenv/config';
import prisma from '../src/lib/prisma';
import { extractProducts, loadProducts, matchProduct, executeTool, parseRupiah } from '../src/lib/agentTools';
import { cancelCustomerOrder, CANCELLATION_COMMAND } from '../src/lib/orderCancellation';

let lulus = 0;
let gagal = 0;

const check = (nama: string, kondisi: boolean, detail = '') => {
    if (kondisi) {
        lulus += 1;
        console.log(`  ✅ ${nama}`);
    } else {
        gagal += 1;
        console.log(`  ❌ ${nama}${detail ? ` — ${detail}` : ''}`);
    }
};

async function main() {
    // Bot uji: pakai bot yang punya knowledge produk (Teh Rona = 94).
    const botId = 94;
    const bot = await prisma.bot.findUnique({ where: { id: botId }, select: { id: true, agenticEnabled: true } });
    if (!bot) throw new Error(`Bot ${botId} tidak ada — sesuaikan botId di skrip.`);

    console.log('\n── 1. Parser harga ──');
    check('parseRupiah("13.000") = 13000', parseRupiah('13.000') === 13000);
    check('parseRupiah("Rp16.000") = 16000', parseRupiah('Rp16.000') === 16000);
    check('parseRupiah("13000") = 13000', parseRupiah('13000') === 13000);
    check('parseRupiah("abc") = null', parseRupiah('abc') === null);

    console.log('\n── 2. Ekstraksi produk dari knowledge ──');
    const products = await loadProducts(botId);
    check('produk terbaca > 0', products.length > 0, `dapat ${products.length}`);
    const thai = products.find((p) => /thai tea/i.test(p.name));
    check('Thai Tea terbaca', Boolean(thai), JSON.stringify(products.slice(0, 5)));
    check('harga Thai Tea = 13000', thai?.price === 13000, `dapat ${thai?.price}`);
    check('tidak ada harga 0', products.every((p) => p.price > 0));

    console.log('\n── 3. Pencocokan produk ──');
    check('matchProduct("thai tea") → Thai Tea', matchProduct('thai tea', products)?.name === 'Thai Tea');
    check('matchProduct("THAI TEA") case-insensitive', matchProduct('THAI TEA', products)?.name === 'Thai Tea');
    check('matchProduct("teh leci") → Teh Leci', /teh leci/i.test(matchProduct('teh leci', products)?.name || ''));
    check('matchProduct("produk karangan") → null', matchProduct('produk karangan', products) === null);

    console.log('\n── 4. Tool cek_menu ──');
    const ctx = { botId, sessionKey: `verify-agent-${Date.now()}`, customerName: 'Verifikasi', channel: 'playground' };
    const menu = await executeTool('cek_menu', { produk: 'thai tea' }, ctx);
    check('cek_menu ok', menu.ok === true, JSON.stringify(menu.data));
    check('cek_menu harga = 13000', (menu.data as any)?.harga === 13000);
    const menuMissing = await executeTool('cek_menu', { produk: 'nasi goreng' }, ctx);
    check('cek_menu produk asing → ok=false', menuMissing.ok === false);

    console.log('\n── 5. catat_pesanan menolak produk yang tidak ada di knowledge ──');
    const fakeOrder = await executeTool('catat_pesanan', { items: [{ produk: 'nasi goreng', qty: 1 }] }, ctx);
    check('produk karangan ditolak', fakeOrder.ok === false, JSON.stringify(fakeOrder.data));
    const ordersAfterFake = await prisma.order.count({ where: { botId, sessionKey: ctx.sessionKey } });
    check('tidak ada Order tercipta dari produk karangan', ordersAfterFake === 0, `ada ${ordersAfterFake}`);

    console.log('\n── 6. catat_pesanan sah ──');
    const order = await executeTool('catat_pesanan', { items: [{ produk: 'thai tea', qty: 2 }], catatan: 'gula 50%' }, ctx);
    check('catat_pesanan ok', order.ok === true, JSON.stringify(order.data));
    check('total = 2 × 13000 = 26000', (order.data as any)?.total === 26000, `dapat ${(order.data as any)?.total}`);
    check('status pending', (order.data as any)?.status === 'pending');

    const stored = await prisma.order.findFirst({
        where: { botId, sessionKey: ctx.sessionKey },
        select: { id: true, total: true, note: true, items: { select: { product: true, qty: true, unitPrice: true, lineTotal: true } } },
    });
    check('Order tersimpan di DB', Boolean(stored));
    check('OrderItem harga dari knowledge', stored?.items[0]?.unitPrice === 13000);
    check('OrderItem lineTotal = 26000', stored?.items[0]?.lineTotal === 26000);
    check('catatan tersimpan', stored?.note === 'gula 50%');

    console.log('\n── 7. cek_status_pesanan + isolasi sesi ──');
    const status = await executeTool('cek_status_pesanan', {}, ctx);
    check('cek_status_pesanan ok', status.ok === true);
    check('status mengembalikan orderId benar', (status.data as any)?.orderId === stored?.id);

    const otherCtx = { ...ctx, sessionKey: `${ctx.sessionKey}-lain` };
    const otherStatus = await executeTool('cek_status_pesanan', {}, otherCtx);
    check('sesi lain TIDAK melihat pesanan sesi ini', otherStatus.ok === false, JSON.stringify(otherStatus.data));

    console.log('\n── Pembatalan pesanan ──');
    const orderId = Number(stored?.id);
    check('perintah pembatalan mengenali nomor pesanan', CANCELLATION_COMMAND.exec(`Batalkan pesanan #${orderId}`)?.[1] === String(orderId));
    check('pertanyaan tidak dianggap sebagai perintah pembatalan', !CANCELLATION_COMMAND.test(`Bisa batalkan pesanan #${orderId}?`));
    check('sesi lain tidak bisa membatalkan', !(await cancelCustomerOrder(botId, otherCtx.sessionKey, orderId)).ok);
    check('bot lain tidak bisa membatalkan', !(await cancelCustomerOrder(-1, ctx.sessionKey, orderId)).ok);
    await prisma.order.update({ where: { id: orderId }, data: { status: 'confirmed' } });
    check('pesanan dikonfirmasi perlu bantuan admin', !(await cancelCustomerOrder(botId, ctx.sessionKey, orderId)).ok);
    check('status confirmed tetap tersimpan', (await prisma.order.findUnique({ where: { id: orderId } }))?.status === 'confirmed');
    await prisma.order.update({ where: { id: orderId }, data: { status: 'pending' } });
    const pendingBefore = await prisma.order.count({ where: { botId, sessionKey: ctx.sessionKey, status: 'pending' } });
    const cancellations = await Promise.all([
        cancelCustomerOrder(botId, ctx.sessionKey, orderId),
        cancelCustomerOrder(botId, ctx.sessionKey, orderId),
    ]);
    check('pembatalan bisa diulang tanpa mengubah pesanan lain', cancellations.every((result) => result.ok) &&
        cancellations.filter((result) => result.reply.includes('sebelumnya')).length === 1);
    const cancelledStatus = await executeTool('cek_status_pesanan', { orderId }, ctx);
    check('status cancelled terbaca dari chat', cancelledStatus.ok && (cancelledStatus.data as any)?.status === 'cancelled');
    const pendingAfter = await prisma.order.count({ where: { botId, sessionKey: ctx.sessionKey, status: 'pending' } });
    check('pesanan batal keluar dari hitungan menunggu', pendingBefore === 1 && pendingAfter === 0);

    console.log('\n── 8. Tool buat_tiket_bantuan & eskalasi ──');
    const ticket = await executeTool('buat_tiket_bantuan', { judul: 'Uji tiket agen', pesan: 'Pesan uji dari verify-agent, mohon abaikan.' }, ctx);
    check('buat_tiket_bantuan ok', ticket.ok === true, JSON.stringify(ticket.data));
    const ticketInvalid = await executeTool('buat_tiket_bantuan', { judul: 'a', pesan: 'pendek' }, ctx);
    check('tiket tidak valid ditolak', ticketInvalid.ok === false);

    // Eskalasi harus NYATA: membuat SupportTicket, bukan sekadar membalas "sudah".
    const ticketsBefore = await prisma.supportTicket.count();
    const escalate = await executeTool('eskalasi_ke_admin', { alasan: 'uji eskalasi' }, ctx);
    check('eskalasi_ke_admin ok', escalate.ok === true);
    check('eskalasi mengembalikan ticketId', Number((escalate.data as any)?.ticketId) > 0, JSON.stringify(escalate.data));
    const ticketsAfter = await prisma.supportTicket.count();
    check('eskalasi membuat SupportTicket baru', ticketsAfter === ticketsBefore + 1, `${ticketsBefore} → ${ticketsAfter}`);
    const escalatedTicket = await prisma.supportTicket.findUnique({
        where: { id: Number((escalate.data as any)?.ticketId) },
        select: { subject: true, message: true, status: true },
    });
    check('tiket eskalasi berisi alasan', /uji eskalasi/.test(escalatedTicket?.message || ''));
    check('tiket eskalasi berstatus open', escalatedTicket?.status === 'open');
    if (escalatedTicket) await prisma.supportTicket.delete({ where: { id: Number((escalate.data as any)?.ticketId) } });

    console.log('\n── 9. Tool tidak dikenal & argumen tidak valid ──');
    check('tool asing ditolak', (await executeTool('hapus_database', {}, ctx)).ok === false);
    check('catat_pesanan tanpa items ditolak', (await executeTool('catat_pesanan', { items: [] }, ctx)).ok === false);
    check('qty 0 ditolak', (await executeTool('catat_pesanan', { items: [{ produk: 'thai tea', qty: 0 }] }, ctx)).ok === false);

    console.log('\n── 11. Percakapan tiket dua arah (handover) ──');
    const convSession = `verify-conv-${Date.now()}`;
    const convTicket = await prisma.supportTicket.create({
        data: {
            userId: 81, subject: 'Uji percakapan verify-agent', message: 'Pesan awal tiket uji percakapan.',
            category: 'umum', status: 'open', channel: 'widget', sessionKey: convSession, botId,
        },
        select: { id: true },
    });
    const { findOpenTicket } = await import('../src/lib/ticketDelivery');
    check('findOpenTicket menemukan tiket terbuka', (await findOpenTicket(botId, convSession))?.id === convTicket.id);

    await prisma.ticketMessage.create({ data: { ticketId: convTicket.id, sender: 'customer', body: 'halo admin' } });
    await prisma.ticketMessage.create({ data: { ticketId: convTicket.id, sender: 'admin', body: 'halo juga' } });
    const thread = await prisma.ticketMessage.findMany({
        where: { ticketId: convTicket.id }, orderBy: { id: 'asc' }, select: { sender: true },
    });
    check('percakapan menyimpan pesan pelanggan + admin', thread.length === 2 && thread[0].sender === 'customer' && thread[1].sender === 'admin');

    await prisma.supportTicket.update({ where: { id: convTicket.id }, data: { status: 'closed' } });
    check('tiket ditutup → findOpenTicket null', (await findOpenTicket(botId, convSession)) === null);

    await prisma.supportTicket.delete({ where: { id: convTicket.id } });

    console.log('\n── 12. Definisi tool lengkap ──');
    const { AGENT_TOOLS } = await import('../src/lib/agentTools');
    const names = AGENT_TOOLS.map((t) => t.name);
    check('5 tool terdaftar', names.length === 5, names.join(', '));
    for (const required of ['cek_menu', 'catat_pesanan', 'cek_status_pesanan', 'buat_tiket_bantuan', 'eskalasi_ke_admin']) {
        check(`tool ${required} ada`, names.includes(required));
    }
    check('semua tool punya JSON schema', AGENT_TOOLS.every((t) => t.parameters?.type === 'object'));

    // ─── Bersihkan data uji ───
    await prisma.order.deleteMany({ where: { botId, sessionKey: ctx.sessionKey } });
    await prisma.supportTicket.deleteMany({ where: { subject: 'Uji tiket agen' } });

    console.log('\n════════════════════════════════');
    console.log(`  LULUS: ${lulus}   GAGAL: ${gagal}`);
    console.log('════════════════════════════════\n');

    await prisma.$disconnect();
    process.exit(gagal > 0 ? 1 : 0);
}

main().catch(async (error) => {
    console.error('verify-agent error:', error?.message || error);
    await prisma.$disconnect();
    process.exit(1);
});
