import type OpenAI from "openai";
import {
    addEntity,
    addRelationship,
    findEntity,
    searchEntities,
    traverseGraph,
    getRelationships,
} from "../memory/graph.js";

// ─── Tools: Knowledge Graph ─────────────────────────────
// Let the LLM build and query a graph of interconnected entities.

export const definitions: OpenAI.Chat.Completions.ChatCompletionTool[] = [
    {
        type: "function",
        function: {
            name: "graph_add",
            description:
                "Add an entity to the knowledge graph AND optionally link it to another entity. Use this to build a web of connected knowledge about people, projects, concepts, etc.",
            parameters: {
                type: "object",
                properties: {
                    name: { type: "string", description: "Entity name (e.g. 'John', 'Project Alpha')" },
                    type: {
                        type: "string",
                        enum: ["person", "project", "company", "concept", "place", "tool", "thing"],
                        description: "Type of entity",
                    },
                    properties: {
                        type: "object",
                        description: "Additional key-value properties (e.g. {\"role\": \"CTO\", \"email\": \"john@co.com\"})",
                    },
                    link_to: { type: "string", description: "Name of another entity to link to (optional)" },
                    link_type: {
                        type: "string",
                        description: "Relationship type (e.g. 'works_at', 'knows', 'uses', 'part_of')",
                    },
                },
                required: ["name", "type"],
            },
        },
    },
    {
        type: "function",
        function: {
            name: "graph_query",
            description:
                "Query the knowledge graph. Find an entity and explore its connections. Returns the entity + all linked entities up to 2 levels deep.",
            parameters: {
                type: "object",
                properties: {
                    name: { type: "string", description: "Entity name to look up" },
                    depth: { type: "number", description: "Traversal depth (1-3, default 2)" },
                },
                required: ["name"],
            },
        },
    },
    {
        type: "function",
        function: {
            name: "graph_search",
            description: "Search for entities by name (partial match) and optionally filter by type.",
            parameters: {
                type: "object",
                properties: {
                    query: { type: "string", description: "Search query" },
                    type: { type: "string", description: "Filter by entity type" },
                },
                required: ["query"],
            },
        },
    },
];

export function executeGraphAdd(
    input: {
        name: string;
        type: string;
        properties?: Record<string, string>;
        link_to?: string;
        link_type?: string;
    },
    chatId: number
): string {
    const entityId = addEntity(chatId, input.name, input.type, input.properties || {});

    let linked = false;
    if (input.link_to) {
        const target = findEntity(chatId, input.link_to);
        if (target) {
            addRelationship(entityId, target.id, input.link_type || "related_to");
            linked = true;
        }
    }

    return JSON.stringify({
        added: true,
        id: entityId,
        name: input.name,
        type: input.type,
        linked: linked ? input.link_to : null,
    });
}

export function executeGraphQuery(
    input: { name: string; depth?: number },
    chatId: number
): string {
    return traverseGraph(chatId, input.name, input.depth || 2);
}

export function executeGraphSearch(
    input: { query: string; type?: string },
    chatId: number
): string {
    const results = searchEntities(chatId, input.query, input.type);
    return JSON.stringify({
        entities: results.map((e) => ({
            id: e.id,
            name: e.name,
            type: e.type,
            properties: e.properties,
        })),
    });
}
