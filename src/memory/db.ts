import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import path from "node:path";

// ─── SQLite Database ────────────────────────────────────
// Single shared database file for all memory.
// Tables created on init; each module adds its own schema.

const DB_PATH = path.join(process.cwd(), "data", "gravity-claw.db");

let db: Database.Database | null = null;

export function getDb(): Database.Database {
  if (!db) {
    mkdirSync(path.dirname(DB_PATH), { recursive: true });

    db = new Database(DB_PATH);
    db.pragma("journal_mode = WAL");
    db.pragma("foreign_keys = ON");

    initTables(db);
    console.log(`  💾 SQLite database: ${DB_PATH}`);
  }
  return db;
}

function initTables(db: Database.Database): void {
  db.exec(`
    -- Conversation sessions
    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chat_id INTEGER NOT NULL,
      started_at TEXT NOT NULL DEFAULT (datetime('now')),
      ended_at TEXT,
      summary TEXT
    );

    -- Messages within sessions
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL,
      chat_id INTEGER NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('user', 'assistant', 'system', 'tool')),
      content TEXT NOT NULL,
      tokens_est INTEGER DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (session_id) REFERENCES sessions(id)
    );

    -- Long-term memories (facts, preferences, knowledge)
    CREATE TABLE IF NOT EXISTS memories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chat_id INTEGER NOT NULL,
      category TEXT NOT NULL DEFAULT 'fact',
      content TEXT NOT NULL,
      importance REAL NOT NULL DEFAULT 0.5,
      access_count INTEGER NOT NULL DEFAULT 0,
      last_accessed TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- Full-text search index on memories
    CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
      content, category, tokenize='porter'
    );

    -- Trigger to keep FTS in sync
    CREATE TRIGGER IF NOT EXISTS memories_ai AFTER INSERT ON memories BEGIN
      INSERT INTO memories_fts(rowid, content, category)
      VALUES (new.id, new.content, new.category);
    END;

    CREATE TRIGGER IF NOT EXISTS memories_au AFTER UPDATE ON memories BEGIN
      UPDATE memories_fts SET content = new.content, category = new.category
      WHERE rowid = new.id;
    END;

    CREATE TRIGGER IF NOT EXISTS memories_ad AFTER DELETE ON memories BEGIN
      DELETE FROM memories_fts WHERE rowid = old.id;
    END;

    -- Subagent performance feedback (Hub reviews stored here)
    CREATE TABLE IF NOT EXISTS agent_feedback (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      agent_id TEXT NOT NULL,
      task TEXT NOT NULL,
      success INTEGER NOT NULL DEFAULT 1,
      feedback TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- Indexes
    CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_memories_chat ON memories(chat_id, importance DESC);
    CREATE INDEX IF NOT EXISTS idx_sessions_chat ON sessions(chat_id, started_at DESC);
    CREATE INDEX IF NOT EXISTS idx_feedback_agent ON agent_feedback(agent_id, created_at DESC);
  `);
}

export function closeDb(): void {
  if (db) {
    db.close();
    db = null;
  }
}
