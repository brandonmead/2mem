// Upkeep: what 2mem suggests, what it leaves alone, and that a yes changes exactly what it said and loses nothing.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { refuseAll } from "../src/agents.js";
import { answerLinks, suggest } from "../src/hints.js";
import { learn } from "../src/meaning.js";
import { parse } from "../src/note.js";
import { chapters, joinDocs } from "../src/reshape.js";
import { answerAsk } from "../src/save.js";
import { callTool } from "../src/tools.js";
import { forgetAsked, openIdeas, upkeep, upkeepIsDue } from "../src/upkeep.js";
import { SETTINGS, note, service } from "./fakes.js";

/** A stand-in for the model: texts about the same theme get the same numbers, and all others have nothing in common. */
const numbers = (text, length) => { const h = Array.from({ length: Math.ceil(length / 32) }, (_, i) => createHash("sha256").update(`${i} ${text}`).digest()); return Array.from({ length }, (_, i) => h[i >> 5][i & 31] - 127.5); };
const ai = { async run(_, { input, dimensions }) {
  return { data: input.map((t, index) => ({ index, embedding: numbers(/\b(compost|boiler|clinic|vault)/i.exec(t)?.[1].toLowerCase() ?? t, dimensions) })) };
} };
const SURE = "Drain it in March, bleed every radiator twice, check the pressure gauge, write the date on the sticker, and call Mr Falk when the red lamp stays on";
const chapter = (name) => `## ${name}\n\n${`A long line about ${name.toLowerCase()} that goes on for a while.\n`.repeat(300)}`;
const filler = Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`record/day-${i}.md`, note({ type: "record", title: `Day ${i}`, area: "work", body: `Number ${i} was a quiet one.` })]));
const FILES = {
  ...filler,
  "concept/compost.md": note({ title: "Compost", body: "Compost needs air.\n\n## When\n\nTurn it each month.", more: "tags:\n  - soil\n" }),
  "concept/mulch.md": note({ title: "Mulch", description: "On top of compost.", body: "# Mulch\n\nMulch keeps compost damp. See [Compost](compost.md)." }),
  "concept/leaves.md": note({ title: "Leaves", body: "Leaves make good compost. They rot from the outside in.\n\n```\n## not a heading\n```", more: "aliases:\n  - Leaf heap\n" }),
  "decision/beds.md": note({ type: "decision", title: "Beds", body: "We use [mulch](../concept/mulch.md) and [leaves](/concept/leaves.md#top).", more: "relates_to:\n  - path: /concept/mulch.md\n    note: used here\n  - path: /concept/leaves.md\n    note: also\n" }),
  "reference/boiler.md": note({ type: "reference", title: "Boiler", area: "work", body: `The boiler. ${SURE}.` }),
  "reference/boiler-care.md": note({ type: "reference", title: "Boiler care", area: "work", body: `About the boiler. ${SURE}!` }),
  ...Object.fromEntries(["One", "Two", "Three"].map((n) => [`concept/clinic-${n.toLowerCase()}.md`, note({ title: `Clinic ${n}`, area: "health", status: "draft", body: `The clinic said ${n}.`, more: "tags:\n  - clinics\n" })])),
  ...Object.fromEntries(["One", "Two", "Three"].map((n) => [`concept/vault-${n.toLowerCase()}.md`, note({ title: `Vault ${n}`, body: `The vault has ${n}.`, more: "locked: true\n" })])),
  "concept/soup.md": note({ title: "Soup", body: "Leek.", more: "tags:\n  - recipe\n" }), "concept/stew.md": note({ title: "Stew", body: "Carrot.", more: "tags:\n  - recipe\n" }),
  "concept/cake.md": note({ title: "Cake", body: "Flour.", more: "tags:\n  - recipes\n" }),
  "decision/porch.md": note({ type: "decision", title: "Porch", status: "draft", body: "Paint it blue." }),
  "decision/old-car.md": note({ type: "decision", title: "Old car", body: "Keep it.", more: "relates_to:\n  - path: /decision/new-car.md\n    note: replaced by this\n" }),
  "decision/new-car.md": note({ type: "decision", title: "New car", body: "Sell it." }),
  "reference/house-book.md": note({ type: "reference", title: "House book", body: `Everything.\n\n${["Roof", "Walls", "Pipes"].map(chapter).join("\n")}\n## Short\n\nOne line.` }),
};

async function setup(files = FILES) {
  const sv = await service(files), own = { app: null, ai };
  const call = async (name, args = {}, over) => (await callTool(await sv.session({ ai, ...over }), name, args)).text;
  const study = async () => { while (await learn(await sv.session(own))); };
  const run = async (days = 0) => {
    if (days) await sv.db.prepare("UPDATE meta SET v = json_set(v, '$.last', (v ->> '$.last') - ?) WHERE k = 'upkeep'").bind(days * 86400).run();
    let visits = 0;
    while (upkeepIsDue((await sv.session()).meta)) { assert.ok(++visits < 100, "it comes to an end"); await upkeep(await sv.session(own)); }
    return visits;
  };
  const all = async () => (await sv.db.prepare("SELECT id, kind, print, title, detail, strict, state FROM asks WHERE app = 'upkeep' ORDER BY print").all()).results;
  const open = async () => (await all()).filter((a) => a.state === "suggested");
  const one = async (kind) => (await open()).find((a) => a.print.startsWith(`${kind} `));
  const answer = async (id, yes, open = true) => answerAsk(await sv.session({ app: { id: "upkeep", name: "2mem" }, open }), id, yes);
  for (let i = 0; i < 4; i++) await call("find_docs"); // a larger library is read in several steps
  await study();
  return { sv, call, study, run, all, open, one, answer };
}

test("it finds what can be tidied, says it once, and changes nothing by itself", async () => {
  const t = await setup(), before = t.sv.hub.commits.length;
  assert.ok(await t.run() > 5);
  const found = await t.open(), of = (kind) => found.filter((a) => a.print.startsWith(`${kind} `)).map((a) => a.title);
  assert.deepEqual(of("tag"), ['Use one tag, "recipe", instead of also "recipes"']);
  assert.deepEqual(of("draft"), ['Mark an old draft as stable: "Porch"']);
  assert.deepEqual(of("replaced"), ['Mark "Old car" as deprecated']);
  assert.deepEqual(of("split"), ['Split "House book" into 4 documents']);
  assert.deepEqual(of("double"), ['"Boiler care" and "Boiler" say nearly the same']);
  assert.deepEqual(of("about"), ['Write a new description for "House book"'], "it says nothing about a roof, walls or pipes");
  assert.deepEqual(of("join"), ['Put 3 short documents together in "Leaves"']);
  assert.equal(t.sv.hub.commits.length, before, "no document was changed");
  assert.ok(!/clinic|vault/i.test(JSON.stringify(found)), "nothing confidential, and nothing locked");
  assert.deepEqual((await openIdeas(t.sv.db)).filter((a) => a.strict).map((a) => a.kind).sort(), ["join", "split"], "large ones are for the owner's page");

  assert.ok(!(await t.call("find_docs", {}, { app: { id: "a2", name: "R", agent: "r" } })).includes("tidying up"), "an agent does not hear it");
  assert.match(await t.call("find_docs"), /Tell the person, after you have answered them: 2mem has \d+ suggestions for tidying up/);
  assert.ok(!(await t.call("find_docs")).includes("tidying up"));
  assert.match(await t.call("find_docs", { type: "suggestion" }), /suggestion:[\w-]+ from 2mem[\s\S]*2mem cannot do this one/);
  assert.equal(await t.run(), 0, "not again before the week is over");
  await t.run(8);
  assert.equal((await t.open()).length, found.length, "and then the same is not suggested twice");
});

test("documents put together keep every sentence, every name and every link", async () => {
  const t = await setup();
  await t.run();
  const { id } = await t.one("join");
  assert.match((await t.answer(id, true)).text, /Done\. \/concept\/leaves\.md now also holds: Mulch, Compost/);
  const { hub } = t.sv, text = hub.text("concept/leaves.md"), n = parse("concept/leaves.md", text);
  for (const line of ["Compost needs air.", "Turn it each month.", "Mulch keeps compost damp.", "Leaves make good compost.", "## not a heading", "About Compost.", "On top of compost."]) assert.ok(text.includes(line), line);
  assert.ok(!text.includes("### not a heading"), "code stays as it is");
  assert.match(text, /\n## Mulch\n[\s\S]*\n## Compost\n[\s\S]*\n### When\n/);
  assert.ok(!text.includes("# Mulch\n\n# Mulch") && text.match(/# Mulch\n/g).length === 1, "its title is there once");
  assert.deepEqual(n.fields.aliases.sort(), ["Compost", "Leaf heap", "Mulch"]);
  assert.deepEqual(n.fields.tags, ["soil"]);
  assert.equal(hub.text("concept/compost.md"), undefined); assert.equal(hub.text("concept/mulch.md"), undefined);
  assert.match(hub.now.message, /By 2mem, as the owner wants/);
  // Links lead to the joined document, and one document is not listed twice.
  const beds = hub.text("decision/beds.md");
  assert.ok(!/mulch\.md/.test(beds) && beds.match(/path: \/concept\/leaves\.md/g).length === 1, beds);
  assert.ok(!/compost\.md|mulch\.md/.test(text));
  assert.match(await t.call("read_doc", { doc: "Mulch" }), /Leaves/);
  assert.ok(!/does not exist|broken/i.test(await t.call("find_docs", { problems: true })), "no link leads nowhere");
});

test("a long document that is split keeps every line, and the parts and the rest link to each other", async () => {
  const t = await setup();
  await t.run();
  const { hub } = t.sv, was = parse("x.md", hub.text("reference/house-book.md")).body, before = new Set(hub.now.files.keys());
  assert.equal(chapters(was).length, 3);
  assert.equal((await t.answer((await t.one("split")).id, true)).state, "done");
  const parts = [...hub.now.files.keys()].filter((p) => !before.has(p));
  assert.equal(parts.length, 3);
  const left = parse("x.md", hub.text("reference/house-book.md")).body, now = [left, ...parts.map((p) => parse(p, hub.text(p)).body)].join("\n");
  const count = (text) => Object.fromEntries([...Map.groupBy(text.split("\n").filter(Boolean), (l) => l)].map(([l, all]) => [l, all.length]));
  const after = count(now);
  for (const [l, n] of Object.entries(count(was))) assert.ok(after[l] >= n, l);
  for (const p of parts) { assert.ok(left.includes(`(/${p})`), p); assert.match(hub.text(p), /path: \/reference\/house-book\.md/); }
  assert.ok(left.includes("One line."), "a short section stays");
});

test("a no counts for good, also when the group changes a little, and a changed document is looked at again", async () => {
  const t = await setup();
  await t.run();
  for (const kind of ["join", "tag", "draft", "double"]) await t.answer((await t.one(kind)).id, false);
  const made = (title, body) => t.call("create_doc", { docs: [{ type: "concept", title, description: `About ${title}`, area: "home", body }] });
  assert.match(await made("Worms", "Worms love compost."), /^Saved/);
  await t.study(); await t.run(8);
  for (const kind of ["join", "tag", "draft", "double"]) assert.equal(await t.one(kind), undefined, kind);
  assert.ok(await t.one("replaced"));
  assert.match(await t.call("update_doc", { changes: [{ doc: "Old car", edits: [{ op: "set", field: "status", value: "deprecated" }] }] }), /^Saved/);
  await t.study(); await t.run(8);
  assert.equal(await t.one("replaced"), undefined, "what was done meanwhile is no longer suggested");
});

test("a no still counts after an older version of 2mem has deleted the suggestions", async () => {
  const t = await setup();
  await t.run();
  const kinds = ["join", "tag", "draft", "double"], ids = [];
  for (const kind of kinds) ids.push((await t.one(kind)).id);
  await t.answer(ids[0], false); await t.answer(ids[1], false);
  await refuseAll(t.sv.db, ids.slice(2));
  await t.sv.db.prepare("DELETE FROM asks").run();
  // One more that belongs with those: the group is not the same any more, and the answer still is.
  await t.call("create_doc", { docs: [{ type: "concept", title: "Worms", description: "About Worms", area: "home", body: "Worms love compost." }] });
  await t.sv.db.prepare("UPDATE meanings SET compared = ''").run();
  await t.study(); await t.run(8);
  for (const kind of kinds) assert.equal(await t.one(kind), undefined, kind);
  assert.ok(await t.one("replaced"), "what was not refused is suggested again");
});

test("small changes can be answered in the chat, large ones cannot, and one that no longer fits changes nothing", async () => {
  const t = await setup();
  await t.run();
  const say = (id, value) => t.call("update_doc", { changes: [{ doc: `suggestion:${id}`, edits: [{ op: "set", field: "status", value }] }] });
  assert.match(await say((await t.one("tag")).id, "accepted"), /^Accepted/);
  assert.deepEqual(parse("concept/cake.md", t.sv.hub.text("concept/cake.md")).fields.tags, ["recipe"]);
  const join = await t.one("join"), commits = t.sv.hub.commits.length;
  assert.ok(!/^Accepted/.test(await say(join.id, "accepted")));
  assert.equal(t.sv.hub.commits.length, commits);
  t.sv.hub.push({ "concept/mulch.md": note({ title: "Mulch", body: "Written anew." }) });
  assert.notEqual((await t.answer(join.id, true)).state, "done", "the owner said yes to another text");
  assert.ok(t.sv.hub.text("concept/mulch.md").includes("Written anew."));
});

test("searches show which name is missing, what has no answer, and what only gets in the way", async () => {
  const t = await setup({ ...FILES, "concept/ancient.md": note({ title: "Ancient", status: "deprecated", body: "Gone." }) });
  // Written down by the tools themselves: what was asked, and what was opened after it.
  await t.call("find_docs", { query: "leek" }); await t.call("read_doc", { doc: "/concept/soup.md" });
  const row = await t.sv.db.prepare("SELECT words, opened, good FROM asked").first();
  assert.deepEqual({ ...row }, { words: "leek", opened: "concept/soup.md", good: 1 });
  await t.call("find_docs", { query: "secret" }, { open: true }); await t.call("find_docs", { query: "alone" }, { app: { id: "a2", name: "R", agent: "r" } });
  assert.equal((await t.sv.db.prepare("SELECT count(*) AS n FROM asked").first()).n, 1, "not while confidential documents are open, and not from an agent");

  let at = Date.now() - 5e6;
  const asked = async (n, query, found, good, opened = "") => { for (let i = 0; i < n; i++) await t.sv.db.prepare("INSERT INTO asked VALUES (?, 'a1', ?, ?, ?, ?, ?)").bind(at++, query, query, JSON.stringify(found), good, opened).run(); };
  await asked(3, "winter plan", ["concept/soup.md", "concept/ancient.md", "concept/stew.md"], 1, "concept/stew.md");
  await asked(2, "twice only", ["concept/soup.md", "concept/soup.md", "concept/cake.md"], 1, "concept/cake.md");
  await asked(3, "wifi password", [], 0);
  await asked(15, "news", ["concept/soup.md", "concept/ancient.md", "concept/day.md", "decision/porch.md"], 1, "concept/soup.md");
  await t.run();
  const found = Object.fromEntries((await t.open()).map((a) => [a.print.split(" ")[0], a.title]));
  assert.equal(found.name, 'Also call "Stew" "winter plan"');
  assert.equal(found.missing, 'Save an answer to "wifi password"');
  assert.equal(found.old, 'Leave an old document out of searches: "Ancient"');
  assert.equal(found.unused, 'Give "Porch" a lower search priority');
  assert.ok(!JSON.stringify(await t.open()).includes("twice only"));
  assert.equal((await t.answer((await t.one("name")).id, true)).state, "done");
  assert.match(await t.call("find_docs", { query: "winter plan" }), /its name is what was asked for/);

  t.sv.hub.push({ "_meta/settings.md": `${SETTINGS}\n## Upkeep\n\n- off\n- learn from searches: off\n` });
  await t.call("find_docs");
  const { meta } = await t.sv.session();
  assert.equal(upkeepIsDue(meta, 9e9), false);
  await t.call("find_docs", { query: "leek" }); await forgetAsked(t.sv.db, meta).run();
  assert.equal((await t.sv.db.prepare("SELECT count(*) AS n FROM asked").first()).n, 0, "switched off, nothing is kept");
});

test("several possible links are made from the owner's page, and by exact title unless that is switched off", async () => {
  const t = await setup({ ...FILES, "_meta/settings.md": `${SETTINGS}\n## Upkeep\n\n- link exact titles: off\n` }), look = async () => { while ((await t.sv.session()).meta.suggest) await suggest(await t.sv.session({ ai, app: null })); };
  const made = (title, body) => t.call("create_doc", { docs: [{ type: "concept", title, description: `About ${title}`, area: "home", body }] });
  await made("Party", "Bring the House book, and see Old car."); await t.study(); await look();
  const links = async () => (await t.sv.db.prepare("SELECT src, dst, open FROM possible WHERE src = 'concept/party.md' AND why = 'mentions' ORDER BY dst").all()).results.map((r) => `${r.dst} ${r.open}`);
  assert.deepEqual(await links(), ["decision/old-car.md 1", "reference/house-book.md 1"]);
  await answerLinks(await t.sv.session(), [["concept/party.md", "decision/old-car.md"], ["concept/party.md", "concept/nothing.md"]], true);
  const waiting = (await t.all()).filter((a) => a.state === "accepted");
  assert.equal(waiting.length, 1);
  assert.equal((await t.answer(waiting[0].id, true, false)).state, "done");
  assert.match(t.sv.hub.text("concept/party.md"), /path: \/decision\/old-car\.md, note: named in the text/);
  assert.deepEqual(await links(), ["decision/old-car.md 0", "reference/house-book.md 1"]);

  t.sv.hub.push({ "_meta/settings.md": SETTINGS });
  await made("Trip", "Pack for the New car."); await t.study(); await look();
  assert.deepEqual((await t.sv.db.prepare("SELECT src, dst, open FROM possible WHERE src = 'concept/trip.md'").all()).results.map((r) => `${r.dst} ${r.open}`), ["decision/new-car.md 2"], "2 is one that 2mem makes by itself");
});

test("a suggestion about several documents names each of them below its title, which can be cut off", async () => {
  const t = await setup({ ...FILES, ...Object.fromEntries([1, 2, 3].map((n) => [`decision/shed-${n}.md`, note({ type: "decision", title: `Shed ${n}`, status: "draft", body: `Shed ${n} is blue.` })])) });
  await t.run();
  assert.match((await t.one("draft")).detail, /The documents: \/decision\/porch\.md, \/decision\/shed-1\.md, \/decision\/shed-2\.md, \/decision\/shed-3\.md\.$/);
});

test("documents that say where they come from, and drafts, are not put together", async () => {
  const sourced = { ...FILES, "concept/compost.md": note({ title: "Compost", body: "Compost needs air.", more: "sources:\n  - Garden book, page 4\n" }) };
  const t = await setup(sourced);
  await t.run();
  assert.equal(await t.one("join"), undefined, "the source would be lost");
  const drafts = await setup({ ...FILES, "concept/mulch.md": note({ title: "Mulch", status: "draft", body: "Mulch keeps compost damp." }) });
  await drafts.run();
  assert.equal(await drafts.one("join"), undefined, "a draft stays by itself");
  // And a join asked for anyway changes nothing, and says why.
  await assert.rejects(joinDocs(await t.sv.session({ app: { id: "upkeep", name: "2mem" }, open: true }), { into: "concept/leaves.md", docs: ["concept/compost.md", "concept/mulch.md"] }, true),
    /Nothing was changed\. These documents are better kept apart: "Compost" says where it comes from \(sources\), and that would be lost/);
  assert.ok(t.sv.hub.text("concept/compost.md"));
});

test("a step that is cut off again and again is left out, and a small library is left alone", async () => {
  const t = await setup();
  await t.sv.db.prepare("INSERT INTO meta VALUES ('upkeep', ?)").bind(JSON.stringify({ run: { step: 2, n: 0, tries: 3 } })).run();
  await upkeep(await t.sv.session({ app: null, ai }));
  assert.equal(JSON.parse((await t.sv.session()).meta.upkeep).run.step, 3);
  const few = await setup({ "decision/porch.md": FILES["decision/porch.md"] });
  assert.equal(await few.run(), 1); assert.equal((await few.all()).length, 0);
});
