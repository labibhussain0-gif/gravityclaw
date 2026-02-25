import {
    getRecentMessages,
    getSessionTokenCount,
    saveMessage,
    getActiveSession,
    endSession,
    startSession,
    clearSessionMessages,
} from "./store.js";
import { runAgentLoop } from "../agent.js";

// ─── Context Pruner ─────────────────────────────────────
// Auto-summarizes older messages when approaching token limits.
// Prevents context overflow and reduces API costs.

const MAX_CONTEXT_TOKENS = 6000; // Leave headroom for system prompt + response
const PRUNE_THRESHOLD = 5000; // Start pruning when context exceeds this

/**
 * Get conversation history for a chat, pruning if necessary.
 * Returns messages ready for the LLM with relevant context.
 */
export function getContextMessages(
    chatId: number
): Array<{ role: string; content: string }> {
    const sessionId = getActiveSession(chatId);
    const tokenCount = getSessionTokenCount(sessionId);

    if (tokenCount > PRUNE_THRESHOLD) {
        console.log(`  ✂️ Context at ${tokenCount} tokens — pruning needed`);
    }

    // Get recent messages (already in chronological order)
    const messages = getRecentMessages(chatId, 50);

    // If still under limit, return all
    let totalTokens = 0;
    for (const m of messages) {
        totalTokens += Math.ceil(m.content.length / 4);
    }

    if (totalTokens <= MAX_CONTEXT_TOKENS) {
        return messages;
    }

    // Over limit — keep only the most recent messages that fit
    const kept: Array<{ role: string; content: string }> = [];
    let runningTokens = 0;

    for (let i = messages.length - 1; i >= 0; i--) {
        const msgTokens = Math.ceil(messages[i].content.length / 4);
        if (runningTokens + msgTokens > MAX_CONTEXT_TOKENS) break;
        kept.unshift(messages[i]);
        runningTokens += msgTokens;
    }

    console.log(
        `  ✂️ Pruned to ${kept.length}/${messages.length} messages (${runningTokens} tokens)`
    );

    return kept;
}

/**
 * Compact a conversation: summarize all messages, clear, start fresh.
 * Uses the LLM to generate the summary.
 */
export async function compactConversation(
    chatId: number
): Promise<string> {
    const messages = getRecentMessages(chatId, 100);

    if (messages.length === 0) {
        return "Nothing to compact — conversation is empty.";
    }

    // Build a summary prompt
    const transcript = messages
        .map((m) => `${m.role}: ${m.content}`)
        .join("\n")
        .slice(0, 8000); // Cap at ~2000 tokens

    const summaryResult = await runAgentLoop(
        `Summarize this conversation in 2-3 key bullet points. Be concise:\n\n${transcript}`,
        [],
        { onToken: () => { }, onStatus: () => { } },
        chatId
    );

    // End current session with summary, start fresh
    const sessionId = getActiveSession(chatId);
    endSession(sessionId, summaryResult.text);
    clearSessionMessages(chatId);
    startSession(chatId);

    return summaryResult.text;
}
