import "dotenv/config";
import fs from "fs";
import path from "path";
import { URL } from "url";
import Browserbase from "@browserbasehq/sdk";
import { chromium } from "playwright";
import Anthropic from "@anthropic-ai/sdk";

const SCREENSHOTS_DIR = "./screenshots";
const COMPARISON_FILE = "./comparison.md";

const DEFAULT_COMPETITORS = [
  { name: "Asana", url: "https://asana.com/pricing" },
  { name: "Linear", url: "https://linear.app/pricing" },
  { name: "Notion", url: "https://www.notion.com/pricing" },
];

// Derive a slug-style name from a URL hostname (e.g. "linear.app" → "linear")
function nameFromUrl(rawUrl) {
  const hostname = new URL(rawUrl).hostname.replace(/^www\./, "");
  return hostname.split(".")[0];
}

// Parse optional CLI args: node monitor.js https://... https://...
function resolveTargets() {
  const args = process.argv.slice(2).filter((a) => a.startsWith("http"));
  if (args.length === 0) return DEFAULT_COMPETITORS;
  return args.map((u) => ({ name: nameFromUrl(u), url: u }));
}

async function main() {
  console.log("=== Competitor Pricing Monitor ===\n");

  const targets = resolveTargets();
  const usingDefaults = targets === DEFAULT_COMPETITORS;
  console.log(
    usingDefaults
      ? `Using default competitors: ${targets.map((t) => t.name).join(", ")}`
      : `Custom URLs provided: ${targets.map((t) => t.url).join(", ")}`,
  );
  console.log();

  // --- Ensure screenshots directory exists ---
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });

  // --- Browserbase session setup ---
  const bb = new Browserbase({ apiKey: process.env.BROWSERBASE_API_KEY });

  console.log("Creating Browserbase remote browser session...");
  const session = await bb.sessions.create({
    projectId: process.env.BROWSERBASE_PROJECT_ID,
  });
  console.log(`Session created: ${session.id}\n`);

  const connectUrl = `wss://connect.browserbase.com?apiKey=${process.env.BROWSERBASE_API_KEY}&sessionId=${session.id}`;

  const browser = await chromium.connectOverCDP(connectUrl);
  console.log("Playwright connected to remote browser via CDP.\n");

  // --- Screenshot each page ---
  const screenshots = [];
  const savedFiles = [];

  for (const target of targets) {
    console.log(`[${target.name}] Navigating to ${target.url} ...`);
    const page = await browser.newPage();

    await page.goto(target.url, {
      waitUntil: "domcontentloaded",
      timeout: 30_000,
    });

    await page
      .waitForSelector('main, [role="main"], #main, .pricing', {
        timeout: 10_000,
      })
      .catch(() => {
        console.log(
          `  [${target.name}] Main selector not found — continuing anyway.`,
        );
      });

    // Extra settle time for JS-rendered pricing tables
    await page.waitForTimeout(2000);

    console.log(`  [${target.name}] Page loaded. Taking screenshot...`);
    const buffer = await page.screenshot({ type: "png", fullPage: true });
    const base64 = buffer.toString("base64");

    // Save PNG to ./screenshots/<name>.png
    const filename = `${target.name.toLowerCase()}.png`;
    const filepath = path.join(SCREENSHOTS_DIR, filename);
    fs.writeFileSync(filepath, buffer);
    savedFiles.push(filepath);

    screenshots.push({ name: target.name, base64 });
    console.log(
      `  [${target.name}] Screenshot saved → ${filepath} (${Math.round(buffer.length / 1024)} KB)\n`,
    );

    await page.close();
  }

  // --- Close browser session ---
  console.log("All screenshots captured. Closing browser session...");
  await browser.close();
  console.log("Browser session closed.\n");

  // --- Send to Claude for analysis ---
  const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

  const imageBlocks = screenshots.map((s) => ({
    type: "image",
    source: { type: "base64", media_type: "image/png", data: s.base64 },
  }));

  const labelBlock = {
    type: "text",
    text:
      `The screenshots below are (in order): ${screenshots.map((s) => s.name).join(", ")}.\n\n` +
      "You are a pricing analyst. Here are screenshots of competitor pricing pages. " +
      "Extract the plan names, prices, and key features for each competitor. " +
      "Return ONLY valid JSON matching this exact structure — no markdown fences, no extra text:\n" +
      "{\n" +
      '  "competitors": [\n' +
      "    {\n" +
      '      "name": "CompanyName",\n' +
      '      "plans": [\n' +
      '        { "name": "Plan Name", "price": "$X/mo", "features": ["feature1", "feature2"] }\n' +
      "      ]\n" +
      "    }\n" +
      "  ]\n" +
      "}",
  };

  console.log(
    `Sending ${screenshots.length} screenshot(s) to Claude (claude-opus-4-5) for analysis...`,
  );

  const response = await anthropic.messages.create({
    model: "claude-opus-4-5",
    max_tokens: 4096,
    messages: [{ role: "user", content: [labelBlock, ...imageBlocks] }],
  });

  const rawText = response.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();

  let data;
  try {
    data = JSON.parse(rawText);
  } catch {
    console.error(
      "Could not parse Claude response as JSON — printing raw output:\n",
    );
    console.log(rawText);
    data = null;
  }

  // --- Format and print table ---
  console.log("Claude analysis complete.\n");
  console.log("=== Pricing Comparison ===");

  const mdLines = [
    `# Competitor Pricing Comparison\n\n_Generated: ${new Date().toISOString()}_\n`,
  ];

  if (data?.competitors) {
    const COL_PLAN = 22;
    const COL_PRICE = 16;
    const DIVIDER = "─".repeat(COL_PLAN + COL_PRICE + 40);

    const pad = (str, len) => String(str ?? "").padEnd(len);

    for (const competitor of data.competitors) {
      console.log(`\n${competitor.name.toUpperCase()}`);
      console.log(DIVIDER);
      console.log(
        `${pad("PLAN", COL_PLAN)}${pad("PRICE", COL_PRICE)}KEY FEATURES`,
      );
      console.log(DIVIDER);

      const mdTableRows = [
        "| Plan | Price | Key Features |",
        "|------|-------|--------------|",
      ];

      for (const plan of competitor.plans ?? []) {
        const features = (plan.features ?? []).join(", ");
        console.log(
          `${pad(plan.name, COL_PLAN)}${pad(plan.price, COL_PRICE)}${features}`,
        );
        mdTableRows.push(`| ${plan.name} | ${plan.price} | ${features} |`);
      }

      console.log(DIVIDER);
      mdLines.push(`## ${competitor.name}\n\n${mdTableRows.join("\n")}\n`);
    }
  } else {
    mdLines.push(rawText);
  }

  // --- Save markdown to comparison.md ---
  fs.writeFileSync(COMPARISON_FILE, mdLines.join("\n"));

  // --- Summary ---
  console.log("\n=== Summary ===");
  console.log(
    `Pages visited:    ${targets.length} (${targets.map((t) => t.name).join(", ")})`,
  );
  console.log(`Session ID:       ${session.id}`);
  console.log(`Screenshots:      ${savedFiles.join(", ")}`);
  console.log(`Comparison saved: ${COMPARISON_FILE}`);
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
