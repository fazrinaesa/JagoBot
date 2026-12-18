import prisma from './prisma';

export const CANCELLATION_COMMAND = /^batalkan\s+pesanan(?:\s+#?([1-9]\d{0,9}))?[.!]?$/i;

export async function cancelCustomerOrder(botId: number, sessionKey: string, orderId: number) {
    const where = { id: orderId, botId, sessionKey };
    const { count } = await prisma.order.updateMany({
        where: { ...where, status: 'pending' },
        data: { status: 'cancelled' },
    });

    if (count === 1) {
        return { ok: true, reply: `Pesanan #${orderId} sudah dibatalkan.` };
    }

    const order = await prisma.order.findFirst({ where, select: { status: true } });
    if (!order) {
        return { ok: false, reply: 'Pesanan itu tidak ditemukan di percakapan ini. Periksa nomor pesanan atau minta bantuan admin.' };
    }
    if (order.status === 'cancelled') {
        return { ok: true, reply: `Pesanan #${orderId} sudah dibatalkan sebelumnya.` };
    }
    return {
        ok: false,
        reply: `Pesanan #${orderId} sudah dikonfirmasi. Ketik "hubungkan saya ke admin" untuk meminta pembatalan.`,
    };
}
