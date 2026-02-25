import { createClient, type SanityClient } from "@sanity/client";
import type OpenAI from "openai";
import type { SubagentToolDef } from "../agents/subagent.js";

// ─── Sanity CMS Tools ───────────────────────────────────
// Exclusive tools for the Sanity SEO Writer subagent.
// Uses @sanity/client to interact with the Sanity Content Lake.

let client: SanityClient | null = null;

function getClient(): SanityClient {
    if (client) return client;

    const projectId = process.env.SANITY_PROJECT_ID;
    const dataset = process.env.SANITY_DATASET || "production";
    const token = process.env.SANITY_API_TOKEN;

    if (!projectId || !token) {
        throw new Error(
            "Sanity not configured. Set SANITY_PROJECT_ID and SANITY_API_TOKEN."
        );
    }

    client = createClient({
        projectId,
        dataset,
        token,
        apiVersion: "2024-01-01",
        useCdn: false, // Need real-time data for writes
    });

    return client;
}

// ── Tool: sanity_query ──────────────────────────────────

const queryDefinition: OpenAI.Chat.Completions.ChatCompletionTool = {
    type: "function",
    function: {
        name: "sanity_query",
        description:
            "Execute a GROQ query against the Sanity Content Lake. Use this to read documents, search content, or explore the dataset. GROQ is Sanity's query language (like SQL for JSON documents).",
        parameters: {
            type: "object",
            properties: {
                query: {
                    type: "string",
                    description:
                        'The GROQ query string. Examples: \'*[_type == "post"]{title, slug}\' or \'count(*[_type == "post"])\'',
                },
                params: {
                    type: "object",
                    description: "Optional query parameters for parameterized GROQ queries.",
                },
            },
            required: ["query"],
        },
    },
};

async function handleQuery(input: Record<string, unknown>): Promise<string> {
    try {
        const c = getClient();
        const query = input.query as string;
        const params = (input.params as Record<string, unknown>) || {};
        const result = await c.fetch(query, params);
        return JSON.stringify(result, null, 2);
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return JSON.stringify({ error: `GROQ query failed: ${msg}` });
    }
}

// ── Tool: sanity_create_document ────────────────────────

const createDocDefinition: OpenAI.Chat.Completions.ChatCompletionTool = {
    type: "function",
    function: {
        name: "sanity_create_document",
        description:
            "Create a new document in the Sanity dataset. You must specify _type and any required fields based on the schema.",
        parameters: {
            type: "object",
            properties: {
                document: {
                    type: "object",
                    description:
                        'The document object. Must include "_type" (e.g., "post", "article"). Include all required schema fields.',
                },
            },
            required: ["document"],
        },
    },
};

async function handleCreateDocument(input: Record<string, unknown>): Promise<string> {
    try {
        const c = getClient();
        const doc = input.document as Record<string, unknown>;

        if (!doc._type) {
            return JSON.stringify({ error: "Document must include _type field." });
        }

        const result = await c.create(doc as { _type: string;[key: string]: unknown });
        return JSON.stringify({
            success: true,
            id: result._id,
            type: result._type,
            message: `Created ${result._type} document: ${result._id}`,
        });
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return JSON.stringify({ error: `Create failed: ${msg}` });
    }
}

// ── Tool: sanity_update_document ────────────────────────

const updateDocDefinition: OpenAI.Chat.Completions.ChatCompletionTool = {
    type: "function",
    function: {
        name: "sanity_update_document",
        description:
            "Update (patch) an existing Sanity document by ID. Use 'set' to set field values, 'unset' to remove fields.",
        parameters: {
            type: "object",
            properties: {
                document_id: {
                    type: "string",
                    description: "The _id of the document to update.",
                },
                set: {
                    type: "object",
                    description: "Fields to set/update (key-value pairs).",
                },
                unset: {
                    type: "array",
                    items: { type: "string" },
                    description: "Field names to remove from the document.",
                },
            },
            required: ["document_id"],
        },
    },
};

async function handleUpdateDocument(input: Record<string, unknown>): Promise<string> {
    try {
        const c = getClient();
        const docId = input.document_id as string;
        const setFields = input.set as Record<string, unknown> | undefined;
        const unsetFields = input.unset as string[] | undefined;

        if (!docId) {
            return JSON.stringify({ error: "document_id is required." });
        }

        let patch = c.patch(docId);
        if (setFields && Object.keys(setFields).length > 0) {
            patch = patch.set(setFields);
        }
        if (unsetFields && unsetFields.length > 0) {
            patch = patch.unset(unsetFields);
        }

        const result = await patch.commit();
        return JSON.stringify({
            success: true,
            id: result._id,
            message: `Updated document: ${result._id}`,
        });
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return JSON.stringify({ error: `Update failed: ${msg}` });
    }
}

// ── Tool: sanity_fetch_schema ───────────────────────────

const fetchSchemaDefinition: OpenAI.Chat.Completions.ChatCompletionTool = {
    type: "function",
    function: {
        name: "sanity_fetch_schema",
        description:
            "Introspect the Sanity dataset to discover document types and their field structures. Returns all document types with sample documents showing their field shapes.",
        parameters: {
            type: "object",
            properties: {
                type_name: {
                    type: "string",
                    description:
                        "Optional: fetch details for a specific document type. If omitted, lists all types.",
                },
            },
        },
    },
};

async function handleFetchSchema(input: Record<string, unknown>): Promise<string> {
    try {
        const c = getClient();
        const typeName = input.type_name as string | undefined;

        if (typeName) {
            // Fetch a sample document of this type to show field structure
            const sample = await c.fetch(
                `*[_type == $type][0]`,
                { type: typeName }
            );

            if (!sample) {
                return JSON.stringify({
                    type: typeName,
                    message: "No documents found of this type.",
                });
            }

            return JSON.stringify({
                type: typeName,
                fields: Object.keys(sample),
                sample,
            }, null, 2);
        }

        // List all document types with counts
        const types = await c.fetch(
            `array::unique(*[]._type)`
        );

        return JSON.stringify({ documentTypes: types }, null, 2);
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return JSON.stringify({ error: `Schema fetch failed: ${msg}` });
    }
}

// ── Export for Subagent ─────────────────────────────────

export const sanityTools: SubagentToolDef[] = [
    { definition: fetchSchemaDefinition, handler: handleFetchSchema },
    { definition: queryDefinition, handler: handleQuery },
    { definition: createDocDefinition, handler: handleCreateDocument },
    { definition: updateDocDefinition, handler: handleUpdateDocument },
];

/** Returns true if Sanity env vars are configured */
export function isSanityConfigured(): boolean {
    return !!(process.env.SANITY_PROJECT_ID && process.env.SANITY_API_TOKEN);
}
