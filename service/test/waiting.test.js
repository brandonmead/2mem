// A whole day with the allowance used up: several AIs send changes, and 2mem saves them after midnight UTC. Everything
// here goes through the real sign-in and the real schedule; only Cloudflare's storages and GitHub are stand-ins.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { registerHooks } from "node:module";
import test from "node:test";
import { SignInStore, setMeta, sha256, sweep } from "../src/store.js";
import { FakeKV, PEM, note, service } from "./fakes.js";

// The sign-in library asks for a part of Cloudflare that Node does not have. Nothing here uses it.
registerHooks({
  resolve: (name, context, next) => (name === "cloudflare:workers" ? { url: "data:text/javascript,export class WorkerEntrypoint {}; export const env = {};", shortCircuit: true } : next(name, context)),
});
const { default: worker } = await import("../src/index.js");

const HOME = "https://my.example.com";
const LIMIT = new Error("D1_ERROR: Your account has exceeded D1's free tier daily row read limit. Upgrade to a paid plan or wait until tomorrow (midnight UTC) to continue.");
const doc = (title, body, more = {}) => ({ type: "concept", title, description: `About ${title}.`, area: "home", body, ...more });
const create = (...docs) => ({ docs, reason: "Claude Opus 5.5, Mac Desktop App, session 1234abcd: plans" });
const append = (name, text) => ({ changes: [{ doc: name, edits: [{ op: "append", text }] }] });

/** A 2mem with documents, a day that can run out, and AIs that connect the way they really do. */
async function setup(files = {}) {
  const sv = await service(files), kv = new FakeKV(), day = { over: false, at: Infinity };
  globalThis.fetch = sv.hub.fetcher;
  await sv.db.batch([setMeta(sv.db, "app", { id: 1, slug: "2mem-test", clientId: "Iv1.test", clientSecret: "s3cret", pem: PEM, owner: { id: 42, login: "owner" } }),
    setMeta(sv.db, "repo", { id: 7, full: sv.hub.full, branch: "main", installation: 5 }), setMeta(sv.db, "welcomed", "yes"), setMeta(sv.db, "first", { path: "concept/x.md", title: "X" }), sv.db.prepare("DELETE FROM apps")]);
  await new SignInStore(sv.db).put(`session:${await sha256("me")}`, "42", { expirationTtl: 86400 });
  // `day.at`: the allowance runs out after so many more visits to the database.
  const spent = () => day.over || --day.at < 0;
  const guard = (st) => ({ bind: (...a) => guard(st.bind(...a)), exec: () => st.exec(), ...Object.fromEntries(["run", "all", "first"].map((k) => [k, async () => { if (spent()) throw LIMIT; return st[k](); }])) });
  const DB = { prepare: (sql) => guard(sv.db.prepare(sql)), batch: async (all) => { if (spent()) throw LIMIT; return sv.db.batch(all); } };
  const env = { DB, WAITING: kv };
  const ask = (path, init = {}) => worker.fetch(new Request(HOME + path, init), env, { waitUntil() {}, props: {} });
  const page = async (path, form) => { const r = await ask(path, { redirect: "manual", headers: { Cookie: "__Host-2mem=me", ...(form ? { Origin: HOME, "Content-Type": "application/x-www-form-urlencoded" } : {}) }, ...(form ? { method: "POST", body: new URLSearchParams(form).toString() } : {}) }); return { status: r.status, text: await r.text(), to: r.headers.get("location"), cookie: r.headers.get("set-cookie") }; };
  const connect = async (name) => {
    const back = `https://${name.toLowerCase()}.example/back`, verifier = randomBytes(32).toString("base64url");
    const { client_id } = await (await ask("/oauth/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_name: name, redirect_uris: [back], token_endpoint_auth_method: "none" }) })).json();
    const path = `/authorize?${new URLSearchParams({ response_type: "code", client_id, redirect_uri: back, state: "s", scope: "notes", resource: `${HOME}/mcp`, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" })}`;
    const shown = await page(path), handle = /name="handle" value="([^"]*)"/.exec(shown.text)[1].replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n));
    const r = await ask(path, { method: "POST", redirect: "manual", headers: { Cookie: `__Host-2mem=me; ${shown.cookie.split(";")[0]}`, Origin: HOME, "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ handle, decision: "approve" }).toString() });
    const code = new URL(r.headers.get("location")).searchParams.get("code");
    const got = await (await ask("/oauth/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", code, client_id, redirect_uri: back, code_verifier: verifier, resource: `${HOME}/mcp` }).toString() })).json();
    const use = async (tool, args) => { const { result } = await (await ask("/mcp", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${got.access_token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: args } }) })).json(); return { text: result.content[0].text, error: !!result.isError }; };
    return { use, token: got, id: (await sv.db.prepare("SELECT id FROM apps WHERE name = ?").bind(name).first()).id };
  };
  const tick = (minute, hour = 0) => worker.scheduled({ scheduledTime: Date.UTC(2026, 11, 21, hour, minute) }, env);
  const night = async (minutes = 9) => { day.over = false; day.at = Infinity; for (let m = 0; m < minutes; m++) await tick(m); };
  const rows = async () => (await sv.db.prepare("SELECT state, count(*) AS n FROM asks GROUP BY state").all()).results.map((r) => `${r.n} ${r.state}`).sort().join(", ");
  const meta = async (k) => (await sv.db.prepare("SELECT v FROM meta WHERE k = ?").bind(k).first())?.v;
  return { ...sv, kv, day, env, ask, page, connect, tick, night, rows, meta };
}
const titles = (t) => [...t.hub.now.files.keys()].filter((p) => p.startsWith("concept/")).sort();

test("changes from two AIs wait, and are saved after midnight in the order they were sent", async () => {
  const t = await setup({ "concept/shed.md": note({ title: "Shed", body: "Blue." }) });
  const claude = await t.connect("Claude"), gemini = await t.connect("Gemini");
  t.day.over = true;
  const one = await claude.use("create_doc", create(doc("Garden plan", "Beans.")));
  assert.match(one.text, /^WAITING, NOT SAVED YET: "Create Garden plan"\. 2mem is paused for today[\s\S]*midnight UTC[\s\S]*Do not send it again/);
  assert.ok(!one.error);
  assert.match((await gemini.use("update_doc", append("Garden plan", "Peas."))).text, /^WAITING/);
  assert.match((await claude.use("update_doc", append("Shed", "Red door."))).text, /^WAITING/);
  // Another chat of the same AI, or a retry: the same call is the same change.
  assert.match((await claude.use("create_doc", create(doc("Garden plan", "Beans.")))).text, /was set aside before/);
  assert.equal(t.kv.of("change:").length, 3);
  const read = await gemini.use("find_docs", { query: "garden" });
  assert.ok(read.error);
  assert.match(read.text, /^NOTHING WAS READ[\s\S]*3 changes wait already, 1 of them sent through this connection/);
  assert.ok(!read.text.includes("Garden plan"), "one AI does not hear what another sent");
  const before = t.hub.commits.length;
  await t.tick(59, 23);
  assert.equal(t.hub.commits.length, before);

  await t.night();
  assert.equal(t.hub.commits.length, before + 3);
  const text = t.hub.text("concept/garden-plan.md");
  assert.match(text, /Beans\.\s+Peas\./);
  assert.match(t.hub.text("concept/shed.md"), /Blue\.\s+Red door\./);
  const made = t.hub.commits.at(-3).message;
  assert.match(made, /session 1234abcd: plans\n\nSent 20\d\d-[^,]*Z, while 2mem was paused\n\nAI: Claude$/);
  assert.match(t.hub.commits.at(-2).message, /AI: Gemini$/);
  assert.equal(t.kv.of("change:").length, 0);
  assert.equal(await t.rows(), "3 done");
  const next = await gemini.use("find_docs", { query: "garden" });
  assert.match(next.text, /Tell the person: The 3 changes that waited while 2mem was paused are saved now\./);
  assert.ok(!(await gemini.use("find_docs", { query: "garden" })).text.includes("that waited"), "said once");
  // The same call after that finds it done, so a chat that tries tomorrow makes nothing double.
  assert.match((await claude.use("create_doc", create(doc("Garden plan", "Beans.")))).text, /already used|Already saved/);
  assert.equal(t.hub.commits.length, before + 3);
});

test("two chats made a document with the same name: both are kept, and the parts of a long text stay together", async () => {
  const t = await setup({ "concept/trip.md": note({ title: "Trip", body: "Old." }) });
  const claude = await t.connect("Claude");
  t.day.over = true;
  await claude.use("create_doc", create(doc("Trip", "Part one.", { status: "unfinished" })));
  await claude.use("update_doc", append("Trip", "Part two."));
  await claude.use("update_doc", { changes: [{ doc: "/concept/trip.md", edits: [{ op: "append", text: "By path." }] }] });
  await claude.use("update_doc", { changes: [{ doc: "Trip", edits: [{ op: "set", field: "status", value: "draft" }] }] });
  await t.night();
  const all = titles(t);
  assert.equal(all.length, 2);
  const twin = t.hub.text(all.find((p) => p !== "concept/trip.md"));
  assert.match(twin, /title: "?Trip \(20[\s\S]*Part one\.\s+Part two\./);
  assert.match(t.hub.text("concept/trip.md"), /Old\.\s+By path\./, "a path means exactly that document");
  assert.equal(await t.rows(), "1 unsaved, 3 done", "nobody can tell which one the last change meant");
  const home = await t.page("/");
  assert.match(home.text, /Saved under another name: &#34;Trip \(20/);
  const link = /\/waiting\/\w+/.exec(home.text)[0], left = await t.page(link);
  assert.match(left.text, /Sent by Claude[\s\S]*There are two documents it could mean[\s\S]*value: draft/);
  assert.equal((await t.page(link, { x: 1 })).to, "/");
  assert.ok(!(await t.page("/")).text.includes("/waiting/"));
});

test("what a check refuses keeps its text, and the next AI says so", async () => {
  const t = await setup({ "concept/shed.md": note({ title: "Shed", body: "Blue." }), "concept/gift.md": note({ title: "Gift", more: "confidential: true\n", body: "A kite." }) });
  const claude = await t.connect("Claude");
  t.day.over = true;
  const wrong = await claude.use("create_doc", { docs: [{ type: "poem", title: "X", description: "Y", body: "Z" }] });
  assert.ok(wrong.error);
  assert.match(wrong.text, /^NOT SAVED, and not set aside\. Document 1: "type" must be one of/);
  await claude.use("update_doc", { changes: [{ doc: "Shed", edits: [{ op: "replace", find: "Green.", with: "Yellow." }] }], reason: "colour" });
  await claude.use("update_doc", append("Gift", "And a ball."));
  await claude.use("create_doc", create(doc("Pills", "Two a day.", { area: "nowhere" })));
  await claude.use("delete_doc", { doc: "Shed" });
  await t.night();
  assert.equal(await t.rows(), "1 asked, 1 waiting, 3 unsaved");
  assert.equal(t.hub.commits.length, 1, "nothing was changed");
  const told = (await claude.use("find_docs", { query: "shed" })).text;
  assert.match(told, /Not saved: "Update Shed", sent by Claude on[\s\S]*was not found/);
  assert.ok(!told.includes('"Update Gift"'), "a confidential document is named only on the owner's page");
  assert.ok(!told.includes("that waited"), "nothing was saved, so nobody says it was");
  const home = await t.page("/");
  assert.match(home.text, /Could not be saved[\s\S]*Update Shed/);
  assert.match(home.text, /Waiting for your answer[\s\S]*Delete &#34;Shed&#34;/);
  for (const [path] of home.text.matchAll(/\/waiting\/\w+/g)) assert.match((await t.page(path)).text, /find: Green\.\nwith: Yellow\.|And a ball\.|Two a day\./);
  const yes = /\/approve\/[\w-]+/.exec(home.text)[0];
  assert.match((await t.page(yes, { answer: "yes" })).text, /Deleted &#34;Shed&#34;/);
  // A month later it is still there.
  await sweep(t.db, Math.floor(Date.now() / 1000) + 30 * 86400);
  assert.equal(await t.rows(), "3 unsaved");
});

test("an AI keeps the view it had, and one that was disconnected saves nothing", async () => {
  const t = await setup({ "concept/gift.md": note({ title: "Gift", more: "confidential: true\n", body: "A kite." }) });
  const claude = await t.connect("Claude"), gemini = await t.connect("Gemini");
  await t.db.prepare("UPDATE apps SET confidential = 1, open_until = ? WHERE id = ?").bind(Math.floor(Date.now() / 1000) + 60, claude.id).run();
  t.day.over = true;
  await claude.use("update_doc", append("Gift", "And a ball."));
  await gemini.use("create_doc", create(doc("Roof", "Leaks.")));
  t.day.over = false;
  await t.page("/apps", { id: gemini.id, do: "disconnect" });
  assert.equal(t.kv.of("token:").length, 1, "its copy is gone too");
  t.day.over = true;
  assert.match((await gemini.use("create_doc", create(doc("Wall", "Wet.")))).text, /^NOT SAVED\. 2mem is paused/);
  await t.night();
  assert.match(t.hub.text("concept/gift.md"), /And a ball/);
  assert.equal(t.hub.text("concept/roof.md"), undefined);
  assert.equal(await t.rows(), "1 done, 1 unsaved");
});

test("cut off at any moment: saved once, never lost, never twice", async () => {
  for (let stop = 1; stop < 40; stop++) {
    const t = await setup({ "concept/log.md": note({ title: "Log", body: "Start." }) });
    const claude = await t.connect("Claude");
    t.day.over = true;
    await claude.use("update_doc", append("Log", "Entry."));
    await claude.use("create_doc", create(doc("Roof", "Leaks.")));
    // The day is new, but the work in the background stops after so many steps, and goes on a minute later.
    t.day.over = false; t.day.at = stop;
    await t.tick(0).catch(() => {}); t.day.at = stop;
    await t.tick(1).catch(() => {});
    t.day.at = Infinity; await t.db.prepare("DELETE FROM meta WHERE k = 'rest'").run();
    for (let m = 2; m < 10; m++) await t.tick(m);
    assert.equal(t.hub.text("concept/log.md").match(/Entry\./g).length, 1, `stopped after ${stop}`);
    assert.ok(t.hub.text("concept/roof.md"), `stopped after ${stop}`);
    assert.equal(await t.rows(), "2 done", `stopped after ${stop}`);
    assert.equal(t.kv.of("change:").length, 0);
    assert.equal(await t.meta("waiting"), undefined);
    assert.ok(!(await t.meta("findings"))?.includes("Not saved"), `stopped after ${stop}`);
  }
});

test("runs cut off by a used-up allowance are not reported as stuck the next day", async () => {
  const t = await setup({ "concept/log.md": note({ title: "Log", body: "Start." }) });
  await t.connect("Claude");
  const run = (day, hour, minute) => worker.scheduled({ scheduledTime: Date.UTC(2026, 11, day, hour, minute) }, t.env).catch(() => {});
  // A whole run, to count its visits to the database; then the afternoon of the 20th, where each hourly run is cut off
  // by the allowance just before it ends.
  await run(19, 13, 17);
  t.day.at = 1e6; await run(19, 14, 17);
  const visits = 1e6 - t.day.at;
  for (const h of [13, 14, 15, 16, 17]) { t.day.at = visits - 1; await run(20, h, 17); }
  assert.equal(JSON.parse(await t.meta("rest")).n, 5, "the runs did count that day: the next one would report it");
  t.day.at = Infinity;
  await run(21, 0, 17);
  assert.ok(!(await t.meta("findings"))?.includes("cut off several times"));
  assert.equal(await t.meta("rest"), undefined, "the run of the new day ended well");
});

test("the other storage still shows what was taken out, and GitHub is away for a while", async () => {
  const t = await setup({ "concept/log.md": note({ title: "Log", body: "Start." }) });
  const claude = await t.connect("Claude");
  t.day.over = true;
  await claude.use("update_doc", append("Log", "Entry."));
  t.kv.slow = true; t.hub.down = true;
  await t.night(6);
  assert.equal(await t.rows(), "1 queued", "it waits for GitHub, however often it was tried");
  t.hub.down = false;
  await t.night();
  assert.equal(t.hub.text("concept/log.md").match(/Entry\./g).length, 1);
  assert.equal(await t.rows(), "1 done");
});

test("the allowance runs out in the middle of a save: it says whether the change arrived", async () => {
  let saved = 0, waited = 0;
  for (let at = 1; at < 30; at++) {
    const t = await setup({ "concept/log.md": note({ title: "Log", body: "Start." }) });
    const claude = await t.connect("Claude");
    await claude.use("find_docs", {});
    t.day.at = at;
    const { text } = await claude.use("update_doc", append("Log", "Entry.")), there = t.hub.text("concept/log.md").includes("Entry.");
    if (/^WAITING/.test(text)) { waited++; assert.ok(!there, `${at}`); } else { saved++; assert.match(text, /^SAVED|^Saved/); assert.ok(there, `${at}`); }
    await t.night();
    assert.equal(t.hub.text("concept/log.md").match(/Entry\./g).length, 1, `${at}`);
  }
  assert.ok(saved > 3 && waited > 3);
});

test("without a place to set it aside, nobody is told that it waits", async () => {
  const t = await setup(), claude = await t.connect("Claude");
  t.day.over = true;
  for (const broken of [() => { t.kv.full = true; }, () => { delete t.env.WAITING; }]) {
    broken();
    const r = await claude.use("create_doc", create(doc("Roof", "Leaks.")));
    assert.ok(r.error);
    assert.match(r.text, /^NOT SAVED\. 2mem is paused for today[\s\S]*does not remember it[\s\S]*name each document that is not saved/i);
  }
});

test("a sign-in lasts through the day, is copied without what is in it, and other sign-ins are not copied", async () => {
  const t = await setup(), claude = await t.connect("Claude");
  assert.equal(claude.token.expires_in, 7 * 86400);
  const [[key, { value }]] = t.kv.of("token:");
  assert.ok(!`${key}${value}`.includes(claude.token.access_token.split(":")[2]) && !value.includes(claude.id));
  assert.equal(t.kv.all.size, 1);
});

test("looking for changes stays far within the other storage's own daily allowance", async () => {
  const t = await setup(); await t.connect("Claude");
  t.kv.calls = 0;
  for (let h = 0; h < 24; h++) for (let m = 0; m < 60; m++) await t.tick(m, h);
  assert.ok(t.kv.calls <= 40, `${t.kv.calls} looks`);
});
