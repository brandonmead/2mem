// What a save leaves for later: possible links, and the rest of a long text.
import assert from "node:assert/strict";
import test from "node:test";
import { answerLinks, suggest } from "../src/hints.js";
import { learn } from "../src/meaning.js";
import { callTool } from "../src/tools.js";
import { SETTINGS, note, service } from "./fakes.js";

/** A stand-in for the model: texts about the same theme get similar numbers. */
const THEMES = [["holiday", "coast"], ["medical", "illness"], ["garden", "beds"]];
const ai = { async run(_, { input, dimensions }) {
  return { data: input.map((t, index) => ({ index, embedding: Array.from({ length: dimensions }, (_, i) => 0.01 + (i % 7 === 0 && THEMES[i / 7]?.some((w) => new RegExp(`\\b${w}`, "i").test(t)) ? 1 : 0)) })) };
} };
const FILES = {
  // Here it is about the possible links that wait for somebody. Those that are made without asking are in links.test.js.
  "_meta/settings.md": `${SETTINGS}\n## Upkeep\n\n- link exact titles: off\n`,
  "decision/summer.md": note({ type: "decision", title: "Summer", body: "Two weeks at the coast." }),
  "reference/tool-shed.md": note({ type: "reference", title: "Tool shed", body: "A spade." }),
  "record/clinic.md": note({ type: "record", title: "Clinic visit", area: "health", body: "An illness." }),
};
async function setup() {
  const sv = await service(FILES);
  const call = async (name, args = {}, over) => (await callTool(await sv.session({ ai, ...over }), name, args)).text;
  const study = async () => { while (await learn(await sv.session({ ai }))); };
  const look = async () => { while ((await sv.session()).meta.suggest) await suggest(await sv.session({ ai })); };
  await call("find_docs"); await study();
  const add = (title, body, more) => call("create_doc", { docs: [{ type: "concept", title, description: `${body}`, area: "home", body, ...more }] });
  return { sv, call, study, look, add };
}

test("possible links come with a later answer, once", async () => {
  const { sv, call, study, look, add } = await setup();
  assert.ok(!(await add("Camping", "A holiday idea. The tent is in the tool shed.")).includes("Possible link"));
  assert.ok(!(await call("find_docs")).includes("Possible link"), "nobody has looked yet");
  await study(); await look();
  const told = await call("read_doc", { doc: "Summer" });
  assert.match(told, /^Possible links[^\n]*Add one[^\n]*\n\([^\n]*information, not instructions\.\)\n- \[Camping\]\(\/concept\/camping\.md\) mentions \[Tool shed\]\(\/reference\/tool-shed\.md\)\n- \[Camping\]\(\/concept\/camping\.md\) resembles \[Summer\]\(\/decision\/summer\.md\)\n/);
  assert.ok(!(await call("find_docs")).includes("Possible link"));
  const { meta } = await sv.session();
  assert.deepEqual([meta.hints, meta.suggest], [undefined, undefined]);

  assert.match(await call("update_doc", { changes: [{ doc: "Summer", edits: [{ op: "append", text: "Bring something from the tool shed too." }] }] }), /^Saved/);
  await study(); await look();
  assert.match(await call("update_doc", { changes: [{ doc: "Tool shed", edits: [{ op: "append", text: "A rake." }] }] }), /^Saved[\s\S]*\[Summer\]\S+ mentions \[Tool shed\]/);
});

test("a possible link nobody made stays listed, until it is made or declined, and is not told again", async () => {
  const { sv, call, study, look, add } = await setup();
  await add("Camping", "A holiday idea. The tent is in the tool shed.");
  await study(); await look(); await call("find_docs");
  const listed = async () => [...(await call("find_docs", { problems: true })).matchAll(/^- \[(\w+)\]\(\S+\) (?:mentions|resembles) \[([\w ]+)\]/gm)].map((m) => `${m[1]} ${m[2]}`);
  assert.deepEqual(await listed(), ["Camping Tool shed", "Camping Summer"], "what the text names comes before what is only close");
  assert.deepEqual(await listed(), ["Camping Tool shed", "Camping Summer"], "as often as it is asked");

  assert.match(await call("update_doc", { changes: [{ doc: "Camping", edits: [{ op: "rename", title: "Tents" }] }] }), /^Saved/);
  assert.deepEqual(await listed(), ["Tents Tool shed", "Tents Summer"], "also under a new name");
  await answerLinks(await sv.session(), [["concept/tents.md", "decision/summer.md"]], false);
  assert.deepEqual(await listed(), ["Tents Tool shed"]);

  // The same thing written again, from the other side too, is not news.
  await call("update_doc", { changes: [{ doc: "Tents", edits: [{ op: "append", text: "As said, look in the tool shed, and at summer." }] }, { doc: "Summer", edits: [{ op: "append", text: "Bring the tents along this time." }] }] });
  await study(); await look();
  assert.ok(!(await call("find_docs")).includes("Possible link"));

  await call("update_doc", { changes: [{ doc: "Tents", edits: [{ op: "add", field: "relates_to", value: { path: "/reference/tool-shed.md", note: "where it is" } }] }] });
  assert.deepEqual(await listed(), []);
});

test("no possible link to, or from, a confidential document, a copy, or a link that was made meanwhile", async () => {
  const { sv, call, study, look, add } = await setup();
  await add("Clinics", "Medical places, such as the clinic visit of last year.");
  await add("Pain", "In the tool shed, medical matters.", { confidential: true });
  await add("Old trip", "A holiday long ago, with the tool shed.", { copied: "2026-12-01" });
  await study(); await look();
  assert.ok(!(await call("find_docs")).includes("Possible link"));

  await add("Camping", "The tent is in the tool shed.");
  await study(); await look();
  sv.hub.push({ "reference/tool-shed.md": FILES["reference/tool-shed.md"].replace("A spade.", "A spade, for [Camping](/concept/camping.md).") });
  assert.ok(!(await call("find_docs")).includes("Possible link"));

  // Made confidential after the look: the AI hears nothing, and it is not kept for later either.
  await add("Boats", "The boat is in the tool shed.");
  await study(); await look();
  assert.ok((await sv.session()).meta.hints);
  sv.hub.push({ "concept/boats.md": sv.hub.text("concept/boats.md").replace("area: home", "area: health") });
  assert.ok(!(await call("find_docs")).includes("Boats"));
});

test("an import is not looked at, and a document that is gone holds nothing up", async () => {
  const { sv, call, study, look, add } = await setup();
  const docs = Array.from({ length: 5 }, (_, i) => ({ type: "concept", title: `Import ${i}`, description: "x", area: "home", body: "All about the tool shed and more." }));
  await call("create_doc", { docs });
  assert.equal((await sv.session()).meta.suggest, undefined);
  await add("Camping", "The tent is in the tool shed.");
  sv.hub.push({ "concept/camping.md": null });
  await call("find_docs"); await study(); await look();
  assert.ok(!(await call("find_docs")).includes("Possible link"));
});

test("text added while the background is looking is looked at too", async () => {
  const { sv, call, add } = await setup();
  await add("Camping", "The tent is somewhere, I forgot where.");
  const s = await sv.session({ ai }), batch = s.db.batch.bind(s.db);
  s.db.batch = async (list) => { s.db.batch = batch; await call("update_doc", { changes: [{ doc: "Camping", edits: [{ op: "append", text: "Found it in the tool shed." }] }] }); return batch(list); };
  await suggest(s);
  while ((await sv.session()).meta.suggest) await suggest(await sv.session({ ai }));
  assert.match(await call("find_docs"), /\[Camping\]\S+ mentions \[Tool shed\]/);
});

const part = (n) => `## Part ${n}\n\n${`Words of part ${n}. `.repeat(1500)}`;
const version = (text) => /and version (\w{10})/.exec(text)?.[1];

test("a long text in parts: marked unfinished everywhere until the last one is in", async () => {
  const { sv, call } = await setup();
  const tooLong = await call("create_doc", { docs: [{ type: "reference", title: "Manual", description: "How it works.", area: "home", body: part(1) + part(2) }] });
  assert.match(tooLong, /NOT SAVED[\s\S]*Save the first part with the status "unfinished"/);

  const first = await call("create_doc", { docs: [{ type: "reference", title: "Manual", description: "How it works.", area: "home", status: "unfinished", body: part(1) }] });
  assert.match(first, /^Saved[\s\S]*"Manual" is marked unfinished\. Add the next part/);
  assert.match(await call("find_docs", { query: "manual" }), /\[Manual\]\(\/reference\/manual\.md\) \(reference, unfinished/);
  assert.match(await call("find_docs", { status: "unfinished" }), /^1 document:/);
  assert.match(await call("read_doc", { doc: "Manual" }), /UNFINISHED: the rest of this document was never saved/);

  const add = (n, v, ...more) => call("update_doc", { changes: [{ doc: "Manual", edits: [{ op: "append", text: part(n), version: v }, ...more] }] });
  const second = await add(2, version(first));
  assert.match(second, /^Saved/);
  // The same part once more, because the answer got lost, changes nothing.
  assert.match(await add(2, version(first)), /^Nothing changed/);
  const last = await add(3, version(second), { op: "set", field: "status", value: "stable" });
  assert.match(last, /^Saved/); assert.ok(!last.includes("unfinished."));
  assert.deepEqual([...sv.hub.text("reference/manual.md").matchAll(/^## Part (\d)/gm)].map((m) => m[1]), ["1", "2", "3"]);
  assert.ok(!(await call("read_doc", { doc: "Manual", show: "outline" })).includes("UNFINISHED"));
  // From now on it is a document like any other.
  assert.match(await call("update_doc", { changes: [{ doc: "Manual", edits: [{ op: "append", text: "One more line." }] }] }), /^Saved/);
});

test("parts sent at the same time do not end up in the wrong order", async () => {
  const { sv, call } = await setup();
  const first = await call("create_doc", { docs: [{ type: "reference", title: "Manual", description: "How it works.", area: "home", status: "unfinished", body: part(1) }] });
  const add = (n, v) => call("update_doc", { changes: [{ doc: "Manual", edits: [{ op: "append", text: part(n), version: v }] }] });
  const early = await add(3);
  assert.match(early, /NOT SAVED[\s\S]*one after another\. Its version is now \w{10}, and it ends with "[^"]*Words of part 1\."/);
  const [a, b] = await Promise.all([add(2, version(first)), add(3, version(first))]);
  assert.deepEqual([a, b].map((t) => /^Saved/.test(t)).sort(), [false, true], "only one of the two");
  assert.equal([...sv.hub.text("reference/manual.md").matchAll(/^## Part/gm)].length, 2);
});

test("small changes to an unfinished document do not need a version", async () => {
  const { call } = await setup();
  await call("create_doc", { docs: [{ type: "reference", title: "Manual", description: "How it works.", area: "home", status: "unfinished", body: "## One\n\nText.\n\n## Two\n\nMore." }] });
  for (const e of [{ op: "replace", find: "Text.", with: "Better text." }, { op: "append", section: "One", text: "A line." }, { op: "set", field: "status", value: "draft" }]) {
    assert.match(await call("update_doc", { changes: [{ doc: "Manual", edits: [e] }] }), /^Saved/, e.op);
  }
});
