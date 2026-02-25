import type OpenAI from "openai";
import type { SubagentToolDef } from "../agents/subagent.js";

// ─── Jules API Tools ────────────────────────────────────
// REST client for Google's Jules autonomous coding agent.
// API Docs: https://jules.google.com/docs/api
// Base: https://jules.googleapis.com/v1alpha/
// Auth: X-Goog-Api-Key header

const BASE_URL = "https://jules.googleapis.com/v1alpha";

function getApiKey(): string {
    const key = process.env.JULES_API_KEY;
    if (!key) {
        throw new Error("JULES_API_KEY not configured in environment.");
    }
    return key;
}

async function julesRequest(
    method: "GET" | "POST" | "DELETE",
    path: string,
    body?: Record<string, unknown>
): Promise<string> {
    try {
        const apiKey = getApiKey();
        const url = `${BASE_URL}${path}`;

        const res = await fetch(url, {
            method,
            headers: {
                "X-Goog-Api-Key": apiKey,
                "Content-Type": "application/json",
            },
            body: body ? JSON.stringify(body) : undefined,
        });

        if (!res.ok) {
            const errText = await res.text();
            return JSON.stringify({
                error: `Jules API ${res.status}: ${errText.slice(0, 300)}`,
            });
        }

        const data = await res.json();
        return JSON.stringify(data, null, 2);
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return JSON.stringify({ error: `Jules request failed: ${msg}` });
    }
}

// ── Tool: jules_list_sources ────────────────────────────

const listSourcesDef: OpenAI.Chat.Completions.ChatCompletionTool = {
    type: "function",
    function: {
        name: "jules_list_sources",
        description:
            "List all GitHub repositories connected to Jules. Use this first to discover which repos are available for coding tasks.",
        parameters: {
            type: "object",
            properties: {},
        },
    },
};

async function handleListSources(): Promise<string> {
    return julesRequest("GET", "/sources");
}

// ── Tool: jules_create_session ──────────────────────────

const createSessionDef: OpenAI.Chat.Completions.ChatCompletionTool = {
    type: "function",
    function: {
        name: "jules_create_session",
        description:
            "Create a new Jules coding session. Jules will autonomously work on the task, make code changes, and optionally create a pull request. Use jules_list_sources first to get the correct source name.",
        parameters: {
            type: "object",
            properties: {
                prompt: {
                    type: "string",
                    description:
                        "Detailed task description for Jules. Be specific about what code changes to make, which files to modify, and expected outcomes.",
                },
                title: {
                    type: "string",
                    description: "Short title for this coding session (e.g., 'Fix login bug').",
                },
                source_name: {
                    type: "string",
                    description:
                        "The source name from jules_list_sources (e.g., 'sources/github/owner/repo').",
                },
                branch: {
                    type: "string",
                    description:
                        "Optional: the branch to work on. Defaults to the repo's default branch.",
                },
                auto_pr: {
                    type: "boolean",
                    description:
                        "If true, Jules will automatically create a Pull Request when done. Default: true.",
                },
                require_plan_approval: {
                    type: "boolean",
                    description:
                        "If true, Jules will create a plan first and wait for approval before executing. Default: false (fully autonomous).",
                },
            },
            required: ["prompt", "title", "source_name"],
        },
    },
};

async function handleCreateSession(input: Record<string, unknown>): Promise<string> {
    const body: Record<string, unknown> = {
        prompt: input.prompt,
        title: input.title,
        sourceContext: {
            source: input.source_name,
            ...(input.branch ? { branch: input.branch } : {}),
        },
        automationMode: input.auto_pr !== false ? "AUTO_CREATE_PR" : undefined,
        requirePlanApproval: input.require_plan_approval === true,
    };

    return julesRequest("POST", "/sessions", body);
}

// ── Tool: jules_get_session ─────────────────────────────

const getSessionDef: OpenAI.Chat.Completions.ChatCompletionTool = {
    type: "function",
    function: {
        name: "jules_get_session",
        description:
            "Get the current status and details of a Jules session. Use this to check if Jules has completed the task, view progress, or see the PR link.",
        parameters: {
            type: "object",
            properties: {
                session_name: {
                    type: "string",
                    description:
                        "The session name/ID (e.g., 'sessions/abc123') returned from jules_create_session.",
                },
            },
            required: ["session_name"],
        },
    },
};

async function handleGetSession(input: Record<string, unknown>): Promise<string> {
    const name = input.session_name as string;
    // Ensure path format
    const path = name.startsWith("/") ? name : `/${name}`;
    return julesRequest("GET", path);
}

// ── Tool: jules_send_message ────────────────────────────

const sendMessageDef: OpenAI.Chat.Completions.ChatCompletionTool = {
    type: "function",
    function: {
        name: "jules_send_message",
        description:
            "Send a follow-up message to an active Jules session. Use this to provide additional instructions, approve plans, or guide Jules during a session.",
        parameters: {
            type: "object",
            properties: {
                session_name: {
                    type: "string",
                    description:
                        "The session name/ID (e.g., 'sessions/abc123').",
                },
                message: {
                    type: "string",
                    description: "The message to send to Jules.",
                },
            },
            required: ["session_name", "message"],
        },
    },
};

async function handleSendMessage(input: Record<string, unknown>): Promise<string> {
    const name = input.session_name as string;
    const path = name.startsWith("/") ? name : `/${name}`;
    return julesRequest("POST", `${path}:sendMessage`, {
        message: { content: input.message },
    });
}

// ── Tool: jules_list_sessions ───────────────────────────

const listSessionsDef: OpenAI.Chat.Completions.ChatCompletionTool = {
    type: "function",
    function: {
        name: "jules_list_sessions",
        description:
            "List all Jules sessions (recent coding tasks). Shows session status, titles, and IDs.",
        parameters: {
            type: "object",
            properties: {},
        },
    },
};

async function handleListSessions(): Promise<string> {
    return julesRequest("GET", "/sessions");
}

// ── Tool: jules_delete_session ──────────────────────────

const deleteSessionDef: OpenAI.Chat.Completions.ChatCompletionTool = {
    type: "function",
    function: {
        name: "jules_delete_session",
        description: "Delete a completed or cancelled Jules session.",
        parameters: {
            type: "object",
            properties: {
                session_name: {
                    type: "string",
                    description: "The session name/ID to delete.",
                },
            },
            required: ["session_name"],
        },
    },
};

async function handleDeleteSession(input: Record<string, unknown>): Promise<string> {
    const name = input.session_name as string;
    const path = name.startsWith("/") ? name : `/${name}`;
    return julesRequest("DELETE", path);
}

// ── Export for Subagent ─────────────────────────────────

export const julesTools: SubagentToolDef[] = [
    { definition: listSourcesDef, handler: handleListSources },
    { definition: createSessionDef, handler: handleCreateSession },
    { definition: getSessionDef, handler: handleGetSession },
    { definition: sendMessageDef, handler: handleSendMessage },
    { definition: listSessionsDef, handler: handleListSessions },
    { definition: deleteSessionDef, handler: handleDeleteSession },
];

/** Returns true if Jules API key is configured */
export function isJulesConfigured(): boolean {
    return !!process.env.JULES_API_KEY;
}
