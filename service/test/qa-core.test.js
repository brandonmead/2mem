// Findings of the QA round on what the five tools do and say. Each test fails without its fix.
import assert from "node:assert/strict";
import test from "node:test";
import * as N from "../src/note.js";
import { answerAsk } from "../src/save.js";
import { callTool } from "../src/tools.js";
import { note, service } from "./fakes.js";

const call = async (sv, name, args, over) => callTool(await sv.session(over), name, args);
const doc = { type: "record", title: "Therapy notes", description: "What we talked about.", area: "home", body: "Anxiety about work." };

test("the same document sent again with another header is refused, not called already saved", async () => {
  const sv = await service({});
  assert.match((await call(sv, "create_doc", { docs: [doc] })).text, /^Saved 1 new document/);
  const again = await call(sv, "create_doc", { docs: [doc] });
  assert.match(again.text, /^Already saved, nothing to do/, "the very same call is still fine");
  const commits = sv.hub.commits.length;
  const other = await call(sv, "create_doc", { docs: [{ ...doc, confidential: true, tags: ["therapy"] }] });
  assert.equal(other.error, true);
  assert.match(other.text, /^NOT SAVED/);
  assert.match(other.text, /"Therapy notes" \(\/record\/therapy-notes\.md\)/);
  assert.match(other.text, /set confidential to true/);
  assert.match(other.text, /set tags to \["therapy"\]/);
  assert.equal(sv.hub.commits.length, commits, "nothing was saved");
  assert.ok(!/confidential/.test(sv.hub.text("record/therapy-notes.md")));
});

test("a replace is only done already when the new text is in the body and is not part of the old text", async () => {
  const sv = await service({ "concept/meeting.md": note({ title: "Meeting", body: "The meeting is at the town hall." }) });
  const lost = await call(sv, "update_doc", { changes: [{ doc: "Meeting", edits: [{ op: "replace", find: "The meeting is at the town hall at 7pm.", with: "The meeting is at the town hall" }] }] });
  assert.equal(lost.error, true);
  assert.match(lost.text, /was not found/);
  const done = await call(sv, "update_doc", { changes: [{ doc: "Meeting", edits: [{ op: "replace", find: "The meeting is in the old hall.", with: "The meeting is at the town hall." }] }] });
  assert.match(done.text, /^Nothing changed: the documents already say this/);
});

test("an append that is skipped says why, and how to add it anyway", async () => {
  const sv = await service({ "concept/meeting.md": note({ title: "Meeting", body: "## Log\n\n- Walked 30 minutes" }) });
  const r = await call(sv, "update_doc", { changes: [{ doc: "Meeting", edits: [{ op: "append", section: "Log", text: "- Walked 30 minutes" }] }] });
  assert.match(r.text, /^Nothing changed/);
  assert.match(r.text, /not added again, because the same text already ends this section[\s\S]*such as the date/);
});

test("a search with more matches than its limit says so, and not when all are shown", async () => {
  const files = {};
  for (let i = 0; i < 12; i++) files[`record/m${i}.md`] = note({ type: "record", title: `Meeting ${i}`, body: `We talked about the budget, item ${i}.` });
  const sv = await service(files);
  await call(sv, "find_docs", {});
  const few = await call(sv, "find_docs", { query: "budget", limit: 5 });
  assert.match(few.text, /More documents match than the ones listed below\. Call this again with a larger limit \(at most 50\)/);
  assert.equal((few.text.match(/^\d+\. /gm) ?? []).length, 5);
  const all = await call(sv, "find_docs", { query: "budget", limit: 50 });
  assert.ok(!/More documents match/.test(all.text), all.text);
});

test("an impossible day is refused, in a search and in a field", async () => {
  const sv = await service({ "concept/a.md": note({ title: "A", body: "Apples." }) });
  for (const day of ["2026-13-01", "2026-02-30", "0000-00-00"]) {
    const r = await call(sv, "find_docs", { changed_since: day });
    assert.equal(r.error, true, day);
    assert.match(r.text, /must be a day that exists/, day);
  }
  assert.equal((await call(sv, "find_docs", { changed_since: "2026-02-28" })).error, undefined);
  assert.equal(N.momentOf("2026-02-30"), null);
  assert.equal(N.momentOf("2026-02-29"), null, "2026 is not a leap year");
  assert.equal(N.momentOf("2028-02-29"), "2028-02-29");
  assert.equal(N.momentOf("2026-12-22T15:00Z"), "2026-12-22T15:00Z");
});

test("with the ledger off and no agent, the list of events says that nothing is written then", async () => {
  const sv = await service({});
  const r = await call(sv, "find_docs", { type: "event" });
  assert.match(r.text, /kept only while objects are switched on/);
  assert.match(r.text, /read_doc with show history/);
  assert.ok(!/in the last 90 days/.test(r.text));
  assert.match((await import("../src/tools.js")).TOOLS.find((t) => t.name === "find_docs").inputSchema.properties.type.description, /"event" \(needs objects switched on\)/);
});

test("confidential and locked take true, false, yes or no in a tool call, and nothing else", async () => {
  const sv = await service({ "concept/a.md": note({ title: "A", body: "Apples." }) });
  const bad = await call(sv, "update_doc", { changes: [{ doc: "A", edits: [{ op: "set", field: "confidential", value: "maybe" }] }] });
  assert.equal(bad.error, true);
  assert.match(bad.text, /"confidential" must be true or false/);
  assert.ok(!/confidential/.test(sv.hub.text("concept/a.md")));
  const made = await call(sv, "create_doc", { docs: [{ ...doc, locked: "perhaps" }] });
  assert.equal(made.error, true);
  assert.match(made.text, /"locked" must be true or false/);
  assert.equal((await call(sv, "update_doc", { changes: [{ doc: "A", edits: [{ op: "set", field: "locked", value: "no" }] }] })).error, undefined);
  // In a file written by hand, anything but a clear no still counts as yes.
  assert.equal(N.isConfidential({ confidential: "maybe" }), true);
});

test("a save that makes a document confidential tells an AI that cannot read those", async () => {
  const sv = await service({ "concept/a.md": note({ title: "A", body: "Apples." }) });
  const r = await call(sv, "update_doc", { changes: [{ doc: "A", edits: [{ op: "set", field: "confidential", value: true }] }] });
  assert.match(r.text, /Confidential now: "A"\. You cannot read or change it any more/);
  const into = await call(sv, "create_doc", { docs: [{ ...doc, area: "health" }] });
  assert.match(into.text, /Confidential now: "Therapy notes"/);
  const open = await call(sv, "update_doc", { changes: [{ doc: "A", edits: [{ op: "set", field: "locked", value: true }] }] }, { open: true });
  assert.ok(!/Confidential now/.test(open.text), "an AI that has them open is not told");
});

test("a title of symbols is found by its exact name, and a query without words says nothing about confidential documents", async () => {
  const sv = await service({ "concept/plants.md": note({ title: "🌱🌱", body: "Seedlings." }), "concept/secret.md": note({ title: "Secret", body: "Hidden.", more: "confidential: true\n" }) });
  await call(sv, "find_docs", {});
  const hit = await call(sv, "find_docs", { query: "🌱🌱" });
  assert.match(hit.text, /\[🌱🌱\]\(\/concept\/plants\.md\)/);
  assert.ok(!/Nothing found/.test(hit.text));
  for (const query of ["*", "?!?"]) {
    const none = await call(sv, "find_docs", { query });
    assert.ok(!/Confidential documents also match/.test(none.text), none.text);
  }
});

test("a rename leaves example links in inline code alone, and says where [[wiki links]] are left", async () => {
  const sv = await service({
    "concept/meeting.md": note({ title: "Meeting", body: "The meeting." }),
    "reference/links.md": note({ type: "reference", title: "Links", body: "Real: [Meeting](/concept/meeting.md). Example: `[Meeting](/concept/meeting.md)`. Wiki: [[Meeting]]." }),
  });
  await call(sv, "find_docs", {});
  const r = await call(sv, "update_doc", { changes: [{ doc: "Meeting", edits: [{ op: "rename", title: "Town meeting" }] }] });
  assert.match(r.text, /^Saved/);
  assert.match(r.text, /Links written as \[\[Meeting\]\] were not changed, in: Links/);
  const text = sv.hub.text("reference/links.md");
  assert.match(text, /Real: \[Town meeting\]\(\/concept\/town-meeting\.md\)/);
  assert.match(text, /Example: `\[Meeting\]\(\/concept\/meeting\.md\)`/);
});

test("a type and a status are not case sensitive, in a new document and in a set edit", async () => {
  const sv = await service({ "concept/a.md": note({ title: "A", body: "Apples." }) });
  const made = await call(sv, "create_doc", { docs: [{ ...doc, type: "Record", status: "Stable" }] });
  assert.match(made.text, /^Saved 1 new document/);
  assert.match(sv.hub.text("record/therapy-notes.md"), /^status: stable$/m);
  const set = await call(sv, "update_doc", { changes: [{ doc: "A", edits: [{ op: "set", field: "status", value: "Draft" }] }] });
  assert.match(set.text, /^Saved/);
  assert.match(sv.hub.text("concept/a.md"), /^status: draft$/m);
  // Tags stay strict.
  const tag = await call(sv, "update_doc", { changes: [{ doc: "A", edits: [{ op: "add", field: "tags", value: "Town Hall" }] }] });
  assert.equal(tag.error, true);
});

const link = (text) => /\/approve\/([\w-]+)/.exec(text)?.[1];
const deleted = async (sv, doc, over) => {
  const ask = await call(sv, "delete_doc", { doc }, over);
  const yes = await answerAsk(await sv.session(over), link(ask.text), true);
  assert.equal(yes.state, "done", yes.text);
};

test("a deleted document is known by its name and path, deleting it again is no error, and it can be brought back by name", async () => {
  const sv = await service({ "concept/shed.md": note({ title: "Shed", body: "The shed is blue." }), "concept/yard.md": note({ title: "Yard", body: "A yard." }) });
  await sv.db.prepare("INSERT INTO meta (k, v) VALUES ('zone', 'America/New_York')").run();
  await call(sv, "find_docs", {});
  await deleted(sv, "Shed");
  for (const ref of ["Shed", "/concept/shed.md"]) {
    const r = await call(sv, "read_doc", { doc: ref });
    assert.equal(r.error, true);
    assert.match(r.text, /"Shed" \(\/concept\/shed\.md\) was deleted on \d{4}-\d\d-\d\d\. To bring it back, use update_doc on \/concept\/shed\.md with a restore edit and the version [0-9a-f]{10}\./, ref);
  }
  assert.match((await call(sv, "delete_doc", { doc: "Shed" })).text, /said yes and it is done/, "the answer to the first call is told once");
  const again = await call(sv, "delete_doc", { doc: "Shed" });
  assert.equal(again.error, undefined);
  assert.match(again.text, /^Nothing to do: it is deleted already\. "Shed"/);
  assert.match((await call(sv, "read_doc", { doc: "Shed", show: "history" })).text, /History of \/concept\/shed\.md/);
  const version = /version ([0-9a-f]{10})\./.exec((await call(sv, "read_doc", { doc: "Shed" })).text)[1];
  const back = await call(sv, "update_doc", { changes: [{ doc: "Shed", edits: [{ op: "restore", version }] }] });
  assert.match(back.text, /^Saved/, back.text);
  assert.match(sv.hub.text("concept/shed.md"), /The shed is blue/);
  assert.match((await call(sv, "read_doc", { doc: "Shed" })).text, /The shed is blue/);
});

test("what is known of a deleted confidential document does not reach an AI that may not read it", async () => {
  const sv = await service({ "concept/gift.md": note({ title: "Secret gift", body: "A can.", more: "confidential: true\n" }) });
  await call(sv, "find_docs", {});
  await deleted(sv, "Secret gift", { open: true });
  const closed = await call(sv, "read_doc", { doc: "Secret gift" });
  assert.match(closed.text, /A confidential document with that name was deleted or renamed/);
  assert.ok(!/gift\.md|Secret gift"/.test(closed.text), closed.text);
  assert.match((await call(sv, "read_doc", { doc: "Secret gift" }, { open: true })).text, /"Secret gift" \(\/concept\/gift\.md\) was deleted on/);
  // An agent never sees it.
  const agent = await call(sv, "read_doc", { doc: "/concept/gift.md" }, { app: { id: "a1", name: "Bot", agent: "bot", confidential: false } });
  assert.ok(!/gift\.md|Secret gift"/.test(agent.text), agent.text);
});

test("only the last 100 deleted documents are kept", async () => {
  const sv = await service({ "concept/a.md": note({ title: "A", body: "Apples." }) });
  await call(sv, "find_docs", {});
  const old = Array.from({ length: 100 }, (_, i) => ({ path: `concept/old-${i}.md`, title: `Old ${i}`, version: "abcdef0123", when: "2026-01-01T00:00:00Z", closed: false, area: "home" }));
  await sv.db.prepare("INSERT INTO meta (k, v) VALUES ('gone', ?)").bind(JSON.stringify(old)).run();
  await deleted(sv, "A");
  const list = JSON.parse((await sv.db.prepare("SELECT v FROM meta WHERE k = 'gone'").first()).v);
  assert.equal(list.length, 100);
  assert.equal(list[0].path, "concept/a.md");
  assert.equal(list.at(-1).path, "concept/old-98.md");
});

test("documents of a type whose file was never valid are counted, and a path in that folder says why it cannot be read", async () => {
  const bad = "---\ntype: recipe\ndescription: how do I cook this\nfeilds:\n  - {name: serves, kind: number}\n---\n\nRecipes.\n";
  const sv = await service({ "_meta/types/recipe.md": bad, "recipe/pasta.md": "---\ntype: recipe\ntitle: Pasta\ndescription: Pasta.\nid: np\nstatus: idea\narea: home\n---\n\nBoil.\n" });
  const found = await call(sv, "find_docs", {});
  assert.match(found.text, /1 file is in the folder \/recipe\/ and cannot be found or read until this is fixed/);
  const read = await call(sv, "read_doc", { doc: "/recipe/pasta.md" });
  assert.equal(read.error, true);
  assert.match(read.text, /cannot be read, because the file that says what a "recipe" document is, \/_meta\/types\/recipe\.md, has a mistake/);
  assert.match((await call(sv, "read_doc", { doc: "/nothing/here.md" })).text, /There is no document called/);
});
