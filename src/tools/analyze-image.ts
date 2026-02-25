import type OpenAI from "openai";
import { AzureKeyCredential } from "@azure/core-auth";
import { createRequire } from "node:module";
import { config } from "../config.js";

const require = createRequire(import.meta.url);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { default: createClient } = require("@azure-rest/ai-vision-image-analysis") as { default: (...args: any[]) => any };

// ─── Tool: analyze_image ────────────────────────────────
// Azure AI Vision — 5,000 transactions/month free (F0)
// Analyzes photos sent to the bot: captions, tags, text (OCR), objects.

export const definition: OpenAI.Chat.Completions.ChatCompletionTool = {
    type: "function",
    function: {
        name: "analyze_image",
        description:
            "Analyze an image that the user has sent. Returns a caption/description, detected objects, tags, and any text found (OCR). Call this when the user sends a photo and asks about it.",
        parameters: {
            type: "object",
            properties: {
                question: {
                    type: "string",
                    description: "What the user wants to know about the image.",
                },
            },
            required: [],
        },
    },
};

// Store the latest photo URL per chat so the tool can access it
const photoStore = new Map<number, Buffer>();

/** Store a photo buffer for a chat (called by bot.ts when a photo arrives) */
export function storePhoto(chatId: number, buffer: Buffer): void {
    photoStore.set(chatId, buffer);
}

/** Check if a photo is stored for a chat */
export function hasPhoto(chatId: number): boolean {
    return photoStore.has(chatId);
}

export async function execute(
    input: { question?: string },
    chatId: number
): Promise<string> {
    if (!config.azureVisionEndpoint || !config.azureVisionKey) {
        return JSON.stringify({ error: "Azure Vision not configured" });
    }

    const imageBuffer = photoStore.get(chatId);
    if (!imageBuffer) {
        return JSON.stringify({ error: "No image found. Please send a photo first." });
    }

    try {
        const client = createClient(
            config.azureVisionEndpoint,
            new AzureKeyCredential(config.azureVisionKey)
        );

        const features = ["Caption", "Tags", "Read", "Objects"];

        const response = await client.path("/imageanalysis:analyze").post({
            body: imageBuffer,
            headers: {
                "Content-Type": "application/octet-stream",
            },
            queryParameters: {
                features,
                "api-version": "2024-02-01",
            },
        });

        if (response.status !== "200") {
            return JSON.stringify({
                error: `Vision API error (${response.status}): ${JSON.stringify(response.body)}`,
            });
        }

        const body = response.body as {
            captionResult?: { text: string; confidence: number };
            tagsResult?: { values: Array<{ name: string; confidence: number }> };
            readResult?: { blocks: Array<{ lines: Array<{ text: string }> }> };
            objectsResult?: {
                values: Array<{ tags: Array<{ name: string; confidence: number }> }>;
            };
        };

        const result: Record<string, unknown> = {};

        if (body.captionResult) {
            result.caption = body.captionResult.text;
        }

        if (body.tagsResult?.values?.length) {
            result.tags = body.tagsResult.values
                .filter((t) => t.confidence > 0.7)
                .map((t) => t.name);
        }

        if (body.readResult?.blocks?.length) {
            const lines: string[] = [];
            for (const block of body.readResult.blocks) {
                for (const line of block.lines) {
                    lines.push(line.text);
                }
            }
            if (lines.length > 0) {
                result.textFound = lines;
            }
        }

        if (body.objectsResult?.values?.length) {
            const objects = body.objectsResult.values
                .flatMap((o) => o.tags)
                .filter((t) => t.confidence > 0.5)
                .map((t) => t.name);
            if (objects.length > 0) {
                result.objects = [...new Set(objects)];
            }
        }

        return JSON.stringify(result);
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return JSON.stringify({ error: `Vision analysis failed: ${msg}` });
    }
}
