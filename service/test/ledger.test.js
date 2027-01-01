// The ledger: tasks, approvals and the other documents several AIs can work from, and the steps they go through.
import assert from "node:assert/strict";
import test from "node:test";
import { checkRegularly } from "../src/check.js";
import { ledgerTypes } from "../src/ledger.js";
import { catchUp } from "../src/map.js";
import { answerAsk, changeSettings, readSettings } from "../src/save.js";
import { loadMeta, setMeta } from "../src/store.js";
import { localDay } from "../src/time.js";
import { callTool } from "../src/tools.js";
import { describe, parseProcess, parseType } from "../src/types.js";
import { FakeD1, SETTINGS, note, service } from "./fakes.js";

const ON = `${SETTINGS}\n## Ledger\n\n- on\n`;
const day = (n) => localDay(new Date(Date.now() + n * 86_400_000).toISOString(), "UTC");
const item = (title, status, more = "") => note({ type: "item", title, status, more, body: `About ${title}.` });
const call = async (sv, name, args = {}, over) => callTool(await sv.session(over), name, args);
const text = async (...a) => (await call(...a)).text;
const make = (sv, type, title, fields = {}, more = {}) => text(sv, "create_doc", { docs: [{ type, title, description: `About ${title}.`, area: "home", body: `The text of ${title}.`, fields, ...more }] });
const set = (sv, doc, field, value) => call(sv, "update_doc", { changes: [{ doc, edits: [{ op: "set", field, value }] }] });
const go = async (sv, doc, status) => (await set(sv, doc, "status", status)).text;
const yes = async (sv, said, answer = true) => answerAsk(await sv.session(), /\/approve\/([\w-]+)/.exec(said)[1], answer);
const versionOf = (sv, path) => sv.db.db.prepare("SELECT sha FROM documents WHERE path = ?").get(path).sha;
const save = async (sv, content) => { const s = await sv.session(), { version } = await readSettings(s); return changeSettings(s, { text: content, version, sure: false }); };

test("the types of the ledger are written without a mistake, and nobody else can take their names", () => {
  assert.deepEqual(ledgerTypes().map((t) => t.name), ["item", "assignment", "event", "card", "connection", "approval", "grant"]);
  for (const t of ledgerTypes()) assert.ok(describe(t).length > 40);
  assert.match(parseType("_meta/types/item.md", "---\ntype: item\ndescription: x\n---\n").wrong.join(), /a name 2mem keeps for its own objects/);
  for (const t of ["event", "log"]) assert.match(parseType(`_meta/types/${t}.md`, `---\ntype: ${t}\ndescription: x\n---\n`).wrong.join(), /a name 2mem keeps for its own objects/);
});

test("with the ledger off nothing is different, and files in its folders are not taken for documents", async () => {
  const sv = await service({ "item/roof.md": item("Roof", "queued"), "concept/soil.md": note({ title: "Soil", body: "Clay." }) });
  const shape = await text(sv, "find_docs");
  assert.match(shape, /^1 document\./);
  assert.ok(!/item|approval|now \d{4}|process/.test(shape.split("2mem page")[0]), shape);
  assert.ok(!/For the person it is now/.test(await text(sv, "find_docs", { query: "clay" })));
  assert.match(await make(sv, "item", "Gutter"), /objects are switched off/);
  assert.match(await text(sv, "find_docs", { type: "item" }), /objects are switched off/);
  assert.deepEqual((await sv.session()).types, []);
});

test("the owner switches it on and off on the settings page, and no task is lost either way", async () => {
  const sv = await service({ "item/roof.md": item("Roof", "queued") });
  await text(sv, "find_docs");
  await assert.rejects(save(sv, `${SETTINGS}\n## Ledger\n\n- yes\n`), /a line that says "- on" or "- off"/);
  assert.match((await save(sv, `${ON}\n## Search priority\n\n- item: lower\n`)).text, /Your settings are saved/);
  assert.match(await text(sv, "find_docs"), /\n- item: what has to be done[\s\S]*\n- approval: /);
  assert.match(await text(sv, "find_docs", { type: "item" }), /^1 open item[\s\S]*\[Roof\]/);
  assert.ok(!(await text(sv, "find_docs")).includes("changed directly on GitHub"));
  await save(sv, SETTINGS);
  assert.match(await text(sv, "find_docs"), /- item: [^\n]*switched objects off, but there are still documents/);
  assert.ok(!(await text(sv, "find_docs")).includes("- approval:"));
  assert.match(await text(sv, "read_doc", { doc: "Roof" }), /About Roof/);
  // On GitHub it works the same way.
  sv.hub.push({ "_meta/settings.md": ON });
  const outside = await text(sv, "find_docs");
  assert.match(outside, /changed: Your 2mem settings/); assert.ok(!outside.includes("Your own document types"));
  assert.match(outside, /- grant: /);
});

test("what to do now: late first, then what waits too long, then by importance", async () => {
  const sv = await service({ "_meta/settings.md": ON,
    "item/a.md": item("Paint", "queued"), "item/b.md": item("Roof", "queued", "importance: high\n"), "item/c.md": item("Taxes", "active", `due: ${day(-3)}\nnext_move: Sam\n`),
    "item/d.md": item("Permit", "waiting", "next_move: the city\n"), "item/e.md": item("Gift", "queued", `due: ${day(4)}\nimportance: low\n`), "item/f.md": item("Shed", "active", "agent: researcher\n"),
    "item/g.md": item("Pond", "suggested"), "item/h.md": item("Fence", "done"), "item/i.md": item("Boat", "dropped"), "item/j.md": item("Letter", "waiting"),
    "item/k.md": note({ type: "item", title: "Pills", status: "active", area: "health" }) });
  await text(sv, "find_docs");
  sv.db.db.exec(`UPDATE documents SET updated = '${day(-20)}T10:00:00Z' WHERE title = 'Permit'`);
  const list = await text(sv, "find_docs", { type: "item" });
  assert.match(list, /^8 open items, in the order in which to do them:/);
  assert.deepEqual([...list.matchAll(/- \[(\w+)\]/g)].map((m) => m[1]), ["Taxes", "Permit", "Gift", "Shed", "Roof", "Paint", "Letter", "Pond"]);
  assert.match(list, /Past the promised day:\n- \[Taxes\][^\n]*next move: Sam; promised for \S+, 3 days ago/);
  assert.match(list, /Waiting for more than 14 days:\n- \[Permit\][^\n]*next move: the city/);
  assert.match(list, /\[Shed\][^\n]*agent: researcher/); assert.match(list, /\[Letter\][^\n]*nobody is named for the next move/);
  assert.match(list, /Suggested by an AI: for the person to accept or drop:\n- \[Pond\]/);
  assert.match(list, /Confidential documents also match/); assert.ok(!list.includes("Pills"));
  assert.match(list, /For the person it is now \d{4}-/);
  const two = await text(sv, "find_docs", { type: "item", limit: 3, page: 3 });
  assert.match(two, /^8 open items[^\n]*, 7 to 8:/); assert.deepEqual([...two.matchAll(/- \[(\w+)\]/g)].map((m) => m[1]), ["Letter", "Pond"]);
  assert.match(await text(sv, "find_docs", { type: "item", page: 9 }), /^There is no page 9/);
  assert.match(await text(sv, "find_docs", { type: "item", status: "done" }), /^1 document:\n\(The text below [^\n]*\)\n- \[Fence\]/);
  assert.match(await text(sv, "find_docs", { type: "item", area: "work" }), /^Nothing is open/);
  assert.match(await text(sv, "find_docs", { fields: { agent: "Researcher" } }), /^1 document:\n\(The text below [^\n]*\)\n- \[Shed\]/);
  assert.match(await text(sv, "find_docs", { type: "item", fields: { importance: "high" } }), /^1 open item[\s\S]*Roof/);
  assert.match(await text(sv, "find_docs", { fields: { colour: "red" } }), /There is no field "colour"\. There are: next_move, due/);
  // A search for words says where the tasks are, and what is finished stands behind what is not.
  const found = await text(sv, "find_docs", { query: "about roof fence" });
  assert.match(found, /call find_docs with type "item" and no query/);
});

test("an item takes only the steps there are, and starts where a new one can", async () => {
  const sv = await service({ "_meta/settings.md": ON });
  await text(sv, "find_docs");
  assert.match(await make(sv, "item", "Roof", { due: "2027-05-01", importance: "high" }), /^Saved/);
  assert.match(sv.hub.text("item/roof.md"), /status: queued[\s\S]*due: "2027-05-01"\nimportance: high/);
  assert.match(await make(sv, "item", "Idea", {}, { status: "suggested" }), /^Saved/);
  assert.match(await make(sv, "item", "Old", {}, { status: "done" }), /a new item starts as "queued" or "suggested" or "active" or "waiting"/);
  assert.match(await go(sv, "Idea", "active"), /an item cannot go from "suggested" to "active"\. From "suggested" it can go to: queued, dropped/);
  const all = ["suggested", "queued", "active", "waiting", "done", "dropped"], { moves } = ledgerTypes()[0];
  for (const from of all) for (const to of all) if (from !== to) {
    sv.hub.push({ "item/idea.md": item("Idea", from) });
    await call(sv, "find_docs");
    const said = await go(sv, "Idea", to);
    if (moves.some(([a, b]) => a === from && b === to)) assert.match(said, /^Saved/, `${from} to ${to}`); else assert.match(said, /cannot go from/, `${from} to ${to}`);
  }
  // A long text that arrives in parts is no way around it.
  await make(sv, "item", "Long", {}, { status: "unfinished" });
  assert.match(await go(sv, "Long", "done"), /a new item starts as/);
  assert.match(await go(sv, "Long", "queued"), /^Saved/);
});

test("an approval is about one version, and only the owner's yes on their own page gives it", async () => {
  const sv = await service({ "_meta/settings.md": ON, "decision/roof.md": note({ type: "decision", title: "Red roof", body: "We take red tiles." }), "record/pills.md": note({ type: "record", title: "Pills", area: "health", body: "Two a day." }) });
  await text(sv, "find_docs");
  const version = versionOf(sv, "decision/roof.md").slice(0, 10);
  assert.match(await make(sv, "approval", "Roof yes", { doc: "Red roof", version: "0000000000" }), /must be the version of \/decision\/roof\.md as it is now/);
  assert.match(await make(sv, "approval", "Roof yes", { doc: "Red roof" }), /"version" is missing/);
  assert.match(await make(sv, "approval", "Roof yes", { doc: "Red roof", version }, { status: "given" }), /a new approval starts as "asked"/);
  assert.match(await make(sv, "approval", "Pills yes", { doc: "Pills", version }), /That document is confidential/);
  assert.match(await make(sv, "approval", "Roof yes", { doc: "Red roof", version }), /^Saved/);
  assert.match(sv.hub.text("approval/roof-yes.md"), new RegExp(`doc: /decision/roof.md\nversion: "?${versionOf(sv, "decision/roof.md")}`));
  assert.match((await set(sv, "Roof yes", "doc", "/record/pills.md")).text, /"doc" cannot be changed after the first save/);
  const said = await go(sv, "Roof yes", "given");
  assert.match(said, /Nothing has changed yet[\s\S]*Approve "Red roof"/);
  assert.match(sv.db.db.prepare("SELECT detail FROM asks").get().detail, /\/decision\/roof\.md, version \w{10}[\s\S]*We take red tiles\./);
  assert.match(sv.hub.text("approval/roof-yes.md"), /status: asked/);
  assert.equal((await yes(sv, said)).state, "done");
  assert.match(sv.hub.text("approval/roof-yes.md"), /status: given/);
  assert.match(sv.hub.commits.at(-1).message, /Approved by the owner on the 2mem page/);
  assert.match(await go(sv, "Roof yes", "asked"), /cannot go from "given" to "asked"/);
  // Once the document has changed, an older question can no longer be answered with yes.
  await make(sv, "approval", "Roof again", { doc: "Red roof", version });
  await call(sv, "update_doc", { changes: [{ doc: "Red roof", edits: [{ op: "append", text: "Or blue ones." }] }] });
  assert.match(await go(sv, "Roof again", "given"), /was changed after this approval was asked for/);
});

test("an approval of something confidential is confidential too", async () => {
  const sv = await service({ "_meta/settings.md": ON, "record/pills.md": note({ type: "record", title: "Pills", area: "health", body: "Two a day." }) });
  await call(sv, "find_docs");
  const version = versionOf(sv, "record/pills.md").slice(0, 10);
  const r = await call(sv, "create_doc", { docs: [{ type: "approval", title: "Pills yes", description: "x", area: "home", body: "x", fields: { doc: "Pills", version } }] }, { open: true });
  assert.match(r.text, /\[confidential\]/);
});

const WORK = `---
process: client-work
description: how work for a client gets done
type: item
area: work
moves:
  - {from: [suggested, queued], to: [queued, active, dropped]}
  - {from: active, to: waiting, needs: [next_move]}
  - {from: waiting, to: active}
  - {from: active, to: done, approval: true}
  - {from: done, to: dropped, by: owner}
  - {from: queued, to: done, after: due}
---
`;

test("a process is read line by line, and every mistake is named", () => {
  const path = "_meta/processes/client-work.md", types = ledgerTypes();
  assert.equal(parseProcess(path, WORK, types).process.moves.length, 11);
  for (const [from, to, why] of [
    ["process: client-work", "process: other", /must be the same as the file name/],
    ["type: item", "type: thing", /must be the type it is for/],
    ["type: item", "type: approval", /the steps of an approval are fixed/],
    ["to: waiting,", "to: resting,", /the state "resting", which is not one of: suggested/],
    ["needs: [next_move]", "needs: [colour]", /needs the field "colour", which this type does not have/],
    ["after: due", "after: agent", /"after" must name a field of this type that holds a date/],
    ["by: owner", "by: sam", /"by" can only be owner/],
    ["approval: true", "approval: sure", /"approval" must be true or false/],
    ["approval: true", "when: today", /"when" at a move is not a word 2mem knows here/],
    ["area: work", "place: work", /"place" is not a line 2mem knows here/],
    [/moves:[\s\S]*---/, "---", /"moves" is missing/],
  ]) assert.match(parseProcess(path, WORK.replace(from, to), types).wrong?.join("; ") ?? "", why, String(to));
});

test("a process holds in its own area only, with each of its conditions", async () => {
  const sv = await service({ "_meta/settings.md": ON, "_meta/processes/client-work.md": WORK });
  assert.match(await text(sv, "find_docs"), /processes, which 2mem holds every save to:\n- client-work: how work for a client gets done\. For type item in the area work\. Allowed moves: suggested to queued or active or dropped[\s\S]*active to waiting \(needs next_move\)[\s\S]*active to done \(needs an approval of this version\)[\s\S]*done to dropped \(needs the person's yes\)/);
  const work = { area: "work" };
  assert.match(await make(sv, "item", "Quick", {}, { ...work, status: "waiting" }), /a new item starts as "queued" or "suggested" or "active" \(process client-work\)/);
  await make(sv, "item", "Site", {}, work); await make(sv, "item", "Shed");
  assert.match(await go(sv, "Shed", "done"), /^Saved/);
  assert.match(await go(sv, "Site", "done"), /it can only go to "done" after the day in "due", which is not filled in/);
  await set(sv, "Site", "due", day(2));
  assert.match(await go(sv, "Site", "done"), /after the day in "due", \d{4}-\d\d-\d\d \(process client-work\)/);
  assert.match(await go(sv, "Site", "active"), /^Saved/);
  assert.match(await go(sv, "Site", "waiting"), /"next_move" must be filled in \(process client-work\)/);
  assert.match(await text(sv, "update_doc", { changes: [{ doc: "Site", edits: [{ op: "set", field: "next_move", value: "Ann" }, { op: "set", field: "status", value: "waiting" }] }] }), /^Saved/);
  await go(sv, "Site", "active");

  // Done needs an approval of the very text there is.
  assert.match(await go(sv, "Site", "done"), /needs the person's approval of this version first/);
  const version = versionOf(sv, "item/site.md").slice(0, 10);
  await make(sv, "approval", "Site is good", { doc: "Site", version });
  assert.match(await go(sv, "Site", "done"), /needs the person's approval of this version first/, "asked is not given");
  await yes(sv, await go(sv, "Site is good", "given"));
  assert.match(await text(sv, "update_doc", { changes: [{ doc: "Site", edits: [{ op: "append", text: "And more." }, { op: "set", field: "status", value: "done" }] }] }), /change only the status in this save/);
  await call(sv, "update_doc", { changes: [{ doc: "Site", edits: [{ op: "append", text: "And more." }] }] });
  assert.match(await go(sv, "Site", "done"), /needs the person's approval of this version first/, "an approval of the version before does not count");
  await make(sv, "approval", "Site is still good", { doc: "Site", version: versionOf(sv, "item/site.md").slice(0, 10) });
  await yes(sv, await go(sv, "Site is still good", "given"));
  assert.match(await go(sv, "Site", "done"), /^Saved/);

  // A step only the owner can allow, and no way around it by moving the item elsewhere.
  const asked = await go(sv, "Site", "dropped");
  assert.match(asked, /Move "Site" from "done" to "dropped"/);
  assert.equal((await yes(sv, asked, false)).state, "declined");
  assert.match(sv.hub.text("item/site.md"), /status: done/);
  assert.match((await set(sv, "Site", "area", "home")).text, /Take "Site" out of the process "client-work"/);
});

test("a deleted approval does not come back as given without a yes", async () => {
  const sv = await service({ "_meta/settings.md": ON, "decision/roof.md": note({ type: "decision", title: "Red roof", body: "Red." }) });
  await call(sv, "find_docs");
  await make(sv, "approval", "Roof yes", { doc: "Red roof", version: versionOf(sv, "decision/roof.md") });
  await yes(sv, await go(sv, "Roof yes", "given"));
  const at = sv.hub.now.oid;
  await go(sv, "Roof yes", "withdrawn");
  assert.match(await text(sv, "update_doc", { changes: [{ doc: "Roof yes", edits: [{ op: "restore", version: at }] }] }), /cannot go from "withdrawn" to "given"/);
  await yes(sv, await text(sv, "delete_doc", { doc: "Roof yes" }));
  assert.match(await text(sv, "update_doc", { changes: [{ doc: "/approval/roof-yes.md", edits: [{ op: "restore", version: at }] }] }), /Bring back "Roof yes" as "given"/);
});

test("a mistake in a process keeps the last good one, and taking it away ends it", async () => {
  const sv = await service({ "_meta/settings.md": ON, "_meta/processes/client-work.md": WORK });
  await call(sv, "find_docs");
  sv.hub.push({ "_meta/processes/client-work.md": WORK.replace("by: owner", "by: sam") });
  assert.match(await text(sv, "find_docs"), /the process "client-work" has a mistake \(\/_meta\/processes\/client-work\.md\): "by" can only be owner[\s\S]*last good version counts/i);
  await make(sv, "item", "Site", {}, { area: "work" });
  assert.match(await go(sv, "Site", "waiting"), /cannot go from "queued" to "waiting" \(process client-work\)/);
  sv.hub.push({ "_meta/processes/client-work.md": null });
  assert.match(await text(sv, "find_docs"), /deleted: Your own processes/);
  assert.match(await go(sv, "Site", "waiting"), /^Saved/);
  assert.equal((await sv.session()).processes.length, 0);
});

test("a process also works for a type everybody has, without the ledger", async () => {
  const sv = await service({ "_meta/processes/check.md": "---\nprocess: check\ndescription: somebody reads it first\ntype: procedure\nmoves:\n  - {from: draft, to: stable, by: owner}\n  - {from: stable, to: [draft, deprecated]}\n---\n" });
  await call(sv, "find_docs");
  assert.match(await make(sv, "procedure", "Bake", {}, { status: "stable" }), /a new procedure starts as "draft" \(process check\)/);
  assert.match(await make(sv, "procedure", "Bake"), /^Saved/);
  assert.match(await go(sv, "Bake", "stable"), /Move "Bake" from "draft" to "stable"/);
  assert.match(await make(sv, "concept", "Yeast", {}, { status: "stable" }), /^Saved/);
});

test("2mem's copy of the ledger is the same as one made from nothing, and the regular check finds nothing wrong", async () => {
  const sv = await service({ "_meta/settings.md": ON, "_meta/processes/client-work.md": WORK });
  await call(sv, "find_docs");
  await make(sv, "item", "Roof", { due: "2027-05-01" }); await make(sv, "connection", "Mail", { kind: "mcp", tools: ["send", "read"] });
  await go(sv, "Roof", "active"); await set(sv, "Roof", "due", null); await set(sv, "Roof", "agent", "researcher");
  assert.match(await text(sv, "find_docs", { fields: { tools: "read" } }), /^1 document:\n\(The text below [^\n]*\)\n- \[Mail\]/);
  const fresh = new FakeD1(), s = await sv.session(), clean = await loadMeta(fresh);
  const again = { ...s, db: fresh, meta: clean, areas: [], types: [], processes: [], gh: Object.assign(Object.create(Object.getPrototypeOf(s.gh)), s.gh, { db: fresh }) };
  while ((await catchUp(again)).left);
  const dump = (db) => ["SELECT path, sha, type, status, problems FROM documents ORDER BY path", "SELECT * FROM facts ORDER BY 1, 2", "SELECT k, v FROM meta WHERE k IN ('types', 'processes', 'ledger') ORDER BY k"].map((q) => db.db.prepare(q).all());
  assert.deepEqual(dump(sv.db), dump(fresh));
  assert.equal(dump(sv.db)[1].length, 3);
  await checkRegularly(await sv.session());
  assert.equal((await sv.session()).meta.findings, undefined);
  // An older version of the program forgets the ledger. Its documents and fields are back after the update.
  sv.db.db.exec("DELETE FROM facts; UPDATE meta SET v = '6' WHERE k = 'schema'");
  await setMeta(sv.db, "version", "1.3.0-old").run();
  await call(sv, "find_docs");
  assert.deepEqual(dump(sv.db)[1], dump(fresh)[1]);
});
