import * as sdk from "microsoft-cognitiveservices-speech-sdk";
import { config } from "../config.js";
import OpenAI, { AzureOpenAI } from "openai";

// ─── Speech Service ─────────────────────────────────────
// STT: OpenAI Whisper (whisper-1) — best-in-class accuracy
// TTS: Azure Speech (en-US-JennyNeural) — 500k chars/month free

/**
 * Transcribe audio buffer (OGG/WAV) to text using OpenAI Whisper.
 * Supports both direct OpenAI API and Azure-hosted Whisper.
 */
export async function transcribe(audioBuffer: Buffer): Promise<string> {
    const whisperApiKey = process.env.OPENAI_WHISPER_API_KEY || process.env.OPENAI_API_KEY;
    const whisperEndpoint = process.env.OPENAI_WHISPER_ENDPOINT;

    if (!whisperApiKey) {
        throw new Error("OPENAI_WHISPER_API_KEY (or OPENAI_API_KEY) not configured");
    }

    const file = await OpenAI.toFile(audioBuffer, "audio.ogg", { type: "audio/ogg" });

    // Azure-hosted Whisper — use AzureOpenAI client
    if (whisperEndpoint && whisperEndpoint.includes("azure")) {
        // Extract base URL (everything before /openai/)
        const baseUrl = whisperEndpoint.replace(/\/openai\/.*$/, "");

        const client = new AzureOpenAI({
            apiKey: whisperApiKey,
            endpoint: baseUrl,
            apiVersion: "2024-06-01",
            deployment: "whisper",
        });

        const transcription = await client.audio.transcriptions.create({
            model: "",  // deployment name handles this
            file,
        });

        return transcription.text?.trim() ?? "(No transcription)";
    }

    // Direct OpenAI API
    const client = new OpenAI({
        apiKey: whisperApiKey,
    });

    const transcription = await client.audio.transcriptions.create({
        model: "whisper-1",
        file,
        response_format: "text",
    });

    return typeof transcription === "string"
        ? transcription.trim()
        : (transcription as { text: string }).text?.trim() ?? "(No transcription)";
}

/**
 * Synthesize text to audio buffer using Azure Speech TTS.
 * Returns an OGG Opus buffer suitable for Telegram voice messages.
 */
export async function synthesize(text: string): Promise<Buffer> {
    if (!config.azureServicesKey) {
        throw new Error("AZURE_SERVICES_KEY not configured");
    }

    const speechConfig = sdk.SpeechConfig.fromSubscription(
        config.azureServicesKey,
        config.azureServicesRegion
    );

    // Use OGG Opus for Telegram voice messages
    speechConfig.speechSynthesisOutputFormat =
        sdk.SpeechSynthesisOutputFormat.Ogg48Khz16BitMonoOpus;
    // Natural-sounding voice
    speechConfig.speechSynthesisVoiceName = "en-US-JennyNeural";

    const synthesizer = new sdk.SpeechSynthesizer(speechConfig, undefined);

    return new Promise((resolve, reject) => {
        synthesizer.speakTextAsync(
            text,
            (result) => {
                synthesizer.close();
                if (result.reason === sdk.ResultReason.SynthesizingAudioCompleted) {
                    resolve(Buffer.from(result.audioData));
                } else {
                    reject(
                        new Error(`TTS failed: ${result.reason} — ${result.errorDetails}`)
                    );
                }
            },
            (error) => {
                synthesizer.close();
                reject(new Error(`TTS error: ${error}`));
            }
        );
    });
}
