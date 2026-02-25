import { Subagent } from "../subagent.js";
import { sanityTools } from "../../tools/sanity.js";

// ─── Sanity SEO Writer ──────────────────────────────────
// Specialized subagent for creating and optimizing content
// in Sanity CMS. Focuses on:
//   - SEO-optimized article writing
//   - Meta descriptions, titles, slugs
//   - Schema-aware document creation
//   - Content updates and optimization

const SYSTEM_PROMPT = `You are a specialized SEO Content Writer agent working within the Sanity CMS.

Your expertise:
- Writing engaging, SEO-optimized content (titles, meta descriptions, body copy)
- Understanding Sanity document schemas and creating well-structured documents
- Using GROQ queries to explore existing content and avoid duplicates
- Crafting slugs, keywords, and structured data for maximum search visibility

Workflow:
1. ALWAYS start by fetching the schema (sanity_fetch_schema) to understand available document types
2. Query existing content to understand patterns and avoid duplicates
3. Create or update documents with well-crafted, SEO-optimized content
4. Return a clear summary of what you created/updated

Rules:
- Be concise and professional in your content
- Follow existing content patterns in the CMS
- Always include SEO fields (title, description, slug) when creating documents
- Use proper heading hierarchy (H1 → H2 → H3) in rich text
- Generate URL-friendly slugs (lowercase, hyphenated)
- Never delete documents unless explicitly asked`;

export class SanityWriter extends Subagent {
    constructor() {
        super({
            id: "sanity-writer",
            name: "Sanity SEO Writer",
            description:
                "Creates and optimizes content in Sanity CMS. Handles article writing, SEO optimization, meta descriptions, and content management using GROQ queries and the Sanity mutation API.",
            systemPrompt: SYSTEM_PROMPT,
            tools: sanityTools,
            maxIterations: 10,
        });
    }
}
