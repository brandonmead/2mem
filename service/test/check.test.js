// Finding problems right away: the check after an update, saves that never arrived, and telling the owner.
import assert from "node:assert/strict";
import test from "node:test";
import { checkUpdate, keep, lookAtSaves, markSeen } from "../src/check.js";
import { catchUp } from "../src/map.js";
import { loadMeta } from "../src/store.js";
import { callTool } from "../src/tools.js";
import { note, service } from "./fakes.js";
import pkg from "../package.json" with { type: "json" };

const FILES = {
  "concept/garden.md": note({ title: "Garden", body: "Beds and paths. 🌱 Emoji too." }),
  "reference/tools.md": note({ type: "reference", title: "Tools", body: "## One\n\nA spade.\n\n## Two\n\nA rake." }),
  "record/clinic.md": note({ type: "record", title: "Clinic", area: "health", body: "Private words." }),
};
const call = async (sv, name, args = {}, over) => (await callTool(await sv.session(over), name, args)).text;
const quiet = async (work) => { const { error, warn } = console; console.error = console.warn = () => {}; try { return await work(); } finally { Object.assign(console, { error, warn }); } };

/** A service that has run as an earlier version, and is now started as this one. `harm` is what goes wrong in between. */
async function updated(harm = () => {}, { from = "1.1.3", files = FILES, before } = {}) {
  const sv = await service(files);
  await call(sv, "find_docs");
  sv.db.db.exec("INSERT INTO meta VALUES ('repo', '{}') ON CONFLICT DO NOTHING");
  if (before) sv.db.db.exec(before);
  if (from) sv.db.db.exec(`UPDATE meta SET v = '${from}' WHERE k = 'version'`);
  else sv.db.db.exec("DELETE FROM meta WHERE k = 'version'; UPDATE meta SET v = '3' WHERE k = 'schema'; DROP TABLE baseline; DROP TABLE saves");
  await loadMeta(sv.db); // the first request of the new version
  await harm(sv);
  const run = async () => { while ((await catchUp(await sv.session())).left); return checkUpdate(await sv.session()); };
  return { sv, run };
}
const texts = async (sv) => JSON.parse((await sv.session()).meta.findings ?? '{"items":[]}').items.map((i) => i.text);

test("after an update the first AI hears that everything is in place, once", async () => {
  for (const from of ["1.1.3", null]) {
    const { sv, run } = await updated(undefined, { from });
    assert.ok(!(await call(sv, "find_docs")).includes("updated"), "not before it was checked");
    await run();
    const told = await call(sv, "find_docs");
    assert.ok(told.startsWith(`Tell the person: 2mem was updated ${from ? "from 1.1.3 " : ""}to ${pkg.version}. The check afterwards found all 3 documents in place.\n\n`), told);
    assert.ok(!(await call(sv, "find_docs")).includes("updated"));
    assert.deepEqual(await texts(sv), []);
    const { state, head } = JSON.parse((await sv.session()).meta.upgrade);
    assert.deepEqual([state, head], ["done", sv.hub.now.oid]);
  }
});

test("the old program answering once more during the update changes nothing about the check", async () => {
  const { sv, run } = await updated();
  sv.db.db.exec("UPDATE meta SET v = '3' WHERE k = 'schema'");
  sv.hub.push({ "concept/garden.md": null }, "gone", "2mem-test[bot]");
  while ((await catchUp(await sv.session())).left);
  await loadMeta(sv.db);
  await run();
  assert.match((await texts(sv)).join(), /^Gone since the update[^\n]*"Garden"/);
  assert.match(await call(sv, "find_docs"), /updated from 1\.1\.3 to/);
});

test("a first setup is not an update", async () => {
  const sv = await service(FILES);
  await call(sv, "find_docs"); await loadMeta(sv.db);
  const { meta } = await sv.session();
  assert.deepEqual([meta.upgrade, meta.version], [undefined, pkg.version]);
});

test("a document that disappeared is named, with the version to bring it back from", async () => {
  let before;
  const { sv, run } = await updated((x) => { before = x.hub.now.oid; x.hub.push({ "concept/garden.md": null, "record/clinic.md": null }, "gone", "2mem-test[bot]"); });
  await run();
  const told = await call(sv, "find_docs", {}, { app: { id: "a2", name: "Gemini", confidential: false } });
  assert.match(told, /The check afterwards found something about 2 of the 1 document|something about 2/);
  assert.match(told, new RegExp(`Tell the person now[\\s\\S]*- Gone since the update to ${pkg.version.replaceAll(".", "\\.")}: "Garden" \\(/concept/garden\\.md\\)\\. If nobody deleted it, ask your AI to restore version ${before.slice(0, 10)}`));
  assert.ok(!told.includes("Clinic"), "nothing about a confidential one");
  assert.match(told, /Everything is listed on their own 2mem page/);
  assert.equal((await texts(sv)).length, 2);
  assert.match(await call(sv, "update_doc", { changes: [{ doc: "/concept/garden.md", edits: [{ op: "restore", version: before }] }] }), /^Saved/);
});

test("a damaged, missing or left-over copy is read again, and GitHub is not touched", async () => {
  const harms = {
    damaged: "UPDATE sections SET text = 'A sp' WHERE path = 'reference/tools.md' AND n = 1",
    emptied: "DELETE FROM sections WHERE path = 'reference/tools.md'",
    missing: "DELETE FROM documents WHERE path = 'reference/tools.md'",
    changed: "UPDATE documents SET sha = 'other' WHERE path = 'reference/tools.md'",
    "left over": "INSERT INTO documents (path, sha, type, title, description, status, area, confidential, size, problems) VALUES ('concept/ghost.md', 'x', 'concept', 'Ghost', '', '', '', 0, 0, '[]')",
  };
  for (const [what, sql] of Object.entries(harms)) {
    const { sv, run } = await updated((x) => x.db.db.exec(sql));
    const saves = sv.hub.commits.length;
    await run();
    assert.match(await call(sv, "find_docs"), /2mem's own copy of 1 document was not right and is being read again/, what);
    assert.match(await call(sv, "read_doc", { doc: "Tools", section: "One" }), /A spade\./, what);
    assert.match(await call(sv, "find_docs", { query: "ghost" }), /Nothing found/, what);
    assert.equal(sv.hub.commits.length, saves);
    assert.match(await call(sv, "find_docs"), /^2 documents\./);
  }
});

test("two documents with one id, one title, or one that cannot be read are named", async () => {
  const { sv, run } = await updated((x) => x.hub.push({
    "concept/copy.md": note({ title: "Copy", id: "ntools" }), "concept/tools.md": note({ title: "tools" }),
  }));
  await run();
  const found = (await texts(sv)).join("\n");
  for (const what of [/same id[^\n]*"Copy"/, /same id[^\n]*"Tools"/, /same title[^\n]*"tools" \(\/concept\/tools\.md\)/, /same title[^\n]*"Tools" \(\/reference/]) assert.match(found, what);
});

test("a save during the check puts it off, and a change since the update is counted", async () => {
  const { sv, run } = await updated();
  const s = await sv.session(), tree = s.gh.tree.bind(s.gh);
  s.gh.tree = async (head) => { const t = await tree(head); await call(sv, "update_doc", { changes: [{ doc: "Tools", edits: [{ op: "append", text: "A hoe." }] }] }); return t; };
  assert.equal(await checkUpdate(s), null);
  assert.equal(JSON.parse((await sv.session()).meta.upgrade).state, "waiting");
  await run();
  assert.match(await call(sv, "find_docs"), /all 3 documents in place\. 1 was changed since the update began\.\n/);
});

test("a check that is cut off every time says so, instead of trying for ever", async () => {
  const { sv } = await updated();
  for (let i = 0; i < 3; i++) {
    const s = await sv.session();
    s.gh.tree = async () => { throw new Error("stopped"); };
    await assert.rejects(checkUpdate(s));
  }
  await checkUpdate(await sv.session());
  assert.equal(JSON.parse((await sv.session()).meta.upgrade).state, "done");
  assert.match((await texts(sv)).join(), /could not be finished, so nobody knows yet/);
});

test("a check stopped by the used-up daily allowance is not counted, and runs fully the next day", async () => {
  const { sv } = await updated();
  const LIMIT = new Error("D1_ERROR: Your account has exceeded D1's free tier daily row read limit.");
  for (let i = 0; i < 5; i++) {
    const s = await sv.session();
    s.gh.tree = async () => { throw LIMIT; };
    await assert.rejects(checkUpdate(s), LIMIT);
  }
  assert.equal(JSON.parse((await sv.session()).meta.upgrade).tries ?? 0, 0);
  await checkUpdate(await sv.session());
  assert.equal(JSON.parse((await sv.session()).meta.upgrade).state, "done");
  assert.ok(!(await texts(sv)).join().includes("could not be finished"));
  assert.match(await call(sv, "find_docs"), /found all 3 documents in place/);
});

test("an update in the middle of reading everything again still notices what is gone", async () => {
  const { sv, run } = await updated((x) => x.hub.push({ "concept/garden.md": null }, "gone", "2mem-test[bot]"), { before: "UPDATE documents SET sha = '' WHERE path <> 'record/clinic.md'; DELETE FROM meta WHERE k = 'head'" });
  await run();
  assert.match((await texts(sv)).join(), /^Gone since the update to [^:]*: "Garden" \(\/concept\/garden\.md\)\. If nobody deleted it, ask your AI to restore it\.$/);
  assert.ok(!(await call(sv, "find_docs")).includes("changed since the update"));
});

test("a large collection is checked with few visits to the database", async () => {
  const { sv, run } = await updated(undefined, { files: Object.fromEntries(Array.from({ length: 900 }, (_, i) => [`concept/n${i}.md`, note({ title: `Number ${i}`, body: `Pebbles ${i}.` })])) });
  assert.equal(JSON.parse((await sv.session()).meta.upgrade).state, "waiting");
  while ((await catchUp(await sv.session())).left);
  sv.db.queries = 0; sv.hub.calls.length = 0;
  await run();
  assert.ok(sv.db.queries + sv.hub.calls.length < 20, `${sv.db.queries} and ${sv.hub.calls.length}`);
});

const add = (text) => ({ changes: [{ doc: "Tools", edits: [{ op: "append", text }] }] });
const later = async (sv) => lookAtSaves(await sv.session(), { wait: -1 });
const rows = (sv) => sv.db.db.prepare("SELECT * FROM saves").all();

test("a save that worked leaves nothing behind, and one that was refused neither", async () => {
  const sv = await service(FILES);
  assert.match(await call(sv, "update_doc", add("A hoe.")), /^Saved/);
  await call(sv, "update_doc", { changes: [{ doc: "Tools", edits: [{ op: "replace", find: "not there", with: "x" }] }] });
  await call(sv, "delete_doc", { doc: "Tools" });
  assert.deepEqual(rows(sv), []);
});

test("a save that is cut off halfway is reported when it did not arrive, and not when it did", async () => {
  for (const arrives of [false, true]) {
    const sv = await service(FILES);
    const s = await sv.session(), commit = s.gh.commit.bind(s.gh);
    // Cloudflare stops a request without a word, so nothing after this line runs.
    const cut = new Promise((stop) => { s.gh.commit = async (c) => { if (arrives) { await commit(c); sv.hub.now.when = new Date().toISOString(); } stop(); return new Promise(() => {}); }; });
    callTool(s, "update_doc", add("A hoe."));
    await cut; await new Promise((r) => setTimeout(r, 20));
    assert.equal(rows(sv).length, 1);
    await later(sv);
    assert.deepEqual(rows(sv), []);
    const told = await call(sv, "find_docs");
    if (arrives) assert.ok(!told.includes("Not saved"), told);
    else assert.match(told, /Tell the person now[\s\S]*- Not saved: "Update reference\/tools\.md", by Claude on [^.]*\. It broke off/);
  }
});

test("GitHub away: the failed save is reported, unless the same call works later", async () => {
  for (const again of [false, true]) {
    const sv = await service(FILES);
    await call(sv, "find_docs");
    sv.hub.down = true;
    await quiet(async () => { await call(sv, "update_doc", add("A hoe.")).catch(() => {}); });
    sv.hub.down = false;
    assert.equal((await sv.session()).meta.unsure, "yes");
    if (again) assert.match(await call(sv, "update_doc", add("A hoe.")), /^Saved/);
    await later(sv);
    const { meta } = await sv.session();
    assert.equal(meta.unsure, undefined);
    assert.equal((await texts(sv)).length, again ? 0 : 1);
    if (!again) {
      assert.match((await texts(sv))[0], /"Update Tools", by Claude/);
      // It may be about a confidential document, so only the owner's own page says what it was.
      assert.ok(!(await call(sv, "find_docs")).includes("Update Tools"));
      assert.match(await call(sv, "update_doc", add("A hoe.")), /^Saved/);
      assert.deepEqual(await texts(sv), [], "done after all");
    }
  }
});

test("a save that was cut off is told, also when the same AI saved something else in that document right after it", async () => {
  const sv = await service(FILES);
  const s = await sv.session();
  const cut = new Promise((stop) => { s.gh.commit = async () => { stop(); return new Promise(() => {}); }; });
  callTool(s, "update_doc", add("A hoe."));
  await cut; await new Promise((r) => setTimeout(r, 20));
  sv.hub.push({ "reference/tools.md": note({ type: "reference", title: "Tools", body: "A rake." }) }, "Update reference/tools.md\n\nCall 0123456789ab 1\n\nAI: Claude", "2mem-test[bot]");
  sv.hub.now.when = new Date().toISOString();
  await later(sv);
  assert.equal((await texts(sv)).length, 1);
});

test("findings are repeated at most once an hour, until the owner has seen them, and then never again", async () => {
  const sv = await service(FILES);
  await keep(sv.db, [{ key: "a", text: "First thing." }, { key: "b", text: "Private thing.", closed: true }]);
  const told = async (over) => (await call(sv, "find_docs", {}, over)).includes("First thing.");
  const open = await call(sv, "find_docs", {}, { open: true });
  assert.ok(open.includes("First thing.") && open.includes("Private thing."));
  assert.equal(await told(), false);
  sv.db.db.exec("UPDATE meta SET v = json_set(v, '$.told', 5) WHERE k = 'findings'");
  assert.equal(await told(), true);
  await keep(sv.db, [{ key: "a", text: "First thing." }]);
  assert.equal(await told(), false, "the same thing is not news");
  await keep(sv.db, [{ key: "c", text: "Third thing." }]);
  assert.equal(await told(), true, "something new is told at once");

  await markSeen(sv.db, ["a", "b"]);
  assert.deepEqual(await texts(sv), ["Third thing."], "it came in after the page was opened");
  await markSeen(sv.db, ["c"]);
  await keep(sv.db, [{ key: "a", text: "First thing." }]);
  assert.equal((await sv.session()).meta.findings, undefined);
});
