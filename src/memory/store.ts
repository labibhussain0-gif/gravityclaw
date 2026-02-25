import { getDb } from "./db.js";

// ─── Memory Store ───────────────────────────────────────
// CRUD operations for long-term memories + sessions.

export interface Memory {
    id: number;
    chatId: number;
    category: string;
    content: string;
    importance: number;
    accessCount: number;
    createdAt: string;
}

// ── Sessions ──

export function startSession(chatId: number): number {
    const db = getDb();
    const result = db.prepare("INSERT INTO sessions (chat_id) VALUES (?)").run(chatId);
    return Number(result.lastInsertRowid);
}

export function endSession(sessionId: number, summary?: string): void {
    const db = getDb();
    db.prepare(
        "UPDATE sessions SET ended_at = datetime('now'), summary = ? WHERE id = ?"
    ).run(summary || null, sessionId);
}

export function getActiveSession(chatId: number): number {
    const db = getDb();
    const row = db
        .prepare("SELECT id FROM sessions WHERE chat_id = ? AND ended_at IS NULL ORDER BY id DESC LIMIT 1")
        .get(chatId) as { id: number } | undefined;

    if (row) return row.id;
    return startSession(chatId);
}

// ── Messages ──

export function saveMessage(
    sessionId: number,
    chatId: number,
    role: string,
    content: string
): void {
    const db = getDb();
    const tokensEst = Math.ceil(content.length / 4); // rough estimate
    db.prepare(
        "INSERT INTO messages (session_id, chat_id, role, content, tokens_est) VALUES (?, ?, ?, ?, ?)"
    ).run(sessionId, chatId, role, content, tokensEst);
}

export function getRecentMessages(
    chatId: number,
    limit: number = 50
): Array<{ role: string; content: string }> {
    const db = getDb();
    const rows = db
        .prepare(
            "SELECT role, content FROM messages WHERE chat_id = ? ORDER BY created_at DESC LIMIT ?"
        )
        .all(chatId, limit) as Array<{ role: string; content: string }>;

    return rows.reverse(); // chronological order
}

export function getSessionTokenCount(sessionId: number): number {
    const db = getDb();
    const row = db
        .prepare("SELECT COALESCE(SUM(tokens_est), 0) as total FROM messages WHERE session_id = ?")
        .get(sessionId) as { total: number };
    return row.total;
}

export function clearSessionMessages(chatId: number): void {
    const db = getDb();
    const session = db
        .prepare("SELECT id FROM sessions WHERE chat_id = ? AND ended_at IS NULL ORDER BY id DESC LIMIT 1")
        .get(chatId) as { id: number } | undefined;

    if (session) {
        db.prepare("DELETE FROM messages WHERE session_id = ?").run(session.id);
    }
}

// ── Memories (long-term) ──

export function addMemory(
    chatId: number,
    content: string,
    category: string = "fact",
    importance: number = 0.5
): number {
    const db = getDb();
    const result = db.prepare(
        "INSERT INTO memories (chat_id, content, category, importance) VALUES (?, ?, ?, ?)"
    ).run(chatId, content, category, importance);
    return Number(result.lastInsertRowid);
}

export function searchMemories(
    chatId: number,
    query: string,
    limit: number = 10
): Memory[] {
    const db = getDb();

    // FTS5 search with BM25 ranking
    const rows = db.prepare(`
    SELECT m.id, m.chat_id as chatId, m.category, m.content,
           m.importance, m.access_count as accessCount, m.created_at as createdAt
    FROM memories m
    JOIN memories_fts f ON m.id = f.rowid
    WHERE f.memories_fts MATCH ? AND m.chat_id = ?
    ORDER BY rank
    LIMIT ?
  `).all(query, chatId, limit) as Memory[];

    // Bump access count
    for (const mem of rows) {
        db.prepare(
            "UPDATE memories SET access_count = access_count + 1, last_accessed = datetime('now') WHERE id = ?"
        ).run(mem.id);
    }

    return rows;
}

export function getTopMemories(chatId: number, limit: number = 20): Memory[] {
    const db = getDb();
    return db.prepare(`
    SELECT id, chat_id as chatId, category, content, importance,
           access_count as accessCount, created_at as createdAt
    FROM memories
    WHERE chat_id = ?
    ORDER BY importance DESC, access_count DESC
    LIMIT ?
  `).all(chatId, limit) as Memory[];
}

export function deleteMemory(id: number): void {
    const db = getDb();
    db.prepare("DELETE FROM memories WHERE id = ?").run(id);
}

export function getMemoryCount(chatId: number): number {
    const db = getDb();
    const row = db
        .prepare("SELECT COUNT(*) as count FROM memories WHERE chat_id = ?")
        .get(chatId) as { count: number };
    return row.count;
}

export function getUsageStats(chatId: number): {
    memories: number;
    messages: number;
    sessions: number;
} {
    const db = getDb();
    const memories = (db.prepare("SELECT COUNT(*) as c FROM memories WHERE chat_id = ?").get(chatId) as { c: number }).c;
    const messages = (db.prepare("SELECT COUNT(*) as c FROM messages WHERE chat_id = ?").get(chatId) as { c: number }).c;
    const sessions = (db.prepare("SELECT COUNT(*) as c FROM sessions WHERE chat_id = ?").get(chatId) as { c: number }).c;
    return { memories, messages, sessions };
}
