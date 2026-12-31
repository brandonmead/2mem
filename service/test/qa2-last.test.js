// What the last tester of the second round found: headers that cannot be read, areas whose own name has the word
// "confidential", the same call twice, and saves that arrive late.
import assert from "node:assert/strict";
import test from "node:test";
import { didArrive, lookAtSaves } from "../src/check.js";
import { areaKey, parseSettings, roughly } from "../src/note.js";
import { joinDocs } from "../src/reshape.js";
import { SETTINGS, note } from "./fakes.js";
import { setup } from "./setup.js";

const ON = `${SETTINGS}\n## Ledger\n\n- on\n`;
const edit = (doc, ...edits) => ({ changes: [{ doc, edits }] });
const doc = (title, more = {}) => ({ type: "concept", title, description: `About ${title}.`, body: `Text of ${title}.`, area: "home", ...more });
const quiet = async (work) => { const { error, warn } = console; console.error = console.warn = () => {}; try { return await work(); } finally { Object.assign(console, { error, warn }); } };
const isCommit = (init) => String(init?.body).includes("createCommitOnBranch");

async function two(files = {}) {
  const t = await setup({ "_meta/settings.md": ON, ...files }), mine = await t.connect("Claude"), other = await t.connect("Gemini");
  await mine.use("find_docs"); await t.page("/apps", { id: mine.id, do: "confidential-on" });
  return { ...t, mine, other, open: () => t.db.prepare("UPDATE apps SET open_until = unixepoch() + 3600 WHERE id = ?").bind(mine.id).run(),
    reads: async (d, word) => (await other.use("read_doc", { doc: d })).text.includes(word) };
}

test("a restore that repairs a header does not open or unlock the document without a yes, whatever is wrong with it", async () => {
  const breaks = [(x) => x.replace("title: Diary", "title: Diary\n bad"), (x) => x.replace(/^---\n/, ""), (x) => `\n${x}`, (x) => x.replace(/\n---\n\n/, "\n\n"), (x) => x.replace(/^---\n/, "\u2014-\n")];
  const closes = { stays: ["area: home\nconfidential: true", "area: health", "area:\n  - health", "area: home\n\"confidential\": true", "area: [home, health]"], asks: ["area: [home, work]", "aria: home", "area: home\nlocked: true"], neither: ["area: home", "area: \"home\""] };
  for (const [what, lines] of Object.entries(closes)) for (const line of lines) for (const broken of breaks) {
    const t = await two({ "concept/diary.md": note({ title: "Diary", body: "Zebra first." }) }), version = t.hub.now.oid.slice(0, 12), why = `${line} | ${broken}`;
    t.hub.push({ "concept/diary.md": broken(t.hub.text("concept/diary.md").replace("area: home", line).replace("Zebra first.", "Zebra later.")) });
    await t.mine.use("find_docs"); await t.open();
    const { text } = await t.mine.use("update_doc", edit("/concept/diary.md", { op: "restore", version }));
    assert.match(text, what === "asks" ? /needs to approve this first/ : what === "stays" ? /^Saved[\s\S]*It stays confidential/ : /^Saved/, why);
    assert.equal(await t.reads("/concept/diary.md", "Zebra"), what === "neither", why);
  }
});

test("the same for one that was deleted with such a header, and other changes of a locked one", async () => {
  const t = await two({ "concept/diary.md": note({ title: "Diary", body: "Zebra first." }), "concept/lock.md": note({ title: "Lock", body: "Fixed." }) }), version = t.hub.now.oid.slice(0, 12);
  t.hub.push({ "concept/diary.md": t.hub.text("concept/diary.md").replace("area: home", "area:\n  - health").replace(/^---\n/, ""), "concept/lock.md": t.hub.text("concept/lock.md").replace("area: home", "area: home\nlocked: true").replace(/^---\n/, "") });
  await t.mine.use("find_docs"); await t.open();
  for (const e of [{ op: "append", text: "More." }, { op: "replace", find: "Fixed.", with: "Changed." }]) assert.match((await t.mine.use("update_doc", edit("/concept/lock.md", e))).text, /needs to approve this first/);
  t.hub.push({ "concept/diary.md": null });
  await t.mine.use("find_docs"); await t.open();
  await t.mine.use("update_doc", edit("/concept/diary.md", { op: "restore", version }));
  assert.equal(await t.reads("/concept/diary.md", "Zebra"), false);
});

test("what can be told from a header that cannot be read", () => {
  const closed = (f) => areaKey(f.area ?? "") === "health", of = (text) => roughly(text, closed);
  assert.deepEqual(of("area: home\nid: a-1"), { id: "a-1", area: "home", rough: true, doubt: false });
  for (const text of ["area: health", "area: [home, health]", "area:\n  - home\n  - health", "\"area\": 'health'\r", "area: home\narea: health"]) assert.equal(of(text).area, "health", text);
  for (const text of ["title: x", "area:", "area: [home, work]"]) assert.equal(of(text).doubt, true, text);
  assert.equal(of("area: home\n\"locked\": yes").locked, true); assert.equal(of("area: home\nlocked: false").locked, undefined);
});

test("undoing a join after the joined document became confidential asks before the other one is open again", async () => {
  const t = await two({ "concept/a.md": note({ title: "Aster", body: "Text a." }), "concept/b.md": note({ title: "Zorbax", body: "Zebra text." }) }), version = t.hub.now.oid.slice(0, 12);
  const join = async (yes) => joinDocs(await t.session({ app: { id: t.mine.id, name: "Claude" } }), { into: "concept/a.md", docs: ["concept/b.md"] }, yes);
  await join().catch((e) => join(e.shas));
  await t.mine.use("update_doc", edit("Aster", { op: "set", field: "confidential", value: true })); await t.open();
  const back = { changes: ["a", "b"].map((x) => ({ doc: `/concept/${x}.md`, edits: [{ op: "restore", version }] })) };
  assert.match((await t.mine.use("update_doc", back)).text, /needs to approve this first[\s\S]*Make "Zorbax" no longer confidential/);
  assert.equal(await t.reads("/concept/b.md", "Zebra"), false);
});

test("an area whose own name has the word confidential is closed under that name too, and closes no other area", async () => {
  const closed = (lines) => parseSettings(`## Areas\n\n${lines}\n`).areas.filter((a) => a.confidential).map((a) => a.name).sort();
  assert.deepEqual(closed("- Confidential clients: files"), ["clients", "confidential-clients"]);
  assert.deepEqual(closed("- client confidential papers"), ["client-confidential-papers", "client-papers"]);
  assert.deepEqual(closed("- clients: a public list\n- Confidential clients: files"), ["confidential-clients"]);
  for (const line of ["- health (confidential)", "- health, confidential", "- health - confidential: x", "- confidential / health"]) assert.deepEqual(closed(line), ["health"], line);
  const t = await setup({ "_meta/settings.md": "# Settings\n\n## Areas\n\n- home: house\n- clients: public\n- Confidential clients: files\n", "concept/acme.md": note({ title: "Acme", area: "confidential-clients", body: "Zebra." }), "concept/list.md": note({ title: "List", area: "clients", body: "Giraffe." }) }), ai = await t.connect("Gemini");
  assert.match((await ai.use("read_doc", { doc: "Acme" })).text, /confidential/); assert.match((await ai.use("read_doc", { doc: "List" })).text, /Giraffe/);
});

test("an area spelled with characters nobody sees is the same area in the settings and in a document", async () => {
  const name = "\u0633\u0644\u0627\u0645\u062a\u200c\u0631\u0648\u0627\u0646";
  const t = await setup({ "_meta/settings.md": `# Settings\n\n## Areas\n\n- home: house\n- ${name} (confidential)\n`, "concept/pills.md": note({ title: "Pills", area: name, body: "Zebra." }) }), ai = await t.connect("Gemini");
  assert.match((await ai.use("read_doc", { doc: "Pills" })).text, /confidential/);
  assert.equal(areaKey("co\u00adop"), "coop");
});

test("the same call twice, at the same moment or while GitHub is still at the first one, changes the text once", () => quiet(async () => {
  for (const e of [{ op: "replace", find: "Clay.", with: "Clay. Lime was added." }, { op: "append", heading: "Log", text: "- Lime was added." }]) for (const how of ["late", "between", "at once"]) {
    const t = await two({ "concept/soil.md": note({ title: "Soil", body: "Clay.\n\n## Log\n\n- First.\n\n## Other\n\nx" }) }), args = edit("Soil", e), real = t.hub.fetcher, held = [];
    let n = 0;
    globalThis.fetch = async (url, init = {}) => {
      if (how !== "at once" && isCommit(init) && n++ === 0) { held.push(() => real(url, init)); throw new DOMException("too long", "TimeoutError"); }
      // It arrives just before the second one, or right after that one asked whether it had.
      if (held.length && how === "late" && isCommit(init)) await held.pop()();
      const r = await real(url, init);
      if (held.length && how === "between" && /\/commits\?.*since=/.test(url) && n === 1 && args.again) await held.pop()();
      return r;
    };
    const first = t.mine.use("update_doc", { changes: args.changes });
    if (how !== "at once") { assert.match((await first).text, /^NOT CONFIRMED/); args.again = true; }
    const second = await t.mine.use("update_doc", { changes: args.changes }); await first;
    assert.equal(t.hub.text("concept/soil.md").match(/Lime was added/g)?.length, 1, `${e.op} ${how}`);
    assert.ok(!second.error); assert.equal((await t.db.prepare("SELECT count(*) AS n FROM saves").first()).n, 0);
  }
}));

test("whether a save arrived: only a whole list without it is a no", () => quiet(async () => {
  const t = await two(), s = await t.session(), real = t.hub.fetcher, line = "Call 0123456789ab 1";
  const list = (answer) => { s.gh.fetcher = async (url, init) => (/\/commits\?.*since=/.test(url) ? answer(Number(new URL(url).searchParams.get("page"))) : real(url, init)); return didArrive(s, line, 1000); };
  const page = (n, message = "x") => Response.json(Array.from({ length: n }, () => ({ commit: { message } })));
  assert.equal(await list(() => page(3)), false); assert.equal(await list(() => Response.json({ message: "Git Repository is empty." }, { status: 409 })), false);
  for (const status of [404, 409, 422, 500]) assert.equal(await list(() => Response.json({ message: "no" }, { status })), null, String(status));
  assert.equal(await list((p) => (p < 3 ? page(100) : page(2, `Title\n\n${line}`))), true); assert.equal(await list(() => page(100)), null);
}));

test("a save whose answer got lost and that could not be written down either is still looked for", () => quiet(async () => {
  const t = await two({ "concept/soil.md": note({ title: "Soil", body: "Clay." }) }), real = t.hub.fetcher, { prepare } = t.env.DB;
  let bad = true;
  t.env.DB.prepare = (sql) => { if (bad && /INSERT INTO saves[\s\S]*excluded\.title/.test(sql)) throw new Error("D1_ERROR: Network connection lost."); return prepare(sql); };
  globalThis.fetch = async (url, init = {}) => { if (isCommit(init) && bad) { await real(url, init); bad = false; return new Response("bad gateway", { status: 502 }); } return real(url, init); };
  assert.match((await t.mine.use("update_doc", edit("Soil", { op: "append", text: "Lime." }))).text, /^NOT CONFIRMED/);
  await lookAtSaves(await t.session(), { wait: -1 });
  assert.equal((await t.db.prepare("SELECT v FROM meta WHERE k = 'findings'").first())?.v ?? null, null);
}));

test("what happened: a page of which nothing can be shown says that there is more, and names are hidden in any script, also cut off", async () => {
  const t = await two({ "concept/soil.md": note({ title: "Soil" }) });
  const long = `${"The person asked for this. ".repeat(11)}Anna breast cancer`;
  await t.mine.use("create_doc", { docs: ["\u764c", "Anna breast cancer diagnosis", "D\u00e9p\u00f4t"].map((x) => doc(x)) });
  for (const reason of ["\u66f8\u304d\u8db3\u3059\u764c\u306e\u8a18\u9332", long, "About the depot"]) await t.mine.use("update_doc", { ...edit("Soil", { op: "append", text: reason }), reason });
  for (const x of ["\u764c", "Anna breast cancer diagnosis", "D\u00e9p\u00f4t"]) await t.mine.use("update_doc", edit(x, { op: "set", field: "confidential", value: true }));
  const { text } = await t.other.use("find_docs", { type: "event" });
  assert.ok(!/anna|\u764c|depot|d\u00e9p\u00f4t/i.test(text), text);
  const page = (await t.other.use("find_docs", { type: "event", query: "depot", limit: 1 })).text;
  assert.ok(!/depot/i.test(page.replace(/"depot"/g, "")), page);
});
