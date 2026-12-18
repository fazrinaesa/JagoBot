import { Request, Response } from 'express';
import * as crypto from 'crypto';
import prisma from '../lib/prisma';
import CryptoJS from 'crypto-js';
const telegramEncryptionSecret = () => {
  const secret = process.env.AI_CONFIG_SECRET || (process.env.JWT_SECRET !== 'jagobot-fallback-secret' ? process.env.JWT_SECRET : '');
  return secret && secret.length >= 32 ? secret : '';
};
const encryptTelegramSecret = (value: string) => CryptoJS.AES.encrypt(value, telegramEncryptionSecret()).toString();
const decryptTelegramSecret = (value: string) => CryptoJS.AES.decrypt(value, telegramEncryptionSecret()).toString(CryptoJS.enc.Utf8);
import { generateEmbedding, generateChatCompletion } from '../lib/llm';
import { DEFAULT_INSTRUCTIONS } from '../lib/jagobotPersona';
import { estimateTokens, logApiUsage } from '../lib/usageLog';
import { getEntitlements } from '../lib/subscriptions';
import { recordTokenUsage } from '../middleware/quotaMiddleware';
import { runChatTurn } from '../lib/chatEngine';
import { findOpenTicket } from '../lib/ticketDelivery';

const api = (token: string, method: string) => `https://api.telegram.org/bot${token}/${method}`;
const webhookBase = () => process.env.TELEGRAM_WEBHOOK_BASE_URL?.replace(/\/$/, '');
const webhookUrl = (id: number) => `${webhookBase()}/api/telegram/webhook/${id}`;
/**
 * Webhook hanya bisa dipakai bila backend punya URL publik HTTPS.
 * Tanpa itu Telegram tidak bisa mengirim update, jadi bot memakai long polling
 * (`getUpdates`) — cara resmi Telegram untuk server tanpa domain publik.
 */
const webhookReady = () => Boolean(webhookBase() && /^https:\/\//i.test(webhookBase()!));
const makeSecret = () => crypto.randomBytes(32).toString('hex');

async function telegramCall(token: string, method: string, body?: unknown, timeoutMs = 10000) {
  const response = await fetch(api(token, method), {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await response.json() as { ok?: boolean; result?: any; description?: string };
  if (!response.ok || !data.ok) throw new Error(data.description || `Telegram API ${method} failed`);
  return data.result;
}

/** Paket dianggap mendukung Telegram bila ADA paket berjalan yang memuat kanal itu. */
async function requireTelegramPlan(userId: number) {
  const entitlements = await getEntitlements(userId);
  return entitlements.hasActive && entitlements.channels.includes('telegram') ? entitlements : null;
}

export const getTelegramConnection = async (req: Request, res: Response) => {
  const userId = Number((req as any).user?.userId || (req as any).user?.id);
  const botId = Number(req.params.botId);
  if (!Number.isInteger(botId) || botId <= 0) return res.status(400).json({ message: 'botId tidak valid.' });
  const bot = await prisma.bot.findFirst({ where: { id: botId, userId }, select: { id: true } });
  if (!bot) return res.status(404).json({ message: 'Bot tidak ditemukan atau bukan milik akun Anda.' });
  const connection = await prisma.telegramConnection.findUnique({ where: { botId } });
  const mode = webhookReady() ? 'webhook' : 'polling';
  return res.json({ data: connection ? { connected: connection.status === 'connected', username: connection.telegramUsername, status: connection.status, mode } : { connected: false, username: null, status: 'disconnected', mode } });
};

export const connectTelegram = async (req: Request, res: Response) => {
  try {
    const userId = Number((req as any).user?.userId || (req as any).user?.id);
    const botId = Number(req.body?.botId);
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (!Number.isInteger(botId) || botId <= 0 || !token || token.length > 200) return res.status(400).json({ message: 'botId dan token Telegram valid wajib diisi.' });
    const bot = await prisma.bot.findFirst({ where: { id: botId, userId }, select: { id: true, userId: true } });
    if (!bot) return res.status(404).json({ message: 'Bot tidak ditemukan atau bukan milik akun Anda.' });
    if (!(await requireTelegramPlan(userId))) return res.status(402).json({ status: 'subscription_required', message: 'Paket Telegram aktif diperlukan untuk menghubungkan bot.' });
    if (!telegramEncryptionSecret()) return res.status(503).json({ message: 'Atur AI_CONFIG_SECRET atau JWT_SECRET kuat sebelum menyimpan token Telegram.' });
    const me = await telegramCall(token, 'getMe');
    if (!me?.id || !me?.is_bot) return res.status(400).json({ message: 'Token tidak valid untuk bot Telegram.' });
    const webhookSecret = makeSecret();
    const existing = await prisma.telegramConnection.findUnique({ where: { botId } });
    const saved = await prisma.telegramConnection.upsert({
      where: { botId },
      create: { botId, botTokenEnc: encryptTelegramSecret(token), webhookSecretEnc: encryptTelegramSecret(webhookSecret), telegramBotId: String(me.id), telegramUsername: me.username || null, status: 'pending' },
      update: { botTokenEnc: encryptTelegramSecret(token), webhookSecretEnc: encryptTelegramSecret(webhookSecret), telegramBotId: String(me.id), telegramUsername: me.username || null, status: 'pending', lastUpdateId: 0 },
    });
    try {
      if (webhookReady()) {
        await telegramCall(token, 'setWebhook', { url: webhookUrl(saved.id), secret_token: webhookSecret, allowed_updates: ['message'], drop_pending_updates: false });
      } else {
        // Tanpa URL publik HTTPS, Telegram tidak bisa mengirim webhook.
        // Hapus webhook lama (bila ada) supaya mode long polling bisa jalan:
        // getUpdates menolak berjalan selama webhook masih terpasang.
        try { await telegramCall(token, 'deleteWebhook', { drop_pending_updates: false }); } catch { /* belum ada webhook */ }
      }
      await telegramCall(token, 'setMyCommands', { commands: [{ command: 'start', description: 'Mulai chat dengan bot' }, { command: 'help', description: 'Bantuan' }, { command: 'cs', description: 'Minta bantuan customer service' }] });
      await prisma.telegramConnection.update({ where: { id: saved.id }, data: { status: 'connected' } });
      if (existing?.botTokenEnc) {
        const oldToken = decryptTelegramSecret(existing.botTokenEnc);
        if (oldToken && oldToken !== token) {
          try { await telegramCall(oldToken, 'deleteWebhook', { drop_pending_updates: false }); } catch { /* old token may be revoked */ }
        }
      }
      return res.json({
        message: webhookReady() ? 'Bot Telegram terhubung.' : 'Bot Telegram terhubung (mode polling — tanpa URL webhook publik).',
        data: { connected: true, username: me.username || null, mode: webhookReady() ? 'webhook' : 'polling' },
      });
    } catch (error) {
      if (existing) {
        await prisma.telegramConnection.update({ where: { id: saved.id }, data: { botTokenEnc: existing.botTokenEnc, webhookSecretEnc: existing.webhookSecretEnc, telegramBotId: existing.telegramBotId, telegramUsername: existing.telegramUsername, lastUpdateId: existing.lastUpdateId, status: existing.status } });
        if (webhookReady()) {
          try { await telegramCall(decryptTelegramSecret(existing.botTokenEnc), 'setWebhook', { url: webhookUrl(saved.id), secret_token: decryptTelegramSecret(existing.webhookSecretEnc), allowed_updates: ['message'], drop_pending_updates: false }); } catch { /* restored data remains; manual webhook repair may be needed */ }
        }
      } else {
        await prisma.telegramConnection.delete({ where: { id: saved.id } });
      }
      throw error;
    }
  } catch (error: any) {
    console.error('[Telegram] Connect failed:', error.message);
    // Teruskan alasan asli dari Telegram (mis. "Unauthorized") supaya pengguna
    // tahu tokennya salah, bukan disuruh memeriksa webhook yang tidak relevan.
    const detail = typeof error?.message === 'string' ? error.message.slice(0, 160) : '';
    return res.status(400).json({
      message: detail
        ? `Gagal menghubungkan bot Telegram: ${detail}`
        : 'Gagal menghubungkan bot Telegram. Periksa token dari @BotFather lalu coba lagi.',
    });
  }
};

export const disconnectTelegram = async (req: Request, res: Response) => {
  try {
    const userId = Number((req as any).user?.userId || (req as any).user?.id);
    const botId = Number(req.params.botId);
    const bot = await prisma.bot.findFirst({ where: { id: botId, userId }, select: { id: true } });
    if (!bot) return res.status(404).json({ message: 'Bot tidak ditemukan atau bukan milik akun Anda.' });
    const connection = await prisma.telegramConnection.findUnique({ where: { botId } });
    if (!connection) return res.json({ message: 'Bot sudah terputus.' });
    try { await telegramCall(decryptTelegramSecret(connection.botTokenEnc), 'deleteWebhook', { drop_pending_updates: false }); } catch (error: any) { console.warn('[Telegram] deleteWebhook failed:', error.message); }
    await prisma.telegramConnection.delete({ where: { botId } });
    return res.json({ message: 'Bot Telegram terputus.' });
  } catch (error) {
    console.error('[Telegram] Disconnect failed:', error);
    return res.status(500).json({ message: 'Gagal memutuskan bot Telegram.' });
  }
};

export const handleTelegramWebhook = async (req: Request, res: Response) => {
  const result = (status: string) => res.status(200).json({ ok: true, result: { status } });
  try {
    const connectionId = Number(req.params.connectionId);
    if (!Number.isInteger(connectionId) || connectionId <= 0) return result('channel_not_found');
    const connection = await prisma.telegramConnection.findUnique({ where: { id: connectionId }, include: { bot: true } });
    if (!connection || connection.status !== 'connected') return result('channel_not_found');
    const supplied = req.header('x-telegram-bot-api-secret-token') || '';
    const secret = decryptTelegramSecret(connection.webhookSecretEnc);
    if (!secret || supplied.length !== secret.length || !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(secret))) return result('invalid_secret');
    result(await acceptTelegramUpdate(connection, req.body));
  } catch (error: any) {
    console.error('[Telegram] Webhook acceptance failed:', error?.message || 'unknown error');
    if (!res.headersSent) return result('accepted');
  }
};

/**
 * Simpan update (dedupe) lalu proses di latar belakang.
 * Dipakai bersama oleh jalur webhook dan long polling agar perilakunya sama.
 */
async function acceptTelegramUpdate(connection: any, update: any) {
  const updateId = update?.update_id;
  if (!Number.isSafeInteger(updateId) || updateId < 0) return 'invalid_update';
  try {
    await prisma.telegramUpdate.create({ data: { connectionId: connection.id, updateId: BigInt(updateId) } });
  } catch (error: any) {
    if (error?.code === 'P2002') return 'duplicate';
    if (error?.code !== 'P2021') throw error;
    // Match the migration guide: only a missing dedupe table is fail-open.
    console.error('[Telegram] TelegramUpdate table is missing; processing without dedupe. Apply the migration.');
  }
  const message = update?.message;
  if (!message?.text || message.chat?.type !== 'private' || message.from?.is_bot) return 'accepted';
  setImmediate(() => {
    void processTelegramMessage(connection, message).catch((error: any) => {
      console.error('[Telegram] Background processing failed:', error?.message || 'unknown error');
    });
  });
  return 'accepted';
}

let telegramPolling = false;

/**
 * Long polling `getUpdates` untuk backend tanpa URL publik HTTPS.
 *
 * Tanpa TELEGRAM_WEBHOOK_BASE_URL, Telegram tidak bisa mengirim webhook ke
 * server lokal — bot jadi tidak pernah membalas. Long polling adalah cara resmi
 * Telegram untuk kasus ini: server menarik update sendiri, tetap lewat jalur
 * pemrosesan yang sama dengan webhook (dedupe + runChatTurn).
 */
export function startTelegramPolling() {
  if (telegramPolling || webhookReady()) return;
  telegramPolling = true;
  console.log('[Telegram] Mode polling aktif (TELEGRAM_WEBHOOK_BASE_URL belum diset)');

  const loop = async () => {
    while (telegramPolling) {
      try {
        const connections = await prisma.telegramConnection.findMany({
          where: { status: 'connected' },
          include: { bot: true },
        });
        if (connections.length === 0) {
          await new Promise((resolve) => setTimeout(resolve, 5000));
          continue;
        }
        await Promise.all(
          connections.map(async (connection) => {
            const token = decryptTelegramSecret(connection.botTokenEnc);
            if (!token) return;
            const updates = (await telegramCall(
              token,
              'getUpdates',
              { offset: connection.lastUpdateId + 1, timeout: 20, allowed_updates: ['message'] },
              30000,
            )) as any[];
            if (!Array.isArray(updates) || updates.length === 0) return;
            let highest = connection.lastUpdateId;
            for (const update of updates) {
              const id = Number(update?.update_id);
              if (Number.isSafeInteger(id) && id > highest) highest = id;
              await acceptTelegramUpdate(connection, update);
            }
            if (highest !== connection.lastUpdateId) {
              await prisma.telegramConnection.update({ where: { id: connection.id }, data: { lastUpdateId: highest } });
            }
          }),
        );
      } catch (error: any) {
        console.error('[Telegram] Polling error:', error?.message || 'unknown error');
        await new Promise((resolve) => setTimeout(resolve, 5000));
      }
    }
  };
  void loop();
}

async function sendTelegramTextChunked(token: string, chatId: string | number, text: string, replyTo?: number) {
  let remaining = text;
  while (remaining.length > 4000) {
    let splitAt = remaining.lastIndexOf('\n', 4000);
    if (splitAt < 1) splitAt = remaining.lastIndexOf(' ', 4000);
    if (splitAt < 1) splitAt = 4000;
    await telegramCall(token, 'sendMessage', { chat_id: chatId, text: remaining.slice(0, splitAt), ...(replyTo ? { reply_to_message_id: replyTo } : {}) });
    remaining = remaining.slice(splitAt).trimStart();
  }
  if (remaining) await telegramCall(token, 'sendMessage', { chat_id: chatId, text: remaining, ...(replyTo ? { reply_to_message_id: replyTo } : {}) });
}

async function processTelegramMessage(connection: any, message: any) {
  try {
    const token = decryptTelegramSecret(connection.botTokenEnc);
    const command = String(message.text || '').trim().split(/\s+/, 1)[0].toLowerCase().split('@')[0];
    if (command === '/start') { await sendTelegramTextChunked(token, message.chat.id, `Halo! Saya ${connection.bot.nama_bot}. Silakan kirim pertanyaan Anda.`, message.message_id); return; }
    if (command === '/help' || command === '/bantuan') { await sendTelegramTextChunked(token, message.chat.id, 'Kirim pertanyaan Anda untuk mendapatkan bantuan dari bot. Ketik /cs untuk meminta bantuan customer service.', message.message_id); return; }
    if (command === '/cs' || command === '/agent' || command === '/human') {
      // /cs = minta admin manusia. Buat tiket terbuka supaya balasan admin
      // bisa dikirim balik ke chat ini (handover), bukan sekadar teks.
      const sessionKey = `telegram-${message.chat.id}`;
      const existing = await prisma.supportTicket.findFirst({
        where: { botId: connection.botId, sessionKey, status: 'open' },
        select: { id: true },
      });
      if (existing) {
        await sendTelegramTextChunked(token, message.chat.id, `Permintaan Anda sudah tercatat (tiket #${existing.id}). Silakan tulis pesan Anda, admin akan membalas di chat ini.`, message.message_id);
        return;
      }
      const ticket = await prisma.supportTicket.create({
        data: {
          userId: connection.bot.userId,
          subject: `Eskalasi dari ${connection.bot.nama_bot || 'bot'}: pelanggan minta admin`.slice(0, 160),
          message: `Pelanggan ${message.from?.first_name || '(tanpa nama)'} (telegram) meminta bicara dengan admin lewat perintah /cs.`,
          category: 'umum',
          status: 'open',
          channel: 'telegram',
          sessionKey,
          botId: connection.botId,
        },
        select: { id: true },
      });
      await sendTelegramTextChunked(token, message.chat.id, `Baik, permintaan Anda sudah diteruskan ke admin (tiket #${ticket.id}). Silakan tulis pesan Anda sekarang, admin akan membalas di chat ini.`, message.message_id);
      return;
    }
    // Handover ke admin: bila sesi ini punya tiket terbuka, pesan pelanggan
    // dicatat sebagai TicketMessage dan bot tidak menjawab.
    const openTicket = await findOpenTicket(connection.botId, `telegram-${message.chat.id}`);
    if (openTicket) {
      await prisma.ticketMessage.create({
        data: { ticketId: openTicket.id, sender: 'customer', body: String(message.text).slice(0, 4000) },
      });
      await sendTelegramTextChunked(token, message.chat.id, 'Pesan Anda sudah diteruskan ke admin. Mohon tunggu balasan ya.', message.message_id);
      return;
    }

    const entitlements = await requireTelegramPlan(connection.bot.userId);
    if (!entitlements) return;
    const used = entitlements.tokensUsedToday;
    if (entitlements.dailyTokenQuota > 0 && used >= entitlements.dailyTokenQuota) {
      await sendTelegramTextChunked(token, message.chat.id, 'Kuota bot hari ini sudah habis. Silakan coba lagi besok.', message.message_id);
      return;
    }

    // Satu mesin jawaban untuk semua kanal: playground, widget, dan Telegram.
    // Penanda kualitas jawaban (answered/failReason) ikut tercatat sehingga
    // pertanyaan yang gagal di Telegram juga muncul di dashboard celah pengetahuan.
    const turn = await runChatTurn({
      botId: connection.botId,
      message: String(message.text),
      sessionKey: `telegram-${message.chat.id}`,
      customerName: message.from?.first_name || null,
      channel: 'telegram',
      canCancelOrders: message.chat.type === 'private',
    });

    const tokenCount = estimateTokens(message.text) + estimateTokens(turn.reply);
    await recordTokenUsage(connection.bot.userId, tokenCount);
    logApiUsage({ userId: connection.bot.userId, botId: connection.botId, endpoint: '/api/telegram/webhook', promptTokens: estimateTokens(message.text), completionTokens: estimateTokens(turn.reply), statusCode: 200, latencyMs: turn.responseTimeMs });
    await sendTelegramTextChunked(token, message.chat.id, turn.reply, message.message_id);
  } catch (error: any) {
    console.error('[Telegram] Message processing failed:', error?.message || 'unknown error');
    try { await sendTelegramTextChunked(decryptTelegramSecret(connection.botTokenEnc), message.chat.id, 'Maaf, bot sedang mengalami kendala. Silakan coba lagi.'); } catch { /* Telegram unavailable */ }
  }
}

export const telegramWebhookReady = (_req: Request, res: Response) => {
  // Selalu 200: Telegram tetap bisa dipakai lewat long polling saat webhook
  // belum siap. Body memberi tahu mode yang aktif agar dashboard bisa
  // menampilkan status yang benar.
  return res.json({ ready: webhookReady(), mode: webhookReady() ? 'webhook' : 'polling' });
};
