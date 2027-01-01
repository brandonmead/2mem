// The whole service in Cloudflare's own runtime, from first setup to an AI saving notes.
// Slower than the other tests, so it has its own command:  npm run test:whole
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import { createServer as vite } from "vite";
import { FakeGitHub, SETTINGS, note } from "./fakes.js";

const hub = new FakeGitHub();
let web, dev, origin;

/** Only here: a request with the header "used-up" meets a database whose daily allowance is used up. */
const usedUpOnRequest = {
  name: "used-up", enforce: "pre",
  transform: (code, id) => (id.endsWith("/src/index.js") ? `${code.replace("export default {", "const real = {")}
const gone = async () => { throw new Error("D1_ERROR: Your account has exceeded D1's free tier daily row read limit."); };
const row = { bind: () => row, run: gone, all: gone, first: gone }, DB = { prepare: () => row, batch: gone };
export default { scheduled: (e, env, ctx) => real.scheduled(e, env, ctx), fetch: (r, env, ctx) => real.fetch(r, r.headers.has("used-up") ? { ...env, DB } : env, ctx) };` : undefined),
};

before(async () => {
  web = createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const headers = Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k.replace(/(^|-)[a-z]/g, (x) => x.toUpperCase()), String(v)]));
    const r = await hub.fetcher(`http://localhost${req.url}`, { method: req.method, headers, ...(chunks.length ? { body: Buffer.concat(chunks).toString() } : {}) }).catch(() => new Response("", { status: 500 }));
    res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
  }).listen(8799, "127.0.0.1");
  dev = await vite({ mode: "test", logLevel: "error", plugins: [usedUpOnRequest], server: { port: 8798, strictPort: true, host: "127.0.0.1" } });
  await dev.listen();
  origin = "http://127.0.0.1:8798";
});
after(async () => { await dev?.close(); web?.close(); web?.closeAllConnections(); });

/** A browser: keeps cookies, sends the page's own address with forms, does not follow redirects. */
class Browser {
  jar = new Map();
  async go(path, { form, headers = {} } = {}) {
    const r = await fetch(new URL(path, origin), {
      redirect: "manual", method: form ? "POST" : "GET",
      headers: { Cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join("; "), ...(form ? { Origin: origin, "Content-Type": "application/x-www-form-urlencoded" } : {}), ...headers },
      ...(form ? { body: new URLSearchParams(form) } : {}),
    });
    for (const c of r.headers.getSetCookie()) {
      const [, k, v] = /^([^=]+)=([^;]*)/.exec(c);
      assert.match(c, /Secure/i); assert.match(c, /HttpOnly/i); assert.match(c, /SameSite=Lax/i);
      if (v && !/max-age=0/i.test(c)) this.jar.set(k, v); else this.jar.delete(k);
    }
    return { status: r.status, to: r.headers.get("location"), text: (await r.text()).replace(/^[\s\S]*<main[^>]*>|<\/main>[\s\S]*$/g, ""), headers: r.headers };
  }
}
const field = (text, name) => new RegExp(`name="${name}" value="([^"]*)"`).exec(text)?.[1].replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n));
const owner = new Browser(), stranger = new Browser();

async function signIn(b, who, to = "/") {
  const r = await b.go(`/sign-in?to=${encodeURIComponent(to)}`);
  const q = new URL(r.to).searchParams;
  assert.equal(q.get("client_id"), "Iv1.test");
  return b.go(`/signed-in?code=${who}&state=${q.get("state")}`);
}

/** An AI app that connects the way Claude does. */
class Ai {
  id = 0;
  constructor(name, redirect) { Object.assign(this, { name, redirect }); }
  async register() {
    const r = await fetch(`${origin}/oauth/register`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_name: this.name, redirect_uris: [this.redirect], token_endpoint_auth_method: "none" }) });
    if (r.status !== 201) return r.status;
    this.client = (await r.json()).client_id;
    return 201;
  }
  ask() {
    this.verifier = randomBytes(32).toString("base64url");
    const q = new URLSearchParams({ response_type: "code", client_id: this.client, redirect_uri: this.redirect, state: "st", scope: "notes", resource: `${origin}/mcp`,
      code_challenge: createHash("sha256").update(this.verifier).digest("base64url"), code_challenge_method: "S256" });
    return `/authorize?${q}`;
  }
  async token(body) {
    const r = await fetch(`${origin}/oauth/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: this.client, ...body }) });
    const got = await r.json();
    if (r.ok) Object.assign(this, { access: got.access_token, refresh: got.refresh_token });
    return r.status;
  }
  async connect(browser, decision = "approve", more = {}) {
    const path = this.ask();
    const page = await browser.go(path);
    assert.equal(page.status, 200, page.text);
    const done = await browser.go(path, { form: { handle: field(page.text, "handle"), decision, ...more } });
    assert.equal(done.status, 302, done.text);
    const to = new URL(done.to);
    if (decision !== "deny") assert.equal(await this.token({ grant_type: "authorization_code", code: to.searchParams.get("code"), redirect_uri: this.redirect, code_verifier: this.verifier, resource: `${origin}/mcp` }), 200);
    return { page, to };
  }
  post(body, headers = {}) {
    return fetch(`${origin}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(this.access ? { Authorization: `Bearer ${this.access}` } : {}), ...headers }, body: JSON.stringify(body) });
  }
  async rpc(method, params = {}) {
    return (await (await this.post({ jsonrpc: "2.0", id: ++this.id, method, params })).json()).result;
  }
  async use(name, args) { const r = await this.rpc("tools/call", { name, arguments: args }); return { text: r.content[0].text, error: r.isError }; }
}
const claude = new Ai("Claude", "https://claude.ai/api/mcp/auth_callback");

test("1. before setup: only the first step is there, and it cannot be skipped", async () => {
  const page = await owner.go("/");
  assert.equal(page.status, 200, page.text);
  for (const text of ["This is your own 2mem page. Bookmark it now.", "First check whose GitHub account is signed in."]) assert.ok(page.text.includes(text), text);
  const manifest = JSON.parse(field(page.text, "manifest"));
  assert.deepEqual(manifest.default_permissions, { contents: "write", metadata: "read" });
  assert.equal(manifest.public, false);
  assert.match(page.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  assert.equal((await stranger.go("/setup/app?code=x&state=y")).status, 400);
  assert.equal((await stranger.go("/authorize")).to, "/");
  assert.equal((await claude.post({ jsonrpc: "2.0", id: 1, method: "tools/list" })).status, 401);
  // An AI given the page's own address is sent on to /mcp; a form from elsewhere is still refused.
  const atRoot = await fetch(`${origin}/`, { method: "POST", redirect: "manual", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: "{}" });
  assert.equal(atRoot.status, 307); assert.equal(atRoot.headers.get("location"), `${origin}/mcp`);
  assert.equal((await fetch(`${origin}/`, { method: "POST", redirect: "follow", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) })).status, 401);
  assert.equal((await fetch(`${origin}/`, { method: "POST", redirect: "manual", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "a=1" })).status, 403);
  owner.state = /state=([\w-]+)/.exec(page.text)[1];
});

test("2. setup: connection, refusals, then a private repository", async () => {
  assert.equal((await owner.go(`/setup/app?code=abc&state=wrong`)).status, 400);
  const r = await owner.go(`/setup/app?code=abc&state=${owner.state}`);
  assert.equal(r.status, 303, r.text);
  assert.match((await owner.go("/")).text, /Step 2 of 4[\s\S]*You have two repositories, and this step is about your documents/);
  assert.match((await stranger.go("/")).text, /someone&#39;s private memory|someone's private memory/);

  hub.isPrivate = false;
  assert.match((await owner.go("/setup/repo?installation_id=5")).text, /is public, so anyone could read/);
  hub.isPrivate = true;
  hub.repos = [{ id: 1 }, { id: 2 }];
  assert.match((await owner.go("/setup/repo")).text, /You gave access to/);
  hub.repos = undefined;
  assert.equal((await stranger.go("/setup/repo")).to, "/sign-in?to=%2Fsetup%2Frepo");

  const done = await owner.go("/setup/repo?installation_id=5&setup_action=install");
  assert.equal(done.status, 303, done.text);
  assert.deepEqual([...hub.now.files.keys()].sort(), ["README.md", "_meta/settings.md"]);
  const home = await owner.go("/");
  assert.match(home.text, /Step 3 of 4[\s\S]*No Connect button\?[\s\S]*Tool permissions[\s\S]*Does it still say step 3\?/);
  assert.match(home.text, /connectorUrl=http%3A%2F%2F127/);
  const p = JSON.parse((await owner.go("/progress", { form: {} })).text);
  assert.deepEqual(p, { done: 0, total: 0, left: 0, learning: 0, step: "ai" });
});

test("3. signing in: only the owner, only from here, only back to here", async () => {
  const no = await signIn(stranger, "stranger");
  assert.equal(no.status, 403);
  assert.equal(stranger.jar.has("__Host-2mem"), false);
  const second = new Browser();
  assert.equal((await signIn(second, "owner", "//evil.example.com")).to, "/");
  assert.equal((await signIn(second, "owner", "/\\evil.example.com")).to, "/");
  assert.match((await second.go("/")).text, /Step 3 of 4/);
  assert.equal((await second.go("/sign-out", { form: {} })).to, "/");
  assert.match((await second.go("/")).text, /sign in/);
  assert.equal((await second.go("/signed-in?code=owner&state=guess")).status, 400);
  assert.equal((await owner.go("/rebuild", { form: {}, headers: { Origin: "https://evil.example.com" } })).status, 403);
  assert.equal((await owner.go("/rebuild", { form: {}, headers: { Origin: "null" } })).status, 403);
});

test("4. an AI connects only after the owner's yes", async () => {
  const r = await claude.post({ jsonrpc: "2.0", id: 1, method: "tools/list" });
  const where = /resource_metadata="([^"]+)"/.exec(r.headers.get("www-authenticate"))[1];
  const meta = await (await fetch(where)).json();
  assert.equal(meta.resource, `${origin}/mcp`);
  const server = await (await fetch(`${origin}/.well-known/oauth-authorization-server`)).json();
  assert.equal(server.client_id_metadata_document_supported, true);
  assert.ok(server.grant_types_supported.includes("refresh_token"));

  assert.equal(await claude.register(), 201);
  assert.match((await stranger.go(claude.ask())).to, /^\/sign-in\?to=%2Fauthorize/);
  const no = await claude.connect(owner, "deny");
  assert.equal(no.to.searchParams.get("error"), "access_denied");
  const { page, to } = await claude.connect(owner);
  assert.match(page.text, /<strong>claude\.ai<\/strong>/);
  assert.equal(to.origin, "https://claude.ai");
  assert.equal(await claude.token({ grant_type: "refresh_token", refresh_token: claude.refresh }), 200);
  assert.match((await owner.go("/")).text, /Step 4 of 4: try it[\s\S]*today I set up my 2mem/);

  const rude = new Ai('<script>alert(1)</script>', "https://evil.example.com/cb");
  await rude.register();
  const shown = await owner.go(rude.ask());
  assert.ok(!shown.text.includes("<script>alert"));
  assert.match(shown.text, /evil\.example\.com/);
});

test("5. both generations of the protocol work", async () => {
  const old = await claude.rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "x", version: "1" } });
  assert.equal(old.protocolVersion, "2025-06-18");
  assert.ok(old.instructions.slice(0, 512).includes("find_docs"));
  assert.match(old.instructions.slice(0, 512), /incognito, temporary or private chat, do not use 2mem/);
  assert.ok(old.instructions.length < 2048, "some AIs cut longer instructions off");
  assert.deepEqual((await claude.rpc("tools/list")).tools.map((t) => t.name), ["find_docs", "read_doc", "create_doc", "save_record", "update_doc", "delete_doc"]);
  assert.equal((await claude.post({ jsonrpc: "2.0", method: "notifications/initialized" })).status, 202);

  const V = "2026-07-28", _meta = { "io.modelcontextprotocol/protocolVersion": V };
  const modern = (method, params, headers) => claude.post({ jsonrpc: "2.0", id: 9, method, params: { ...params, _meta } }, { "MCP-Protocol-Version": V, "Mcp-Method": method, ...headers });
  const found = await (await modern("server/discover", {})).json();
  assert.equal(found.result.resultType, "complete");
  assert.ok(found.result.supportedVersions.includes(V));
  assert.equal((await modern("tools/call", { name: "find_docs", arguments: {} }, { "Mcp-Name": "find_docs" })).status, 200);
  const bad = await modern("tools/call", { name: "delete_doc", arguments: {} }, { "Mcp-Name": "find_docs" });
  assert.deepEqual([bad.status, (await bad.json()).error.code], [400, -32020]);
  assert.equal((await modern("nothing/here", {})).status, 404);
  assert.equal((await claude.post({ jsonrpc: "2.0", id: 1, method: "ping" }, { Origin: "http://evil.example.com" })).status, 403);
});

test("6. saving, finding, reading and changing documents", async () => {
  const made = await claude.use("create_doc", { reason: "first documents", docs: [
    { type: "decision", title: "Summer trip", description: "We chose the coast over the mountains.", area: "family", body: "## Decision\n\nTwo weeks at the coast in July. [Sam, decided]" },
    { type: "record", title: "Dentist", description: "Check-up, nothing to do.", area: "health", body: "Next visit in spring." }] });
  assert.match(made.text, /^Saved 2 new documents/, made.text);
  assert.equal(JSON.parse((await owner.go("/progress", { form: { zone: "Pacific/Auckland" } })).text).step, "won");
  assert.equal((await owner.go("/progress", { form: { zone: "<b>nowhere" } })).status, 200); // ignored
  assert.match((await owner.go("/")).text, /Congratulations[\s\S]*\/blob\/main\/decision\/summer-trip\.md"[^>]*>Summer trip<[\s\S]*What Claude may do now[\s\S]*2mem\.org\/permissions[\s\S]*settings\/security[\s\S]*profile\/authentication/);
  // The switches for each AI are there before "Finish" is pressed, because the page says they are.
  const won = (await owner.go("/")).text;
  for (const text of ["<h2>Now fill your 2mem</h2>", "ask me up to 10 short questions", "<h2>Remind your AI to use it</h2>", "<h2>Connected AIs</h2>", "<h2>Check once: what Cloudflare can reach</h2>", "Let it ask me</button>", "Disconnect</button>", "Finish and go to my management page</button>"]) assert.ok(won.includes(text), text);
  assert.match((await claude.use("find_docs", {})).text, /^1 document\. For the person it is now 20\d\d-\d\d-\d\d \d\d:\d\d \(Pacific\/Auckland\)\./);
  assert.equal((await stranger.go("/done", { form: {} })).status, 401);
  assert.equal((await owner.go("/done", { form: {} })).to, "/");
  const home = (await owner.go("/")).text;
  assert.match(home, /<h1>Your 2mem<\/h1>[\s\S]*Nothing needs you right now\.[\s\S]*<strong>1<\/strong><span>connected AI</);
  assert.match((await owner.go("/ais")).text, /Connected AIs[\s\S]*Let it ask me<\/button>/);
  assert.ok(!home.includes("Congratulations"));
  assert.ok(hub.text("decision/summer-trip.md").includes("[Sam, decided]"));
  assert.match((await claude.use("find_docs", { query: "where are we going in july" })).text, /Summer trip/);
  assert.match((await claude.use("update_doc", { changes: [{ doc: "Summer trip", edits: [{ op: "replace", find: "Two weeks", with: "Three weeks" }] }] })).text, /^Saved/);
  assert.match((await claude.use("read_doc", { doc: "Summer trip" })).text, /Three weeks/);
  assert.match((await claude.use("read_doc", { doc: "Summer trip", show: "history" })).text, /AI: Claude/);
  hub.push({ "decision/summer-trip.md": hub.text("decision/summer-trip.md").replace("July", "August") });
  assert.match((await claude.use("find_docs", { query: "august" })).text, /Summer trip/);
});

test("7. the owner's yes: deleting, and only by the owner", async () => {
  const ask = await claude.use("delete_doc", { doc: "Summer trip" });
  const path = new URL(/(http\S+\/approve\/\S+)/.exec(ask.text)[1]).pathname;
  assert.match((await stranger.go(path)).to, /^\/sign-in/);
  assert.equal((await stranger.go(path, { form: { answer: "yes" } })).status, 401);
  assert.equal((await owner.go(path, { form: { answer: "yes" }, headers: { Origin: "https://evil.example.com" } })).status, 403);
  assert.match((await owner.go("/")).text, /Waiting for your answer/);
  assert.match((await owner.go(path)).text, /Delete &#34;Summer trip&#34;/);
  assert.ok(hub.text("decision/summer-trip.md"));
  assert.match((await owner.go(path, { form: { answer: "yes" } })).text, /Deleted/);
  assert.equal(hub.text("decision/summer-trip.md"), undefined);
});

test("7a. the daily allowance is used up: changes wait in the other storage, and are saved after midnight", async () => {
  const before = hub.commits.length, away = { "used-up": "1" };
  const use = async (name, args) => (await (await claude.post({ jsonrpc: "2.0", id: 70, method: "tools/call", params: { name, arguments: args } }, away)).json()).result;
  const docs = [{ type: "concept", title: "Roof", description: "It leaks.", area: "family", body: "Call the roofer. Ünïcode ✓" }];
  assert.match((await use("create_doc", { docs })).content[0].text, /^WAITING, NOT SAVED YET: "Create Roof"/);
  assert.match((await use("update_doc", { changes: [{ doc: "Roof", edits: [{ op: "append", text: "On Monday." }] }] })).content[0].text, /^WAITING/);
  assert.match((await use("create_doc", { docs })).content[0].text, /set aside before/);
  const read = await use("find_docs", {});
  assert.ok(read.isError);
  assert.match(read.content[0].text, /2 changes wait already, all sent through this connection/);
  assert.equal((await owner.go("/", { headers: away })).status, 503);
  // A token that 2mem never gave out: it hears why nothing works, and nothing of it is kept.
  const other = new Ai("Other", "https://other.example.com/cb"); other.access = "a:b:c";
  assert.match((await (await other.post({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "create_doc", arguments: { docs } } }, away)).json()).result.content[0].text, /^NOT SAVED\. 2mem is paused/);
  assert.equal(hub.commits.length, before);
  for (let m = 0; m < 4; m++) assert.equal((await fetch(`${origin}/cdn-cgi/local/scheduled?cron=${encodeURIComponent("* * * * *")}&time=${Date.UTC(2026, 11, 18, 0, m)}`)).status, 200);
  assert.equal(hub.commits.length, before + 2);
  assert.match(hub.text("concept/roof.md"), /Call the roofer\. Ünïcode ✓\s+On Monday\./);
  assert.match((await claude.use("find_docs", {})).text, /The 2 changes that waited while 2mem was paused are saved now/);
  // Out of the way of the tests that count documents.
  const ask = await claude.use("delete_doc", { doc: "Roof" });
  assert.match((await owner.go(new URL(/(http\S+\/approve\/\S+)/.exec(ask.text)[1]).pathname, { form: { answer: "yes" } })).text, /Deleted/);
});

test("8. confidential notes: off until switched on for that AI, then one yes for an hour", async () => {
  assert.match((await claude.use("read_doc", { doc: "Dentist" })).text, /has not allowed this AI/);
  const ais = await owner.go("/ais"), id = field(ais.text, "id");
  await owner.go("/apps", { form: { id, do: "confidential-on" } });
  const ask = await claude.use("read_doc", { doc: "Dentist", include_confidential: true });
  await owner.go(new URL(/(http\S+\/approve\/\S+)/.exec(ask.text)[1]).pathname, { form: { answer: "yes" } });
  assert.match((await claude.use("read_doc", { doc: "Dentist", include_confidential: true })).text, /Next visit in spring/);

  // Open for one AI is not open for another, and the other one is not even told that a search matches.
  const gemini = new Ai("Gemini", "https://gemini.example.com/cb");
  await gemini.register(); await gemini.connect(owner);
  const other = field((await owner.go("/ais")).text.split("gemini.example.com")[1], "id");
  assert.match((await gemini.use("read_doc", { doc: "Dentist", include_confidential: true })).text, /has not allowed this AI/);
  assert.ok(!(await gemini.use("find_docs", { query: "dentist" })).text.includes("Confidential documents also match"));
  await owner.go("/apps", { form: { id, do: "close" } });
  assert.ok(!(await claude.use("read_doc", { doc: "Dentist" })).text.includes("spring"));

  // The owner can let any AI ask. Then the same rules hold: a yes each time, for an hour, until it is switched off.
  await owner.go("/apps", { form: { id: other, do: "confidential-on" } });
  const asked = await gemini.use("read_doc", { doc: "Dentist", include_confidential: true });
  assert.ok(!asked.text.includes("spring"));
  const page = new URL(/(http\S+\/approve\/\S+)/.exec(asked.text)[1]).pathname;
  assert.match((await owner.go(page)).text, /Gemini would be able to[\s\S]*privacy rules of that AI/);
  await owner.go(page, { form: { answer: "yes" } });
  assert.match((await gemini.use("read_doc", { doc: "Dentist", include_confidential: true })).text, /Next visit in spring/);
  assert.ok(!(await claude.use("read_doc", { doc: "Dentist", include_confidential: true })).text.includes("spring"));
  await owner.go("/apps", { form: { id: other, do: "confidential-off" } });
  assert.match((await gemini.use("read_doc", { doc: "Dentist", include_confidential: true })).text, /has not allowed this AI/);
  await owner.go("/apps", { form: { id: other, do: "disconnect", sure: "yes" } });
  const cut = await gemini.post({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "find_docs", arguments: {} } });
  assert.ok(cut.status === 401 || (await cut.json()).result.isError);
  assert.notEqual(await gemini.token({ grant_type: "refresh_token", refresh_token: gemini.refresh }), 200);
});

// Claude introduces itself the same way for every account, so only the owner can tell two accounts apart.
test("8a. two accounts of one AI are kept apart", async () => {
  const work = new Ai("Claude", claude.redirect), again = new Ai("Claude", claude.redirect);
  work.client = again.client = claude.client;
  const { page } = await work.connect(owner, "another", { label: " Claude  at work " });
  assert.match(page.text, /Claude is connected already[\s\S]*Yes, the same: Claude<[\s\S]*value="Claude \(second account\)"[\s\S]*It is another account/);
  const rows = async () => [...(await owner.go("/ais")).text.matchAll(/<h3>(Claude[^<]*)<\/h3>[\s\S]*?Confidential documents: <strong>([^<]*)<[\s\S]*?name="id" value="(\w+)"/g)].map(([, name, notes, id]) => ({ name, notes, id }));
  let [first, second, ...none] = await rows();
  assert.deepEqual([first.name, second.name, none.length], ["Claude", "Claude at work", 0]);
  assert.match(first.notes, /may ask/); assert.equal(second.notes, "closed");
  assert.match((await work.use("read_doc", { doc: "Dentist", include_confidential: true })).text, /has not allowed this AI/);

  // Opening them for one account does not open them for the other.
  const ask = await claude.use("read_doc", { doc: "Dentist", include_confidential: true });
  await owner.go(new URL(/(http\S+\/approve\/\S+)/.exec(ask.text)[1]).pathname, { form: { answer: "yes" } });
  await owner.go("/apps", { form: { id: second.id, do: "confidential-on" } });
  assert.match((await claude.use("read_doc", { doc: "Dentist", include_confidential: true })).text, /spring/);
  assert.match((await work.use("read_doc", { doc: "Dentist", include_confidential: true })).text, /\/approve\//);

  // The same account once more, on another computer, stays one entry. An entry of someone else's app cannot be named.
  await again.connect(owner, `same:${second.id}`);
  assert.equal((await rows()).length, 2);
  assert.match((await again.use("find_docs", {})).text, /documents?\./);

  await owner.go("/apps", { form: { id: second.id, do: "disconnect", sure: "yes" } });
  for (const gone of [work, again]) {
    const r = await gone.post({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "find_docs", arguments: {} } });
    assert.ok(r.status === 401 || (await r.json()).result.isError);
    assert.notEqual(await gone.token({ grant_type: "refresh_token", refresh_token: gone.refresh }), 200);
  }
  assert.match((await claude.use("find_docs", {})).text, /documents?\./);
  assert.equal(await claude.token({ grant_type: "refresh_token", refresh_token: claude.refresh }), 200);
  await owner.go("/apps", { form: { id: first.id, do: "close" } });
});

// What OpenAI and xAI ask for in their documentation. Grok does not publish its return address; this one is made up.
test("8b. ChatGPT and Grok can sign in, save and ask for a yes", async () => {
  const server = await (await fetch(`${origin}/.well-known/oauth-authorization-server`)).json();
  assert.ok(server.code_challenge_methods_supported.includes("S256"));
  assert.equal(server.authorization_response_iss_parameter_supported, true);
  assert.equal((await fetch(`${origin}/.well-known/oauth-protected-resource/mcp`)).status, 200);
  for (const t of (await claude.rpc("tools/list")).tools) {
    assert.ok(t.title && t.description);
    for (const hint of ["readOnlyHint", "destructiveHint", "openWorldHint"]) assert.equal(typeof t.annotations[hint], "boolean", `${t.name} ${hint}`);
  }
  for (const [name, back] of [["ChatGPT", "https://chatgpt.com/connector_platform_oauth_redirect"], ["Grok", "https://grok.com/made-up/callback"]]) {
    const ai = new Ai(name, back);
    assert.equal(await ai.register(), 201);
    const { page, to } = await ai.connect(owner);
    assert.ok(page.text.includes(new URL(back).hostname));
    assert.equal(to.searchParams.get("iss"), server.issuer);
    assert.equal(await ai.token({ grant_type: "refresh_token", refresh_token: ai.refresh }), 200);
    assert.equal((await ai.rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name, version: "1" } })).protocolVersion, "2025-11-25");
    const made = await ai.use("create_doc", { docs: [{ type: "concept", title: `From ${name}`, description: "A try.", area: "home", body: "Hello." }] });
    assert.match(made.text, /^Saved/, made.text);
    assert.match(hub.now.message, new RegExp(`AI: ${name}$`));
    const ask = await ai.use("delete_doc", { doc: `From ${name}` });
    assert.match(ask.text, /Give them this link/);
    assert.match((await owner.go(new URL(/(http\S+\/approve\/\S+)/.exec(ask.text)[1]).pathname, { form: { answer: "yes" } })).text, /Deleted/);
  }
});

test("9. a larger collection arrives, the map is remade, and a public repository stops saving", async () => {
  hub.push(Object.fromEntries([["_meta/settings.md", SETTINGS], ...Array.from({ length: 70 }, (_, i) => [`concept/n${i}.md`, note({ title: `Number ${i}`, body: "Pebbles ".repeat(200) })])]));
  let r; const left = [];
  do { r = JSON.parse((await owner.go("/progress", { form: {} })).text); left.push(r.left); } while (r.left);
  assert.ok(left.length >= 3 && r.total === 71, JSON.stringify(left));
  await owner.go("/rebuild", { form: {} });
  do { r = JSON.parse((await owner.go("/progress", { form: {} })).text); } while (r.left);
  assert.match((await claude.use("find_docs", { query: "pebbles", limit: 3 })).text, /Number/);

  // With no page open, the work in the background reads everything too, a step a minute.
  await owner.go("/rebuild", { form: {} });
  await owner.go("/progress", { form: {} });
  const minute = () => fetch(`${origin}/cdn-cgi/local/scheduled?cron=${encodeURIComponent("* * * * *")}&time=${Date.UTC(2026, 11, 18, 9, 30)}`);
  for (let i = 0; i < 3; i++) assert.equal((await minute()).status, 200);
  const after = JSON.parse((await owner.go("/progress", { form: {} })).text);
  assert.deepEqual([after.left, after.done], [0, 71]);
  // A save is answered at once. A title in double brackets is a link right away; the exact titles of others become links
  // in the next minutes; and a title of one word is only a suggestion, told once.
  const saved = await claude.use("create_doc", { docs: [{ type: "concept", title: "Beach", description: "x", area: "home", body: "The same pebbles as in number 4 and number 5, see [[Number 6]]." }] });
  assert.match(saved.text, /^Saved/); assert.ok(!saved.text.includes("Possible link"));
  assert.match(hub.text("concept/beach.md"), /see \[Number 6\]\(\/concept\/n6\.md\)\./);
  for (let i = 0; i < 6 && !/n4\.md[\s\S]*n5\.md|n5\.md[\s\S]*n4\.md/.test(hub.text("concept/beach.md")); i++) assert.equal((await minute()).status, 200);
  assert.match(hub.text("concept/beach.md"), /relates_to:[\s\S]*\/concept\/n4\.md[\s\S]*---\n/); assert.match(hub.text("concept/beach.md"), /relates_to:[\s\S]*\/concept\/n5\.md[\s\S]*---\n/);
  assert.match((await claude.use("update_doc", { changes: [{ doc: "Number 3", edits: [{ op: "append", text: "Found on the beach, next to the pier." }] }] })).text, /^Saved/);
  for (let i = 0; i < 3; i++) assert.equal((await minute()).status, 200);
  assert.match((await claude.use("find_docs", {})).text, /^Possible links[\s\S]*\[Number 3\]\S+ mentions \[Beach\]/);
  assert.ok(!(await claude.use("find_docs", {})).text.includes("Possible link"));
  // Once an hour it looks whether the regular check is due. All is well, so only the owner's page says so.
  assert.equal((await fetch(`${origin}/cdn-cgi/local/scheduled?cron=${encodeURIComponent("* * * * *")}&time=${Date.UTC(2026, 11, 18, 9, 17)}`)).status, 200);
  assert.match((await claude.use("find_docs", {})).text, /^71 documents/); // one more is confidential
  await owner.go("/done", { form: {} });
  assert.match((await owner.go("/settings")).text, /Last time, [^<]*found all 72 documents in place\./);
  assert.deepEqual([(await stranger.go("/ok")).status, await (await fetch(`${origin}/ok`)).text()], [200, "ok\n"]);
  // The settings page: only for the owner, a slip is named, a type moves at once, and an area opens only after a second yes.
  const area = (html) => /<textarea[^>]*>\n([\s\S]*?)<\/textarea>/.exec(html)[1].replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n));
  assert.notEqual((await stranger.go("/settings")).status, 200);
  assert.match((await owner.go("/settings")).text, /name="who health"/);
  const shown = await owner.go("/settings?text"), was = area(shown.text), version = field(shown.text, "version");
  assert.equal(was.trim(), SETTINGS.trim());
  assert.notEqual((await stranger.go("/settings", { form: { text: `${was}- open: x\n`, version } })).status, 200);
  const slip = await owner.go("/settings", { form: { text: `${was}\n## Search priority\n\n- concepts: lower\n`, version } });
  assert.match(slip.text, /Not saved yet[\s\S]*concepts[\s\S]*is not a type/);
  assert.match(area(slip.text), /- concepts: lower/, "what was typed is still there");
  assert.match((await owner.go("/settings", { form: { text: `${was}\n## Search priority\n\n- concept: lower\n`, version } })).text, /Your settings are saved\./);
  assert.match(hub.text("_meta/settings.md"), /- concept: lower/);
  assert.match((await claude.use("find_docs", { query: "pebbles", limit: 3 })).text, /search priority lower/);
  assert.match((await owner.go("/settings", { form: { text: was, version } })).text, /changed somewhere else/);
  const next = field((await owner.go("/settings")).text, "version"), opened = was.replace("health (confidential)", "health");
  assert.match((await owner.go("/settings", { form: { text: opened, version: next } })).text, /No longer confidential: health\./);
  assert.match(hub.text("_meta/settings.md"), /health \(confidential\)/, "nothing has changed yet");
  assert.match((await owner.go("/settings", { form: { text: was, version: next } })).text, /Your settings are saved\./);
  assert.ok(!(await claude.use("find_docs", { query: "pebbles", limit: 3 })).text.includes("search priority"));
  // Only the owner can say that something was seen, and the page never breaks on what it is given.
  assert.notEqual((await stranger.go("/seen", { form: { key: "a" } })).to, "/");
  assert.equal((await owner.go("/seen", { form: { key: "a" } })).to, "/");
  assert.notEqual((await stranger.go("/links", { form: { link: "a > b", answer: "yes" } })).to, "/");
  assert.equal((await owner.go("/links", { form: { link: "a > b", answer: "yes" } })).to, "/links");
  // The pages behind the menu, in Cloudflare's own runtime and database.
  for (const [to, says] of [["/links", /<h1>Suggestions<\/h1>/], ["/suggestions?show=tidy", /<h1>Suggestions<\/h1>/], ["/ais", /<h1>Your AIs<\/h1>/], ["/objects", /switched off/], ["/log", /switched off/], ["/new?type=record", /New record/], ["/types", /New document type/], ["/help", /Where to find things/]]) {
    assert.match((await owner.go(to)).text, says, to);
    assert.ok(!says.test((await stranger.go(to)).text), `${to} is for the owner only`);
  }
  // An AI that still has the old names of the tools can go on.
  assert.match((await claude.use("find_notes", { query: "pebbles", limit: 3 })).text, /Number/);
  assert.match((await claude.use("read_note", { note: "Number 3" })).text, /Pebbles/);
  assert.match((await claude.use("update_note", { changes: [{ note: "Number 3", edits: [{ op: "append", text: "Old name." }] }] })).text, /^Saved/);
  assert.match((await claude.use("create_note", { notes: [{ type: "concept", title: "Old name", description: "x", area: "home", body: "x" }] })).text, /^Saved/);
  assert.match((await claude.use("delete_note", { note: "Old name" })).text, /Give them this link/);

  hub.isPrivate = false;
  await owner.go("/check", { form: {} });
  const no = await claude.use("create_doc", { docs: [{ type: "concept", title: "X", description: "x", area: "home", body: "x" }] });
  assert.match(no.text, /has become public/);
  hub.isPrivate = true;
  await owner.go("/check", { form: {} });
  assert.match((await claude.use("create_doc", { docs: [{ type: "concept", title: "X", description: "x", area: "home", body: "x" }] })).text, /^Saved/);
});

test("10. starting without the two files: nothing is added, and health stays confidential", async () => {
  assert.equal((await stranger.go("/setup/files", { form: { files: "skip" } })).status, 401);
  assert.match((await owner.go("/?choose")).text, /Do not add these files/);
  assert.equal((await owner.go("/setup/files", { form: { files: "skip" } })).to, "/?choose");
  assert.match((await owner.go("/?choose")).text, /<strong>Nothing\.<\/strong>/);
  hub.id = 77; hub.commits = []; // another repository, completely empty
  assert.equal((await owner.go("/setup/repo?installation_id=5")).status, 303);
  assert.equal(hub.commits.length, 0);
  assert.equal(JSON.parse((await owner.go("/progress", { form: {} })).text).total, 0);

  assert.match((await claude.use("find_docs", {})).text, /no list of areas[\s\S]*stay confidential: health, money/);
  const made = await claude.use("create_doc", { reason: "start", docs: [
    { type: "record", title: "First day", description: "Set up 2mem.", area: "home", body: "It works." },
    { type: "record", title: "Dentist", description: "Check-up.", area: "health", body: "Next visit in spring." }] });
  assert.match(made.text, /^Saved 2 new documents[\s\S]*\[Dentist\]\S+ \[confidential\]/, made.text);
  assert.deepEqual([...hub.now.files.keys()].sort(), ["record/dentist.md", "record/first-day.md"]);
  assert.match((await claude.use("find_docs", { query: "set up" })).text, /First day/);
  const other = new Ai("Other", "https://other.example.com/cb");
  await other.register(); await other.connect(owner);
  assert.ok(!(await other.use("find_docs", { query: "visit in spring" })).text.includes("Next visit"));
  await owner.go("/rebuild", { form: {} });
  await owner.go("/progress", { form: {} });
  assert.ok(!(await other.use("find_docs", { query: "visit in spring" })).text.includes("Next visit"));

  await owner.go("/setup/files", { form: { files: "add" } });
  await owner.go("/setup/repo?installation_id=5");
  assert.ok(hub.text("_meta/settings.md"));
});

test("10a. an agent sees what it was granted, and the owner accepts what it suggests", async () => {
  const shown = await owner.go("/settings"), before = hub.text("_meta/settings.md");
  const saved = await owner.go("/settings", { form: { version: field(shown.text, "version"), text: `${before.replace(/\n## Objects[\s\S]*$/, "")}\n## Objects\n\n- on\n` } });
  assert.match(saved.text, /Your settings are saved/, saved.text);
  const robot = new Ai("Robot", "https://robot.example.com/cb");
  await robot.register(); await robot.connect(owner);
  const card = (await owner.go("/ais")).text.split("<h3>Robot</h3>")[1], id = field(card, "id");
  assert.match(card, /It works alone/);
  assert.equal((await owner.go("/apps", { form: { id, do: "agent", name: "Robot" } })).status, 303);
  assert.match((await robot.use("find_docs", { query: "works" })).text, /^Nothing found/);
  await claude.use("create_doc", { docs: [{ type: "grant", title: "Robot at home", description: "Reads and suggests.", area: "home", body: "For a test.", fields: { agent: "robot", access: "write", areas: ["home"] } }] });
  const asked = await claude.use("update_doc", { changes: [{ doc: "Robot at home", edits: [{ op: "set", field: "status", value: "given" }] }] });
  const link = /\/approve\/[\w-]+/.exec(asked.text)[0];
  assert.match((await owner.go(link)).text, /The agent (?:"|&quot;|&#34;)robot(?:"|&quot;|&#34;) could then read documents, and save or suggest changes/);
  await owner.go(link, { form: { answer: "yes" } });
  assert.match((await robot.use("find_docs", { query: "works" })).text, /First day/);
  assert.match((await robot.use("read_doc", { doc: "Dentist" })).text, /^There is no document with that name or path among the ones you may see/);
  const change = { changes: [{ doc: "First day", edits: [{ op: "append", text: "An idea." }] }] };
  assert.match((await robot.use("update_doc", change)).text, /^SUGGESTED, NOT SAVED/);
  assert.ok(!hub.text("record/first-day.md").includes("An idea."));
  const mark = /name="id" value="([\w-]+)"> Change/.exec((await owner.go("/suggestions")).text)[1];
  assert.match((await owner.go("/suggestions", { form: { id: mark, answer: "yes" } })).text, /Accepted/);
  assert.match(hub.text("record/first-day.md"), /An idea\./);
  assert.equal((await stranger.go("/suggestions", { form: { id: mark, answer: "yes" } })).status, 401);
  // One it is refused: 2mem updates and answers in one statement there.
  assert.match((await robot.use("update_doc", { changes: [{ doc: "First day", edits: [{ op: "append", text: "Another idea." }] }] })).text, /^SUGGESTED/);
  const second = /name="id" value="([\w-]+)"> Change/.exec((await owner.go("/suggestions")).text)[1];
  await owner.go("/suggestions", { form: { id: second, answer: "no" } });
  await claude.use("create_doc", { docs: [{ type: "item", title: "Paint the door", description: "The front door.", area: "home", body: "Green." }] });
  assert.match((await claude.use("find_docs", { type: "board" })).text, /^\(The text below [^\n]*\)\n\nSuggested by an AI[\s\S]*To do \(1\):\n- \[Paint the door\]/);
  const log = (await claude.use("find_docs", { type: "log" })).text;
  assert.match(log, /What happened, newest first/); assert.match(log, /Robot, declined: /); assert.match(log, /Robot, accepted: /); assert.match(log, /Robot, suggested: /); assert.match(log, /the owner: Robot: works alone/);
  await owner.go("/apps", { form: { id, do: "pause" } });
  assert.match((await robot.use("find_docs", {})).text, /^NOT DONE\. The person has paused this agent/);
});

test("10b. saves at the same moment all arrive, and the day's use is counted", async () => {
  const all = await Promise.all([1, 2, 3, 4, 5].map((n) => claude.use("update_doc", { changes: [{ doc: "First day", edits: [{ op: "append", text: `At once ${n}.` }] }] })));
  for (const r of all) assert.ok(!r.error &&!/^NOT/.test(r.text), r.text);
  for (const n of [1, 2, 3, 4, 5]) assert.equal(hub.text("record/first-day.md").split(`At once ${n}.`).length, 2);
  const card = /free allowance: \d+% used[\s\S]*?<\/details>/.exec((await owner.go("/settings")).text)[0];
  assert.match((await owner.go("/")).text, /<strong>\d+%<\/strong><span>of today&#39;s allowance used|<strong>\d+%<\/strong><span>of today's allowance used/);
  assert.match(card, /of 5 million/); assert.match(card, /What took the most: [^<]*(?:searches|saving|your 2mem page)/);
  assert.ok(!/<li>0% of the rows read from the database: 0 of/.test(card), "Cloudflare's own runtime says how many rows were read");
});

test("10c. upkeep finds what can be tidied, and the owner's yes does it", async () => {
  const doc = (title, body, more) => note({ type: "reference", title, body, more });
  hub.push({ ...Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`reference/page-${i}.md`, doc(`Page ${i}`, `Words ${i}.`, i < 3 ? "tags:\n  - recipe\n" : "")])), "reference/cake.md": doc("Cake", "Flour. Like Page 7.", "tags:\n  - recipes\n"),
    "reference/book.md": doc("Book", ["Roof", "Walls", "Pipes"].map((h) => `## ${h}\n\n${`A line about ${h}.\n`.repeat(900)}`).join("\n")) });
  const minute = () => fetch(`${origin}/cdn-cgi/local/scheduled?cron=${encodeURIComponent("* * * * *")}&time=${Date.UTC(2026, 11, 18, 10, 30)}`);
  let page = "";
  for (let i = 0; i < 20 && !page.includes("Use one tag"); i++) { assert.equal((await minute()).status, 200); page = (await owner.go("/suggestions?show=tidy")).text; }
  for (let i = 0; i < 6; i++) await minute();
  page = (await owner.go("/suggestions?show=tidy")).text;
  assert.match((await claude.use("find_docs", {})).text, /for tidying up\. Nothing has been changed\./);
  const tag = /value="([\w-]+)"> Use one tag/.exec(page)[1], split = /\/approve\/([\w-]+)">Split /.exec(page)[1];
  assert.equal((await stranger.go("/suggestions", { form: { id: tag, answer: "yes" } })).status, 401);
  assert.match((await owner.go("/suggestions", { form: { id: tag, answer: "yes" } })).text, /Accepted/);
  assert.ok(!hub.text("reference/cake.md").includes("recipes"));
  assert.match((await owner.go(`/approve/${split}`)).text, /2mem suggests this[\s\S]*- Roof\n- Walls\n- Pipes/);
  await owner.go(`/approve/${split}`, { form: { answer: "yes" } });
  assert.match(hub.text("reference/book.md"), /This part has a document of its own: \[Book: Roof\]\(\/reference\/book-roof\.md\)/);
  assert.ok(hub.text("reference/book-roof.md").split("A line about Roof.").length === 901);
});

test("10d. an agent: a step that is not allowed is refused, a change waits, a brief lists it, and a pause holds", async () => {
  const chief = new Ai("Chief", "https://chief.example.com/cb");
  await chief.register(); await chief.connect(owner);
  const id = field((await owner.go("/ais")).text.split("<h3>Chief</h3>")[1], "id");
  await owner.go("/apps", { form: { id, do: "agent", name: "Chief" } });
  const made = await claude.use("create_doc", { docs: [{ type: "grant", title: "Chief at home", description: "Helps and briefs.", area: "home", body: "For a test.", fields: { agent: "chief", access: "write", types: ["suggestion", "item", "record", "announcement"] } },
    { type: "item", title: "Clean the gutter", description: "Before winter.", area: "home", body: "Both sides.", fields: { agent: "chief" } }] });
  assert.match(made.text, /^Saved/);
  const link = /\/approve\/[\w-]+/.exec((await claude.use("update_doc", { changes: [{ doc: "Chief at home", edits: [{ op: "set", field: "status", value: "given" }] }] })).text)[0];
  assert.match((await owner.go(link)).text, /It would also see every suggestion that waits for you/);
  await owner.go(link, { form: { answer: "yes" } });
  const move = (value) => chief.use("update_doc", { changes: [{ doc: "Clean the gutter", edits: [{ op: "set", field: "status", value }] }] });
  assert.match((await move("done")).text, /^Saved/);
  const wrong = await move("waiting");
  assert.ok(wrong.error && /^NOT/.test(wrong.text) && /done/.test(wrong.text), wrong.text);
  assert.match(hub.text("item/clean-the-gutter.md"), /status: done/);
  assert.match((await chief.use("update_doc", { changes: [{ doc: "First day", edits: [{ op: "append", text: "From the chief." }] }] })).text, /^SUGGESTED, NOT SAVED/);
  assert.ok(!hub.text("record/first-day.md").includes("From the chief."));
  const brief = (await chief.use("find_docs", { type: "suggestion" })).text, name = /suggestion:[\w-]+(?= from Chief)/.exec(brief)[0];
  assert.match(brief, /You cannot answer for them/);
  const answer = { changes: [{ doc: name, edits: [{ op: "set", field: "status", value: "accepted" }] }] };
  await chief.use("update_doc", answer);
  assert.ok(!hub.text("record/first-day.md").includes("From the chief."));
  assert.ok(!(await claude.use("update_doc", answer)).error);
  assert.match(hub.text("record/first-day.md"), /From the chief\./);
  // One announcement: told once, answered in a chat and on the page. Cloudflare's own database has to do the sums in it.
  const heard = async () => (await claude.use("find_docs", { type: "item" })).text, TELLS = /Chief has something for them/;
  assert.match((await chief.use("save_record", { announcement: { text: "The gutter man comes at 2.", docs: ["Clean the gutter"] } })).text, /^The announcement is set/);
  const first = await heard();
  assert.match(first, TELLS); assert.match(first, /"The gutter man comes at 2\."\nGive the person this link with it: \[Clean the gutter\]\(http[^)\s]+\/blob\/[^)\s]+\/item\/clean-the-gutter\.md\)/); assert.doesNotMatch(await heard(), TELLS);
  const one = /"id": "(\w+)"/.exec(first)[1];
  assert.match((await owner.go("/")).text, /The gutter man comes at 2\.[\s\S]*>Seen<[\s\S]*>Tomorrow</);
  await owner.go("/announcement", { form: { id: one, answer: "tomorrow" } });
  assert.match((await owner.go("/")).text, /Comes back \d{4}-\d\d-\d\d, from Chief/); assert.doesNotMatch(await heard(), TELLS);
  assert.match((await claude.use("save_record", { announcement: { id: one, answer: "done" } })).text, /^Written down: done/);
  assert.match((await chief.use("find_docs", { type: "announcement" })).text, /The person answered "done"/);
  await owner.go("/apps", { form: { id, do: "pause" } });
  assert.match((await move("active")).text, /^NOT DONE\. The person has paused this agent/);
  assert.match(hub.text("item/clean-the-gutter.md"), /status: done/);
});

test("10e. since when a task is in its state: kept by the database itself, also through a step and another name", async () => {
  const list = async (more = {}) => (await claude.use("find_docs", { type: "item", ...more })).text, far = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const edit = (doc, e) => claude.use("update_doc", { changes: [{ doc, edits: [e] }] });
  assert.match((await claude.use("create_doc", { docs: [{ type: "item", title: "Oil the hinges", description: "They squeak.", area: "home", body: "All six." }] })).text, /^Saved/);
  assert.match(await list(), /\[Oil the hinges\][^\n]*\(item, queued since \d{4}-\d\d-\d\d,/);
  assert.match((await edit("Oil the hinges", { op: "set", field: "status", value: "active" })).text, /^Saved/);
  assert.match((await edit("Oil the hinges", { op: "rename", title: "Oil the gate" })).text, /^Saved/);
  assert.match(await list(), /\[Oil the gate\][^\n]*\(item, active since \d{4}-\d\d-\d\d,/);
  assert.match(await list({ unmoved_since: far(2) }), /Oil the gate/);
  assert.doesNotMatch(await list({ unmoved_since: far(-2) }), /Oil the gate/);
});

test("11. strangers cannot fill the database with apps", async () => {
  let last = 201;
  for (let i = 0; i < 25 && last === 201; i++) last = await new Ai(`a${i}`, "https://x.example.com/cb").register();
  assert.equal(last, 429);
});
