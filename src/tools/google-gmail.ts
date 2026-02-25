import { google } from "googleapis";
import type OpenAI from "openai";
import { getGoogleAuth } from "../services/google-auth.js";

// ─── Gmail Tools ────────────────────────────────────────

function getGmail() {
    const auth = getGoogleAuth();
    if (!auth) throw new Error("Google not configured. Run: node scripts/google-auth.mjs");
    return google.gmail({ version: "v1", auth });
}

// ── gmail_list_messages ─────────────────────────────────

export const listMessagesDefinition: OpenAI.Chat.Completions.ChatCompletionTool = {
    type: "function",
    function: {
        name: "gmail_list_messages",
        description:
            "List recent emails from Gmail inbox. Returns subject, sender, date, and snippet.",
        parameters: {
            type: "object",
            properties: {
                max_results: {
                    type: "number",
                    description: "Maximum number of messages (default: 10, max: 20).",
                },
                query: {
                    type: "string",
                    description:
                        "Gmail search query (e.g. 'is:unread', 'from:someone@gmail.com', 'subject:invoice'). Optional.",
                },
            },
        },
    },
};

export async function executeListMessages(input: {
    max_results?: number;
    query?: string;
}): Promise<string> {
    try {
        const gmail = getGmail();
        const maxResults = Math.min(input.max_results || 10, 20);

        const listRes = await gmail.users.messages.list({
            userId: "me",
            maxResults,
            q: input.query || undefined,
        });

        const messageIds = listRes.data.messages || [];
        if (messageIds.length === 0) {
            return JSON.stringify({ count: 0, messages: [], message: "No messages found." });
        }

        // Fetch headers for each message
        const messages = await Promise.all(
            messageIds.slice(0, maxResults).map(async (m) => {
                const msg = await gmail.users.messages.get({
                    userId: "me",
                    id: m.id!,
                    format: "metadata",
                    metadataHeaders: ["From", "Subject", "Date"],
                });

                const headers = msg.data.payload?.headers || [];
                const getHeader = (name: string) =>
                    headers.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value || "";

                return {
                    id: m.id,
                    from: getHeader("From"),
                    subject: getHeader("Subject"),
                    date: getHeader("Date"),
                    snippet: msg.data.snippet?.slice(0, 150),
                    unread: msg.data.labelIds?.includes("UNREAD") || false,
                };
            })
        );

        return JSON.stringify({ count: messages.length, messages }, null, 2);
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return JSON.stringify({ error: `Gmail list failed: ${msg}` });
    }
}

// ── gmail_read_message ──────────────────────────────────

export const readMessageDefinition: OpenAI.Chat.Completions.ChatCompletionTool = {
    type: "function",
    function: {
        name: "gmail_read_message",
        description:
            "Read the full content of a specific email by its ID. Returns subject, sender, body text, and attachments info.",
        parameters: {
            type: "object",
            properties: {
                message_id: {
                    type: "string",
                    description: "The Gmail message ID (from gmail_list_messages).",
                },
            },
            required: ["message_id"],
        },
    },
};

export async function executeReadMessage(input: { message_id: string }): Promise<string> {
    try {
        const gmail = getGmail();
        const msg = await gmail.users.messages.get({
            userId: "me",
            id: input.message_id,
            format: "full",
        });

        const headers = msg.data.payload?.headers || [];
        const getHeader = (name: string) =>
            headers.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value || "";

        // Extract body text
        let bodyText = "";
        const payload = msg.data.payload;

        if (payload?.body?.data) {
            bodyText = Buffer.from(payload.body.data, "base64url").toString("utf-8");
        } else if (payload?.parts) {
            // Look for text/plain part first, then text/html
            const textPart = payload.parts.find((p) => p.mimeType === "text/plain");
            const htmlPart = payload.parts.find((p) => p.mimeType === "text/html");
            const part = textPart || htmlPart;

            if (part?.body?.data) {
                bodyText = Buffer.from(part.body.data, "base64url").toString("utf-8");
            }

            // Check nested parts (multipart/alternative inside multipart/mixed)
            if (!bodyText) {
                for (const p of payload.parts) {
                    if (p.parts) {
                        const nested = p.parts.find((np) => np.mimeType === "text/plain");
                        if (nested?.body?.data) {
                            bodyText = Buffer.from(nested.body.data, "base64url").toString("utf-8");
                            break;
                        }
                    }
                }
            }
        }

        // Strip HTML tags for cleaner reading
        bodyText = bodyText.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

        const attachments = (payload?.parts || [])
            .filter((p) => p.filename && p.filename.length > 0)
            .map((p) => ({ filename: p.filename, mimeType: p.mimeType, size: p.body?.size }));

        return JSON.stringify({
            id: msg.data.id,
            from: getHeader("From"),
            to: getHeader("To"),
            subject: getHeader("Subject"),
            date: getHeader("Date"),
            body: bodyText.slice(0, 3000),
            attachments: attachments.length > 0 ? attachments : undefined,
        }, null, 2);
    } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        return JSON.stringify({ error: `Gmail read failed: ${errMsg}` });
    }
}

// ── gmail_send_message ──────────────────────────────────

export const sendMessageDefinition: OpenAI.Chat.Completions.ChatCompletionTool = {
    type: "function",
    function: {
        name: "gmail_send_message",
        description: "Send an email via Gmail.",
        parameters: {
            type: "object",
            properties: {
                to: { type: "string", description: "Recipient email address." },
                subject: { type: "string", description: "Email subject line." },
                body: { type: "string", description: "Email body text (plain text)." },
                cc: { type: "string", description: "CC email address (optional)." },
            },
            required: ["to", "subject", "body"],
        },
    },
};

export async function executeSendMessage(input: {
    to: string;
    subject: string;
    body: string;
    cc?: string;
}): Promise<string> {
    try {
        const gmail = getGmail();

        const headers = [
            `To: ${input.to}`,
            `Subject: ${input.subject}`,
            `Content-Type: text/plain; charset="UTF-8"`,
        ];
        if (input.cc) headers.push(`Cc: ${input.cc}`);

        const rawMessage = headers.join("\r\n") + "\r\n\r\n" + input.body;
        const encoded = Buffer.from(rawMessage)
            .toString("base64")
            .replace(/\+/g, "-")
            .replace(/\//g, "_")
            .replace(/=+$/, "");

        const res = await gmail.users.messages.send({
            userId: "me",
            requestBody: { raw: encoded },
        });

        return JSON.stringify({
            success: true,
            id: res.data.id,
            message: `Email sent to ${input.to}: "${input.subject}"`,
        });
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return JSON.stringify({ error: `Gmail send failed: ${msg}` });
    }
}

// ── gmail_search ────────────────────────────────────────

export const searchDefinition: OpenAI.Chat.Completions.ChatCompletionTool = {
    type: "function",
    function: {
        name: "gmail_search",
        description:
            "Search emails using Gmail query syntax. Returns matching messages with snippets.",
        parameters: {
            type: "object",
            properties: {
                query: {
                    type: "string",
                    description:
                        "Gmail search query. Examples: 'from:boss@company.com', 'subject:meeting after:2025/01/01', 'has:attachment filename:pdf'.",
                },
                max_results: { type: "number", description: "Max results (default: 10)." },
            },
            required: ["query"],
        },
    },
};

export async function executeSearch(input: {
    query: string;
    max_results?: number;
}): Promise<string> {
    return executeListMessages({ query: input.query, max_results: input.max_results });
}

// ── Exports ─────────────────────────────────────────────

export const definitions = [
    listMessagesDefinition,
    readMessageDefinition,
    sendMessageDefinition,
    searchDefinition,
];
