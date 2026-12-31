import assert from "node:assert/strict";
import test from "node:test";
import { catchUp } from "../src/map.js";
import { parse, relink } from "../src/note.js";
import { historyOf } from "../src/save.js";
import { loadMeta } from "../src/store.js";
import { callTool } from "../src/tools.js";
import { FakeD1, note, service } from "./fakes.js";

const FILES = {
  "concept/garden.md": note({ title: "Garden", more: "aliases: [yard]\n", body: "Beds. See [above](garden.md#beds) and [tools](../reference/tools.md)." }),
  "reference/tools.md": note({ type: "reference", title: "Tools", more: 'relates_to:\n  - {path: /concept/garden.md, note: "where they are used"}\n', body: "Spade." }),
  "decision/pond.md": note({ type: "decision", title: "Pond", body: "In the [Garden](../concept/garden.md#beds \"g\") and [again](</concept/garden.md>), not [this](/concept/garden-old.md).\n\n```\n[code](/concept/garden.md)\n```" }),
  "concept/garden-old.md": note({ title: "Garden old", more: "superseded_by: [/concept/garden.md]\n", body: "Old." }),
  "record/allergy.md": note({ type: "record", title: "Allergy", area: "health", body: "Worse in the [garden](/concept/garden.md)." }),
  "_originals/letter.md": note({ type: "original", title: "Letter", more: 'creator: Ann\nrights: private\nrelates_to:\n  - {path: /concept/garden.md, note: "about it"}\n', body: "Look at [it](/concept/garden.md)." }),
};
const call = async (sv, name, args, over) => callTool(await sv.session(over), name, args);
const rename = (sv, ref, title, over) => call(sv, "update_doc", { changes: [{ doc: ref, edits: [{ op: "rename", title }] }] }, over);

async function mapIsRight(sv) {
  const fresh = new FakeD1();
  const s = await sv.session();
  const again = { ...s, db: fresh, meta: await loadMeta(fresh), areas: [], gh: Object.assign(Object.create(Object.getPrototypeOf(s.gh)), s.gh, { db: fresh }) };
  while ((await catchUp(again)).left);
  const dump = (db) => ["SELECT path, sha, title, problems FROM documents ORDER BY 1", "SELECT * FROM names ORDER BY 1, 2", "SELECT * FROM links ORDER BY 1, 2", "SELECT path, n, title, extra, text FROM sections ORDER BY 1, 2"].map((q) => db.db.prepare(q).all());
  assert.deepEqual(dump(sv.db), dump(fresh));
}

test("renaming moves the file and updates every kind of link, in one save", async () => {
  const sv = await service(FILES);
  await call(sv, "find_docs", {});
  const saves = sv.hub.commits.length;
  const { text, error } = await rename(sv, "Garden", "Back garden");
  assert.ok(!error, text);
  assert.equal(sv.hub.commits.length, saves + 1);
  assert.match(text, /\/concept\/garden\.md is now \/concept\/back-garden\.md/);
  assert.match(text, /Links updated in: .*Pond/);
  assert.match(text, /original \/_originals\/letter\.md still links to the old file name/);
  assert.ok(!text.includes("Allergy"), "a hidden document is not named");
  assert.match(text, /confidential documents were updated too/);

  assert.equal(sv.hub.text("concept/garden.md"), undefined);
  const now = parse("concept/back-garden.md", sv.hub.text("concept/back-garden.md"));
  assert.equal(now.fields.title, "Back garden");
  assert.equal(now.fields.id, "ngarden", "the id never changes");
  assert.deepEqual(now.fields.aliases, ["yard", "Garden"]);
  assert.match(now.body, /\[above\]\(back-garden\.md#beds\) and \[tools\]\(\.\.\/reference\/tools\.md\)/);
  assert.match(sv.hub.text("reference/tools.md"), /path: \/concept\/back-garden\.md/);
  const pond = sv.hub.text("decision/pond.md");
  assert.match(pond, /\[Back garden\]\(\.\.\/concept\/back-garden\.md#beds "g"\) and \[again\]\(<\/concept\/back-garden\.md>\), not \[this\]\(\/concept\/garden-old\.md\)/);
  assert.match(pond, /\[code\]\(\/concept\/garden\.md\)/, "code is left alone");
  assert.match(sv.hub.text("concept/garden-old.md"), /superseded_by: \[\/concept\/back-garden\.md\]/);
  assert.match(sv.hub.text("record/allergy.md"), /\(\/concept\/back-garden\.md\)/);
  const letter = sv.hub.text("_originals/letter.md");
  assert.match(letter, /path: \/concept\/back-garden\.md/);
  assert.match(letter, /\[it\]\(\/concept\/garden\.md\)/, "the original's text is word for word");
  await mapIsRight(sv);
});

test("an AI that may not read confidential documents hears nothing about them", async () => {
  const sv = await service({ "concept/garden.md": FILES["concept/garden.md"], "reference/tools.md": note({ type: "reference", title: "Tools" }), "record/allergy.md": FILES["record/allergy.md"] }, { confidential: false });
  const { text } = await rename(sv, "Garden", "Back garden");
  assert.ok(!/confidential|allergy/i.test(text), text);
  assert.match(sv.hub.text("record/allergy.md"), /back-garden/);
});

test("the old title and the old path still find it, and repeating the rename is harmless", async () => {
  const sv = await service(FILES);
  await rename(sv, "/concept/garden.md", "Back garden");
  for (const ref of ["Garden", "yard", "/concept/garden.md", "Back garden"]) assert.match((await call(sv, "read_doc", { doc: ref })).text, /^Version \w+ of \/concept\/back-garden\.md\.\n\([^\n]*\)\n\[Back garden\]/, ref);
  const saves = sv.hub.commits.length;
  assert.match((await rename(sv, "/concept/garden.md", "Back garden")).text, /Nothing changed/);
  assert.equal(sv.hub.commits.length, saves);
});

test("the history reaches back through renames, and older versions can be read and restored", async () => {
  const sv = await service(FILES);
  await call(sv, "update_doc", { changes: [{ doc: "Garden", edits: [{ op: "append", text: "A shed stands here." }] }] });
  await rename(sv, "Garden", "Back garden");
  await rename(sv, "Back garden", "Orchard");
  const { text } = await call(sv, "read_doc", { doc: "Orchard", show: "history" });
  assert.match(text, /Rename concept\/back-garden\.md to concept\/orchard\.md[\s\S]*Rename concept\/garden\.md to concept\/back-garden\.md[\s\S]*Update concept\/garden\.md[\s\S]*start/);
  assert.equal(text.match(/Rename /g).length, 2, "nothing is listed twice");
  const first = sv.hub.commits[0].oid.slice(0, 10);
  const old = await call(sv, "read_doc", { doc: "Orchard", version: first });
  assert.match(old.text, /Beds\./);
  assert.ok(!old.text.includes("shed"));
  const back = await call(sv, "update_doc", { changes: [{ doc: "Orchard", edits: [{ op: "restore", version: first }] }] });
  assert.ok(!back.error, back.text);
  assert.ok(!sv.hub.text("concept/orchard.md").includes("shed"));
  await mapIsRight(sv);
});

test("the history of a renamed document is asked for in one go, and is the same as one name after another", async () => {
  const sv = await service(FILES);
  for (const [from, to] of [["Garden", "Back garden"], ["Back garden", "Orchard"], ["Orchard", "Plot"]]) {
    await rename(sv, from, to);
    await call(sv, "update_doc", { changes: [{ doc: to, edits: [{ op: "append", text: `Now ${to}.` }] }] });
  }
  // Somebody puts another document at an old address. Its saves do not belong to this one.
  for (const t of ["one", "two"]) sv.hub.push({ "concept/garden.md": note({ title: "Something else", body: t }) }, `Other ${t}`);
  const ask = async (limit, aliases = true) => {
    const s = await sv.session(), rounds = [];
    if (!aliases) s.db = { prepare: () => ({ bind: () => ({ all: async () => ({ results: [] }) }) }) };
    const get = s.gh.history.bind(s.gh); let busy = 0;
    s.gh.history = async (...a) => { if (!busy++) rounds.push(a[0]); await new Promise((r) => setTimeout(r, 5)); try { return await get(...a); } finally { busy--; } };
    return { list: await historyOf(s, "concept/plot.md", limit), rounds: rounds.length };
  };
  const all = await ask(20), slow = await ask(20, false);
  assert.equal(all.list.length, 7); assert.equal(all.rounds, 1); assert.equal(slow.rounds, 4);
  assert.ok(!all.list.some((h) => h.message.startsWith("Other")));
  for (const limit of [1, 2, 3, 4, 5, 6, 7, 20]) assert.deepEqual((await ask(limit)).list, slow.list.slice(0, limit), `limit ${limit}`);
});

test("renaming back undoes it", async () => {
  const sv = await service(FILES);
  await rename(sv, "Garden", "Back garden");
  await rename(sv, "Back garden", "Garden");
  assert.deepEqual(parse("x", sv.hub.text("concept/garden.md")).fields.aliases, ["yard", "Back garden"]);
  assert.equal(sv.hub.text("decision/pond.md"), FILES["decision/pond.md"]);
  await mapIsRight(sv);
});

test("a rename is refused when the name is taken, and nothing changes", async () => {
  const sv = await service({ ...FILES, "concept/c.md": note({ title: "C" }) });
  const saves = sv.hub.commits.length;
  for (const [title, why] of [["Tools", /already used by "Tools"/], ["C++", /already has the file name/], [" ", /"title" is empty/]]) {
    const r = await rename(sv, "Garden", title);
    assert.equal(r.error, true, title); assert.match(r.text, why);
  }
  const set = await call(sv, "update_doc", { changes: [{ doc: "Garden", edits: [{ op: "set", field: "title", value: "X" }] }] });
  assert.match(set.text, /Use a "rename" edit/);
  const two = await call(sv, "update_doc", { changes: ["Garden", "Pond"].map((n) => ({ doc: n, edits: [{ op: "rename", title: `${n} 2` }] })) });
  assert.match(two.text, /Rename one document/);
  assert.equal(sv.hub.commits.length, saves);
  // The name of a document this AI may not see: the person hears that it is taken, and nothing about what has it.
  const r = await rename(sv, "Garden", "Allergy");
  assert.ok(r.error); assert.match(r.text, /The name "Allergy" is already used by another document\. Ask the person for a different name/); assert.ok(!/confidential|decision\/allergy/.test(r.text), r.text);
  assert.equal(sv.hub.commits.length, saves);
});

test("a change of capitals keeps the file, and other edits can go along", async () => {
  const sv = await service(FILES);
  await call(sv, "update_doc", { changes: [{ doc: "Garden", edits: [{ op: "rename", title: "GARDEN" }] }] });
  assert.equal(parse("x", sv.hub.text("concept/garden.md")).fields.title, "GARDEN");
  const r = await call(sv, "update_doc", { changes: [
    { doc: "GARDEN", edits: [{ op: "append", text: "New beds." }, { op: "rename", title: "Plot" }] },
    { doc: "Pond", edits: [{ op: "append", text: "Near [it](/concept/garden.md)." }] }] });
  assert.ok(!r.error, r.text);
  assert.match(sv.hub.text("concept/plot.md"), /New beds\./);
  assert.match(sv.hub.text("decision/pond.md"), /Near \[it\]\(\/concept\/plot\.md\)/);
  await mapIsRight(sv);
});

test("someone else adding a link at the same moment: the rename catches it", async () => {
  const sv = await service(FILES);
  await call(sv, "find_docs", {});
  sv.hub.beforeCommit = () => { sv.hub.beforeCommit = null; sv.hub.push({ "concept/late.md": note({ title: "Late", body: "[g](garden.md)" }) }); };
  await rename(sv, "Garden", "Plot");
  assert.match(sv.hub.text("concept/late.md"), /\[g\]\(plot\.md\)/);
  await mapIsRight(sv);
});

test("a document with many links to it is renamed in one save, and the map follows in steps", async () => {
  const many = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`concept/n${i}.md`, note({ title: `N${i}`, body: "[g](garden.md)" })]));
  const sv = await service({ ...FILES, ...many });
  while ((await catchUp(await sv.session())).left);
  const saves = sv.hub.commits.length, calls = sv.hub.calls.length;
  const r = await rename(sv, "Garden", "Plot");
  assert.ok(!r.error, r.text);
  assert.equal(sv.hub.commits.length, saves + 1);
  assert.ok(sv.hub.calls.length - calls < 20);
  for (let i = 0; i < 60; i++) assert.match(sv.hub.text(`concept/n${i}.md`), /\(plot\.md\)/);
  while ((await catchUp(await sv.session())).left);
  await mapIsRight(sv);
});

test("a link whose words are the old title says the new one, and words of the writer's own stay", () => {
  const go = (body, was = "Garden", title = "Back garden") => relink("concept/b.md", body, "concept/a.md", "z.md", { was, title });
  for (const [from, to] of [
    ["[Garden](a.md)", "[Back garden](z.md)"], ["[Garden: Beds](/concept/a.md#beds)", "[Back garden: Beds](/concept/z.md#beds)"], ["[Garden](</concept/a.md> \"Garden\")", "[Back garden](</concept/z.md> \"Garden\")"],
    ["[garden](a.md) [the Garden](a.md) [Garden plan](a.md) [Gardening: x](a.md)", "[garden](z.md) [the Garden](z.md) [Garden plan](z.md) [Gardening: x](z.md)"],
    ["[Garden](other.md) and [it](a.md)", "[Garden](other.md) and [it](z.md)"], ["[Garden: x](other.md) and [it](a.md)", "[Garden: x](other.md) and [it](z.md)"], ["[Garden: note] and [it](a.md)", "[Garden: note] and [it](z.md)"],
    ["[Garden][1]\n\n[1]: a.md", "[Garden][1]\n\n[1]: z.md"], ["[Garden](x.md)\n[Garden]: a.md", "[Garden](x.md)\n[Garden]: z.md"],
    ["`[Garden](a.md)` [Garden](a.md)[Garden](a.md)", "`[Garden](a.md)` [Back garden](z.md)[Back garden](z.md)"]]) assert.equal(go(from), to);
  assert.equal(go("[Garden](a.md)", "Garden", "Back [old] garden"), "[Garden](z.md)", "a title that would end the link early");
  assert.equal(go("[$&](a.md)", "$&", "$1"), "[$1](z.md)");
  assert.equal(relink("concept/b.md", "[Garden](a.md)", "concept/a.md", "z.md"), "[Garden](z.md)");
});

test("a new title with the same file name changes the words of the links too, but not in a locked document, an original, or for a confidential one", async () => {
  const link = (more = {}) => note({ title: "x", body: "See [Garden](/concept/garden.md).", ...more });
  const files = { "concept/garden.md": note({ title: "Garden", body: "Beds." }), "concept/open.md": link({ title: "Open" }), "concept/shut.md": link({ title: "Shut", more: "locked: true\n" }),
    "_originals/letter.md": link({ type: "original", title: "Letter", more: "creator: Ann\nrights: private\n" }) };
  const sv = await service(files);
  await call(sv, "find_docs", {});
  const saves = sv.hub.commits.length, r = await rename(sv, "Garden", "GARDEN");
  assert.match(r.text, /^Saved[\s\S]*Links updated in: Open\./); assert.equal(sv.hub.commits.length, saves + 1);
  assert.match(sv.hub.text("concept/open.md"), /\[GARDEN\]\(\/concept\/garden\.md\)/);
  for (const p of ["concept/shut.md", "_originals/letter.md"]) assert.equal(sv.hub.text(p), files[p], p);
  await mapIsRight(sv);
  // With another file name, the address in the locked one follows, and its words stay.
  await rename(sv, "GARDEN", "Yard");
  assert.match(sv.hub.text("concept/open.md"), /\[Yard\]\(\/concept\/yard\.md\)/);
  assert.match(sv.hub.text("concept/shut.md"), /\[Garden\]\(\/concept\/yard\.md\)/);
  await mapIsRight(sv);

  const closed = await service({ "concept/garden.md": note({ title: "Garden", body: "Beds.", more: "confidential: true\n" }), "concept/open.md": link({ title: "Open" }) });
  await call(closed, "find_docs", {});
  for (const title of ["GARDEN", "Secret orchard"]) {
    const all = await call(closed, "update_doc", { changes: [{ doc: "/concept/garden.md", edits: [{ op: "rename", title }] }] }, { open: true });
    assert.ok(!all.error, all.text); assert.match(closed.hub.text("concept/open.md"), /\[Garden\]\(\/concept\/garden\.md\)/, "its new title is told to nobody");
  }
});

test("sixty links that only get other words are saved in one go, and the map follows in steps", async () => {
  const many = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`concept/n${i}.md`, note({ title: `N${i}`, body: "[Garden](garden.md)" })]));
  const sv = await service({ "concept/garden.md": note({ title: "Garden", body: "Beds." }), ...many });
  while ((await catchUp(await sv.session())).left);
  const saves = sv.hub.commits.length, r = await rename(sv, "Garden", "GARDEN");
  assert.ok(!r.error, r.text); assert.equal(sv.hub.commits.length, saves + 1);
  for (let i = 0; i < 60; i++) assert.match(sv.hub.text(`concept/n${i}.md`), /\[GARDEN\]\(garden\.md\)/);
  while ((await catchUp(await sv.session())).left);
  await mapIsRight(sv);
});

test("reading a document says what links to it, at most ten, and an AI hears nothing of a confidential one", async () => {
  const many = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`concept/n${i}.md`, note({ title: `N${i}`, body: "[g](garden.md)" })]));
  const sv = await service({ "concept/garden.md": FILES["concept/garden.md"], "reference/tools.md": FILES["reference/tools.md"], "record/allergy.md": FILES["record/allergy.md"] });
  const few = (await call(sv, "read_doc", { doc: "Garden" }, { app: { id: "a", name: "Claude", confidential: false } })).text;
  assert.match(few, /\nLinked from: \[Tools\]\(\/reference\/tools\.md\)\n/); assert.doesNotMatch(few, /llergy/);
  assert.doesNotMatch((await call(sv, "read_doc", { doc: "Tools" })).text, /Linked from: \[Tools\]/);
  const lots = await service({ "concept/garden.md": note({ title: "Garden", body: "Beds." }), ...many }), all = (await call(lots, "read_doc", { doc: "Garden" })).text;
  assert.equal(/Linked from: (.*)/.exec(all)[1].match(/\]\(/g).length, 10); assert.match(all, /; and more \(find_docs with connected_to lists them\)/);
});

test("only whole paths are changed in the header", () => {
  const text = "---\nrelates_to:\n  - {path: /concept/a.md, note: x}\n  - {path: /concept/a.mdx, note: y}\n  - {path: \"concept/a.md\", note: z}\nsources: [/old/concept/a.md]\n---\nconcept/a.md\n";
  assert.equal(relink("concept/b.md", text, "concept/a.md", "$&.md"), text.replace("/concept/a.md,", "/concept/$$&.md,").replace('"concept/a.md"', '"concept/$$&.md"'));
});
