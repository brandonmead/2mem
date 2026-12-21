// The day Cloudflare's free database allowance is used up: 2mem cannot look anything up, and has to say so.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { tellAi, until, usedUp } from "../src/limit.js";
import { FakeD1, note, service } from "./fakes.js";
import { callTool } from "../src/tools.js";
import { handleMcp } from "../src/mcp.js";

// The sign-in library asks for a part of Cloudflare that Node does not have. Nothing here uses it.
registerHooks({
  resolve: (name, context, next) => (name === "cloudflare:workers" ? { url: "data:text/javascript,export class WorkerEntrypoint {}; export const env = {};", shortCircuit: true } : next(name, context)),
});
const { default: worker } = await import("../src/index.js");

const LIMIT = new Error("D1_ERROR: Your account has exceeded D1's free tier daily row read limit. Upgrade to a paid plan or wait until tomorrow (midnight UTC) to continue.");
const day = Date.UTC(2026, 11, 20);

test("it knows the limit from other failures, and the time until it passes", () => {
  assert.ok(usedUp(LIMIT) && usedUp(new Error("Your account has exceeded D1's free tier daily row write limit.")));
  assert.ok(!usedUp(new Error("database is locked")) && !usedUp(new Error("no such table: meta")) && !usedUp(undefined));
  assert.equal(until(day + 17.83 * 3_600_000), "in about 6 hours (midnight UTC)");
  assert.equal(until(day + 23.5 * 3_600_000), "in about 30 minutes (midnight UTC)");
  assert.equal(until(day + 86_400_000 - 1), "in about 1 minute (midnight UTC)");
});

const db = { down: false, real: new FakeD1() };
const DB = { prepare: (sql) => { if (db.down) { const fail = async () => { throw LIMIT; }; const st = { bind: () => st, all: fail, first: fail, run: fail }; return st; } return db.real.prepare(sql); }, batch: async (all) => { if (db.down) throw LIMIT; return db.real.batch(all); } };
const ask = (path, init = {}) => worker.fetch(new Request(`https://my.example.com${path}`, init), { DB }, { waitUntil() {}, props: {} });
const rpc = (method, params, headers = { Authorization: "Bearer a:b:c" }) => ask("/mcp", { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: 7, method, params }) });

for (const started of [false, true]) test(`every door says what is going on, ${started ? "also when 2mem was already running" : "from the first request on"}`, async () => {
  if (started) { db.down = false; assert.equal((await ask("/ok")).status, 200); }
  db.down = true;
  for (const path of ["/", "/settings", "/ok"]) {
    const r = await ask(path), text = await r.text();
    assert.equal(r.status, 503, path);
    assert.match(text, /2mem is paused for today[\s\S]*documents are safe/, path);
  }
  const { id, result } = await (await rpc("tools/call", { name: "create_doc", arguments: { docs: [] } })).json();
  assert.ok(id === 7 && result.isError);
  assert.match(result.content[0].text, /^NOT CONFIRMED\. 2mem is paused for today[\s\S]*midnight UTC[\s\S]*Nothing was read, saved or changed[\s\S]*every time this happens[\s\S]*name each document that is not saved/);
  assert.ok((await (await rpc("initialize", {})).json()).result.instructions, "a chat that begins now still gets the tools, and so the reason");
  assert.equal((await rpc("tools/call", { name: "find_docs", arguments: {} }, {})).status, started ? 401 : 503, "nobody without a sign-in gets an answer");
  const token = await ask("/oauth/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "grant_type=refresh_token&refresh_token=a:b:c&client_id=x" });
  assert.equal(token.status, 503, "the AI tries again later, and does not lose its connection");
});

test("other failures are not called a limit", async () => {
  db.down = false;
  const broken = { prepare: () => { throw new Error("something else"); }, batch: async () => { throw new Error("something else"); } };
  const r = await worker.fetch(new Request("https://my.example.com/ok"), { DB: broken }, { waitUntil() {}, props: {} });
  assert.equal(r.status, 500);
  assert.ok(!(await r.text()).includes("paused for today"));
});

test("a save that was cut off in the middle is not called lost, nor saved", async () => {
  const sv = await service({ "concept/shed.md": note({ title: "Shed", body: "Blue." }) });
  const request = new Request("https://my.example.com/mcp", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "read_doc", arguments: { doc: "Shed" } } }) });
  const { result } = await (await handleMcp(request, async () => { const s = await sv.session(); s.db = { prepare() { throw LIMIT; }, batch() { throw LIMIT; } }; return s; })).json();
  assert.equal(result.content[0].text, tellAi(true));
  assert.match(tellAi(true), /not certain that it went through/);
  assert.ok((await callTool(await sv.session(), "read_doc", { doc: "Shed" })).text.includes("Blue."));
});
