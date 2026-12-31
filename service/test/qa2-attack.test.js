// Fixes for what a fresh tester found in the fixes of the second round: settings written in other ways, documents that were
// joined, names in the list of what happened, and bringing back.
import assert from "node:assert/strict";
import test from "node:test";
import { fileEvents, happened } from "../src/events.js";
import { areaOfLine, parseSettings } from "../src/note.js";
import { joinDocs } from "../src/reshape.js";
import { misunderstood } from "../src/settings.js";
import { setField } from "../src/yaml.js";
import { SETTINGS, note } from "./fakes.js";
import { setup } from "./setup.js";

const ON = `${SETTINGS}\n## Ledger\n\n- on\n`;
const grant = (title, more) => note({ type: "grant", title, status: "given", more });
const edit = (doc, ...edits) => ({ changes: [{ doc, edits }] });
const set = (doc, field, value) => edit(doc, { op: "set", field, value });
const doc = (title, more = {}) => ({ type: "concept", title, description: `About ${title}.`, body: `Text of ${title}.`, area: "home", ...more });
const HOME_WRITE = { "grant/home.md": grant("Home", "agent: researcher\naccess: write\nareas:\n  - home\n") };
const EVENTS_TOO = { "grant/home.md": grant("Home", "agent: researcher\naccess: write\ntypes:\n  - concept\n  - event\n") };
const idIn = (text) => /approve\/([\w-]+)/.exec(text)[1];

async function three(files = {}) {
  const t = await setup({ "_meta/settings.md": ON, "concept/soil.md": note({ title: "Soil", body: "Clay." }), ...files });
  const mine = await t.connect("Claude"), other = await t.connect("Gemini"), agent = await t.connect("Robot");
  await mine.use("find_docs");
  await t.page("/apps", { id: agent.id, do: "agent", name: "Researcher", sure: "yes" });
  await t.page("/apps", { id: mine.id, do: "confidential-on" });
  const x = { ...t, mine, other, agent, yes: (id) => t.page(`/approve/${id}`, { answer: "yes" }),
    openFor: (who) => t.db.prepare("UPDATE apps SET confidential = 1, open_until = unixepoch() + 3600 WHERE id = ?").bind(who.id).run(),
    remove: async (name) => { const r = await mine.use("delete_doc", { doc: name }); assert.match((await x.yes(idIn(r.text))).text, /Done/); },
    save: async (change, sure) => { const version = /name="version" value="([^"]*)"/.exec((await t.page("/settings")).text)[1]; return t.page("/settings", { text: change(t.hub.text("_meta/settings.md")), version, ...(sure && { sure: "yes" }) }); } };
  return x;
}

test("settings with the line endings of Windows, or with characters nobody sees, say the same", async () => {
  const text = "# Settings\n\n## Areas\n\n- home: house\n- health (confidential): medical\n- money (confidential)\n\n## Ledger\n\n- on\n";
  assert.deepEqual(parseSettings(text.replace(/\n/g, "\r\n")), parseSettings(text));
  assert.equal(parseSettings("## Areas\n\n- health (con\u00adfidential\u200b): x\n").areas[0].confidential, true);
  const t = await setup({ "_meta/settings.md": text.replace(/\n/g, "\r\n"), "concept/pills.md": note({ title: "Pills", area: "health", body: "Zebra." }), "concept/bank.md": note({ title: "Bank", area: "money", body: "Zebra." }) }), ai = await t.connect("Claude");
  assert.ok(!/pills|bank/i.test((await ai.use("find_docs", { query: "zebra" })).text));
  for (const d of ["Pills", "Bank"]) assert.match((await ai.use("read_doc", { doc: d })).text, /confidential/);
});

test("the word confidential closes the area it stands with, however the line is written", () => {
  for (const line of ["- health (confidential) - medical", "- health - confidential: medical", "- health - confidential", "- health, confidential: medical", "- health confidential: medical", "- confidential health: medical", "- (confidential) health: medical",
    "- health / confidential", "- health {confidential}: x", "- health <confidential>", "- health （confidential）: x", "- health (strictly confidential): x", "- health (confidential) (medical): x", "- **health (confidential)**: x", "- *health* (*confidential*)",
    "- \"health\" (confidential)", "‣ health (confidential)", "· health (confidential): x", "- health: confidential", "- health: (confidential) medical"]) {
    const a = areaOfLine(line);
    assert.deepEqual([a?.name, a?.confidential], ["health", true], line);
  }
  assert.equal(areaOfLine("- health (confidential) - medical").about, "medical"); assert.equal(areaOfLine("- health (confidential): medical").about, "medical");
  assert.deepEqual(areaOfLine("- confidential: things"), { name: "confidential", about: "things", confidential: false });
  for (const line of ["- health: medical", "- health (medical): x", "- my health"]) assert.equal(areaOfLine(line).confidential, false, line);
});

test("a line of the areas that would not count is refused with the line to write, and an honest description is not", () => {
  const says = (line) => misunderstood(`## Areas\n\n- home: house\n${line}\n`).join(" ");
  for (const line of ["1. health (confidential)", "1) health (confidential)", "2. **health** (confidential)"]) assert.match(says(line), /Write it like this: "- health \(confidential\)"/, line);
  assert.match(says("- health: medical\n  (confidential)"), /on the same line/);
  for (const line of ["- work: my job, nothing confidential", "- work: not confidential at all", "- **work**: not confidential", "- work: no longer confidential"]) assert.equal(says(line), "", line);
  assert.match(says("- work: confidential papers go in health"), /leave that word out/);
});

test("an area with documents that is gone from the list is named when the settings are saved", async () => {
  const t = await three({ "concept/job.md": note({ title: "Job", area: "work" }) });
  const r = await t.save((s) => s.replace(/^- work.*$/m, "- wrok: job"));
  assert.match(r.text, /Not in your list any more: work \(1 document\)/); assert.match(r.text, /can still read/);
});

test("the old text of a document that was put into another one is closed when that one is", async () => {
  for (const how of ["field", "area"]) {
    const area = how === "area" ? "work" : "home", t = await three({ ...HOME_WRITE, "concept/a.md": note({ title: "Aster", area, body: "Text a." }), "concept/b.md": note({ title: "Zorbax", body: "Zebra text." }) }), version = t.hub.now.oid;
    const join = async (yes) => joinDocs(await t.session({ app: { id: t.mine.id, name: "Claude" } }), { into: "concept/a.md", docs: ["concept/b.md"] }, yes);
    await join().catch((e) => join(e.shas));
    assert.match((await t.other.use("read_doc", { doc: "/concept/b.md" })).text, /was put into \/concept\/a\.md/);
    assert.match((await t.mine.use("delete_doc", { doc: "/concept/b.md" })).text, /Nothing was deleted/); assert.ok(t.hub.text("concept/a.md"));
    if (how === "area") assert.match((await t.save((s) => s.replace("- work", "- work (confidential)"))).text, /settings are saved/); else await t.mine.use("update_doc", set("Aster", "confidential", true));
    for (const who of [t.other, t.agent]) for (const more of [{ version }, { show: "history" }, {}]) {
      const r = await who.use("read_doc", { doc: "/concept/b.md", ...more });
      assert.ok(r.error, `${how}: ${r.text}`); assert.ok(!/Zebra|concept\/a\.md|Aster/.test(r.text), r.text);
    }
  }
});

test("what was written down about a document is said without its name once it is confidential, in the list and in the files", async () => {
  const t = await three({ ...EVENTS_TOO, "concept/diagnosis.md": note({ title: "Diagnosis", body: "x" }) }), noon = Date.UTC(2026, 11, 10, 12);
  await t.db.prepare("DELETE FROM events").run();
  for (const [i, e] of [{ who: "Claude", what: "saved", title: "Update concept/diagnosis.md", why: "Asked" }, { who: "Claude", what: "saved", title: "Soil", why: "About the Diagnosis" }, { who: "Claude", what: "saved", title: "Soil", why: "Prediagnosis" }].entries()) await happened(t.db, e, noon + i * 1000);
  assert.equal(await fileEvents(await t.session({ app: undefined })), true);
  const path = "_meta/events/2026-12-10.md";
  assert.match(t.hub.text(path), /diagnosis\.md/);
  assert.match((await t.other.use("find_docs", { type: "event", query: "diagnosis" })).text, /concept\/diagnosis\.md/);
  await t.mine.use("update_doc", set("Diagnosis", "confidential", true));
  const list = (await t.other.use("find_docs", { type: "event" })).text, file = (await t.other.use("read_doc", { doc: `/${path}` })).text;
  for (const text of [list, file]) { assert.ok(!/diagnosis\.md|the Diagnosis/.test(text), text); assert.equal(text.match(/something confidential/g).length >= 2, true); assert.match(text, /Prediagnosis/); }
  assert.ok(!/something confidential|diagnosis\.md/.test((await t.other.use("find_docs", { type: "event", query: "diagnosis" })).text));
  await t.openFor(t.mine);
  assert.match((await t.mine.use("find_docs", { type: "event", query: "diagnosis" })).text, /concept\/diagnosis\.md/);
});

test("an agent cannot find out from its own events whether a name it guesses is there", async () => {
  const t = await three({ ...EVENTS_TOO, "concept/pills.md": note({ title: "Pills", area: "health" }) });
  await t.agent.use("read_doc", { doc: "Pills" }); await t.agent.use("read_doc", { doc: "Nothing here" });
  const list = (await t.agent.use("find_docs", { type: "event", status: "refused" })).text;
  assert.match(list, /read_doc Pills/); assert.match(list, /read_doc Nothing here/); assert.ok(!/something confidential/.test(list));
  await t.db.prepare("UPDATE events SET id = id - 2 * 86400000").run();
  while (await fileEvents(await t.session({ app: undefined })));
  const path = [...t.hub.now.files.keys()].find((f) => f.startsWith("_meta/events/")), file = (await t.agent.use("read_doc", { doc: `/${path}` })).text;
  assert.equal(file.match(/Researcher, refused: something of your own/g)?.length, 2, file); assert.ok(!/Pills|Nothing here/.test(file));
});

test("the question about bringing back an earlier version shows the text that goes away", async () => {
  const t = await three({ "concept/plan.md": note({ title: "Plan", body: "Text one." }), ...HOME_WRITE }), version = t.hub.now.oid;
  await t.mine.use("update_doc", edit("Plan", { op: "replace", find: "Text one.", with: "Words of today." }));
  assert.match((await t.agent.use("update_doc", edit("Plan", { op: "restore", version }))).text, /^SUGGESTED/);
  const ask = await t.db.prepare("SELECT id FROM asks WHERE state = 'suggested'").first(), page = (await t.page(`/approve/${ask.id}`)).text;
  assert.match(page, /Text one\./); assert.match(page, /which goes away[\s\S]*Words of today\./);
});

test("an agent brings back a document with a link to one it may not see, and is not told that it is there", async () => {
  const t = await three({ ...HOME_WRITE, "concept/two.md": note({ title: "Two", body: "x", more: "relates_to:\n  - {path: /concept/hidden.md, note: why}\n" }), "concept/hidden.md": note({ title: "Hidden", area: "work" }) }), version = t.hub.now.oid;
  await t.mine.use("update_doc", edit("Two", { op: "remove", field: "relates_to", value: "/concept/hidden.md" }, { op: "append", text: "More." }));
  const r = await t.agent.use("update_doc", edit("Two", { op: "restore", version }));
  assert.match(r.text, /^SUGGESTED/, r.text);
  const id = (await t.db.prepare("SELECT id FROM asks WHERE state = 'suggested'").first()).id;
  assert.ok(!/hidden/i.test(r.text));
  // With the owner's yes it is the owner's save, so the link is there as it was.
  await t.yes(id); assert.ok(!/More\./.test(t.hub.text("concept/two.md")));
});

test("a header that was broken by hand is put right by a restore, without opening or unlocking anything", async () => {
  const broken = (text, more) => text.replace(/^title: (.*)$/m, `title: $1\ntitle: again\n${more}`);
  const t = await three({ "concept/plan.md": note({ title: "Plan", body: "Text." }), "concept/diary.md": note({ title: "Diary", body: "Text." }), "concept/pact.md": note({ title: "Pact", body: "Text." }) }), version = t.hub.now.oid;
  t.hub.push({ "concept/plan.md": broken(t.hub.text("concept/plan.md"), ""), "concept/diary.md": broken(t.hub.text("concept/diary.md"), "confidential: true\n"), "concept/pact.md": broken(t.hub.text("concept/pact.md"), "locked: true\n") });
  await t.openFor(t.mine);
  assert.match((await t.mine.use("update_doc", edit("/concept/plan.md", { op: "restore", version }))).text, /^Saved/); assert.match(t.hub.text("concept/plan.md"), /^title: Plan$/m);
  assert.match((await t.mine.use("update_doc", edit("/concept/diary.md", { op: "restore", version }))).text, /^Saved/); assert.match(t.hub.text("concept/diary.md"), /^confidential: true$/m);
  const asked = await t.mine.use("update_doc", edit("/concept/pact.md", { op: "restore", version }));
  await t.yes(idIn(asked.text)); assert.match(t.hub.text("concept/pact.md"), /^locked: true$/m);
  // In the same call, the way out of confidential still needs a yes.
  t.hub.push({ "concept/diary.md": broken(t.hub.text("concept/diary.md"), "") });
  const opens = await t.mine.use("update_doc", edit("/concept/diary.md", { op: "restore", version }, { op: "set", field: "confidential", value: false }));
  assert.match(opens.text, /approve\//); assert.match((await t.page(`/approve/${idIn(opens.text)}`)).text, /no longer confidential/);
});

test("a deleted document comes back into another area and under another title, in one call", async () => {
  const t = await three({ "concept/trip.md": note({ title: "Trip", area: "work", body: "Old text." }) }), version = t.hub.now.oid;
  await t.remove("Trip");
  await t.mine.use("create_doc", { docs: [doc("Trip two", { aliases: ["Trip"] })] });
  assert.match((await t.save((s) => s.replace(/^- work.*\n/m, ""))).text, /settings are saved/);
  const no = await t.mine.use("update_doc", edit("/concept/trip.md", { op: "restore", version }));
  assert.ok(no.error); assert.match(no.text, /put a "set" edit that corrects this after the restore/);
  const yes = await t.mine.use("update_doc", edit("/concept/trip.md", { op: "restore", version }, { op: "set", field: "area", value: "home" }, { op: "rename", title: "First trip" }));
  assert.match(yes.text, /^Saved/, yes.text);
  const text = t.hub.text("concept/trip.md"); assert.match(text, /^title: First trip$/m); assert.match(text, /^area: home$/m); assert.ok(!/aliases/.test(text)); assert.match(text, /Old text\./);
  assert.match((await t.mine.use("read_doc", { doc: "First trip" })).text, /Old text\./);
  await t.remove("First trip");
  assert.match((await t.mine.use("update_doc", edit("/concept/trip.md", { op: "restore", version: t.hub.now.oid }, { op: "append", text: "New." }))).text, /only "set" and "rename" can follow/);
});

test("bringing back a deleted document does not open or unlock it without a yes", async () => {
  for (const [field, title] of [["confidential", /no longer confidential/], ["locked", /Unlock/]]) {
    const t = await three({ "concept/diary.md": note({ title: "Diary", body: "Old.", more: `${field}: true\n` }) }), version = t.hub.now.oid;
    await t.openFor(t.mine); await t.remove("Diary");
    const r = await t.mine.use("update_doc", edit("/concept/diary.md", { op: "restore", version }, { op: "set", field, value: false }));
    assert.equal(t.hub.text("concept/diary.md"), undefined, field); assert.match((await t.page(`/approve/${idIn(r.text)}`)).text, title);
  }
});

test("a document deleted while its area was confidential is open once the area is", async () => {
  const t = await three({ "concept/pay.md": note({ title: "Pay", area: "health", body: "Zebra." }) }), version = t.hub.now.oid;
  await t.openFor(t.mine); await t.remove("Pay");
  assert.ok((await t.other.use("read_doc", { doc: "/concept/pay.md", version })).error);
  await t.save((s) => s.replace(/^- health \(confidential\)/m, "- health"), true);
  assert.match((await t.other.use("read_doc", { doc: "/concept/pay.md", version })).text, /Zebra/);
});

test("the question about a deleted grant says what the agent could do", async () => {
  const t = await three(HOME_WRITE), version = t.hub.now.oid;
  await t.remove("/grant/home.md");
  const r = await t.mine.use("update_doc", edit("/grant/home.md", { op: "restore", version }));
  assert.match((await t.page(`/approve/${idIn(r.text)}`)).text, /The agent (?:"|&quot;|&#34;)researcher/);
});

test("a remark between the items of a list does not stand in the way", () => {
  const header = "title: A\ntags:\n  - one\n# mine\n  - two\n# about the area\narea: home";
  assert.equal(setField(header, "tags", ["three"]), "title: A\ntags: [three]\n# mine\n# about the area\narea: home");
  assert.equal(setField(header, "title", "B"), header.replace("title: A", "title: B"));
  assert.equal(setField("a: 1\n# last", "a", null), "# last");
});

test("an agent does not get the name of another connection, or of 2mem", async () => {
  const t = await setup({ "concept/soil.md": note({ title: "Soil", body: "Clay." }) }), one = await t.connect("Claude"), two = await t.connect("Robot");
  await t.page("/apps", { id: two.id, do: "agent", name: "Claude", sure: "yes" });
  const names = (await t.db.prepare("SELECT name FROM apps ORDER BY name").all()).results.map((a) => a.name);
  assert.equal(new Set(names).size, 2, names.join()); assert.ok(names.includes("Claude")); assert.ok(one.id);
  assert.match((await t.page("/apps", { id: two.id, do: "agent", name: "2mem", sure: "yes" })).text, /2mem uses that name for itself/);
});
