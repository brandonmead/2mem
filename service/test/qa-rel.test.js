// Found while testing 2.0.0 for reliability: work that is cut off at a bad moment, GitHub away for a moment, two things at
// the same time, and the old and the new version answering in turns.
import assert from "node:assert/strict";
import test from "node:test";
import { checkRegularly, checkUpdate, keep, markSeen, saveArrived } from "../src/check.js";
import { fileEvents, happened } from "../src/events.js";
import { catchUp } from "../src/map.js";
import { addNews, loadMeta, rememberNo, setMeta } from "../src/store.js";
import { callTool } from "../src/tools.js";
import pkg from "../package.json" with { type: "json" };
import { SETTINGS, note, service } from "./fakes.js";
import { setup } from "./setup.js";

const ON = `${SETTINGS}\n## Ledger\n\n- on\n`;
const make = (title, more = {}) => ({ docs: [{ type: "concept", title, description: `About ${title}.`, area: "home", body: `The text of ${title}.`, ...more }], reason: "Nightly research" });
const append = (name, text) => ({ changes: [{ doc: name, edits: [{ op: "append", text }] }] });
const files = (t, start = "concept/") => [...t.hub.now.files.keys()].filter((p) => p.startsWith(start)).sort();
const findings = async (t) => JSON.parse((await t.db.prepare("SELECT v FROM meta WHERE k = 'findings'").first())?.v ?? '{"items":[]}').items;
const quiet = async (work) => { const { error, warn } = console; console.error = console.warn = () => {}; try { return await work(); } finally { Object.assign(console, { error, warn }); } };

// --- A yes that is cut off, or meets a GitHub that is away ---

/** An agent has suggested new documents, and the owner answers on their page. */
async function suggested(...titles) {
  const t = await setup({ "_meta/settings.md": ON, "concept/soil.md": note({ title: "Soil", body: "Clay." }), "grant/home.md": note({ type: "grant", title: "Home", status: "given", more: "agent: researcher\naccess: write\nareas:\n  - home\n" }) });
  const mine = await t.connect("Claude"), agent = await t.connect("Robot");
  await mine.use("find_docs");
  await t.page("/apps", { id: agent.id, do: "agent", name: "Researcher", sure: "yes" });
  for (const title of titles) await agent.use("create_doc", make(title));
  const ids = (await t.db.prepare("SELECT id FROM asks WHERE state = 'suggested'").all()).results.map((r) => ["id", r.id]);
  return { ...t, mine, agent, yes: () => t.page("/suggestions", [...ids, ["answer", "yes"]]) };
}
/** A quarter of an hour goes by, and the pause after a run that was cut off is over. */
const later = (t) => t.db.batch([t.db.prepare("UPDATE meta SET v = (SELECT json_group_object(key, CASE WHEN value ->> 'at' THEN json_set(value, '$.at', (value ->> '$.at') - 900) ELSE json(value) END) FROM json_each(meta.v)) WHERE k = 'working'"), t.db.prepare("DELETE FROM meta WHERE k = 'rest'")]);
/** GitHub answers these saves with an error. `arrives`: it had saved it all the same. */
function hiccup(t, times, arrives = false) {
  const real = t.hub.fetcher;
  globalThis.fetch = async (url, init = {}) => {
    if (times > 0 && String(init.body).includes("createCommitOnBranch")) { times--; if (arrives) await real(url, init); return new Response("bad gateway", { status: 502 }); }
    return real(url, init);
  };
}
const made = (t, title) => t.hub.commits.filter((c) => c.changed.includes(`concept/${title.toLowerCase()}.md`)).length;

test("accepted suggestions are each saved once, wherever the run that saves them is cut off", async () => {
  let cut = 0;
  for (let at = 0; at < 40; at++) {
    const t = await suggested("Sand", "Lime");
    await t.yes();
    await quiet(async () => {
      t.day.at = at; await t.tick(1).catch(() => {}); t.day.at = Infinity;
      if (await t.meta("working")) cut++;
      await later(t); await t.night(8);
    });
    assert.deepEqual([made(t, "Sand"), made(t, "Lime")], [1, 1], `cut off after ${at}`);
    assert.equal(await t.rows(), "2 done", `cut off after ${at}`);
    assert.deepEqual([await t.meta("working"), await t.meta("accepted")], [undefined, undefined], `cut off after ${at}`);
    assert.ok(!(await findings(t)).some((f) => /Not saved|could not be saved/.test(f.text)), `cut off after ${at}`);
  }
  assert.ok(cut > 1, `${cut} of these did stop in the middle`);
});

test("an accepted suggestion that is cut off every time is tried three times, and then told to the owner", async () => {
  const t = await suggested("Sand", "Lime");
  await t.yes();
  const before = t.hub.commits.length;
  // The database stops answering just after the suggestion is taken up, each time.
  await quiet(async () => {
    for (let n = 0; n < 12 && /accepted|working/.test(await t.rows()); n++) {
      const real = t.env.DB.batch;
      t.env.DB.batch = async (list) => { const out = await real(list); if (/"at"/.test(await t.meta("working"))) t.day.at = 0; return out; };
      await t.tick(n % 10).catch(() => {});
      t.env.DB.batch = real; t.day.at = Infinity;
      await later(t); await t.tick(n % 10);
      await t.db.prepare("DELETE FROM meta WHERE k = 'rest'").run();
    }
  });
  assert.equal(t.hub.commits.length, before);
  assert.equal(await t.rows(), "2 failed");
  assert.equal(await t.meta("working"), undefined);
  assert.match((await t.mine.use("find_docs")).text, /You accepted "[^\n]*Sand[^\n]*" from Researcher, but it could not be saved: 2mem tried it 3 times, and it was cut off each time\./);
});

test("GitHub away for a moment: an accepted suggestion is saved a minute later, whoever answered it", async () => {
  await quiet(async () => {
    const one = await suggested("Sand");
    hiccup(one, 1);
    const page = await one.yes();
    assert.match(page.text, /Accepted, not saved yet[\s\S]*tries again by itself in a minute/);
    await one.tick(1); await one.tick(2);
    assert.equal(made(one, "Sand"), 1); assert.equal(await one.rows(), "1 done"); assert.deepEqual(await findings(one), []);

    const two = await suggested("Sand", "Lime");
    await two.yes(); hiccup(two, 2);
    for (let m = 1; m < 6; m++) await two.tick(m);
    assert.deepEqual([made(two, "Sand"), made(two, "Lime")], [1, 1]); assert.deepEqual(await findings(two), []);

    // In a chat. The one in whose chat it was stays in the history.
    const chat = await suggested("Sand"), { id } = await chat.db.prepare("SELECT id FROM asks").first();
    hiccup(chat, 1);
    assert.match((await chat.mine.use("update_doc", { changes: [{ doc: `suggestion:${id}`, edits: [{ op: "set", field: "status", value: "accepted" }] }] })).text, /^Accepted, but not saved yet\./);
    await chat.tick(1);
    assert.match(chat.hub.now.message, /Answer [\w-]{12}\n\nAI: Researcher\n\nApproved by the owner in a chat, as Claude says$/);

    const arrived = await suggested("Sand");
    hiccup(arrived, 1, true); await arrived.yes(); await arrived.tick(1);
    assert.equal(made(arrived, "Sand"), 1, "it had arrived, so it is not done twice"); assert.equal(await arrived.rows(), "1 done");

    const gone = await suggested("Sand");
    hiccup(gone, 99); await gone.yes();
    for (let m = 1; m < 6; m++) await gone.tick(m);
    // After a 502 the last try can still arrive, so it is looked at once more before the owner hears that it failed.
    assert.equal(await gone.rows(), "1 working"); assert.deepEqual(await findings(gone), []);
    await later(gone); await gone.tick(7);
    assert.equal(await gone.rows(), "1 failed");
    assert.match((await findings(gone))[0].text, /You accepted "[^\n]*Sand[^\n]*could not be saved: 2mem tried it 3 times/);
  });
});

test("a yes on the approval page that is cut off is either done, or asked again, and never forgotten", async () => {
  let again = 0, done = 0;
  for (let at = 0; at < 30; at++) await quiet(async () => {
    const t = await setup({ "concept/shed.md": note({ title: "Shed", body: "Blue." }) }), claude = await t.connect("Claude");
    const path = /\/approve\/[\w-]+/.exec((await claude.use("delete_doc", { doc: "Shed" })).text)[0];
    t.day.at = at;
    const said = await t.page(path, { answer: "yes" }), gone = !t.hub.text("concept/shed.md");
    if (said.status === 503) { assert.match(said.text, /do not count on it that this was done/); assert.ok(!/set aside/.test(said.text)); }
    t.day.at = Infinity;
    const stuck = !!await t.meta("working");
    if (stuck) assert.match((await t.page(path)).text, /One moment[\s\S]*2mem notices that/);
    // The question was asked yesterday.
    await t.db.prepare("UPDATE asks SET created = created - 90000 WHERE state = 'working'").run();
    await later(t); await t.night(4);
    const home = (await t.page("/")).text, state = await t.rows();
    assert.equal(await t.meta("working"), undefined, `${at}`);
    if (gone) { done++; assert.equal(state, "1 done", `${at}`); assert.ok(!home.includes("not carried out"), `${at}`); return; }
    assert.equal(state, "1 waiting", `${at}`);
    if (stuck) {
      again++;
      assert.match(home, /Waiting for your answer[\s\S]*Delete &#34;Shed[\s\S]*Your yes was not carried out: &#34;Delete &#34;Shed&#34;&#34;/);
    }
    assert.match((await t.page(path, { answer: "yes" })).text, /Deleted &#34;Shed&#34;/);
    assert.ok(!(await t.page("/")).text.includes("not carried out"), "answered, so there is nothing left to tell");
  });
  assert.ok(again > 1 && done > 1, `${again} asked again, ${done} done`);
});

test("a yes about a confidential document that was cut off is told without its name", async () => {
  const t = await setup({ "concept/gift.md": note({ title: "Gift", more: "confidential: true\n", body: "A kite." }) }), claude = await t.connect("Claude");
  await claude.use("find_docs");
  await t.db.prepare("INSERT INTO asks (id, app, kind, print, title, detail, args, shas, state, result, created) VALUES ('aaaaaaaaaaaa', ?, 'delete_doc', 'p', 'Delete \"Gift\"', '', '{\"doc\":\"Gift\"}', '{\"concept/gift.md\":\"x\"}', 'working', '', unixepoch())").bind(claude.id).run();
  await setMeta(t.db, "working", { aaaaaaaaaaaa: { from: "waiting", since: 1, at: 1, tries: 1 } }).run();
  await t.tick(1);
  const told = (await claude.use("find_docs")).text;
  assert.ok(!told.includes("Gift"), told);
  assert.match(told, /^Tell the person now: There is something about a confidential document on their 2mem page: https:\/\/my\.example\.com\n/);
  assert.match((await t.page("/")).text, /not carried out: &#34;Delete &#34;Gift/);
});

// --- Changes that waited ---

test("the parts of a long text whose beginning was refused are kept, and not added to an older document with that name", async () => {
  const t = await setup({ "concept/trip.md": note({ title: "Trip", body: "Old trip." }), "concept/pills.md": note({ title: "Pills", body: "Vitamins." }) }), claude = await t.connect("Claude"), gemini = await t.connect("Gemini");
  await claude.use("find_docs");
  t.day.over = true;
  await claude.use("create_doc", make("Trip", { area: "nowhere", status: "unfinished" }));
  await claude.use("update_doc", append("Trip", "Part two."));
  await claude.use("update_doc", append("trip", "Part three."));
  await gemini.use("update_doc", append("Trip", "By another AI."));
  await claude.use("create_doc", make("Pills", { area: "health", tags: "x".repeat(3000) }));
  await claude.use("update_doc", append("Pills", "Secret dose."));
  await t.night();
  assert.match(t.hub.text("concept/trip.md"), /Old trip\.\s+By another AI\.\s*$/);
  assert.match(t.hub.text("concept/pills.md"), /Vitamins\.\s*$/);
  assert.equal(await t.rows(), "1 done, 5 unsaved");
  const all = await findings(t);
  assert.match(all[0].text, /Not saved: "Create Trip"[^\n]* Why: [^\n]*nowhere[^\n]* Its text is kept/, "the reason itself, not only that there is one");
  assert.ok(!all[0].text.includes("Fix this"));
  assert.match(all[1].text, /Why: The new document "Trip" that this AI sent before was not saved, and this belongs to it\./);
  assert.deepEqual(all.map((f) => !!f.closed), [false, false, false, true, true], "the name of a confidential one is only for the owner's page");
  const home = await t.page("/"), kept = (await Promise.all([...home.text.matchAll(/\/waiting\/\w+/g)].map(([p]) => t.page(p)))).map((p) => p.text).join();
  for (const text of ["Part two.", "Part three.", "Secret dose."]) assert.ok(kept.includes(text), text);
});

test("a change that waited goes by the settings as they are when it is saved, also when they changed in the meantime", async () => {
  const t = await setup({ "concept/shed.md": note({ title: "Shed", body: "Blue." }) }), claude = await t.connect("Claude");
  await claude.use("find_docs");
  t.day.over = true;
  await claude.use("update_doc", append("Shed", "Red door."));
  t.hub.push({ "_meta/settings.md": SETTINGS.replace("- home:", "- home (confidential):") });
  await t.night(3);
  assert.equal(await t.rows(), "1 unsaved");
  assert.ok(!t.hub.text("concept/shed.md").includes("Red door."));
});

test("a new document that was refused and sent again, right this time, gets its later parts", async () => {
  const t = await setup(), claude = await t.connect("Claude");
  await claude.use("find_docs");
  t.day.over = true;
  await claude.use("create_doc", make("Trip", { area: "nowhere" }));
  await claude.use("create_doc", make("Trip"));
  await claude.use("update_doc", append("Trip", "Part two."));
  await t.night();
  assert.match(t.hub.text("concept/trip.md"), /The text of Trip\.\s+Part two\./);
});

test("several new documents with a name that is taken, from one minute, are all kept, and later parts find the last one", async () => {
  const t = await setup({ "concept/trip.md": note({ title: "Trip", body: "Old." }) }), claude = await t.connect("Claude"), gemini = await t.connect("Gemini");
  t.day.over = true;
  const real = Date.now, start = real() - (real() % 60_000) + 1000;
  Date.now = () => start;
  try {
    for (const [ai, body] of [[claude, "One."], [claude, "Two."], [gemini, "Three."]]) await ai.use("create_doc", make("Trip", { body, status: "unfinished" }));
    await claude.use("update_doc", append("Trip", "More of two."));
  } finally { Date.now = real; }
  await t.night();
  assert.equal(await t.rows(), "4 done");
  const texts = files(t).map((p) => [/^title: (.*)$/m.exec(t.hub.text(p))[1].replace(/"/g, ""), t.hub.text(p).split("---").at(-1).trim()]);
  assert.equal(texts.length, 4);
  assert.deepEqual(texts.map(([title]) => title.replace(/\(20.*?\)/, "(time)")).sort(), ["Trip", "Trip (time)", "Trip (time) 2", "Trip (time) 3"]);
  assert.match(texts.find(([title]) => title.endsWith(" 2"))[1], /^Two\.\s+More of two\.$/);
  assert.equal(t.hub.text("concept/trip.md").split("---").at(-1).trim(), "Old.");
});

test("cut off right after a document was saved under another name: its later parts still go there", async () => {
  for (let at = 10; at < 45; at++) {
    const t = await setup({ "concept/trip.md": note({ title: "Trip", body: "Old." }) }), claude = await t.connect("Claude");
    t.day.over = true;
    await claude.use("create_doc", make("Trip", { status: "unfinished" })); await claude.use("update_doc", append("Trip", "Part two."));
    await quiet(async () => { t.day.over = false; t.day.at = at; await t.tick(0).catch(() => {}); t.day.at = Infinity; await t.db.prepare("DELETE FROM meta WHERE k = 'rest'").run(); await t.night(); });
    assert.ok(!t.hub.text("concept/trip.md").includes("Part two."), `cut off after ${at}`);
    assert.equal(files(t).length, 2, `cut off after ${at}`);
  }
});

test("changes set aside in the same moment keep their order, also when the other storage takes one write a second for each name", async () => {
  const t = await setup(), claude = await t.connect("Claude"), put = t.kv.put.bind(t.kv), written = new Set();
  t.day.over = true;
  t.kv.put = async (k, ...rest) => { if (written.has(k)) throw new Error("KV PUT failed: 429 Too Many Requests"); written.add(k); return put(k, ...rest); };
  const real = Date.now, start = real();
  Date.now = () => start;
  await quiet(async () => {
    assert.match((await claude.use("create_doc", make("Diary", { body: "Part 0.", status: "unfinished" }))).text, /^WAITING/);
    for (let i = 1; i < 9; i++) assert.match((await claude.use("update_doc", append("Diary", `Part ${i}.`))).text, /^WAITING, NOT SAVED YET/, "only the count failed");
    // The same call twice at once: both look before either has written.
    const get = t.kv.get.bind(t.kv); let first = true;
    t.kv.get = async (k, type) => { if (first && k.startsWith("change:")) { first = false; return null; } return get(k, type); };
    assert.match((await claude.use("update_doc", append("Diary", "Part 8."))).text, /^WAITING[\s\S]*was set aside before/);
  }).finally(() => { Date.now = real; });
  t.kv.put = put;
  await t.night(12);
  assert.deepEqual([...t.hub.text("concept/diary.md").matchAll(/Part (\d)\./g)].map((m) => Number(m[1])), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
});

// --- Two things at the same moment ---

test("findings that come at the same moment are all kept, and one that was seen stays seen", async () => {
  const sv = await service();
  await Promise.all([keep(sv.db, [{ key: "a", text: "A" }]), keep(sv.db, [{ key: "b", text: "B" }]), keep(sv.db, [{ key: "c", text: "C" }])]);
  assert.deepEqual((await findings(sv)).map((i) => i.key).sort(), ["a", "b", "c"]);
  await Promise.all([markSeen(sv.db, ["a"]), keep(sv.db, [{ key: "d", text: "D" }]), markSeen(sv.db, ["b"])]);
  assert.deepEqual((await findings(sv)).map((i) => i.key).sort(), ["c", "d"]);
  assert.deepEqual(JSON.parse((await sv.session()).meta.seen).sort(), ["a", "b"]);
});

test("a save that arrives after all takes only its own finding away", async () => {
  const sv = await service();
  await keep(sv.db, [{ key: "save p1 5", text: "Not saved: X" }]);
  const s = await sv.session({ print: "p1" });
  await keep(sv.db, [{ key: "new", text: "Came in since", closed: true }]);
  await sv.db.batch(saveArrived(s));
  assert.deepEqual(await findings(sv), [{ key: "new", text: "Came in since", closed: true }]);
});

test("a day's file gets every line once, also when the run stopped before it was noted", async () => {
  const sv = await service({ "_meta/settings.md": ON }), noon = Date.UTC(2026, 11, 10, 12), say = (title, at) => happened(sv.db, { who: "Claude", what: "saved", title, why: "Asked" }, at);
  await callTool(await sv.session(), "find_docs", {});
  await sv.db.prepare("DELETE FROM events").run();
  await say("Sand", noon); await say("Lime", noon + 1000); await say("Sand", noon + 2000);
  assert.ok(await fileEvents(await sv.session()));
  await setMeta(sv.db, "filed", null).run();
  await say("Late", noon + 3000);
  assert.ok(await fileEvents(await sv.session()));
  const lines = () => sv.hub.text("_meta/events/2026-12-10.md").split("\n").filter((l) => l.startsWith("- ")).map((l) => /saved: (\w+)/.exec(l)[1]);
  assert.deepEqual(lines(), ["Sand", "Lime", "Sand", "Late"]);
  await setMeta(sv.db, "filed", null).run();
  const commits = sv.hub.commits.length;
  assert.ok(await fileEvents(await sv.session()));
  assert.equal(sv.hub.commits.length, commits, "nothing to add"); assert.ok((await sv.session()).meta.filed);
});

test("while everything is read again, the page and the refusal say for how long nothing can be saved", async () => {
  const t = await setup(Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`concept/n${i}.md`, note({ title: `N ${i}`, body: "x" })]))), claude = await t.connect("Claude");
  for (let i = 0; i < 6; i++) await claude.use("find_docs");
  assert.match((await t.page("/help")).text, /cannot save anything until the reading is done: about one minute for every 20 documents/);
  await t.page("/rebuild", {});
  assert.match((await claude.use("update_doc", append("N 1", "y"))).text, /still reading documents from GitHub, and saves nothing until that is done\. 80 are left, which takes about 4 minutes\. Nothing was saved\. Try again after that\./);
});

// --- An update, and an older version for a while ---

const OLD = "1.2.5";
async function updated() {
  const sv = await service({ "concept/garden.md": note({ title: "Garden", body: "Beds." }), "reference/tools.md": note({ type: "reference", title: "Tools", body: "A spade." }) });
  const ask = async (over) => (await callTool(await sv.session(over), "find_docs", {})).text;
  await ask();
  sv.db.db.exec(`INSERT INTO meta VALUES ('repo', '{}') ON CONFLICT DO NOTHING; UPDATE meta SET v = '${OLD}' WHERE k = 'version'`);
  await loadMeta(sv.db);
  /** The old program answers: it writes its own version, and its own record of an update. */
  const old = (at = Math.floor(Date.now() / 1000), state = "waiting") => sv.db.batch([setMeta(sv.db, "version", OLD), setMeta(sv.db, "upgrade", { from: pkg.version, to: OLD, head: sv.hub.now.oid, at, state })]);
  const check = async () => { while ((await catchUp(await sv.session())).left); return checkUpdate(await sv.session()); };
  return { ...sv, ask, old, check, upgrade: async () => JSON.parse((await loadMeta(sv.db)).upgrade) };
}

test("the old and the new version answer in turns: one check, and only the right message", async () => {
  const t = await updated(), first = await t.upgrade();
  for (let i = 0; i < 3; i++) {
    await t.old();
    t.db.db.exec("DELETE FROM baseline WHERE path = 'concept/garden.md'");
    assert.deepEqual(await t.upgrade(), first, "this version's own record is back");
    assert.equal(t.db.db.prepare("SELECT count(*) AS n FROM baseline WHERE path = 'concept/garden.md'").get().n, 0, "what was written down first is not made again");
  }
  await t.check();
  // The old one answers once more, after its own check.
  await t.old(undefined, "done"); await setMeta(t.db, "news", `2mem was updated from ${pkg.version} to ${OLD}. The check afterwards found all 2 documents in place. 1 was changed by somebody since the update began.`).run();
  assert.equal((await t.upgrade()).state, "done");
  await keep(t.db, [{ key: "update 5", text: `2mem was updated from ${pkg.version} to ${OLD}. The check afterwards could not be finished, so nobody knows yet.` }]);
  const told = await t.ask();
  assert.ok(!told.includes(OLD), told); assert.ok(!told.includes("Tell the person"), told);
  // Put back for longer than that, it is an update like any other.
  await t.old(Math.floor(Date.now() / 1000) - 7200);
  assert.deepEqual([(await t.upgrade()).from, (await t.upgrade()).to, (await t.upgrade()).state], [OLD, pkg.version, "waiting"]);
});

test("what is told after an update comes after what waits to be told, and a message of another version is left out", async () => {
  const t = await updated();
  await addNews(t.db, `2mem was updated from ${pkg.version} to ${OLD}. The check afterwards found all 2 documents in place.`).run();
  await addNews(t.db, "The 2 changes that waited while 2mem was paused are saved now.").run();
  await t.hub.push({ "concept/garden.md": note({ title: "Garden", body: "Paths." }) }, "edit", "2mem-test[bot]");
  await t.check();
  const told = await t.ask();
  assert.ok(told.startsWith(`Tell the person: The 2 changes that waited while 2mem was paused are saved now. 2mem was updated from ${OLD} to ${pkg.version}. The check afterwards found all 2 documents in place. 1 was changed since the update began.\n`), told);
});

test("a document that is in place again is no longer reported as gone", async () => {
  for (const again of [checkUpdate, checkRegularly]) {
    const t = await updated();
    await keep(t.db, [{ key: "lost 5 concept/garden.md", text: 'Gone since the update to 1.2.5: "Garden".' }, { key: "lost 5 concept/shed.md", text: 'Gone since the update to 1.2.5: "Shed".' }]);
    while ((await catchUp(await t.session())).left);
    await again(await t.session());
    assert.deepEqual((await findings(t)).map((f) => f.key), ["lost 5 concept/shed.md"]);
  }
});

test("only confidential findings: the AI hears that there is something, and nothing more", async () => {
  const sv = await service();
  await keep(sv.db, [{ key: "aside x", closed: true, text: "Cannot be read by 2mem: /record/clinic.md." }]);
  const told = (await callTool(await sv.session(), "find_docs", {})).text;
  assert.ok(told.startsWith("Tell the person now: There is something about a confidential document on their 2mem page: https://my.example.com\n"), told);
  assert.ok(!/clinic|needs their attention/.test(told));
});

test("the newest 300 refusals of 2mem's own suggestions are remembered", async () => {
  const sv = await service();
  await rememberNo(sv.db, Array.from({ length: 299 }, (_, i) => `tag ${i}`)); await rememberNo(sv.db, ["join a.md b.md", "last"]);
  const all = JSON.parse((await sv.session()).meta.upkeep_no);
  assert.equal(all.length, 300); assert.deepEqual([all[0], all.at(-2), all.at(-1)], ["tag 1", "join a.md b.md", "last"]);
});
