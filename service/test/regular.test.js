// The regular check: silent when all is well, as often as the owner wants, and what it finds goes away when it is put right.
import assert from "node:assert/strict";
import test from "node:test";
import { checkIsDue, checkRegularly, markSeen } from "../src/check.js";
import { catchUp } from "../src/map.js";
import { parseSettings } from "../src/note.js";
import { answerAsk } from "../src/save.js";
import { callTool } from "../src/tools.js";
import { SETTINGS, note, service } from "./fakes.js";

const FILES = { "concept/garden.md": note({ title: "Garden" }), "reference/tools.md": note({ type: "reference", title: "Tools", body: "A spade." }) };
const call = async (sv, name, args = {}, over) => (await callTool(await sv.session(over), name, args)).text;
const now = () => Math.floor(Date.now() / 1000);
async function ready(files = FILES) {
  const sv = await service(files);
  await call(sv, "find_docs");
  return { sv, check: async () => { while ((await catchUp(await sv.session())).left); return checkRegularly(await sv.session()); } };
}
const meta = async (sv) => (await sv.session()).meta;
const texts = async (sv) => JSON.parse((await meta(sv)).findings ?? '{"items":[]}').items.map((i) => i.text);

test("all is well: nobody hears of it, and it is written down for the owner's page", async () => {
  const { sv, check } = await ready();
  assert.equal(checkIsDue(await meta(sv)), true, "the first one comes soon after the setup");
  await check();
  assert.match(await call(sv, "find_docs"), /^2 documents\./);
  assert.deepEqual(await texts(sv), []);
  const { text, tries } = JSON.parse((await meta(sv)).checked);
  assert.deepEqual([text, tries], ["It found all 2 documents in place.", undefined]);
  assert.equal(checkIsDue(await meta(sv)), false);
});

test("how often: daily unless the owner says otherwise, and a check after an update counts", () => {
  const ago = (days, every, more = {}) => checkIsDue({ every, checked: JSON.stringify({ checked: now() - days * 86400 }), ...more });
  assert.deepEqual([ago(0.5), ago(1), ago(1, "daily"), ago(6, "weekly"), ago(7, "weekly"), ago(29, "monthly"), ago(30, "monthly"), ago(400, "off")], [false, true, true, false, true, false, true, false]);
  assert.equal(checkIsDue({ every: "off" }), false);
  assert.equal(ago(9, "weekly", { upgrade: JSON.stringify({ state: "done", checked: now() - 86400 }) }), false);
});

test("the line in the settings can be written in many ways", () => {
  const every = (text) => parseSettings(`# Settings\n\n## Areas\n\n- home: x\n- weekly: notes of the week\n\n${text}`).every;
  for (const [text, want] of [["", ""], ["## Regular check\n\n- weekly\n", "weekly"], ["## regular check\nMonthly.", "monthly"], ["## Regular Check\n\nIt can be daily or off.\n\n* **Off** (too busy)\n- daily", "off"],
    ["## Regular check\n\nDaily, weekly, monthly or off.\n\n- weekly", "weekly"], ["## Regular check\n\n- hourly", ""], ["## Other\n\n- weekly", ""]]) assert.equal(every(text), want, text);
  assert.deepEqual(parseSettings("## Areas\n- home: x\n\n## Regular check\n- daily\n").areas.map((a) => a.name), ["home"], "not an area");
});

test("the owner changes it through an AI, with a yes, or by hand on GitHub", async () => {
  const { sv } = await ready();
  const add = (line) => ({ changes: [{ doc: "/_meta/settings.md", edits: [{ op: "append", text: `## Regular check\n\n- ${line}` }] }] });
  assert.match(await call(sv, "update_doc", add("sometimes")), /one of these words: daily, weekly, monthly, off/);
  assert.match(await call(sv, "update_doc", add("off")), /Give them this link/);
  const ask = sv.db.db.prepare("SELECT * FROM asks WHERE state = 'waiting'").get();
  assert.match(ask.detail, /The regular check would be: off\. After an update 2mem still checks once\./);
  await answerAsk(await sv.session(), ask.id, true);
  assert.equal((await meta(sv)).every, "off");
  sv.hub.push({ "_meta/settings.md": `${SETTINGS}\n## Regular check\n\n- monthly\n` });
  await call(sv, "find_docs");
  assert.equal((await meta(sv)).every, "monthly");
  sv.hub.push({ "_meta/settings.md": SETTINGS });
  await call(sv, "find_docs");
  assert.equal((await meta(sv)).every, undefined);
});

test("a damaged copy is repaired and told once, and does not come back", async () => {
  const { sv, check } = await ready();
  await check();
  sv.db.db.exec("UPDATE sections SET text = 'A' WHERE path = 'reference/tools.md'");
  await check();
  assert.match(await call(sv, "find_docs"), /Tell the person now[\s\S]*- 2mem's own copy of 1 document was not right and is being read again from GitHub/);
  assert.match(await call(sv, "read_doc", { doc: "Tools" }), /A spade\./);
  await markSeen(sv.db, JSON.parse((await meta(sv)).findings).items.map((i) => i.key));
  await check(); await check();
  assert.deepEqual(await texts(sv), []);

  // Also when what was written down before is the part that is wrong, as after a change in how texts are cut up.
  sv.db.db.exec("UPDATE baseline SET chars = 1 WHERE path = 'reference/tools.md'; DELETE FROM meta WHERE k = 'seen'");
  await check(); await check();
  assert.equal((await texts(sv)).length, 1);
});

test("a document that went without 2mem is told until it is seen, one deleted or renamed through 2mem is not", async () => {
  const { sv, check } = await ready({ ...FILES, "concept/pond.md": note({ title: "Pond" }), "concept/shed.md": note({ title: "Shed" }) });
  await check();
  await call(sv, "delete_doc", { doc: "Pond" });
  await answerAsk(await sv.session(), sv.db.db.prepare("SELECT id FROM asks WHERE state = 'waiting'").get().id, true);
  assert.equal(sv.hub.text("concept/pond.md"), undefined);
  assert.match(await call(sv, "update_doc", { changes: [{ doc: "Shed", edits: [{ op: "rename", title: "Barn" }] }] }), /is now \/concept\/barn\.md/);
  await check();
  assert.deepEqual(await texts(sv), []);

  sv.hub.push({ "concept/garden.md": null });
  await call(sv, "find_docs"); await check(); await check();
  assert.deepEqual((await texts(sv)).map((t) => t.slice(0, 94)), ['Deleted, or given another file name, but not through 2mem: "Garden" (/concept/garden.md). If y']);
  await markSeen(sv.db, JSON.parse((await meta(sv)).findings).items.map((i) => i.key));
  await check();
  assert.deepEqual(await texts(sv), []);
});

test("a long text of which the rest never came is told after half a day, until it is finished", async () => {
  const { sv, check } = await ready();
  await call(sv, "create_doc", { docs: [{ type: "reference", title: "Manual", description: "x", area: "home", status: "unfinished", body: "Part one." }] });
  await check();
  assert.deepEqual(await texts(sv), [], "the rest may still be on its way");
  sv.db.db.exec("UPDATE documents SET updated = '2026-01-01T00:00:00Z' WHERE title = 'Manual'");
  await check();
  assert.match((await texts(sv)).join(), /^Still unfinished: "Manual" \(\/reference\/manual\.md\)/);
  await call(sv, "update_doc", { changes: [{ doc: "Manual", edits: [{ op: "set", field: "status", value: "draft" }] }] });
  await check();
  assert.deepEqual(await texts(sv), []);
});

test("two documents with one title are told, until that is put right", async () => {
  const { sv, check } = await ready();
  await check();
  sv.hub.push({ "concept/tools.md": note({ title: "Tools", id: "nother" }) });
  await check();
  const found = await texts(sv);
  assert.equal(found.length, 2); assert.ok(found.every((t) => t.startsWith("Has the same title")));
  const keys = JSON.parse((await meta(sv)).findings).items.map((i) => i.key);
  await markSeen(sv.db, keys);
  await check();
  assert.deepEqual(await texts(sv), [], "seen is seen");

  sv.hub.push({ "concept/tools.md": note({ title: "Other tools", id: "nother" }) });
  await check();
  assert.deepEqual(JSON.parse((await meta(sv)).seen), []);
  sv.hub.push({ "concept/tools.md": note({ title: "Tools", id: "nother" }) });
  await check();
  assert.equal((await texts(sv)).length, 2, "it came back, so it is news again");
  sv.hub.push({ "concept/tools.md": note({ title: "Other tools", id: "nother" }) });
  await check();
  assert.equal((await meta(sv)).findings, undefined, "put right before anybody looked");
});

test("a check that fails three times says so once, and tries again the next day", async () => {
  const { sv } = await ready();
  for (let i = 0; i < 3; i++) {
    const s = await sv.session();
    s.gh.tree = async () => { throw new Error("GitHub is away"); };
    await assert.rejects(checkRegularly(s));
    assert.equal(checkIsDue(await meta(sv)), true);
  }
  await checkRegularly(await sv.session());
  assert.match((await texts(sv)).join(), /^The regular check could not be finished 3 times in a row/);
  assert.equal(checkIsDue(await meta(sv)), false);
});

test("a save during the check puts it off without counting as a failure", async () => {
  const { sv } = await ready();
  const s = await sv.session(), tree = s.gh.tree.bind(s.gh);
  s.gh.tree = async (head) => { const t = await tree(head); await call(sv, "update_doc", { changes: [{ doc: "Tools", edits: [{ op: "append", text: "A hoe." }] }] }); return t; };
  await checkRegularly(s);
  assert.deepEqual(JSON.parse((await meta(sv)).checked), {});
  assert.equal(checkIsDue(await meta(sv)), true);
});
