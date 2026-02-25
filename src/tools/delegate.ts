import type OpenAI from "openai";
import { delegateTask, listAgents } from "../agents/hub.js";

// ─── Delegate Tool ──────────────────────────────────────
// Exposed to the main agent so it can delegate tasks to subagents.

export const delegateDefinition: OpenAI.Chat.Completions.ChatCompletionTool = {
    type: "function",
    function: {
        name: "delegate_task",
        description:
            "Delegate a task to a specialized subagent. Call list_agents first to see available agents and their specializations. The subagent will independently use its own tools to complete the task and return the result.",
        parameters: {
            type: "object",
            properties: {
                agent_id: {
                    type: "string",
                    description: "The ID of the subagent to delegate to (e.g. 'sanity-writer')",
                },
                task: {
                    type: "string",
                    description:
                        "Clear description of the task for the subagent. Be specific about what you want done.",
                },
                context: {
                    type: "string",
                    description: "Optional additional context from the conversation to help the subagent.",
                },
            },
            required: ["agent_id", "task"],
        },
    },
};

export const listAgentsDefinition: OpenAI.Chat.Completions.ChatCompletionTool = {
    type: "function",
    function: {
        name: "list_agents",
        description:
            "List all available subagents and their specializations. Use this to discover which agents can be delegated tasks.",
        parameters: {
            type: "object",
            properties: {},
        },
    },
};

export async function executeDelegateTask(input: {
    agent_id: string;
    task: string;
    context?: string;
}): Promise<string> {
    return await delegateTask(input.agent_id, input.task, input.context);
}

export function executeListAgents(): string {
    return listAgents();
}
