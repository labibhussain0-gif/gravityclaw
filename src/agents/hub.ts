import OpenAI from "openai";
import { config } from "../config.js";
import type { Subagent, SubagentResult } from "./subagent.js";

// ─── Hub (Orchestrator) ─────────────────────────────────
// The central coordinator of the multi-agent system.
// Maintains a registry of subagents and handles:
//   - Task delegation
//   - Performance review (LLM-generated feedback stored in SQLite)
//   - Agent discovery

const registry = new Map<string, Subagent>();

const reviewClient = new OpenAI({
    baseURL: config.fastEndpoint,
    apiKey: config.fastApiKey,
});

// ── Registry ────────────────────────────────────────────

export function registerAgent(agent: Subagent): void {
    registry.set(agent.id, agent);
    console.log(`  🤖 Registered subagent: ${agent.name} (${agent.id})`);
}

export function getAgent(id: string): Subagent | undefined {
    return registry.get(id);
}

export function listAgents(): string {
    if (registry.size === 0) {
        return JSON.stringify({ agents: [], message: "No subagents registered." });
    }

    const agents = [...registry.values()].map((a) => ({
        id: a.id,
        name: a.name,
        description: a.description,
    }));

    return JSON.stringify({ agents });
}

// ── Delegation ──────────────────────────────────────────

export async function delegateTask(
    agentId: string,
    task: string,
    context?: string
): Promise<string> {
    const agent = registry.get(agentId);
    if (!agent) {
        return JSON.stringify({
            error: `Unknown agent "${agentId}". Available: ${[...registry.keys()].join(", ") || "none"}`
        });
    }

    console.log(`  📋 Delegating to ${agent.name}: "${task.slice(0, 80)}${task.length > 80 ? "…" : ""}"`);

    const result = await agent.execute(task, context);

    console.log(`  📋 ${agent.name} finished (${result.iterations} iterations, ${result.success ? "✅" : "❌"})`);

    // Run async performance review (don't block the response)
    reviewPerformance(agent, task, result).catch((err) => {
        console.error(`  ⚠️ Performance review failed for ${agent.id}:`, err);
    });

    return JSON.stringify({
        agent: agent.name,
        success: result.success,
        output: result.output,
        toolsUsed: result.toolsUsed,
        iterations: result.iterations,
    });
}

// ── Performance Review ──────────────────────────────────

async function reviewPerformance(
    agent: Subagent,
    task: string,
    result: SubagentResult
): Promise<void> {
    try {
        const response = await reviewClient.chat.completions.create({
            model: config.fastModel,
            max_tokens: 200,
            messages: [
                {
                    role: "system",
                    content: `You are a senior manager reviewing a worker's output. Give a brief 1-2 sentence performance review. Be specific about what was good or what to improve. Be constructive.`,
                },
                {
                    role: "user",
                    content: `Agent: ${agent.name}\nTask: ${task}\nSuccess: ${result.success}\nTools used: ${result.toolsUsed.join(", ") || "none"}\nIterations: ${result.iterations}\n\nOutput:\n${result.output.slice(0, 500)}`,
                },
            ],
        });

        const feedback = response.choices[0]?.message?.content || "No feedback generated.";
        agent.saveFeedback(task, result.success, feedback);

        console.log(`  📝 Review for ${agent.name}: ${feedback.slice(0, 100)}…`);
    } catch (err) {
        console.error(`  ⚠️ Review generation failed:`, err);
    }
}
