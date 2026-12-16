/**
 * Loop agen (Agentic AI).
 *
 * Satu giliran chat bisa memanggil beberapa tool sebelum menjawab:
 *   LLM(prompt + tool) → tool_calls → eksekusi → hasil → LLM → ... → jawaban
 *
 * Batas: maks 4 langkah, tiap tool ber-timeout, semua pemanggilan dicatat ke
 * AgentAction agar bisa diaudit (dan dibuktikan saat demo).
 */

import prisma from './prisma';
import { chatWithTools, ToolCall } from './llm';
import { AGENT_TOOLS, executeTool, ToolContext, ToolResult } from './agentTools';

export const MAX_AGENT_STEPS = 4;
const TOOL_TIMEOUT_MS = 5000;

export interface AgentStep {
    tool: string;
    ok: boolean;
    summary: string;
}

export interface AgentRunInput {
    botId: number;
    sessionKey: string;
    message: string;
    /** Riwayat percakapan dalam format pesan LLM (user/assistant). */
    history: { role: 'user' | 'assistant'; content: string }[];
    /** System prompt knowledge yang sudah disusun chatEngine. */
    systemPrompt: string;
    temperature: number;
    customerName?: string | null;
    channel: string;
    chatLogId?: number;
}

export interface AgentRunResult {
    reply: string;
    steps: AgentStep[];
    usedTools: boolean;
}

/** Jalankan tool dengan batas waktu; kegagalan dikembalikan sebagai data, bukan dilempar. */
const runToolSafely = async (name: string, args: any, ctx: ToolContext): Promise<ToolResult> => {
    let timer: NodeJS.Timeout | undefined;
    try {
        const timeout = new Promise<ToolResult>((resolve) => {
            timer = setTimeout(
                () => resolve({ ok: false, data: { error: 'tool timeout' }, summary: 'timeout' }),
                TOOL_TIMEOUT_MS,
            );
        });
        return await Promise.race([executeTool(name, args, ctx), timeout]);
    } catch (error: any) {
        return { ok: false, data: { error: error?.message || 'tool error' }, summary: 'error' };
    } finally {
        if (timer) clearTimeout(timer);
    }
};

const parseArgs = (raw: string): any => {
    try {
        return raw ? JSON.parse(raw) : {};
    } catch {
        return {};
    }
};

/**
 * Jalankan loop agen. Mengembalikan balasan akhir + daftar langkah tool.
 * Tidak pernah melempar: bila LLM gagal, `reply` kosong dan pemanggil
 * (chatEngine) memakai jalur fallback biasa.
 */
export const runAgent = async (input: AgentRunInput): Promise<AgentRunResult> => {
    const ctx: ToolContext = {
        botId: input.botId,
        sessionKey: input.sessionKey,
        customerName: input.customerName ?? null,
        channel: input.channel,
    };

    const messages: any[] = [
        { role: 'system', content: input.systemPrompt },
        ...input.history,
        { role: 'user', content: input.message },
    ];

    // Gemini butuh format `contents` sendiri (role user/model, parts).
    const geminiContents: any[] = [
        ...input.history.map((h) => ({
            role: h.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: h.content }],
        })),
        { role: 'user', parts: [{ text: input.message }] },
    ];

    const steps: AgentStep[] = [];

    for (let step = 0; step < MAX_AGENT_STEPS; step += 1) {
        let result;
        try {
            result = await chatWithTools({
                messages,
                tools: AGENT_TOOLS,
                temperature: input.temperature,
                maxTokens: 2048,
                systemInstruction: input.systemPrompt,
                geminiContents,
            });
        } catch (error: any) {
            console.warn('[Agent] LLM gagal:', error?.message || error);
            return { reply: '', steps, usedTools: steps.length > 0 };
        }

        // Tidak ada tool dipanggil → ini jawaban akhir.
        if (result.toolCalls.length === 0) {
            return { reply: (result.content || '').trim(), steps, usedTools: steps.length > 0 };
        }

        // Catat pesan assistant berisi tool_calls agar percakapan LLM valid.
        messages.push({
            role: 'assistant',
            content: result.content || null,
            tool_calls: result.toolCalls.map((call: ToolCall) => ({
                id: call.id,
                type: 'function',
                function: { name: call.name, arguments: call.arguments },
            })),
        });

        // Gemini: giliran model memakai parts MENTAH dari balasan (berisi
        // thoughtSignature). Membangun ulang parts akan menghilangkan tanda
        // tangan itu dan Gemini 3 menolak dengan 400.
        geminiContents.push({
            role: 'model',
            parts: result.geminiParts?.length
                ? result.geminiParts
                : result.toolCalls.map((call: ToolCall) => ({
                    functionCall: { name: call.name, args: parseArgs(call.arguments) },
                })),
        });
        const geminiResponses: any[] = [];

        for (const call of result.toolCalls) {
            const args = parseArgs(call.arguments);
            const output = await runToolSafely(call.name, args, ctx);

            steps.push({ tool: call.name, ok: output.ok, summary: output.summary });

            // Jejak audit — kegagalan pencatatan tidak boleh menggagalkan jawaban.
            try {
                await prisma.agentAction.create({
                    data: {
                        botId: input.botId,
                        chatLogId: input.chatLogId ?? null,
                        tool: call.name,
                        arguments: JSON.stringify(args).slice(0, 4000),
                        result: JSON.stringify(output.data).slice(0, 4000),
                        ok: output.ok,
                    },
                });
            } catch (error: any) {
                console.warn('[Agent] Gagal mencatat AgentAction:', error?.message || error);
            }

            const payload = { ok: output.ok, ...(output.data as any) };
            messages.push({
                role: 'tool',
                tool_call_id: call.id,
                content: JSON.stringify(payload),
            });
            geminiResponses.push({
                functionResponse: { name: call.name, response: payload },
            });
        }

        geminiContents.push({ role: 'user', parts: geminiResponses });
    }

    // Batas langkah tercapai: minta ringkasan akhir TANPA tool.
    try {
        const final = await chatWithTools({
            messages,
            tools: [],
            temperature: input.temperature,
            maxTokens: 2048,
            systemInstruction: input.systemPrompt,
            geminiContents,
        });
        return { reply: (final.content || '').trim(), steps, usedTools: true };
    } catch {
        return { reply: '', steps, usedTools: steps.length > 0 };
    }
};
