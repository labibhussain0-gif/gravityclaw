import type OpenAI from "openai";
import { TextAnalyticsClient, AzureKeyCredential } from "@azure/ai-text-analytics";
import { config } from "../config.js";

// ─── Tool: analyze_text ─────────────────────────────────
// Azure AI Language — 5,000 text records/month free (F0)
// Sentiment analysis, entity recognition, key phrase extraction.

export const definition: OpenAI.Chat.Completions.ChatCompletionTool = {
    type: "function",
    function: {
        name: "analyze_text",
        description:
            "Analyze text for sentiment (positive/negative/neutral), named entities (people, places, organizations), key phrases, or detected language. Use when the user asks for text analysis or insights.",
        parameters: {
            type: "object",
            properties: {
                text: {
                    type: "string",
                    description: "The text to analyze.",
                },
                features: {
                    type: "array",
                    items: {
                        type: "string",
                        enum: ["sentiment", "entities", "key_phrases", "language"],
                    },
                    description:
                        "Which analysis features to run. Defaults to all if omitted.",
                },
            },
            required: ["text"],
        },
    },
};

export async function execute(input: {
    text: string;
    features?: string[];
}): Promise<string> {
    if (!config.azureServicesKey) {
        return JSON.stringify({ error: "AZURE_SERVICES_KEY not configured" });
    }

    const endpoint = `https://${config.azureServicesRegion}.api.cognitive.microsoft.com`;
    const client = new TextAnalyticsClient(
        endpoint,
        new AzureKeyCredential(config.azureServicesKey)
    );

    const feats = input.features?.length
        ? input.features
        : ["sentiment", "entities", "key_phrases", "language"];

    const result: Record<string, unknown> = {};
    const documents = [input.text];

    try {
        if (feats.includes("sentiment")) {
            const sentimentResults = await client.analyzeSentiment(documents);
            const r = sentimentResults[0];
            if (r && !("error" in r)) {
                result.sentiment = {
                    overall: r.sentiment,
                    confidence: r.confidenceScores,
                };
            }
        }

        if (feats.includes("entities")) {
            const entityResults = await client.recognizeEntities(documents);
            const r = entityResults[0];
            if (r && !("error" in r)) {
                result.entities = r.entities.map((e) => ({
                    text: e.text,
                    category: e.category,
                    subCategory: e.subCategory,
                    confidence: e.confidenceScore,
                }));
            }
        }

        if (feats.includes("key_phrases")) {
            const keyPhraseResults = await client.extractKeyPhrases(documents);
            const r = keyPhraseResults[0];
            if (r && !("error" in r)) {
                result.keyPhrases = r.keyPhrases;
            }
        }

        if (feats.includes("language")) {
            const langResults = await client.detectLanguage(documents);
            const r = langResults[0];
            if (r && !("error" in r)) {
                result.detectedLanguage = {
                    name: r.primaryLanguage.name,
                    iso: r.primaryLanguage.iso6391Name,
                    confidence: r.primaryLanguage.confidenceScore,
                };
            }
        }

        return JSON.stringify(result);
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return JSON.stringify({ error: `Text analysis failed: ${msg}` });
    }
}
