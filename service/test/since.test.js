// Since when a document is in its state, so that what is stuck can be found although somebody still writes in it.
import assert from "node:assert/strict";
import test from "node:test";
import { catchUp, findDates } from "../src/map.js";
import { loadMeta } from "../src/store.js";
import { localDay } from "../src/time.js";
import { callTool } from "../src/tools.js";
import { FakeD1, SETTINGS, note, service } from "./fakes.js";

const BOAT = `---
type: boat
description: how far is this boat
fields:
  - {name: length, kind: number}
states: [drawn, built, sailing]
moves:
  - {from: drawn, to: built}
  - {from: built, to: [drawn, sailing], by: owner}
---
`;
const ON = `${SETTINGS}\n## Ledger\n\n- on\n`;
const day = (n) => localDay(new Date(Date.now() + n * 86_400_000).toISOString(), "UTC"), moment = (n) => `${day(n)}T12:00:00Z`;
const call = async (sv, name, args = {}, over) => (await callTool(await sv.session(over), name, args)).text;
const edit = (sv, doc, ...edits) => call(sv, "update_doc", { changes: [{ doc, edits }] });
const go = (sv, doc, value) => edit(sv, doc, { op: "set", field: "status", value });
const since = (sv, path) => sv.db.db.prepare("SELECT since FROM documents WHERE path = ?").get(path)?.since;
/** As if it had been like this for so many days. */
const age = (sv, path, days) => sv.db.db.prepare("UPDATE documents SET since = ?, updated = ? WHERE path = ?").run(moment(-days), moment(-days), path);
/** As if 2mem had kept these days for a year. */
const kept = (sv) => sv.db.db.exec(`UPDATE meta SET v = '${moment(-365)}' WHERE k = 'since_from'`);
const world = async () => {
  const sv = await service({ "_meta/settings.md": ON, "_meta/types/boat.md": BOAT });
  for (const [type, title] of [["boat", "Dinghy"], ["boat", "Raft"], ["item", "Buy rope"], ["concept", "Knots"]]) await call(sv, "create_doc", { docs: [{ type, title, description: `About ${title}.`, area: "home", body: "Some text." }] });
  kept(sv);
  return sv;
};

test("an edit does not change since when a document is in its state, and a step does", async () => {
  const sv = await world(), path = "boat/dinghy.md";
  age(sv, path, 40);
  await edit(sv, "Dinghy", { op: "append", text: "The wood has come." });
  await edit(sv, "Dinghy", { op: "set", field: "length", value: 4 });
  assert.equal(since(sv, path), moment(-40));
  assert.match(await call(sv, "find_docs", { type: "boat", status: "drawn" }), new RegExp(`\\[Dinghy\\]\\(/boat/dinghy\\.md\\) \\(boat, drawn since ${day(-40)}, home, changed ${day(0)}\\)`));
  assert.match(await call(sv, "read_doc", { doc: "Dinghy" }), new RegExp(`drawn since ${day(-40)},`));
  await go(sv, "Dinghy", "built");
  assert.equal(localDay(since(sv, path), "UTC"), day(0));
});

test("what has not moved since a day is listed, the longest first, whatever was written in it", async () => {
  const sv = await world();
  age(sv, "boat/dinghy.md", 40); age(sv, "boat/raft.md", 90); age(sv, "item/buy-rope.md", 30);
  await edit(sv, "Raft", { op: "append", text: "Found more planks." });
  const stuck = await call(sv, "find_docs", { type: "boat", unmoved_since: day(-30) });
  assert.match(stuck, /^2 documents:[\s\S]*Raft[\s\S]*Dinghy/);
  assert.match(await call(sv, "find_docs", { type: "boat", unmoved_since: day(-60) }), /^1 document:[\s\S]*Raft/);
  await go(sv, "Raft", "built");
  assert.match(await call(sv, "find_docs", { type: "boat", unmoved_since: day(-60) }), /^No documents match/);
  assert.match(await call(sv, "find_docs", { type: "item", unmoved_since: day(-20) }), new RegExp(`Buy rope\\]\\([^)]*\\) \\(item, queued since ${day(-30)}`));
  assert.doesNotMatch(await call(sv, "find_docs", { type: "item", unmoved_since: day(-60) }), /Buy rope/);
  // On the day itself is not before it.
  age(sv, "boat/dinghy.md", 40);
  assert.doesNotMatch(await call(sv, "find_docs", { type: "boat", unmoved_since: day(-40) }), /Dinghy/);
  assert.match(await call(sv, "find_docs", { unmoved_since: day(-3) }), /needs a "type" as well/);
  assert.match(await call(sv, "find_docs", { type: "boat", unmoved_since: "last week" }), /"unmoved_since" must be a day that exists/);
});

test("only types with states of their own say since when", async () => {
  const sv = await world();
  assert.doesNotMatch(await call(sv, "find_docs", { type: "concept" }), /since \d{4}/);
  assert.match(await call(sv, "find_docs", { query: "text", type: "boat" }), /drawn since \d{4}-/);
});

test("another name is no new state", async () => {
  const sv = await world();
  age(sv, "boat/dinghy.md", 40);
  await edit(sv, "Dinghy", { op: "rename", title: "Tender" });
  assert.equal(since(sv, "boat/dinghy.md"), undefined);
  assert.equal(since(sv, "boat/tender.md"), moment(-40));
  assert.match(await call(sv, "find_docs", { query: "wood text", type: "boat" }), /Tender/);
  // Nor when very many documents link to it, and the rest is taken in a few at a time afterwards.
  const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`concept/c${i}.md`, note({ title: `C${i}`, body: "See [Tender](/boat/tender.md)." })]));
  sv.hub.push(many);
  while ((await catchUp(await sv.session())).left);
  age(sv, "boat/tender.md", 41);
  await edit(sv, "Tender", { op: "rename", title: "Skiff" });
  while ((await catchUp(await sv.session())).left);
  assert.equal(since(sv, "boat/skiff.md"), moment(-41));
  assert.equal(since(sv, "boat/tender.md"), undefined);
  assert.equal(sv.db.db.prepare("SELECT count(*) AS n FROM sections WHERE path IN ('boat/tender.md', 'boat/dinghy.md')").get().n, 0);
  assert.match(await call(sv, "read_doc", { doc: "Skiff" }), /Some text/);
});

test("a step made on GitHub counts from when 2mem saw it, and reading everything again changes nothing", async () => {
  const sv = await world(), path = "boat/dinghy.md";
  age(sv, path, 40);
  sv.hub.push({ [path]: sv.hub.text(path).replace("Some text.", "Other text.") });
  await catchUp(await sv.session());
  assert.equal(since(sv, path), moment(-40));
  sv.hub.push({ [path]: sv.hub.text(path).replace("status: drawn", "status: built") });
  await catchUp(await sv.session());
  assert.equal(localDay(since(sv, path), "UTC"), day(0));
  age(sv, path, 20);
  // What "Read all documents again" does.
  sv.db.db.exec("UPDATE documents SET sha = '', updated = NULL; DELETE FROM meta WHERE k IN ('head', 'settings_sha', 'types_sha')");
  await catchUp(await sv.session()); await findDates(await sv.session());
  assert.equal(since(sv, path), moment(-20));
});

test("a library that is there already: the last change is the earliest sure day, and lists say that it can be longer", async () => {
  const db = new FakeD1();
  await loadMeta(db);
  for (const t of ["in", "moved", "dated"]) db.db.exec(`DROP TRIGGER documents_${t}`);
  db.db.exec("ALTER TABLE documents DROP COLUMN since; DELETE FROM meta WHERE k = 'since_from'; UPDATE meta SET v = '10' WHERE k = 'schema'");
  const put = (path, status, updated) => db.db.prepare("INSERT INTO documents (path, sha, type, title, description, status, area, confidential, size, updated, problems) VALUES (?, 'a', 'item', 'X', '', ?, 'home', 0, 5, ?, '[]')").run(path, status, updated);
  put("item/a.md", "queued", moment(-9)); put("item/b.md", "queued", null);
  const day1 = await loadMeta(db), row = (p) => ({ ...db.db.prepare("SELECT status, since FROM documents WHERE path = ?").get(p) });
  assert.equal(day1.schema, "12"); assert.ok(day1.since_from > moment(-1));
  assert.deepEqual([row("item/a.md").since, row("item/b.md").since], [moment(-9), null]);
  // A document without a date gets one later, and then this one as well.
  db.db.exec(`UPDATE documents SET updated = '${moment(-5)}' WHERE path = 'item/b.md'`);
  assert.equal(row("item/b.md").since, moment(-5));
  // An older version that is put back for a while does not know the column. The database keeps the day all the same.
  db.db.exec("UPDATE meta SET v = '10' WHERE k = 'schema'");
  db.db.exec(`UPDATE documents SET status = 'active', updated = '${moment(-2)}' WHERE path = 'item/a.md'; UPDATE documents SET updated = '${moment(-1)}' WHERE path = 'item/b.md'`);
  const day2 = await loadMeta(db);
  assert.equal(day2.since_from, day1.since_from);
  assert.deepEqual([row("item/a.md").since, row("item/b.md").since], [moment(-2), moment(-5)]);
  // A step without a day of its own: the one that is there belongs to an earlier change.
  db.db.exec("UPDATE documents SET status = 'waiting' WHERE path = 'item/a.md'");
  assert.equal(localDay(row("item/a.md").since, "UTC"), day(0));

  const sv = await world();
  age(sv, "boat/raft.md", 9);
  sv.db.db.exec(`UPDATE meta SET v = '${moment(-3)}' WHERE k = 'since_from'`);
  const list = await call(sv, "find_docs", { type: "boat" });
  assert.match(list, new RegExp(`Raft\\][^\\n]*drawn since ${day(-9)} or longer,`));
  assert.match(list, new RegExp(`Dinghy\\][^\\n]*drawn since ${day(0)},`));
});

test("a waiting task that somebody writes in still counts as waiting for long, and an old finished one does not come back", async () => {
  const sv = await world(), path = "item/buy-rope.md";
  await go(sv, "Buy rope", "waiting");
  age(sv, path, 20);
  await edit(sv, "Buy rope", { op: "append", text: "Called the shop." });
  assert.match(await call(sv, "find_docs", { type: "item" }), /Waiting for more than 14 days:\n- \[Buy rope\]/);
  await go(sv, "Buy rope", "done");
  assert.match(await call(sv, "find_docs", { type: "board" }), /Finished in the last 7 days \(1\)/);
  age(sv, path, 20);
  await edit(sv, "Buy rope", { op: "append", text: "It was 20 meters." });
  assert.match(await call(sv, "find_docs", { type: "board" }), /Finished in the last 7 days \(0\)/);
});
