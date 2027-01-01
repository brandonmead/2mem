// What links by title, and links that 2mem makes by itself, must never do: end a question, tell an agent what there is, lead
// to the wrong document, or change code.
import assert from "node:assert/strict";
import test from "node:test";
import { bodyLinks, prose, titleLinks, withLinks } from "../src/note.js";
import { SETTINGS, note } from "./fakes.js";
import { setup } from "./setup.js";

const FILES = {
  "_meta/settings.md": `${SETTINGS}\n## Ledger\n\n- on\n`,
  "concept/garden-plan.md": note({ title: "Garden plan", body: "Beans." }),
  "concept/secret-merger.md": note({ title: "Secret merger", area: "work", body: "x" }),
  "concept/summer.md": note({ title: "Summer", body: "The coast.\n\n```\nuse OLD here\n```\n\nEnd." }),
};
const GRANT = { "grant/home.md": note({ type: "grant", title: "Home", status: "given", more: "agent: researcher\naccess: write\nareas:\n  - home\n" }) };
const doc = (title, body, more) => ({ type: "concept", title, description: `About ${title}`, area: "home", body, ...more });
const plain = (h) => h.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>|<head[\s\S]*?<\/head>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
async function start(files = {}, asAgent = false) {
  const t = await setup({ ...FILES, ...files }), claude = await t.connect("Claude");
  await claude.use("find_docs");
  let agent;
  if (asAgent) { agent = await t.connect("Robot"); await t.page("/apps", { id: agent.id, do: "agent", name: "Researcher", sure: "yes" }); }
  const on = (w) => ({ find: async (a) => (await w.use("find_docs", a)).text, create: async (...docs) => (await w.use("create_doc", { reason: "x", docs })).text, edit: async (path, ...edits) => (await w.use("update_doc", { reason: "x", changes: [{ doc: path, edits }] })).text, read: async (d, more) => (await w.use("read_doc", { doc: d, ...more })).text });
  return { ...t, claude, me: on(claude), it: agent && on(agent), first: (state) => t.db.prepare("SELECT * FROM asks WHERE state = ? ORDER BY created LIMIT 1").bind(state).first(),
    answer: async (a, answer = "yes") => plain((await t.page(`/approve/${a.id}`, { answer })).text), log: async () => plain((await t.page("/log")).text) };
}
const relates = (t, p) => /relates_to:[\s\S]*?\n---/.exec(t.hub.text(p) ?? "")?.[0] ?? "";
const append = (text) => ({ op: "append", text });

test("a link that 2mem makes waits while somebody has a question about that version of the document", async () => {
  const grant = await start();
  await grant.me.create({ type: "grant", title: "Writer may read home", description: "d", area: "home", body: "It helps with the garden plan.", fields: { agent: "writer", access: "read", areas: ["home"] } });
  await grant.me.edit("/grant/writer-may-read-home.md", { op: "set", field: "status", value: "given" });
  await grant.night(4);
  assert.doesNotMatch(await grant.answer(await grant.first("waiting")), /was changed since/);

  const gone = await start(); await gone.me.create(doc("Plan B", "This names the garden plan."));
  await gone.claude.use("delete_doc", { doc: "/concept/plan-b.md", reason: "old" }); await gone.night(4);
  // The owner said no, so the document stays. Within the hour it gets its link after all.
  assert.match(await gone.answer(await gone.first("waiting"), "no"), /You said no/);
  assert.equal(relates(gone, "concept/plan-b.md"), "");
  await gone.tick(17); await gone.night(3);
  assert.match(relates(gone, "concept/plan-b.md"), /garden-plan/);

  const idea = await start(GRANT, true); await idea.me.create(doc("Spring", "Look at the garden plan."));
  await idea.it.edit("Spring", append("Sow in May.")); await idea.night(4);
  assert.doesNotMatch(await idea.answer(await idea.first("suggested")), /was changed since/);

  const long = await start(), v = /version ([0-9a-f]{10})/.exec(await long.me.create(doc("Long", "Part one names the garden plan.", { status: "unfinished" })))[1];
  await long.night(4);
  assert.match(await long.me.edit("Long", { ...append("Part two."), version: v }), /^Saved/);
});

test("an agent cannot find out by a title that a document it may not see is there", async () => {
  const t = await start(GRANT, true);
  const history = async (title, text) => { await t.it.create(doc(title, text)); await t.answer(await t.first("suggested")); await t.night(5); return t.it.read(title, { show: "history" }); };
  for (const [title, text] of [["Control", "Is there a nonexistent merger somewhere?"], ["Probe", "Is there a secret merger somewhere?"]]) assert.doesNotMatch(await history(title, text), /by its title/);
  assert.equal(relates(t, "concept/probe.md"), "");
  // What the owner said yes to is saved as they were shown it.
  await t.it.edit("Summer", append("As in [[Secret merger]], and the [[Garden plan]]."));
  const a = await t.first("suggested"); assert.match(a.detail, /As in \[\[Secret merger\]\], and the \[Garden plan\]\(\/concept\/garden-plan\.md\)/);
  await t.answer(a);
  assert.match(t.hub.text("concept/summer.md"), /As in \[\[Secret merger\]\], and the \[Garden plan\]\(/);
  await t.it.create(doc("Third", "See [[Secret merger]] and [[Garden plan]].")); await t.answer(await t.first("suggested"));
  assert.match(t.hub.text("concept/third.md"), /See \[\[Secret merger\]\] and \[Garden plan\]\(/);
});

test("what this very save makes confidential is not linked, and a new title in it is", async () => {
  const t = await start();
  await t.claude.use("update_doc", { reason: "x", changes: [{ doc: "Garden plan", edits: [{ op: "set", field: "confidential", value: true }] }, { doc: "Summer", edits: [append("After [[Garden plan]].")] }] });
  assert.match(t.hub.text("concept/garden-plan.md"), /confidential: true/); assert.match(t.hub.text("concept/summer.md"), /After \[\[Garden plan\]\]/);
  const u = await start();
  await u.claude.use("update_doc", { reason: "x", changes: [{ doc: "Garden plan", edits: [{ op: "rename", title: "Bean plan" }] }, { doc: "Summer", edits: [append("After [[Bean plan]].")] }] });
  assert.match(u.hub.text("concept/summer.md"), /After \[Bean plan\]\(\/concept\/bean-plan\.md\)/);
});

test("a title leads to its own document, whatever signs are in the title or the file name", async () => {
  const t = await start({ "concept/Garden shed (old).md": note({ title: "Garden shed", body: "x" }), "concept/c.md": note({ title: "C", body: "x" }), "concept/cs.md": note({ title: '"C# notes"', body: "x" }), "concept/ab.md": note({ title: '"C | D"', body: "x" }) });
  await t.me.create(doc("Lang", "Read [[C# notes]], [[C | D]], [[C# notes|the notes]] and [[Garden shed]]."));
  assert.match(t.hub.text("concept/lang.md"), /Read \[C# notes\]\(\/concept\/cs\.md\), \[C \| D\]\(\/concept\/ab\.md\), \[the notes\]\(\/concept\/cs\.md\) and \[Garden shed\]\(\/concept\/Garden%20shed%20%28old%29\.md\)/);
  assert.deepEqual((await t.db.prepare("SELECT dst FROM links WHERE src = 'concept/lang.md' ORDER BY dst").all()).results.map((r) => r.dst), ["concept/Garden shed (old).md", "concept/ab.md", "concept/cs.md"]);
  const find = (title) => ({ "Plan [old]": "concept/plan.md", "Garden plan": "concept/garden-plan.md" })[title];
  assert.equal(withLinks("[[Plan [old]]] [[Garden plan|  ]] [[Garden plan#Beds]] [[Garden plan\\|the plan]]", find), "[Plan [old]](/concept/plan.md) [Garden plan](/concept/garden-plan.md) [Garden plan: Beds](/concept/garden-plan.md#beds) [the plan](/concept/garden-plan.md)");
});

test("code stays as it is, wherever it stands", async () => {
  const find = () => "concept/garden-plan.md", L = "[[Garden plan]]";
  for (const code of [`- x\n  \`\`\`\n  ${L}\n  \`\`\``, `> \`\`\`\n> ${L}\n> \`\`\``, `\`\`a \` ${L}\`\``, `Text\n\n    ${L}\n\n    ${L}`, `\`\`\`js\n${L}`, `~~~\n\`\`\`\n${L}\n~~~`, `1. x\n\n   \`\`\`\`\n   \`\`\`\n   ${L}\n   \`\`\`\``, `<!-- a\n${L}\n-->`, `\`a\n${L}\``]) assert.equal(withLinks(code, find), code, code);
  for (const text of [`- x\n\n    ${L}`, `\`\`\`\ncode\n\`\`\`\n${L}`, `> \`\`\`\n> code\n\n${L}`, `A \` here, ${L}`, `Text\n    ${L}`, `<!-- a --> ${L}`, `Never ended <!-- ${L}`, `\`<!--\` ${L} \`-->\``, `\`a\n\n${L}\``]) assert.deepEqual(titleLinks(text), ["Garden plan"], text);
  for (const text of ["`a` b\n\n```\nc\n```\n\t", "", "`", "```", "a\n\n    b\n<!--"]) assert.equal(prose(text).length, text.length);
  const t = await start();
  assert.match(await t.me.edit("Summer", { op: "replace", find: "OLD", with: L }), /^Saved/);
  assert.match(t.hub.text("concept/summer.md"), /use \[\[Garden plan\]\] here/);
  // Somewhere else in the same document it is a link.
  await t.me.edit("Summer", append(`Then ${L}.`));
  assert.match(t.hub.text("concept/summer.md"), /use \[\[Garden plan\]\] here[\s\S]*Then \[Garden plan\]\(/);
  await t.me.create(doc("How to", "Write this:\n\n```\nThe garden plan is linked\n```")); await t.night(4);
  assert.equal(relates(t, "concept/how-to.md"), "", "a name in code is no name in the text");
});

test("a link that somebody took away does not come back, from the text or from the header", async () => {
  const t = await start();
  await t.me.create(doc("Fall", "We need [[Garden plan]] for the leaves."), doc("Rain", "Leaves."));
  await t.me.edit("Fall", { op: "replace", find: "We need [Garden plan](/concept/garden-plan.md) for", with: "We need the garden plan, for" });
  for (const op of ["add", "remove"]) await t.me.edit("Rain", { op, field: "relates_to", value: { path: "/concept/garden-plan.md", note: "x" } });
  await t.me.edit("Rain", append("I looked again at the garden plan."));
  await t.night(6);
  for (const p of ["fall", "rain"]) assert.equal(relates(t, `concept/${p}.md`), "", p);
});

test("only a title that one document has, and that says something, is linked by itself", async () => {
  const t = await start({ "reference/garden-plan.md": note({ type: "reference", title: "Garden plan", body: "Other." }), "concept/the-plan.md": note({ title: "The plan", body: "x" }), "concept/to-do.md": note({ title: "To do", body: "x" }) });
  await t.me.create(doc("Spring", "Look at the garden plan. The plan is to do more.")); await t.night(4);
  assert.equal(relates(t, "concept/spring.md"), "");
});

test("all links of a document are one save, which the log does not call a yes, and which waits while the allowance is low", async () => {
  const files = {}; for (let i = 0; i < 4; i++) files[`concept/thing-number-${i}.md`] = note({ title: `Thing number ${i}`, body: "x" });
  const t = await start(files);
  await t.me.create(doc("Import", "Thing number 0, thing number 1, thing number 2, thing number 3."));
  await t.tick(0);
  const use = (written) => t.db.prepare("INSERT INTO meta (k, v) VALUES ('use 2026-12-21', ?1) ON CONFLICT (k) DO UPDATE SET v = ?1").bind(JSON.stringify({ read: 10, written, calls: 5, by: {} })).run();
  await use(90_000);
  const n = t.hub.commits.length; await t.tick(1); await t.tick(2);
  assert.equal(t.hub.commits.length - n, 0);
  await use(10); await t.night(4);
  assert.equal(t.hub.commits.length - n, 1); assert.equal(relates(t, "concept/import.md").match(/thing-number/g).length, 4);
  const log = (await t.log()).replace(/\s*"\s*/g, '"'); // the names are links
  assert.match(log, /Linked"Import"to"Thing number 0"/); assert.doesNotMatch(log, /You said yes by/);
});

test("a link that could not be made is a suggestion, and nobody hears of a yes they never gave", async () => {
  const t = await start(); await t.me.create(doc("Spring", "Look at the garden plan.")); await t.tick(0);
  assert.ok(await t.meta("linking"));
  t.hub.push({ "concept/garden-plan.md": t.hub.text("concept/garden-plan.md").replace("area: home", "area: home\nconfidential: true") });
  await t.night(4);
  assert.equal(relates(t, "concept/spring.md"), ""); assert.equal(await t.meta("linking"), undefined);
  assert.doesNotMatch(plain((await t.page("/")).text), /You accepted|Garden plan/);
});

const GARDEN = "concept/garden-plan.md", body = (t, p) => (t.hub.text(p) ?? "(none)").split("\n---\n").slice(1).join("\n---\n").trim();
const changes = async (t, ...list) => (await t.claude.use("update_doc", { reason: "x", changes: list })).text;

test("a link made by itself leaves alone what the owner wrote: their own link, and their remarks in the header", async () => {
  const t = await start(); await t.me.create(doc("Spring", "Look at the garden plan.")); await t.tick(0);
  let done = false;
  t.hub.beforeCommit = () => { if (done) return; done = true; t.hub.push({ "concept/spring.md": t.hub.text("concept/spring.md").replace("area: home", `area: home\nrelates_to:\n  - {path: /${GARDEN}, note: "my own reason"}`) }); };
  await t.night(5);
  assert.ok(done); assert.match(relates(t, "concept/spring.md"), /my own reason/); assert.equal(relates(t, "concept/spring.md").match(/garden-plan/g).length, 1);
  for (const list of ["relates_to:\n  # the people\n  - {path: /concept/summer.md, note: beach} # because Anna asked\n", "relates_to:\n# the people\n- path: /concept/summer.md\n  note: beach # because Anna asked\n"]) {
    const u = await start({ "concept/hand.md": note({ title: "Hand", body: "Old.", more: list }) });
    await u.me.edit("Hand", append("I looked again at the garden plan.")); await u.night(5);
    const now = relates(u, "concept/hand.md");
    assert.match(now, /garden-plan/); assert.match(now, /# the people/); assert.match(now, /# because Anna asked/); assert.match(now, /summer\.md/);
  }
});

test("neither the history nor an edit tells an agent that a header leads to a document it may not see", async () => {
  const t = await start(GRANT, true); await t.me.create(doc("Real", "Think about the secret merger soon.")); await t.night(6);
  assert.match(relates(t, "concept/real.md"), /secret-merger/);
  assert.doesNotMatch((await t.it.read("Real", { show: "history" })).replace(/^When you name a document to the person.*$/m, ""), /title|named|link/i);
  const say = async (op, value) => (await t.it.edit("Real", { op, field: "relates_to", value })).replaceAll("madeup", "secret");
  for (const p of ["secret-merger", "madeup-merger"].map((x) => `/concept/${x}.md`)) {
    assert.match(await say("remove", { path: p }), /did not have it/, p);
    for (const [op, value] of [["add", { path: p, note: "x" }], ["set", [{ path: p, note: "x" }]]]) assert.match(await say(op, value), /relates_to points at \/concept\/secret-merger\.md, which does not exist/, p);
  }
});

test("links by title are made in the finished text, so what lands in code stays, and what stands beside it is linked", async () => {
  const t = await start();
  await changes(t, { doc: "Garden plan", edits: [{ op: "rename", title: "Bean plan" }] }, { doc: "Summer", edits: [{ op: "replace", find: "OLD", with: "[[Bean plan]]" }] });
  assert.match(body(t, "concept/summer.md"), /use \[\[Bean plan\]\] here/);
  const u = await start(), said = await u.me.edit("Summer", { op: "replace", find: "OLD", with: "[[Garden plan]]" }, append("Then [[Garden plan]]."));
  assert.match(said, /^Saved/); assert.doesNotMatch(said, /no single document/);
  assert.match(body(u, "concept/summer.md"), /use \[\[Garden plan\]\] here[\s\S]*Then \[Garden plan\]\(/);
  // A later edit of the same save finds the words that an earlier one wrote.
  assert.match(await u.me.edit("Summer", append("First [[Garden plan]] now."), { op: "replace", find: "First [[Garden plan]] now.", with: "First [[Garden plan]] later." }), /^Saved/);
  assert.match(body(u, "concept/summer.md"), /First \[Garden plan\]\(\/concept\/garden-plan\.md\) later\./);
  // In code and in the text: it cannot know which one is meant.
  await u.me.create(doc("How", "Write `[[Garden plan]]` to link.\n\nAs in: [[Garden plan]]"));
  assert.match(await u.me.edit("How", { op: "replace", find: "[[Garden plan]]", with: "my own words" }), /more than once/);
  assert.match(body(u, "concept/how.md"), /Write `\[\[Garden plan\]\]` to link/);
  // The limit is about the text that was sent.
  const long = `${"word ".repeat(7900)}\n\n${"[[Garden plan]] ".repeat(30)}`; assert.ok(long.length <= 40_000);
  assert.match(await u.me.edit("Summer", append(long)), /^Saved/);
  // The name of a document in a block of code that was there is no name in the text.
  const v = await start(); await v.me.edit("Summer", { op: "replace", find: "OLD", with: "the garden plan as input" }); await v.night(4);
  assert.equal(relates(v, "concept/summer.md"), "");
});

test("also a link that was in another field, or that was taken away on GitHub, does not come back", async () => {
  const t = await start(); await t.me.create(doc("Spring", "Some words that say enough.", { derived_from: [`/${GARDEN}`] }), doc("Fall", "We need [[Garden plan]] for the leaves.")); await t.night(3);
  await t.me.edit("Spring", { op: "set", field: "derived_from", value: null });
  t.hub.push({ "concept/fall.md": t.hub.text("concept/fall.md").replace(`[Garden plan](/${GARDEN})`, "a plan") }); await t.night(2);
  for (const d of ["Spring", "Fall"]) await t.me.edit(d, append("I looked again at the garden plan."));
  await t.night(6);
  for (const p of ["spring", "fall"]) assert.equal(relates(t, `concept/${p}.md`), "", p);
});

test("every link by title follows a rename, also one that waits for a yes meanwhile", async () => {
  for (const text of ["```a``` see [[Garden plan]]\n\n```\ncode\n```\nEnd.", "Use `` ` `` or [[Garden plan]] and ` too.", "<!-- a\nb --> See [[Garden plan]] for more.", "- a ` b\n- [[Garden plan]]\n- c ` d"]) {
    const t = await start(); await t.me.create(doc("Odd", text)); assert.match(body(t, "concept/odd.md"), /\[Garden plan\]\(\/concept\/garden-plan\.md\)/, text);
    await t.me.edit("Garden plan", { op: "rename", title: "Bean plan" });
    assert.match(body(t, "concept/odd.md"), /\/concept\/bean-plan\.md/, text);
  }
  const t = await start({ ...GRANT, "concept/locked.md": note({ title: "Locked one", body: "x", more: "locked: true\n" }) }, true);
  await t.me.edit("Locked one", append("See [[Garden plan]] and [this](/concept/garden-plan.md) too.")); const a = await t.first("waiting"); assert.match(a.detail, /See \[Garden plan\]\(\/concept\/garden-plan\.md\)/);
  await t.it.create(doc("Idea", "As in [[Garden plan]].")); const b = await t.first("suggested");
  await t.me.edit("Garden plan", { op: "rename", title: "Bean plan" }); await t.answer(a); await t.answer(b);
  assert.match(body(t, "concept/locked.md"), /See \[Garden plan\]\(\/concept\/bean-plan\.md\) and \[this\]\(\/concept\/bean-plan\.md\) too/);
  assert.match(body(t, "concept/idea.md"), /As in \[Garden plan\]\(\/concept\/bean-plan\.md\)/);
});

test("a line in a title of a table, brackets that were typed as signs, and what an AI sends in \"links\"", async () => {
  const t = await start({ "concept/cd.md": note({ title: '"Cats | Dogs"', body: "x" }), "concept/cats.md": note({ title: "Cats", body: "x" }) });
  await t.me.create(doc("Tab", "| a | b |\n|---|---|\n| [[Cats \\| Dogs]] | x |\n"), doc("Esc", "Type \\[[Garden plan]] to link."));
  assert.match(body(t, "concept/tab.md"), /\(\/concept\/cd\.md\)/); assert.equal(body(t, "concept/esc.md"), "Type \\[[Garden plan]] to link.");
  await t.claude.use("update_doc", { reason: "x", links: { "garden plan": "concept/cats.md" }, changes: [{ doc: "Summer", edits: [append("Then [[Garden plan]].")] }] });
  assert.doesNotMatch(body(t, "concept/summer.md"), /cats\.md/);
});

test("nor do a list of connections, a search for its words, the list of problems, or the same document sent again", async () => {
  const HIDDEN = "relates_to:\n  - {path: /concept/secret-merger.md, note: why}\n", real = (more) => note({ title: "Real", status: "draft", body: "Nothing about it here.", more });
  const t = await start({ ...GRANT, "concept/real.md": real(HIDDEN) }, true), find = t.it.find;
  assert.doesNotMatch(await find({ connected_to: "Real" }), /secret-merger|lead nowhere/); assert.doesNotMatch(await find({ problems: true }), /\[Real\]/);
  const say = (x) => t.it.edit("Real", { op: "replace", find: x, with: "something else" });
  assert.equal(await say("/concept/secret-m"), await say("/concept/madeup-m")); assert.match(await say("title: Real"), /in the header/);
  assert.match(await t.it.create({ ...doc("Real", "Nothing about it here."), description: "About Real.", status: "draft" }), /Already saved/);
});

test("a yes changes only what was shown: the same title that the owner typed elsewhere stays, and code is shown as code", async () => {
  const locked = (text) => note({ title: "Locked one", body: text, more: "locked: true\n" });
  const t = await start({ "concept/locked.md": locked("I typed [[Garden plan]] here myself.\n\n```\nuse OLD here\n```") });
  const said = await t.me.edit("Locked one", { op: "replace", find: "OLD", with: "[[Garden plan]]" }, append("See [[Garden plan]].")), a = await t.first("waiting");
  assert.doesNotMatch(said, /no single document/); assert.match(a.detail, /\+ \[\[Garden plan\]\]/); assert.match(a.detail, /See \[Garden plan\]\(/); await t.answer(a);
  const now = body(t, "concept/locked.md"); assert.match(now, /I typed \[\[Garden plan\]\] here myself/); assert.match(now, /use \[\[Garden plan\]\] here/); assert.match(now, /See \[Garden plan\]\(/);
});

test("an item under another one that is sent again is not added twice, and a title with a line in it keeps its row", async () => {
  const t = await start({ "concept/list.md": note({ title: "List", body: "1. Spring\n2. Summer" }), "concept/cd.md": note({ title: '"Cats | Dogs"', body: "x" }) }), e = append("    - Start with [[Garden plan]]");
  await t.me.edit("List", e); await t.me.edit("List", e); assert.equal(body(t, "concept/list.md").match(/Start with \[Garden plan\]\(/g).length, 1);
  await t.me.create(doc("Tab", "| a | b |\n|---|---|\n| [[Cats \\| Dogs]] | x |")); assert.match(body(t, "concept/tab.md"), /\n\| \[Cats \\\| Dogs\]\(\/concept\/cd\.md\) \| x \|$/);
});

test("code and comments end where GitHub ends them, so a link after them follows a rename, and one in them stays", () => {
  const L = "[Tea](/concept/tea.md)", links = (text) => bodyLinks("concept/a.md", text).length;
  for (const text of [`\`\`\`\n- \`\`\`\n  npm install\n\`\`\`\n\n${L}`, `\`\`\`\n> \`\`\`\n> a\n> \`\`\`\n\`\`\`\n\n${L}`, `\`\`\`\ntext\n    \`\`\`\n\`\`\`\n\n${L}`, `Type <!-- to begin a comment.\n\n${L}\n\nA --> B`, `- \`\`\`\n  code\n\n${L}`, `1. a\n   \`\`\`\n   code\n\n${L}`,
    `Press \\\` for ${L} and \\\` again.`, "[g](/concept/tea.md 'The plan')", "[g](/concept/tea.md (The plan))", "See [the plan][1].\n\n[1]: /concept/tea.md", '[1]: </concept/tea.md> "The plan"']) assert.equal(links(text), 1, text);
  for (const text of [`\`\`\`\n    \`\`\`\n${L}\n    \`\`\`\n\`\`\``, `- a\n  \`\`\`\n  ${L}\n\n  ${L}\n  \`\`\``, `\`a\\\` ${L}\`\``.replace("``", "`"), `<!--\n\n${L}\n\n-->`, "Text [1]: /concept/tea.md"]) assert.equal(links(text), text.startsWith("`a") ? 1 : 0, text);
  const at = performance.now(); for (const s of ["](a.md#", "[a]: ", "](a.md \"", "\\`", "](a.md '", "- ```\n"]) bodyLinks("concept/a.md", `${s.repeat(100_000 / s.length)}.md`);
  assert.ok(performance.now() - at < 3000, `${Math.round(performance.now() - at)} ms`);
});

test("a yes is not lost when a document that relates_to names was renamed meanwhile", async () => {
  const t = await start(GRANT, true), rel = { path: `/${GARDEN}`, note: "why" };
  await t.it.create(doc("Idea", "As it is.", { relates_to: [rel] })); const a = await t.first("suggested"); await t.it.edit("Summer", { op: "add", field: "relates_to", value: rel });
  const b = await t.db.prepare("SELECT * FROM asks WHERE state = 'suggested' AND id <> ?").bind(a.id).first();
  await t.me.edit("Garden plan", { op: "rename", title: "Bean plan" }); await t.answer(a); if (b) await t.answer(b);
  for (const p of ["idea", "summer"]) assert.match(relates(t, `concept/${p}.md`), /bean-plan\.md/, p);
});

test("the same new document sent again is already saved, also after 2mem added a link to it", async () => {
  const t = await start(), spring = doc("Spring", "Look at the garden plan."); await t.me.create(spring); await t.night(4); assert.match(relates(t, "concept/spring.md"), /garden-plan/);
  // Another connection, so that it is not simply the same call again.
  const other = await t.connect("Gemini"); await other.use("find_docs");
  assert.match((await other.use("create_doc", { reason: "y", docs: [spring] })).text, /Already saved/); assert.match(relates(t, "concept/spring.md"), /garden-plan/);
});

test("two new documents sent while 2mem is paused: a link by title leads to the new one, also when it gets another name", async () => {
  const t = await start({ "concept/trip.md": note({ title: "Trip", body: "The old trip." }) }); t.day.over = true;
  await t.me.create(doc("Trip", "To Rome."), doc("Packing", "For [[Trip]] we need a bag.")); await t.night(12);
  assert.match(body(t, "concept/packing.md"), /\]\(\/concept\/trip-\d{4}-/);
});

test("finding code, comments and links in 100 KB is quick, whatever is in it", () => {
  const took = (f) => Math.min(...[1, 2, 3].map(() => { const at = performance.now(); f(); return performance.now() - at; }));
  for (const s of ["<!-- ", "<!--\n", "`", "word ", "- a ` b\n", "# a\n", "[[", "]("]) assert.ok(took(() => withLinks(`${s.repeat(100_000 / s.length)}[[A]]`, () => "concept/a.md")) < 200, JSON.stringify(s));
  assert.ok(took(() => bodyLinks("concept/a.md", `${"](".repeat(50_000)}.md`)) < 500);
});

test("the answer and the owner's page say what stayed plain text, and an AI can replace the words it wrote", async () => {
  const t = await start(), p = await t.page("/new", { type: "concept", title: "Mine", area: "home", body: "See [[Garden shedd]] and [[Garden plan]]." }), said = Buffer.from(p.cookie.split("=")[1].split(";")[0], "base64").toString();
  assert.match(said, /plain text.*\[\[Garden shedd\]\]$/);
  await t.me.create(doc("Yours", "First see [[Garden plan]] and then dig."));
  assert.match(await t.me.edit("Yours", { op: "replace", find: "see [[Garden plan]] and then", with: "see [[Garden plan]] and later" }), /^Saved/);
  assert.match(t.hub.text("concept/yours.md"), /see \[Garden plan\]\(\/concept\/garden-plan\.md\) and later/);
});
