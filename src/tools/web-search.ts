import type OpenAI from "openai";

// ─── Tool: web_search ───────────────────────────────────
// DuckDuckGo HTML search (no API key, free).
// Uses the full HTML search page for real results.

export const definition: OpenAI.Chat.Completions.ChatCompletionTool = {
    type: "function",
    function: {
        name: "web_search",
        description:
            "Search the web using DuckDuckGo. Returns titles, snippets, and URLs for the top results. Use this to find current information, verify facts, or research topics.",
        parameters: {
            type: "object",
            properties: {
                query: {
                    type: "string",
                    description: "The search query.",
                },
                num_results: {
                    type: "number",
                    description: "Number of results to return (default 5, max 10).",
                },
            },
            required: ["query"],
        },
    },
};

interface SearchResult {
    title: string;
    url: string;
    snippet: string;
}

export async function execute(input: {
    query: string;
    num_results?: number;
}): Promise<string> {
    const limit = Math.min(input.num_results || 5, 10);

    try {
        const results = await duckDuckGoSearch(input.query, limit);

        if (results.length === 0) {
            return JSON.stringify({
                query: input.query,
                results: [],
                note: "No results found. Try rephrasing the query.",
            });
        }

        return JSON.stringify({ query: input.query, results });
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return JSON.stringify({ error: `Search error: ${msg}` });
    }
}

async function duckDuckGoSearch(
    query: string,
    limit: number
): Promise<SearchResult[]> {
    // Use DuckDuckGo HTML search (main site, not Lite)
    const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;

    const response = await fetch(url, {
        method: "POST",
        headers: {
            "User-Agent":
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "en-US,en;q=0.5",
            "Content-Type": "application/x-www-form-urlencoded",
        },
        body: `q=${encodeURIComponent(query)}`,
    });

    if (!response.ok) {
        throw new Error(`DuckDuckGo returned ${response.status}`);
    }

    const html = await response.text();
    return parseHtmlResults(html, limit);
}

function parseHtmlResults(html: string, limit: number): SearchResult[] {
    const results: SearchResult[] = [];

    // DuckDuckGo HTML results are in <div class="result"> blocks
    // Each has: <a class="result__a"> for title/url, <a class="result__snippet"> for snippet

    // Extract result blocks
    const resultBlockRegex =
        /<div[^>]*class="[^"]*result\b[^"]*"[^>]*>([\s\S]*?)<\/div>\s*(?=<div[^>]*class="[^"]*result\b|$)/gi;
    const titleRegex = /<a[^>]*class="result__a"[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/i;
    const snippetRegex = /<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>/i;

    let match;
    while ((match = resultBlockRegex.exec(html)) !== null && results.length < limit) {
        const block = match[1];

        const titleMatch = titleRegex.exec(block);
        const snippetMatch = snippetRegex.exec(block);

        if (titleMatch) {
            let url = titleMatch[1];
            // DDG wraps URLs in a redirect — extract the actual URL
            const uddgMatch = url.match(/uddg=([^&]+)/);
            if (uddgMatch) {
                url = decodeURIComponent(uddgMatch[1]);
            }

            results.push({
                title: stripHtml(titleMatch[2]),
                url,
                snippet: snippetMatch ? stripHtml(snippetMatch[1]) : "",
            });
        }
    }

    // Fallback: try simpler link extraction if the structured parsing finds nothing
    if (results.length === 0) {
        const simpleLinkRegex =
            /<a[^>]*href="[^"]*uddg=([^&"]+)[^"]*"[^>]*class="result__a"[^>]*>([\s\S]*?)<\/a>/gi;
        let simpleMatch;
        while (
            (simpleMatch = simpleLinkRegex.exec(html)) !== null &&
            results.length < limit
        ) {
            results.push({
                title: stripHtml(simpleMatch[2]),
                url: decodeURIComponent(simpleMatch[1]),
                snippet: "",
            });
        }
    }

    return results;
}

function stripHtml(html: string): string {
    return html
        .replace(/<[^>]*>/g, "")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&nbsp;/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}
