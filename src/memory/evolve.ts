import { getDb } from "./db.js";

// ─── Self-Evolving Memory ───────────────────────────────
// Tracks access patterns, merges duplicates, implements decay.
// Run periodically or on /compact to keep memory clean.

/**
 * Decay: reduce importance of memories that haven't been accessed.
 * Memories accessed more frequently resist decay.
 */
export function applyDecay(chatId: number, decayRate: number = 0.95): number {
    const db = getDb();
    const result = db.prepare(`
    UPDATE memories
    SET importance = MAX(0.05, importance * ?),
        updated_at = datetime('now')
    WHERE chat_id = ?
      AND last_accessed < datetime('now', '-7 days')
      AND importance > 0.05
  `).run(decayRate, chatId);
    return result.changes;
}

/**
 * Find and merge duplicate or near-duplicate memories.
 * Uses simple word overlap for matching.
 */
export function findDuplicates(chatId: number): Array<{
    keep: { id: number; content: string };
    remove: { id: number; content: string };
    similarity: number;
}> {
    const db = getDb();
    const memories = db.prepare(
        "SELECT id, content, importance FROM memories WHERE chat_id = ? ORDER BY importance DESC"
    ).all(chatId) as Array<{ id: number; content: string; importance: number }>;

    const duplicates: Array<{
        keep: { id: number; content: string };
        remove: { id: number; content: string };
        similarity: number;
    }> = [];

    for (let i = 0; i < memories.length; i++) {
        for (let j = i + 1; j < memories.length; j++) {
            const sim = wordOverlap(memories[i].content, memories[j].content);
            if (sim > 0.7) {
                duplicates.push({
                    keep: { id: memories[i].id, content: memories[i].content },
                    remove: { id: memories[j].id, content: memories[j].content },
                    similarity: sim,
                });
            }
        }
    }

    return duplicates;
}

/**
 * Merge duplicates: keep the higher-importance one, delete the other.
 * Boost the survivor's importance.
 */
export function mergeDuplicates(chatId: number): number {
    const duplicates = findDuplicates(chatId);
    const db = getDb();
    let merged = 0;

    for (const dup of duplicates) {
        // Boost the kept memory
        db.prepare(
            "UPDATE memories SET importance = MIN(1.0, importance + 0.1), updated_at = datetime('now') WHERE id = ?"
        ).run(dup.keep.id);
        // Delete the duplicate
        db.prepare("DELETE FROM memories WHERE id = ?").run(dup.remove.id);
        merged++;
    }

    return merged;
}

/**
 * Promote memories that are accessed frequently.
 */
export function promoteFrequent(chatId: number): number {
    const db = getDb();
    const result = db.prepare(`
    UPDATE memories
    SET importance = MIN(1.0, importance + 0.05),
        updated_at = datetime('now')
    WHERE chat_id = ?
      AND access_count > 3
      AND importance < 0.9
  `).run(chatId);
    return result.changes;
}

/**
 * Run all evolution steps. Call periodically or from /compact.
 */
export function evolveMemories(chatId: number): {
    decayed: number;
    merged: number;
    promoted: number;
} {
    const decayed = applyDecay(chatId);
    const merged = mergeDuplicates(chatId);
    const promoted = promoteFrequent(chatId);

    if (decayed + merged + promoted > 0) {
        console.log(`  🧬 Memory evolution: ${decayed} decayed, ${merged} merged, ${promoted} promoted`);
    }

    return { decayed, merged, promoted };
}

// ── Helpers ──

function wordOverlap(a: string, b: string): number {
    const wordsA = new Set(a.toLowerCase().split(/\W+/).filter((w) => w.length > 2));
    const wordsB = new Set(b.toLowerCase().split(/\W+/).filter((w) => w.length > 2));

    if (wordsA.size === 0 || wordsB.size === 0) return 0;

    let overlap = 0;
    for (const word of wordsA) {
        if (wordsB.has(word)) overlap++;
    }

    return overlap / Math.max(wordsA.size, wordsB.size);
}
