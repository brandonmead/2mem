// A whole 2mem with its real sign-in, pages and schedule; only Cloudflare's storages and GitHub are stand-ins.
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes } from "node:crypto";
import { registerHooks } from "node:module";
import { SignInStore, setMeta, sha256 } from "../src/store.js";
import { FakeKV, PEM, service } from "./fakes.js";

// The sign-in library asks for a part of Cloudflare that Node does not have. Nothing here uses it.
registerHooks({
  resolve: (name, context, next) => (name === "cloudflare:workers" ? { url: "data:text/javascript,export class WorkerEntrypoint {}; export const env = {};", shortCircuit: true } : next(name, context)),
});
export const { default: worker } = await import("../src/index.js");

const HOME = "https://my.example.com";
const LIMIT = new Error("D1_ERROR: Your account has exceeded D1's free tier daily row read limit. Upgrade to a paid plan or wait until tomorrow (midnight UTC) to continue.");

/**
 * Cloudflare's free plan allows one request, and one run of the work in the background, 50 visits to the database, where a
 * batch counts as one, and 50 requests to other servers. What comes after that fails, also in the tests.
 */
const MOST = 50, runs = new AsyncLocalStorage();
let latest;
const oneRun = (work) => runs.run(latest = { database: 0, outside: 0 }, work);
/** What the latest request or run used of that. */
export const used = () => latest;
function visit(what, error) {
  const run = runs.getStore();
  if (run && ++run[what] > MOST) throw new Error(error);
}

/** A 2mem with documents, a day that can run out, and AIs that connect the way they really do. */
export async function setup(files = {}) {
  const sv = await service(files), kv = new FakeKV(), day = { over: false, at: Infinity }, { fetcher } = sv.hub;
  globalThis.fetch = sv.hub.fetcher = async (...a) => { visit("outside", "Too many subrequests."); return fetcher(...a); };
  await sv.db.batch([setMeta(sv.db, "app", { id: 1, slug: "2mem-test", clientId: "Iv1.test", clientSecret: "s3cret", pem: PEM, owner: { id: 42, login: "owner" } }),
    setMeta(sv.db, "repo", { id: 7, full: sv.hub.full, branch: "main", installation: 5 }), setMeta(sv.db, "welcomed", "yes"), setMeta(sv.db, "first", { path: "concept/x.md", title: "X" }), sv.db.prepare("DELETE FROM apps")]);
  await new SignInStore(sv.db).put(`session:${await sha256("me")}`, "42", { expirationTtl: 86400 });
  // `day.at`: the allowance runs out after so many more visits to the database.
  const spent = () => { visit("database", "D1_ERROR: Too many API requests by single Worker invocation."); return day.over || --day.at < 0; };
  const guard = (st) => ({ bind: (...a) => guard(st.bind(...a)), exec: () => st.exec(), ...Object.fromEntries(["run", "all", "first"].map((k) => [k, async () => { if (spent()) throw LIMIT; return st[k](); }])) });
  const DB = { prepare: (sql) => guard(sv.db.prepare(sql)), batch: async (all) => { if (spent()) throw LIMIT; return sv.db.batch(all); } };
  const env = { DB, WAITING: kv };
  // What is left for after the answer is waited for here, so that a test can look at it.
  const ask = (path, init = {}) => oneRun(async () => {
    const later = [], r = await worker.fetch(new Request(HOME + path, init), env, { waitUntil: (work) => later.push(work), props: {} });
    while (later.length) await later.shift();
    return r;
  });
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
  const tick = (minute, hour = 0) => oneRun(() => worker.scheduled({ scheduledTime: Date.UTC(2026, 11, 21, hour, minute) }, env));
  const night = async (minutes = 9) => { day.over = false; day.at = Infinity; for (let m = 0; m < minutes; m++) await tick(m); };
  const rows = async () => (await sv.db.prepare("SELECT state, count(*) AS n FROM asks GROUP BY state").all()).results.map((r) => `${r.n} ${r.state}`).sort().join(", ");
  const meta = async (k) => (await sv.db.prepare("SELECT v FROM meta WHERE k = ?").bind(k).first())?.v;
  return { ...sv, kv, day, env, ask, page, connect, tick, night, rows, meta };
}
