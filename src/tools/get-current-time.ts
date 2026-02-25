import type OpenAI from "openai";

// ─── Tool: get_current_time ─────────────────────────────

export const definition: OpenAI.Chat.Completions.ChatCompletionTool = {
    type: "function",
    function: {
        name: "get_current_time",
        description:
            "Returns the current date and time. Optionally accepts a timezone (IANA format, e.g. 'America/New_York').",
        parameters: {
            type: "object",
            properties: {
                timezone: {
                    type: "string",
                    description:
                        "IANA timezone identifier (e.g. 'Asia/Kolkata', 'America/New_York'). Defaults to system timezone.",
                },
            },
            required: [],
        },
    },
};

export function execute(input: { timezone?: string }): string {
    const tz = input.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone;

    try {
        const now = new Date();
        const formatted = now.toLocaleString("en-US", {
            timeZone: tz,
            weekday: "long",
            year: "numeric",
            month: "long",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            timeZoneName: "short",
        });

        return JSON.stringify({
            iso: now.toISOString(),
            formatted,
            timezone: tz,
            unix: Math.floor(now.getTime() / 1000),
        });
    } catch {
        return JSON.stringify({ error: `Invalid timezone: "${tz}"` });
    }
}
