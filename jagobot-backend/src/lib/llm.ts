/**
 * Unified LLM provider layer — 9router primary, Gemini fallback.
 *
 * Architecture:
 * - Chat completions: 9router (OpenAI-compatible) → fallback to Gemini on error/429/timeout
 * - Embeddings: 9router /embeddings endpoint if available → fallback to Gemini embedding API
 * - The embedding dimension MUST be consistent across all DocumentChunk rows.
 *   If you switch embedding models, you must regenerate ALL existing vectors.
 *
 * IMPORTANT: env vars are read LAZILY (at call time), NOT at module load.
 * This makes the module safe regardless of when dotenv.config() runs —
 * server.ts calls dotenv.config() AFTER imports are hoisted, so module-load
 * reads would always see undefined.
 *
 * Env vars:
 *   NINEROUTER_BASE_URL  — e.g. https://9router.jagoai.dev/v1
 *   NINEROUTER_API_KEY   — API key for 9router
 *   NINEROUTER_CHAT_MODEL — model name for chat (default: first available)
 *   NINEROUTER_EMBED_MODEL — model name for embeddings (default: text-embedding-3-small)
 *   GEMINI_API_KEY        — fallback key for Gemini (kept for backward compat)
 */

import OpenAI from 'openai';
import { GoogleGenerativeAI } from '@google/generative-ai';
import prisma from './prisma';
import { decryptKey } from './cryptoKey';

// ─── Provider dari DB (Fase 2) ───

/**
 * Ambil daftar provider aktif dari tabel AiProviderConfig, urut priority ASC.
 * Bila tabel KOSONG atau terjadi error, kembalikan [] → pemanggil memakai
 * jalur env lama (perilaku identik sebelum fitur ini ada). Ini yang menjaga
 * backward-compatibility.
 */
const getDbProviders = async (): Promise<any[]> => {
    try {
        return await prisma.aiProviderConfig.findMany({
            where: { isActive: true },
            orderBy: [{ priority: 'asc' }, { id: 'asc' }],
        });
    } catch {
        return []; // tabel belum ada / DB error → pakai env
    }
};

// ─── Lazy config getters (read env at call time) ───

const getNineRouter = (): OpenAI | null => {
    const url = process.env.NINEROUTER_BASE_URL;
    const key = process.env.NINEROUTER_API_KEY;
    if (!url || !key) return null;
    return new OpenAI({
        baseURL: url,
        apiKey: key,
        timeout: 30000,
        maxRetries: 0, // We handle retries manually with fallback
    });
};

const getGenAI = (): GoogleGenerativeAI | null => {
    const key = process.env.GEMINI_API_KEY;
    if (!key) return null;
    return new GoogleGenerativeAI(key);
};

const getChatModel = (): string => process.env.NINEROUTER_CHAT_MODEL || '';
const getEmbedModel = (): string => process.env.NINEROUTER_EMBED_MODEL || 'text-embedding-3-small';

/**
 * Rantai model Gemini — dicoba berurutan. Bila model pertama habis/503/rate-limit,
 * otomatis rolling ke berikutnya. Dapat dikonfigurasi via env
 * GEMINI_CHAT_MODELS (dipisah koma); default di bawah sudah tahan-gagal.
 *
 * Catatan: `gemini-3.8-flash` dikeluarkan dari rantai default karena terus
 * mengembalikan 503 "high demand" sehingga setiap jawaban membuang satu
 * percobaan sia-sia (dan memperlambat balasan).
 */
const GEMINI_CHAT_MODELS: string[] = (process.env.GEMINI_CHAT_MODELS || 'gemini-2.5-flash,gemini-3-flash-preview')
    .split(',')
    .map(m => m.trim())
    .filter(Boolean);
const GEMINI_EMBED_MODEL = 'gemini-embedding-001';
// Batas waktu per percobaan model (ms) agar model yang menggantung cepat dilewati.
const GEMINI_TIMEOUT_MS = Number(process.env.GEMINI_TIMEOUT_MS) || 10000;

// ─── Helpers ───

const isRetryableError = (err: any): boolean => {
    const msg = err?.message || '';
    const status = err?.status || err?.statusCode;
    return (
        status === 429 ||
        status === 500 ||
        status === 502 ||
        status === 503 ||
        status === 504 ||
        msg.includes('rate limit') ||
        msg.includes('timeout') ||
        msg.includes('ETIMEDOUT') ||
        msg.includes('ECONNRESET')
    );
};

// ─── Chat Completions ───

interface ChatMessage {
    role: 'system' | 'user' | 'assistant';
    content: string;
}

interface ChatOptions {
    messages: ChatMessage[];
    temperature?: number;
    maxTokens?: number;
}

/**
 * Susun percakapan untuk SDK Gemini.
 *
 * Penting: versi lama hanya mengambil pesan `user` PERTAMA dan membuang seluruh
 * riwayat. Akibatnya pertanyaan lanjutan ("kalau yang itu berapa?") dijawab
 * dengan pertanyaan pertama, dan pertanyaan baru setelah riwayat panjang malah
 * tidak pernah sampai ke model. Sekarang SEMUA giliran dikirim, dengan pesan
 * `system` menjadi `systemInstruction`.
 */
const toGeminiContents = (messages: ChatMessage[]) => {
    const turns: { role: 'user' | 'model'; parts: { text: string }[] }[] = [];
    for (const m of messages) {
        if (m.role === 'system') continue;
        const role = m.role === 'assistant' ? 'model' : 'user';
        const last = turns[turns.length - 1];
        if (last && last.role === role) {
            // Gemini mewajibkan role bergantian; gabungkan giliran yang sama.
            last.parts[0].text += `\n\n${m.content}`;
            continue;
        }
        turns.push({ role, parts: [{ text: m.content }] });
    }
    // Gemini butuh percakapan diawali `user`.
    while (turns.length > 0 && turns[0].role !== 'user') turns.shift();
    return turns;
};

/** Ambil teks balasan Gemini dengan aman (SDK bisa melempar saat diblokir). */
const geminiText = (result: any): string => {
    try {
        return result?.response?.text?.() || '';
    } catch {
        return '';
    }
};

export const generateChatCompletion = async (opts: ChatOptions): Promise<string> => {
    // ─── 1. Coba provider dari DB (Fase 2), urut priority ───
    // Bila tabel kosong → langsung lanjut ke jalur env lama (backward-compatible).
    const dbProviders = await getDbProviders();
    let lastDbErr: any = null;

    for (const p of dbProviders) {
        const apiKey = decryptKey(p.apiKeyEnc);
        if (!apiKey) {
            console.warn(`⚠️ [LLM] Provider "${p.label}" dilewati: API key tidak dapat didekripsi.`);
            continue;
        }
        try {
            let reply: string | null = null;

            if (p.provider === 'gemini') {
                const genAI = new GoogleGenerativeAI(apiKey);
                const systemMsg = opts.messages.find((m) => m.role === 'system');
                const contents = toGeminiContents(opts.messages);
                const model = genAI.getGenerativeModel({
                    model: p.model,
                    ...(systemMsg ? { systemInstruction: systemMsg.content } : {}),
                    ...(opts.maxTokens ? { generationConfig: { maxOutputTokens: opts.maxTokens } } : {}),
                });

                const result = await Promise.race([
                    model.generateContent({ contents }),
                    new Promise((_, reject) =>
                        setTimeout(() => reject(new Error(`timeout after ${GEMINI_TIMEOUT_MS}ms`)), GEMINI_TIMEOUT_MS)
                    ),
                ]) as any;
                reply = geminiText(result);
            } else {
                // openai-compatible (9router, OpenRouter, dst)
                const client = new OpenAI({
                    baseURL: (p.baseUrl || '').replace(/\/$/, ''),
                    apiKey,
                    timeout: GEMINI_TIMEOUT_MS,
                    maxRetries: 0,
                });
                const completion = await client.chat.completions.create({
                    model: p.model,
                    messages: opts.messages as any,
                    temperature: p.temperature ?? opts.temperature ?? 0.4,
                    max_tokens: p.maxTokens ?? opts.maxTokens,
                });
                reply = completion.choices?.[0]?.message?.content || null;
            }

            if (!reply) throw new Error('Empty response');

            if (p.priority > 1) {
                console.warn(`✅ [LLM] rolling berhasil pakai provider DB: ${p.label} (${p.model})`);
            }
            return reply;
        } catch (err: any) {
            lastDbErr = err;
            const msg = (err?.message || String(err)).slice(0, 80);
            console.warn(`⚠️ [LLM] provider DB "${p.label}" gagal (${msg}) → rolling ke berikutnya`);
        }
    }

    if (dbProviders.length > 0 && lastDbErr) {
        // Semua provider DB gagal — tetap coba jalur env di bawah sebagai jaring terakhir.
        console.warn('⚠️ [LLM] semua provider DB gagal, mencoba jalur env lama...');
    }

    const nineRouter = getNineRouter();

    // Try 9router first
    if (nineRouter) {
        try {
            const completion = await nineRouter.chat.completions.create({
                model: getChatModel(),
                messages: opts.messages as any,
                temperature: opts.temperature ?? 0.4,
                max_tokens: opts.maxTokens,
            });
            const reply = completion.choices?.[0]?.message?.content;
            if (!reply) throw new Error('Empty response from 9router');
            return reply;
        } catch (err: any) {
            if (isRetryableError(err)) {
                console.warn(`⚠️ [LLM] 9router chat failed (${err.status || err.message}), falling back to Gemini`);
            } else {
                console.error(`❌ [LLM] 9router chat error (non-retryable): ${err.message}`);
                throw err;
            }
        }
    }

    // Fallback ke Gemini — coba tiap model dalam rantai secara berurutan.
    const genAI = getGenAI();
    if (!genAI) throw new Error('No LLM provider available. Set NINEROUTER_* or GEMINI_API_KEY.');

    const systemMsg = opts.messages.find((m) => m.role === 'system');
    const contents = toGeminiContents(opts.messages);

    let lastErr: any = null;

    for (const modelName of GEMINI_CHAT_MODELS) {
        try {
            const model = genAI.getGenerativeModel({
                model: modelName,
                ...(systemMsg ? { systemInstruction: systemMsg.content } : {}),
                ...(opts.maxTokens ? { generationConfig: { maxOutputTokens: opts.maxTokens } } : {}),
            });

            // Batas waktu: model yang menggantung (mis. 503 tanpa balasan) cepat dilewati.
            const result = await Promise.race([
                model.generateContent({ contents }),
                new Promise((_, reject) =>
                    setTimeout(() => reject(new Error(`timeout after ${GEMINI_TIMEOUT_MS}ms`)), GEMINI_TIMEOUT_MS)
                ),
            ]) as any;

            const text = geminiText(result);
            if (!text) throw new Error('Empty response from Gemini');

            if (modelName !== GEMINI_CHAT_MODELS[0]) {
                console.warn(`✅ [LLM] Gemini rolling berhasil pakai model: ${modelName}`);
            }
            return text;
        } catch (err: any) {
            lastErr = err;
            const msg = err?.message || String(err);
            console.warn(`⚠️ [LLM] Gemini "${modelName}" gagal (${msg.slice(0, 80)}) → rolling ke model berikutnya`);
            // Lanjut ke model berikutnya pada rantai (baik error retryable maupun timeout).
        }
    }

    throw lastErr || new Error('Semua model Gemini pada rantai gagal diakses.');
};

// ─── Embeddings ───

/**
 * Generate embedding vector for a text string.
 * IMPORTANT: All DocumentChunk rows must use the SAME embedding model/dimension.
 * If you change EMBED_MODEL, you must regenerate ALL existing vectors.
 */
export const generateEmbedding = async (text: string): Promise<number[]> => {
    const nineRouter = getNineRouter();

    // Try 9router embeddings first
    if (nineRouter) {
        try {
            const embedding = await nineRouter.embeddings.create({
                model: getEmbedModel(),
                input: text,
            });
            const values = embedding.data?.[0]?.embedding;
            if (!values || values.length === 0) throw new Error('Empty embedding from 9router');
            return values;
        } catch (err: any) {
            if (isRetryableError(err)) {
                console.warn(`⚠️ [LLM] 9router embedding failed (${err.status || err.message}), falling back to Gemini`);
            } else {
                // Non-retryable: 9router might not have embeddings endpoint
                console.warn(`⚠️ [LLM] 9router embeddings unavailable: ${err.message}. Using Gemini.`);
            }
        }
    }

    // Fallback to Gemini embeddings
    const geminiKey = process.env.GEMINI_API_KEY;
    if (!geminiKey) throw new Error('No embedding provider available. Set NINEROUTER_* or GEMINI_API_KEY.');

    const modelName = GEMINI_EMBED_MODEL;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:embedContent?key=${geminiKey}`;

    const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            model: `models/${modelName}`,
            content: { parts: [{ text }] }
        })
    });

    const data: any = await response.json();

    if (response.ok && data.embedding) {
        return data.embedding.values;
    } else {
        throw new Error(data.error?.message || 'Failed to generate embedding from Gemini');
    }
};

// ─── Health Check ───

export const llmHealthCheck = async (): Promise<{ chat: string; embedding: string }> => {
    const nineRouter = getNineRouter();
    const result = { chat: 'unknown', embedding: 'unknown' };

    // Test chat
    try {
        if (nineRouter) {
            await nineRouter.chat.completions.create({
                model: getChatModel(),
                messages: [{ role: 'user', content: 'hi' }],
                max_tokens: 5,
            });
            result.chat = '9router';
        } else {
            result.chat = 'gemini-only';
        }
    } catch {
        result.chat = '9router-failed';
    }

    // Test embeddings
    try {
        if (nineRouter) {
            const emb = await nineRouter.embeddings.create({
                model: getEmbedModel(),
                input: 'test',
            });
            result.embedding = emb.data?.[0]?.embedding?.length ? '9router' : '9router-empty';
        } else {
            result.embedding = 'gemini-only';
        }
    } catch {
        result.embedding = '9router-failed';
    }

    return result;
};

// ─── Tool calling (Agentic AI) ───

export interface ToolDef {
    name: string;
    description: string;
    parameters: Record<string, any>; // JSON Schema
}

export interface ToolCall {
    id: string;
    name: string;
    arguments: string; // JSON string
}

export interface ChatWithToolsResult {
    content: string | null;
    toolCalls: ToolCall[];
    /**
     * Gemini saja: parts mentah dari balasan model (memuat `thoughtSignature`).
     * Wajib dikirim balik apa adanya pada giliran berikutnya — tanpa itu Gemini
     * 3 menolak dengan "Function call is missing a thought_signature".
     */
    geminiParts?: any[];
}

export interface ChatWithToolsOptions {
    messages: any[];
    tools: ToolDef[];
    temperature?: number;
    maxTokens?: number;
    /** Gemini: system instruction terpisah dari `contents`. */
    systemInstruction?: string;
    /** Gemini: riwayat percakapan dalam format `contents`. */
    geminiContents?: any[];
}

/**
 * Panggil LLM dengan daftar tool (function calling).
 *
 * Jalur utama: OpenAI-compatible (9router / provider DB). Bila tidak ada
 * provider OpenAI-compatible, dipakai Gemini function calling (SDK
 * @google/generative-ai). Gemini butuh riwayat dalam format `contents`
 * tersendiri, jadi jalur ini menerima `contents` siap pakai dari agentEngine.
 *
 * Bila semua gagal, jatuh ke jawaban teks biasa (toolCalls: []) supaya bot
 * tetap menjawab — agen tidak boleh mematikan chatbot.
 */
export const chatWithTools = async (opts: ChatWithToolsOptions): Promise<ChatWithToolsResult> => {
    const nineRouter = getNineRouter();
    const dbProviders = await getDbProviders();

    const openAiProviders: { client: OpenAI; model: string; temperature?: number; maxTokens?: number }[] = [];

    for (const p of dbProviders) {
        if (p.provider === 'gemini') continue;
        const apiKey = decryptKey(p.apiKeyEnc);
        if (!apiKey) continue;
        openAiProviders.push({
            client: new OpenAI({
                baseURL: (p.baseUrl || '').replace(/\/$/, ''),
                apiKey,
                timeout: GEMINI_TIMEOUT_MS,
                maxRetries: 0,
            }),
            model: p.model,
            temperature: p.temperature ?? opts.temperature,
            maxTokens: p.maxTokens ?? opts.maxTokens,
        });
    }

    if (nineRouter) {
        openAiProviders.push({
            client: nineRouter,
            model: getChatModel(),
            temperature: opts.temperature,
            maxTokens: opts.maxTokens,
        });
    }

    let lastErr: any = null;

    // ─── 1. OpenAI-compatible ───
    for (const p of openAiProviders) {
        try {
            const completion = await p.client.chat.completions.create({
                model: p.model,
                messages: opts.messages,
                tools: opts.tools.map((t) => ({
                    type: 'function' as const,
                    function: { name: t.name, description: t.description, parameters: t.parameters },
                })),
                tool_choice: 'auto',
                temperature: p.temperature,
                max_tokens: p.maxTokens,
            });

            const message = completion.choices?.[0]?.message as any;
            const rawCalls = Array.isArray(message?.tool_calls) ? message.tool_calls : [];

            return {
                content: message?.content ?? null,
                toolCalls: rawCalls.map((call: any, index: number) => ({
                    id: call.id || `call_${index}`,
                    name: call.function?.name || '',
                    arguments: call.function?.arguments || '{}',
                })).filter((call: ToolCall) => Boolean(call.name)),
            };
        } catch (err: any) {
            lastErr = err;
            const msg = (err?.message || String(err)).slice(0, 100);
            console.warn(`⚠️ [LLM] chatWithTools (OpenAI-compatible) gagal (${msg}) → mencoba provider berikutnya`);
        }
    }

    // ─── 2. Gemini function calling ───
    const genAI = getGenAI();
    if (genAI) {
        for (const modelName of GEMINI_CHAT_MODELS) {
            try {
                const model = genAI.getGenerativeModel({
                    model: modelName,
                    systemInstruction: opts.systemInstruction || opts.messages.find((m: any) => m.role === 'system')?.content,
                    tools: [{ functionDeclarations: opts.tools.map((t) => ({
                        name: t.name,
                        description: t.description,
                        parameters: toGeminiSchema(t.parameters),
                    })) as any }],
                });

                const result = await Promise.race([
                    model.generateContent({ contents: opts.geminiContents || [] }),
                    new Promise((_, reject) =>
                        setTimeout(() => reject(new Error(`timeout after ${GEMINI_TIMEOUT_MS}ms`)), GEMINI_TIMEOUT_MS),
                    ),
                ]) as any;

                const response = result?.response;
                const calls: any[] = typeof response?.functionCalls === 'function' ? (response.functionCalls() || []) : [];

                if (calls.length > 0) {
                    return {
                        content: geminiText(result) || null,
                        toolCalls: calls.map((call, index) => ({
                            id: `gemini_${index}_${call.name}`,
                            name: call.name,
                            arguments: JSON.stringify(call.args ?? {}),
                        })),
                        // Simpan parts mentah: berisi thoughtSignature yang wajib
                        // dikirim balik pada giliran tool berikutnya.
                        geminiParts: response?.candidates?.[0]?.content?.parts || [],
                    };
                }

                const text = geminiText(result);
                if (text) return { content: text, toolCalls: [] };
                throw new Error('Empty response from Gemini');
            } catch (err: any) {
                lastErr = err;
                const msg = (err?.message || String(err)).slice(0, 100);
                console.warn(`⚠️ [LLM] chatWithTools (Gemini "${modelName}") gagal (${msg}) → rolling`);
            }
        }
    }

    // ─── 3. Jaring terakhir: jawaban teks biasa ───
    try {
        const content = await generateChatCompletion({
            messages: opts.messages,
            temperature: opts.temperature,
            maxTokens: opts.maxTokens,
        });
        return { content, toolCalls: [] };
    } catch {
        throw lastErr || new Error('Semua provider gagal untuk tool calling.');
    }
};

/**
 * Gemini menolak skema JSON Schema tertentu (mis. `additionalProperties`,
 * `$schema`). Bersihkan seperlunya agar deklarasi tool diterima API.
 */
const toGeminiSchema = (schema: any): any => {
    if (!schema || typeof schema !== 'object') return schema;
    if (Array.isArray(schema)) return schema.map(toGeminiSchema);
    const out: Record<string, any> = {};
    for (const [key, value] of Object.entries(schema)) {
        if (key === 'additionalProperties' || key === '$schema') continue;
        if (key === 'type' && typeof value === 'string') {
            out[key] = value.toUpperCase();
            continue;
        }
        out[key] = toGeminiSchema(value);
    }
    return out;
};
