# Competitor Pricing Monitor

Scrape competitor pricing pages using a [Browserbase](https://browserbase.com) remote browser, take full-page screenshots, then feed them to Claude for an AI-generated markdown comparison table.

## How it works

1. Spins up a remote Chromium session via Browserbase
2. Navigates to each pricing page and takes a full-page screenshot
3. Sends all screenshots to Claude with a pricing-analyst prompt
4. Writes a `comparison.md` with a structured plan/price/features table

## Setup

```bash
npm install
cp .env.example .env
# fill in your keys in .env
```

**.env keys:**

| Variable | Where to get it |
|---|---|
| `BROWSERBASE_API_KEY` | [browserbase.com](https://browserbase.com) → API Keys |
| `BROWSERBASE_PROJECT_ID` | Browserbase dashboard → your project |
| `ANTHROPIC_API_KEY` | [console.anthropic.com](https://console.anthropic.com) → API Keys |

## Usage

**Default competitors** (Notion, Linear, Asana pricing pages):

```bash
npm start
```

**Custom URLs:**

```bash
node monitor.js https://example.com/pricing https://other.com/pricing
```

Screenshots are saved to `./screenshots/` and the comparison table is written to `./comparison.md`.

## Output example

```
=== Competitor Pricing Monitor ===

Using default competitors: Notion, Linear, Asana
Creating Browserbase remote browser session...
Session created: abc123

[Notion] Navigating to https://www.notion.com/pricing ...
  [Notion] Screenshot saved → ./screenshots/notion.png (842 KB)
...
Sending 3 screenshot(s) to Claude for analysis...

=== Pricing Comparison Table ===

| Plan     | Notion | Linear | Asana |
|----------|--------|--------|-------|
| Free     | ✓      | ✓      | ✓     |
| ...
```

## Dependencies

- [`@browserbasehq/sdk`](https://docs.browserbase.com) — remote browser sessions
- [`playwright`](https://playwright.dev) — CDP browser automation
- [`@anthropic-ai/sdk`](https://docs.anthropic.com) — Claude vision API
- [`dotenv`](https://github.com/motdotla/dotenv) — env var loading
