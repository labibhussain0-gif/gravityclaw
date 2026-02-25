import type OpenAI from "openai";
import cron from "node-cron";
import { getDb } from "../memory/db.js";
import { mkdirSync } from "node:fs";

// ─── Scheduled Tasks (Cron) ─────────────────────────────
// Persistent scheduler backed by SQLite.
// Supports cron expressions and natural language scheduling.

// Initialize schedule table
export function initSchedulerTables(): void {
    const db = getDb();
    db.exec(`
    CREATE TABLE IF NOT EXISTS scheduled_tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chat_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      cron_expr TEXT NOT NULL,
      message TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      last_run TEXT,
      run_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_sched_chat ON scheduled_tasks(chat_id, active);
  `);
}

// Active cron jobs
const activeJobs = new Map<number, cron.ScheduledTask>();

// Callback for when a scheduled task fires
type TaskCallback = (chatId: number, message: string) => void;
let onTaskFired: TaskCallback | null = null;

export function setTaskCallback(cb: TaskCallback): void {
    onTaskFired = cb;
}

// ── Load and start persisted tasks ──

export function loadScheduledTasks(): void {
    const db = getDb();
    const tasks = db.prepare(
        "SELECT * FROM scheduled_tasks WHERE active = 1"
    ).all() as Array<{
        id: number;
        chat_id: number;
        name: string;
        cron_expr: string;
        message: string;
    }>;

    for (const task of tasks) {
        startCronJob(task.id, task.chat_id, task.cron_expr, task.message);
    }

    if (tasks.length > 0) {
        console.log(`  ⏰ Loaded ${tasks.length} scheduled task(s)`);
    }
}

function startCronJob(
    id: number,
    chatId: number,
    cronExpr: string,
    message: string
): void {
    // Stop existing job if any
    const existingJob = activeJobs.get(id);
    if (existingJob) existingJob.stop();

    const job = cron.schedule(cronExpr, () => {
        console.log(`  ⏰ Task #${id} fired: ${message.slice(0, 60)}`);

        // Update run count
        const db = getDb();
        db.prepare(
            "UPDATE scheduled_tasks SET last_run = datetime('now'), run_count = run_count + 1 WHERE id = ?"
        ).run(id);

        // Notify
        if (onTaskFired) {
            onTaskFired(chatId, message);
        }
    });

    activeJobs.set(id, job);
}

// ── Tool definitions ──

export const definitions: OpenAI.Chat.Completions.ChatCompletionTool[] = [
    {
        type: "function",
        function: {
            name: "schedule_task",
            description:
                "Schedule a recurring task. The bot will notify the user when it fires. Supports cron expressions or simple intervals.",
            parameters: {
                type: "object",
                properties: {
                    name: { type: "string", description: "Short name for the task" },
                    schedule: {
                        type: "string",
                        description:
                            'Cron expression (e.g. "0 9 * * *" for daily at 9am, "*/30 * * * *" for every 30 min) or natural language like "every hour", "daily at 9am"',
                    },
                    message: {
                        type: "string",
                        description: "The message/reminder to send when the task fires.",
                    },
                },
                required: ["name", "schedule", "message"],
            },
        },
    },
    {
        type: "function",
        function: {
            name: "list_tasks",
            description: "List all scheduled tasks for this chat.",
            parameters: { type: "object", properties: {} },
        },
    },
    {
        type: "function",
        function: {
            name: "delete_task",
            description: "Delete a scheduled task by ID.",
            parameters: {
                type: "object",
                properties: {
                    task_id: { type: "number", description: "Task ID to delete" },
                },
                required: ["task_id"],
            },
        },
    },
];

// ── Tool executors ──

export function executeScheduleTask(
    input: { name: string; schedule: string; message: string },
    chatId: number
): string {
    // Convert natural language to cron (simple cases)
    const cronExpr = toCron(input.schedule);

    if (!cron.validate(cronExpr)) {
        return JSON.stringify({
            error: `Invalid schedule: "${input.schedule}" → "${cronExpr}". Use cron format like "0 9 * * *"`,
        });
    }

    const db = getDb();
    const result = db.prepare(
        "INSERT INTO scheduled_tasks (chat_id, name, cron_expr, message) VALUES (?, ?, ?, ?)"
    ).run(chatId, input.name, cronExpr, input.message);

    const id = Number(result.lastInsertRowid);
    startCronJob(id, chatId, cronExpr, input.message);

    return JSON.stringify({
        created: true,
        id,
        name: input.name,
        cron: cronExpr,
        message: input.message,
    });
}

export function executeListTasks(chatId: number): string {
    const db = getDb();
    const tasks = db.prepare(
        "SELECT id, name, cron_expr, message, active, last_run, run_count FROM scheduled_tasks WHERE chat_id = ?"
    ).all(chatId);

    return JSON.stringify({ tasks });
}

export function executeDeleteTask(input: { task_id: number }): string {
    const db = getDb();
    db.prepare("DELETE FROM scheduled_tasks WHERE id = ?").run(input.task_id);

    const job = activeJobs.get(input.task_id);
    if (job) {
        job.stop();
        activeJobs.delete(input.task_id);
    }

    return JSON.stringify({ deleted: true, id: input.task_id });
}

// ── Natural language → cron ──

function toCron(input: string): string {
    const lower = input.trim().toLowerCase();

    // Already a cron expression?
    if (/^[\d\*\/\-\,\s]+$/.test(lower) && lower.split(/\s+/).length >= 5) {
        return lower;
    }

    // Simple patterns
    if (lower === "every minute") return "* * * * *";
    if (lower === "every hour" || lower === "hourly") return "0 * * * *";

    const everyMinMatch = lower.match(/every (\d+) min/);
    if (everyMinMatch) return `*/${everyMinMatch[1]} * * * *`;

    const everyHourMatch = lower.match(/every (\d+) hour/);
    if (everyHourMatch) return `0 */${everyHourMatch[1]} * * *`;

    const dailyAtMatch = lower.match(/daily at (\d{1,2})(?::(\d{2}))?\s*(am|pm)?/);
    if (dailyAtMatch) {
        let hour = parseInt(dailyAtMatch[1]);
        const min = dailyAtMatch[2] ? parseInt(dailyAtMatch[2]) : 0;
        if (dailyAtMatch[3] === "pm" && hour < 12) hour += 12;
        if (dailyAtMatch[3] === "am" && hour === 12) hour = 0;
        return `${min} ${hour} * * *`;
    }

    if (lower === "daily" || lower === "every day") return "0 9 * * *";
    if (lower === "weekly" || lower === "every week") return "0 9 * * 1";
    if (lower === "monthly" || lower === "every month") return "0 9 1 * *";

    // Fallback: return as-is (let cron.validate catch it)
    return input;
}
