// What the owner's pages do when a button is pressed, and what they say. Found by a tester who pressed everything.
import assert from "node:assert/strict";
import test from "node:test";
import { answeredPage, consentPage, homePage, openAreasPage, settingsPage } from "../src/pages.js";
import { useToday } from "../src/use.js";
import { SETTINGS, note } from "./fakes.js";
import { setup } from "./setup.js";

const ON = `${SETTINGS}\n## Ledger\n\n- on\n`;
const FILES = { "_meta/settings.md": ON, "concept/soil.md": note({ title: "Soil", body: "Clay near the shed." }) };
const main = (t) => t.replace(/^[\s\S]*<main[^>]*>|<\/main>[\s\S]*$/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const title = (t) => /<h1>([^<]*)/.exec(t)[1];
const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const owner = { step: "home", origin: "https://my.example.com", github: "https://github.com", repo: { full: "sam/my-docs", branch: "main" }, project: "p/q", version: "1", zone: "UTC",
  apps: [], asks: [], aside: [], findings: [], stray: 0, isPublic: false, first: null, every: "daily" };

test("yes to a question from an AI that is gone says so, also when the page is loaded again", async () => {
  const t = await setup(FILES);
  const a = await t.connect("Claude");
  const id = /\/approve\/([\w-]+)/.exec((await a.use("delete_doc", { doc: "Soil", reason: "tidy" })).text)[1];
  await t.page("/apps", { id: a.id, do: "disconnect", sure: "yes" });
  assert.match((await t.page(`/approve/${id}`, { answer: "yes" })).text, /no longer connected, so nothing was changed/);
  assert.match(main((await t.page(`/approve/${id}`)).text), /no longer connected, so nothing was changed/);
  assert.ok(t.hub.text("concept/soil.md"));
});

test("settings changed elsewhere: the owner's text stays, the new version is sent, and the newer text is shown", async () => {
  const t = await setup(FILES);
  const version = /name="version" value="([^"]*)"/.exec((await t.page("/settings")).text)[1];
  t.hub.push({ "_meta/settings.md": `${ON}\n- garden: outside\n` }, "edited on GitHub");
  const mine = `${ON}\n## Upkeep\n\n- off\n`;
  const first = await t.page("/settings", { version, text: mine });
  const again = /name="version" value="([^"]*)"/.exec(first.text)[1];
  assert.notEqual(again, version);
  assert.match(first.text, /Not saved yet[\s\S]*garden: outside[\s\S]*your text replaces this newer text/);
  assert.ok(first.text.includes("- off"), "their own text is in the editor");
  assert.match(main((await t.page("/settings", { version: again, text: mine })).text), /Your settings are saved/);
  assert.match(t.hub.text("_meta/settings.md"), /- off/);
});

test("pausing until a day pauses through that day, and the date field starts today", async () => {
  const t = await setup(FILES);
  const a = await t.connect("Robot");
  await t.page("/apps", { id: a.id, do: "agent", name: "sorter" });
  assert.match((await t.page("/ais")).text, new RegExp(`name="until" min="${day(0)}"`));
  await t.page("/apps", { id: a.id, do: "pause", until: day(0) });
  assert.ok((await a.use("find_docs", { query: "clay" })).error, "paused for the rest of today");
  assert.match((await t.page("/ais")).text, new RegExp(`Paused through ${day(0)}`));
});

test("disconnect asks first, and the last AI of someone who finished the setup leaves the management page", async () => {
  const t = await setup(FILES);
  const a = await t.connect("Claude");
  const ask = await t.page("/apps", { id: a.id, do: "disconnect" });
  assert.equal(ask.status, 200);
  assert.match(main(ask.text), /Claude loses access to your documents now[\s\S]*To connect it again/);
  assert.equal((await t.db.prepare("SELECT count(*) AS n FROM apps").first()).n, 1);
  assert.equal((await t.page("/apps", { id: a.id, do: "disconnect", sure: "yes" })).status, 303);
  const home = await t.page("/");
  assert.equal(title(home.text), "Your 2mem");
  assert.match(home.text, /No AI is connected[\s\S]*Open Claude with the form filled in/);
});

test("the page after an answer always leads back, and has no countdown over a way to undo", async () => {
  const a = await answeredPage({ state: "done", text: "Saved." }).text();
  const b = await answeredPage({ state: "done", text: "Saved. To undo, restore version abc." }).text();
  assert.match(a, /<a href="\/">Back to your 2mem page<\/a>/);
  assert.match(a, /data-close="8"/);
  assert.match(b, /data-close="0"/);
  assert.match(b, /<a href="\/">Back to your 2mem page<\/a>/);
  assert.ok(!/<p[^>]*data-close[^>]*>[^<]*go back to your AI/.test(a), "those words come with the close button");
});

test("skipping the test goes on to the congratulations, which read well without a first document", async () => {
  const t = await setup(FILES);
  await t.db.prepare("DELETE FROM meta WHERE k IN ('welcomed', 'first')").run();
  await t.connect("Claude");
  assert.equal(title((await t.page("/")).text), "Step 4 of 4: try it");
  await t.page("/done", { skip: "yes" });
  const won = await t.page("/");
  assert.equal(title(won.text), "Congratulations, your 2mem works!");
  assert.match(won.text, /You skipped the test/);
  assert.ok(!won.text.includes("first document has arrived") && !won.text.includes("undefined"));
  assert.ok(!(await t.meta("welcomed")), "the setup is not over yet");
});

test("No, go back returns the typed settings to the editor without saving", async () => {
  assert.match(await openAreasPage({ opens: ["health"], fields: [["version", "v1"], ["text", "typed <text>"]] }).text(), /action="\/settings"[^]*name="edit" value="yes">No, go back/);
  const t = await setup(FILES);
  const version = /name="version" value="([^"]*)"/.exec((await t.page("/settings")).text)[1];
  const text = `${ON}\n- garden: my new area typed by hand\n`;
  const back = await t.page("/settings", { version, text, edit: "yes" });
  assert.equal(back.status, 200);
  assert.match(back.text, /<textarea[^>]*>\s*[^]*my new area typed by hand/);
  assert.ok(!back.text.includes("Not saved yet"));
  assert.ok(!t.hub.text("_meta/settings.md").includes("typed by hand"));
});

test("long words wrap, also in headings", async () => {
  assert.match(await settingsPage({ text: "", version: "", types: [], github: "https://github.com", repo: { full: "a/b", branch: "main" } }).text(), /main\{[^}]*overflow-wrap:anywhere/);
});

test("buttons for what was marked say so when nothing was", async () => {
  const t = await setup(FILES);
  for (const path of ["/suggestions", "/links"]) {
    const r = await t.page(path, { answer: "yes" });
    assert.equal(r.status, 200, path);
    assert.match(main(r.text), path === "/links" ? /Nothing was chosen[\s\S]*Back to the possible links/ : /Nothing was marked[\s\S]*Back to the suggestions/);
  }
});

test("an agent name needs letters or digits, and a changed one is shown", async () => {
  const t = await setup(FILES);
  const a = await t.connect("Robot");
  assert.match((await t.page("/apps", { id: a.id, do: "agent", name: "!!!" })).text, /needs a name/);
  assert.ok(!(await t.db.prepare("SELECT agent FROM apps WHERE id = ?").bind(a.id).first()).agent);
  await t.page("/apps", { id: a.id, do: "agent", name: "Research Bot" });
  assert.match(main((await t.page("/ais")).text), /Works alone, as the agent research-bot\. Known to 2mem as research-bot/);
});

test("what waits for an answer says which AI asked and on which day", async () => {
  const t = await setup(FILES);
  const a = await t.connect("Claude");
  await a.use("delete_doc", { doc: "Soil", reason: "tidy" });
  assert.match(main((await t.page("/")).text), new RegExp(`Waiting for your answer[^]*Claude, ${day(0)}`));
});

test("the allowance never prints 1000,000, and whole millions have no .0", () => {
  const meta = (read) => ({ "use 2026-12-21": JSON.stringify({ read, written: 0, calls: 0, by: {} }) });
  const at = Date.UTC(2026, 11, 21, 12);
  assert.equal(useToday(meta(999_600), at).parts[0].used, "1 million");
  assert.equal(useToday(meta(999_400), at).parts[0].used, "999,000");
  assert.equal(useToday(meta(1_500_000), at).parts[0].used, "1.5 million");
  assert.equal(useToday(meta(1), at).parts[0].of, "5 million");
});

test("the page can be read by a screen reader, and says what to do when copying fails", async () => {
  const html = await homePage(owner).text();
  assert.match(html, /<p id="count"[^>]*role="status" aria-live="polite"/);
  assert.match(html, /<progress[^>]*aria-label="[^"]+"/);
  assert.match(html, /button:disabled\{/);
  assert.match(html, /catch\{m="Could not copy\. Select the text and copy it by hand\./);
  const labels = [...(await homePage({ ...owner, step: "won", first: { path: "concept/x.md", title: "X" }, ledger: false, types: [], apps: [{ id: "x", name: "Claude", host: "h", created: 1, last: 1 }] }).text()).matchAll(/data-copy="[^"]*" aria-label="([^"]*)"/g)].map((m) => m[1]);
  assert.ok(labels.length >= 2 && new Set(labels).size === labels.length, labels.join(" | "));
});

test("a second account of the same AI is not named like an old model", async () => {
  const c = { clientName: "Claude", clientDomain: "claude.ai", redirectHost: "claude.ai" };
  const page = (n) => consentPage(c, "h", new Headers(), "https://claude.ai", Array.from({ length: n }, (_, i) => ({ id: `a${i}`, name: "Claude" }))).text();
  assert.match(await page(1), /value="Claude \(second account\)"[^>]*required/);
  assert.match(await page(2), /value="Claude \(third account\)"/);
});
