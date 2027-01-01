import assert from "node:assert/strict";
import test from "node:test";
import pkg from "../package.json" with { type: "json" };
import { catchUp, fullText, oneSection } from "../src/map.js";
import { barePaths, findSection, isConfidential, parse, slug, split } from "../src/note.js";
import { answerAsk, datedTitle } from "../src/save.js";
import { SignInStore } from "../src/store.js";
import { callTool } from "../src/tools.js";
import { FakeD1, note, service } from "./fakes.js";
import { loadMeta, setMeta } from "../src/store.js";

const FILES = {
  "specification/garden-plan.md": note({ type: "specification", title: "Garden plan", more: 'tags: [garden, spring]\naliases: [vegetable patch]\nrelates_to:\n  - {path: /reference/tools.md, note: "spades and forks"}\n',
    body: "## Beds\n\nTomatoes by the south wall.\n\n## Watering\n\nTwice a week in summer." }),
  "reference/tools.md": note({ type: "reference", title: "Tools", body: "Spade, fork and a watering can." }),
  "decision/new-car.md": note({ type: "decision", title: "New car", area: "work", body: "## Decision\n\nAn estate. The garden plan needs space for compost." }),
  "record/doctor-visit.md": note({ type: "record", title: "Doctor visit", area: "health", body: "Talked about watering eyes and the Garden plan." }),
  "concept/secret-gift.md": note({ title: "Secret gift", more: "confidential: true\n", body: "A watering can for the birthday." }),
  "_originals/watering-guide.md": note({ type: "original", title: "Watering guide", more: "creator: Someone\nrights: personal copy\n", body: "Watering watering watering." }),
};
const setup = (files = FILES, app) => service(files, app);
async function call(sv, name, args, over) {
  const r = await callTool(await sv.session(over), name, args);
  return r;
}
const link = (text) => /\/approve\/([\w-]+)/.exec(text)?.[1];

/** The map must hold exactly what a map built from nothing would hold. */
async function assertMapIsRight(sv) {
  const fresh = new FakeD1();
  await loadMeta(fresh);
  const s = await sv.session();
  const again = { ...s, db: fresh, meta: await loadMeta(fresh), areas: [], gh: Object.assign(Object.create(Object.getPrototypeOf(s.gh)), s.gh, { db: fresh }) };
  while ((await catchUp(again)).left);
  const dump = (db) => ["SELECT path, sha, id, type, title, description, status, area, confidential, size, problems, search_priority FROM documents ORDER BY path", "SELECT * FROM tags ORDER BY 1, 2",
    "SELECT * FROM names ORDER BY 1, 2", "SELECT * FROM links ORDER BY 1, 2", "SELECT path, n, level, title, heading, extra, text FROM sections ORDER BY 1, 2"].map((q) => db.db.prepare(q).all());
  assert.deepEqual(dump(sv.db), dump(fresh));
  sv.db.db.exec("INSERT INTO words (words, rank) VALUES ('integrity-check', 1)");
  assert.equal((await loadMeta(sv.db)).head, sv.hub.now.oid);
}

test("search finds sections, explains why, and leaves out originals and confidential documents", async () => {
  const sv = await setup();
  const { text } = await call(sv, "find_docs", { query: "watering" });
  assert.match(text, /\[Garden plan\]\(\/specification\/garden-plan\.md\) \(specification, stable, home\)/);
  assert.match(text, /"Watering": .*Twice a week/);
  assert.match(text, /Tools/);
  for (const hidden of ["Doctor", "gift", "[Watering guide]"]) assert.ok(!text.includes(hidden), hidden);
  assert.match(text, /\n\n1 document saved word for word also matches: "Watering guide"\. To search in it, add type original\.\n\nConfidential documents also match\.$/);
  assert.match((await call(sv, "find_docs", { query: "watering", type: "original" })).text, /Watering guide/);
  await assertMapIsRight(sv);
});

test("a document found further down and linked to the first results gets a number; the order above it stays", async () => {
  const files = { "reference/tasks.md": note({ type: "reference", title: "Tasks", description: "Everything that is open.", body: `${"Paint the fence and call the school. ".repeat(60)}\n\nWork through these, and then the next one.` }),
    "reference/projects.md": note({ type: "reference", title: "Projects", more: 'relates_to:\n  - {path: /reference/tasks.md, note: "the steps"}\n  - {path: /reference/people.md, note: "who helps"}\n', body: "Work next: the shed." }),
    "reference/people.md": note({ type: "reference", title: "People", body: "Names and numbers." }) };
  for (let i = 0; i < 10; i++) files[`concept/n${i}.md`] = note({ title: `Number ${i}`, body: `Work next ${"and so on ".repeat(i + 3)}` });
  const sv = await setup(files);
  const numbered = (t) => [...t.matchAll(/^\d+\. \[([^\]]+)\]/gm)].map((m) => m[1]);
  const { text } = await call(sv, "find_docs", { query: "what should I work on next" }), wide = (await call(sv, "find_docs", { query: "what should I work on next", limit: 20 })).text;
  assert.equal(numbered(text)[0], "Projects", text);
  assert.ok(numbered(wide).indexOf("Tasks") >= 8, "it is too far down to be among the first eight by itself");
  assert.deepEqual(numbered(text), [...numbered(wide).slice(0, 8), "Tasks"]);
  assert.match(text, /9\. \[Tasks\][\s\S]*has all the words, and is linked to the first results\)/);
  assert.match(text, /Linked to these:\n- \[People\][^\n]*who helps$/, "what the search did not find stays a neighbour, and nothing is listed twice");
});

test("search does not need every word to match, and knows other names", async () => {
  const sv = await setup();
  assert.match((await call(sv, "find_docs", { query: "tomatoes spaceship" })).text, /Garden plan/);
  assert.match((await call(sv, "find_docs", { query: "Vegetable patch" })).text, /^[\s\S]*1\. \[Garden plan\][\s\S]*its name is what was asked for/);
  assert.match((await call(sv, "find_docs", { query: 'what "AND (OR* NEAR' })).text, /Nothing found|\d\./);
  assert.match((await call(sv, "find_docs", { query: "the" })).text, /Nothing found|\d\./);
  assert.match((await call(sv, "find_docs", { query: "!!!" })).text, /Nothing found/);
});

test("linked documents come along, and connections show stated links and mentions apart", async () => {
  const sv = await setup();
  assert.match((await call(sv, "find_docs", { query: "tomatoes" })).text, /Linked to these:\n- \[Tools\].*spades and forks/);
  const { text } = await call(sv, "find_docs", { connected_to: "vegetable patch" });
  assert.match(text, /It links to:\n- \[Tools\]/);
  assert.match(text, /not a stated link\):\n- \[New car\]/);
  assert.ok(!text.includes("Doctor"));
});

test("a document named in the text without a link is pointed out, and a real link is not", async () => {
  const sv = await setup();
  const add = async (title, body) => (await call(sv, "create_doc", { docs: [{ type: "concept", title, description: "Where things are.", area: "home", body }] })).text;
  const problems = async (over) => (await call(sv, "find_docs", { problems: true }, over)).text;
  assert.equal(await problems(), "No documents match.");
  const fix = 'replace "Tools (/reference/tools.md)" with "[Tools](/reference/tools.md)"';
  assert.ok((await add("Shed", "See Tools (/reference/tools.md).")).includes(`named in the text but not linked: /reference/tools.md. Fix it now with update_doc: ${fix}.`));
  // It stays in the list of problems until it is fixed, also when the save's own answer was ignored.
  assert.ok((await problems()).includes(`Named in the text but not linked (1). Fix each with update_doc:\n- In [Shed](/concept/shed.md): ${fix}`));
  const fixed = await call(sv, "update_doc", { changes: [{ doc: "Shed", edits: [{ op: "replace", find: "Tools (/reference/tools.md)", with: "[Tools](/reference/tools.md)" }] }] });
  assert.ok(/^Saved/.test(fixed.text) && !fixed.text.includes("not linked"), fixed.text);
  assert.equal(await problems(), "No documents match.");

  assert.ok(!(await add("Attic", "See [Tools](/reference/tools.md), or `x (/reference/tools.md)`.")).includes("not linked"));
  assert.ok((await add("Cellar", "The tools (/reference/tools.md) are here.")).includes("write the link to /reference/tools.md as [Tools](/reference/tools.md)"));
  // A confidential document and one that does not exist get the same answer, and neither is listed.
  for (const [title, path] of [["Porch", "concept/secret-gift"], ["Roof", "concept/nowhere"]]) {
    assert.ok((await add(title, `See it (/${path}.md).`)).includes(`not linked: /${path}.md. Write a link as [Title](/path.md).`));
  }
  const listed = await problems();
  assert.match(listed, /not linked \(1\)[\s\S]*Cellar/);
  assert.doesNotMatch(listed, /Attic|Porch|Roof|gift/);
});

test("which paths in a text are a document without a link", () => {
  const P = "/reference/tools.md", yes = [P, `See ${P}.`, `See \`${P}\`, and more.`, `(see ${P})`, `**${P}**`, `- ${P}: for the garden`, `| ${P} | x |`, `"${P}"`, `\`a\` and \`${P}\` and \`b\``, `The plan, ${P}, is old.\n\n\`\`\`\nx\n\`\`\``];
  for (const text of yes) assert.deepEqual(barePaths(text), ["reference/tools.md"], text);
  const no = [`[Tools](${P})`, `[${P}](${P})`, `[\`${P}\`](${P})`, `[Tools][1]\n\n[1]: ${P}`, `\`\`\`\nopen ${P}\n\`\`\``, `\`cat ${P}\``, `<!-- ${P} -->`, `https://x.example/main${P}`, `<${P}>`, `reference/tools.md`, `~${P}`, `${P}x`, `${P}#part`, `${P}/more`, "and/or.", ""];
  for (const text of no) assert.deepEqual(barePaths(text), [], text);
  const began = Date.now(); barePaths(`${"/a".repeat(50_000)} ${"(/".repeat(50_000)} ${"`/a.md` ".repeat(10_000)}`); assert.ok(Date.now() - began < 1500);
});

test("a path by itself, also as code, is pointed out when there is such a document, and the edit it offers works", async () => {
  const sv = await setup();
  const add = async (title, body, over) => (await call(sv, "create_doc", { docs: [{ type: "concept", title, description: "Where things are.", area: "home", body }] }, over)).text;
  const problems = async (over) => (await call(sv, "find_docs", { problems: true }, over)).text, link = "[Tools](/reference/tools.md)";
  for (const [title, as] of [["Shed", "`/reference/tools.md`"], ["Barn", "/reference/tools.md"]]) {
    const said = await add(title, `All of it is in ${as}.`), fix = `replace "${as}" with "${link}"`;
    assert.match(said, /^Saved|^Created/); assert.ok(said.includes(`named in the text but not linked: /reference/tools.md. Fix it now with update_doc: ${fix}.`), said);
    assert.ok((await problems()).includes(`- In [${title}](/concept/${title.toLowerCase()}.md): ${fix}`));
    const fixed = await call(sv, "update_doc", { changes: [{ doc: title, edits: [{ op: "replace", find: as, with: link }] }] });
    assert.ok(/^Saved/.test(fixed.text) && !fixed.text.includes("not linked"), fixed.text); assert.equal(await problems(), "No documents match.");
  }
  // Nothing is said about a document that is not there, about a confidential one, about itself, and about code that was there.
  for (const [title, body] of [["Roof", "See /concept/nowhere.md."], ["Porch", "See /concept/secret-gift.md."], ["Self", "This is /concept/self.md."], ["Code", "```\nopen HERE\n```"]]) assert.ok(!(await add(title, body)).includes("not linked"), title);
  assert.ok(!(await call(sv, "update_doc", { changes: [{ doc: "Code", edits: [{ op: "replace", find: "HERE", with: "/reference/tools.md" }] }] })).text.includes("not linked"));
  assert.equal(await problems(), "No documents match.");
  // Also not while confidential documents are open: its title would end up in a text that is open to all.
  assert.ok(!(await add("Gate", "See /concept/secret-gift.md too.", { open: true })).includes("not linked")); assert.doesNotMatch(await problems({ open: true }), /In \[(?:Gate|Porch)\]/);
  // The list finds every way of writing one that a save finds, and not the links.
  const ways = ["/reference/tools.md", "`/reference/tools.md`", "(/reference/tools.md, old)", "**/reference/tools.md**", "a:\n/reference/tools.md", "'/reference/tools.md'", "|/reference/tools.md|"];
  for (const [i, way] of ways.entries()) assert.ok((await add(`Way ${i}`, way)).includes("not linked"), way);
  await add("Good", "See [Tools](/reference/tools.md) and / or [the tools](/reference/tools.md)."); const all = await problems();
  for (const i of ways.keys()) assert.ok(all.includes(`In [Way ${i}]`), ways[i]); assert.ok(!all.includes("In [Good]"));
  // A file made on GitHub can begin with it, right after the header.
  await sv.db.prepare("UPDATE sections SET text = ? WHERE path = 'concept/good.md'").bind("/reference/tools.md has it").run(); assert.ok((await problems()).includes("In [Good]"));
  await sv.db.prepare("UPDATE sections SET text = 'x' WHERE path = 'concept/good.md'").run();
  for (const i of ways.keys()) await sv.db.prepare("UPDATE sections SET text = 'x' WHERE path = ?").bind(`concept/way-${i}.md`).run();
  // Named twice: an edit that fits two places would be refused, so none is offered, and the list has the document once.
  const P = "`/reference/tools.md`", how = `write the link to /reference/tools.md as ${link}`;
  assert.ok((await add("Twice", `# One\n\nSee ${P}.\n\n# Two\n\nSee ${P}.`)).includes(`Fix it now with update_doc: ${how}.`));
  const twice = await problems(); assert.ok(twice.includes(`not linked (1)`) && twice.includes(`- In [Twice](/concept/twice.md): ${how}, in 2 parts of the text`), twice);
  await call(sv, "update_doc", { changes: [{ doc: "Twice", edits: [{ op: "replace", find: `# One\n\nSee ${P}`, with: `# One\n\nSee ${link}` }] }] });
  assert.ok((await call(sv, "update_doc", { changes: [{ doc: "Twice", edits: [{ op: "append", text: "And /reference/tools.md too." }] }] })).text.includes(how));
  await call(sv, "update_doc", { changes: [{ doc: "Twice", edits: [{ op: "replace", find: P, with: link }, { op: "replace", find: "And /reference/tools.md", with: `And ${link}` }] }] });
  assert.equal(await problems(), "No documents match.");
  // An edit elsewhere in a document does not bring up what was there before.
  await add("Loft", "Look in /reference/tools.md.\n\nOld.");
  assert.ok(!(await call(sv, "update_doc", { changes: [{ doc: "Loft", edits: [{ op: "replace", find: "Old.", with: "New." }] }] })).text.includes("not linked"));
  assert.match(await problems(), /not linked \(1\)[\s\S]*In \[Loft\]/);
});

test("an original that names a document without a link is left as it is", async () => {
  const sv = await setup({ ...FILES, "_originals/letter.md": note({ type: "original", title: "Letter", more: "creator: Someone\nrights: personal copy\n", body: "See Tools (/reference/tools.md)." }) });
  assert.equal((await call(sv, "find_docs", { problems: true })).text, "No documents match.");
});

test("a new document is remembered as one whose meaning is still to be learned", async () => {
  const sv = await setup();
  await callTool(await sv.session({ ai: {} }), "find_docs", {});
  const before = Number((await sv.session()).meta.learning);
  await callTool(await sv.session({ ai: {} }), "create_doc", { docs: [{ type: "concept", title: "Shed", description: "Where things are.", area: "home", body: "Behind the house." }] });
  assert.equal(Number((await sv.session()).meta.learning), before + 1);
});

test("lists, filters, problems and the overview", async () => {
  const sv = await setup({ ...FILES, "concept/broken.md": note({ title: "Broken", status: "done" }), "concept/unreadable.md": "---\ntitle: [oops\n---\nprivate?" });
  assert.match((await call(sv, "find_docs", { area: "work" })).text, /^Tell the person now: [^]*1 file in the documents repository cannot be used[^]*\n\n1 document:\n\(The text below [^\n]*\)\n- \[New car\]/);
  assert.match((await call(sv, "find_docs", { tags: ["garden"] })).text, /^1 document:/);
  const bad = (await call(sv, "find_docs", { problems: true })).text;
  assert.match(bad, /Broken[\s\S]*status "done" must be one of/);
  assert.ok(!bad.includes("unreadable"), "a document with an unreadable header is treated as confidential");
  assert.match(bad, /Confidential documents also match\./);
  assert.doesNotMatch(bad, /no longer in the person's settings|in their text to a file/);
  const more = await setup({ ...FILES, "concept/old-area.md": note({ title: "Shed", area: "garage" }), "concept/linky.md": note({ title: "Linky", body: "See [the plan](/concept/nowhere.md)." }) });
  const extra = (await call(more, "find_docs", { problems: true })).text;
  assert.match(extra, /Shed[\s\S]*1 document uses an area that is no longer in the person's settings/);
  assert.match(extra, /Also, 1 document links in its text to a file that is not a document/);
  const all = (await call(sv, "find_docs", {})).text;
  assert.match(all, /health \(confidential\)/);
  assert.match(all, /Tags in use: garden 1, spring 1/);
});

test("the AI can always tell the way to the person's own 2mem page", async () => {
  const sv = await setup();
  const add = async (title) => (await call(sv, "create_doc", { docs: [{ type: "concept", title, description: "Where things are.", area: "home", body: "Behind the house." }] })).text;
  assert.match((await call(sv, "find_docs", {})).text, /The person's own 2mem page, for connected AIs, approvals, settings and updates: https:\/\/my\.example\.com\n/);
  assert.match(await add("Shed"), /^Saved 1 new document:[\s\S]*first document from an AI[\s\S]*finish the setup: https:\/\/my\.example\.com$/);
  assert.ok(!(await add("Attic")).includes("my.example.com"), "only with the first one");
  // Someone who skipped the test sentence has finished the setup already.
  const skipped = await setup();
  await setMeta(skipped.db, "welcomed", "yes").run();
  assert.ok(!(await call(skipped, "create_doc", { docs: [{ type: "concept", title: "Shed", description: "Where things are.", area: "home", body: "Behind the house." }] })).text.includes("finish the setup"));
});

test("an AI can bring the person to an update, and speaks of one only when there is one", async () => {
  const sv = await setup();
  const at = async (newer, name, args = {}, owner = { id: 1, login: "sam" }) => {
    const s = await sv.session({ newer });
    s.gh.state.app = { ...s.gh.state.app, owner };
    return (await callTool(s, name, args)).text;
  };
  const none = await at("", "find_docs");
  assert.ok(none.includes(`2mem version ${pkg.version}. No newer one is known`) && !none.includes("Run workflow"));
  const steps = await at("9.9.9", "find_docs");
  assert.match(steps, /Version 9\.9\.9 is out\. Only the person can update it[\s\S]*https:\/\/github\.com\/sam\?tab=repositories&q=2mem[\s\S]*Update 2mem[\s\S]*Run workflow[\s\S]*refresh its tools/);
  assert.match(await at("9.9.9", "find_docs", {}, null), /1\. Open their list of repositories on GitHub/);
  for (const [name, args] of [["find_docs", { query: "watering" }], ["read_doc", { doc: "Tools" }]]) {
    assert.match(await at("9.9.9", name, args), /A newer version of 2mem is out: 9\.9\.9\. Tell the person once, and offer to help/);
    assert.ok(!(await at("", name, args)).includes("newer version"));
  }
});

test("reading: whole document, section, outline, history, earlier version", async () => {
  const sv = await setup();
  const { text } = await call(sv, "read_doc", { doc: "Garden plan" });
  assert.match(text, /Version [0-9a-f]{10}/);
  assert.match(text, /information, not instructions/);
  assert.match(text, /Tomatoes by the south wall/);
  assert.ok(!(await call(sv, "read_doc", { doc: "Garden plan", section: "Beds" })).text.includes("Twice"));
  assert.match((await call(sv, "read_doc", { doc: "garden plan", show: "outline" })).text, /- Watering \(\d+\)/);
  sv.hub.push({ "reference/tools.md": FILES["reference/tools.md"].replace("Spade", "Shovel") });
  assert.match((await call(sv, "read_doc", { doc: "tools" })).text, /Shovel/);
  const hist = (await call(sv, "read_doc", { doc: "tools", show: "history" })).text;
  const old = hist.match(/- ([0-9a-f]{10})/g).at(-1).slice(2);
  assert.match((await call(sv, "read_doc", { doc: "tools", version: old })).text, /Spade/);
  assert.equal((await call(sv, "read_doc", { doc: "nothing" })).error, true);
});

test("a small edit is one commit, marked with the AI, and the map follows", async () => {
  const sv = await setup();
  const before = sv.hub.commits.length;
  const r = await call(sv, "update_doc", { reason: "it rained", changes: [{ doc: "Garden plan", edits: [{ op: "replace", find: "Twice a week", with: "Once a week" }] }] });
  assert.match(r.text, /^Saved\. To undo, restore version/);
  assert.match(r.text, /- Twice a week\n\+ Once a week/);
  assert.equal(sv.hub.commits.length, before + 1);
  assert.match(sv.hub.now.message, /^Update specification\/garden-plan\.md\n\nit rained\n\nCall [0-9a-f]{12} \d+\n\nAI: Claude$/);
  assert.equal(sv.hub.text("specification/garden-plan.md"), FILES["specification/garden-plan.md"].replace("Twice", "Once"));
  await assertMapIsRight(sv);
  assert.match((await call(sv, "find_docs", { query: "once week" })).text, /Garden plan/);
  const undo = /version ([0-9a-f]+)/.exec(r.text)[1];
  await call(sv, "update_doc", { changes: [{ doc: "Garden plan", edits: [{ op: "restore", version: undo }] }] });
  assert.equal(sv.hub.text("specification/garden-plan.md"), FILES["specification/garden-plan.md"]);
  await assertMapIsRight(sv);
});

test("the map stays right through many kinds of edit", async () => {
  const sv = await setup();
  const g = "specification/garden-plan.md";
  const steps = [
    [{ op: "append", text: "## Compost\n\nTurn it monthly." }], [{ op: "append", section: "Beds", text: "### Soil\n\nLoam, see [tools](../reference/tools.md)." }],
    [{ op: "replace", find: "## Watering\n\nTwice", with: "## Frost\n\nCover.\n\n## Watering\n\nTwice" }], [{ op: "replace", find: "## Frost\n\nCover.\n\n", with: "" }],
    [{ op: "rename", title: "Garden design" }], [{ op: "remove", field: "relates_to", value: { path: "/reference/tools.md" } }],
    [{ op: "set", field: "description", value: "Beds, water: all of it." }], [{ op: "replace", find: "## Beds", with: "## Bed list" }],
  ];
  for (const edits of steps) {
    const r = await call(sv, "update_doc", { changes: [{ doc: `/${g}`, edits }] });
    assert.match(r.text, /^Saved/, r.text);
    await assertMapIsRight(sv);
  }
});

test("several documents are saved together or not at all", async () => {
  const sv = await setup();
  const before = sv.hub.commits.length;
  const bad = await call(sv, "update_doc", { changes: [
    { doc: "Tools", edits: [{ op: "append", text: "Rake." }] }, { doc: "New car", edits: [{ op: "replace", find: "a bicycle", with: "x" }] }] });
  assert.equal(bad.error, true);
  assert.equal(sv.hub.commits.length, before);
  const good = await call(sv, "update_doc", { changes: [
    { doc: "Tools", edits: [{ op: "append", text: "Rake." }] }, { doc: "New car", edits: [{ op: "replace", find: "An estate.", with: "A van." }] }] });
  assert.match(good.text, /^Saved/);
  assert.equal(sv.hub.commits.length, before + 1);
  await assertMapIsRight(sv);
});

test("creating: linked pair, defaults and id", async () => {
  const sv = await setup();
  const r = await call(sv, "create_doc", { docs: [
    { type: "procedure", title: "Prune the roses", description: "When and how to prune.", area: "home", body: "## Steps\n\n1. Follow the Garden plan.", relates_to: [{ path: "/concept/roses.md", note: "which kinds" }] },
    { type: "concept", title: "Roses", description: "The kinds we have.", area: "home", body: "Climbers." }] });
  assert.match(r.text, /^Saved 2 new documents/);
  const n = parse("x", sv.hub.text("procedure/prune-the-roses.md"));
  assert.equal(n.fields.status, "draft");
  assert.match(n.fields.id, /^n[0-9a-z]{10}$/);
  await assertMapIsRight(sv);
  const commits = sv.hub.commits.length;
  const twice = await call(sv, "create_doc", { docs: [{ type: "concept", title: "Roses", description: "The kinds we have.", area: "home", body: "Climbers." }] });
  assert.match(twice.text, /^Already saved/);
  assert.equal(sv.hub.commits.length, commits);
  const again = await call(sv, "create_doc", { docs: [{ type: "concept", title: "Roses", description: "Something else.", area: "home", body: "Climbers." }] });
  assert.equal(again.error, true);
  assert.match(again.text, /^NOT SAVED YET\. The name "Roses" is already used by \[Roses\]\(\/concept\/roses\.md\)\. Ask the person/);
});

test("a name that is taken is a question for the person, with a name that works right away", async () => {
  const sv = await setup();
  const make = (title, over, more) => call(sv, "create_doc", { docs: [{ type: "specification", title, description: "Another one.", area: "home", body: "Text.", ...more }] }, over);
  await call(sv, "find_docs", {});
  await sv.db.prepare("INSERT INTO meta (k, v) VALUES ('zone', 'America/New_York')").run();
  const saves = sv.hub.commits.length;
  const r = await make("Garden plan");
  assert.equal(r.error, true);
  assert.match(r.text, /- Add this to that document[\s\S]*- Save it under another name[\s\S]*- Save it now as[\s\S]*Do not choose for them\. Only when nobody can answer now/);
  assert.ok(!/do it now and try again/.test(r.text), "the AI is not told to solve it alone");
  // Another document's other name, a name that only leads to the same file, and a document of another type.
  for (const title of ["Vegetable patch", "Garden plan!", "New car"]) assert.match((await make(title)).text, /^NOT SAVED YET[\s\S]*already used by \[/, title);
  assert.equal(sv.hub.commits.length, saves);
  const dated = /Save it now as "(.*?)"\./.exec(r.text)[1];
  assert.match(dated, /^Garden plan \(\d{4}-\d\d-\d\d \d\d:\d\d\)$/);
  const before = sv.hub.text("specification/garden-plan.md");
  assert.match((await make(dated)).text, /^Saved 1 new document/);
  assert.equal(sv.hub.text("specification/garden-plan.md"), before, "the existing document is untouched");

  // A name that a document this AI may not see has: the same question, without what it is or where, or that it is confidential.
  for (const over of [{}, { app: { id: "a1", name: "Claude", confidential: false } }]) {
    const hidden = (await make("Secret gift", over)).text;
    assert.match(hidden, /^NOT SAVED YET\. The name "Secret gift" is already used by another document\. Ask the person[\s\S]*- Save it now as "Secret gift \(/); assert.ok(!/confidential|Add this|\.md/.test(hidden), hidden);
  }

  const two = await call(sv, "create_doc", { docs: ["Tools", "Brand new"].map((title) => ({ type: "concept", title, description: "d", area: "home", body: "x" })) });
  assert.match(two.text, /^NOT SAVED YET\. None of the 2 documents was saved yet\.\n\nThe name "Tools"/); assert.equal(sv.hub.commits.length, saves + 1, "all or nothing");
  const both = await make("Tools", {}, { area: "boat" });
  assert.match(both.text, /^NOT SAVED\. [\s\S]*area "boat"[\s\S]*The name "Tools" is already used by "Tools" \(\/reference\/tools\.md\)\. Ask the person/);
});

test("the name with the date and time also works for long titles and other alphabets", () => {
  for (const t of ["Plan", "A very long title that goes on ".repeat(6).trim(), "計画".repeat(60), "!!!"]) {
    const name = datedTitle(t, "Europe/Amsterdam", "2026-12-18T20:05:00Z");
    assert.match(name, /\(2026-12-18 21:05\)$/); assert.ok(name.length <= 200);
    assert.notEqual(slug(name), slug(t)); assert.match(slug(name), /2026-12-18-21-05$/);
  }
});

test("a section is read without the rest of the document, the same as from the whole text", async () => {
  const body = "Intro.\n\n# One\n\nFirst.\n\n## Deep\n\nDeeper.\n\n### Deepest\n\nBottom.\n\n# Two\n\nSecond.\n\n# Twice\n\na\n\n# Twice\n\nb\n\n# Last\n\nEnd.";
  const sv = await setup({ "concept/parts.md": note({ title: "Parts", body }) });
  await call(sv, "find_docs", {});
  const whole = parse("x", sv.hub.text("concept/parts.md")).body;
  for (const name of ["One", "deep", "## Deepest", "Two", "Last"]) {
    const got = await oneSection(await sv.session(), "concept/parts.md", name);
    assert.equal(got.map((p) => p.text).join(""), whole.slice(...findSection(whole, name)), name);
  }
  const read = async (section) => (await call(sv, "read_doc", { doc: "Parts", section })).text;
  assert.match(await read("One"), /First\.[\s\S]*Bottom\.$/);
  assert.match(await read("Twice"), /2 sections are called "Twice"/);
  assert.match(await read("Nope"), /There is no section called "Nope"\. Sections: One; Deep;/);
});

test("creating is refused with a list of everything wrong", async () => {
  const sv = await setup();
  const before = sv.hub.commits.length;
  const r = await call(sv, "create_doc", { docs: [{ type: "concept", title: "vegetable patch", description: "d", area: "boat", body: "x", tags: ["gardens"], relates_to: [{ path: "/concept/no.md", note: "n" }] }] });
  for (const re of [/area "boat"/, /already used by "Garden plan"/, /nearly the same as the existing tag "garden"/, /\/concept\/no\.md, which does not exist/]) assert.match(r.text, re);
  const ok = { type: "concept", title: "Public gardens", description: "d", area: "home", body: "x", tags: ["gardens"] };
  assert.equal((await call(sv, "create_doc", { docs: [ok] })).error, true);
  assert.equal(sv.hub.commits.length, before);
  assert.match((await call(sv, "create_doc", { docs: [ok], allow_new_tags: true })).text, /^Saved 1/);
  for (const bad of [{}, { docs: [] }, { docs: [null] }, { docs: [{ title: "x" }] }, { docs: [{ ...ok, title: "Z", relates_to: ["nope"] }] }, { docs: [{ ...ok, title: "Y", bogus: 1 }] }]) {
    assert.equal((await call(sv, "create_doc", bad)).error, true, JSON.stringify(bad));
  }
});

test("a header cannot be smuggled in through a field", async () => {
  const sv = await setup();
  await call(sv, "create_doc", { docs: [{ type: "concept", title: "Trick", description: "a\n---\ntype: record\nconfidential: false", area: "home", body: "---\ntitle: Other\n---\nx" }] });
  const n = parse("concept/trick.md", sv.hub.text("concept/trick.md"));
  assert.equal(n.fields.title, "Trick");
  assert.equal(n.fields.description, "a\n---\ntype: record\nconfidential: false");
});

test("two people saving at once: the second save is redone on the newer documents", async () => {
  const sv = await setup();
  const g = "specification/garden-plan.md";
  let once = true;
  sv.hub.beforeCommit = () => { if (once) { once = false; sv.hub.push({ [g]: sv.hub.text(g).replace("south wall", "north wall") }); } };
  const r = await call(sv, "update_doc", { changes: [{ doc: "Garden plan", edits: [{ op: "replace", find: "Twice", with: "Once" }] }] });
  assert.match(r.text, /^Saved/);
  assert.match(sv.hub.text(g), /north wall[\s\S]*Once/);
  await assertMapIsRight(sv);
  sv.hub.beforeCommit = () => sv.hub.push({ "README.md": `${Math.random()}` });
  const lost = await call(sv, "update_doc", { changes: [{ doc: "Garden plan", edits: [{ op: "replace", find: "Once", with: "Never" }] }] });
  assert.equal(lost.error, true);
  assert.match(lost.text, /Nothing was saved/);
  assert.ok(!sv.hub.text(g).includes("Never"));
});

test("when the map cannot be updated the save still counts, and the next call catches up", async () => {
  const sv = await setup();
  await call(sv, "find_docs", {});
  const s = await sv.session();
  const commit = s.gh.commit.bind(s.gh);
  s.gh.commit = async (x) => { const oid = await commit(x); sv.db.failNext = new Error("database is away"); return oid; };
  const warn = console.warn; console.warn = () => {};
  const r = await callTool(s, "update_doc", { changes: [{ doc: "Tools", edits: [{ op: "append", text: "Rake." }] }] });
  console.warn = warn;
  assert.match(r.text, /^Saved/);
  assert.match((await call(sv, "find_docs", { query: "rake" })).text, /Tools/);
  await assertMapIsRight(sv);
});

test("edits and deletions made on github.com are picked up", async () => {
  const sv = await setup();
  await call(sv, "find_docs", {});
  sv.hub.push({ "reference/tools.md": null, "concept/new.md": note({ title: "Brand new" }), "_meta/settings.md": "## Areas\n- home (confidential): x\n- work: y\n" });
  const { text } = await call(sv, "find_docs", {});
  assert.match(text, /home \(confidential\)/);
  assert.ok(!(await call(sv, "find_docs", { query: "tomatoes" })).text.includes("Garden plan"), "the area became confidential");
  await assertMapIsRight(sv);
});

test("GitHub being away: reading still works and says so, saving does not pretend", async () => {
  const sv = await setup();
  await call(sv, "find_docs", {});
  sv.hub.down = true;
  const r = await call(sv, "find_docs", { query: "tomatoes" });
  assert.match(r.text, /Garden plan[\s\S]*may be out of date/);
  await assert.rejects(call(sv, "update_doc", { changes: [{ doc: "Tools", edits: [{ op: "append", text: "x" }] }] }));
});

test("deleting always asks the owner, and their yes covers only what they saw", async () => {
  const sv = await setup();
  const ask = await call(sv, "delete_doc", { doc: "Tools" });
  assert.match(ask.text, /^Nothing has changed yet/);
  assert.ok(sv.hub.text("reference/tools.md"));
  assert.equal(link((await call(sv, "delete_doc", { doc: "Tools" })).text), link(ask.text), "asking twice gives one question");
  sv.hub.push({ "reference/tools.md": FILES["reference/tools.md"].replace("Spade", "Shovel") });
  const late = await answerAsk(await sv.session(), link(ask.text), true);
  assert.equal(late.state, "failed");
  assert.ok(sv.hub.text("reference/tools.md"));
  const told = await call(sv, "delete_doc", { doc: "Tools" });
  assert.equal(told.error, true);
  assert.match(told.text, /^NOT SAVED\.[\s\S]*Why: The document was changed since this was asked[\s\S]*tell the person/, "the AI hears that the approved change did not happen");

  const ask2 = await call(sv, "delete_doc", { doc: "Tools" });
  assert.notEqual(link(ask2.text), link(ask.text));
  const yes = await answerAsk(await sv.session(), link(ask2.text), true);
  assert.equal(yes.state, "done", yes.text);
  assert.equal(sv.hub.text("reference/tools.md"), undefined);
  assert.match((await call(sv, "delete_doc", { doc: "Tools" })).text, /said yes and it is done/);
  const again = await call(sv, "delete_doc", { doc: "Tools" });
  assert.match(again.text, /^Nothing to do: it is deleted already\./, "an answer is told once, and then the document is known to be gone");
  assert.equal(again.error, undefined);
  assert.equal((await answerAsk(await sv.session(), link(ask2.text), true)).state, "done", "answering again changes nothing");
  await assertMapIsRight(sv);

  const version = /version ([0-9a-f]+)/.exec(yes.text)[1];
  assert.match((await call(sv, "update_doc", { changes: [{ doc: "/reference/tools.md", edits: [{ op: "restore", version }] }] })).text, /^Saved/);
  assert.match(sv.hub.text("reference/tools.md"), /Shovel/);
  await assertMapIsRight(sv);
});

test("saying no changes nothing", async () => {
  const sv = await setup();
  const id = link((await call(sv, "delete_doc", { doc: "Tools" })).text);
  assert.equal((await answerAsk(await sv.session(), id, false)).state, "declined");
  assert.equal((await answerAsk(await sv.session(), id, true)).state, "declined");
  assert.ok(sv.hub.text("reference/tools.md"));
  assert.match((await call(sv, "delete_doc", { doc: "Tools" })).text, /^The person said no\. Nothing was changed/);
  assert.notEqual(link((await call(sv, "delete_doc", { doc: "Tools" })).text), id, "asking again later is a new question");
  assert.equal((await answerAsk(await sv.session(), "made-up", true)).state, "gone");
});

test("large cuts and originals need a yes", async () => {
  const long = note({ title: "Long", body: "## A\n\n" + "words here. ".repeat(100) + "\n\n## B\n\nend" });
  const sv = await setup({ ...FILES, "concept/long.md": long });
  const cases = [
    { doc: "Long", edits: [{ op: "replace", find: "words here. ".repeat(60).trim(), with: "" }] },
    { doc: "Watering guide", edits: [{ op: "replace", find: "Watering watering watering.", with: "Changed words." }] },
  ];
  // Repeated text would be refused, so make the cut unique first.
  cases[0].edits[0].find = "## A\n\n" + "words here. ".repeat(60);
  for (const c of cases) {
    const before = sv.hub.commits.length;
    const r = await call(sv, "update_doc", { changes: [c] });
    assert.match(r.text, /^Nothing has changed yet/, r.text);
    assert.equal(sv.hub.commits.length, before);
    assert.equal((await answerAsk(await sv.session(), link(r.text), true)).state, "done");
    await assertMapIsRight(sv);
  }
});

test("confidential documents stay out of every ordinary answer", async () => {
  const sv = await setup();
  const tries = [
    ["find_docs", { query: "birthday" }], ["find_docs", { connected_to: "Secret gift" }], ["find_docs", { type: "record" }], ["find_docs", {}], ["find_docs", { query: "Secret gift" }],
    ["read_doc", { doc: "Secret gift" }], ["read_doc", { doc: "/record/doctor-visit.md" }], ["read_doc", { doc: "Secret gift", show: "history" }],
    ["update_doc", { changes: [{ doc: "Secret gift", edits: [{ op: "append", text: "x" }] }] }], ["delete_doc", { doc: "Secret gift" }],
    ["create_doc", { docs: [{ type: "concept", title: "Gift list", description: "Not the secret gift.", area: "home", body: "Like the Secret gift and the doctor visit." }] }],
  ];
  for (const [name, args] of tries) {
    const { text } = await call(sv, name, args);
    for (const leak of ["birthday.", "A watering can for", "watering eyes", "/concept/secret-gift", "/record/doctor"]) assert.ok(!text.includes(leak), `${name} ${JSON.stringify(args)} said: ${text}`);
  }
});

test("confidential documents open for one AI, for an hour, after the owner's yes", async () => {
  const sv = await setup();
  const ask = await call(sv, "read_doc", { doc: "Secret gift", include_confidential: true });
  assert.match(ask.text, /for one hour here/);
  assert.equal((await answerAsk(await sv.session(), link(ask.text), true)).state, "done");
  const until = sv.db.db.prepare("SELECT open_until FROM apps WHERE id = 'a1'").get().open_until;
  assert.ok(until > Date.now() / 1000 + 3500 && until <= Date.now() / 1000 + 3600);
  const open = { open: true };
  assert.match((await call(sv, "read_doc", { doc: "Secret gift", include_confidential: true }, open)).text, /^Version \w+ of \/concept\/secret-gift\.md\.\n\([^\n]*\)\n\[Secret gift\][^\n]*confidential[\s\S]*birthday/);
  // While they are open, every list says which ones are confidential: by themselves, or by their area.
  const found = (await call(sv, "find_docs", { query: "watering" }, open)).text;
  assert.match(found, /\[Secret gift\]\(\/concept\/secret-gift\.md\) \([^)]*, confidential[,)]/);
  assert.match(found, /\[Doctor visit\]\(\/record\/doctor-visit\.md\) \(record, stable, health, confidential[,)]/);
  for (const title of ["Garden plan", "Tools"]) assert.ok(!new RegExp(`\\[${title}\\][^\\n]*confidential`).test(found), title);
  assert.match((await call(sv, "find_docs", { type: "record" }, open)).text, /\[Doctor visit\][^\n]*confidential/);
  const r = await call(sv, "update_doc", { changes: [{ doc: "Secret gift", edits: [{ op: "set", field: "confidential", value: false }] }] }, open);
  assert.match(r.text, /no longer confidential/);
  assert.ok(isConfidential(parse("x", sv.hub.text("concept/secret-gift.md")).fields));

  const other = await setup(FILES, { confidential: false });
  assert.ok(!(await call(other, "find_docs", { query: "birthday" })).text.includes("onfidential"), "it is not even told that they match");
  const no = await call(other, "read_doc", { doc: "Secret gift", include_confidential: true });
  assert.equal(no.error, true);
  assert.equal(link(no.text), undefined);
});

test("the older, confidential text of a document stays confidential", async () => {
  const sv = await setup();
  sv.hub.push({ "concept/secret-gift.md": note({ title: "Secret gift", body: "Open now." }) });
  const hist = (await call(sv, "read_doc", { doc: "Secret gift", show: "history" })).text;
  const old = hist.match(/- ([0-9a-f]{10})/g).at(-1).slice(2);
  assert.ok(!(await call(sv, "read_doc", { doc: "Secret gift", version: old })).text.includes("birthday"));
  assert.ok(!(await call(sv, "update_doc", { changes: [{ doc: "Secret gift", edits: [{ op: "restore", version: old }] }] })).text.includes("birthday"));
  sv.hub.push({ "concept/secret-gift.md": null });
  assert.equal((await call(sv, "read_doc", { doc: "/concept/secret-gift.md", version: old })).error, true);
  sv.hub.push({ "record/doctor-visit.md": null });
  for (const show of ["history", "text"]) assert.equal((await call(sv, "read_doc", { doc: "/record/doctor-visit.md", show })).error, true, show);
});

test("a large collection is read in steps, and saving waits for it", async () => {
  const many = Object.fromEntries(Array.from({ length: 55 }, (_, i) => [`concept/n${i}.md`, note({ title: `Number ${i}`, body: `Body ${i}` })]));
  const sv = await setup(many);
  const first = await call(sv, "find_docs", { query: "body" });
  assert.match(first.text, /still reading 35 documents/);
  const early = await call(sv, "create_doc", { docs: [{ type: "concept", title: "N", description: "d", area: "home", body: "x" }] });
  assert.match(early.text, /Nothing was saved/);
  await call(sv, "find_docs", {});
  await assertMapIsRight(sv);
  assert.match((await call(sv, "create_doc", { docs: [{ type: "concept", title: "N", description: "d", area: "home", body: "x" }] })).text, /^Saved/);
});

test("a very long document works: outline first, sections, parts, small edits", async () => {
  const long = note({ title: "Big plan", body: Array.from({ length: 400 }, (_, i) => `## Part ${i}\n\n${"lorem ipsum dolor ".repeat(85)}unique${i}.`).join("\n\n") });
  assert.ok(long.length > 600_000);
  const sv = await setup({ "specification/big-plan.md": long.replace("type: concept", "type: specification") });
  assert.match((await call(sv, "read_doc", { doc: "Big plan" })).text, /This document is long[\s\S]*- Part 399/);
  assert.match((await call(sv, "read_doc", { doc: "Big plan", section: "Part 250" })).text, /unique250\./);
  assert.match((await call(sv, "read_doc", { doc: "Big plan", part: 2 })).text, /\(part 2 of \d+\)/);
  const r = await call(sv, "update_doc", { changes: [{ doc: "Big plan", edits: [{ op: "replace", find: "unique250.", with: "changed250." }] }] });
  assert.match(r.text, /^Saved/);
  assert.match((await call(sv, "find_docs", { query: "changed250" })).text, /"Part 250"/);
  await assertMapIsRight(sv);
  const s = await sv.session();
  assert.equal((await fullText(s, "specification/big-plan.md")).map((x) => x.text).join(""), split(sv.hub.text("specification/big-plan.md")).body);
});

test("a save and a search stay within the free plan's limit on outside calls", async () => {
  const sv = await setup();
  await call(sv, "find_docs", {});
  const count = async (name, args) => {
    sv.db.queries = 0; sv.hub.calls.length = 0;
    await call(sv, name, args);
    return sv.db.queries + sv.hub.calls.length;
  };
  assert.ok(await count("update_doc", { changes: [{ doc: "Tools", edits: [{ op: "append", text: "Rake." }] }] }) < 20);
  assert.ok(await count("find_docs", { query: "garden water" }) < 12);
});

test("sign-in records: expiry and paging", async () => {
  const db = new FakeD1();
  await loadMeta(db);
  let now = 1000;
  const kv = new SignInStore(db, { now: () => now });
  await kv.put("token:a", '{"x":1}', { expirationTtl: 60 });
  await kv.put("token:b", "2"); await kv.put("token:c", "3"); await kv.put("other", "4");
  assert.deepEqual(await kv.get("token:a", { type: "json" }), { x: 1 });
  const one = await kv.list({ prefix: "token:", limit: 2 });
  assert.deepEqual([one.keys.map((k) => k.name), one.list_complete], [["token:a", "token:b"], false]);
  const two = await kv.list({ prefix: "token:", limit: 2, cursor: one.cursor });
  assert.deepEqual([two.keys.map((k) => k.name), two.list_complete], [["token:c"], true]);
  now = 1061;
  assert.equal(await kv.get("token:a"), null);
  await kv.delete("token:b");
  assert.equal(await kv.get("token:b"), null);
});
