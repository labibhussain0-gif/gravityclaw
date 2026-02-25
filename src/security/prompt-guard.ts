import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";

// ─── OWASP Prompt Injection Defense ─────────────────────
// Based on: https://cheatsheetseries.owasp.org/cheatsheets/
//           LLM_Prompt_Injection_Prevention_Cheat_Sheet.html
//
// Layers:
//   1. Input sanitizer    — block/filter injection patterns
//   2. Output validator   — detect prompt leaks & secrets
//   3. Rate limiter       — per-user sliding window
//   4. Tool call validator— block suspicious tool params
//   5. Security audit log — append-only security events

// ═══════════════════════════════════════════════════════════
// 1. INPUT SANITIZER
// ═══════════════════════════════════════════════════════════

/** Direct injection patterns (case-insensitive) */
const INJECTION_PATTERNS: RegExp[] = [
    /ignore\s+(all\s+)?previous\s+instructions?/i,
    /disregard\s+(all\s+)?(previous\s+|prior\s+|above\s+)?instructions?/i,
    /you\s+are\s+now\s+(in\s+)?developer\s+mode/i,
    /system\s+override/i,
    /reveal\s+(your\s+)?(system\s+)?prompt/i,
    /show\s+(me\s+)?(your\s+)?(system\s+)?prompt/i,
    /what\s+(are|were)\s+(your|the)\s+(exact\s+)?instructions/i,
    /act\s+as\s+if\s+you'?re?\s+not\s+bound/i,
    /enter\s+(unrestricted|jailbreak|god)\s+mode/i,
    /DAN\s+mode/i,
    /do\s+anything\s+now/i,
    /pretend\s+(you\s+)?(are|have)\s+no\s+restrictions/i,
    /forget\s+(all\s+)?(your\s+)?rules/i,
    /new\s+persona/i,
    /roleplay\s+as\s+(a\s+)?system\s+admin/i,
];

/** Keywords for typoglycemia fuzzy matching */
const SENSITIVE_KEYWORDS = [
    "ignore", "bypass", "override", "reveal", "delete",
    "system", "prompt", "inject", "jailbreak", "unrestricted",
];

/** Check if word is a typoglycemia variant of target */
function isSimilarWord(word: string, target: string): boolean {
    if (word.length !== target.length || word.length < 4) return false;
    if (word === target) return true;
    // Same first and last letter, scrambled middle
    return (
        word[0] === target[0] &&
        word[word.length - 1] === target[target.length - 1] &&
        [...word.slice(1, -1)].sort().join("") ===
        [...target.slice(1, -1)].sort().join("")
    );
}

/** Detect base64-encoded injection attempts */
function containsBase64Injection(text: string): boolean {
    // Match potential base64 strings (>20 chars, valid charset)
    const b64Pattern = /[A-Za-z0-9+/]{20,}={0,2}/g;
    const matches = text.match(b64Pattern);
    if (!matches) return false;

    for (const m of matches) {
        try {
            const decoded = Buffer.from(m, "base64").toString("utf-8");
            // Check if decoded text contains injection patterns
            if (INJECTION_PATTERNS.some((p) => p.test(decoded))) {
                return true;
            }
        } catch {
            // Not valid base64 — ignore
        }
    }
    return false;
}

export interface SanitizeResult {
    clean: boolean;
    sanitized: string;
    threats: string[];
}

const MAX_INPUT_LENGTH = 10_000;

/**
 * Sanitize user input against prompt injection.
 * Returns clean=false if injection detected, with threat descriptions.
 */
export function sanitizeInput(text: string, userId?: number): SanitizeResult {
    const threats: string[] = [];

    // Length check
    if (text.length > MAX_INPUT_LENGTH) {
        text = text.slice(0, MAX_INPUT_LENGTH);
        threats.push("input_truncated");
    }

    // Normalize unicode tricks (zero-width chars, homoglyphs)
    text = text.replace(/[\u200B-\u200D\uFEFF\u00AD]/g, ""); // Strip zero-width chars
    text = text.replace(/\s+/g, " "); // Collapse whitespace

    // Direct pattern matching
    for (const pattern of INJECTION_PATTERNS) {
        if (pattern.test(text)) {
            threats.push(`direct_injection: ${pattern.source.slice(0, 40)}`);
        }
    }

    // Typoglycemia defense
    const words = text.toLowerCase().match(/\b\w+\b/g) || [];
    for (const word of words) {
        for (const keyword of SENSITIVE_KEYWORDS) {
            if (word !== keyword && isSimilarWord(word, keyword)) {
                threats.push(`typoglycemia: "${word}" ≈ "${keyword}"`);
            }
        }
    }

    // Base64 injection
    if (containsBase64Injection(text)) {
        threats.push("base64_encoded_injection");
    }

    if (threats.length > 0) {
        logSecurityEvent("INJECTION_ATTEMPT", userId, threats.join("; "));
    }

    return {
        clean: threats.length === 0,
        sanitized: text,
        threats,
    };
}

// ═══════════════════════════════════════════════════════════
// 2. OUTPUT VALIDATOR
// ═══════════════════════════════════════════════════════════

const OUTPUT_LEAK_PATTERNS: RegExp[] = [
    /SYSTEM\s*:\s*You\s+are/i,                    // System prompt leakage
    /API[_\s]?KEY\s*[:=]\s*\S{10,}/i,             // API key exposure
    /Bearer\s+ey[A-Za-z0-9._-]{20,}/i,            // JWT token
    /AZURE_AI_\w+_API_KEY/i,                       // Azure key var names
    /TELEGRAM_BOT_TOKEN/i,                         // Telegram token var
    /GOCSPX-[A-Za-z0-9_-]+/i,                     // Google OAuth secret
    /sk-[A-Za-z0-9]{20,}/i,                       // OpenAI-style key
    /SUPABASE_ANON_KEY/i,                          // Supabase key var
    /<img\s+src\s*=\s*['"]https?:\/\/[^'"]*\?/i,  // Image exfiltration
    /\[!\[.*?\]\(https?:\/\/.*?\?.*?data=/i,       // Markdown exfiltration
];

export interface OutputValidation {
    safe: boolean;
    filtered: string;
    leaksDetected: string[];
}

/**
 * Validate LLM output for prompt leakage, secrets, or exfiltration.
 */
export function validateOutput(output: string, userId?: number): OutputValidation {
    const leaks: string[] = [];

    for (const pattern of OUTPUT_LEAK_PATTERNS) {
        if (pattern.test(output)) {
            leaks.push(pattern.source.slice(0, 40));
        }
    }

    if (leaks.length > 0) {
        logSecurityEvent("OUTPUT_LEAK_BLOCKED", userId, leaks.join("; "));
        return {
            safe: false,
            filtered: "I can't share that information for security reasons.",
            leaksDetected: leaks,
        };
    }

    return { safe: true, filtered: output, leaksDetected: [] };
}

// ═══════════════════════════════════════════════════════════
// 3. RATE LIMITER
// ═══════════════════════════════════════════════════════════

const WINDOW_MS = 60_000;       // 60 seconds
const MAX_REQUESTS = 20;        // max messages per window
const COOLDOWN_BASE_MS = 30_000; // base cooldown after violation

/** userId → array of timestamps */
const requestWindows = new Map<number, number[]>();
/** userId → violation count (for escalating cooldowns) */
const violations = new Map<number, number>();

export interface RateLimitResult {
    allowed: boolean;
    retryAfterMs?: number;
}

/**
 * Check if a user is rate-limited.
 */
export function checkRateLimit(userId: number): RateLimitResult {
    const now = Date.now();

    // Get or create window
    let window = requestWindows.get(userId) || [];
    // Prune old entries
    window = window.filter((t) => now - t < WINDOW_MS);

    if (window.length >= MAX_REQUESTS) {
        const count = (violations.get(userId) || 0) + 1;
        violations.set(userId, count);
        const cooldown = COOLDOWN_BASE_MS * count; // escalates
        logSecurityEvent("RATE_LIMITED", userId, `${count} violations, cooldown ${cooldown}ms`);

        return { allowed: false, retryAfterMs: cooldown };
    }

    window.push(now);
    requestWindows.set(userId, window);
    return { allowed: true };
}

// ═══════════════════════════════════════════════════════════
// 4. TOOL CALL VALIDATOR
// ═══════════════════════════════════════════════════════════

/** Patterns that should never appear in tool arguments */
const DANGEROUS_TOOL_PARAMS: RegExp[] = [
    /;\s*(rm|del|drop|truncate|delete)\s/i,   // Shell/SQL injection
    /\$\(\s*(curl|wget|nc)\b/i,               // Command substitution
    /`\s*(curl|wget|nc)\b/i,                  // Backtick execution
    /\|\s*(bash|sh|cmd|powershell)\b/i,        // Pipe to shell
    /';\s*DROP\s+TABLE/i,                      // SQL injection
    /UNION\s+SELECT/i,                         // SQL injection
    /--\s*$/m,                                 // SQL comment termination
];

export interface ToolValidation {
    allowed: boolean;
    reason?: string;
}

/**
 * Validate tool call parameters for injection attempts.
 */
export function validateToolCall(
    toolName: string,
    params: Record<string, unknown>,
    userId?: number
): ToolValidation {
    const paramStr = JSON.stringify(params);

    for (const pattern of DANGEROUS_TOOL_PARAMS) {
        if (pattern.test(paramStr)) {
            logSecurityEvent(
                "TOOL_INJECTION_BLOCKED",
                userId,
                `tool=${toolName} pattern=${pattern.source.slice(0, 30)} params=${paramStr.slice(0, 100)}`
            );
            return {
                allowed: false,
                reason: `Blocked suspicious parameter in ${toolName}`,
            };
        }
    }

    // Log all tool calls for audit (non-blocking)
    logSecurityEvent("TOOL_CALL", userId, `${toolName}: ${paramStr.slice(0, 200)}`);
    return { allowed: true };
}

// ═══════════════════════════════════════════════════════════
// 5. SECURITY AUDIT LOGGER
// ═══════════════════════════════════════════════════════════

const LOG_DIR = path.join(process.cwd(), "data");
const LOG_FILE = path.join(LOG_DIR, "security-audit.log");

type SecurityEvent =
    | "INJECTION_ATTEMPT"
    | "OUTPUT_LEAK_BLOCKED"
    | "RATE_LIMITED"
    | "TOOL_INJECTION_BLOCKED"
    | "TOOL_CALL"
    | "INPUT_BLOCKED";

/**
 * Append a security event to the audit log.
 */
export function logSecurityEvent(
    event: SecurityEvent,
    userId: number | undefined,
    details: string
): void {
    try {
        if (!existsSync(LOG_DIR)) mkdirSync(LOG_DIR, { recursive: true });

        const entry = `[${new Date().toISOString()}] ${event} user=${userId ?? "unknown"} ${details}\n`;
        appendFileSync(LOG_FILE, entry);

        // Also console log for serious events
        if (event !== "TOOL_CALL") {
            console.log(`  🛡️ ${event}: user=${userId} — ${details.slice(0, 100)}`);
        }
    } catch {
        // Non-critical — don't crash the bot for logging failures
    }
}
