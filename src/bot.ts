import { Bot, InputFile } from "grammy";
import type OpenAI from "openai";
import { config, features } from "./config.js";
import { runAgentLoop } from "./agent.js";
import { storePhoto } from "./tools/index.js";
import { transcribe, synthesize } from "./services/speech.js";
import { handleCommand } from "./commands/index.js";
import {
    saveMessage,
    getActiveSession,
    getRecentMessages,
} from "./memory/store.js";
import { getContextMessages } from "./memory/pruner.js";

// ─── Telegram Bot ───────────────────────────────────────

type ChatMessage = OpenAI.Chat.Completions.ChatCompletionMessageParam;

const voiceReplyEnabled = new Set<number>();
const EDIT_INTERVAL_MS = 1000;

export function createBot(): Bot {
    const bot = new Bot(config.telegramBotToken);

    // ── Security middleware ──
    bot.use(async (ctx, next) => {
        const userId = ctx.from?.id;
        if (!userId || !config.allowedUserIds.has(userId)) return;
        await next();
    });

    // ── /voice command ──
    bot.command("voice", async (ctx) => {
        const chatId = ctx.chat.id;
        if (voiceReplyEnabled.has(chatId)) {
            voiceReplyEnabled.delete(chatId);
            await ctx.reply("🔇 Voice replies disabled.");
        } else {
            if (!features.speech) {
                await ctx.reply("⚠️ Azure Speech not configured.");
                return;
            }
            voiceReplyEnabled.add(chatId);
            await ctx.reply("🔊 Voice replies enabled.");
        }
    });

    // ── Handle voice messages ──
    bot.on("message:voice", async (ctx) => {
        if (!features.speech) {
            await ctx.reply("⚠️ Voice not available.");
            return;
        }

        const chatId = ctx.chat.id;
        await ctx.replyWithChatAction("typing");

        try {
            const file = await ctx.getFile();
            const fileUrl = `https://api.telegram.org/file/bot${config.telegramBotToken}/${file.file_path}`;
            const response = await fetch(fileUrl);
            const audioBuffer = Buffer.from(await response.arrayBuffer());

            console.log(`🎤 Voice from ${ctx.from!.first_name} (${audioBuffer.length} bytes)`);
            const transcription = await transcribe(audioBuffer);
            console.log(`📝 Transcribed: ${transcription}`);

            // Process through agent with memory context
            const history = getContextMessages(chatId);
            const typingInterval = startTyping(ctx);
            const result = await runAgentLoop(transcription, history as ChatMessage[], { onToken: () => { }, onStatus: () => { } }, chatId);
            clearInterval(typingInterval);

            // Show: "🎤 What I heard:" + response
            const fullResponse = `🎤 *What I heard:* ${transcription}\n\n${result.text}`;
            await safeReply(ctx, fullResponse);

            // Voice reply if enabled
            if (voiceReplyEnabled.has(chatId) && result.text.length < 2000) {
                try {
                    const audioOut = await synthesize(result.text);
                    await ctx.replyWithVoice(new InputFile(audioOut, "response.ogg"));
                } catch (err) {
                    console.error(`TTS error: ${err instanceof Error ? err.message : err}`);
                }
            }

            // Persist to memory
            persistMessages(chatId, transcription, result.text);
            logResponse(ctx, result);

        } catch (err) {
            console.error(`❌ Voice error: ${err instanceof Error ? err.message : err}`);
            await ctx.reply("⚠️ Failed to process voice message.");
        }
    });

    // ── Handle photos ──
    bot.on("message:photo", async (ctx) => {
        const chatId = ctx.chat.id;
        await ctx.replyWithChatAction("typing");

        try {
            const photos = ctx.message.photo;
            const largest = photos[photos.length - 1];
            const file = await ctx.getFile();
            const fileUrl = `https://api.telegram.org/file/bot${config.telegramBotToken}/${file.file_path}`;
            const response = await fetch(fileUrl);
            const photoBuffer = Buffer.from(await response.arrayBuffer());

            storePhoto(chatId, photoBuffer);
            console.log(`📸 Photo from ${ctx.from!.first_name} (${largest.width}x${largest.height})`);

            const caption = ctx.message.caption || "I sent you a photo. What do you see?";
            const history = getContextMessages(chatId);
            const typingInterval = startTyping(ctx);
            const result = await runAgentLoop(caption, history as ChatMessage[], { onToken: () => { }, onStatus: () => { } }, chatId);
            clearInterval(typingInterval);

            await safeReply(ctx, result.text);
            persistMessages(chatId, `[Photo] ${caption}`, result.text);

        } catch (err) {
            console.error(`❌ Photo error: ${err instanceof Error ? err.message : err}`);
            await ctx.reply("⚠️ Failed to process photo.");
        }
    });

    // ── Handle text messages ──
    bot.on("message:text", async (ctx) => {
        const chatId = ctx.chat.id;
        const text = ctx.message.text;

        // Check slash commands first
        const cmdResult = await handleCommand(text, chatId);
        if (cmdResult) {
            await safeReply(ctx, cmdResult.text);
            return;
        }

        console.log(`📨 ${ctx.from!.first_name}: ${text}`);

        try {
            // Typing indicator
            const typingInterval = startTyping(ctx);

            // Get memory-pruned context
            const history = getContextMessages(chatId);

            // Streaming state
            let accumulatedText = "";
            let sentMessageId: number | null = null;
            let lastFlushedText = "";
            let flushing = false;

            const flushToTelegram = async (final: boolean) => {
                if (flushing) return;
                const displayText = final ? accumulatedText : accumulatedText + " ▍";
                if (!displayText.trim() || displayText === lastFlushedText) return;
                flushing = true;
                try {
                    if (!sentMessageId) {
                        const sent = await ctx.reply(displayText);
                        sentMessageId = sent.message_id;
                    } else {
                        await ctx.api.editMessageText(chatId, sentMessageId, displayText);
                    }
                    lastFlushedText = displayText;
                } catch { /* rate limit / unchanged */ }
                finally { flushing = false; }
            };

            const flushInterval = setInterval(() => {
                if (accumulatedText && accumulatedText + " ▍" !== lastFlushedText) {
                    flushToTelegram(false);
                }
            }, EDIT_INTERVAL_MS);

            const result = await runAgentLoop(
                text,
                history as ChatMessage[],
                {
                    onToken: (token) => { accumulatedText += token; },
                    onStatus: (status) => {
                        if (status === "🧠" && sentMessageId) {
                            accumulatedText = "";
                            lastFlushedText = "";
                            ctx.api.editMessageText(chatId, sentMessageId, "🧠 Thinking deeply…").catch(() => { });
                        }
                    },
                },
                chatId
            );

            clearInterval(flushInterval);
            clearInterval(typingInterval);

            // Wait for any in-flight flush
            while (flushing) await new Promise((r) => setTimeout(r, 50));

            // Final edit
            accumulatedText = result.text;
            if (sentMessageId) {
                try {
                    await ctx.api.editMessageText(chatId, sentMessageId, accumulatedText, { parse_mode: "Markdown" });
                } catch {
                    try { await ctx.api.editMessageText(chatId, sentMessageId, accumulatedText); } catch { /* ok */ }
                }
            } else {
                await safeReply(ctx, accumulatedText || "(No response)");
            }

            // Voice reply
            if (voiceReplyEnabled.has(chatId) && features.speech && result.text.length < 2000) {
                try {
                    const audioOut = await synthesize(result.text);
                    await ctx.replyWithVoice(new InputFile(audioOut, "response.ogg"));
                } catch (err) {
                    console.error(`TTS error: ${err instanceof Error ? err.message : err}`);
                }
            }

            persistMessages(chatId, text, result.text);
            logResponse(ctx, result);

        } catch (err) {
            console.error(`❌ Error: ${err instanceof Error ? err.message : err}`);
            await ctx.reply("⚠️ Something went wrong. Check console.");
        }
    });

    return bot;
}

// ─── Helpers ────────────────────────────────────────────

/** Send typing indicator every 4 seconds */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function startTyping(ctx: any): ReturnType<typeof setInterval> {
    ctx.replyWithChatAction("typing").catch(() => { });
    return setInterval(() => {
        ctx.replyWithChatAction("typing").catch(() => { });
    }, 4000);
}

/** Reply with Markdown fallback */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function safeReply(ctx: any, text: string) {
    try {
        await ctx.reply(text, { parse_mode: "Markdown" });
    } catch {
        await ctx.reply(text);
    }
}

/** Persist user + assistant messages to SQLite */
function persistMessages(chatId: number, userMsg: string, assistantMsg: string) {
    const sessionId = getActiveSession(chatId);
    saveMessage(sessionId, chatId, "user", userMsg);
    saveMessage(sessionId, chatId, "assistant", assistantMsg);
}

/** Log response to console */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function logResponse(ctx: any, result: { text: string; model: string }) {
    const tag = result.model === "deep" ? "🧠 deep" : "⚡ fast";
    console.log(`📤 [${tag}] ${result.text.slice(0, 100)}${result.text.length > 100 ? "…" : ""}`);
}
