import OpenAI from "openai";
import { config } from "../config.js";
import { getDb } from "../memory/db.js";

// ─── Subagent Base Class ────────────────────────────────
// Every subagent extends this. It provides:
//   - Its own agentic tool loop (independent from the main agent)
//   - Exclusive tool set (separate from the hub's tools)
//   - Performance history recall (learns from past feedback)
//   - Structured result format

export interface SubagentResult {
    success: boolean;
    output: string;
    toolsUsed: string[];
    iterations: number;
}

export interface SubagentToolDef {
    definition: OpenAI.Chat.Completions.ChatCompletionTool;
    handler: (input: Record<string, unknown>) => Promise<string>;
}

interface FeedbackRow {
    task: string;
    success: number;
    feedback: string;
    created_at: string;
}

export abstract class Subagent {
    readonly id: string;
    readonly name: string;
    readonly description: string;
    protected readonly systemPrompt: string;
    protected readonly tools: SubagentToolDef[];
    protected readonly maxIterations: number;

    private client: OpenAI;

    constructor(opts: {
        id: string;
        name: string;
        description: string;
        systemPrompt: string;
        tools: SubagentToolDef[];
        maxIterations?: number;
    }) {
        this.id = opts.id;
        this.name = opts.name;
        this.description = opts.description;
        this.systemPrompt = opts.systemPrompt;
        this.tools = opts.tools;
        this.maxIterations = opts.maxIterations ?? 8;

        // Subagents use the same fast model client as the hub
        this.client = new OpenAI({
            baseURL: config.fastEndpoint,
            apiKey: config.fastApiKey,
        });
    }

    // ── Performance History ─────────────────────────────

    /** Load past feedback from SQLite and format for injection into system prompt */
    getPerformanceHistory(limit: number = 5): string {
        try {
            const db = getDb();
            const rows = db.prepare(
                `SELECT task, success, feedback, created_at
                 FROM agent_feedback
                 WHERE agent_id = ?
                 ORDER BY created_at DESC
                 LIMIT ?`
            ).all(this.id, limit) as FeedbackRow[];

            if (rows.length === 0) return "";

            const lines = rows.map((r) => {
                const status = r.success ? "✅" : "❌";
                return `${status} Task: "${r.task.slice(0, 80)}" → ${r.feedback}`;
            });

            return `\n--- Past Performance Reviews ---\nLearn from these:\n${lines.join("\n")}`;
        } catch {
            return ""; // DB not ready
        }
    }

    /** Save a performance review from the Hub */
    saveFeedback(task: string, success: boolean, feedback: string): void {
        try {
            const db = getDb();
            db.prepare(
                `INSERT INTO agent_feedback (agent_id, task, success, feedback)
                 VALUES (?, ?, ?, ?)`
            ).run(this.id, task, success ? 1 : 0, feedback);
        } catch (err) {
            console.error(`  ⚠️ Failed to save feedback for ${this.id}:`, err);
        }
    }

    // ── Agentic Loop ────────────────────────────────────

    /** Execute a task using this subagent's own tool loop */
    async execute(task: string, context?: string): Promise<SubagentResult> {
        const performanceHistory = this.getPerformanceHistory();

        const systemWithHistory = context
            ? `${this.systemPrompt}${performanceHistory}\n\n--- Context ---\n${context}`
            : `${this.systemPrompt}${performanceHistory}`;

        const toolDefs = this.tools.map((t) => t.definition);
        const handlerMap = new Map(
            this.tools.map((t) => [t.definition.function.name, t.handler])
        );

        type ChatMessage = OpenAI.Chat.Completions.ChatCompletionMessageParam;

        const messages: ChatMessage[] = [
            { role: "system", content: systemWithHistory },
            { role: "user", content: task },
        ];

        const toolsUsed: string[] = [];
        let iterations = 0;

        while (iterations < this.maxIterations) {
            iterations++;

            try {
                const response = await this.client.chat.completions.create({
                    model: config.fastModel,
                    max_tokens: 4096,
                    tools: toolDefs.length > 0 ? toolDefs : undefined,
                    messages,
                });

                const choice = response.choices[0];
                if (!choice) {
                    return { success: false, output: "No response from model", toolsUsed, iterations };
                }

                const message = choice.message;

                // No tool calls → return text response
                if (!message.tool_calls || message.tool_calls.length === 0) {
                    return {
                        success: true,
                        output: message.content || "(No output)",
                        toolsUsed,
                        iterations,
                    };
                }

                // Process tool calls
                messages.push({
                    role: "assistant",
                    content: message.content || null,
                    tool_calls: message.tool_calls,
                });

                for (const tc of message.tool_calls) {
                    const handler = handlerMap.get(tc.function.name);
                    toolsUsed.push(tc.function.name);

                    let result: string;
                    if (!handler) {
                        result = JSON.stringify({ error: `Unknown tool: ${tc.function.name}` });
                    } else {
                        try {
                            const args = JSON.parse(tc.function.arguments || "{}");
                            result = await handler(args);
                        } catch (err) {
                            const msg = err instanceof Error ? err.message : String(err);
                            result = JSON.stringify({ error: `Tool failed: ${msg}` });
                        }
                    }

                    console.log(`     🔧 [${this.name}] ${tc.function.name} → ${result.slice(0, 100)}${result.length > 100 ? "…" : ""}`);

                    messages.push({
                        role: "tool",
                        tool_call_id: tc.id,
                        content: result,
                    });
                }

                // Loop back — model processes tool results
            } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                return { success: false, output: `Agent error: ${msg}`, toolsUsed, iterations };
            }
        }

        return {
            success: false,
            output: `Hit max iterations (${this.maxIterations}). Partial work may have been done.`,
            toolsUsed,
            iterations,
        };
    }
}
