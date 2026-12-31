// Found in the second round of testing 2.0.0 for reliability: what was said to be saved and was not, or the other way round,
// when an answer gets lost, a run is cut off, or the work is done at night.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { SETTINGS, note } from "./fakes.js";
import { setup, used } from "./setup.js";
import { checkRegularly, lookAtSaves } from "../src/check.js";
import { fileEvents, happened } from "../src/events.js";
import { setMeta } from "../src/store.js";

const ON = `${SETTINGS}\n## Ledger\n\n- on\n`;
const make = (title, more = {}) => ({ docs: [{ type: "concept", title, description: `About ${title}.`, area: "home", body: `The text of ${title}.`, ...more }] });
const append = (doc, text) => ({ changes: [{ doc, edits: [{ op: "append", text }] }] });
const answer = (id, value = "accepted") => ({ changes: [{ doc: `suggestion:${id}`, edits: [{ op: "set", field: "status", value }] }] });
const quiet = async (work) => { const { error, warn } = console; console.error = console.warn = () => {}; try { return await work(); } finally { Object.assign(console, { error, warn }); } };

/** A 2mem with the ledger on, one personal AI and one agent that may suggest changes in the area home. */
async function world(files = {}) {
  const t = await setup({ "_meta/settings.md": ON, "concept/log.md": note({ title: "Log", body: "Start." }), "concept/soil.md": note({ title: "Soil", body: "Clay." }),
    "grant/home.md": note({ type: "grant", title: "Home", status: "given", more: "agent: researcher\naccess: write\nareas:\n  - home\n" }), ...files });
  const mine = await t.connect("Claude"), agent = await t.connect("Robot");
  await mine.use("find_docs");
  await t.page("/apps", { id: agent.id, do: "agent", name: "Researcher", sure: "yes" });
  await mine.use("find_docs");
  const all = async (sql, ...v) => (await t.db.prepare(sql).bind(...v).all()).results;
  return { ...t, mine, agent, all, body: (path) => t.hub.text(path)?.split("---\n").pop().trim(), found: async () => JSON.parse(await t.meta("findings") ?? '{"items":[]}').items.map((i) => i.text),
    suggested: async () => (await all("SELECT id FROM asks WHERE state = 'suggested' ORDER BY created DESC"))[0]?.id };
}
const pause = (t) => { t.day.over = true; };

// --- L1: an answer that was given while 2mem was paused ---

test("a yes in a chat, carried out at night, that fails is told as not saved, and is not counted as saved", () => quiet(async () => {
  const t = await world();
  await t.agent.use("update_doc", append("Log", "Found by the agent."));
  const id = await t.suggested();
  pause(t);
  // Something else for the same document was sent first, so the suggestion is about an older version by then.
  await t.mine.use("update_doc", append("Log", "Bought sand."));
  assert.match((await t.mine.use("update_doc", answer(id))).text, /^WAITING, NOT SAVED YET: "Your answer to a suggestion"/);
  await t.night();
  assert.equal(t.body("concept/log.md"), "Start.\n\nBought sand.");
  assert.match(await t.meta("news"), /^The change that waited while 2mem was paused is saved now\.$/);
  const found = await t.found();
  assert.equal(found.length, 1); assert.match(found[0], /^Not saved: "Your answer to: Change "Log"", sent by Claude on [^\n]*Why: The document was changed since this was suggested, so nothing was saved\./);
  // What is kept for the owner is the text of the suggestion, not its number.
  const link = /\/waiting\/\w+/.exec((await t.page("/")).text)[0];
  assert.match((await t.page(link)).text, /Found by the agent\./);
}));

test("a yes in a chat, carried out at night while GitHub is away for a moment, is saved a minute later, and only then", () => quiet(async () => {
  const t = await world(), real = t.hub.fetcher;
  await t.agent.use("update_doc", append("Log", "Found by the agent."));
  const id = await t.suggested();
  pause(t); await t.mine.use("update_doc", answer(id));
  let away = 1;
  globalThis.fetch = async (url, init = {}) => (String(init.body).includes("createCommitOnBranch") && away-- > 0 ? new Response("bad gateway", { status: 502 }) : real(url, init));
  await t.night();
  assert.equal(t.body("concept/log.md"), "Start.\n\nFound by the agent.");
  assert.deepEqual(await t.found(), []); assert.equal(await t.meta("news"), undefined, "nothing was counted as saved before it was");
  assert.equal(await t.rows(), "2 done");
}));

test("an accepted suggestion survives one error of the database", () => quiet(async () => {
  const t = await world();
  await t.agent.use("update_doc", append("Log", "Found by the agent.")); await t.agent.use("create_doc", make("Sand"));
  await t.page("/suggestions", [...(await t.all("SELECT id FROM asks WHERE state = 'suggested'")).map((r) => ["id", r.id]), ["answer", "yes"]]);
  const { prepare } = t.env.DB; let n = 0;
  t.env.DB.prepare = (sql) => { if (/FROM baseline WHERE path/.test(sql) && n++ === 0) throw new Error("D1_ERROR: Network connection lost."); return prepare(sql); };
  for (let m = 1; m < 6; m++) await t.tick(m);
  assert.equal(n > 1, true); assert.equal(t.body("concept/log.md"), "Start.\n\nFound by the agent."); assert.deepEqual(await t.found(), []);
}));

test("a no in a chat, carried out at night, is counted; one that came too late is told", () => quiet(async () => {
  const t = await world();
  await t.agent.use("update_doc", append("Log", "Found by the agent."));
  const id = await t.suggested();
  pause(t); await t.mine.use("update_doc", answer(id, "refused"));
  await t.night(3);
  assert.equal(await t.rows(), "1 declined, 1 done"); assert.match(await t.meta("news"), /^The change that waited/); assert.deepEqual(await t.found(), []);
}));

// --- L2: a change whose text the other storage does not show yet ---

test("a change that was set aside stays there until its text was read", () => quiet(async () => {
  const t = await world(), { get } = t.kv;
  pause(t);
  await t.mine.use("create_doc", make("Roof")); await t.mine.use("update_doc", append("Roof", "Part two.")); await t.mine.use("update_doc", append("Log", "Entry."));
  let blind = 2;
  t.kv.get = async function (k, type) { return k.startsWith("change:") && JSON.parse(this.all.get(k)?.value ?? "{}").tool === "create_doc" && blind-- > 0 ? null : get.call(this, k, type); };
  t.day.over = false; await t.tick(0);
  assert.equal(t.kv.of("change:").length, 3, "nothing is taken before the first one can be read, so the order stays");
  await t.night();
  assert.equal(t.body("concept/roof.md"), "The text of Roof.\n\nPart two."); assert.equal(t.body("concept/log.md"), "Start.\n\nEntry.");
  assert.deepEqual(await t.found(), []); assert.equal(t.kv.of("change:").length, 0);
}));

// --- L3 to L8, L15: did this call arrive? ---

const remove = (doc) => ({ doc });
const item = (title, status) => note({ type: "item", title, status, body: `About ${title}.` });
/** GitHub does not answer the next saves. `arrives`: they are there all the same. `list`: nor does it say which saves there are. `how`: what comes instead. */
function lose(t, { times = 1, arrives = true, list = false, how = () => new Response("bad gateway", { status: 502 }) } = {}) {
  const real = t.hub.fetcher, at = { commits: times, list };
  globalThis.fetch = async (url, init = {}) => {
    if (String(init.body).includes("createCommitOnBranch") && at.commits-- > 0) { if (arrives) await real(url, init); return how(); }
    if (at.list && /\/commits\?.*since=/.test(url)) return how();
    return real(url, init);
  };
  return at;
}
const timeout = () => { throw new DOMException("too long", "TimeoutError"); };
/** An answer after which nothing can still arrive, which a 502 does not promise. */
const broken = () => new Response("error", { status: 500 });
/** What a page says, also when it says it on the next one. */
const said = (r) => r.text + (r.cookie ? Buffer.from(/=([^;]*)/.exec(r.cookie)[1], "base64").toString() : "");
/** As if so many seconds have gone by for what is being carried out. */
const age = (t, by = 3600) => t.db.prepare("UPDATE meta SET v = (SELECT json_group_object(key, json(CASE WHEN value ->> '$.at' IS NULL THEN value ELSE json_set(value, '$.at', (value ->> '$.at') - ?) END)) FROM json_each(meta.v)) WHERE k = 'working'").bind(by).run();
/** What was left in the list of saves is looked at, as the work in the background does after three minutes. */
const look = async (t) => lookAtSaves(await t.session(), { wait: -1 });
const commits = (t, path) => t.hub.commits.filter((c) => c.changed.includes(path)).length;
const version = async (t) => /name="version" value="([^"]*)"/.exec((await t.page("/settings")).text)[1];
const WIDER = ON.replace("- home:", "- garden: outside\n- home:");

test("every save can be recognized: by a line made from the call, not in the title, and not shown to an AI", async () => {
  const t = await world();
  await t.mine.use("create_doc", { ...make("Sand"), reason: "asked for it" });
  assert.match(t.hub.now.message, /^Create concept\/sand\.md\n\nasked for it\n\nCall [0-9a-f]{12} \d+\n\nAI: Claude$/);
  await t.mine.use("update_doc", { changes: [{ doc: "Sand", edits: [{ op: "rename", title: "Gravel" }] }] });
  assert.match(t.hub.now.message, /^Rename [^\n]*\n\nCall [0-9a-f]{12} \d+\n\nAI: Claude$/);
  const { text } = await t.mine.use("read_doc", { doc: "Gravel", show: "history" });
  assert.match(text, /Create concept\/sand\.md \(asked for it; AI: Claude\)/); assert.ok(!/Call [0-9a-f]/.test(text), text);
  await t.page("/settings", { text: WIDER, version: await version(t) });
  assert.match(t.hub.now.message, /^Change the 2mem settings\n\nCall [0-9a-f]{12} \d+\n\nBy the owner/);
  assert.equal((await t.all("SELECT * FROM saves")).length, 0);
});

test("a yes on the page whose answer got lost: it says what became of it", () => quiet(async () => {
  const start = async () => {
    const t = await world(), ask = await t.mine.use("delete_doc", remove("Soil"));
    return { ...t, yes: () => t.page(/\/approve\/[\w-]+/.exec(ask.text)[0], { answer: "yes" }) };
  };
  const there = await start(); lose(there);
  assert.match((await there.yes()).text, /Done[\s\S]*is saved/); assert.equal(await there.rows(), "1 done"); assert.equal(there.hub.text("concept/soil.md"), undefined);

  const not = await start(); lose(not, { arrives: false, how: broken });
  assert.match((await not.yes()).text, /nothing was changed/); assert.equal(await not.rows(), "1 failed");
  assert.equal((await not.all("SELECT * FROM saves")).length, 0, "it was told, so nobody looks after it");

  for (const [arrives, how, list] of [[true, undefined, true], [false, undefined, true], [false, timeout, false], [false, undefined, false]]) {
    const t = await start(), at = lose(t, { arrives, list, ...(how && { how }) }), page = await t.yes();
    assert.match(page.text, /checking whether it was saved[\s\S]*Look again in a few minutes/); assert.ok(!/nothing was changed/.test(page.text));
    assert.equal(await t.rows(), "1 working");
    at.list = false; await t.tick(1); assert.equal(await t.rows(), "1 working", "not yet");
    await age(t, 200); await t.tick(2);
    assert.equal(await t.rows(), arrives ? "1 done" : "1 waiting");
    assert.deepEqual((await t.found()).map((x) => x.slice(0, 29)), arrives ? [] : ["Your yes was not carried out:"]);
  }
}));

test("the database fails right after a yes was carried out: the page says it is saved, and it is written down later", () => quiet(async () => {
  const t = await world(), ask = await t.mine.use("delete_doc", remove("Soil")), { prepare } = t.env.DB;
  t.env.DB.prepare = (sql) => { if (/UPDATE asks SET state = \?, result = \? WHERE id = \?$/.test(sql)) throw new Error("D1_ERROR: Network connection lost."); return prepare(sql); };
  assert.match((await t.page(/\/approve\/[\w-]+/.exec(ask.text)[0], { answer: "yes" })).text, /Done/);
  t.env.DB.prepare = prepare; assert.equal(await t.rows(), "1 working");
  await age(t); await t.tick(1); assert.equal(await t.rows(), "1 done"); assert.deepEqual(await t.found(), []);
}));

test("suggested tasks and a grant, answered on the page, when GitHub's answer got lost", () => quiet(async () => {
  const start = () => world({ "item/pond.md": item("Pond", "suggested"), "item/fence.md": item("Fence", "suggested") });
  const tasks = (t) => t.page("/suggestions", [["item", "/item/pond.md"], ["item", "/item/fence.md"], ["answer", "yes"]]), grant = (t) => t.page("/grants", { path: "grant/home.md" });
  for (const [press, path, good, bad] of [[tasks, "item/pond.md", /2 tasks accepted/, /Not changed: /], [grant, "grant/home.md", /The grant is ended/, /The grant was not ended/]]) {
    for (const how of [broken, () => { throw new TypeError("network"); }]) {
      const yes = await start(), n = commits(yes, path); lose(yes, how && { how });
      assert.match(said(await press(yes)), good); assert.equal(commits(yes, path), n + 1);
      const no = await start(); lose(no, { arrives: false, ...(how && { how }) });
      assert.match((await press(no)).text, bad); assert.equal((await no.all("SELECT * FROM saves")).length, 0);
    }
    for (const arrives of [true, false]) {
      const t = await start(), at = lose(t, { arrives, list: true });
      assert.match((await press(t)).text, /Not known yet[\s\S]*2mem is checking whether it was saved/);
      at.list = false; await look(t);
      const found = await t.found();
      assert.equal(found.length, arrives ? 0 : 1);
      if (!arrives) assert.match(found[0], /^Not saved: "[^"]*", by you, on your 2mem page, on [\s\S]*do it again there\.$/);
    }
  }
}));

test("the settings, when GitHub's answer got lost: what was typed is not lost, and nothing false is said", () => quiet(async () => {
  for (const [opts, says] of [[{}, /Your settings are saved/], [{ arrives: false }, /Not known yet[\s\S]*- garden: outside|- garden: outside[\s\S]*Not known yet/], [{ arrives: false, how: broken }, /not answering properly[\s\S]*- garden: outside|- garden: outside[\s\S]*not answering properly/], [{ list: true }, /Not known yet/]]) {
    const t = await world(), v = await version(t); lose(t, opts);
    assert.match((await t.page("/settings", { text: WIDER, version: v })).text, says);
  }
}));

test("the same call again after NOT CONFIRMED: when the first one arrived, nothing is done twice", () => quiet(async () => {
  for (const args of [["update_doc", append("Log", "Bought sand.")], ["create_doc", make("Trip", { area: "health", confidential: true })],
    ["create_doc", { docs: [...make("Trip", { confidential: true }).docs, ...make("Bag").docs] }]]) {
    const t = await world(), n = t.hub.commits.length;
    lose(t); assert.match((await t.mine.use(...args)).text, /^NOT CONFIRMED/);
    const r = await t.mine.use(...args);
    assert.ok(!r.error); assert.match(r.text, /^Already saved: "/); assert.equal(t.hub.commits.length, n + 1);
    // Told once. The same call after another one is another change.
    if (args[0] === "update_doc") {
      await t.mine.use("update_doc", append("Log", "Sold it."));
      assert.match((await t.mine.use(...args)).text, /^Saved/); assert.equal(t.body("concept/log.md"), "Start.\n\nBought sand.\n\nSold it.\n\nBought sand.");
    }
    await look(t); assert.deepEqual(await t.found(), []);
  }
  const not = await world(); lose(not, { arrives: false }); await not.mine.use("update_doc", append("Log", "Bought sand."));
  assert.match((await not.mine.use("update_doc", append("Log", "Bought sand."))).text, /^Saved/);
  const away = await world(), n = away.hub.commits.length; lose(away, { list: true }); await away.mine.use("update_doc", append("Log", "Bought sand."));
  assert.match((await away.mine.use("update_doc", append("Log", "Bought sand."))).text, /^NOT CONFIRMED\. GitHub cannot be reached, so 2mem cannot tell/); assert.equal(away.hub.commits.length, n + 1);
}));

test("deleted through 2mem, which could not write it down: the regular check stays quiet about it, and tells the rest", () => quiet(async () => {
  const t = await world({ "concept/lime.md": note({ title: "Lime", body: "White." }) }), known = async () => (await t.all("SELECT * FROM baseline WHERE path LIKE 'concept/%'")).length;
  await t.tick(1); await checkRegularly(await t.session());
  assert.equal(await known(), 3);
  const ask = await t.mine.use("delete_doc", remove("Soil")), { batch } = t.env.DB;
  t.env.DB.batch = (all) => { if (t.hub.text("concept/soil.md") === undefined) { t.env.DB.batch = batch; throw new Error("D1_ERROR: Network connection lost."); } return batch(all); };
  await t.page(/\/approve\/[\w-]+/.exec(ask.text)[0], { answer: "yes" });
  t.hub.push({ "concept/lime.md": null });
  await t.mine.use("find_docs"); assert.equal(await known(), 3, "nothing was written down");
  await checkRegularly(await t.session());
  const found = await t.found(); assert.equal(found.length, 1); assert.match(found[0], /^Deleted, or given another file name, but not through 2mem: "Lime"/);
  assert.equal(await known(), 1);
}));

test("a yes in a chat for what was answered already: just that, without an error", () => quiet(async () => {
  const t = await world(), say = async (id, v) => t.mine.use("update_doc", answer(id, v));
  await t.agent.use("update_doc", append("Log", "Found by the agent.")); const id = await t.suggested();
  await t.page("/suggestions", [["id", id], ["id", "nothing-like-this"], ["answer", "yes"]]);
  let r = await say(id); assert.ok(!r.error); assert.match(r.text, /^Accepted before, and being saved: Change "Log"/);
  await t.tick(1); r = await say(id); assert.ok(!r.error); assert.match(r.text, /^Accepted before, and saved: Change "Log"\./);
  assert.equal(t.body("concept/log.md"), "Start.\n\nFound by the agent.");
  await t.agent.use("create_doc", make("Sand")); const two = await t.suggested(); await say(two, "refused");
  r = await say(two, "refused"); assert.ok(!r.error); assert.match(r.text, /^Refused before: [^\n]*Sand/);
  r = await say(two); assert.ok(r.error, "a yes after a no is another answer"); assert.match(r.text, /no longer waits/);
}));

test("a no after a try of which nobody knows whether it arrived", () => quiet(async () => {
  for (const chat of [false, true]) for (const [arrives, list, says, then] of [[true, false, /1 was saved already\. To undo it/, "done"], [false, false, /Nothing (?:was changed there|of that was changed)/, "declined"], [true, true, /2mem is checking that/, "declined"], [false, true, /2mem is checking that/, "declined"]]) {
    const t = await world();
    await t.agent.use("update_doc", append("Log", "Found by the agent.")); const id = await t.suggested();
    const at = lose(t, { arrives, list: true }); await t.page("/suggestions", { id, answer: "yes" });
    assert.equal(await t.rows(), "1 accepted");
    at.list = list;
    const text = said(chat ? await t.mine.use("update_doc", answer(id, "refused")) : await t.page("/suggestions", { id, answer: "no" }));
    assert.match(text, says); if (list) assert.ok(!/Nothing (?:was changed|of that)/.test(text), text);
    assert.equal(await t.rows(), `1 ${then}`);
    at.list = false; await age(t, 200); await t.tick(1); await t.tick(2);
    assert.equal(await t.rows(), arrives ? "1 done" : "1 declined"); assert.equal(commits(t, "concept/log.md"), arrives ? 2 : 1);
    const found = await t.found(); assert.equal(found.length, arrives && list ? 1 : 0);
    if (found.length) assert.match(found[0], /^You said no to "Change "Log"" from Researcher, but it had been saved before that\. To undo it/);
    assert.equal(await t.meta("working"), undefined);
  }
  // One that was never tried costs no look.
  const t = await world(); await t.agent.use("create_doc", make("Sand")); const id = await t.suggested();
  t.hub.calls.length = 0; await t.page("/suggestions", { id, answer: "no" }); assert.ok(!t.hub.calls.some((c) => c.endsWith("/commits")));
}));

// --- L9 to L11, L13, L14 ---

test("a save that lost to another one and is refused after that leaves nothing to look after", () => quiet(async () => {
  const t = await world(), change = { changes: [{ doc: "Log", edits: [{ op: "replace", find: "Start.", with: "Begin." }] }] };
  t.hub.beforeCommit = () => { t.hub.beforeCommit = null; t.hub.push({ "concept/log.md": note({ title: "Log", body: "Something else." }) }); };
  assert.match((await t.mine.use("update_doc", change)).text, /^NOT SAVED/);
  assert.equal((await t.all("SELECT * FROM saves")).length, 0);
  await look(t); assert.deepEqual(await t.found(), []);
}));

test("settings that lost to another save and are refused after that are not reported as cut off later", () => quiet(async () => {
  const t = await world(), version = /name="version" value="([^"]*)"/.exec((await t.page("/settings")).text)[1], text = `${ON}\n## Regular check\n\n- weekly\n`;
  t.hub.beforeCommit = () => { t.hub.beforeCommit = null; t.hub.push({ "_meta/settings.md": `${ON}\nOther.\n` }); };
  assert.match((await t.page("/settings", { text, version })).text, /Nothing was saved, because your settings were changed somewhere else/);
  assert.equal((await t.all("SELECT * FROM saves")).length, 0); await look(t); assert.deepEqual(await t.found(), []);
}));

test("the change is saved and then something fails: the answer says that it is saved", () => quiet(async () => {
  // While the answer is put together, and while something else is added to it.
  for (const sql of [/INSERT INTO meta \(k, v\) VALUES \(\?, \?\)/, /DELETE FROM meta WHERE k = 'news'/]) {
    const t = await world(), n = t.hub.commits.length, { prepare } = t.env.DB; let failed = 0;
    await t.db.prepare("DELETE FROM meta WHERE k = 'first'").run(); await setMeta(t.db, "news", "Something new.").run();
    t.env.DB.prepare = (q) => { const st = prepare(q); return t.hub.commits.length > n && sql.test(q) ? { bind: (...v) => (v[0] === "first" || sql.source.includes("news") ? { run: async () => { failed++; throw new Error("D1_ERROR: Network connection lost."); } } : st.bind(...v)) } : st; };
    const r = await t.mine.use("create_doc", make("Sand"));
    assert.equal(failed, 1); assert.equal(t.hub.commits.length, n + 1);
    assert.ok(!r.error, r.text); assert.match(r.text, /^Saved: "?Create concept\/sand\.md[\s\S]*Do not send it again/); assert.ok(!/NOT/.test(r.text), r.text);
  }
}));

test("the same thing on another day of the owner, or after the last one is in a file, has a line of its own", async () => {
  const t = await world(), zone = "America/New_York", midnight = Date.UTC(2026, 11, 11, 5); // where the owner is
  await t.db.prepare("DELETE FROM events").run(); await setMeta(t.db, "zone", zone).run();
  const say = (at) => happened(t.db, { who: "Claude", what: "saved", title: "Sand", zone }, at), rows = async () => (await t.all("SELECT id, n FROM events ORDER BY id")).map((r) => [r.id - midnight, r.n]);
  await say(midnight - 2000); await say(midnight - 1000); await say(midnight); await say(midnight + 1000);
  assert.deepEqual(await rows(), [[-2000, 2], [0, 2]]);
  await fileEvents(await t.session());
  assert.match(t.hub.text("_meta/events/2026-12-10.md"), /Claude, saved: Sand \(2 times\)\n$/);
  await setMeta(t.db, "filed", String(midnight + 1500)).run(); await say(midnight + 2000);
  assert.deepEqual(await rows(), [[-2000, 2], [0, 2], [2000, 1]]);
});

test("a change from a paused day that the owner refused before is told as not saved, and not counted", () => quiet(async () => {
  const t = await world(), ask = await t.mine.use("delete_doc", remove("Soil"));
  await t.page(/\/approve\/[\w-]+/.exec(ask.text)[0], { answer: "no" });
  pause(t); await t.mine.use("delete_doc", remove("Soil")); await t.mine.use("update_doc", append("Log", "Entry."));
  await t.night();
  assert.equal(await t.rows(), "1 declined, 1 done, 1 unsaved"); assert.match(await t.meta("news"), /^The change that waited while 2mem was paused is saved now\.$/);
  const found = await t.found(); assert.equal(found.length, 1); assert.match(found[0], /^Not saved: "Delete Soil", sent by Claude on [^\n]*Why: You said no to exactly this earlier, so it was not saved\./);
}));

// --- L12: Cloudflare allows 50 visits to the database and 50 requests to GitHub in one run. See setup.js ---

const TEN = Array.from({ length: 10 }, (_, i) => i);
const ten = Object.fromEntries(TEN.map((i) => [`concept/n${i}.md`, note({ title: `N ${i}`, body: `Text ${i}. See [N ${(i + 1) % 10}](/concept/n${(i + 1) % 10}.md).` })]));
/** Nothing may come near the limit: a save can lose to another one twice, and then starts again. */
const light = (what, most = 25) => { const { database, outside } = used(); assert.ok(database <= most && outside <= 30, `${what}: ${database} visits, ${outside} requests`); };

test("ten documents that were renamed and then deleted come back in one save", () => quiet(async () => {
  const t = await world(ten), version = t.hub.now.oid.slice(0, 10);
  for (const i of TEN) assert.match((await t.mine.use("update_doc", { changes: [{ doc: `N ${i}`, edits: [{ op: "rename", title: `M ${i}` }] }] })).text, /^Saved/);
  for (const i of TEN) await t.page(/\/approve\/[\w-]+/.exec((await t.mine.use("delete_doc", remove(`M ${i}`))).text)[0], { answer: "yes" });
  const r = await t.mine.use("update_doc", { changes: TEN.map((i) => ({ doc: `/concept/n${i}.md`, edits: [{ op: "restore", version }] })) });
  assert.match(r.text, /^Saved/); light("ten back");
  for (const i of TEN) assert.match(t.hub.text(`concept/n${i}.md`), new RegExp(`Text ${i}\\.`));
}));

test("a change of ten documents that loses to others twice is still saved", () => quiet(async () => {
  const t = await world(ten); let n = 0;
  t.hub.beforeCommit = () => { if (n++ < 2) t.hub.push({ [`concept/other-${n}.md`]: note({ title: `Other ${n}` }) }); };
  assert.match((await t.mine.use("update_doc", { changes: TEN.map((i) => ({ doc: `N ${i}`, edits: [{ op: "append", text: "More." }] })) })).text, /^Saved/);
  assert.equal(n, 3); light("three tries", 40);
}));

test("who waits for a turn looks about once a second", () => quiet(async () => {
  const t = await world(), { setTimeout: wait } = globalThis, { now } = Date; let late = 0, looks = 0;
  await setMeta(t.db, "turn", { id: "other", until: now() + 60_000 }).run();
  Date.now = () => now() + late;
  globalThis.setTimeout = (f, ms, ...a) => { if (ms > 100 && ms < 2000) { late += ms; looks++; return wait(f, 0); } return wait(f, ms, ...a); };
  try { assert.match((await t.mine.use("update_doc", append("Log", "Entry."))).text, /^Saved/); } finally { Date.now = now; globalThis.setTimeout = wait; }
  assert.ok(looks >= 8 && looks <= 20, `${looks} looks`); light("a turn", 35);
}));

test("at night, twelve documents with one name, and one change with ten names that are taken", () => quiet(async () => {
  const t = await world(ten), { now } = Date, at = Math.floor(now() / 60_000) * 60_000; let k = 0;
  pause(t); Date.now = () => at + k++;
  try { for (const i of TEN) await t.mine.use("create_doc", make("Log", { body: `Entry ${i}.` })); } finally { Date.now = now; }
  await t.mine.use("create_doc", { docs: TEN.map((i) => ({ ...make(`N ${i}`).docs[0], body: `New ${i}.` })) });
  t.day.over = false; t.day.at = Infinity;
  for (let m = 0; m < 13; m++) { await t.tick(m); light(`minute ${m}`, 45); }
  const texts = [...t.hub.now.files.values()].join("\n"); for (const i of TEN) { assert.match(texts, new RegExp(`Entry ${i}\\.`)); assert.match(texts, new RegExp(`New ${i}\\.`)); }
}));

test("fifty suggested tasks are answered at once", () => quiet(async () => {
  const tasks = Array.from({ length: 50 }, (_, i) => `item/t${i}.md`), t = await world(Object.fromEntries(tasks.map((p, i) => [p, note({ type: "item", title: `T ${i}`, status: "suggested" })])));
  for (let m = 1; m < 6; m++) await t.tick(m);
  await t.page("/suggestions", [...tasks.map((p) => ["item", `/${p}`]), ["answer", "yes"]]); light("fifty tasks", 45);
  assert.equal([...t.hub.now.files.values()].filter((x) => /^status: queued$/m.test(x)).length, 50);
}));

test("upkeep tries out only a few of the joins it finds, and reads all it needs in few visits", () => quiet(async () => {
  // Twelve groups of three about one theme each. A hundred and one other documents link to them, so every join would be refused.
  const theme = (text) => /\btheme-(\d+)\b/.exec(text)?.[0] ?? text, numbers = (text, length) => { const h = Array.from({ length: Math.ceil(length / 32) }, (_, i) => createHash("sha256").update(`${i} ${text}`).digest()); return Array.from({ length }, (_, i) => h[i >> 5][i & 31] - 127.5); };
  const files = Object.fromEntries(Array.from({ length: 36 }, (_, i) => [`concept/k${i}.md`, note({ title: `K ${i}`, description: `About theme-${Math.floor(i / 3)}.`, body: `This is theme-${Math.floor(i / 3)}, ${numbers(`w${i}`, 12).join(" ")}.` })]));
  const links = Array.from({ length: 12 }, (_, i) => `[K ${i * 3}](/concept/k${i * 3}.md), [K ${i * 3 + 1}](/concept/k${i * 3 + 1}.md)`).join(", ");
  for (let i = 0; i < 101; i++) files[`record/r${i}.md`] = note({ type: "record", title: `R ${i}`, area: "work", body: `Day ${i}. ${links}` });
  const t = await world({ "_meta/settings.md": `${ON}\n## Upkeep\n\n- weekly\n`, ...files });
  for (let m = 1; m < 12; m++) await t.tick(m);
  t.env.AI = { run: async (_, { input, dimensions }) => ({ data: input.map((x, index) => ({ index, embedding: numbers(theme(x), dimensions) })) }) };
  await setMeta(t.db, "learning", "137").run(); await t.db.prepare("DELETE FROM meta WHERE k = 'upkeep'").run();
  for (let h = 1; h < 6; h++) for (let m = 1; m < 60; m += 2) { await t.tick(m, h); light(`${h}:${m}`); }
  assert.ok(JSON.parse(await t.meta("upkeep")).last, "it came to its end"); assert.equal((await t.all("SELECT * FROM asks")).length, 0);
  // What it had no time for is looked at the next time, and what cannot be joined is not.
  const [{ n }] = await t.all("SELECT count(*) AS n FROM meanings WHERE compared = sha AND path LIKE 'concept/k%'"); assert.ok(n >= 15 && n < 36, `${n} compared`);
}));

test("a document saved under another name after a pause has a line in the record of what happened, while that is kept", () => quiet(async () => {
  for (const on of [true, false]) {
    const t = await world(on ? {} : { "_meta/settings.md": SETTINGS });
    pause(t); await t.mine.use("create_doc", make("Soil", { body: "Sand." })); await t.night();
    assert.match((await t.found())[0], /^Saved under another name: "Soil \(/);
    const lines = await t.all("SELECT * FROM events WHERE what = 'saved'"); assert.equal(lines.length, on ? 1 : 0);
    if (on) assert.match(`${lines[0].title}. ${lines[0].why}`, /^Create concept\/soil-[^.]*\.md\. Sent while 2mem was paused, and saved under another name$/);
  }
}));
