import type OpenAI from "openai";
import { config } from "../config.js";

// ─── Tool: translate ────────────────────────────────────
// Azure Translator — 2M characters/month free (F0)
// Uses REST API directly (no SDK needed).

export const definition: OpenAI.Chat.Completions.ChatCompletionTool = {
    type: "function",
    function: {
        name: "translate",
        description:
            "Translate text between languages using Azure Translator. Supports 100+ languages. Auto-detects source language if not specified.",
        parameters: {
            type: "object",
            properties: {
                text: {
                    type: "string",
                    description: "The text to translate.",
                },
                to: {
                    type: "string",
                    description:
                        "Target language code (e.g. 'ja' for Japanese, 'es' for Spanish, 'fr' for French, 'de' for German, 'hi' for Hindi, 'ar' for Arabic, 'zh-Hans' for Simplified Chinese).",
                },
                from: {
                    type: "string",
                    description:
                        "Source language code. Omit to auto-detect.",
                },
            },
            required: ["text", "to"],
        },
    },
};

export async function execute(input: {
    text: string;
    to: string;
    from?: string;
}): Promise<string> {
    if (!config.azureServicesKey) {
        return JSON.stringify({ error: "AZURE_SERVICES_KEY not configured" });
    }

    const params = new URLSearchParams({
        "api-version": "3.0",
        to: input.to,
    });
    if (input.from) {
        params.set("from", input.from);
    }

    try {
        const response = await fetch(
            `https://api.cognitive.microsofttranslator.com/translate?${params}`,
            {
                method: "POST",
                headers: {
                    "Ocp-Apim-Subscription-Key": config.azureServicesKey,
                    "Ocp-Apim-Subscription-Region": config.azureServicesRegion,
                    "Content-Type": "application/json",
                },
                body: JSON.stringify([{ text: input.text }]),
            }
        );

        if (!response.ok) {
            const err = await response.text();
            return JSON.stringify({ error: `Translation failed (${response.status}): ${err}` });
        }

        const data = (await response.json()) as Array<{
            detectedLanguage?: { language: string; score: number };
            translations: Array<{ text: string; to: string }>;
        }>;

        const result = data[0];
        return JSON.stringify({
            translated: result.translations[0].text,
            to: result.translations[0].to,
            detectedLanguage: result.detectedLanguage?.language,
            confidence: result.detectedLanguage?.score,
        });
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return JSON.stringify({ error: `Translation error: ${msg}` });
    }
}
