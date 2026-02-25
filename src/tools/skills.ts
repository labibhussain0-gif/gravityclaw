import type OpenAI from "openai";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

// ─── Skills System ──────────────────────────────────────
// Skills are markdown files that define new capabilities.
// Loaded from /skills directory on startup.
// The LLM reads skill files to learn how to do things.

export interface Skill {
    name: string;
    description: string;
    content: string;
    filePath: string;
}

const loadedSkills = new Map<string, Skill>();

export function loadSkills(skillsDir?: string): void {
    const dir = skillsDir || path.join(process.cwd(), "skills");

    try {
        const files = readdirSync(dir).filter((f) => f.endsWith(".md"));

        for (const file of files) {
            const filePath = path.join(dir, file);
            const content = readFileSync(filePath, "utf-8");
            const { name, description } = parseSkillHeader(content, file);

            loadedSkills.set(name, { name, description, content, filePath });
        }

        if (loadedSkills.size > 0) {
            console.log(`  📚 Loaded ${loadedSkills.size} skill(s): ${[...loadedSkills.keys()].join(", ")}`);
        }
    } catch {
        // No skills directory — that's fine
    }
}

function parseSkillHeader(content: string, filename: string): {
    name: string;
    description: string;
} {
    const lines = content.split("\n");
    let name = filename.replace(/\.md$/, "");
    let description = "";

    // Parse YAML-like frontmatter: ---\nname: ...\ndescription: ...\n---
    if (lines[0]?.trim() === "---") {
        for (let i = 1; i < lines.length; i++) {
            if (lines[i].trim() === "---") break;
            const match = lines[i].match(/^(\w+):\s*(.+)/);
            if (match) {
                if (match[1] === "name") name = match[2].trim();
                if (match[1] === "description") description = match[2].trim();
            }
        }
    } else if (lines[0]?.startsWith("# ")) {
        // Or use first H1 as name
        name = lines[0].replace(/^#\s*/, "").trim();
        description = lines.slice(1, 3).join(" ").trim();
    }

    return { name, description };
}

// ── Tool definitions ──

export const definition: OpenAI.Chat.Completions.ChatCompletionTool = {
    type: "function",
    function: {
        name: "use_skill",
        description:
            "Load and read a skill file to learn how to perform a specific task. Skills teach you new capabilities. Call list_skills first to see what's available.",
        parameters: {
            type: "object",
            properties: {
                skill_name: {
                    type: "string",
                    description: "Name of the skill to load.",
                },
            },
            required: ["skill_name"],
        },
    },
};

export const listDefinition: OpenAI.Chat.Completions.ChatCompletionTool = {
    type: "function",
    function: {
        name: "list_skills",
        description: "List all available skills the agent can use.",
        parameters: { type: "object", properties: {} },
    },
};

export function executeUseSkill(input: { skill_name: string }): string {
    const skill = loadedSkills.get(input.skill_name);
    if (!skill) {
        // Try partial match
        for (const [name, s] of loadedSkills) {
            if (name.toLowerCase().includes(input.skill_name.toLowerCase())) {
                return JSON.stringify({
                    name: s.name,
                    description: s.description,
                    instructions: s.content,
                });
            }
        }
        return JSON.stringify({
            error: `Skill "${input.skill_name}" not found.`,
            available: [...loadedSkills.keys()],
        });
    }

    return JSON.stringify({
        name: skill.name,
        description: skill.description,
        instructions: skill.content,
    });
}

export function executeListSkills(): string {
    const skills = [...loadedSkills.values()].map((s) => ({
        name: s.name,
        description: s.description,
    }));

    return JSON.stringify({
        skills,
        total: skills.length,
        note: skills.length === 0
            ? "No skills loaded. Create .md files in the /skills directory."
            : undefined,
    });
}

/**
 * Get a summary of all skills for the system prompt.
 */
export function getSkillsSummary(): string {
    if (loadedSkills.size === 0) return "";

    const lines = ["Available skills (use use_skill to load):"];
    for (const [name, skill] of loadedSkills) {
        lines.push(`  - ${name}: ${skill.description}`);
    }
    return lines.join("\n");
}
