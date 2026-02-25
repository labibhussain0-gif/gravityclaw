import type OpenAI from "openai";

// ─── Tool: think_deeper ─────────────────────────────────
// Routing tool — only available to the fast model.
// When called, the agent loop escalates the conversation to Kimi K 2.5.

export const definition: OpenAI.Chat.Completions.ChatCompletionTool = {
    type: "function",
    function: {
        name: "think_deeper",
        description: `Escalate to the deep reasoning model (Kimi K 2.5) when the task is beyond quick answering. Use this for:
- Complex analysis, multi-step reasoning, or nuanced explanations
- Code generation, debugging, or architecture design
- Math, logic puzzles, or scientific questions
- Creative writing or long-form content
Do NOT use for: simple facts, time, greetings, quick lookups, or anything you can answer in a few sentences.`,
        parameters: {
            type: "object",
            properties: {
                reason: {
                    type: "string",
                    description: "Brief reason why this needs deeper thinking (1 sentence).",
                },
            },
            required: ["reason"],
        },
    },
};

// This tool is never "executed" — the agent loop intercepts the call
// and switches to the deep model instead.
