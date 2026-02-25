import { getUsageStats, getMemoryCount, getActiveSession, endSession, startSession } from "../memory/store.js";
import { compactConversation } from "../memory/pruner.js";
import { config, features } from "../config.js";

// ─── Slash Commands ─────────────────────────────────────
// Parsed before sending to LLM. Return null if not a command.

export interface CommandResult {
    text: string;
    skipLLM: boolean; // If true, don't send to agent loop
}

const commands = new Map<string, (chatId: number, args: string) => Promise<CommandResult> | CommandResult>();

// ── /status — show bot status ──
commands.set("status", (chatId) => {
    const stats = getUsageStats(chatId);
    const services = [
        features.speech ? "✅ Speech" : "⬜ Speech",
        features.translator ? "✅ Translator" : "⬜ Translator",
        features.language ? "✅ Language" : "⬜ Language",
        features.vision ? "✅ Vision" : "⬜ Vision",
    ].join("\n");

    return {
        text: `🪐 *Gravity Claw v0.3.0*

⚡ Fast: \`${config.fastModel}\`
🧠 Deep: \`${config.deepModel}\`

📊 *Your Stats:*
💾 Memories: ${stats.memories}
💬 Messages: ${stats.messages}
📁 Sessions: ${stats.sessions}

🔌 *Services:*
${services}`,
        skipLLM: true,
    };
});

// ── /new — start a new conversation session ──
commands.set("new", (chatId) => {
    const sessionId = getActiveSession(chatId);
    endSession(sessionId, "User started new session");
    startSession(chatId);
    return {
        text: "🆕 Started a new conversation session. Previous context has been saved.",
        skipLLM: true,
    };
});

// ── /compact — summarize and compress conversation ──
commands.set("compact", async (chatId) => {
    const summary = await compactConversation(chatId);
    return {
        text: `✂️ *Conversation compacted.*\n\n📝 Summary:\n${summary}`,
        skipLLM: true,
    };
});

// ── /model — show or switch model info ──
commands.set("model", () => {
    return {
        text: `⚡ *Fast model:* \`${config.fastModel}\`
🧠 *Deep model:* \`${config.deepModel}\`

The fast model handles everything first. If a task is complex, it escalates to the deep model automatically.`,
        skipLLM: true,
    };
});

// ── /usage — show memory usage stats ──
commands.set("usage", (chatId) => {
    const stats = getUsageStats(chatId);
    const memoryCount = getMemoryCount(chatId);

    return {
        text: `📊 *Usage Stats*

💬 Messages this session: ${stats.messages}
💾 Long-term memories: ${memoryCount}
📁 Total sessions: ${stats.sessions}`,
        skipLLM: true,
    };
});

// ── /voice — handled by bot.ts directly ──

// ── /help — list available commands ──
commands.set("help", () => {
    return {
        text: `🪐 *Gravity Claw Commands*

/status — Bot status & stats
/new — Start fresh conversation
/compact — Summarize & compress history
/model — Show active models
/usage — Memory & usage stats
/voice — Toggle voice replies
/help — This message`,
        skipLLM: true,
    };
});

/**
 * Try to handle a slash command. Returns null if not a command.
 */
export async function handleCommand(
    text: string,
    chatId: number
): Promise<CommandResult | null> {
    if (!text.startsWith("/")) return null;

    const parts = text.slice(1).split(/\s+/);
    const cmd = parts[0].toLowerCase();
    const args = parts.slice(1).join(" ");

    const handler = commands.get(cmd);
    if (!handler) return null;

    return await handler(chatId, args);
}
