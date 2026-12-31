// The owner's own document types, the rules no AI can change, and the way to an update.
import assert from "node:assert/strict";
import test from "node:test";
import pkg from "../package.json" with { type: "json" };
import { checkRegularly } from "../src/check.js";
import { catchUp } from "../src/map.js";
import { openAreasPage, settingsPage } from "../src/pages.js";
import { answerAsk } from "../src/save.js";
import { loadMeta, setMeta } from "../src/store.js";
import { callTool } from "../src/tools.js";
import { parseType } from "../src/types.js";
import { FakeD1, note, service } from "./fakes.js";

const PLANT = `---
type: plant
description: how do I care for this plant
fields:
  - {name: planted, kind: date, required: true, about: the day it went into the ground}
  - {name: light, values: [sun, shade]}
  - {name: height, kind: number}
  - {name: edible, kind: yes_no}
  - {name: friends, kind: list}
states: [seed, growing, gone]
moves:
  - {from: seed, to: growing}
  - {from: [seed, growing], to: gone}
---

What I want to know about every plant in the garden.
`;
const plant = (title, { status = "growing", more = "planted: 2026-04-01\n", body = "Water it." } = {}) => note({ type: "plant", title, status, more, body });
const FILES = { "_meta/types/plant.md": PLANT, "plant/rose.md": plant("Rose"), "concept/soil.md": note({ title: "Soil", body: "Clay." }) };
const call = async (sv, name, args = {}, over) => callTool(await sv.session(over), name, args);
const create = (sv, more) => call(sv, "create_doc", { docs: [{ type: "plant", title: "Mint", description: "A herb.", area: "home", body: "Grows everywhere.", ...more }] });
const set = (sv, doc, field, value) => call(sv, "update_doc", { changes: [{ doc, edits: [{ op: "set", field, value }] }] });
const meta = async (sv) => (await sv.session()).meta;

test("a definition is read line by line, and every mistake is named", () => {
  const path = "_meta/types/plant.md", { type } = parseType(path, PLANT);
  assert.deepEqual(type.fields.map((f) => [f.name, f.kind, !!f.required]), [["planted", "date", true], ["light", "text", false], ["height", "number", false], ["edible", "yes_no", false], ["friends", "list", false]]);
  assert.deepEqual(type.moves, [["seed", "growing"], ["seed", "gone"], ["growing", "gone"]]);
  const wrong = (from, to, at = path) => parseType(at, PLANT.replace(from, to)).wrong?.join("; ") ?? "";
  for (const [from, to, why, at] of [
    ["type: plant", "type: plants", /must be the same as the file name/],
    ["description: how do I care for this plant\n", "", /"description" is missing/],
    ["type: plant", "type: concept", /"concept" is a type 2mem has already/, "_meta/types/concept.md"],
    ["kind: number", "kind: integer", /the kind of "height" must be one of/],
    ["name: height", "name: status", /"status" exists in every document already/],
    ["name: height", "name: light", /"light" is there twice/],
    ["name: height", "name: My Height", /needs a name in lowercase/],
    ["{from: seed, to: growing}", "{from: seed, to: grown}", /the state "grown", which is not one of/],
    ["{from: seed, to: growing}", "{from: seed}", /each move needs "from" and "to"/],
    ["states: [", "stats: [", /"stats" is not a line 2mem knows/],
    ["required: true", "required: always", /must be true or false/],
  ]) assert.match(wrong(from, to, at), why, to);
  assert.match(parseType(path, "no header").wrong.join(), /./);
});

test("an AI learns the person's own types, and saves documents that fit them", async () => {
  const sv = await service(FILES);
  assert.match((await call(sv, "find_docs")).text, /own types[^\n]*\n- plant: how do I care for this plant\. fields: planted \(date, required, the day it went into the ground\); light \(sun \/ shade\)[^\n]*status: seed, growing, gone\. allowed moves: seed to growing/);
  assert.match((await create(sv)).text, /"planted" is missing: every plant has one/);
  assert.match((await create(sv, { fields: { planted: "in spring", light: "moon", height: "tall", edible: "maybe" } })).text, /"planted" must be a day[\s\S]*light "moon" must be one of: sun, shade[\s\S]*"height" must be a number[\s\S]*"edible" must be true or false/);
  assert.match((await create(sv, { fields: { planted: "2026-05-01", colour: "green" } })).text, /"colour" cannot be in "fields"\. The type plant has: planted, light/);
  assert.match((await create(sv, { fields: { planted: "2026-05-01" }, status: "growing" })).text, /a new plant starts as "seed"/);
  assert.match((await create(sv, { type: "tree" })).text, /"type" must be one of: concept,.*original, plant\./);
  assert.match((await create(sv, { type: "concept", fields: { planted: "2026-05-01" } })).text, /The type concept has no fields of its own/);
  const { text } = await create(sv, { fields: { planted: "2026-05-01", light: "shade", height: 30, edible: false, friends: ["cabbage", "tomato"] } });
  assert.match(text, /^Saved 1 new document:\n- \[Mint\]\(\/plant\/mint\.md\)/);
  assert.match(sv.hub.text("plant/mint.md"), /status: seed[\s\S]*planted: "2026-05-01"\nlight: shade\nheight: "30"\nedible: false\nfriends: \[cabbage, tomato\]\n---/);
  assert.match((await call(sv, "read_doc", { doc: "Mint" })).text, /planted: 2026-05-01; light: shade; height: 30; edible: false; friends: cabbage, tomato/);
  assert.match((await call(sv, "find_docs", { type: "plant", status: "seed" })).text, /^1 document:\n\(The text below [^\n]*\)\n- \[Mint\]/);
  assert.match((await call(sv, "find_docs", { query: "everywhere", type: "plant" })).text, /Mint/);
  assert.match((await call(sv, "find_docs", { status: "blue" })).text, /"status" must be one of: .*growing/);
  assert.match((await call(sv, "find_docs", { problems: true })).text, /^No documents match/);
});

test("a document goes only from one state to the next that the person allows", async () => {
  const sv = await service(FILES);
  await create(sv, { fields: { planted: "2026-05-01" } });
  assert.match((await set(sv, "Mint", "status", "growing")).text, /^Saved/);
  assert.match((await set(sv, "Mint", "status", "seed")).text, /cannot go from "growing" to "seed"\. From "growing" it can go to: gone/);
  assert.match((await set(sv, "Mint", "status", "stable")).text, /status "stable" must be one of: seed, growing, gone, unfinished/);
  assert.match((await set(sv, "Mint", "light", "sun")).text, /^Saved/);
  assert.match((await set(sv, "Mint", "edible", false)).text, /^Saved/);
  assert.match((await set(sv, "Mint", "planted", null)).text, /"planted" is missing/);
  assert.match((await set(sv, "Mint", "colour", "green")).text, /"colour" cannot be changed here.*planted, light, height/);
  assert.match((await set(sv, "Soil", "light", "sun")).text, /"light" cannot be changed here/);
  assert.match((await set(sv, "Mint", "status", "gone")).text, /^Saved/);
  assert.match((await set(sv, "Mint", "status", "growing")).text, /"gone" is where it ends/);
  // A long text that arrives in parts starts like any other when it is complete.
  await create(sv, { title: "Oak", status: "unfinished", fields: { planted: "2026-05-01" } });
  assert.match((await set(sv, "Oak", "status", "growing")).text, /a new plant starts as "seed"/);
  assert.match((await set(sv, "Oak", "status", "seed")).text, /^Saved/);
  assert.match((await call(sv, "update_doc", { changes: [{ doc: "Oak", edits: [{ op: "rename", title: "Old oak" }] }] })).text, /\/plant\/old-oak\.md/);
});

test("no AI can change the rules, also not with a yes that was asked before", async () => {
  const sv = await service(FILES);
  await call(sv, "find_docs");
  const before = sv.hub.commits.length;
  for (const doc of ["/_meta/settings.md", "_meta/types/plant.md", "/_META/Settings.md", "_meta", "/_meta/types/new.md", " /_meta/settings.md "]) {
    for (const op of [{ op: "append", text: "x" }, { op: "rewrite", text: "x", version: "0".repeat(10) }, { op: "restore", version: "0".repeat(10) }]) {
      const r = await call(sv, "update_doc", { changes: [{ doc, edits: [op] }] });
      assert.match(r.text, /only the person can change them[\s\S]*https:\/\/my\.example\.com\/settings/, `${doc} ${op.op}`);
      assert.ok(r.error);
    }
    assert.match((await call(sv, "delete_doc", { doc })).text, /only the person can change them/, doc);
  }
  await sv.db.prepare("INSERT INTO asks (id, app, kind, print, title, detail, args, shas, state, result, created) VALUES ('old0123456', 'a1', 'update_doc', 'p', 't', 'd', ?, '{}', 'waiting', '', ?)")
    .bind(JSON.stringify({ changes: [{ doc: "/_meta/settings.md", edits: [{ op: "append", text: "- x: y" }] }] }), Math.floor(Date.now() / 1000)).run();
  const late = await answerAsk(await sv.session(), "old0123456", true);
  assert.equal(late.state, "failed"); assert.match(late.text, /only the person can change them/);
  assert.equal(sv.hub.commits.length, before);
  // Reading them is fine.
  assert.match((await call(sv, "read_doc", { doc: "/_meta" })).text, /- \/_meta\/settings\.md\n- \/_meta\/types\/plant\.md/);
  assert.match((await call(sv, "read_doc", { doc: "/_meta/types/plant.md" })).text, /Only the person can change this[\s\S]*name: planted/);
});

test("a mistake in a definition changes nothing, is told, and goes away when it is put right", async () => {
  const sv = await service(FILES);
  await call(sv, "find_docs");
  sv.hub.push({ "_meta/types/plant.md": PLANT.replace("kind: number", "kind: integer") });
  const { text } = await call(sv, "find_docs", { type: "plant" });
  assert.match(text, /the type "plant" has a mistake \(\/_meta\/types\/plant\.md\): the kind of "height" must be one of[\s\S]*the last good version counts/i);
  assert.match(text, /\[Rose\]/);
  assert.match((await create(sv, { fields: { planted: "2026-05-01" } })).text, /Saved 1 new document/);
  sv.hub.push({ "_meta/types/plant.md": PLANT });
  await call(sv, "find_docs");
  assert.equal((await meta(sv)).findings, undefined);
  // A new one with a mistake does not exist yet, and its documents wait on GitHub.
  sv.hub.push({ "_meta/types/tool.md": "---\ntype: tool\n---\n", "tool/spade.md": note({ type: "tool", title: "Spade" }) });
  assert.match((await call(sv, "find_docs")).text, /this type does not exist/);
  assert.match((await call(sv, "read_doc", { doc: "Spade" })).text, /There is no document/);
  sv.hub.push({ "_meta/types/tool.md": "---\ntype: tool\ndescription: what is it for\n---\n" });
  await call(sv, "find_docs");
  assert.match((await call(sv, "read_doc", { doc: "Spade" })).text, /\[Spade\]\(\/tool\/spade\.md\)/);
});

test("a type can move all its documents down or out of searches, and a document's own search priority comes first", async () => {
  const ARCHIVE = "---\ntype: archive\ndescription: what was this, before it was replaced\nsearch_priority: excluded\n---\n";
  const old = (title, more = "") => note({ type: "archive", title, more, body: "The old garden plan." });
  const sv = await service({ "_meta/types/archive.md": ARCHIVE, "archive/plan-2024.md": old("Plan 2024"),
    "archive/plan-2025.md": old("Plan 2025", "search_priority: lower\n"), "concept/plan.md": note({ title: "Garden plan", body: "The garden plan for now." }) });
  const found = async (query) => [...(await call(sv, "find_docs", { query })).text.matchAll(/^\d+\. \[([^\]]+)\]/gm)].map((m) => m[1]);
  assert.deepEqual(await found("garden plan"), ["Garden plan", "Plan 2025"]);
  assert.match((await call(sv, "find_docs", { search_priority: "excluded" })).text, /^1 document:\n\(The text below [^\n]*\)\n- \[Plan 2024\]/);
  // Another priority in the type file reaches its documents at once.
  sv.hub.push({ "_meta/types/archive.md": ARCHIVE.replace("excluded", "lower") });
  await call(sv, "find_docs");
  const now = await found("garden plan");
  assert.equal(now[0], "Garden plan");
  assert.deepEqual(now.slice(1).sort(), ["Plan 2024", "Plan 2025"]);
  assert.deepEqual(parseType("_meta/types/archive.md", ARCHIVE.replace("excluded", "hidden")).wrong, ['"search_priority" must be one of: higher, normal, lower, excluded']);
  assert.equal(parseType("_meta/types/archive.md", ARCHIVE).type.priority, "excluded");
});

test("another definition checks its documents again, without calling them changed", async () => {
  const sv = await service({ ...FILES, "plant/fern.md": plant("Fern", { more: "planted: 2026-04-01\nlight: shade\nheight: 2.5\nedible: true\nfriends:\n  - moss\n" }) });
  await call(sv, "find_docs");
  sv.db.db.exec("UPDATE documents SET updated = '2026-01-05'");
  sv.hub.push({ "_meta/types/plant.md": PLANT.replace("{name: light,", "{name: light, required: true,") });
  const { text } = await call(sv, "find_docs", { problems: true });
  assert.match(text, /changed: Your own document types \/_meta\/types\//);
  assert.ok(!/changed: (?:Rose|Fern)/.test(text), text);
  assert.match(text, /\[Rose\][^\n]*\n\s+"light" is missing/);
  assert.ok(!text.includes("[Fern]"));
  assert.equal(sv.db.db.prepare("SELECT updated FROM documents WHERE path = 'plant/rose.md'").get().updated, "2026-01-05");
  // What was wrong before does not stop another change.
  assert.match((await set(sv, "Rose", "height", 80)).text, /^Saved/);
});

test("taking a definition away keeps the documents that are there", async () => {
  const sv = await service(FILES);
  await call(sv, "find_docs");
  sv.hub.push({ "_meta/types/plant.md": null });
  assert.match((await call(sv, "find_docs")).text, /its definition was removed, so the last one still counts/);
  assert.match((await call(sv, "read_doc", { doc: "Rose" })).text, /Water it\./);
  await checkRegularly(await sv.session());
  assert.equal((await meta(sv)).findings, undefined);
  sv.hub.push({ "plant/rose.md": null, "_meta/types/stone.md": "---\ntype: stone\ndescription: which stone is it\n---\n" });
  await call(sv, "find_docs");
  assert.deepEqual(JSON.parse((await meta(sv)).types).map((t) => t.name), ["stone"]);
});

test("2mem's copy of documents with their own type is the same as one made from nothing", async () => {
  const sv = await service(FILES);
  await create(sv, { fields: { planted: "2026-05-01" }, relates_to: [{ path: "/plant/rose.md", note: "next to it" }] });
  await set(sv, "Mint", "light", "sun");
  const fresh = new FakeD1(), s = await sv.session(), clean = await loadMeta(fresh);
  const again = { ...s, db: fresh, meta: clean, areas: [], types: [], gh: Object.assign(Object.create(Object.getPrototypeOf(s.gh)), s.gh, { db: fresh }) };
  while ((await catchUp(again)).left);
  const dump = (db) => ["SELECT path, sha, type, status, problems FROM documents ORDER BY path", "SELECT * FROM links ORDER BY 1, 2", "SELECT path, n, text FROM sections ORDER BY 1, 2"].map((q) => db.db.prepare(q).all());
  assert.deepEqual(dump(sv.db), dump(fresh));
});

test("going back to an older version and forward again brings the documents back", async () => {
  const sv = await service(FILES);
  await call(sv, "find_docs");
  // What 1.2.3 does: it does not know the folder, so it forgets those documents, and says which version it is.
  sv.db.db.exec("DELETE FROM documents WHERE type = 'plant'; DELETE FROM sections WHERE path LIKE 'plant/%'; DELETE FROM names WHERE path LIKE 'plant/%'; UPDATE meta SET v = '1.2.3-old' WHERE k = 'version'");
  assert.match((await call(sv, "read_doc", { doc: "Rose" })).text, /Water it\./);
});

test("an AI can bring the person to an update, and says so only when there is one", async () => {
  const sv = await service(FILES);
  const state = { app: { owner: { id: 1, login: "sam" } } };
  const at = async (newer, name, args) => {
    const s = await sv.session({ newer });
    s.gh.state.app = { ...s.gh.state.app, ...state.app };
    return (await callTool(s, name, args ?? {})).text;
  };
  const none = await at("", "find_docs");
  assert.ok(none.includes(`2mem version ${pkg.version}. No newer one is known`));
  assert.ok(!none.includes("Run workflow"));
  const some = await at("9.9.9", "find_docs");
  assert.match(some, /Version 9\.9\.9 is out\. Only the person can update it[\s\S]*https:\/\/github\.com\/sam\?tab=repositories&q=2mem[\s\S]*Update 2mem[\s\S]*Run workflow[\s\S]*refresh its tools/);
  for (const [name, args] of [["find_docs", { query: "clay" }], ["read_doc", { doc: "Soil" }]]) {
    assert.match(await at("9.9.9", name, args), /A newer version of 2mem is out: 9\.9\.9\. Tell the person once, and offer to help/);
    assert.ok(!(await at("", name, args)).includes("newer version"));
  }
});

test("the settings page shows exactly the text, and asks once more before an area opens", async () => {
  const text = "# Settings\n\n## Areas\n\n- home: <b>& \"garden\"\n", version = "a".repeat(40);
  const html = await settingsPage({ text, version, types: [{ name: "plant", about: "care", fields: [], gone: true }], github: "https://github.com", repo: { full: "sam/my-docs", branch: "main" } }).text();
  assert.match(html, /<textarea[^>]*>\n# Settings\n\n## Areas\n\n- home: &#60;b&#62;&#38; &#34;garden&#34;\n<\/textarea>/);
  assert.match(html, /plant<\/strong>: care[\s\S]*You removed its definition/);
  const ask = await openAreasPage({ opens: ["health"], fields: [["version", version], ["text", text]] }).text();
  assert.match(ask, /No longer confidential: health\.[\s\S]*name="sure" value="yes"/);
});

test("the settings of someone without any types are as they were", async () => {
  const sv = await service({ "concept/soil.md": note({ title: "Soil" }) });
  await call(sv, "find_docs");
  const m = await meta(sv);
  assert.deepEqual([m.types, m.types_sha], [undefined, undefined]);
  await setMeta(sv.db, "version", "x").run();
  assert.equal((await loadMeta(sv.db)).head, sv.hub.now.oid, "nothing is read again after an update");
});
