import { google } from "googleapis";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";

// ─── Shared Google OAuth2 Client ────────────────────────
// Used by Calendar, Gmail, and Drive tools.
// Loads OAuth credentials + tokens, auto-refreshes when expired.

const CREDS_PATH = path.join(process.cwd(), "google-credentials.json");
const TOKEN_PATH = path.join(process.cwd(), "data", "google-tokens.json");

let oAuth2Client: InstanceType<typeof google.auth.OAuth2> | null = null;

function init() {
    if (oAuth2Client) return oAuth2Client;

    if (!existsSync(CREDS_PATH)) {
        console.error("  ⚠️ google-credentials.json not found. Google services disabled.");
        return null;
    }

    if (!existsSync(TOKEN_PATH)) {
        console.error("  ⚠️ Google tokens not found. Run: node scripts/google-auth.mjs");
        return null;
    }

    try {
        const creds = JSON.parse(readFileSync(CREDS_PATH, "utf-8"));
        const { client_id, client_secret, redirect_uris } = creds.web || creds.installed || {};

        if (!client_id || !client_secret) {
            console.error("  ⚠️ Invalid google-credentials.json");
            return null;
        }

        oAuth2Client = new google.auth.OAuth2(
            client_id,
            client_secret,
            redirect_uris?.[0] || "http://localhost:3000/callback"
        );

        const tokens = JSON.parse(readFileSync(TOKEN_PATH, "utf-8"));
        oAuth2Client.setCredentials(tokens);

        // Auto-save refreshed tokens
        oAuth2Client.on("tokens", (newTokens) => {
            const existing = JSON.parse(readFileSync(TOKEN_PATH, "utf-8"));
            const merged = { ...existing, ...newTokens };
            writeFileSync(TOKEN_PATH, JSON.stringify(merged, null, 2));
            console.log("  🔄 Google tokens refreshed and saved.");
        });

        return oAuth2Client;
    } catch (err) {
        console.error("  ⚠️ Failed to init Google OAuth:", err);
        return null;
    }
}

export function getGoogleAuth() {
    return init();
}

export function isGoogleConfigured(): boolean {
    return existsSync(CREDS_PATH) && existsSync(TOKEN_PATH);
}
