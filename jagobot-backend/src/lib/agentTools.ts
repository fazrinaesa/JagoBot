/**
 * Alat (tool) yang boleh dipanggil agen JagoBot.
 *
 * Prinsip keamanan: FAKTA tetap dari knowledge. Tool tidak pernah menerima
 * harga dari LLM — harga dicari ulang di isi knowledge lalu dicocokkan. Bila
 * produk tidak ditemukan di knowledge, pesanan ditolak.
 */

import prisma from './prisma';
import { ToolDef } from './llm';
import { KnowledgeEntry, splitIntoEntries } from './knowledgeMatch';

export interface ToolContext {
    botId: number;
    sessionKey: string;
    customerName?: string | null;
    channel: string;
}

export interface ToolResult {
    ok: boolean;
    /** Data ringkas yang dikembalikan ke LLM. */
    data: unknown;
    /** Ringkasan satu baris untuk jejak audit. */
    summary: string;
}

/** Satu produk yang harganya berhasil dibaca dari knowledge. */
export interface KnowledgeProduct {
    name: string;
    price: number; // rupiah
    group: string;
}

const MAX_ORDER_ITEMS = 20;
const MAX_QTY = 100;

// ─── Pembacaan harga dari knowledge ───

/**
 * Ubah "13.000" / "13,000" / "13000" jadi angka rupiah.
 * Titik/koma dianggap pemisah ribuan (format Indonesia).
 */
export const parseRupiah = (raw: string): number | null => {
    const digits = raw.replace(/[^\d]/g, '');
    if (!digits) return null;
    const value = Number(digits);
    return Number.isFinite(value) && value > 0 ? value : null;
};

const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Ambil daftar produk + harga dari isi knowledge.
 *
 * Format knowledge UMKM tidak seragam. Yang ditangani:
 *   "Thai Tea13.000"            (nama menempel harga)
 *   "Teh Susu Boba\tRp16.000"   (tabel, dipisah tab)
 *   "Es Teh Melati Rp6.000"
 *   "Es Teh Melati: 6.000"
 * Baris yang tidak memuat harga (judul, alamat, jam) diabaikan.
 */
export const extractProducts = (entries: KnowledgeEntry[]): KnowledgeProduct[] => {
    const products: KnowledgeProduct[] = [];
    const seen = new Set<string>();

    for (const entry of entries) {
        for (const rawLine of entry.content.split(/\r?\n/)) {
            const line = rawLine.trim();
            if (!line) continue;

            // Nama produk: minimal 2 huruf di awal baris, lalu pemisah opsional,
            // lalu angka harga (boleh berawalan Rp).
            const match = line.match(/^([A-Za-z][A-Za-z0-9'’.\- ]{2,48}?)[\s:•\-]*?(?:Rp\.?\s*)?(\d{1,3}(?:[.,]\d{3})+|\d{4,7})\s*$/i);
            if (!match) continue;

            const name = match[1].replace(/\s+/g, ' ').trim();
            const price = parseRupiah(match[2]);
            if (!name || !price) continue;

            const key = normalize(name);
            if (seen.has(key)) continue;
            seen.add(key);
            products.push({ name, price, group: entry.title });
        }
    }

    return products;
};

/** Muat knowledge bot lalu ekstrak produk. */
export const loadProducts = async (botId: number): Promise<KnowledgeProduct[]> => {
    const sources = await prisma.knowledgeBase.findMany({
        where: { botId, status: 'ready' },
        select: { id: true, nama_sumber: true, isi_teks: true },
    });

    const entries: KnowledgeEntry[] = [];
    for (const source of sources) {
        if (source.isi_teks?.trim()) {
            entries.push(...splitIntoEntries(source.id, source.nama_sumber, source.isi_teks));
        }
    }
    return extractProducts(entries);
};

/**
 * Cocokkan nama produk dari LLM ke daftar produk knowledge.
 *
 * Toleran terhadap perbedaan kata ("thai tea" vs "Thai Tea", "es teh melati"
 * vs "Es Teh Melati"). Bila tidak ada yang cocok → null (pesanan ditolak).
 */
export const matchProduct = (query: string, products: KnowledgeProduct[]): KnowledgeProduct | null => {
    const q = normalize(query);
    if (!q) return null;

    // 1. Cocok persis
    const exact = products.find((p) => normalize(p.name) === q);
    if (exact) return exact;

    // 2. Nama knowledge mengandung query, atau sebaliknya
    const contains = products.find((p) => {
        const n = normalize(p.name);
        return n.includes(q) || q.includes(n);
    });
    if (contains) return contains;

    // 3. Skor kata: pilih yang kata-katanya paling banyak beririsan
    const qWords = q.split(' ').filter(Boolean);
    let best: { product: KnowledgeProduct; score: number } | null = null;
    for (const p of products) {
        const pWords = normalize(p.name).split(' ').filter(Boolean);
        const score = qWords.filter((w) => pWords.includes(w)).length;
        if (score > 0 && (!best || score > best.score)) best = { product: p, score };
    }
    if (best && best.score >= Math.min(2, qWords.length)) return best.product;
    return null;
};

// ─── Definisi tool ───

export const AGENT_TOOLS: ToolDef[] = [
    {
        name: 'cek_menu',
        description:
            'Cari produk dan harganya di knowledge toko. Panggil ini SEBELUM menyebut harga atau mencatat pesanan.',
        parameters: {
            type: 'object',
            properties: {
                produk: { type: 'string', description: 'Nama produk yang dicari, mis. "thai tea"' },
            },
            required: ['produk'],
        },
    },
    {
        name: 'catat_pesanan',
        description:
            'Catat pesanan pelanggan. Harga diambil otomatis dari knowledge — jangan menyebut harga sendiri. ' +
            'Panggil hanya bila pelanggan jelas ingin memesan.',
        parameters: {
            type: 'object',
            properties: {
                items: {
                    type: 'array',
                    description: 'Daftar item yang dipesan',
                    items: {
                        type: 'object',
                        properties: {
                            produk: { type: 'string', description: 'Nama produk persis seperti di menu' },
                            qty: { type: 'integer', description: 'Jumlah', minimum: 1 },
                        },
                        required: ['produk', 'qty'],
                    },
                },
                catatan: { type: 'string', description: 'Catatan tambahan, mis. tingkat gula atau topping' },
            },
            required: ['items'],
        },
    },
    {
        name: 'cek_status_pesanan',
        description: 'Cek status pesanan terakhir dari pelanggan ini (berdasarkan sesi percakapan).',
        parameters: {
            type: 'object',
            properties: {
                orderId: { type: 'integer', description: 'Opsional: nomor pesanan tertentu' },
            },
        },
    },
    {
        name: 'buat_tiket_bantuan',
        description: 'Buat tiket bantuan untuk admin toko bila pelanggan punya keluhan yang tidak bisa diselesaikan bot.',
        parameters: {
            type: 'object',
            properties: {
                judul: { type: 'string', description: 'Judul singkat masalah (minimal 3 karakter)' },
                pesan: { type: 'string', description: 'Penjelasan masalah (minimal 10 karakter)' },
            },
            required: ['judul', 'pesan'],
        },
    },
    {
        name: 'eskalasi_ke_admin',
        description: 'Alihkan percakapan ke admin manusia bila pelanggan minta bicara dengan orang.',
        parameters: {
            type: 'object',
            properties: {
                alasan: { type: 'string', description: 'Alasan singkat eskalasi' },
            },
            required: ['alasan'],
        },
    },
];

// ─── Eksekutor ───

const rupiah = (value: number) => `Rp${value.toLocaleString('id-ID')}`;

export const executeTool = async (name: string, args: any, ctx: ToolContext): Promise<ToolResult> => {
    try {
        switch (name) {
            case 'cek_menu': {
                const produk = String(args?.produk || '').trim();
                if (!produk) return { ok: false, data: { error: 'produk wajib diisi' }, summary: 'produk kosong' };

                const products = await loadProducts(ctx.botId);
                if (products.length === 0) {
                    return { ok: false, data: { error: 'knowledge belum berisi daftar produk' }, summary: 'knowledge kosong' };
                }
                const found = matchProduct(produk, products);
                if (!found) {
                    return {
                        ok: false,
                        data: { error: 'produk tidak ditemukan di menu', produk },
                        summary: `tidak ditemukan: ${produk}`,
                    };
                }
                return {
                    ok: true,
                    data: { produk: found.name, harga: found.price, hargaTeks: rupiah(found.price), kelompok: found.group },
                    summary: `${found.name} ${rupiah(found.price)}`,
                };
            }

            case 'catat_pesanan': {
                const rawItems = Array.isArray(args?.items) ? args.items : [];
                if (rawItems.length === 0) {
                    return { ok: false, data: { error: 'items wajib berisi minimal 1 produk' }, summary: 'items kosong' };
                }
                if (rawItems.length > MAX_ORDER_ITEMS) {
                    return { ok: false, data: { error: `maksimal ${MAX_ORDER_ITEMS} item per pesanan` }, summary: 'terlalu banyak item' };
                }

                const products = await loadProducts(ctx.botId);
                const resolved: { product: string; qty: number; unitPrice: number; lineTotal: number }[] = [];
                const missing: string[] = [];

                for (const item of rawItems) {
                    const qty = Number(item?.qty ?? 1);
                    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_QTY) {
                        return { ok: false, data: { error: `jumlah tidak valid (1-${MAX_QTY})`, item }, summary: 'qty tidak valid' };
                    }
                    const found = matchProduct(String(item?.produk || ''), products);
                    if (!found) {
                        missing.push(String(item?.produk || ''));
                        continue;
                    }
                    resolved.push({
                        product: found.name,
                        qty,
                        unitPrice: found.price,
                        lineTotal: found.price * qty,
                    });
                }

                // Harga tidak boleh dikarang: tolak seluruh pesanan bila ada produk
                // yang tidak ada di knowledge.
                if (missing.length > 0) {
                    return {
                        ok: false,
                        data: { error: 'produk tidak ada di menu, pesanan ditolak', produkTidakDitemukan: missing },
                        summary: `ditolak, produk tidak dikenal: ${missing.join(', ')}`,
                    };
                }

                const total = resolved.reduce((sum, item) => sum + item.lineTotal, 0);
                const note = args?.catatan ? String(args.catatan).slice(0, 500) : null;

                const order = await prisma.order.create({
                    data: {
                        botId: ctx.botId,
                        sessionKey: ctx.sessionKey,
                        customerName: ctx.customerName || null,
                        status: 'pending',
                        total,
                        note,
                        items: { create: resolved },
                    },
                    select: { id: true, total: true, status: true, items: { select: { product: true, qty: true, unitPrice: true } } },
                });

                return {
                    ok: true,
                    data: {
                        orderId: order.id,
                        status: order.status,
                        total: order.total,
                        totalTeks: rupiah(order.total),
                        items: order.items,
                    },
                    summary: `order #${order.id} ${rupiah(order.total)} (${order.items.map((i) => `${i.product} x${i.qty}`).join(', ')})`,
                };
            }

            case 'cek_status_pesanan': {
                const orderId = args?.orderId ? Number(args.orderId) : null;
                const order = await prisma.order.findFirst({
                    // Hanya pesanan dari sesi ini — pelanggan tidak boleh mengintip
                    // pesanan orang lain.
                    where: {
                        botId: ctx.botId,
                        sessionKey: ctx.sessionKey,
                        ...(Number.isInteger(orderId) && orderId ? { id: orderId } : {}),
                    },
                    orderBy: { id: 'desc' },
                    select: {
                        id: true,
                        status: true,
                        total: true,
                        createdAt: true,
                        items: { select: { product: true, qty: true, unitPrice: true } },
                    },
                });

                if (!order) {
                    return { ok: false, data: { error: 'belum ada pesanan pada percakapan ini' }, summary: 'tidak ada pesanan' };
                }
                return {
                    ok: true,
                    data: {
                        orderId: order.id,
                        status: order.status,
                        total: order.total,
                        totalTeks: rupiah(order.total),
                        items: order.items,
                        dibuat: order.createdAt.toISOString(),
                    },
                    summary: `order #${order.id} status ${order.status}`,
                };
            }

            case 'buat_tiket_bantuan': {
                const judul = String(args?.judul || '').trim();
                const pesan = String(args?.pesan || '').trim();
                if (judul.length < 3 || pesan.length < 10) {
                    return { ok: false, data: { error: 'judul minimal 3 karakter dan pesan minimal 10 karakter' }, summary: 'tiket tidak valid' };
                }

                const bot = await prisma.bot.findUnique({ where: { id: ctx.botId }, select: { userId: true } });
                if (!bot) return { ok: false, data: { error: 'bot tidak ditemukan' }, summary: 'bot tidak ditemukan' };

                const ticket = await prisma.supportTicket.create({
                    data: {
                        userId: bot.userId,
                        subject: judul.slice(0, 160),
                        message: pesan.slice(0, 4000),
                        category: 'umum',
                        status: 'open',
                    },
                    select: { id: true },
                });
                return { ok: true, data: { ticketId: ticket.id }, summary: `tiket #${ticket.id} dibuat` };
            }

            case 'eskalasi_ke_admin': {
                const alasan = String(args?.alasan || '').trim().slice(0, 300) || 'Pelanggan meminta bantuan admin';

                // Eskalasi harus NYATA: catat tiket agar pemilik toko melihatnya,
                // bukan sekadar membalas "sudah dieskalasi" tanpa jejak.
                const bot = await prisma.bot.findUnique({ where: { id: ctx.botId }, select: { userId: true, nama_bot: true } });
                if (!bot) return { ok: false, data: { error: 'bot tidak ditemukan' }, summary: 'bot tidak ditemukan' };

                const ticket = await prisma.supportTicket.create({
                    data: {
                        userId: bot.userId,
                        subject: `Eskalasi dari ${bot.nama_bot || 'bot'}: pelanggan minta admin`.slice(0, 160),
                        message: `Pelanggan ${ctx.customerName || '(tanpa nama)'} (${ctx.channel}) meminta bicara dengan admin.\n\nAlasan: ${alasan}`,
                        category: 'umum',
                        status: 'open',
                        // Simpan asal percakapan supaya admin bisa membalas ke
                        // pelanggan yang sama (Telegram: chat id, widget: sesi browser).
                        channel: ctx.channel,
                        sessionKey: ctx.sessionKey,
                        botId: ctx.botId,
                    },
                    select: { id: true },
                });

                return {
                    ok: true,
                    data: { escalated: true, ticketId: ticket.id, alasan },
                    summary: `eskalasi → tiket #${ticket.id}`,
                };
            }

            default:
                return { ok: false, data: { error: `tool tidak dikenal: ${name}` }, summary: 'tool tidak dikenal' };
        }
    } catch (error: any) {
        console.error(`[Agent] Tool "${name}" gagal:`, error?.message || error);
        return { ok: false, data: { error: 'terjadi kesalahan saat menjalankan aksi' }, summary: 'error' };
    }
};
