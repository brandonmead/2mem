// The day's free allowance: what 2mem counts, when it warns, and what it puts off when little is left.
import assert from "node:assert/strict";
import test from "node:test";
import { addUp, count, forgetUse, isSaving, meter, useToday, warnOfUse } from "../src/use.js";
import { loadMeta, setMeta } from "../src/store.js";
import { FakeD1, note } from "./fakes.js";
import { setup } from "./setup.js";

const AT = Date.UTC(2026, 11, 21, 15, 30), DAY = 86_400_000;
const fill = (db, day, read, written = 0, calls = 1) => db.prepare("INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v").bind(`use ${day}`, JSON.stringify({ read, written, calls, by: { searches: [calls, read, written] } })).run();

test("everything done through the database is added up, whichever way it is asked", async () => {
  const db = new FakeD1();
  await loadMeta(db);
  const m = meter(db);
  await m.db.prepare("INSERT INTO meta (k, v) VALUES (?, 'x')").bind("a").run();
  await m.db.batch([m.db.prepare("INSERT INTO meta (k, v) VALUES ('b', 'y')"), m.db.prepare("SELECT v FROM meta WHERE k IN ('a', 'b')")]);
  assert.deepEqual(m.use, { read: 2, written: 2 });
  assert.equal(await m.db.prepare("SELECT v FROM meta WHERE k = ?").bind("a").first("v"), "x");
  assert.deepEqual({ ...await m.db.prepare("SELECT v FROM meta WHERE k = 'b'").first() }, { v: "y" });
  assert.equal(await m.db.prepare("SELECT v FROM meta WHERE k = 'none'").first(), null);
  assert.equal((await m.db.prepare("SELECT v FROM meta WHERE k IN ('a', 'b')").all()).results.length, 2);
  assert.deepEqual(m.use, { read: 6, written: 2 });
});

test("each day has one row, with every kind of work apart", async () => {
  const db = new FakeD1();
  await loadMeta(db);
  await addUp(db, "searches", { read: 4000, written: 0 }, 1, AT).run();
  await addUp(db, "searches", { read: 3000, written: 0 }, 1, AT).run();
  await addUp(db, "work in the background", { read: 10, written: 5 }, 0, AT).run();
  const day = JSON.parse((await loadMeta(db))["use 2026-12-21"]);
  // Writing it down is a row as well.
  assert.deepEqual(day, { read: 7010, written: 8, calls: 2, by: { searches: [2, 7000, 2], "work in the background": [1, 10, 6] } });
  await addUp(db, "searches", { read: 1, written: 0 }, 1, AT + DAY).run();
  assert.equal(JSON.parse((await loadMeta(db))["use 2026-12-22"]).read, 1, "a new day begins at midnight UTC");
  await fill(db, "2026-12-10", 5);
  await forgetUse(db, AT).run();
  assert.deepEqual(Object.keys(await loadMeta(db)).filter((k) => k.startsWith("use ")), ["use 2026-12-21", "use 2026-12-22"]);
});

test("requests from strangers are counted one in ten, for ten, so that they cannot fill the day with counting", async () => {
  const db = new FakeD1();
  await loadMeta(db);
  const use = { kind: "sign-ins", every: 10, read: 5, written: 1 };
  await count(db, use, 1, 0.1); assert.deepEqual(Object.keys(await loadMeta(db)).filter((k) => k.startsWith("use ")), []);
  await count(db, use, 1, 0.09);
  const day = Object.entries(await loadMeta(db)).find(([k]) => k.startsWith("use "))[1];
  assert.deepEqual(JSON.parse(day), { read: 50, written: 11, calls: 10, by: { "sign-ins": [10, 50, 11] } });
});

test("the owner is told at half and at three quarters, once each, and not the day after", async () => {
  const db = new FakeD1();
  await loadMeta(db);
  const told = async () => JSON.parse((await loadMeta(db)).findings ?? '{"items":[]}').items.map((i) => i.text);
  const look = async (at = AT) => warnOfUse(db, await loadMeta(db), at);
  await look(); assert.deepEqual(await told(), []);
  await fill(db, "2026-12-21", 2_499_999); await look(); assert.deepEqual(await told(), []);
  await fill(db, "2026-12-21", 2_500_000); await look();
  assert.match((await told()).join("|"), /^Half of the free allowance[^|]*2\.5 million of 5 million rows read[^|]*Most of it went to searches\.[^|]*Nothing has to be done[^|]*in about 9 hours \(midnight UTC\)\.$/);
  const before = db.queries; await look(); assert.equal(db.queries - before, 1, "only reading what is there: nothing is written again");
  await fill(db, "2026-12-21", 100, 75_000); await look();
  assert.match((await told()).join("|"), /^Three quarters[^|]*75,000 of 100,000 rows written[^|]*put off until the new day[^|]*$/);
  await look(AT + DAY); assert.deepEqual(await told(), [], "a new day, and nothing to tell");
});

test("saving begins exactly at three quarters, of whichever part is used the most", async () => {
  const meta = (read, written, calls) => ({ "use 2026-12-21": JSON.stringify({ read, written, calls, by: {} }) });
  assert.equal(isSaving(meta(3_749_999, 0, 0), AT), false); assert.equal(isSaving(meta(3_750_000, 0, 0), AT), true);
  assert.equal(isSaving(meta(0, 75_000, 0), AT), true); assert.equal(isSaving(meta(0, 0, 75_000), AT), true);
  assert.equal(isSaving(meta(5_000_000, 0, 0), AT + DAY), false); assert.equal(isSaving({}, AT), false);
});

test("what is usual is said after three days, by the middle one", () => {
  const day = (read) => JSON.stringify({ read, written: 1, calls: 1, by: { searches: [1, read, 0] } });
  const meta = { "use 2026-12-21": day(1_000_000), "use 2026-12-20": day(500_000), "use 2026-12-19": day(4_900_000) };
  assert.equal(useToday(meta, AT).usual, "");
  meta["use 2026-12-18"] = day(250_000);
  assert.equal(useToday(meta, AT).usual, "On a usual day it is 10% (rows read from the database).");
  assert.deepEqual(useToday(meta, AT).parts[0], { name: "rows read from the database", share: 20, used: "1 million", of: "5 million" });
});

test("a whole 2mem counts its own day, shows it to the owner, and never makes an AI wait for it", async () => {
  const t = await setup({ "concept/soil.md": note({ title: "Soil", body: "Clay." }) });
  const claude = await t.connect("Claude");
  await claude.use("find_docs", { query: "clay" }); await claude.use("read_doc", { doc: "Soil" });
  const key = `use ${new Date().toISOString().slice(0, 10)}`, day = JSON.parse(await t.meta(key));
  assert.equal(day.by.searches[0], 1); assert.equal(day.by["reading documents"][0], 1); assert.ok(day.read > 0 && day.written > 0);
  assert.match((await t.page("/settings")).text, /Today's free allowance: 0% used|Today&#39;s free allowance: 0% used/);
  // The count cannot be written: the AI does not notice.
  await setMeta(t.db, key, "broken").run();
  assert.match((await claude.use("find_docs", { query: "clay" })).text, /Soil/);
  assert.equal(await t.meta(key), "broken");
});

test("at three quarters what can wait does wait, saves go on, and the next day it is done", async () => {
  const t = await setup({ "concept/soil.md": note({ title: "Soil", body: "Clay." }) });
  const claude = await t.connect("Claude");
  await claude.use("find_docs");
  await setMeta(t.db, "roughen", "yes").run();
  await fill(t.db, "2026-12-21", 4_000_000);
  await t.tick(5, 12);
  assert.equal(await t.meta("roughen"), "yes", "put off"); assert.match(await t.meta("findings"), /Three quarters/);
  await fill(t.db, new Date().toISOString().slice(0, 10), 4_000_000);
  assert.match((await t.page("/")).text, /80% used[\s\S]*2mem is saving what is left/);
  assert.match((await claude.use("create_doc", { docs: [{ type: "concept", title: "Sand", description: "About sand.", area: "home", body: "Fine." }], reason: "asked" })).text, /Created|Saved/);
  await t.db.prepare("DELETE FROM meta WHERE k LIKE 'use %'").run();
  await t.tick(6, 12);
  assert.equal(await t.meta("roughen"), undefined, "done on the new day");
});
