import assert from "node:assert/strict";
import test from "node:test";
import { MOST, closest, learn, roughen } from "../src/meaning.js";
import { callTool } from "../src/tools.js";
import { note, service } from "./fakes.js";

/** A stand-in for the model: texts about the same theme get similar numbers. */
const THEMES = [["holiday", "trip", "coast", "vacation"], ["car", "vehicle", "estate"], ["doctor", "illness", "medical"], ["garden", "beds", "tomatoes"]];
function fakeAi() {
  const ai = {
    asked: [], broken: false,
    async run(model, { input, dimensions }) {
      if (ai.broken) throw new Error("daily allowance used up");
      ai.asked.push(...input);
      return { data: input.map((t, index) => {
        const v = Array(dimensions).fill(0.01);
        THEMES.forEach((words, i) => { for (const w of words) if (new RegExp(`\\b${w}`, "i").test(t)) v[i * 7] += 1; });
        return { index, embedding: v };
      }).reverse() };
    },
  };
  return ai;
}
const FILES = {
  "decision/summer.md": note({ type: "decision", title: "Summer", body: "## Where\n\nA trip to the coast.\n\n## Money\n\nWe save monthly." }),
  "decision/new-car.md": note({ type: "decision", title: "New estate", body: "We bought a vehicle." }),
  "record/doctor.md": note({ type: "record", title: "Doctor", area: "health", body: "An illness." }),
};
async function setup(files = FILES) {
  const sv = await service(files), ai = fakeAi();
  const call = async (name, args, over) => (await callTool(await sv.session({ ai, ...over }), name, args)).text;
  const study = async () => { let left; do left = await learn(await sv.session({ ai })); while (left); return left; };
  await call("find_docs", {});
  return { sv, ai, call, study };
}

test("while most documents have no meaning yet, a search uses words only and says how far it is", async () => {
  const { sv, call, study } = await setup();
  await study();
  const meta = (k, v) => sv.db.prepare("INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v").bind(k, v).run();
  await meta("progress", JSON.stringify({ done: 3, total: 3 }));
  await meta("learning", "2");
  const early = await call("find_docs", { query: "holiday" });
  assert.match(early, /Search by meaning is still being built \(1 of 3 documents\), so this search used words only/);
  assert.match(early, /Nothing found/);
  await meta("learning", "1");
  const later = await call("find_docs", { query: "holiday" });
  assert.match(later, /Search by meaning covers 2 of 3 documents so far/); assert.match(later, /Summer/);
  await study();
  assert.equal((await sv.db.prepare("SELECT v FROM meta WHERE k = 'learning'").first()), null, "cleared once all are done");
  assert.doesNotMatch(await call("find_docs", { query: "holiday" }), /Search by meaning (is|covers)/);

  // Documents saved through 2mem count too, although nothing was read from GitHub again.
  await call("create_doc", { docs: [{ type: "concept", title: "Fresh", description: "New.", area: "home", body: "Something new." }] });
  assert.match(await call("find_docs", { query: "holiday" }), /Search by meaning covers 3 of 4 documents so far/);
});

test("a document is found by meaning when no word matches", async () => {
  const { call, study } = await setup();
  assert.match(await call("find_docs", { query: "holiday" }), /Nothing found/);
  assert.equal(await study(), 0);
  const text = await call("find_docs", { query: "holiday" });
  assert.match(text, /1\. \[Summer\][\s\S]*"Where": A trip to the coast\.[\s\S]*close in meaning/);
  assert.ok(!text.includes("estate"));
});

test("confidential documents are not found by meaning, until opened", async () => {
  const { call, study } = await setup();
  await study();
  assert.ok(!(await call("find_docs", { query: "medical" })).includes("Doctor"));
  assert.match(await call("find_docs", { query: "medical" }, { open: true }), /Doctor/);
});

test("when the model is away, word search still works and nothing is lost", async () => {
  const { sv, ai, call, study } = await setup();
  ai.broken = true;
  const warn = console.warn; console.warn = () => {};
  assert.equal(await learn(await sv.session({ ai })), null);
  assert.match(await call("find_docs", { query: "coast" }), /Summer/);
  console.warn = warn;
  ai.broken = false;
  assert.equal(await study(), 0);
  assert.match(await call("find_docs", { query: "vacation" }), /Summer/);
});

test("only changed pieces are measured again, and deleted documents disappear", async () => {
  const { sv, ai, call, study } = await setup();
  await study();
  ai.asked.length = 0;
  await call("update_doc", { changes: [{ doc: "Summer", edits: [{ op: "replace", find: "We save monthly.", with: "We save for the garden." }] }] });
  await study();
  assert.deepEqual(ai.asked.map((t) => t.split(" | ")[0]), ["title: Summer, Money"]);
  assert.match(await call("find_docs", { query: "tomatoes" }), /"Money"/);
  sv.hub.push({ "decision/summer.md": null });
  assert.match(await call("find_docs", { query: "holiday" }), /Nothing found/);
});

test("saving never waits for the model", async () => {
  const { ai, call, study } = await setup();
  await study();
  ai.asked.length = 0;
  const text = await call("create_doc", { docs: [{ type: "concept", title: "Camping", description: "A holiday idea.", area: "home", body: "A holiday idea, like Summer." }] });
  assert.match(text, /^Saved 1 new document:\n- \[Camping\]\(\/concept\/camping\.md\)\n\nThis is the first document from an AI[^\n]*$/);
  assert.deepEqual(ai.asked, []);
});

test("a lot that is too large for the model is sent in smaller ones", async () => {
  const body = Array.from({ length: 30 }, (_, i) => `## Part ${i}\n\nFiller ${i}.${i === 25 ? " The coast." : ""}`).join("\n\n");
  const { ai, call, study } = await setup({ "concept/long.md": note({ title: "Long", body }) });
  const run = ai.run;
  ai.run = async (m, a) => { if (a.input.length > 10) throw new Error("too many"); return run(m, a); };
  assert.equal(await study(), 0);
  assert.match(await call("find_docs", { query: "vacation" }), /"Part 25"/);
});

test("in a very large collection the documents changed longest ago are left to word search", async () => {
  const { sv, ai, study } = await setup();
  await study();
  sv.db.db.exec("UPDATE documents SET updated = '2026-02-01' WHERE path = 'decision/summer.md'");
  const find = async (query, most) => (await closest(await sv.session({ ai }), { query }, { most })).found.map((r) => r.title);
  // Summer is three pieces (its description and two sections), New estate is one.
  assert.deepEqual(await find("holiday", 3), ["Summer"]);
  assert.deepEqual(await find("vehicle", 3), []);
  assert.deepEqual(await find("vehicle", 4), ["New estate"]);
});

test("a search that reaches the limit says so, and how far back it went", async () => {
  const { sv, call, study } = await setup();
  await study();
  assert.ok(!(await call("find_docs", { query: "holiday" })).includes("reached its limit"));
  // Make the newest note as large as one search may compare.
  sv.db.db.exec("UPDATE documents SET updated = '2026-02-01' WHERE path = 'decision/summer.md'");
  sv.db.db.exec("UPDATE documents SET updated = '2026-03-04' WHERE path = 'decision/new-car.md'");
  const { v } = await sv.db.prepare("SELECT v FROM meanings WHERE path = 'decision/new-car.md'").first();
  await sv.db.prepare("UPDATE meanings SET v = ?, rough = NULL WHERE path = 'decision/new-car.md'").bind(v.repeat(MOST)).run();

  const said = /^Tell the person: this search reached its limit\. .* most recently changed document, back to 2026-03-04\. 1 other document was searched by words only/;
  assert.match(await call("find_docs", { query: "holiday" }), said); // nothing found
  const found = await call("find_docs", { query: "vehicle" });
  assert.match(found, said); assert.match(found, /New estate/);
  assert.ok(!found.includes("2 other")); // the confidential note is not counted
  // Narrowing the search brings the older note back within reach.
  sv.db.db.exec("UPDATE documents SET area = 'travel' WHERE path = 'decision/summer.md'");
  const narrow = await call("find_docs", { query: "holiday", area: "travel" });
  assert.match(narrow, /1\. \[Summer\]/); assert.ok(!narrow.includes("reached its limit"));
});

test("documents from before 2mem get the date GitHub knows, and a failure there does not stop learning", async () => {
  const { sv, ai, study } = await setup();
  const dates = async () => (await sv.db.prepare("SELECT updated FROM documents ORDER BY path").all()).results.map((r) => r.updated);
  assert.deepEqual(await dates(), [null, null, null]);
  const s = await sv.session({ ai });
  s.gh.dates = async () => { throw new Error("away"); };
  assert.equal(await learn(s), 0);
  assert.deepEqual(await dates(), [null, null, null]);
  await study();
  const { when } = sv.hub.commits[0];
  assert.deepEqual(await dates(), [when, when, when]);
});

/** Many notes with numbers that differ a little, as from a real model. */
async function many(n) {
  const files = Object.fromEntries(Array.from({ length: n }, (_, i) => [`concept/n${i}.md`, note({ title: `Number ${i}`, body: `Text ${i}.` })]));
  const sv = await service(files);
  let seed = 7;
  const next = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
  const base = Array.from({ length: 8 }, () => Array.from({ length: 256 }, next)), made = new Map();
  const ai = { async run(_, { input }) {
    return { data: input.map((t, index) => {
      if (!made.has(t)) { const b = base[made.size % 8]; made.set(t, b.map((x) => x + next() * 0.9)); }
      return { index, embedding: made.get(t) };
    }) };
  } };
  const session = () => sv.session({ ai });
  do await callTool(await session(), "find_docs", {}); while (JSON.parse((await session()).meta.progress).done < n);
  while (await learn(await session()));
  return { sv, session };
}

test("the quick first look changes nothing the person sees, and is made up for after an update", async () => {
  const { sv, session } = await many(150);
  const search = async () => Promise.all(Array.from({ length: 12 }, async (_, i) => (await closest(await session(), { query: `question ${i}` })).found.map((r) => r.path)));
  const rough = async () => (await sv.db.prepare("SELECT path, rough FROM meanings ORDER BY path").all()).results.map((r) => r.rough);
  const quick = await search(), were = await rough();
  assert.ok(quick.flat().length > 20 && were.every(Boolean));
  // As 1.1.1 leaves it: no rough copies, so every document gets the proper look.
  sv.db.db.exec("UPDATE meanings SET rough = NULL; INSERT INTO meta VALUES ('roughen', 'yes')");
  const proper = await search();
  assert.deepEqual(quick.map((q) => q[0]), proper.map((q) => q[0]), "the best result is the same");
  const shown = proper.flatMap((q, i) => q.map((p) => quick[i].includes(p)));
  assert.ok(shown.filter(Boolean).length >= shown.length * 0.98, `${shown.filter((x) => !x).length} of ${shown.length} missing`);
  const steps = [];
  while ((await session()).meta.roughen) {
    steps.push(await roughen(await session()));
    assert.deepEqual((await search()).map((q) => q[0]), proper.map((q) => q[0]), "also halfway");
  }
  assert.deepEqual(steps, [40, 40, 40, 30]);
  assert.deepEqual(await rough(), were, "the same as when they were learned");
});

test("one very long document does not make a search load everything, and the right place in it is found", async () => {
  const { sv, session } = await many(150);
  // As in a real library: one document holds more pieces than all the others together.
  const rows = (await sv.db.prepare("SELECT path, marks, v FROM meanings ORDER BY path").all()).results;
  const long = rows[7], all = rows.map((r) => r.v).join("");
  sv.db.db.prepare("UPDATE meanings SET v = ?, marks = ?, rough = NULL WHERE path = ?")
    .run(all + all, JSON.stringify(Array.from({ length: (all.length * 2) / 344 }, () => [0, "m"])), long.path);
  sv.db.db.exec("INSERT INTO meta VALUES ('roughen', 'yes')");
  while ((await session()).meta.roughen) await roughen(await session());
  const loaded = async (look) => {
    const s = await session(), batch = s.db.batch; let chars = 0;
    const db = Object.assign(Object.create(Object.getPrototypeOf(s.db)), s.db, { batch: async (l) => { const r = await batch.call(s.db, l); for (const x of r) for (const y of x.results) chars += y.v?.length ?? 0; return r; } });
    const { found } = await closest({ ...s, db }, { query: "question 3" }, { look });
    return { chars, found: found.map((r) => [r.path, r.n]) };
  };
  const few = await loaded(40), full = await loaded(1e6);
  assert.ok(few.found.length && few.chars <= 45 * 344 && full.chars > 400 * 344, `${few.chars} and ${full.chars}`);
  assert.deepEqual(few.found[0], full.found[0]);
});

test("reading all documents again keeps what was learned, and search by meaning stays on", async () => {
  const { sv, ai, call, study } = await setup({ ...FILES, ...Object.fromEntries(Array.from({ length: 45 }, (_, i) => [`concept/n${i}.md`, note({ title: `Number ${i}`, body: `Pebbles ${i}.` })])) });
  while ((await sv.session()).meta.learning !== "48") await call("find_docs", {});
  await study();
  ai.asked.length = 0;
  // What the button does.
  sv.db.db.exec("UPDATE documents SET sha = '', updated = NULL; DELETE FROM meta WHERE k IN ('head', 'settings_sha')");
  sv.hub.push({ "decision/new-car.md": note({ type: "decision", title: "New estate", body: "We sold the vehicle." }) });
  let steps = 0;
  do {
    assert.match(await call("find_docs", { query: "holiday" }), /Summer[\s\S]*close in meaning/, `step ${steps}`);
    steps++;
  } while (JSON.parse((await sv.session()).meta.progress).done < 48);
  assert.ok(steps >= 3);
  assert.equal((await sv.session()).meta.learning, "1", "only the one that changed");
  ai.asked.length = 0;
  assert.equal(await study(), 0);
  assert.deepEqual(ai.asked.filter((t) => t.startsWith("title")).length, 1);
  assert.match(await call("find_docs", { query: "holiday" }), /Summer/);
});

test("a very long document is measured in steps", async () => {
  const body = Array.from({ length: 90 }, (_, i) => `## Part ${i}\n\nFiller ${i}.${i === 85 ? " The coast." : ""}`).join("\n\n");
  const { sv, ai, call } = await setup({ ...FILES, "concept/long.md": note({ title: "Long", body }) });
  const left = [];
  let n; do left.push(n = await learn(await sv.session({ ai }))); while (n);
  assert.ok(left.length >= 3, String(left));
  assert.equal(new Set(ai.asked).size, ai.asked.length, "nothing is measured twice");
  assert.match(await call("find_docs", { query: "vacation" }), /"Part 85"/);
});
