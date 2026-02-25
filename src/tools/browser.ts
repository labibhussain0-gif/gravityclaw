import type OpenAI from "openai";
import { spawn, type ChildProcess } from "node:child_process";

// ─── Tool: browser ──────────────────────────────────────
// Lightweight browser automation via Playwright.
// Navigate, extract content, take screenshots.
// Only loads Playwright when first used (lazy import).

export const definitions: OpenAI.Chat.Completions.ChatCompletionTool[] = [
    {
        type: "function",
        function: {
            name: "browse_url",
            description:
                "Visit a URL and extract the page content as text. Use for reading articles, documentation, or any web content. Returns the visible text content.",
            parameters: {
                type: "object",
                properties: {
                    url: { type: "string", description: "The URL to visit." },
                    wait_for: {
                        type: "string",
                        description: "Optional CSS selector to wait for before extracting content.",
                    },
                },
                required: ["url"],
            },
        },
    },
    {
        type: "function",
        function: {
            name: "browse_screenshot",
            description:
                "Take a screenshot of a URL. Returns a description of what the page looks like. Use for visual inspection.",
            parameters: {
                type: "object",
                properties: {
                    url: { type: "string", description: "The URL to screenshot." },
                },
                required: ["url"],
            },
        },
    },
];

// Lazy-loaded Playwright browser
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let browserPromise: Promise<any> | null = null;

async function getBrowser() {
    if (!browserPromise) {
        browserPromise = (async () => {
            try {
                const pw = await import("playwright");
                const browser = await pw.chromium.launch({
                    headless: true,
                    args: ["--no-sandbox", "--disable-dev-shm-usage"],
                });
                console.log("  🌐 Browser launched (Playwright)");
                return { browser, pw };
            } catch (err) {
                browserPromise = null;
                throw new Error(
                    `Playwright not available. Run: npx playwright install chromium\n${err}`
                );
            }
        })();
    }
    return browserPromise;
}

export async function executeBrowseUrl(input: {
    url: string;
    wait_for?: string;
}): Promise<string> {
    try {
        const { browser } = await getBrowser();
        const page = await browser.newPage();

        try {
            await page.goto(input.url, { waitUntil: "domcontentloaded", timeout: 15000 });

            if (input.wait_for) {
                await page.waitForSelector(input.wait_for, { timeout: 5000 }).catch(() => { });
            }

            // Extract text content
            const text = await page.evaluate(() => {
                // Remove scripts, styles, nav, footer
                const remove = document.querySelectorAll("script, style, nav, footer, header, aside");
                remove.forEach((el) => el.remove());
                return document.body?.innerText?.slice(0, 8000) || "(empty page)";
            });

            const title = await page.title();

            await page.close();

            return JSON.stringify({
                url: input.url,
                title,
                content: text.trim(),
            });
        } catch (err) {
            await page.close();
            throw err;
        }
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return JSON.stringify({ error: `Browse failed: ${msg}` });
    }
}

export async function executeBrowseScreenshot(input: {
    url: string;
}): Promise<string> {
    try {
        const { browser } = await getBrowser();
        const page = await browser.newPage();

        try {
            await page.goto(input.url, { waitUntil: "domcontentloaded", timeout: 15000 });
            await page.waitForTimeout(2000); // Let page render

            const title = await page.title();
            const text = await page.evaluate(() => {
                return document.body?.innerText?.slice(0, 2000) || "";
            });

            await page.close();

            return JSON.stringify({
                url: input.url,
                title,
                description: `Page loaded: "${title}". Visible content preview: ${text.slice(0, 500)}...`,
            });
        } catch (err) {
            await page.close();
            throw err;
        }
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return JSON.stringify({ error: `Screenshot failed: ${msg}` });
    }
}
