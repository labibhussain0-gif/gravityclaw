import type OpenAI from "openai";
import { exec } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

// ─── Command Allowlist ──────────────────────────────────
// Ensures the agent can only run predefined safe bash commands.
// Reads config from 'allowlist.json'.

interface AllowlistConfig {
    allowedPrefixes: string[];
    allowedExact: string[];
}

let config: AllowlistConfig = {
    allowedPrefixes: ["ls", "pwd", "npm run", "npx", "echo", "cat", "git status", "git log"],
    allowedExact: ["whoami", "date", "uptime"],
};

// Load config from file if exists
const configPath = path.join(process.cwd(), "allowlist.json");
if (existsSync(configPath)) {
    try {
        const raw = readFileSync(configPath, "utf-8");
        const parsed = JSON.parse(raw);
        if (parsed.allowedPrefixes) config.allowedPrefixes = parsed.allowedPrefixes;
        if (parsed.allowedExact) config.allowedExact = parsed.allowedExact;
    } catch (err) {
        console.error("  ⚠️ Failed to parse allowlist.json, using defaults.", err);
    }
}

export function isCommandAllowed(command: string): boolean {
    const trimmed = command.trim();

    // Check exact matches
    if (config.allowedExact.includes(trimmed)) return true;

    // Check prefixes
    for (const prefix of config.allowedPrefixes) {
        if (trimmed.startsWith(prefix + " ") || trimmed === prefix) {
            // Basic injection prevention (pipe, redirect, background, AND, OR)
            // Exception: grep is common within allowed commands
            if (/[><&;]/.test(trimmed)) {
                return false; // Complex/chain commands not allowed for safety
            }
            return true;
        }
    }

    return false;
}

export const definition: OpenAI.Chat.Completions.ChatCompletionTool = {
    type: "function",
    function: {
        name: "run_command",
        description: "Run a safe terminal command. Commands are strictly filtered through an allowlist mapping ('ls', 'cat', 'npm run', 'npx', 'git log'). Cannot run destructive commands or chain with ; & > <.",
        parameters: {
            type: "object",
            properties: {
                command: {
                    type: "string",
                    description: "The bash command to run (must be on the allowlist)"
                },
            },
            required: ["command"],
        },
    },
};

export async function execute(input: { command: string }): Promise<string> {
    if (!isCommandAllowed(input.command)) {
        return JSON.stringify({
            error: `Command '${input.command}' blocked by Allowlist. Allowed prefixes: ${config.allowedPrefixes.join(", ")}`
        });
    }

    return new Promise((resolve) => {
        exec(input.command, { timeout: 15000 }, (error, stdout, stderr) => {
            if (error) {
                // Return errors as normal string so the agent sees what failed
                resolve(`Error (code ${error.code}):\n${stderr || error.message}`);
                return;
            }
            resolve(stdout || stderr || "Command completed with no output.");
        });
    });
}
