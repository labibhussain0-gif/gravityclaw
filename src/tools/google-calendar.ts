import { google } from "googleapis";
import type OpenAI from "openai";
import { getGoogleAuth } from "../services/google-auth.js";

// ─── Google Calendar Tools ──────────────────────────────

function getCalendar() {
    const auth = getGoogleAuth();
    if (!auth) throw new Error("Google not configured. Run: node scripts/google-auth.mjs");
    return google.calendar({ version: "v3", auth });
}

// ── list_events ─────────────────────────────────────────

export const listEventsDefinition: OpenAI.Chat.Completions.ChatCompletionTool = {
    type: "function",
    function: {
        name: "calendar_list_events",
        description:
            "List upcoming events from Google Calendar. Returns events in chronological order.",
        parameters: {
            type: "object",
            properties: {
                max_results: {
                    type: "number",
                    description: "Maximum number of events to return (default: 10).",
                },
                time_min: {
                    type: "string",
                    description:
                        "Start of time range (ISO 8601, e.g. '2025-03-01T00:00:00Z'). Defaults to now.",
                },
                time_max: {
                    type: "string",
                    description: "End of time range (ISO 8601). Optional.",
                },
                calendar_id: {
                    type: "string",
                    description: "Calendar ID (default: 'primary').",
                },
            },
        },
    },
};

export async function executeListEvents(input: {
    max_results?: number;
    time_min?: string;
    time_max?: string;
    calendar_id?: string;
}): Promise<string> {
    try {
        const cal = getCalendar();
        const res = await cal.events.list({
            calendarId: input.calendar_id || "primary",
            timeMin: input.time_min || new Date().toISOString(),
            timeMax: input.time_max || undefined,
            maxResults: input.max_results || 10,
            singleEvents: true,
            orderBy: "startTime",
        });

        const events = (res.data.items || []).map((e) => ({
            id: e.id,
            title: e.summary,
            start: e.start?.dateTime || e.start?.date,
            end: e.end?.dateTime || e.end?.date,
            location: e.location,
            description: e.description?.slice(0, 200),
            attendees: e.attendees?.map((a) => a.email).slice(0, 5),
        }));

        return JSON.stringify({ count: events.length, events }, null, 2);
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return JSON.stringify({ error: `Calendar list failed: ${msg}` });
    }
}

// ── create_event ────────────────────────────────────────

export const createEventDefinition: OpenAI.Chat.Completions.ChatCompletionTool = {
    type: "function",
    function: {
        name: "calendar_create_event",
        description:
            "Create a new event on Google Calendar.",
        parameters: {
            type: "object",
            properties: {
                title: { type: "string", description: "Event title/summary." },
                start_time: {
                    type: "string",
                    description: "Start time in ISO 8601 format (e.g. '2025-03-15T10:00:00+05:30').",
                },
                end_time: {
                    type: "string",
                    description: "End time in ISO 8601 format.",
                },
                description: { type: "string", description: "Event description (optional)." },
                location: { type: "string", description: "Event location (optional)." },
                attendees: {
                    type: "array",
                    items: { type: "string" },
                    description: "Email addresses of attendees (optional).",
                },
                calendar_id: { type: "string", description: "Calendar ID (default: 'primary')." },
            },
            required: ["title", "start_time", "end_time"],
        },
    },
};

export async function executeCreateEvent(input: {
    title: string;
    start_time: string;
    end_time: string;
    description?: string;
    location?: string;
    attendees?: string[];
    calendar_id?: string;
}): Promise<string> {
    try {
        const cal = getCalendar();
        const res = await cal.events.insert({
            calendarId: input.calendar_id || "primary",
            requestBody: {
                summary: input.title,
                description: input.description,
                location: input.location,
                start: { dateTime: input.start_time },
                end: { dateTime: input.end_time },
                attendees: input.attendees?.map((email) => ({ email })),
            },
        });

        return JSON.stringify({
            success: true,
            id: res.data.id,
            title: res.data.summary,
            link: res.data.htmlLink,
            message: `Created event: "${res.data.summary}"`,
        });
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return JSON.stringify({ error: `Create event failed: ${msg}` });
    }
}

// ── update_event ────────────────────────────────────────

export const updateEventDefinition: OpenAI.Chat.Completions.ChatCompletionTool = {
    type: "function",
    function: {
        name: "calendar_update_event",
        description: "Update an existing Google Calendar event.",
        parameters: {
            type: "object",
            properties: {
                event_id: { type: "string", description: "The event ID to update." },
                title: { type: "string", description: "New title (optional)." },
                start_time: { type: "string", description: "New start time ISO 8601 (optional)." },
                end_time: { type: "string", description: "New end time ISO 8601 (optional)." },
                description: { type: "string", description: "New description (optional)." },
                location: { type: "string", description: "New location (optional)." },
                calendar_id: { type: "string", description: "Calendar ID (default: 'primary')." },
            },
            required: ["event_id"],
        },
    },
};

export async function executeUpdateEvent(input: {
    event_id: string;
    title?: string;
    start_time?: string;
    end_time?: string;
    description?: string;
    location?: string;
    calendar_id?: string;
}): Promise<string> {
    try {
        const cal = getCalendar();
        const patch: Record<string, unknown> = {};
        if (input.title) patch.summary = input.title;
        if (input.description !== undefined) patch.description = input.description;
        if (input.location !== undefined) patch.location = input.location;
        if (input.start_time) patch.start = { dateTime: input.start_time };
        if (input.end_time) patch.end = { dateTime: input.end_time };

        const res = await cal.events.patch({
            calendarId: input.calendar_id || "primary",
            eventId: input.event_id,
            requestBody: patch,
        });

        return JSON.stringify({
            success: true,
            id: res.data.id,
            title: res.data.summary,
            message: `Updated event: "${res.data.summary}"`,
        });
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return JSON.stringify({ error: `Update event failed: ${msg}` });
    }
}

// ── delete_event ────────────────────────────────────────

export const deleteEventDefinition: OpenAI.Chat.Completions.ChatCompletionTool = {
    type: "function",
    function: {
        name: "calendar_delete_event",
        description: "Delete an event from Google Calendar.",
        parameters: {
            type: "object",
            properties: {
                event_id: { type: "string", description: "The event ID to delete." },
                calendar_id: { type: "string", description: "Calendar ID (default: 'primary')." },
            },
            required: ["event_id"],
        },
    },
};

export async function executeDeleteEvent(input: {
    event_id: string;
    calendar_id?: string;
}): Promise<string> {
    try {
        const cal = getCalendar();
        await cal.events.delete({
            calendarId: input.calendar_id || "primary",
            eventId: input.event_id,
        });
        return JSON.stringify({ success: true, message: `Deleted event ${input.event_id}` });
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return JSON.stringify({ error: `Delete event failed: ${msg}` });
    }
}

// ── Exports ─────────────────────────────────────────────

export const definitions = [
    listEventsDefinition,
    createEventDefinition,
    updateEventDefinition,
    deleteEventDefinition,
];
