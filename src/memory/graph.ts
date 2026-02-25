import { getDb } from "./db.js";

// ─── Knowledge Graph ────────────────────────────────────
// Store memories as interconnected entities with relationships.
// Built on SQLite — no external graph DB needed.

export interface Entity {
    id: number;
    chatId: number;
    name: string;
    type: string;
    properties: Record<string, string>;
    createdAt: string;
}

export interface Relationship {
    id: number;
    fromId: number;
    toId: number;
    type: string;
    properties: Record<string, string>;
}

// ── Schema ──

export function initGraphTables(): void {
    const db = getDb();
    db.exec(`
    CREATE TABLE IF NOT EXISTS entities (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chat_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'thing',
      properties TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS relationships (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      from_id INTEGER NOT NULL,
      to_id INTEGER NOT NULL,
      type TEXT NOT NULL DEFAULT 'related_to',
      properties TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (from_id) REFERENCES entities(id) ON DELETE CASCADE,
      FOREIGN KEY (to_id) REFERENCES entities(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_entities_chat ON entities(chat_id, type);
    CREATE INDEX IF NOT EXISTS idx_entities_name ON entities(chat_id, name);
    CREATE INDEX IF NOT EXISTS idx_rel_from ON relationships(from_id);
    CREATE INDEX IF NOT EXISTS idx_rel_to ON relationships(to_id);
  `);
}

// ── Entity CRUD ──

export function addEntity(
    chatId: number,
    name: string,
    type: string = "thing",
    properties: Record<string, string> = {}
): number {
    const db = getDb();
    // Upsert — update if same name+type exists
    const existing = db.prepare(
        "SELECT id FROM entities WHERE chat_id = ? AND name = ? COLLATE NOCASE AND type = ?"
    ).get(chatId, name, type) as { id: number } | undefined;

    if (existing) {
        db.prepare(
            "UPDATE entities SET properties = ?, updated_at = datetime('now') WHERE id = ?"
        ).run(JSON.stringify(properties), existing.id);
        return existing.id;
    }

    const result = db.prepare(
        "INSERT INTO entities (chat_id, name, type, properties) VALUES (?, ?, ?, ?)"
    ).run(chatId, name, type, JSON.stringify(properties));
    return Number(result.lastInsertRowid);
}

export function findEntity(chatId: number, name: string): Entity | null {
    const db = getDb();
    const row = db.prepare(
        "SELECT * FROM entities WHERE chat_id = ? AND name = ? COLLATE NOCASE LIMIT 1"
    ).get(chatId, name) as Record<string, unknown> | undefined;

    if (!row) return null;
    return {
        id: row.id as number,
        chatId: row.chat_id as number,
        name: row.name as string,
        type: row.type as string,
        properties: JSON.parse(row.properties as string),
        createdAt: row.created_at as string,
    };
}

export function searchEntities(
    chatId: number,
    query: string,
    type?: string
): Entity[] {
    const db = getDb();
    let sql = "SELECT * FROM entities WHERE chat_id = ? AND name LIKE ?";
    const params: unknown[] = [chatId, `%${query}%`];

    if (type) {
        sql += " AND type = ?";
        params.push(type);
    }
    sql += " LIMIT 20";

    return (db.prepare(sql).all(...params) as Array<Record<string, unknown>>).map((row) => ({
        id: row.id as number,
        chatId: row.chat_id as number,
        name: row.name as string,
        type: row.type as string,
        properties: JSON.parse(row.properties as string),
        createdAt: row.created_at as string,
    }));
}

// ── Relationships ──

export function addRelationship(
    fromId: number,
    toId: number,
    type: string = "related_to",
    properties: Record<string, string> = {}
): number {
    const db = getDb();
    // Avoid duplicates
    const existing = db.prepare(
        "SELECT id FROM relationships WHERE from_id = ? AND to_id = ? AND type = ?"
    ).get(fromId, toId, type) as { id: number } | undefined;

    if (existing) return existing.id;

    const result = db.prepare(
        "INSERT INTO relationships (from_id, to_id, type, properties) VALUES (?, ?, ?, ?)"
    ).run(fromId, toId, type, JSON.stringify(properties));
    return Number(result.lastInsertRowid);
}

export function getRelationships(entityId: number): Array<{
    direction: "to" | "from";
    relationship: string;
    entity: Entity;
}> {
    const db = getDb();

    const outgoing = db.prepare(`
    SELECT r.type as rel_type, r.properties as rel_props,
           e.id, e.chat_id, e.name, e.type, e.properties, e.created_at
    FROM relationships r
    JOIN entities e ON r.to_id = e.id
    WHERE r.from_id = ?
  `).all(entityId) as Array<Record<string, unknown>>;

    const incoming = db.prepare(`
    SELECT r.type as rel_type, r.properties as rel_props,
           e.id, e.chat_id, e.name, e.type, e.properties, e.created_at
    FROM relationships r
    JOIN entities e ON r.from_id = e.id
    WHERE r.to_id = ?
  `).all(entityId) as Array<Record<string, unknown>>;

    const results: Array<{ direction: "to" | "from"; relationship: string; entity: Entity }> = [];

    for (const row of outgoing) {
        results.push({
            direction: "to",
            relationship: row.rel_type as string,
            entity: {
                id: row.id as number,
                chatId: row.chat_id as number,
                name: row.name as string,
                type: row.type as string,
                properties: JSON.parse(row.properties as string),
                createdAt: row.created_at as string,
            },
        });
    }

    for (const row of incoming) {
        results.push({
            direction: "from",
            relationship: row.rel_type as string,
            entity: {
                id: row.id as number,
                chatId: row.chat_id as number,
                name: row.name as string,
                type: row.type as string,
                properties: JSON.parse(row.properties as string),
                createdAt: row.created_at as string,
            },
        });
    }

    return results;
}

// ── Graph Traversal ──

export function traverseGraph(
    chatId: number,
    startName: string,
    maxDepth: number = 2
): string {
    const start = findEntity(chatId, startName);
    if (!start) return JSON.stringify({ error: `Entity "${startName}" not found` });

    const visited = new Set<number>();
    const result: Array<{ entity: string; type: string; connections: string[] }> = [];

    function traverse(entityId: number, depth: number) {
        if (depth > maxDepth || visited.has(entityId)) return;
        visited.add(entityId);

        const rels = getRelationships(entityId);
        const node: { entity: string; type: string; connections: string[] } = {
            entity: "",
            type: "",
            connections: [],
        };

        // Find this entity's name
        const db = getDb();
        const entity = db.prepare("SELECT name, type FROM entities WHERE id = ?")
            .get(entityId) as { name: string; type: string } | undefined;
        if (!entity) return;

        node.entity = entity.name;
        node.type = entity.type;

        for (const rel of rels) {
            const arrow = rel.direction === "to" ? "→" : "←";
            node.connections.push(`${arrow} ${rel.relationship} ${arrow} ${rel.entity.name} (${rel.entity.type})`);

            if (!visited.has(rel.entity.id)) {
                traverse(rel.entity.id, depth + 1);
            }
        }

        result.push(node);
    }

    traverse(start.id, 0);
    return JSON.stringify({ graph: result });
}

export function getGraphStats(chatId: number): { entities: number; relationships: number } {
    const db = getDb();
    const entities = (db.prepare("SELECT COUNT(*) as c FROM entities WHERE chat_id = ?").get(chatId) as { c: number }).c;
    const relationships = (db.prepare(`
    SELECT COUNT(*) as c FROM relationships r
    JOIN entities e ON r.from_id = e.id
    WHERE e.chat_id = ?
  `).get(chatId) as { c: number }).c;
    return { entities, relationships };
}
