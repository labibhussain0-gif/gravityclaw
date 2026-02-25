import "dotenv/config";

// ─── Config ─────────────────────────────────────────────
// Fail-fast for core vars (Telegram + LLM).
// Azure services are optional — bot works without them.

function required(key: string): string {
    const value = process.env[key];
    if (!value) {
        console.error(`❌ Missing required env var: ${key}`);
        console.error(`   Copy .env.example → .env and fill in your values.`);
        process.exit(1);
    }
    return value;
}

function optional(key: string): string | undefined {
    return process.env[key] || undefined;
}

function parseUserIds(raw: string): Set<number> {
    const ids = raw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .map(Number);

    if (ids.some(isNaN)) {
        console.error("❌ ALLOWED_USER_IDS must be comma-separated numbers.");
        process.exit(1);
    }

    if (ids.length === 0) {
        console.error("❌ ALLOWED_USER_IDS cannot be empty.");
        process.exit(1);
    }

    return new Set(ids);
}

export const config = {
    /** Telegram bot token from @BotFather */
    telegramBotToken: required("TELEGRAM_BOT_TOKEN"),

    // ── Fast model (GPT-4.1 Nano) ──
    fastEndpoint: required("AZURE_AI_FAST_ENDPOINT"),
    fastApiKey: required("AZURE_AI_FAST_API_KEY"),
    fastModel: process.env.AZURE_AI_FAST_MODEL || "gpt-4.1-nano",

    // ── Deep model (Kimi K 2.5) ──
    deepEndpoint: required("AZURE_AI_DEEP_ENDPOINT"),
    deepApiKey: required("AZURE_AI_DEEP_API_KEY"),
    deepModel: process.env.AZURE_AI_DEEP_MODEL || "Kimi-K2.5",

    // ── Azure AI Services (Speech + Translator + Language) ──
    azureServicesKey: optional("AZURE_SERVICES_KEY"),
    azureServicesRegion: process.env.AZURE_SERVICES_REGION || "eastus",

    // ── Azure Vision ──
    azureVisionEndpoint: optional("AZURE_VISION_ENDPOINT"),
    azureVisionKey: optional("AZURE_VISION_KEY"),

    // ── Supabase (cloud memory) ──
    supabaseUrl: optional("SUPABASE_URL"),
    supabaseAnonKey: optional("SUPABASE_ANON_KEY"),

    /** Set of Telegram user IDs allowed to use the bot */
    allowedUserIds: parseUserIds(required("ALLOWED_USER_IDS")),

    /** Max iterations for the agentic tool loop (safety limit) */
    maxAgentIterations: Number(process.env.MAX_AGENT_ITERATIONS) || 10,
} as const;

// ── Feature flags based on available config ──
export const features = {
    speech: !!config.azureServicesKey,
    translator: !!config.azureServicesKey,
    language: !!config.azureServicesKey,
    vision: !!(config.azureVisionEndpoint && config.azureVisionKey),
    supabase: !!(config.supabaseUrl && config.supabaseAnonKey),
} as const;
