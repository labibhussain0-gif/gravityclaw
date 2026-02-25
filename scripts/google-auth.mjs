#!/usr/bin/env node

/**
 * Google OAuth Pre-Auth Script
 * Run this ONCE to authorize Gmail and Calendar MCP servers.
 * 
 * Usage: node scripts/google-auth.mjs
 * 
 * This opens a browser window for Google login.
 * After login, tokens are cached for future MCP server use.
 */

import { createServer } from "node:http";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";
import { exec } from "node:child_process";

const SCOPES = [
    "https://www.googleapis.com/auth/gmail.modify",
    "https://www.googleapis.com/auth/gmail.send",
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/calendar",
    "https://www.googleapis.com/auth/calendar.events",
    "https://www.googleapis.com/auth/drive",
].join(" ");

const PORT = 3000;
const TOKEN_DIR = path.join(process.cwd(), "data");
const TOKEN_PATH = path.join(TOKEN_DIR, "google-tokens.json");

// Load credentials
const credPath = path.join(process.cwd(), "google-credentials.json");
if (!existsSync(credPath)) {
    console.error("❌ google-credentials.json not found in project root.");
    console.error("   Download it from Google Cloud Console → Credentials → OAuth 2.0");
    process.exit(1);
}

const creds = JSON.parse(readFileSync(credPath, "utf-8"));
const { client_id, client_secret } = creds.installed || creds.web || {};

if (!client_id || !client_secret) {
    console.error("❌ Invalid credentials file. Need client_id and client_secret.");
    process.exit(1);
}

// Check for existing tokens
if (existsSync(TOKEN_PATH)) {
    console.log("✅ Google tokens already exist at:", TOKEN_PATH);
    console.log("   Delete this file to re-authorize.");

    try {
        const tokens = JSON.parse(readFileSync(TOKEN_PATH, "utf-8"));
        if (tokens.refresh_token) {
            console.log("   ✅ Refresh token present — MCP servers should work.");
            process.exit(0);
        }
    } catch { }
}

console.log("\n🔐 Google OAuth Authorization");
console.log("   Opening browser for Google login...\n");

// Build OAuth URL
const redirectUri = `http://localhost:${PORT}/callback`;
const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
authUrl.searchParams.set("client_id", client_id);
authUrl.searchParams.set("redirect_uri", redirectUri);
authUrl.searchParams.set("response_type", "code");
authUrl.searchParams.set("scope", SCOPES);
authUrl.searchParams.set("access_type", "offline");
authUrl.searchParams.set("prompt", "consent");

// Start local server to catch the callback
const server = createServer(async (req, res) => {
    const url = new URL(req.url, `http://localhost:${PORT}`);

    if (url.pathname === "/callback") {
        const code = url.searchParams.get("code");
        const error = url.searchParams.get("error");

        if (error) {
            res.writeHead(400, { "Content-Type": "text/html" });
            res.end(`<h1>❌ Authorization failed</h1><p>${error}</p>`);
            server.close();
            process.exit(1);
        }

        if (code) {
            try {
                // Exchange code for tokens
                const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
                    method: "POST",
                    headers: { "Content-Type": "application/x-www-form-urlencoded" },
                    body: new URLSearchParams({
                        code,
                        client_id,
                        client_secret,
                        redirect_uri: redirectUri,
                        grant_type: "authorization_code",
                    }),
                });

                const tokens = await tokenResponse.json();

                if (tokens.error) {
                    throw new Error(tokens.error_description || tokens.error);
                }

                // Save tokens
                mkdirSync(TOKEN_DIR, { recursive: true });
                writeFileSync(TOKEN_PATH, JSON.stringify(tokens, null, 2));

                console.log("\n✅ Authorization successful!");
                console.log("   Tokens saved to:", TOKEN_PATH);
                console.log("   ✅ Access token:", tokens.access_token?.slice(0, 20) + "...");
                console.log("   ✅ Refresh token:", tokens.refresh_token ? "present" : "MISSING");
                console.log("\n   You can now restart the bot — Gmail and Calendar MCP servers will work.");

                res.writeHead(200, { "Content-Type": "text/html" });
                res.end(`
          <html>
          <body style="font-family: system-ui; text-align: center; padding: 60px; background: #0a0a0a; color: #fff;">
            <h1>✅ Gravity Claw Authorized</h1>
            <p style="font-size: 1.2em; color: #4ade80;">Google account connected successfully.</p>
            <p>You can close this tab and restart the bot.</p>
          </body>
          </html>
        `);

                setTimeout(() => {
                    server.close();
                    process.exit(0);
                }, 1000);
            } catch (err) {
                console.error("❌ Token exchange failed:", err.message);
                res.writeHead(500, { "Content-Type": "text/html" });
                res.end(`<h1>❌ Token exchange failed</h1><p>${err.message}</p>`);
                server.close();
                process.exit(1);
            }
        }
    }
});

server.listen(PORT, () => {
    console.log(`   Listening on http://localhost:${PORT}/callback`);
    console.log(`   Auth URL: ${authUrl.toString().slice(0, 80)}...`);

    // Open browser
    const openCmd = process.platform === "darwin" ? "open" :
        process.platform === "win32" ? "start" : "xdg-open";
    exec(`${openCmd} "${authUrl.toString()}"`);
});
