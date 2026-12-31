import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { mainPage } from "../src/home.js";
import { REMINDER, homePage } from "../src/pages.js";

/** What the owner's page says about their documents, after its own script has run. */
async function says(progress) {
  const html = await homePage({
    step: progress.step, origin: "https://my.example.com", github: "https://github.com", repo: { full: "sam/my-docs", branch: "main" }, project: "p/q",
    version: "1", zone: "UTC", apps: [], asks: [], aside: [], findings: [], stray: 0, isPublic: false, first: null,
  }).text();
  const count = {};
  const doc = { hidden: false, querySelectorAll: () => [], querySelector: (q) => (q === "progress" ? {} : null), getElementById: () => count, addEventListener() {} };
  const script = /<script[^>]*>([\s\S]*?)<\/script>/.exec(html)[1];
  new Function("document", "fetch", "addEventListener", script)(doc, async () => ({ ok: true, status: 200, json: async () => progress }), () => {});
  for (let i = 0; i < 20 && !count.textContent; i++) await new Promise((done) => setTimeout(done, 1));
  return count.textContent;
}

const FIRST = { origin: "https://my.example.com", github: "https://github.com", repo: { full: "sam/my-docs", branch: "main" }, project: "p/q", login: "sam", version: "1.2.4", newer: "", zone: "UTC", apps: [], asks: [], aside: [],
  findings: [], stray: 0, isPublic: false, every: "daily", open: null, waiting: { tidy: 0, changes: 0, agents: 0, ends: 0, links: 0, total: 0 }, nav: { here: "/", count: 0 } };
test("the first page counts the suggestions, and leads to them", async () => {
  const page = (count) => mainPage({ ...FIRST, nav: { here: "/", count } }).text();
  assert.match(await page(1), /<a href="\/suggestions"[^>]*>Suggestions[\s\S]*<a href="\/suggestions"><strong>1<\/strong><span>suggestion<\/span>/);
  assert.match(await page(0), /<strong>0<\/strong><span>suggestions<\/span>/);
});

test("the first page leads to the update, and only when there is one", async () => {
  const page = (more) => mainPage({ ...FIRST, ...more }).text();
  assert.match(await page({ newer: "1.3.0" }), /Version 1\.3\.0 is out[\s\S]*href="https:\/\/github\.com\/sam\?tab=repositories&amp;q=2mem"[\s\S]*Run workflow/);
  assert.match(await page({ newer: "1.3.0", login: undefined }), /<li>Open your repositories on GitHub, and choose/);
  const now = await page({}); assert.match(now, /the newest version/); assert.doesNotMatch(now, /Run workflow/);
});

const guide = new URL("../../guide/instructions.md", import.meta.url);
test("the text for an AI's own instructions is the same in the guide, and fits everywhere", { skip: !existsSync(guide) && "a deployed copy has no guide" }, () => {
  assert.ok(readFileSync(guide, "utf8").includes(`\`\`\`\n${REMINDER}\n\`\`\``));
  assert.ok(REMINDER.length <= 1500, "ChatGPT's free plan takes no more");
});

// "Ready for your first document" alone made a tester think that nothing was left to do.
test("an empty repository does not look finished while no AI is connected", async () => {
  const none = { done: 0, total: 0, left: 0, learning: 0 };
  assert.match(await says({ ...none, step: "ai" }), /still empty\. Next: connect your AI/);
  assert.equal(await says({ ...none, step: "try" }), "Ready for your first document.");
  assert.equal(await says({ ...none, total: 3, done: 3, step: "ai" }), "All 3 documents are ready.");
});
