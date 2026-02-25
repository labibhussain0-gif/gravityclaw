import type OpenAI from "openai";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

// ─── MCP Tool Bridge ────────────────────────────────────
// Connects to MCP servers via official @modelcontextprotocol/sdk

interface McpServerConfig {
    command: string;
    args?: string[];
    env?: Record<string, string>;
    enabled?: boolean;
}

interface McpTool {
    name: string;
    description: string;
    inputSchema: Record<string, unknown>;
    serverName: string;
    originalName: string;
}

const clients = new Map<string, Client>();
const transports = new Map<string, StdioClientTransport>();
const availableTools = new Map<string, McpTool>();

/**
 * Load MCP server configs from mcp-servers.json
 */
export function loadMcpConfig(): Record<string, McpServerConfig> {
    const configPath = path.join(process.cwd(), "mcp-servers.json");
    if (!existsSync(configPath)) return {};

    try {
        const raw = readFileSync(configPath, "utf-8");
        const parsed = JSON.parse(raw);
        return (parsed.servers || parsed) as Record<string, McpServerConfig>;
    } catch (err) {
        console.error(`  ⚠️ Failed to parse mcp-servers.json: ${err}`);
        return {};
    }
}

/**
 * Connect to all configured MCP servers and discover tools.
 */
export async function initMcpBridge(): Promise<number> {
    const configs = loadMcpConfig();
    let toolCount = 0;

    const entries = Object.entries(configs).filter(([, c]) => c.enabled !== false);

    // Connect all servers in PARALLEL
    const results = await Promise.allSettled(
        entries.map(([name, config]) => connectServer(name, config))
    );

    for (let i = 0; i < results.length; i++) {
        const result = results[i];
        const name = entries[i][0];
        if (result.status === "fulfilled") {
            toolCount += result.value.length;
            if (result.value.length > 0) {
                console.log(`  🔌 MCP "${name}": ${result.value.length} tool(s)`);
            }
        } else {
            const msg = result.reason instanceof Error ? result.reason.message : String(result.reason);
            console.error(`  ⚠️ MCP "${name}": ${msg.split("\n")[0].slice(0, 80)}`);
        }
    }

    return toolCount;
}

async function connectServer(
    name: string,
    config: McpServerConfig
): Promise<McpTool[]> {
    const env: Record<string, string> = { ...config.env };
    for (const [k, v] of Object.entries(process.env)) {
        if (v !== undefined) {
            env[k] = v;
        }
    }

    const transport = new StdioClientTransport({
        command: config.command,
        args: config.args || [],
        env,
        stderr: "ignore" // ignore stderr to prevent spamming the console
    });

    const client = new Client(
        {
            name: "gravity-claw",
            version: "0.5.0",
        },
        {
            capabilities: {},
        }
    );

    await client.connect(transport);

    clients.set(name, client);
    transports.set(name, transport);

    const toolsResult = await client.listTools();

    const tools: McpTool[] = (toolsResult.tools || []).map((t) => ({
        name: `mcp_${name}_${t.name}`,
        description: `[MCP:${name}] ${t.description || t.name}`,
        inputSchema: t.inputSchema || { type: "object", properties: {} },
        serverName: name,
        originalName: t.name,
    }));

    for (const tool of tools) {
        availableTools.set(tool.name, tool);
    }

    return tools;
}

// ─── Public API ─────────────────────────────────────────

/**
 * Get OpenAI tool definitions for all discovered MCP tools.
 */
export function getMcpToolDefinitions(): OpenAI.Chat.Completions.ChatCompletionTool[] {
    return [...availableTools.values()].map((tool) => ({
        type: "function" as const,
        function: {
            name: tool.name,
            description: tool.description,
            parameters: tool.inputSchema as Record<string, unknown>,
        },
    }));
}

/**
 * Execute an MCP tool by name.
 */
export async function executeMcpTool(
    toolName: string,
    input: Record<string, unknown>
): Promise<string> {
    const tool = availableTools.get(toolName);
    if (!tool) {
        return JSON.stringify({ error: `Unknown MCP tool: ${toolName}` });
    }

    const client = clients.get(tool.serverName);
    if (!client) {
        return JSON.stringify({ error: `MCP server "${tool.serverName}" not connected` });
    }

    try {
        const result = await client.callTool({
            name: tool.originalName,
            arguments: input,
        });

        // Extract text content if present
        if (result.content && Array.isArray(result.content)) {
            const textContent = result.content
                // @ts-ignore
                .filter((c: any) => c.type === "text")
                // @ts-ignore
                .map((c: any) => c.text)
                .join("\n");

            if (textContent) {
                if (result.isError) {
                    return `Error: ${textContent}`;
                }
                return textContent;
            }
        }

        return JSON.stringify(result);
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return JSON.stringify({ error: `MCP tool failed: ${msg}` });
    }
}

export function isMcpTool(name: string): boolean {
    return availableTools.has(name);
}

export function disconnectAll(): void {
    for (const [name, transport] of transports) {
        transport.close().catch(() => { });
        transports.delete(name);
    }
    clients.clear();
    availableTools.clear();
}
