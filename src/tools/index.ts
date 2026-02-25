import type OpenAI from "openai";
import { features } from "../config.js";
import * as getCurrentTime from "./get-current-time.js";
import * as thinkDeeper from "./think-deeper.js";
import * as translate from "./translate.js";
import * as analyzeImage from "./analyze-image.js";
import * as analyzeText from "./analyze-text.js";
import * as memory from "./memory.js";
import * as graph from "./graph.js";
import * as webSearch from "./web-search.js";
import * as browser from "./browser.js";
import * as scheduler from "./scheduler.js";
import * as skills from "./skills.js";
import * as allowlist from "../security/allowlist.js";
import * as sandbox from "../security/sandbox.js";
import * as delegate from "./delegate.js";
import * as gcal from "./google-calendar.js";
import * as gmail from "./google-gmail.js";
import * as gdrive from "./google-drive.js";
import { getMcpToolDefinitions, executeMcpTool, isMcpTool } from "./mcp-bridge.js";

// ─── Tool Registry ──────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ToolHandler = (input: Record<string, any>, chatId: number) => string | Promise<string>;

const handlers = new Map<string, ToolHandler>([
    ["get_current_time", (input) => getCurrentTime.execute(input as { timezone?: string })],
    // Memory tools
    ["remember", (input, chatId) => memory.executeRemember(input as { content: string; category?: string; importance?: number }, chatId)],
    ["recall", (input, chatId) => memory.executeRecall(input as { query: string }, chatId)],
    ["forget", (input) => memory.executeForget(input as { memory_id: number })],
    // Graph tools
    ["graph_add", (input, chatId) => graph.executeGraphAdd(input as { name: string; type: string; properties?: Record<string, string>; link_to?: string; link_type?: string }, chatId)],
    ["graph_query", (input, chatId) => graph.executeGraphQuery(input as { name: string; depth?: number }, chatId)],
    ["graph_search", (input, chatId) => graph.executeGraphSearch(input as { query: string; type?: string }, chatId)],
    // Web search
    ["web_search", (input) => webSearch.execute(input as { query: string; num_results?: number })],
    // Browser
    ["browse_url", (input) => browser.executeBrowseUrl(input as { url: string; wait_for?: string })],
    ["browse_screenshot", (input) => browser.executeBrowseScreenshot(input as { url: string })],
    // Scheduler
    ["schedule_task", (input, chatId) => scheduler.executeScheduleTask(input as { name: string; schedule: string; message: string }, chatId)],
    ["list_tasks", (_input, chatId) => scheduler.executeListTasks(chatId)],
    ["delete_task", (input) => scheduler.executeDeleteTask(input as { task_id: number })],
    // Skills
    ["use_skill", (input) => skills.executeUseSkill(input as { skill_name: string })],
    ["list_skills", () => skills.executeListSkills()],
    // Security / Execution
    ["run_command", (input) => allowlist.execute(input as { command: string })],
    ["run_python", (input) => sandbox.executePython(input as { code: string })],
    ["run_node", (input) => sandbox.executeNode(input as { code: string })],
    // Multi-agent delegation
    ["delegate_task", (input) => delegate.executeDelegateTask(input as { agent_id: string; task: string; context?: string })],
    ["list_agents", () => delegate.executeListAgents()],
    // Google Calendar
    ["calendar_list_events", (input) => gcal.executeListEvents(input as { max_results?: number; time_min?: string; time_max?: string; calendar_id?: string })],
    ["calendar_create_event", (input) => gcal.executeCreateEvent(input as { title: string; start_time: string; end_time: string; description?: string; location?: string; attendees?: string[]; calendar_id?: string })],
    ["calendar_update_event", (input) => gcal.executeUpdateEvent(input as { event_id: string; title?: string; start_time?: string; end_time?: string; description?: string; location?: string; calendar_id?: string })],
    ["calendar_delete_event", (input) => gcal.executeDeleteEvent(input as { event_id: string; calendar_id?: string })],
    // Gmail
    ["gmail_list_messages", (input) => gmail.executeListMessages(input as { max_results?: number; query?: string })],
    ["gmail_read_message", (input) => gmail.executeReadMessage(input as { message_id: string })],
    ["gmail_send_message", (input) => gmail.executeSendMessage(input as { to: string; subject: string; body: string; cc?: string })],
    ["gmail_search", (input) => gmail.executeSearch(input as { query: string; max_results?: number })],
    // Google Drive
    ["drive_list_files", (input) => gdrive.executeListFiles(input as { max_results?: number; query?: string; folder_id?: string })],
    ["drive_read_file", (input) => gdrive.executeReadFile(input as { file_id: string })],
    ["drive_create_file", (input) => gdrive.executeCreateFile(input as { name: string; content: string; mime_type?: string; folder_id?: string })],
    ["drive_search", (input) => gdrive.executeSearch(input as { query: string; max_results?: number })],
]);

// Always-available tools
const standardTools: OpenAI.Chat.Completions.ChatCompletionTool[] = [
    getCurrentTime.definition,
    ...memory.definitions,
    ...graph.definitions,
    webSearch.definition,
    ...browser.definitions,
    ...scheduler.definitions,
    skills.definition,
    skills.listDefinition,
    allowlist.definition,
    sandbox.pythonDefinition,
    sandbox.nodeDefinition,
    delegate.delegateDefinition,
    delegate.listAgentsDefinition,
    ...gcal.definitions,
    ...gmail.definitions,
    ...gdrive.definitions,
];

// Conditionally register Azure tools
if (features.translator) {
    handlers.set("translate", (input) =>
        translate.execute(input as { text: string; to: string; from?: string })
    );
    standardTools.push(translate.definition);
}

if (features.vision) {
    handlers.set("analyze_image", (input, chatId) =>
        analyzeImage.execute(input as { question?: string }, chatId)
    );
    standardTools.push(analyzeImage.definition);
}

if (features.language) {
    handlers.set("analyze_text", (input) =>
        analyzeText.execute(input as { text: string; features?: string[] })
    );
    standardTools.push(analyzeText.definition);
}

/** Fast model tools — includes think_deeper + MCP tools */
export function getFastModelTools(): OpenAI.Chat.Completions.ChatCompletionTool[] {
    return [...standardTools, thinkDeeper.definition, ...getMcpToolDefinitions()];
}

/** Deep model tools — no routing tool + MCP tools */
export function getDeepModelTools(): OpenAI.Chat.Completions.ChatCompletionTool[] {
    return [...standardTools, ...getMcpToolDefinitions()];
}

// Keep static exports for backward compatibility
export const fastModelTools = getFastModelTools();
export const deepModelTools = getDeepModelTools();

/** Execute a tool by name */
export async function executeTool(
    name: string,
    input: Record<string, unknown>,
    chatId: number = 0
): Promise<string> {
    // Check MCP tools first
    if (isMcpTool(name)) {
        return await executeMcpTool(name, input);
    }

    const handler = handlers.get(name);
    if (!handler) {
        return JSON.stringify({ error: `Unknown tool: "${name}"` });
    }

    try {
        return await handler(input, chatId);
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return JSON.stringify({ error: `Tool "${name}" failed: ${message}` });
    }
}

export { storePhoto, hasPhoto } from "./analyze-image.js";
