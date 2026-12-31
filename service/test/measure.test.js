// What goes out to the owner's own monitoring tool, and what never does. And the weekly list in the brief of an agent.
import assert from "node:assert/strict";
import test from "node:test";
import { hush } from "../src/measure.js";
import { setMeta } from "../src/store.js";
import { SETTINGS, note } from "./fakes.js";
import { setup } from "./setup.js";

const ON = `${SETTINGS}\n## Ledger\n\n- on\n`;
const FILES = {
  "_meta/settings.md": ON, "concept/zanzibar.md": note({ title: "Zanzibar", body: "Quokka near the pier." }),
  "grant/brief.md": note({ type: "grant", title: "Brief", status: "given", more: "agent: chief\naccess: read\ntypes:\n  - suggestion\n" }),
};
const NEVER = /zanzibar|quokka|pier|marmalade|example\.com|https?:|\/mcp|concept\/|owner|Bearer|robot/i;

/** Everything that reaches the log while `work` runs. */
async function logged(work) {
  const lines = [], was = { log: console.log, warn: console.warn, error: console.error };
  for (const k of Object.keys(was)) console[k] = (...a) => lines.push(a.map((x) => (x instanceof Error ? x.stack : String(x))).join(" "));
  try { await work(); } finally { Object.assign(console, was); delete console.hushed; }
  return lines;
}

test("measurements are off until the owner names a destination", async () => {
  const t = await setup(FILES), ai = await t.connect("Claude");
  assert.deepEqual(await logged(() => ai.use("find_docs", { query: "quokka" })), []);
});

test("one line for each request, with numbers and fixed words only", async () => {
  const t = await setup(FILES), ai = await t.connect("Claude"), robot = await t.connect("Robot");
  await ai.use("find_docs");
  await t.page("/apps", { id: robot.id, do: "agent", name: "Chief", sure: "yes" });
  t.env.MEASURE = "yes";
  const lines = await logged(async () => {
    assert.match((await ai.use("find_docs", { query: "quokka" })).text, /Zanzibar/);
    await ai.use("read_doc", { doc: "Zanzibar" });
    await ai.use("update_doc", { changes: [{ doc: "Zanzibar", edits: [{ op: "append", text: "Marmalade." }] }] });
    await ai.use("update_doc", { changes: [{ doc: "Zanzibar", edits: [{ op: "replace", find: "Not there", text: "x" }] }] });
    await robot.use("read_doc", { doc: "Zanzibar" });
    await t.page("/");
    await t.tick(3);
  });
  const all = lines.map((l) => JSON.parse(l));
  assert.deepEqual(all.slice(0, 6).map((l) => `${l.what}: ${l.result}${l.agent ? ` (${l.agent})` : ""}`), ["searches: ok", "reading documents: ok", "saving: saved", "saving: refused", "reading documents: refused (chief)", "your 2mem page: ok"]);
  for (const l of all) {
    assert.ok(l.version && l.ms >= 0 && l.rows_read >= 0 && l.rows_written >= 0, JSON.stringify(l));
    assert.ok(Object.keys(l).every((k) => ["version", "what", "result", "agent", "ms", "rows_read", "rows_written", "characters"].includes(k)));
  }
  assert.ok(all[0].characters > 0 && all[0].rows_read > 0);
  assert.ok(!NEVER.test(lines.join("\n")), lines.join("\n"));
});

test("while they go out, an error is written down without its own words", async () => {
  const t = await setup(FILES), ai = await t.connect("Claude");
  await ai.use("find_docs");
  t.env.MEASURE = "yes";
  const real = t.env.DB, bad = (st) => ({ bind: () => bad(st), all: async () => { throw new Error("no such thing: concept/zanzibar.md"); }, run: async () => { throw new Error("quokka"); }, first: async () => { throw new Error("quokka"); } });
  const lines = await logged(async () => {
    // The sign-in works; what the tool itself asks after that does not.
    t.env.DB = { prepare: (sql) => (/documents/.test(sql) ? bad() : real.prepare(sql)), batch: async (all) => { try { return await real.batch(all); } catch { throw new Error("quokka in a batch"); } } };
    assert.ok((await ai.use("find_docs", { query: "quokka" })).error);
    t.env.DB = { prepare: () => bad(), batch: async () => { throw new Error("quokka"); } };
    await assert.rejects(t.tick(3), (e) => e.message === "2mem could not finish this");
  });
  t.env.DB = real;
  assert.ok(lines.includes("tool failed"), lines.join("\n"));
  assert.match(lines.at(-1), /"result":"failed"/);
  assert.ok(!NEVER.test(lines.join("\n")), lines.join("\n"));
});

test("a message of the sign-in library is left out, because it can hold an address", () => {
  const said = [], log = { warn: (x) => said.push(x), error: (x) => said.push(x) };
  hush(log); hush(log);
  log.warn("CIMD origin unavailable for https://app.example.com, using copy"); log.error("sign-in copies not read", "https://x.example.com"); log.error(new Error("Zanzibar"));
  assert.deepEqual(said, ["a message was left out", "sign-in copies not read", "a message was left out"]);
});

test("an agent that writes a brief gets the weekly list, and then the chats do not tell it again", async () => {
  const t = await setup(FILES), ai = await t.connect("Claude"), chief = await t.connect("Robot"), other = await t.connect("Other");
  await ai.use("find_docs");
  await t.page("/apps", { id: chief.id, do: "agent", name: "Chief", sure: "yes" });
  await t.page("/apps", { id: other.id, do: "agent", name: "Other", sure: "yes" });
  const now = () => Math.floor(Date.now() / 1000), add = (id, title, strict = 0, app = "upkeep") => t.db.prepare("INSERT INTO asks (id, app, kind, print, title, detail, args, shas, state, result, created, strict) VALUES (?, ?, 'update_doc', ?, ?, 'Words.', '{\"changes\":[]}', '{}', 'suggested', '', ?, ?)").bind(id, app, id, title, now(), strict).run();
  await add("aaaaaaaaaaaaaaaa", "Use one tag"); await add("bbbbbbbbbbbbbbbb", "Hidden thing", 2, other.id);
  await setMeta(t.db, "tidy", String(now())).run();

  assert.ok(!(await ai.use("find_docs")).text.includes("tidying up"), "it waits for the brief");
  assert.ok(!(await other.use("find_docs", { type: "suggestion" })).text.includes("Use one tag"), "only a grant that names it opens the list");
  assert.ok(await t.meta("tidy"));
  const list = (await chief.use("find_docs", { type: "suggestion" })).text;
  assert.match(list, /suggestion:aaaaaaaaaaaaaaaa from 2mem[\s\S]*You cannot answer for them/);
  assert.match(list, /One about something confidential/); assert.ok(!list.includes("Hidden thing"));
  assert.equal(await t.meta("tidy"), undefined);
  assert.ok(!(await ai.use("find_docs")).text.includes("tidying up"));
  const said = await chief.use("update_doc", { changes: [{ doc: "suggestion:aaaaaaaaaaaaaaaa", edits: [{ op: "set", field: "status", value: "accepted" }] }] });
  assert.ok(!/^Saved|^Accepted/.test(said.text), said.text);
  assert.equal((await t.db.prepare("SELECT state FROM asks WHERE id = 'aaaaaaaaaaaaaaaa'").first()).state, "suggested", "the agent cannot say yes");

  // It has not come for two days, or it is paused: then the next chat tells it after all.
  await setMeta(t.db, "tidy", String(now() - 3 * 86_400)).run();
  assert.match((await ai.use("find_docs")).text, /a suggestion for tidying up/);
  await setMeta(t.db, "tidy", String(now())).run();
  await t.page("/apps", { id: chief.id, do: "pause" });
  assert.match((await ai.use("find_docs")).text, /a suggestion for tidying up/);
});

test("the question about such a grant says what it opens", async () => {
  const t = await setup({ ...FILES, "grant/brief.md": note({ type: "grant", title: "Brief", status: "asked", more: "agent: chief\naccess: read\ntypes:\n  - suggestion\n" }) }), ai = await t.connect("Claude");
  await ai.use("find_docs");
  await ai.use("update_doc", { changes: [{ doc: "Brief", edits: [{ op: "set", field: "status", value: "given" }] }] });
  assert.match((await t.db.prepare("SELECT detail FROM asks").first()).detail, /It would also see every suggestion that waits for you[\s\S]*It cannot answer them/);
});
