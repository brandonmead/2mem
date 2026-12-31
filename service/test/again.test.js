// A save that failed and was done again: who hears about it, and when the message goes away.
import assert from "node:assert/strict";
import test from "node:test";
import { againIn, keep, lookAtSaves, withoutMark } from "../src/check.js";
import { GitHubError } from "../src/github.js";
import { callTool } from "../src/tools.js";
import { SETTINGS, note, service } from "./fakes.js";
import { setup } from "./setup.js";

const FILES = { "reference/tools.md": note({ type: "reference", title: "Tools", body: "A spade." }), "concept/garden.md": note({ title: "Garden", body: "Beds." }) };
const call = async (sv, name, args = {}, over) => (await callTool(await sv.session(over), name, args)).text;
const quiet = async (work) => { const { error, warn } = console; console.error = console.warn = () => {}; try { return await work(); } finally { Object.assign(console, { error, warn }); } };
const add = (text, reason, doc = "Tools") => ({ changes: [{ doc, edits: [{ op: "append", text }] }], ...(reason && { reason }) });
const texts = async (sv) => JSON.parse((await sv.session()).meta.findings ?? '{"items":[]}').items.map((i) => i.text);
const rows = (sv) => sv.db.db.prepare("SELECT * FROM saves").all();
const later = async (sv) => lookAtSaves(await sv.session(), { wait: -1 });
const markIn = (text) => /\[again [0-9a-f ]+\]/.exec(text)?.[0];
/** GitHub breaks off while it saves, and nothing arrives. */
const lose = (sv, args) => quiet(() => {
  sv.hub.beforeCommit = () => { sv.hub.beforeCommit = null; throw new GitHubError("GitHub is not answering properly (502). Try again shortly.", 502); };
  return call(sv, "update_doc", args);
});

test("two sessions save in the same second: 2mem does the second one itself, in both ways GitHub has to say it", async () => {
  for (const olderWords of [false, true]) {
    const sv = await service(FILES);
    sv.hub.olderWords = olderWords;
    sv.hub.beforeCommit = () => { sv.hub.beforeCommit = null; sv.hub.push({ "concept/garden.md": note({ title: "Garden", body: "Beds and paths." }) }); };
    assert.match(await call(sv, "update_doc", add("A hoe.")), /^Saved/);
    assert.equal(sv.hub.text("reference/tools.md").split("A hoe.").length, 2, "once");
    assert.match(sv.hub.text("concept/garden.md"), /paths/, "the other save is still there");
    assert.deepEqual(rows(sv), []);
    await later(sv);
    assert.deepEqual(await texts(sv), []);
  }
});

test("a lost save that is done again in other words: with its mark the message goes, before and after it was told", async () => {
  for (const told of [false, true]) {
    const sv = await service(FILES);
    const mark = markIn(await lose(sv, add("A hoe.")));
    assert.match(mark, /^\[again [0-9a-f]{8}\]$/);
    if (told) { await later(sv); assert.equal((await texts(sv)).length, 1); }
    assert.match(await call(sv, "update_doc", add("One hoe.", `Tools bought ${mark}`)), /^Saved/);
    assert.deepEqual(rows(sv), []);
    await later(sv);
    assert.deepEqual(await texts(sv), []);
    assert.ok(!sv.hub.now.message.includes("[again"), "it is not for the history");
    assert.match(sv.hub.now.message, /Tools bought/);
  }
});

test("without the mark, or with another one, the message stays: it can have been somebody else's save", async () => {
  for (const reason of [undefined, "Again [again 00000000]", "I did it again"]) {
    const sv = await service(FILES);
    await lose(sv, add("A hoe."));
    assert.match(await call(sv, "update_doc", add("A rake.", reason)), /^Saved/);
    await later(sv);
    assert.equal((await texts(sv)).length, 1, String(reason));
  }
});

test("a try that fails again carries the marks of all of them, and the one that works settles them all", async () => {
  const sv = await service(FILES);
  const first = markIn(await lose(sv, add("A hoe.")));
  const second = markIn(await lose(sv, add("One hoe.", `Again ${first}`)));
  assert.match(second, /^\[again [0-9a-f]{8} [0-9a-f]{8}\]$/);
  await later(sv);
  assert.equal((await texts(sv)).length, 2);
  await keep(sv.db, [{ key: "other", text: "Something else." }]);
  assert.match(await call(sv, "update_doc", add("The hoe.", second)), /^Saved/);
  assert.deepEqual(await texts(sv), ["Something else."]);
});

test("a try that is refused does not take the message away", async () => {
  const sv = await service(FILES);
  const mark = markIn(await lose(sv, add("A hoe.")));
  assert.match(await call(sv, "update_doc", { changes: [{ doc: "Tools", edits: [{ op: "replace", find: "not there", with: "x" }] }], reason: mark }), /^NOT SAVED/);
  await later(sv);
  assert.equal((await texts(sv)).length, 1);
});

test("the change turns out to be there already: settled as well", async () => {
  const sv = await service(FILES);
  const set = (reason) => ({ changes: [{ doc: "Tools", edits: [{ op: "set", field: "status", value: "draft" }] }], ...(reason && { reason }) });
  const mark = markIn(await lose(sv, set()));
  await later(sv);
  assert.equal((await texts(sv)).length, 1);
  sv.hub.push({ "reference/tools.md": note({ type: "reference", title: "Tools", status: "draft", body: "A spade." }) });
  assert.match(await call(sv, "update_doc", set(`Again ${mark}`)), /Nothing changed/);
  assert.deepEqual((await texts(sv)).filter((t) => t.startsWith("Not saved")), []);
});

test("a save that was cut off gave no answer, so the message itself tells an AI the mark, and the person's page does not", async () => {
  const sv = await service(FILES);
  const s = await sv.session();
  const cut = new Promise((stop) => { s.gh.commit = async () => { stop(); return new Promise(() => {}); }; });
  callTool(s, "update_doc", add("A hoe."));
  await cut; await new Promise((r) => setTimeout(r, 20));
  await later(sv);
  assert.ok(!(await texts(sv))[0].includes("[again"));
  const mark = markIn(await call(sv, "find_docs"));
  assert.ok(mark);
  assert.match(await call(sv, "update_doc", add("One hoe.", mark)), /^Saved/);
  assert.deepEqual(await texts(sv), []);
});

test("done again in a way that needs a yes: the message goes with the yes, not before it", async () => {
  const { answerAsk } = await import("../src/save.js");
  const sv = await service(FILES);
  const mark = markIn(await lose(sv, add("A hoe.")));
  await later(sv);
  await call(sv, "delete_doc", { doc: "Garden", reason: `Not needed ${mark}` });
  assert.equal((await texts(sv)).length >= 1, true);
  const ask = sv.db.db.prepare("SELECT id, detail FROM asks WHERE state = 'waiting'").get();
  assert.ok(ask && !ask.detail.includes("[again"));
  const lost = async () => (await texts(sv)).filter((t) => t.startsWith("Not saved")).length;
  assert.equal(await lost(), 1);
  await answerAsk(await sv.session(), ask.id, true);
  assert.equal(sv.hub.text("concept/garden.md"), undefined);
  assert.equal(await lost(), 0);
});

test("through the real entrance: GitHub cannot be reached, 2mem is paused, and the log", () => quiet(async () => {
  const t = await setup({ "_meta/settings.md": `${SETTINGS}\n## Ledger\n\n- on\n`, ...FILES }), claude = await t.connect("Claude");
  await claude.use("find_docs");
  const lost = async () => JSON.parse((await t.meta("findings")) ?? '{"items":[]}').items.filter((i) => i.text.startsWith("Not saved")).length;
  const late = async () => lookAtSaves(await t.session(), { wait: -1 });
  const down = async (args) => { t.hub.down = true; try { return await claude.use("update_doc", args); } finally { t.hub.down = false; } };

  const one = await down(add("A hoe."));
  assert.ok(one.error); assert.match(one.text, /^NOT CONFIRMED/);
  await late(); assert.equal(await lost(), 1);
  assert.match((await claude.use("update_doc", add("One hoe.", `Tools ${markIn(one.text)}`))).text, /^Saved/);
  assert.equal(await lost(), 0);

  // Done again while the day's allowance is used up: it waits, and the message goes when it is saved.
  const two = await down(add("A rake."));
  await late(); assert.equal(await lost(), 1);
  t.day.over = true;
  await claude.use("update_doc", add("One rake.", `Tools ${markIn(two.text)}`));
  t.day.over = false;
  assert.ok(!t.hub.text("reference/tools.md").includes("One rake."));
  await t.night();
  assert.ok(t.hub.text("reference/tools.md").includes("One rake."));
  assert.equal(await lost(), 0);

  const log = (await t.db.prepare("SELECT what, why FROM events").all()).results;
  assert.ok(log.some((e) => e.what === "saved")); assert.ok(log.every((e) => !String(e.why).includes("[again")), JSON.stringify(log));
}));

test("what counts as a mark", () => {
  assert.deepEqual(againIn({ reason: "x [again 1a2b3c4d 00ff00ff] y [again ABCDEF12]" }), ["1a2b3c4d", "00ff00ff", "abcdef12"]);
  for (const reason of [undefined, 5, "", "again 1a2b3c4d", "[again]", "[again 1a2b]", "[again 1a2b3c4dd]", "[again and again]"]) assert.deepEqual(againIn({ reason }), []);
  assert.deepEqual(againIn(undefined), []);
  assert.equal(withoutMark("Bought [again 1a2b3c4d]"), "Bought");
  assert.equal(withoutMark("[again and again]"), "[again and again]");
});
