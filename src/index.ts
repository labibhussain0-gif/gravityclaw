import { config, features } from "./config.js";
import { createBot } from "./bot.js";
import { getDb, closeDb } from "./memory/db.js";
import { initGraphTables } from "./memory/graph.js";
import { initSupabase } from "./memory/supabase.js";
import { initSchedulerTables, loadScheduledTasks, setTaskCallback } from "./tools/scheduler.js";
import { loadSkills } from "./tools/skills.js";
import { initMcpBridge, disconnectAll as disconnectMcp } from "./tools/mcp-bridge.js";
import { registerAgent } from "./agents/hub.js";
import { SanityWriter } from "./agents/roles/sanity-writer.js";
import { JulesCoder } from "./agents/roles/jules-coder.js";
import { isSanityConfigured } from "./tools/sanity.js";
import { isJulesConfigured } from "./tools/jules.js";
import { isGoogleConfigured } from "./services/google-auth.js";

// ─── Entry Point ────────────────────────────────────────

console.log(`
  ╔══════════════════════════════════╗
  ║     🪐 Gravity Claw  v0.5.0     ║
  ║     Personal AI Agent            ║
  ╚══════════════════════════════════╝
`);

// Initialize databases
getDb();
initGraphTables();
initSchedulerTables();

// Load skills
loadSkills();

console.log(`  ✅ Config loaded`);
console.log(`  ⚡ Fast model: ${config.fastModel}`);
console.log(`  🧠 Deep model: ${config.deepModel}`);
console.log(`  ✅ Allowed users: ${[...config.allowedUserIds].join(", ")}`);

console.log(`\n  Services:`);
console.log(`  ${features.speech ? "✅" : "⬜"} Speech (STT + TTS)`);
console.log(`  ${features.translator ? "✅" : "⬜"} Translator`);
console.log(`  ${features.language ? "✅" : "⬜"} Language Analytics`);
console.log(`  ${features.vision ? "✅" : "⬜"} Vision`);
console.log(`  ${features.supabase ? "✅" : "⬜"} Supabase`);

if (process.env.AZURE_KEYVAULT_URL) {
    console.log(`  ✅ Azure Key Vault (${process.env.AZURE_KEYVAULT_URL})`);
} else {
    console.log(`  ✅ Secrets (Environment Mode)`);
}

// Initialize optional services
(async () => {
    if (features.supabase) {
        await initSupabase().catch(() => { });
    }

    // Register multi-agent subagents
    registerAgent(new SanityWriter());
    registerAgent(new JulesCoder());
    console.log(`  ${isSanityConfigured() ? "✅" : "⬜"} Sanity CMS (SEO Writer subagent)`);
    console.log(`  ${isJulesConfigured() ? "✅" : "⬜"} Jules (Autonomous Coder subagent)`);
    console.log(`  ${isGoogleConfigured() ? "✅" : "⬜"} Google (Calendar + Gmail + Drive)`);

    // Initialize MCP bridge
    const mcpTools = await initMcpBridge();
    if (mcpTools > 0) {
        console.log(`  ✅ MCP: ${mcpTools} tool(s) available`);
    }

    // Load persisted scheduled tasks
    loadScheduledTasks();

    console.log(`\n  ⏳ Connecting to Telegram…\n`);

    const bot = createBot();

    // Wire scheduler callbacks to send Telegram messages
    setTaskCallback((chatId, message) => {
        bot.api.sendMessage(chatId, `⏰ *Scheduled reminder:*\n\n${message}`, {
            parse_mode: "Markdown",
        }).catch((err) => {
            console.error(`  ⏰ Failed to send scheduled message: ${err}`);
        });
    });

    function shutdown(signal: string) {
        console.log(`\n  🛑 Received ${signal} — shutting down…`);
        bot.stop();
        disconnectMcp();
        closeDb();
        process.exit(0);
    }

    process.on("SIGINT", () => shutdown("SIGINT"));
    process.on("SIGTERM", () => shutdown("SIGTERM"));

    bot.start({
        onStart: () => {
            console.log(`  🚀 Gravity Claw is online! Send a message on Telegram.\n`);
        },
    });
})();
