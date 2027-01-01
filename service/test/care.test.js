// Locked notes, dates of copied notes, changes made outside 2mem, notes that cannot be read, long lists.
import assert from "node:assert/strict";
import test from "node:test";
import { catchUp, findDates, setAsideNotes } from "../src/map.js";
import { split } from "../src/note.js";
import { answerAsk } from "../src/save.js";
import { loadMeta } from "../src/store.js";
import { callTool } from "../src/tools.js";
import { FakeD1, note, service } from "./fakes.js";

const call = async (sv, name, args, over) => callTool(await sv.session(over), name, args);
const ask = (text) => /\/approve\/([\w-]+)/.exec(text)?.[1];
const edit = (title, ...edits) => ({ changes: [{ doc: title, edits }] });
const quiet = async (work) => { const { error, warn } = console; console.error = console.warn = () => {}; try { return await work(); } finally { Object.assign(console, { error, warn }); } };

const FILES = {
  "narrative/book.md": note({ type: "narrative", title: "Book", more: "locked: true\n", body: "Chapter one. See [tools](/reference/tools.md)." }),
  "reference/tools.md": note({ type: "reference", title: "Tools", body: "A spade." }),
};

test("a locked document changes only with a yes, and stays locked", async () => {
  const sv = await service(FILES);
  assert.match((await call(sv, "find_docs", { locked: true })).text, /^1 document:\n\(The text below [^\n]*\)\n- \[Book\]\(\/narrative\/book\.md\) \(narrative, stable, home, locked/);
  assert.match((await call(sv, "read_doc", { doc: "Book" })).text, /Locked: a change needs the person's yes/);

  const change = edit("Book", { op: "replace", find: "Chapter one.", with: "Chapter 1." });
  const asked = (await call(sv, "update_doc", change)).text;
  assert.match(asked, /^Nothing has changed yet[\s\S]*Change the locked document "Book"[\s\S]*This document is locked[\s\S]*unlock it/);
  assert.match(sv.hub.text("narrative/book.md"), /Chapter one/);
  assert.equal((await answerAsk(await sv.session(), ask(asked), true)).state, "done");
  assert.match(sv.hub.text("narrative/book.md"), /locked: true[\s\S]*Chapter 1\./);
});

test("locking needs no yes, unlocking does, and nothing unlocks a document by the way", async () => {
  const sv = await service(FILES);
  assert.match((await call(sv, "update_doc", edit("Tools", { op: "set", field: "locked", value: true }))).text, /^Saved/);
  assert.match(sv.hub.text("reference/tools.md"), /\nlocked: true\n/);
  const before = (await call(sv, "read_doc", { doc: "Tools", show: "history" })).text.match(/- (\w{10}) {2}.*start/)[1];
  for (const op of [{ op: "set", field: "description", value: "Other." }, { op: "set", field: "locked", value: "no" }, { op: "rename", title: "Spades" }]) {
    assert.ok(ask((await call(sv, "update_doc", edit("Tools", op))).text), op.op);
  }
  // The version from before the lock comes back locked, so on its own it changes nothing.
  assert.match((await call(sv, "update_doc", edit("Tools", { op: "restore", version: before }))).text, /^Nothing changed/);
  const back = ask((await call(sv, "update_doc", edit("Tools", { op: "restore", version: before }, { op: "append", text: "Back." }))).text);
  await answerAsk(await sv.session(), back, true);
  assert.match(sv.hub.text("reference/tools.md"), /\nlocked: true\n[\s\S]*Back\./);

  const open = (await call(sv, "update_doc", edit("Tools", { op: "set", field: "locked", value: false }))).text;
  assert.match(open, /Unlock "Tools"/);
  await answerAsk(await sv.session(), ask(open), true);
  assert.ok(!sv.hub.text("reference/tools.md").includes("locked"));
  assert.match((await call(sv, "update_doc", edit("Tools", { op: "append", text: "A fork." }))).text, /^Saved/);
});

test("a broken header does not open a locked document", async () => {
  const sv = await service({ "concept/odd.md": "---\ntitle: Odd\nlocked: true\nnonsense\n---\nText that stays.\n" });
  assert.ok(ask((await call(sv, "update_doc", edit("/concept/odd.md", { op: "append", text: "More." }), { open: true })).text));
});

test("renaming another document still updates the link inside a locked one", async () => {
  const sv = await service(FILES);
  assert.match((await call(sv, "update_doc", edit("Tools", { op: "rename", title: "Garden tools" }))).text, /Links updated in: Book/);
  assert.match(sv.hub.text("narrative/book.md"), /locked: true[\s\S]*\/reference\/garden-tools\.md/);
});

const COPIED = "created: 2021-03-04T15:00:00Z\nchanged: 2024-05-06T01:30:00Z\ncopied: 2026-12-18T12:00:00Z\n";

test("a copied document keeps its own dates until it changes here", async () => {
  const sv = await service(FILES);
  await call(sv, "find_docs", {});
  await sv.db.prepare("INSERT INTO meta (k, v) VALUES ('zone', 'America/New_York')").run();
  sv.hub.push({ "record/old.md": note({ type: "record", title: "Old", more: COPIED, body: "Long ago." }) });
  const list = async (args) => (await call(sv, "find_docs", args)).text;
  assert.match(await list({ type: "record" }), /\[Old\]\(\/record\/old\.md\) \(record, stable, home, changed 2024-05-05\)/);
  assert.match(await list({ type: "record", changed_since: "2024-05-06" }), /No documents match/);
  assert.match((await call(sv, "read_doc", { doc: "Old" })).text, /Made 2021-03-04 10:00, copied here 2026-12-18 07:00\./);

  // Reading everything again must not give it the date of the copy.
  await sv.db.batch([sv.db.prepare("UPDATE documents SET sha = '', updated = NULL"), sv.db.prepare("DELETE FROM meta WHERE k = 'head'")]);
  await call(sv, "find_docs", {});
  await findDates(await sv.session());
  assert.match(await list({ type: "record" }), /changed 2024-05-05/);

  assert.match((await call(sv, "update_doc", edit("Old", { op: "append", text: "And now." }))).text, /^Saved/);
  const { header } = split(sv.hub.text("record/old.md"));
  assert.ok(header.includes("created: 2021-03-04T15:00:00Z") && header.includes("copied: 2026-12-18T12:00:00Z") && !header.includes("changed:"), header);
  assert.ok(!(await list({ type: "record" })).includes("changed 2024"));
});

test("a date that is not one is named, and the AI does not set the date of change", async () => {
  const sv = await service({ ...FILES, "record/bad.md": note({ type: "record", title: "Bad", more: "created: 4 March 2021\ncopied: 2026-12-18T12:00:00-05:00\n" }) });
  assert.match((await call(sv, "find_docs", { problems: true })).text, /"created" must be a day[\s\S]*"copied" must be a day/);
  assert.match((await call(sv, "update_doc", edit("Tools", { op: "set", field: "changed", value: "2020-01-01" }))).text, /NOT SAVED[\s\S]*"changed" cannot be changed here\. These fields can be changed: description, status, area, confidential, locked/);
});

test("changes made outside 2mem are told once, and own saves never", async () => {
  const sv = await service({ ...FILES, "concept/gift.md": note({ title: "Gift", more: "confidential: true\n", body: "Secret." }) });
  const look = async (over) => (await call(sv, "find_docs", {}, over)).text;
  assert.ok(!(await look()).includes("without 2mem"));
  await call(sv, "update_doc", edit("Tools", { op: "append", text: "A fork." }));
  assert.ok(!(await look()).includes("without 2mem"));

  sv.hub.push({ "reference/tools.md": "---\ntitle: Tools\n---\nRuined.\n", "narrative/book.md": null, "concept/new.md": note({ title: "New" }), "concept/gift.md": note({ title: "Gift", more: "confidential: true\n", body: "Other." }) });
  const told = await look();
  assert.match(told, /^Tell the person: their documents were changed directly on GitHub, without 2mem\./);
  for (const line of [/- changed: Tools \/reference\/tools\.md\. Needs fixing: .*"type" is missing/, /- deleted: Book \/narrative\/book\.md/, /- added: New \/concept\/new\.md/, /one or more confidential documents/]) assert.match(told, line);
  assert.ok(!told.includes("Gift"));
  assert.ok(!(await look()).includes("without 2mem"));
});

test("an AI without access to confidential documents hears nothing about them, the next one does", async () => {
  const sv = await service({ "concept/gift.md": note({ title: "Gift", more: "confidential: true\n", body: "Secret." }) });
  await call(sv, "find_docs", {});
  sv.hub.push({ "concept/gift.md": null });
  const other = { app: { id: "a2", name: "Gemini", confidential: false } };
  assert.ok(!(await call(sv, "find_docs", {}, other)).text.includes("without 2mem"));
  const told = (await call(sv, "find_docs", {})).text;
  assert.match(told, /one or more confidential documents/); assert.ok(!told.includes("Gift"));
});

test("a change to the settings outside 2mem is told, also together with a save", async () => {
  const sv = await service(FILES);
  await call(sv, "find_docs", {});
  sv.hub.push({ "_meta/settings.md": "## Areas\n\n- home: all\n" });
  assert.match((await call(sv, "update_doc", edit("Tools", { op: "append", text: "A rake." }))).text, /^Saved[\s\S]*changed: Your 2mem settings \/_meta\/settings\.md/);
});

test("a change that is 2mem's own, but was not on the map yet, raises no alarm", async () => {
  const sv = await service(FILES);
  await call(sv, "find_docs", {});
  sv.db.failNext = null;
  const s = await sv.session(), batch = sv.db.batch.bind(sv.db);
  let n = 0;
  sv.db.batch = async (list) => { if (++n && sv.hub.now.by.includes("bot")) { sv.db.batch = batch; throw new Error("D1 is busy"); } return batch(list); };
  await quiet(() => callTool(s, "update_doc", edit("Tools", { op: "append", text: "A rake." })));
  sv.db.batch = batch;
  const text = (await call(sv, "find_docs", { query: "rake" })).text;
  assert.match(text, /Tools/); assert.ok(!text.includes("without 2mem"));
});

test("a document that stops the reading every time is set aside, and the others go on", async () => {
  const sv = await service({ "concept/a.md": note({ title: "A", body: "First." }), "concept/m.md": note({ title: "Monster", body: "Huge." }), "concept/z.md": note({ title: "Z", body: "Last." }) });
  // Whatever this note does, the request ends in the middle. Time goes by between the attempts.
  const real = sv.db.batch.bind(sv.db);
  sv.db.batch = async (list) => { if (sv.die) throw new Error("stopped"); return real(list); };
  let turns = 0;
  for (;;) {
    const s = await sv.session(), files = s.gh.files.bind(s.gh);
    s.gh.files = async (v, paths) => { sv.die = paths.includes("concept/m.md"); return files(v, paths); };
    const r = await catchUp(s).catch(() => null);
    sv.die = false;
    if (r && !r.left) break;
    assert.ok(++turns < 12, "never ends");
    const m = (await loadMeta(sv.db)).trying;
    if (m) await sv.db.prepare("UPDATE meta SET v = ? WHERE k = 'trying'").bind(JSON.stringify({ ...JSON.parse(m), at: 0 })).run();
  }
  assert.deepEqual(await setAsideNotes(sv.db), ["concept/m.md"]);
  for (const word of ["First", "Last"]) assert.match((await call(sv, "find_docs", { query: word })).text, /1\. \[[AZ]\]/);
  assert.match((await call(sv, "update_doc", edit("A", { op: "append", text: "Works." }))).text, /^Saved/);
  // Nobody could read whether it is confidential, so it is closed.
  assert.match((await call(sv, "read_doc", { doc: "/concept/m.md" })).text, /confidential/);
  // Made smaller on GitHub, it comes back.
  sv.hub.push({ "concept/m.md": note({ title: "Monster", body: "Small now." }) });
  assert.match((await call(sv, "find_docs", { query: "small" })).text, /Monster/);
  assert.deepEqual(await setAsideNotes(sv.db), []);
});

test("GitHub being away never sets a document aside", async () => {
  const sv = await service(FILES);
  for (let i = 0; i < 5; i++) {
    const s = await sv.session(), at = JSON.parse(s.meta.trying ?? "null");
    assert.equal(at, null);
    s.gh.files = async () => { throw Object.assign(new Error("away"), { status: 502 }); };
    await assert.rejects(catchUp(s));
  }
  assert.deepEqual(await setAsideNotes(sv.db), []);
});

test("a long list comes in pages, without gaps or repeats", async () => {
  const sv = await service(Object.fromEntries(Array.from({ length: 83 }, (_, i) => [`concept/n${i}.md`, note({ title: `Document ${i}` })])));
  while ((await catchUp(await sv.session())).left);
  const seen = [];
  for (let page = 1; page < 9; page++) {
    const { text } = await call(sv, "find_docs", { type: "concept", limit: 50, page });
    seen.push(...text.matchAll(/\/concept\/n\d+\.md/g));
    if (page === 1) assert.match(text, /^83 documents, 1 to 50:[\s\S]*Call this again with page 2 and limit 50\.$/);
    if (!text.includes("There are more")) { assert.equal(page, 2); break; }
  }
  assert.equal(new Set(seen.map(String)).size, 83); assert.equal(seen.length, 83);
  assert.match((await call(sv, "find_docs", { type: "concept", page: 9 })).text, /There is no page 9/);
});

test("a database from before this version is extended, and nothing in it is lost", async () => {
  const db = new FakeD1();
  await loadMeta(db);
  for (const t of ["in", "moved", "dated"]) db.db.exec(`DROP TRIGGER documents_${t}`);
  for (const c of ["locked", "created", "copied", "search_priority", "since"]) db.db.exec(`ALTER TABLE documents DROP COLUMN ${c}`);
  for (const c of ["agent", "paused", "quiet", "heard", "hour", "calls"]) db.db.exec(`ALTER TABLE apps DROP COLUMN ${c}`);
  db.db.exec("ALTER TABLE asks DROP COLUMN strict; INSERT INTO apps VALUES ('a9', 'c9', 'Gemini', 'gemini.google.com', 1, 0, 5)");
  db.db.exec("UPDATE meta SET v = '1' WHERE k = 'schema'; INSERT INTO meta VALUES ('zone', 'UTC'); INSERT INTO documents VALUES ('concept/x.md', 'abc', 'n1', 'concept', 'X', '', 'stable', 'home', 0, 5, NULL, '[]')");
  const meta = await loadMeta(db);
  assert.equal(meta.schema, "11"); assert.equal(meta.zone, "UTC");
  // An AI that was connected already stays the owner's own, and is not called unused right after the update.
  const app = await db.prepare("SELECT agent, paused, confidential, heard > unixepoch() - 60 AS now FROM apps").first();
  assert.deepEqual({ ...app }, { agent: "", paused: 0, confidential: 1, now: 1 });
  assert.deepEqual({ ...(await db.prepare("SELECT title, locked, created, search_priority FROM documents").first()) }, { title: "X", locked: 0, created: null, search_priority: "" });
});

test("the update from 1.1.1 keeps everything, also when the old version was put back for a while", async () => {
  const db = new FakeD1();
  await loadMeta(db);
  db.db.exec("INSERT INTO meanings (path, sha, marks, v) VALUES ('concept/x.md', 'abc', '[]', 'old'); ALTER TABLE meanings DROP COLUMN rough; ALTER TABLE meanings DROP COLUMN compared; UPDATE meta SET v = '2' WHERE k = 'schema'");
  const row = async () => ({ ...(await db.prepare("SELECT * FROM meanings").first()) });
  let meta = await loadMeta(db);
  assert.deepEqual([meta.schema, meta.roughen], ["11", "yes"]);
  assert.deepEqual(await row(), { path: "concept/x.md", sha: "abc", marks: "[]", v: "old", rough: null, compared: "" });
  // 1.1.1 knows nothing about the new column, so what it left there may belong to an older text.
  db.db.exec("UPDATE meanings SET rough = 'stale'; UPDATE meta SET v = '2' WHERE k = 'schema'; DELETE FROM meta WHERE k = 'roughen'");
  meta = await loadMeta(db);
  assert.deepEqual([meta.schema, meta.roughen], ["11", "yes"]);
  assert.equal((await row()).rough, null);
});
