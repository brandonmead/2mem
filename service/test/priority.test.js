// The search priority of a document: higher, lower or excluded, and nothing for all the others.
import assert from "node:assert/strict";
import test from "node:test";
import { openLinks, suggest } from "../src/hints.js";
import { learn, together } from "../src/meaning.js";
import { callTool } from "../src/tools.js";
import { note, service } from "./fakes.js";

/** A stand-in for the model: texts about the same theme get similar numbers. */
const ai = { async run(_, { input, dimensions }) {
  return { data: input.map((t, index) => ({ index, embedding: Array.from({ length: dimensions }, (_, i) => 0.01 + (i === 0 && /\b(shed|hut)/i.test(t) ? 1 : 0) + (i === 7 && /\bboat/i.test(t) ? 1 : 0)) })) };
} };
const FILES = {
  "reference/one.md": note({ type: "reference", title: "One", body: "The shed needs paint. The shed, the shed." }),
  "reference/two.md": note({ type: "reference", title: "Two", body: "The shed needs a new roof and gutters." }),
  "reference/three.md": note({ type: "reference", title: "Three", body: "Some day the shed needs a window, after everything else in the garden is done and paid for." }),
  "reference/boats.md": note({ type: "reference", title: "Boats", body: "A boat." }),
};
async function setup(files = FILES) {
  const sv = await service(files);
  const call = async (name, args = {}, over) => (await callTool(await sv.session({ ai, ...over }), name, args)).text;
  const study = async () => { while (await learn(await sv.session({ ai }))); };
  const set = (doc, value) => call("update_doc", { changes: [{ doc, edits: [{ op: "set", field: "search_priority", value }] }] });
  const order = async (query, more) => [...(await call("find_docs", { query, ...more })).matchAll(/^\d+\. \[([^\]]+)\]/gm)].map((m) => m[1]);
  await call("find_docs"); await study();
  return { sv, call, study, set, order };
}

test("higher and lower move a document within the results, and null puts it back", async () => {
  const { sv, call, study, set, order } = await setup();
  const before = await order("shed");
  assert.equal(before.length, 3);
  const last = before.at(-1), first = before[0];
  assert.match(await set(last, "higher"), /^Saved/);
  await study();
  assert.match(sv.hub.text(`reference/${last.toLowerCase()}.md`), /^search_priority: higher$/m);
  assert.equal((await order("shed"))[0], last);
  assert.match(await call("find_docs", { query: "shed" }), /search priority higher[\s\S]*and has a higher search priority\)/);
  assert.ok(!(await order("boat")).includes(last), "it does not turn up where it does not fit");

  assert.match(await set(last, null), /^Saved/);
  assert.match(await set(first, "lower"), /^Saved/);
  await study();
  assert.equal((await order("shed")).at(-1), first, "lower is still found, after the rest");
  assert.equal((await order(first))[0], first, "its name still leads to it");
  assert.match(await set(first, null), /^Saved/);
  await study();
  assert.deepEqual(await order("shed"), before);
});

test("an excluded document is left out of searches, and is still there by name, link and list", async () => {
  const { sv, call, study, set, order } = await setup({ ...FILES, "reference/plans.md": note({ type: "reference", title: "Plans", more: 'relates_to:\n  - {path: /reference/two.md, note: "the roof"}\n', body: "Paint for the boat." }) });
  await set("Two", "excluded"); await study();
  assert.ok(!(await order("shed")).includes("Two"));
  assert.ok(!(await order("hut")).includes("Two"), "by meaning neither");
  assert.ok(!(await call("find_docs", { query: "paint boat" })).includes("Two"), "nor beside another result");
  assert.deepEqual(await order("two"), ["Two"]);
  assert.match(await call("read_doc", { doc: "Two" }), /new roof/);
  assert.match(await call("find_docs", { connected_to: "Plans" }), /\[Two\]/);
  assert.match(await call("find_docs", { search_priority: "excluded" }), /^1 document:\n- \[Two\]/);
  assert.deepEqual(await order("shed", { search_priority: "excluded" }), ["Two"]);
  assert.match(await call("find_docs", { query: "gutters" }), /Nothing found[\s\S]*leave out 1 document, as the person wants/);
  assert.match(await call("find_docs", { type: "reference" }), /\[Two\]/, "lists show everything");

  // Nor is it suggested because it resembles something new.
  await call("create_doc", { docs: [{ type: "concept", title: "Hut", description: "A hut like a shed.", area: "home", body: "All about the hut in the yard." }] });
  await study();
  while ((await sv.session()).meta.suggest) await suggest(await sv.session({ ai }));
  const { rows } = await openLinks(await sv.session(), 20);
  assert.ok(rows.length && !rows.some((r) => r.dst === "reference/two.md"), JSON.stringify(rows));
});

test("an excluded confidential document is not announced, and stays closed", async () => {
  const { call, set } = await setup({ ...FILES, "reference/secret.md": note({ type: "reference", title: "Secret", more: "confidential: true\n", body: "Keys of the lighthouse." }) });
  assert.match(await call("find_docs", { query: "lighthouse" }), /Confidential documents also match/);
  assert.match(await call("update_doc", { changes: [{ doc: "Secret", edits: [{ op: "set", field: "search_priority", value: "excluded" }] }] }, { open: true }), /^Saved/);
  const text = await call("find_docs", { query: "lighthouse" });
  assert.ok(!text.includes("also match") && !text.includes("leave out"), text);
  assert.ok(!(await call("find_docs", { search_priority: "excluded" })).includes("Secret"));
  assert.match(await set("Two", "first"), /NOT SAVED[\s\S]*search_priority "first" must be one of: higher, lower, excluded/);
});

test("written by hand: capitals are fine, and an unknown word hides nothing and is listed as a problem", async () => {
  const { sv, call, study, order } = await setup();
  sv.hub.push({ "reference/one.md": note({ type: "reference", title: "One", more: "search_priority: Excluded\n", body: "The shed." }),
    "reference/two.md": note({ type: "reference", title: "Two", more: "search_priority: never\n", body: "The shed." }) });
  await call("find_docs"); await study();
  assert.deepEqual((await order("shed")).sort(), ["Three", "Two"]);
  assert.match(await call("find_docs", { problems: true }), /\[Two\][^\n]*\n {2}search_priority "never" must be one of/);
  assert.match(await call("find_docs", { search_priority: "never" }), /must be one of: higher, lower, excluded/);
});

test("an outdated document with a higher priority still comes lower, and an exact name always leads", () => {
  const hit = (path, more) => ({ path, title: path, status: "stable", search_priority: "", every: true, why: "", parts: [], ...more });
  const order = (...l) => together(l, [], 9).map((h) => h.path);
  assert.deepEqual(order(hit("a"), hit("b", { search_priority: "higher" })), ["b", "a"]);
  assert.deepEqual(order(hit("a"), hit("b", { search_priority: "higher", status: "deprecated" })), ["a", "b"]);
  assert.deepEqual(order(hit("a", { named: true }), hit("b", { search_priority: "higher" })), ["a", "b"]);
});

test("a higher priority counts only where words and meaning both fit", () => {
  const hit = (path, more) => ({ path, title: path, status: "stable", search_priority: "", every: true, why: "", parts: [], snip: "", ...more });
  const list = (more) => hit("list", { search_priority: "higher", ...more }), order = (w, m) => together(w, m, 9).map((h) => h.path);
  assert.deepEqual(order([hit("a"), list()], [hit("a"), list()]), ["list", "a"]);
  assert.deepEqual(order([hit("a"), list()], [hit("b")]), ["a", "b", "list"], "only its words fit");
  assert.deepEqual(order([hit("a")], [hit("b"), list()]).at(-1), "list", "only its meaning fits");
  assert.ok(!together([hit("a"), list()], [hit("b")], 9).some((h) => h.why.includes("priority")));
  assert.deepEqual(order([hit("a"), list()], []), ["list", "a"], "without search by meaning, the words decide");
});
