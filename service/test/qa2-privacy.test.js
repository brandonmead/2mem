// Fixes from the second round of testing: what 2mem wrote down about a document that became confidential since, the names
// of documents an AI may not see, and what an agent hears.
import assert from "node:assert/strict";
import test from "node:test";
import { keep } from "../src/check.js";
import { UPKEEP, refreshBaseline, setMeta, sweep } from "../src/store.js";
import { upkeep } from "../src/upkeep.js";
import { SETTINGS, note } from "./fakes.js";
import { setup } from "./setup.js";

const ON = `${SETTINGS}\n## Ledger\n\n- on\n`;
const grant = (title, more) => note({ type: "grant", title, status: "given", more });
const edit = (doc, ...edits) => ({ changes: [{ doc, edits }] });
const set = (doc, field, value) => edit(doc, { op: "set", field, value });
const add = (doc, text) => edit(doc, { op: "append", text });
const doc = (title, more = {}) => ({ type: "concept", title, description: `About ${title}.`, body: `Text of ${title}.`, area: "home", ...more });
const docs = (...all) => ({ docs: all });
const ANY_WRITE = { "grant/any.md": grant("Any", "agent: researcher\naccess: write\n") };
const HOME_WRITE = { "grant/home.md": grant("Home", "agent: researcher\naccess: write\nareas:\n  - home\n") };
const NOT_FOR_AGENT = /^There is no document with that name or path among/;

/** The person's own AI, another one that has never had confidential documents open, and an agent. */
async function three(files = {}) {
  const t = await setup({ "_meta/settings.md": ON, "concept/soil.md": note({ title: "Soil", body: "Clay." }), ...files });
  const mine = await t.connect("Claude"), other = await t.connect("Gemini"), agent = await t.connect("Robot");
  await mine.use("find_docs");
  await t.page("/apps", { id: agent.id, do: "agent", name: "Researcher", sure: "yes" });
  await t.page("/apps", { id: mine.id, do: "confidential-on" });
  const asks = async (state) => (await t.db.prepare("SELECT * FROM asks WHERE state = ? ORDER BY created, id").bind(state).all()).results;
  return { ...t, mine, other, agent, asks,
    openFor: (who) => t.db.prepare("UPDATE apps SET confidential = 1, open_until = unixepoch() + 3600 WHERE id = ?").bind(who.id).run(),
    findings: async () => JSON.parse((await t.meta("findings")) ?? '{"items":[]}').items,
    tellAgain: () => t.db.prepare("UPDATE meta SET v = json_set(v, '$.told', 0) WHERE k = 'findings'").run(),
    found: (word) => [...t.hub.now.files.keys()].filter((f) => f.includes(word)).sort(),
    yes: (id) => t.page(`/approve/${id}`, { answer: "yes" }),
    closeWork: async () => {
      const version = /name="version" value="([^"]*)"/.exec((await t.page("/settings")).text)[1];
      const text = t.hub.text("_meta/settings.md").replace("- work:", "- work (confidential):");
      assert.match((await t.page("/settings", { text, version })).text, /Your settings are saved/);
    } };
}
const idIn = (text) => /approve\/([\w-]+)/.exec(text)[1];

// --- What is about a document that became confidential ---

test("an old text of a document that was confidential when it was deleted stays closed, and so does bringing it back", async () => {
  for (const how of ["field", "area", "on GitHub"]) {
    const t = await three({ ...ANY_WRITE, "concept/diary.md": note({ title: "Diary", area: "work", body: "Old words." }) }), version = t.hub.now.oid;
    if (how === "area") await t.closeWork(); else await t.mine.use("update_doc", set("Diary", "confidential", true));
    await t.openFor(t.mine);
    if (how === "on GitHub") { t.hub.push({ "concept/diary.md": null }); await t.mine.use("find_docs"); } else await t.yes(idIn((await t.mine.use("delete_doc", { doc: "Diary" })).text));
    assert.equal(t.hub.text("concept/diary.md"), undefined);
    for (const [who, says] of [[t.other, /confidential/], [t.agent, NOT_FOR_AGENT]]) {
      const read = await who.use("read_doc", { doc: "/concept/diary.md", version });
      assert.ok(read.error, `${how}: ${read.text}`); assert.match(read.text, says); assert.ok(!/Old words/.test(read.text));
      const back = await who.use("update_doc", edit("/concept/diary.md", { op: "restore", version }));
      assert.ok(back.error); assert.ok(!/Old words/.test(back.text)); assert.equal(t.hub.text("concept/diary.md"), undefined, how);
    }
    // Somebody who may see it brings it back as it was last: confidential.
    const back = await t.mine.use("update_doc", edit("/concept/diary.md", { op: "restore", version }));
    assert.match(back.text, /^Saved/);
    if (how !== "area") { assert.match(t.hub.text("concept/diary.md"), /confidential: true/); assert.match(back.text, /It stays confidential, as it was last/); }
  }
});

test("an old text of an ordinary document that was deleted can still be read and brought back", async () => {
  for (const how of ["2mem", "GitHub"]) {
    const t = await three({ ...ANY_WRITE, "concept/shed.md": note({ title: "Shed", body: "Old words." }) }), version = t.hub.now.oid;
    if (how === "2mem") await t.yes(idIn((await t.mine.use("delete_doc", { doc: "Shed" })).text)); else { t.hub.push({ "concept/shed.md": null }); await t.mine.use("find_docs"); }
    for (const who of [t.other, t.agent]) assert.match((await who.use("read_doc", { doc: "/concept/shed.md", version })).text, /Old words/);
    assert.match((await t.other.use("update_doc", edit("/concept/shed.md", { op: "restore", version }))).text, /^Saved/);
    assert.ok(!/confidential/.test(t.hub.text("concept/shed.md")));
  }
});

test("a suggestion about a document that became confidential later is one about something confidential, and the page can still say yes", async () => {
  for (const how of ["field", "area"]) {
    const t = await three({ ...ANY_WRITE, "concept/roof.md": note({ title: "Roof", area: "work", body: "Tiles are old." }) });
    const suggest = () => t.agent.use("update_doc", edit("Roof", { op: "replace", find: "Tiles are old.", with: "Tiles are new." }));
    if (how === "area") assert.match((await suggest()).text, /^SUGGESTED, NOT SAVED/);
    else {
      // The mark on the suggestion itself is what a change of the field leaves behind, so the document changes on GitHub here.
      await suggest(); t.hub.push({ "concept/roof.md": t.hub.text("concept/roof.md").replace("area: work", "area: work\nconfidential: true") }); await t.mine.use("find_docs");
    }
    if (how === "area") await t.closeWork();
    const [ask] = await t.asks("suggested");
    const list = (await t.other.use("find_docs", { type: "suggestion" })).text;
    assert.ok(!/Roof|Tiles/i.test(list), list); assert.match(list, /One about something confidential, from Researcher/);
    assert.match((await t.other.use("update_doc", set(`suggestion:${ask.id}`, "status", "accepted"))).text, /Only the person can say yes to this one/);
    if (how === "area") {
      await t.yes(ask.id);
      assert.match(t.hub.text("concept/roof.md"), /Tiles are new/);
    } else {
      const no = (await t.other.use("update_doc", set(`suggestion:${ask.id}`, "status", "refused"))).text;
      assert.match(no, /one about something confidential/); assert.ok(!/Roof/i.test(no), no);
    }
    const { results } = await t.db.prepare("SELECT title, closed FROM events WHERE title LIKE '%oof%' AND what IN ('accepted', 'declined')").all();
    assert.ok(results.length && results.every((e) => e.closed), JSON.stringify(results));
  }
});

test("the refusal about how many tasks an agent works on names only tasks it may see", async () => {
  const task = (title, status, more = "") => note({ type: "item", title, status, more: `agent: researcher\n${more}` });
  const secret = Object.fromEntries(["One", "Two", "Three", "Four", "Five"].map((n) => [`item/secret-${n.toLowerCase()}.md`, task(`Secret ${n}`, "active", "confidential: true\n")]));
  const t = await three({ ...HOME_WRITE, ...secret, "item/fence.md": task("Fence", "queued") });
  const r = await t.agent.use("update_doc", set("Fence", "status", "active"));
  assert.ok(!/Secret/.test(r.text), r.text); assert.ok(r.error, r.text); assert.match(r.text, /that you may not see now/);
});

test("ideas for tidying up go when their document became confidential", async () => {
  const t = await three({ "concept/draft.md": note({ title: "Old draft", area: "work", status: "draft", body: "x" }) });
  await t.db.prepare(`INSERT INTO asks (id, app, kind, print, title, detail, args, shas, state, result, created, strict) SELECT 'ideaideaidea1', '${UPKEEP}', 'advice', 'draft concept/draft.md', 'Finish "Old draft"', 'x', '{}', json_object(path, sha), 'suggested', '', unixepoch(), 0 FROM documents WHERE path = 'concept/draft.md'`).run();
  assert.match((await t.other.use("find_docs", { type: "suggestion" })).text, /Old draft/);
  await t.closeWork();
  for (const who of [t.other, t.agent]) for (const args of [{}, { type: "suggestion" }]) assert.ok(!/Old draft/.test((await who.use("find_docs", args)).text));
  assert.match((await t.other.use("update_doc", set("suggestion:ideaideaidea1", "status", "accepted"))).text, /Only the person can say yes/);
  // The next run of the upkeep takes it away.
  await setMeta(t.db, "upkeep", { run: { step: 99, n: 0, tries: 0 } }).run(); await upkeep(await t.session());
  assert.deepEqual(await t.asks("suggested"), []);
});

test("a finding gets the text and the closed mark of now, without being told as new", async () => {
  const t = await three();
  await keep(t.db, [{ key: "id abc", text: "Two documents: Plan and Budget.", closed: false }]);
  await t.other.use("find_docs"); const { told } = JSON.parse(await t.meta("findings")); assert.ok(told > 0);
  await keep(t.db, [{ key: "id abc", text: "Two documents: Plan and Costs.", closed: true }]);
  const now = JSON.parse(await t.meta("findings"));
  assert.deepEqual(now.items.map((i) => [i.text, i.closed]), [["Two documents: Plan and Costs.", true]]); assert.equal(now.told, told);
});

test("a finding about a document that became confidential since is told without its name", async () => {
  const t = await three({ "concept/plan.md": note({ title: "Plan", area: "work", body: "x" }) });
  await keep(t.db, [{ key: "unfinished concept/plan.md", text: '"Plan" is unfinished.', closed: false }]);
  await t.closeWork(); await t.tellAgain();
  const r = (await t.other.use("find_docs")).text;
  assert.ok(!/"Plan"/.test(r), r); assert.match(r, /something about a confidential document/);
});

test("a nearly equal tag is named only when a document this AI may see has it", async () => {
  const t = await three({ "concept/pills.md": note({ title: "Pills", area: "health", body: "x", more: "tags:\n  - depression\n" }), "concept/garden.md": note({ title: "Garden", body: "x", more: "tags:\n  - vegetables\n" }) });
  const hidden = await t.other.use("create_doc", docs(doc("Mood", { tags: ["depressions"] })));
  assert.ok(!/"depression"/.test(hidden.text), hidden.text);
  assert.match((await t.other.use("create_doc", docs(doc("Beans", { tags: ["vegetable"] })))).text, /vegetables/);
});

test("an old name of a document that was renamed, became confidential and was deleted, does not tell the newer name", async () => {
  const t = await three({ ...ANY_WRITE, "concept/plan-a.md": note({ title: "Plan A", body: "x" }) });
  await t.mine.use("update_doc", edit("Plan A", { op: "rename", title: "Merger" })); await t.mine.use("update_doc", set("/concept/merger.md", "confidential", true));
  await t.openFor(t.mine); await t.yes(idIn((await t.mine.use("delete_doc", { doc: "/concept/merger.md" })).text));
  for (const who of [t.other, t.agent]) for (const ref of ["Plan A", "/concept/plan-a.md"]) assert.ok(!/merger/i.test((await who.use("read_doc", { doc: ref })).text), ref);
});

test("for an agent, a link to a document it may not see is a link to one that does not exist", async () => {
  const t = await three({ ...HOME_WRITE, "concept/pills.md": note({ title: "Pills", area: "health", body: "x" }), "concept/job.md": note({ title: "Job", area: "work", body: "x" }) });
  const said = [];
  for (const p of ["pills", "job", "nope"]) {
    const mask = (r) => r.text.replaceAll(p, "X").replace(/\d{4}-\d\d-\d\d \d\d:\d\d/g, "T").replace(/version \w+/gi, "V");
    const one = await t.agent.use("create_doc", docs(doc("Same", { area: "agent-researcher", relates_to: [{ path: `/concept/${p}.md`, note: "why" }] })));
    const two = await t.agent.use("create_doc", docs(doc(`B ${p}`, { area: "agent-researcher", body: `See [it](/concept/${p}.md).` })));
    const three = await t.agent.use("read_doc", { doc: `B ${p}` });
    const four = await t.agent.use("find_docs", { connected_to: `B ${p}` });
    said.push([one, two, three, four].map((r) => mask(r).replace(/id: \w+/g, "ID")));
  }
  assert.deepEqual(said[0], said[2]); assert.deepEqual(said[1], said[2]);
  assert.match(said[0][0], /relates_to points at \/concept\/X\.md, which does not exist/);
});

test("confidential documents that were opened after a change was sent do not count for it", async () => {
  for (const before of [false, true]) {
    const t = await three({ "concept/gift.md": note({ title: "Gift", more: "confidential: true\n", body: "A kite." }) });
    if (before) await t.openFor(t.mine);
    t.day.over = true; const real = Date.now; Date.now = () => real() - (before ? 0 : 60_000);
    await t.mine.use("update_doc", add("Gift", "And a ball.")); Date.now = real;
    t.day.over = false; if (!before) await t.openFor(t.mine);
    await t.night();
    assert.equal(/And a ball/.test(t.hub.text("concept/gift.md")), before);
    assert.equal(await t.rows(), before ? "1 done" : "1 unsaved");
  }
});

test("a document has its size written down from its first save, or from when it is finished", async () => {
  const t = await three(), size = async (path) => (await t.db.prepare("SELECT chars FROM baseline WHERE path = ?").bind(path).first())?.chars;
  await t.db.prepare("DELETE FROM baseline").run();
  const parts = Array.from({ length: 14 }, (_, i) => `Part ${i}: ${"family history ".repeat(14)}`.trim());
  await t.mine.use("create_doc", docs(doc("Family", { body: parts.join("\n\n") }), doc("Log", { status: "unfinished", body: "Start." })));
  assert.ok(await size("concept/family.md") > 2000);
  let cut = 0;
  for (const p of parts.slice(1)) { if (!/^Saved/.test((await t.mine.use("update_doc", edit("Family", { op: "replace", find: `\n\n${p}`, with: "" }))).text)) break; cut++; }
  assert.ok(cut > 0 && cut < 5, `${cut} parts were cut without a yes`);
  const long = "More words. ".repeat(100);
  const version = /Version (\w+)/.exec((await t.mine.use("read_doc", { doc: "Log" })).text)[1];
  const done = await t.mine.use("update_doc", edit("Log", { op: "append", text: long, version },{ op: "set", field: "status", value: "stable" }));
  assert.match(done.text, /^Saved/); assert.ok(await size("concept/log.md") > 1000, `${await size("concept/log.md")}`);
});

// --- Names of documents that may not be seen ---

test("a personal AI is told that a hidden name is taken, and sending its own document twice is still already saved", async () => {
  const t = await three({ "concept/trip.md": note({ title: "Trip", area: "health", body: "Clinic." }) });
  const r = await t.other.use("create_doc", docs(doc("Trip"), doc("Packing list", { body: "For the [Trip](/concept/trip.md)." })));
  assert.match(r.text, /^NOT SAVED YET[\s\S]*already used by another document/); assert.ok(!/confidential|Clinic|concept\/trip/.test(r.text), r.text);
  assert.deepEqual(t.found("trip"), ["concept/trip.md"]);
  const scan = docs(doc("Scan", { area: "health" }));
  await t.other.use("create_doc", scan); assert.match((await t.other.use("create_doc", scan)).text, /^Already saved/); assert.deepEqual(t.found("scan"), ["concept/scan.md"]);
});

test("a yes to an agent's document with a hidden name saves what the owner was shown, on the page and in a chat", async () => {
  for (const chat of [false, true]) {
    const t = await three({ ...HOME_WRITE, "concept/trip.md": note({ title: "Trip", area: "work", body: "Work trip." }) });
    const said = await t.agent.use("create_doc", docs(doc("Trip", { body: "To the sea." })));
    assert.match(said.text, /^SUGGESTED, NOT SAVED/);
    const [ask] = await t.asks("suggested"); assert.match(ask.title, /Trip \(\d{4}/);
    if (chat) assert.match((await t.other.use("update_doc", set(`suggestion:${ask.id}`, "status", "accepted"))).text, /^Accepted/); else await t.yes(ask.id);
    const [made] = t.found("trip-"); assert.match(t.hub.text(made) ?? "", /To the sea/); assert.ok(t.hub.text(made).includes(/Trip \([^)]*\)/.exec(ask.title)[0]));
    assert.match(t.hub.text("concept/trip.md"), /Work trip/);
  }
});

test("the same for a rename that an agent suggests", async () => {
  const t = await three({ ...HOME_WRITE, "concept/trip.md": note({ title: "Trip", area: "work", body: "Work trip." }) });
  assert.match((await t.agent.use("update_doc", edit("Soil", { op: "rename", title: "Trip" }))).text, /^SUGGESTED, NOT SAVED/);
  await t.yes((await t.asks("suggested"))[0].id);
  const [made] = t.found("trip-"); assert.match(t.hub.text(made) ?? "", /title: Trip \(\d{4}[\s\S]*Clay/); assert.equal(t.hub.text("concept/soil.md"), undefined);
});

test("links to an agent's document that gets another name go along with it in the same save", async () => {
  const t = await three({ ...HOME_WRITE, "concept/trip.md": note({ title: "Trip", area: "health", body: "Clinic." }) }), own = { area: "agent-researcher" };
  const r = await t.agent.use("create_doc", docs(doc("Trip", own), doc("Packing list", { ...own, body: "For the [Trip](/concept/trip.md).", relates_to: [{ path: "/concept/trip.md", note: "what to pack for it" }] })));
  assert.match(r.text, /^Saved 2 new documents/);
  const [made] = t.found("trip-"), list = t.hub.text("concept/packing-list.md");
  assert.ok(list.includes(`path: /${made}`), list); assert.ok(list.includes(`(/${made})`), list); assert.ok(!list.includes("/concept/trip.md"));
});

test("after a pause, the later parts of an agent's text find it under the name it got", async () => {
  const t = await three({ ...HOME_WRITE, "concept/trip.md": note({ title: "Trip", area: "health", body: "Clinic." }) });
  t.day.over = true;
  await t.agent.use("create_doc", docs(doc("Trip", { area: "agent-researcher", status: "unfinished", body: "Part one." })));
  await t.agent.use("update_doc", add("Trip", "Part two."));
  await t.agent.use("update_doc", edit("/concept/trip.md", { op: "append", text: "Part three." }, { op: "set", field: "status", value: "stable" }));
  await t.night();
  const [made] = t.found("trip-"); assert.match(t.hub.text(made), /status: stable[\s\S]*Part one\.[\s\S]*Part two\.[\s\S]*Part three\./);
  assert.equal(await t.rows(), "3 done"); assert.deepEqual(await t.findings(), []); assert.ok(!/Part/.test(t.hub.text("concept/trip.md")));
});

test("an agent whose accepted suggestion could not be saved does not hear why, and the owner does", async () => {
  const t = await three({ ...HOME_WRITE, "concept/shed.md": note({ title: "Shed", body: "Old." }) });
  const args = add("Shed", "New roof.");
  await t.agent.use("update_doc", args); const [ask] = await t.asks("suggested");
  await t.db.prepare("UPDATE asks SET state = 'failed', result = 'The name is used by \"Secret merger\" (/concept/secret-merger.md).' WHERE id = ?").bind(ask.id).run();
  const r = await t.agent.use("update_doc", args);
  assert.ok(r.error); assert.ok(!/merger/i.test(r.text), r.text); assert.match(r.text, /The person said yes, but it could not be saved[\s\S]*The reason is on their 2mem page/);
  assert.match((await t.page(`/approve/${ask.id}`)).text, /Secret merger/);
});

// --- Other findings ---

test("after a pause, an agent's document with a taken name is one suggestion, and its later parts say what they wait for", async () => {
  const t = await three({ ...HOME_WRITE, "concept/trip.md": note({ title: "Trip", body: "Old trip." }) });
  t.day.over = true;
  await t.agent.use("create_doc", docs(doc("Trip", { status: "unfinished" }))); await t.agent.use("update_doc", add("Trip", "Part two."));
  await t.night(12);
  assert.equal(await t.rows(), "1 asked, 1 suggested, 1 unsaved"); assert.deepEqual(t.found("trip"), ["concept/trip.md"]); assert.ok(!/Part two/.test(t.hub.text("concept/trip.md")));
  const told = (await t.findings()).map((i) => i.text).join("\n");
  assert.ok(!/three times|Saved under another name/.test(told), told); assert.match(told, /This belongs to the new document "Trip \([^"]*", which waits for your yes/);
});

test("a later part finds the document when the owner said yes before its turn", async () => {
  const t = await three(HOME_WRITE);
  t.day.over = true;
  await t.agent.use("create_doc", docs(doc("Trip", { status: "unfinished", body: "Part one." }))); await t.agent.use("update_doc", add("Trip", "Part two."));
  t.day.over = false;
  for (let m = 0; m < 9 && !(await t.asks("suggested")).length; m++) await t.tick(m);
  await t.yes((await t.asks("suggested"))[0].id); assert.match(t.hub.text("concept/trip.md"), /Part one/);
  await t.night();
  assert.deepEqual((await t.asks("suggested")).map((a) => a.title), ['Change "Trip"']);
});

test("the message about a question after a pause is as closed as its document, and goes when the question is answered or too old", async () => {
  const t = await three({ "concept/list.md": note({ title: "List", more: "locked: true\n", body: "x" }) });
  for (const end of ["answered", "old"]) {
    t.day.over = true; await t.mine.use("update_doc", add("List", `Line for ${end}.`)); await t.night();
    const [item] = await t.findings(); assert.match(item.text, /^Waits for your yes: "/); assert.ok(!item.closed);
    if (end === "answered") await t.yes((await t.asks("waiting"))[0].id); else await sweep(t.db, Math.floor(Date.now() / 1000) + 90000);
    assert.deepEqual(await t.findings(), [], end);
  }
});

test("a large part is asked about only when this save makes the text shorter, and a yes or a shorter version on GitHub counts from then on", async () => {
  const body = "A sentence about the garden. ".repeat(200), t = await three({ "concept/garden.md": note({ title: "Garden", body }) });
  await t.db.batch(refreshBaseline(t.db));
  t.hub.push({ "concept/garden.md": note({ title: "Garden", body: "Short now. ".repeat(80) }) });
  assert.match((await t.mine.use("update_doc", add("Garden", "One more line."))).text, /^Saved/);
  assert.match((await t.mine.use("update_doc", set("Garden", "tags", ["green"]))).text, /^Saved/);
  assert.match((await t.mine.use("update_doc", edit("Garden", { op: "replace", find: "\n\nOne more line.", with: "" }))).text, /^Saved/);
  // A large cut on the owner's yes, and then a small one.
  const rewrite = async (n) => t.mine.use("update_doc", edit("Garden", { op: "rewrite", text: "Tiny now. ".repeat(n), version: /Version (\w+)/.exec((await t.mine.use("read_doc", { doc: "Garden" })).text)[1] }));
  const cut = await rewrite(20);
  assert.match((await t.page(`/approve/${idIn(cut.text)}`)).text, /Garden/); await t.yes(idIn(cut.text)); assert.match(t.hub.text("concept/garden.md"), /Tiny now/);
  assert.match((await rewrite(19)).text, /^Saved/);
});

test("a type of the owner's own may have a field suggested_by", async () => {
  const t = await three({ "_meta/types/book.md": "---\ntype: book\ndescription: which books to read\nfields:\n  - {name: suggested_by, required: true, about: the friend who suggested it}\nstates: [to-read, read]\n---\n" });
  const r = await t.mine.use("create_doc", docs({ ...doc("Dune"), type: "book", fields: { suggested_by: "Ann" } }));
  assert.match(r.text, /^Saved/); assert.match(t.hub.text("book/dune.md"), /suggested_by: Ann/);
  assert.match((await t.mine.use("create_doc", docs({ ...doc("Buy"), type: "item", fields: { suggested_by: "Ann" } }))).text, /leave out "suggested_by"/);
});

test("a rename keeps the size that small cuts are compared with", async () => {
  const lines = Array.from({ length: 40 }, (_, i) => `Line ${i} with some words about the garden and the shed, number ${i}.`);
  const t = await three({ "concept/garden.md": note({ title: "Garden", body: lines.join("\n") }) });
  await t.db.batch(refreshBaseline(t.db));
  await t.mine.use("update_doc", edit("Garden", { op: "rename", title: "Yard" }));
  assert.deepEqual((await t.db.prepare("SELECT path FROM baseline WHERE path LIKE 'concept/%ard%'").all()).results.map((r) => r.path), ["concept/yard.md"]);
  let cut = 0;
  for (; cut < 36; cut += 4) if (!/^Saved/.test((await t.mine.use("update_doc", edit("Yard", ...lines.slice(cut, cut + 4).map((l) => ({ op: "replace", find: `${l}\n`, with: "" }))))).text)) break;
  assert.ok(cut <= 12, `${cut} of 40 lines were cut without a yes`);
});

test("an agent hears what happens with a grant, and with a task it suggests", async () => {
  const t = await three(HOME_WRITE), own = { area: "agent-researcher" };
  const made = await t.agent.use("create_doc", docs({ ...doc("Read home", own), type: "grant", fields: { agent: "researcher", access: "read", areas: ["home"] } }));
  assert.match(made.text, /does not count yet[\s\S]*That is a suggestion, which the person sees on their 2mem page/); assert.ok(!/gives you a link/.test(made.text), made.text);
  assert.match((await t.agent.use("update_doc", set("Read home", "status", "given"))).text, /^SUGGESTED, NOT SAVED/);
  const task = await t.agent.use("create_doc", docs({ ...doc("Paint"), type: "item" }));
  assert.match(t.hub.text("item/paint.md"), /status: suggested/); assert.match(task.text, /"Paint" is only suggested\. Do not work on it until the person agrees/);
});

test("the message about files 2mem cannot use gets the new number when some were put right, and is not new", async () => {
  const t = await three(), files = async () => (await t.findings()).filter((i) => i.key.startsWith("files"));
  t.hub.push({ "loose/a.md": "a", "loose/b.md": "b", "loose/c.md": "c" }); await t.mine.use("find_docs");
  const [first] = await files(), { told } = JSON.parse(await t.meta("findings")); assert.match(first.text, /\b3\b/);
  t.hub.push({ "loose/a.md": null }); await t.mine.use("find_docs");
  const now = await files(); assert.equal(now.length, 1); assert.match(now[0].text, /\b2\b/); assert.equal(now[0].key, first.key); assert.ok(JSON.parse(await t.meta("findings")).told >= told);
});
