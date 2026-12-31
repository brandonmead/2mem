// Links that a person or an AI writes as [[a title]], and links that 2mem makes by itself.
import assert from "node:assert/strict";
import test from "node:test";
import { answerLinks, suggest } from "../src/hints.js";
import { bodyLinks, titleLinks, withLinks } from "../src/note.js";
import { note } from "./fakes.js";
import { setup } from "./setup.js";

const SET = "# Settings\n\n## Areas\n\n- home: house and garden\n- health (confidential): medical\n\n## Ledger\n\n- on\n";
const FILES = {
  "_meta/settings.md": SET,
  "concept/garden-plan.md": note({ title: "Garden plan", body: "Beans." }),
  "concept/summer.md": note({ title: "Summer", body: "The coast." }),
  "concept/pills-list.md": note({ title: "Pills list", area: "health", body: "Two a day." }),
  "concept/twin.md": note({ title: "Twin", body: "One." }), "reference/twin.md": note({ type: "reference", title: "Twin", body: "Two." }),
};
const doc = (title, body, more) => ({ type: "concept", title, description: `About ${title}`, area: "home", body, ...more });
async function start(files = {}) {
  const t = await setup({ ...FILES, ...files }), claude = await t.connect("Claude");
  await claude.use("find_docs");
  const create = async (...docs) => (await claude.use("create_doc", { reason: "x", docs })).text, edit = async (path, ...edits) => (await claude.use("update_doc", { reason: "x", changes: [{ doc: path, edits }] })).text;
  return { ...t, claude, create, edit };
}

test("[[a title]] becomes an ordinary link, with other words and a heading if they are given, and never inside code", () => {
  const find = (title) => ({ "garden plan": "concept/garden-plan.md" })[title.toLowerCase()];
  assert.equal(withLinks("See [[Garden plan]].", find), "See [Garden plan](/concept/garden-plan.md).");
  assert.equal(withLinks("See [[garden plan|the plan]].", find), "See [the plan](/concept/garden-plan.md).");
  assert.match(withLinks("See [[Garden plan#Beds in May]].", find), /^See \[[^\]]+\]\(\/concept\/garden-plan\.md#beds-in-may\)\.$/);
  for (const same of ["`[[Garden plan]]`", "```\n[[Garden plan]]\n```", "<!-- [[Garden plan]] -->", "[[Nobody]]", "[[]]", "[[ ]]"]) assert.equal(withLinks(same, find), same, same);
  assert.deepEqual(titleLinks("[[Garden plan]] and `[[Code]]`"), ["Garden plan"]);
});

test("a save turns [[a title]] into a link that follows a rename, and says which ones it could not", async () => {
  const t = await start();
  const said = await t.create(doc("Spring", "Start with [[Garden plan]] and [[Compost heap]]. Not [[Nobody here]], [[Twin]] or [[Pills list]]."), doc("Compost heap", "Leaves, for [[Spring]]."));
  const text = t.hub.text("concept/spring.md");
  assert.match(text, /\[Garden plan\]\(\/concept\/garden-plan\.md\) and \[Compost heap\]\(\/concept\/compost-heap\.md\)\. Not \[\[Nobody here\]\], \[\[Twin\]\] or \[\[Pills list\]\]\./);
  assert.match(t.hub.text("concept/compost-heap.md"), /for \[Spring\]\(\/concept\/spring\.md\)/);
  // The confidential one gets the same words as the one that does not exist.
  assert.match(said, /left as plain text[^\n]*\[\[Nobody here\]\], \[\[Twin\]\], \[\[Pills list\]\]/);
  assert.doesNotMatch(said, /pills-list/);
  await t.edit("/concept/garden-plan.md", { op: "rename", title: "Bean plan" });
  assert.match(t.hub.text("concept/spring.md"), /\(\/concept\/bean-plan\.md\)/);
});

test("[[a title]] also works in an edit, which can be sent twice, and an original keeps its words", async () => {
  const t = await start();
  assert.match(await t.edit("Summer", { op: "append", text: "Then the [[Garden plan]]." }), /^Saved/);
  assert.match(t.hub.text("concept/summer.md"), /Then the \[Garden plan\]\(\/concept\/garden-plan\.md\)\./);
  const saves = t.hub.commits.length;
  await t.edit("Summer", { op: "append", text: "Then the [[Garden plan]]." });
  assert.equal(t.hub.commits.length, saves, "the same call once more adds nothing");
  assert.match(await t.edit("Summer", { op: "replace", find: "The coast.", with: "The coast, see [[Garden plan|the beans]]." }), /^Saved/);
  assert.match(t.hub.text("concept/summer.md"), /see \[the beans\]\(\/concept\/garden-plan\.md\)/);
  assert.match(await t.create(doc("Letter", "They wrote [[Garden plan]].", { type: "original", creator: "Aunt May", rights: "private" })), /^(Created|Saved)/);
  assert.match(t.hub.text("_originals/letter.md"), /They wrote \[\[Garden plan\]\]\./);
});

test("a confidential document that is made in the same save is not linked from an open one", async () => {
  const t = await start();
  await t.create(doc("Visit", "After [[Knee surgery]]."), doc("Knee surgery", "June.", { area: "health" }));
  assert.match(t.hub.text("concept/visit.md"), /After \[\[Knee surgery\]\]\./);
  assert.deepEqual(bodyLinks("concept/visit.md", t.hub.text("concept/visit.md")), []);
});

/** The background looks for links, and then makes what was decided. */
async function nights(t, n = 6) { await t.night(n); }
const linked = (t, path) => /relates_to:[\s\S]*?\n---/.exec(t.hub.text(path))?.[0] ?? "";
const pairs = async (t, src) => (await t.db.prepare("SELECT dst, open FROM possible WHERE src = ? ORDER BY dst").bind(src).all()).results.map((r) => `${r.dst} ${r.open}`);

test("a text that names a document by its exact title is linked without asking, and a link that is taken away stays away", async () => {
  const t = await start();
  await t.create(doc("Spring", "Look at the garden plan, and at summer."));
  await nights(t);
  assert.match(linked(t, "concept/spring.md"), /garden-plan\.md/);
  assert.doesNotMatch(linked(t, "concept/spring.md"), /summer\.md/, "one word is too little to be sure");
  assert.match(t.hub.text("concept/spring.md"), /Look at the garden plan, and at summer\./, "the sentence itself stays");
  assert.ok((await pairs(t, "concept/spring.md")).includes("concept/garden-plan.md 0"));
  // Taken away again: the next save that names it does not bring it back.
  await t.edit("/concept/spring.md", { op: "remove", field: "relates_to", value: "/concept/garden-plan.md" });
  assert.equal(linked(t, "concept/spring.md"), "");
  await t.edit("/concept/spring.md", { op: "append", text: "The garden plan once more." });
  await nights(t);
  assert.equal(linked(t, "concept/spring.md"), "");
});

test("a longer title counts, not the shorter one inside it, and an outdated document is only suggested", async () => {
  const t = await start({ "concept/garden-plan-2025.md": note({ title: "Garden plan 2025", body: "x" }), "concept/old-shed-list.md": note({ title: "Old shed list", status: "deprecated", body: "x" }) });
  await t.create(doc("Spring", "The garden plan 2025 was good. So was the old shed list."));
  await nights(t);
  assert.match(linked(t, "concept/spring.md"), /garden-plan-2025\.md/);
  assert.doesNotMatch(linked(t, "concept/spring.md"), /\/garden-plan\.md|old-shed/);
});

test("no link by itself to or from a confidential document, a locked one, or one with an approval", async () => {
  const t = await start({
    "concept/budget.md": note({ title: "Budget", body: "x" }), "concept/wall.md": note({ title: "Wall", body: "x", more: "locked: true\n" }),
    "approval/budget.md": note({ type: "approval", title: "Approve the budget", status: "given", more: `doc: /concept/budget.md\nversion: ${"a".repeat(40)}\n`, body: "x" }),
  });
  for (const p of ["budget", "wall"]) t.hub.push({ [`concept/${p}.md`]: t.hub.text(`concept/${p}.md`).replace("\nx", "\nSee the garden plan and the pills list.") });
  await t.create(doc("Diary", "The garden plan hurt my knee.", { area: "health" }), doc("Note", "The pills list is long."));
  await t.claude.use("find_docs"); await nights(t, 8);
  for (const p of ["budget", "wall", "diary", "note"]) assert.equal(linked(t, `concept/${p}.md`), "", p);
  const { results } = await t.db.prepare("SELECT src, dst FROM possible WHERE dst LIKE '%pills%'").all();
  assert.deepEqual(results, []);
});

test("an approval that is asked between the decision and the save stops the link, and the owner can still make it", async () => {
  const t = await start({ "concept/budget.md": note({ title: "Budget", body: "x" }) });
  await t.edit("/concept/budget.md", { op: "append", text: "As in the garden plan." });
  const c = await t.session();
  while ((await t.session()).meta.suggest) await suggest(await t.session());
  assert.deepEqual(await pairs(t, "concept/budget.md"), ["concept/garden-plan.md 2"], "2mem is about to make it");
  t.hub.push({ "approval/budget.md": note({ type: "approval", title: "Approve the budget", status: "asked", more: `doc: /concept/budget.md\nversion: ${"a".repeat(40)}\n`, body: "x" }) });
  await t.claude.use("find_docs"); await nights(t);
  assert.equal(linked(t, "concept/budget.md"), "");
  assert.deepEqual(await pairs(t, "concept/budget.md"), ["concept/garden-plan.md 1"], "it is a suggestion now");
  await answerLinks({ ...c, open: true }, [["concept/budget.md", "concept/garden-plan.md"]], true);
  await nights(t);
  assert.match(linked(t, "concept/budget.md"), /garden-plan\.md/);
});

test("switched off, an exact title is only suggested", async () => {
  const t = await start({ "_meta/settings.md": `${SET}\n## Upkeep\n\n- link exact titles: off\n` });
  await t.create(doc("Spring", "Look at the garden plan."));
  await nights(t);
  assert.equal(linked(t, "concept/spring.md"), "");
  assert.deepEqual(await pairs(t, "concept/spring.md"), ["concept/garden-plan.md 1"]);
});
