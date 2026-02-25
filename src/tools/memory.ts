import type OpenAI from "openai";
import {
    addMemory,
    searchMemories,
    deleteMemory,
    getTopMemories,
} from "../memory/store.js";

// ─── Tool: remember / recall / forget ───────────────────
// Lets the LLM store and retrieve long-term memories.

export const definitions: OpenAI.Chat.Completions.ChatCompletionTool[] = [
    {
        type: "function",
        function: {
            name: "remember",
            description:
                "Store a fact, preference, or important information about the user for future reference. Use this proactively when you learn something worth remembering.",
            parameters: {
                type: "object",
                properties: {
                    content: {
                        type: "string",
                        description: "The information to remember.",
                    },
                    category: {
                        type: "string",
                        enum: ["fact", "preference", "task", "person", "project"],
                        description: "Category of the memory.",
                    },
                    importance: {
                        type: "number",
                        description: "Importance score from 0.0 to 1.0. Higher = more important.",
                    },
                },
                required: ["content"],
            },
        },
    },
    {
        type: "function",
        function: {
            name: "recall",
            description:
                "Search your memories for information about the user. Use this when you need context about past conversations, preferences, or facts.",
            parameters: {
                type: "object",
                properties: {
                    query: {
                        type: "string",
                        description: "What to search for in memory.",
                    },
                },
                required: ["query"],
            },
        },
    },
    {
        type: "function",
        function: {
            name: "forget",
            description:
                "Delete a specific memory by ID. Only use when the user explicitly asks you to forget something.",
            parameters: {
                type: "object",
                properties: {
                    memory_id: {
                        type: "number",
                        description: "The ID of the memory to delete.",
                    },
                },
                required: ["memory_id"],
            },
        },
    },
];

export function executeRemember(
    input: { content: string; category?: string; importance?: number },
    chatId: number
): string {
    const id = addMemory(
        chatId,
        input.content,
        input.category || "fact",
        input.importance ?? 0.5
    );
    return JSON.stringify({ stored: true, id, content: input.content });
}

export function executeRecall(
    input: { query: string },
    chatId: number
): string {
    const results = searchMemories(chatId, input.query, 10);

    if (results.length === 0) {
        // Fallback: return top memories by importance
        const top = getTopMemories(chatId, 5);
        if (top.length === 0) {
            return JSON.stringify({ memories: [], note: "No memories stored yet." });
        }
        return JSON.stringify({
            memories: top.map((m) => ({
                id: m.id,
                category: m.category,
                content: m.content,
                importance: m.importance,
            })),
            note: "No exact match found. Showing top memories by importance.",
        });
    }

    return JSON.stringify({
        memories: results.map((m) => ({
            id: m.id,
            category: m.category,
            content: m.content,
            importance: m.importance,
        })),
    });
}

export function executeForget(input: { memory_id: number }): string {
    deleteMemory(input.memory_id);
    return JSON.stringify({ deleted: true, id: input.memory_id });
}
