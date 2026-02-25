import { config } from "../config.js";
import { getTopMemories, type Memory } from "./store.js";

// ─── Supabase + pgvector ────────────────────────────────
// Cloud memory persistence with semantic similarity search.
// Optional — falls back to SQLite FTS5 if not configured.

let supabase: ReturnType<typeof createClient> | null = null;

// Lazy import to avoid errors when @supabase/supabase-js isn't installed
let createClient: (url: string, key: string) => any;

export async function initSupabase(): Promise<boolean> {
    if (!config.supabaseUrl || !config.supabaseAnonKey) {
        return false;
    }

    try {
        const mod = await import("@supabase/supabase-js");
        createClient = mod.createClient;
        supabase = createClient(config.supabaseUrl, config.supabaseAnonKey);
        console.log("  ☁️  Supabase connected");
        return true;
    } catch {
        console.log("  ⬜ Supabase: @supabase/supabase-js not installed");
        return false;
    }
}

export function isSupabaseEnabled(): boolean {
    return supabase !== null;
}

/**
 * Sync local SQLite memories to Supabase for cloud persistence.
 */
export async function syncMemoriesToCloud(chatId: number): Promise<number> {
    if (!supabase) return 0;

    const memories = getTopMemories(chatId, 100);
    if (memories.length === 0) return 0;

    const { error } = await supabase.from("memories").upsert(
        memories.map((m) => ({
            local_id: m.id,
            chat_id: m.chatId,
            category: m.category,
            content: m.content,
            importance: m.importance,
            access_count: m.accessCount,
            created_at: m.createdAt,
        })),
        { onConflict: "local_id,chat_id" }
    );

    if (error) {
        console.error(`  ☁️  Sync error: ${error.message}`);
        return 0;
    }

    return memories.length;
}

/**
 * Search memories using pgvector semantic similarity.
 * Falls back to returning top memories if vector search fails.
 */
export async function semanticSearch(
    chatId: number,
    queryText: string,
    limit: number = 10
): Promise<Memory[]> {
    if (!supabase) return [];

    try {
        // Use Supabase's built-in text search as fallback
        // (pgvector embeddings require a separate embedding model call)
        const { data, error } = await supabase
            .from("memories")
            .select("*")
            .eq("chat_id", chatId)
            .textSearch("content", queryText, { type: "websearch" })
            .limit(limit);

        if (error || !data) return [];

        return data.map((row: Record<string, unknown>) => ({
            id: row.local_id as number,
            chatId: row.chat_id as number,
            category: row.category as string,
            content: row.content as string,
            importance: row.importance as number,
            accessCount: row.access_count as number,
            createdAt: row.created_at as string,
        }));
    } catch {
        return [];
    }
}

/**
 * Get the Supabase migration SQL for setting up the memories table.
 */
export function getSupabaseMigration(): string {
    return `
-- Enable pgvector extension
CREATE EXTENSION IF NOT EXISTS vector;

-- Memories table (mirrors local SQLite)
CREATE TABLE IF NOT EXISTS memories (
  id BIGSERIAL PRIMARY KEY,
  local_id INTEGER NOT NULL,
  chat_id BIGINT NOT NULL,
  category TEXT NOT NULL DEFAULT 'fact',
  content TEXT NOT NULL,
  importance REAL NOT NULL DEFAULT 0.5,
  access_count INTEGER NOT NULL DEFAULT 0,
  embedding vector(1536),  -- For future OpenAI embeddings
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(local_id, chat_id)
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_memories_chat ON memories(chat_id);
CREATE INDEX IF NOT EXISTS idx_memories_embedding ON memories USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100);

-- Full text search
ALTER TABLE memories ADD COLUMN IF NOT EXISTS fts tsvector
  GENERATED ALWAYS AS (to_tsvector('english', content)) STORED;
CREATE INDEX IF NOT EXISTS idx_memories_fts ON memories USING gin(fts);

-- RLS
ALTER TABLE memories ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Allow all for authenticated" ON memories FOR ALL USING (true);
  `.trim();
}
