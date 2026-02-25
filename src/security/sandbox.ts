import type OpenAI from "openai";
import { DefaultAzureCredential } from "@azure/identity";

// ─── Azure Container Apps Dynamic Sessions ────────────────
// Instead of running raw code on the agent's host (which is insecure and
// can break the agent itself), we send Python or Node.js code to an 
// ephemeral, isolated Azure Container Apps Dynamic Session.

let credential: DefaultAzureCredential | null = null;

// The management endpoint for your dynamic sessions pool.
// Format: https://<pool-name>.<region>.azurecontainerapps.io
const poolManagementEndpoint = process.env.AZURE_SESSION_POOL_ENDPOINT;

if (poolManagementEndpoint) {
    try {
        credential = new DefaultAzureCredential();
        console.log(`  📦 Azure Dynamic Sessions Sandbox ready (${poolManagementEndpoint})`);
    } catch (err) {
        console.error("  ⚠️ Failed to init Azure Credentials for Sandbox:", err);
    }
}

interface SandboxExecuteResult {
    $id: string;
    result: unknown;
    status: string;
    stdout: string;
    stderr: string;
    error: {
        message: string;
    } | null;
}

/**
 * Execute arbitrary code in the secure Azure Sandbox.
 */
async function executeInSandbox(
    language: "python" | "node",
    code: string
): Promise<string> {
    if (!poolManagementEndpoint || !credential) {
        return JSON.stringify({
            error: "Sandbox is not configured. Ask the user to provide AZURE_SESSION_POOL_ENDPOINT in the environment file."
        });
    }

    try {
        // We use a predefined generic session ID for the agent
        const sessionId = "gravity-claw-agent-session";

        // Dynamic Sessions API route
        // Depends on whether it's Python or Node, but the code structure is 
        // similar. The Azure standard endpoint:
        // /code/execute?api-version=2024-02-02-preview&identifier=...
        const url = `${poolManagementEndpoint}/code/execute?api-version=2024-02-02-preview&identifier=${sessionId}`;

        // Get the OAuth token using the proper scope for Azure Apps
        const token = await credential.getToken("https://dynamicsessions.io/.default");

        const requestBody = {
            properties: {
                codeInputType: "inline",
                executionType: "synchronous",
                code: code
            }
        };

        const res = await fetch(url, {
            method: "POST",
            headers: {
                "Authorization": `Bearer ${token.token}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify(requestBody)
        });

        if (!res.ok) {
            const errText = await res.text();
            throw new Error(`Azure HTTP ${res.status}: ${errText}`);
        }

        const rawData = await res.json();
        // Unwrap Azure wrapper
        const data = rawData.properties || rawData;

        // Format the output clearly for the agent
        let output = "";

        if (data.stdout && typeof data.stdout === "string" && data.stdout.trim()) {
            output += `[STDOUT]\n${data.stdout.trim()}\n`;
        }

        if (data.stderr && typeof data.stderr === "string" && data.stderr.trim()) {
            output += `[STDERR]\n${data.stderr.trim()}\n`;
        }

        if (data.error && data.error.message) {
            output += `[ERROR]\n${data.error.message}\n`;
        }

        if (data.result !== undefined && data.result !== null && data.result !== "") {
            output += `[RESULT]\n${JSON.stringify(data.result, null, 2)}\n`;
        }

        return output.trim() || "Code executed successfully with no output.";

    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return JSON.stringify({ error: `Sandbox execution failed: ${msg}` });
    }
}

// ─── Tool Definitions ───────────────────────────────────

export const pythonDefinition: OpenAI.Chat.Completions.ChatCompletionTool = {
    type: "function",
    function: {
        name: "run_python",
        description: "Run safely sandboxed Python code in the cloud (Azure Dynamic Sessions). Useful for math, data analysis, or processing tasks that shouldn't run directly on the host.",
        parameters: {
            type: "object",
            properties: {
                code: {
                    type: "string",
                    description: "The complete Python script snippet to run."
                },
            },
            required: ["code"],
        },
    },
};

export const nodeDefinition: OpenAI.Chat.Completions.ChatCompletionTool = {
    type: "function",
    function: {
        name: "run_node",
        description: "Run safely sandboxed Node.js/JavaScript code in the cloud (Azure Dynamic Sessions).",
        parameters: {
            type: "object",
            properties: {
                code: {
                    type: "string",
                    description: "The complete Node.js script snippet to run."
                },
            },
            required: ["code"],
        },
    },
};

// ─── Tool Handlers ──────────────────────────────────────

export async function executePython(input: { code: string }): Promise<string> {
    return executeInSandbox("python", input.code);
}

export async function executeNode(input: { code: string }): Promise<string> {
    return executeInSandbox("node", input.code);
}
