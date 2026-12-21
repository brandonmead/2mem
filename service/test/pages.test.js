import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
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

test("possible links are on the owner's page, each with a button to take it away", async () => {
  const page = (links) => homePage({ step: "home", origin: "https://my.example.com", github: "https://github.com", repo: { full: "sam/my-docs", branch: "main" }, project: "p/q",
    version: "1", zone: "UTC", apps: [], asks: [], aside: [], findings: [], stray: 0, isPublic: false, first: null, every: "daily", links }).text();
  const html = await page({ total: 1, rows: [{ src: "concept/a.md", dst: "concept/b.md", why: "mentions", a: "A <b>", b: "B" }] });
  assert.match(html, /Possible links \(1\)[\s\S]*action="\/no-link"><p>A &#?\w+;b&#?\w+; mentions B <input type="hidden" name="src" value="concept\/a\.md">/);
  assert.ok(!(await page({ total: 0, rows: [] })).includes("Possible links"));
});

test("the owner's page leads to the update, and only when there is one", async () => {
  const page = (more) => homePage({ step: "home", origin: "https://my.example.com", github: "https://github.com", repo: { full: "sam/my-docs", branch: "main" }, project: "p/q", login: "sam",
    version: "1.2.4", zone: "UTC", apps: [], asks: [], aside: [], findings: [], stray: 0, isPublic: false, first: null, every: "daily", ...more }).text();
  assert.match(await page({ newer: "1.3.0" }), /Version <strong>1\.3\.0<\/strong> is out[\s\S]*href="https:\/\/github\.com\/sam\?tab=repositories&amp;q=2mem"[\s\S]*Run workflow/);
  assert.match(await page({ newer: "1.3.0", login: undefined }), /<li>Open your repositories on GitHub, and choose/);
  assert.match(await page({ newer: "" }), /You have the newest version/);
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
