// Several agents at work: the limits they are held to, taking turns while saving, what is written down, and the board.
import assert from "node:assert/strict";
import test from "node:test";
import { fileEvents, forgetEvents, happened } from "../src/events.js";
import { countCall } from "../src/agents.js";
import { changeSettings, readSettings } from "../src/save.js";
import { loadMeta, setMeta } from "../src/store.js";
import { localDay } from "../src/time.js";
import { SETTINGS, note, service } from "./fakes.js";
import { setup } from "./setup.js";

const ON = `${SETTINGS}\n## Ledger\n\n- on\n`, DAY = 86_400_000;
const item = (title, status, more = "", extra = {}) => note({ type: "item", title, status, more, body: `About ${title}.`, ...extra });
const make = (type, title, more = {}) => ({ docs: [{ type, title, description: `About ${title}.`, area: "home", body: `The text of ${title}.`, ...more }], reason: "Nightly research" });
const set = (doc, value) => ({ changes: [{ doc, edits: [{ op: "set", field: "status", value }] }] });
const grant = (title, more) => note({ type: "grant", title, status: "given", more });
const FILES = {
  "_meta/settings.md": ON, "concept/soil.md": note({ title: "Soil", body: "Clay near the shed." }),
  "concept/pills.md": note({ title: "Pills", area: "health", body: "Twice a day." }), "grant/home.md": grant("Home", "agent: robot\naccess: write\nareas:\n  - home\n"),
};
async function crew(files = {}, names = ["Robot"]) {
  const t = await setup({ ...FILES, ...files }), mine = await t.connect("Claude"), agents = [];
  await mine.use("find_docs");
  for (const n of names) { const a = await t.connect(n); await t.page("/apps", { id: a.id, do: "agent", name: n, sure: "yes" }); agents.push(a); }
  const events = async () => (await t.db.prepare("SELECT who, what, title, why, closed, n FROM events ORDER BY id").all()).results.map((e) => ({ ...e }));
  return { ...t, mine, agents, agent: agents[0], events, findings: async () => JSON.parse(await t.meta("findings") ?? '{"items":[]}').items.map((i) => i.text) };
}
const save = async (sv, content) => { const s = await sv.session(), { version } = await readSettings(s); return changeSettings(s, { text: content, version, sure: false }); };

test("an agent that does not stop is stopped, costs next to nothing after that, and the owner hears it once", async () => {
  const t = await crew({ "_meta/settings.md": `${ON}\n## Agents\n\n- calls an hour: 5\n` });
  await t.db.prepare("UPDATE apps SET hour = 0, calls = 0").run();
  for (let i = 0; i < 5; i++) assert.ok(!(await t.agent.use("find_docs", { query: "clay" })).error);
  const over = await t.agent.use("create_doc", make("concept", "Runaway", { area: "agent-robot" }));
  assert.ok(over.error); assert.match(over.text, /^NOT DONE\. This agent has made 5 calls within an hour[\s\S]*Stop this work now\. It can go on at /);
  assert.ok(!t.hub.text("concept/runaway.md"));
  const calls = async () => (await t.db.prepare("SELECT calls FROM apps WHERE agent = 'robot'").first()).calls;
  const n = await calls(), rows = (await t.events()).length;
  for (let i = 0; i < 20; i++) assert.match((await t.agent.use("find_docs")).text, /^NOT DONE/);
  assert.equal(await calls(), n, "nothing more is written for it"); assert.equal((await t.events()).length, rows);
  assert.equal((await t.findings()).filter((x) => /The agent Robot made 5 calls within an hour/.test(x)).length, 1);
  assert.equal((await t.events()).filter((e) => e.what === "limit").length, 1);
  assert.ok(!(await t.mine.use("find_docs", { query: "clay" })).error, "the owner's own AI is not held up");
  await t.db.prepare("UPDATE apps SET hour = hour - 1").run();
  assert.ok(!(await t.agent.use("find_docs", { query: "clay" })).error, "the next hour it goes on");
});

test("the limit is a number of calls in one hour of the clock, and starts again in the next", async () => {
  const sv = await service(), row = async () => sv.db.prepare("SELECT * FROM apps").first();
  const once = async () => { const r = countCall(sv.db, await row(), {}); await r.work; return r.over; };
  for (let i = 0; i < 120; i++) assert.equal(await once(), false);
  assert.equal(await once(), true);
});

test("an agent works on as many tasks at once as the owner allows, and no more", async () => {
  const mine = "agent: robot\n", t = await crew({ "item/a.md": item("A", "active", mine), "item/b.md": item("B", "active", mine), "item/c.md": item("C", "queued", mine), "item/d.md": item("D", "queued", mine), "item/x.md": item("X", "active", "agent: other\n") });
  assert.ok(!(await t.agent.use("update_doc", set("C", "active"))).error);
  const no = await t.agent.use("update_doc", set("D", "active"));
  assert.ok(no.error); assert.match(no.text, /You work on 3 tasks already \("A", "B", "C"\), and the person allows 3 at a time/);
  assert.match(t.hub.text("item/d.md"), /status: queued/);
  // Finishing one and starting the next can go in one save.
  assert.ok(!(await t.agent.use("update_doc", { changes: [...set("A", "done").changes, ...set("D", "active").changes] })).error);
  assert.ok(!(await t.mine.use("update_doc", set("X", "waiting"))).error);
});

test("an agent cannot bury the owner in suggestions, and one that takes the place of an older one still fits", async () => {
  const t = await crew({ "_meta/settings.md": `${ON}\n## Agents\n\n- open suggestions: 2\n` });
  assert.match((await t.agent.use("create_doc", make("item", "Rake"))).text, /Created|Saved/);
  assert.match(t.hub.text("item/rake.md"), /suggested_by: robot/);
  assert.match((await t.agent.use("create_doc", make("concept", "Sand"))).text, /^SUGGESTED/);
  for (const [type, title] of [["concept", "Silt"], ["item", "Spade"]]) {
    const r = await t.agent.use("create_doc", make(type, title));
    assert.ok(r.error); assert.match(r.text, /2 of your suggestions wait for the person already, and they allow 2 at a time/);
  }
  assert.ok(!t.hub.text("item/spade.md"));
  assert.match((await t.agent.use("create_doc", make("concept", "Sand"))).text, /^SUGGESTED/, "the same one again is no new one");
  assert.ok(!(await t.agent.use("create_doc", make("concept", "Diary", { area: "agent-robot" }))).error, "its own area stays free");
  await t.mine.use("update_doc", set("Rake", "queued"));
  assert.match((await t.agent.use("create_doc", make("item", "Spade"))).text, /Created|Saved/, "one was answered, so there is room again");
  assert.match((await t.agent.use("find_docs")).text, /The person's limits for you: 120 calls an hour, 3 active tasks at a time, and 2 suggestions/);
});

test("the settings page names a line about agents that is not clear", async () => {
  const sv = await service();
  await assert.rejects(save(sv, `${SETTINGS}\n## Agents\n\n- calls per hour: many\n`), /Under "## Agents", "- calls per hour: many" is not clear/);
  await assert.rejects(save(sv, `${SETTINGS}\n## Agents\n\n- active items: 0\n`), /with a number of at least 1/);
  await save(sv, `${SETTINGS}\n## Agents\n\n- **Active items**: 5\n`);
  assert.equal((await loadMeta(sv.db)).limits, '{"active":5}');
  await save(sv, SETTINGS);
  assert.equal((await loadMeta(sv.db)).limits, undefined);
});

test("six AIs save at the same moment: each change arrives, once", async () => {
  const names = ["One", "Two", "Three", "Four", "Five", "Six"], t = await setup({ "concept/log.md": note({ title: "Log", body: "Start." }) }), all = [];
  for (const n of names) all.push(await t.connect(n));
  await all[0].use("find_docs");
  const said = await Promise.all(all.flatMap((a, i) => [1, 2].map((k) => a.use("update_doc", { changes: [{ doc: "Log", edits: [{ op: "append", text: `Entry ${names[i]} ${k}.` }] }] }))));
  assert.deepEqual(said.filter((r) => r.error), []);
  const text = t.hub.text("concept/log.md");
  for (const n of names) for (const k of [1, 2]) assert.equal(text.split(`Entry ${n} ${k}.`).length, 2, `${n} ${k}`);
  assert.equal(await t.meta("turn"), undefined, "the last one gave its turn back");
});

test("a save that was cut off while it had its turn holds up the others only for a moment", async () => {
  const t = await setup({ "concept/log.md": note({ title: "Log", body: "Start." }) }), a = await t.connect("One");
  await setMeta(t.db, "turn", { id: "gone", until: Date.now() + 700 }).run();
  const began = Date.now();
  assert.ok(!(await a.use("update_doc", { changes: [{ doc: "Log", edits: [{ op: "append", text: "Entry." }] }] })).error);
  assert.ok(Date.now() - began >= 650 && Date.now() - began < 5000);
  assert.equal(await t.meta("turn"), undefined);
});

test("what happened is written down: saved, suggested, answered, refused, and by the owner", async () => {
  const t = await crew();
  await t.mine.use("create_doc", make("concept", "Sand"));
  await t.agent.use("create_doc", make("concept", "Silt"));
  await t.agent.use("read_doc", { doc: "Pills" }); await t.agent.use("read_doc", { doc: "Pills" });
  await t.mine.use("update_doc", { changes: [{ doc: "Sand", edits: [{ op: "replace", find: "not there", with: "x" }] }] });
  await t.mine.use("find_docs", { query: "clay" }); await t.mine.use("read_doc", { doc: "Soil" });
  const id = (await t.db.prepare("SELECT id FROM asks WHERE state = 'suggested'").first()).id;
  await t.mine.use("update_doc", set(`suggestion:${id}`, "refused"));
  await t.page("/apps", { id: t.agent.id, do: "pause" });
  const all = await t.events(), short = all.map((e) => `${e.who} ${e.what}`);
  assert.deepEqual(short, ["the owner owner", "the owner owner", "Claude saved", "Robot suggested", "Robot refused", "Claude refused", "Robot declined", "the owner owner"]);
  assert.equal(all[4].n, 2, "the same again counts up"); assert.equal(all[2].why, "Nightly research");
  assert.match(all[5].why, /not there|exact/); assert.match(all[6].why, /Answered in a chat, as Claude says/); assert.equal(all[7].title, "Robot: paused");
  const list = (await t.mine.use("find_docs", { type: "event" })).text;
  assert.match(list, /^What happened, newest first[\s\S]*- \d\d:\d\d[^\n]* the owner: Robot: paused[\s\S]*Robot, refused: something confidential \(2 times\)[\s\S]*Claude, saved: /);
  assert.ok(!(await t.mine.use("find_docs", { type: "event", status: "refused" })).text.includes("saved:"));
  assert.match((await t.mine.use("find_docs", { type: "event", query: "silt robot" })).text, /Robot, declined[\s\S]*Robot, suggested/);
  assert.match((await t.mine.use("find_docs", { type: "event", status: "stable" })).text, /must be one of: saved, suggested/);
  assert.match((await t.mine.use("find_docs", { type: "event", limit: 2 })).text, /There are more\. Call this again with page 2/);
  assert.match((await t.mine.use("find_docs", { type: "event", changed_since: localDay(new Date(Date.now() + 2 * DAY).toISOString(), "UTC") })).text, /Nothing like that/);
});

test("what happened to something confidential is said without its name, and cannot be found by it", async () => {
  const t = await crew();
  await t.mine.use("create_doc", { ...make("concept", "Diagnosis", { area: "health" }), reason: "A new diagnosis" });
  const last = (await t.events()).at(-1);
  assert.equal(last.closed, 1); assert.match(last.title, /diagnosis/);
  const list = (await t.mine.use("find_docs", { type: "event" })).text;
  assert.match(list, /Claude, saved: something confidential/); assert.ok(!/iagnosis/.test(list));
  assert.match((await t.mine.use("find_docs", { type: "event", query: "diagnosis" })).text, /Nothing like that/);
  await t.db.prepare("UPDATE apps SET confidential = 1, open_until = unixepoch() + 600 WHERE name = 'Claude'").run();
  assert.match((await t.mine.use("find_docs", { type: "event", query: "diagnosis" })).text, /concept\/diagnosis\.md\. A new diagnosis/);
});

test("an agent sees what happened only when a grant names it", async () => {
  const t = await crew();
  assert.match((await t.agent.use("find_docs", { type: "event" })).text, /only when the person grants it the type event by name/);
  t.hub.push({ "grant/log.md": grant("Log", "agent: robot\naccess: read\ntypes:\n  - event\n") });
  assert.match((await t.agent.use("find_docs", { type: "event" })).text, /What happened, newest first/);
});

test("with the ledger off and no agent, nothing is written down", async () => {
  const t = await setup({ "concept/soil.md": note({ title: "Soil", body: "Clay." }) }), a = await t.connect("Claude");
  await a.use("create_doc", make("concept", "Sand"));
  assert.equal((await t.db.prepare("SELECT count(*) AS n FROM events").first()).n, 0);
});

test("each day that is over becomes one file that no AI can change, and it is no document", async () => {
  const t = await crew(), noon = Date.UTC(2026, 11, 10, 12);
  await t.db.prepare("DELETE FROM events").run();
  await happened(t.db, { who: "Claude", what: "saved", title: "Sand", why: "Asked" }, noon);
  await happened(t.db, { who: "Claude", what: "saved", title: "Pills", closed: true }, noon + 1000);
  await happened(t.db, { who: "Robot", what: "refused", title: "Soil" }, noon + DAY);
  const s = async () => t.session({ app: undefined });
  const zone = (await loadMeta(t.db)).zone;
  assert.equal(await fileEvents(await s()), true);
  const path = `_meta/events/${localDay(new Date(noon).toISOString(), zone)}.md`, text = t.hub.text(path);
  assert.match(text, /^# What happened on 2026-12-10[\s\S]*- [^\n]*Claude, saved: Sand\. Asked\n- [^\n]*Claude, saved: something confidential\n$/); assert.ok(!text.includes("Pills"));
  assert.equal(await fileEvents(await s()), true); assert.ok(t.hub.text("_meta/events/2026-12-11.md"));
  assert.equal(await fileEvents(await s()), false, "nothing left to put in a file");
  const seen = (await t.mine.use("find_docs")).text;
  assert.ok(!/changed directly on GitHub|_meta\/events/.test(seen), seen.slice(0, 300));
  assert.match((await t.mine.use("read_doc", { doc: `/${path}` })).text, /Claude, saved: Sand/);
  const no = await t.mine.use("update_doc", { changes: [{ doc: `/${path}`, edits: [{ op: "append", text: "Forged." }] }] });
  assert.ok(no.error); assert.ok(!t.hub.text(path).includes("Forged"));
  // The database was made again from nothing: the rest of a day goes under what is there.
  await t.db.prepare("DELETE FROM events").run(); await setMeta(t.db, "filed", null).run();
  await happened(t.db, { who: "Claude", what: "saved", title: "Later" }, noon + 9000);
  await fileEvents(await s());
  assert.match(t.hub.text(path), /Sand\. Asked[\s\S]*Claude, saved: Later\n$/);
});

test("the daily files are read like find_docs shows events: an agent needs a grant naming them, and a long day comes in parts", async () => {
  const t = await crew(), long = `# What happened on 2026-12-11\n\n${Array.from({ length: 1300 }, (_, i) => `- 10:${String(i % 60).padStart(2, "0")} Claude, saved: Note ${i}. Asked`).join("\n")}\n`;
  t.hub.push({ "_meta/events/2026-12-10.md": "# What happened on 2026-12-10\n\n- 09:00 Claude, saved: Sand. Asked\n", "_meta/events/2026-12-11.md": long });
  for (const doc of ["/_meta/events/2026-12-10.md", "/_meta/events", "_meta/events/"]) {
    const r = (await t.agent.use("read_doc", { doc })).text;
    assert.match(r, /only when the person grants it the type event by name/, doc); assert.ok(!r.includes("Sand"));
  }
  assert.ok(!/events/.test((await t.agent.use("read_doc", { doc: "/_meta" })).text));
  const list = (await t.mine.use("read_doc", { doc: "/_meta" })).text;
  assert.match(list, /- \/_meta\/settings\.md\n- \/_meta\/events\/: what happened, one file for each day from 2026-12-10 to 2026-12-11/);
  assert.equal(list.match(/_meta\/events\/20/g).length, 1, "one line for all days");
  const first = (await t.mine.use("read_doc", { doc: "/_meta/events/2026-12-11.md" })).text, second = (await t.mine.use("read_doc", { doc: "/_meta/events/2026-12-11.md", part: 2 })).text;
  assert.match(first, /\(part 1 of 2\. Read the next one with part 2\.\)/); assert.ok(!first.includes("Note 1299.")); assert.match(second, /Note 1299\. Asked\n*\(part 2 of 2/);
  t.hub.push({ "grant/log.md": grant("Log", "agent: robot\naccess: read\ntypes:\n  - event\n") });
  assert.match((await t.agent.use("read_doc", { doc: "/_meta/events/2026-12-10.md" })).text, /Claude, saved: Sand/);
});

test("each instruction for the AI starts a line of its own", async () => {
  const { INSTRUCTIONS } = await import("../src/tools.js");
  assert.ok(!/[.:]- [A-Z/]/.test(INSTRUCTIONS), "two points run together");
  assert.ok(INSTRUCTIONS.length < 2048);
});

test("what happened outlives reading all documents again, and goes after 90 days", async () => {
  const t = await crew(), n = (await t.events()).length;
  assert.ok(n > 0);
  await t.page("/rebuild", {}); await t.tick(17, 3);
  assert.equal((await t.events()).length, n);
  await forgetEvents(t.db, Date.now() + 89 * DAY).run(); assert.equal((await t.events()).length, n);
  await forgetEvents(t.db, Date.now() + 91 * DAY).run(); assert.equal((await t.events()).length, 0);
});

test("the board shows each state side by side, with what was finished this week, also with a thousand tasks", async () => {
  const files = Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`item/t${i}.md`, item(`T${i}`, i < 940 ? "queued" : i < 950 ? "active" : i < 960 ? "waiting" : "done", i === 7 ? "importance: high\nagent: robot\n" : "")]));
  const sv = await service({ "_meta/settings.md": ON, ...files });
  const { callTool } = await import("../src/tools.js");
  const { catchUp } = await import("../src/map.js");
  for (let left = 1; left;) ({ left } = await catchUp(await sv.session()));
  await sv.db.prepare("UPDATE documents SET updated = CASE WHEN path LIKE 'item/t97%' THEN '2026-01-01T00:00:00Z' ELSE ? END").bind(new Date().toISOString()).run();
  const board = (await callTool(await sv.session(), "find_docs", { type: "board" })).text;
  assert.match(board, /^\(The text below [^\n]*\)\n\nSuggested by an AI[^\n]*\(0\)\n\nTo do \(940\):\n- \[T7\][^\n]*high importance; agent: robot[\s\S]*- and 930 more: find_docs with type item and status queued\n\nBeing worked on \(10\):/);
  assert.match(board, /Finished in the last 7 days \(30\):/); assert.ok(board.length < 8000);
  assert.match((await callTool(await sv.session(), "find_docs", { type: "board", fields: { agent: "robot" } })).text, /To do \(1\)/);
  assert.match((await callTool(await sv.session(), "find_docs", { type: "item" })).text, /^960 open items, in the order in which to do them, 1 to 25/);
});

test("an area can be left out of searches, and is still searched when it is asked for", async () => {
  const sv = await service({ "concept/soil.md": note({ title: "Soil", body: "Clay near the shed." }), "concept/budget.md": note({ title: "Budget", area: "work", body: "Clay costs 40." }),
    "decision/oven.md": note({ type: "decision", title: "Oven", area: "work", body: "Clay oven.", more: "search_priority: normal\n" }), "concept/diary.md": note({ title: "Diary", area: "agent-robot", body: "Clay again." }) });
  const { callTool } = await import("../src/tools.js"), found = async (args) => [...(await callTool(await sv.session(), "find_docs", args)).text.matchAll(/^\d+\. \[([^\]]+)\]/gm)].map((m) => m[1]).sort();
  await callTool(await sv.session(), "find_docs");
  assert.deepEqual(await found({ query: "clay" }), ["Budget", "Oven", "Soil"], "what an agent keeps for itself is not in the way");
  assert.deepEqual(await found({ query: "clay", area: "agent-robot" }), ["Diary"]);
  await save(sv, `${SETTINGS}\n## Search priority\n\n- area work: excluded\n`);
  assert.deepEqual(await found({ query: "clay" }), ["Oven", "Soil"], "what a document says itself comes first");
  assert.deepEqual(await found({ query: "clay", area: "work" }), ["Budget", "Oven"]);
  await save(sv, `${SETTINGS}\n## Search priority\n\n- area work: normal\n- concept: excluded\n`);
  assert.deepEqual(await found({ query: "clay" }), ["Budget", "Oven"], "the area comes before the type");
  await assert.rejects(save(sv, `${SETTINGS}\n## Search priority\n\n- area moon: lower\n`), /"moon" is not one of your areas/);
});
