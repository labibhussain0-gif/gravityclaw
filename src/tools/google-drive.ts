import { google } from "googleapis";
import type OpenAI from "openai";
import { getGoogleAuth } from "../services/google-auth.js";
import { Readable } from "node:stream";

// ─── Google Drive Tools ─────────────────────────────────

function getDrive() {
    const auth = getGoogleAuth();
    if (!auth) throw new Error("Google not configured. Run: node scripts/google-auth.mjs");
    return google.drive({ version: "v3", auth });
}

// ── drive_list_files ────────────────────────────────────

export const listFilesDefinition: OpenAI.Chat.Completions.ChatCompletionTool = {
    type: "function",
    function: {
        name: "drive_list_files",
        description:
            "List files and folders from Google Drive. Returns name, type, size, and last modified date.",
        parameters: {
            type: "object",
            properties: {
                max_results: {
                    type: "number",
                    description: "Maximum number of files to return (default: 15).",
                },
                query: {
                    type: "string",
                    description:
                        "Optional Drive query filter (e.g. \"mimeType='application/pdf'\", \"name contains 'report'\").",
                },
                folder_id: {
                    type: "string",
                    description: "Folder ID to list contents of. Default: root.",
                },
            },
        },
    },
};

export async function executeListFiles(input: {
    max_results?: number;
    query?: string;
    folder_id?: string;
}): Promise<string> {
    try {
        const drive = getDrive();
        let q = input.query || "";

        if (input.folder_id) {
            q = q ? `${q} and '${input.folder_id}' in parents` : `'${input.folder_id}' in parents`;
        }

        // Exclude trashed files
        q = q ? `${q} and trashed = false` : "trashed = false";

        const res = await drive.files.list({
            pageSize: input.max_results || 15,
            q,
            fields: "files(id, name, mimeType, size, modifiedTime, webViewLink)",
            orderBy: "modifiedTime desc",
        });

        const files = (res.data.files || []).map((f) => ({
            id: f.id,
            name: f.name,
            type: f.mimeType?.includes("folder") ? "folder" : f.mimeType,
            size: f.size ? `${Math.round(Number(f.size) / 1024)}KB` : undefined,
            modified: f.modifiedTime,
            link: f.webViewLink,
        }));

        return JSON.stringify({ count: files.length, files }, null, 2);
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return JSON.stringify({ error: `Drive list failed: ${msg}` });
    }
}

// ── drive_read_file ─────────────────────────────────────

export const readFileDefinition: OpenAI.Chat.Completions.ChatCompletionTool = {
    type: "function",
    function: {
        name: "drive_read_file",
        description:
            "Read the text content of a file from Google Drive. Works with Google Docs (exported as text), text files, and other text-based formats.",
        parameters: {
            type: "object",
            properties: {
                file_id: {
                    type: "string",
                    description: "The file ID (from drive_list_files).",
                },
            },
            required: ["file_id"],
        },
    },
};

export async function executeReadFile(input: { file_id: string }): Promise<string> {
    try {
        const drive = getDrive();

        // First get file metadata to check type
        const meta = await drive.files.get({
            fileId: input.file_id,
            fields: "name, mimeType",
        });

        const mimeType = meta.data.mimeType || "";
        let content: string;

        if (mimeType.startsWith("application/vnd.google-apps")) {
            // Google Docs/Sheets/Slides — export as plain text
            const exportMime = mimeType.includes("spreadsheet")
                ? "text/csv"
                : "text/plain";

            const res = await drive.files.export({
                fileId: input.file_id,
                mimeType: exportMime,
            });

            content = typeof res.data === "string" ? res.data : JSON.stringify(res.data);
        } else {
            // Regular file — download content
            const res = await drive.files.get(
                { fileId: input.file_id, alt: "media" },
                { responseType: "text" }
            );
            content = typeof res.data === "string" ? res.data : JSON.stringify(res.data);
        }

        return JSON.stringify({
            name: meta.data.name,
            mimeType,
            content: content.slice(0, 5000),
            truncated: content.length > 5000,
        }, null, 2);
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return JSON.stringify({ error: `Drive read failed: ${msg}` });
    }
}

// ── drive_create_file ───────────────────────────────────

export const createFileDefinition: OpenAI.Chat.Completions.ChatCompletionTool = {
    type: "function",
    function: {
        name: "drive_create_file",
        description:
            "Create a new text file on Google Drive. Can create plain text files or Google Docs.",
        parameters: {
            type: "object",
            properties: {
                name: { type: "string", description: "File name (e.g. 'report.txt')." },
                content: { type: "string", description: "Text content of the file." },
                mime_type: {
                    type: "string",
                    description:
                        "MIME type. Use 'text/plain' for txt, 'application/vnd.google-apps.document' for Google Doc. Default: text/plain.",
                },
                folder_id: {
                    type: "string",
                    description: "Parent folder ID. Default: root.",
                },
            },
            required: ["name", "content"],
        },
    },
};

export async function executeCreateFile(input: {
    name: string;
    content: string;
    mime_type?: string;
    folder_id?: string;
}): Promise<string> {
    try {
        const drive = getDrive();
        const mimeType = input.mime_type || "text/plain";
        const parents = input.folder_id ? [input.folder_id] : undefined;

        const res = await drive.files.create({
            requestBody: {
                name: input.name,
                mimeType,
                parents,
            },
            media: {
                mimeType: "text/plain",
                body: Readable.from([input.content]),
            },
            fields: "id, name, webViewLink",
        });

        return JSON.stringify({
            success: true,
            id: res.data.id,
            name: res.data.name,
            link: res.data.webViewLink,
            message: `Created file: "${res.data.name}"`,
        });
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return JSON.stringify({ error: `Drive create failed: ${msg}` });
    }
}

// ── drive_search ────────────────────────────────────────

export const searchDefinition: OpenAI.Chat.Completions.ChatCompletionTool = {
    type: "function",
    function: {
        name: "drive_search",
        description:
            "Search Google Drive files by name or content. Returns matching files.",
        parameters: {
            type: "object",
            properties: {
                query: {
                    type: "string",
                    description:
                        "Search term. Will search file names and content.",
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
    const driveQuery = `fullText contains '${input.query.replace(/'/g, "\\'")}' and trashed = false`;
    return executeListFiles({ query: driveQuery, max_results: input.max_results });
}

// ── Exports ─────────────────────────────────────────────

export const definitions = [
    listFilesDefinition,
    readFileDefinition,
    createFileDefinition,
    searchDefinition,
];
