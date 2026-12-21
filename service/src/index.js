// Where every request arrives: an AI at /mcp, the sign-in of an AI, or the owner in a browser.
import { AuthorizationError, CimdFetchError, OAuthProvider } from "@cloudflare/workers-oauth-provider";
import pkg from "../package.json" with { type: "json" };
import { checkIsDue, checkRegularly, checkUpdate, keep, lookAtSaves, markSeen } from "./check.js";
import { GitHub } from "./github.js";
import { decline, openLinks, suggest } from "./hints.js";
import { sayUsedUp, usedUp, usedUpPage } from "./limit.js";
import { catchUp, setAsideNotes, strayAreas } from "./map.js";
import { handleMcp } from "./mcp.js";
import { known, learn, roughen } from "./meaning.js";
import * as O from "./owner.js";
import * as P from "./pages.js";
import { answerAsk } from "./save.js";
import { PROJECT } from "./starter.js";
import { SignInStore, loadMeta, loadWith, setMeta, sha256, sweep } from "./store.js";
import { zoneName } from "./time.js";
import { collect, look, saveNext, throwAway, unsaved } from "./waiting.js";

const now = () => Math.floor(Date.now() / 1000);
const read = (v) => (v ? JSON.parse(v) : undefined);

/** Everything a request needs, from one read of the database. */
async function load(env, request, known) {
  const meta = known ?? await loadMeta(env.DB);
  const url = request && new URL(request.url);
  const state = { app: read(meta.app), repo: read(meta.repo), token: read(meta.token) };
  const api = env.GITHUB_API ?? "https://api.github.com";
  return {
    db: env.DB, meta, state, request, url, origin: url?.origin, api, web: env.GITHUB_WEB ?? "https://github.com", fetcher: (...a) => fetch(...a),
    session: (app, open = false) => ({
      db: env.DB, ai: env.AI, meta, app, open, origin: url?.origin, areas: read(meta.areas) ?? [], isPublic: meta.public === "yes",
      newer: isNewer(meta.latest, pkg.version) ? meta.latest : "", gh: new GitHub({ db: env.DB, api, state }),
    }),
  };
}

export function isNewer(a, b) {
  const [x, y] = [a, b].map((v) => /^(\d+)\.(\d+)\.(\d+)$/.exec(v ?? "")?.slice(1).map(Number));
  if (!x || !y) return false;
  const i = x.findIndex((n, k) => n !== y[k]);
  return i >= 0 && x[i] > y[i];
}

/** The AI's requests. The sign-in library has already checked who is asking. */
const ai = {
  async fetch(request, env, ctx) {
    return handleMcp(request, async () => {
      const { meta, row: app } = await loadWith(env.DB, env.DB.prepare("SELECT * FROM apps WHERE id = ?").bind(String(ctx.props?.app ?? "")));
      const c = await load(env, request, meta);
      if (!c.state.repo || !app) return null;
      const confidential = app.confidential === 1;
      return c.session({ id: app.id, name: app.name, confidential }, confidential && app.open_until > now());
    }, { wait: { kv: env.WAITING, app: ctx.props?.app } });
  },
};

/** Only reading: while the database does not answer, nobody can connect, and no sign-in is renewed. */
const copiesOf = (kv) => ({ get: (k, options) => kv.get(k, options) });

/**
 * An AI calls while the database's daily allowance is used up. The sign-in library checks it against the copies. When it
 * is not among those, the AI hears how 2mem works, which is no secret, and why nothing else does.
 */
async function aiWhilePaused(request, env, ctx, e) {
  const same = request.clone();
  if (env.WAITING) try {
    const res = await provider(new URL(request.url).origin).fetch(request, { ...env, OAUTH_KV: copiesOf(env.WAITING) }, ctx);
    if (res.status !== 401) return res;
  } catch (other) { console.warn("sign-in copies not read", String(other?.message ?? other)); }
  return handleMcp(same, async () => { throw e; });
}

const pages = {
  async fetch(request, env) {
    try { return await route(await load(env, request), env); } catch (e) {
      if (e instanceof AuthorizationError && e.redirectTo) return Response.redirect(e.redirectTo, 302);
      if (e instanceof AuthorizationError) return P.message("That did not work", `${e.description} Start again from your AI.`, { status: 400 });
      if (e instanceof CimdFetchError) return P.message("That did not work", "2mem could not check who made this app. Start again from your AI.", { status: 400 });
      if (usedUp(e)) return usedUpPage();
      if (e?.status) return P.message("GitHub did not answer as expected", e.message, { status: 502, again: "/" });
      console.error("page failed", e?.stack ?? e);
      return P.message("Something went wrong", "Nothing was lost. Try again in a minute.", { status: 500, again: "/" });
    }
  },
};

async function route(c, env) {
  const { request, url, state } = c;
  const path = url.pathname, post = request.method === "POST";
  // For a check from outside, because 2mem cannot say by itself that it is down. The database has answered by now.
  if (path === "/ok" && request.method === "GET") return new Response("ok\n", { headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" } });
  if (post ? !O.ownForm(request, c.origin) : request.method !== "GET") return P.message("Not allowed", "This can only be done from your own 2mem page.", { status: 403 });

  if (!state.app) {
    if (path === "/setup/app") return O.afterConnect(c);
    return path === "/" ? O.connect(c) : O.redirect("/");
  }
  if (path === "/sign-in") return O.signIn(c);
  if (path === "/signed-in") return O.afterSignIn(c);
  if (path === "/setup/app") return O.redirect("/");
  if (!(await O.signedIn(c))) {
    if (post) return P.message("Please sign in again", "Your sign-in has ended. Nothing was changed.", { status: 401, again: "/sign-in?to=/" });
    return path === "/" ? P.welcomePage() : O.redirect(`/sign-in?to=${encodeURIComponent(path + url.search)}`);
  }

  // From here on it is the owner.
  if (path === "/sign-out" && post) return O.signOut(c);
  if (path === "/setup/repo") return O.afterChoose(c);
  if (path === "/setup/files" && post) return O.startFiles(c);
  if (path === "/setup/use" && post) return O.afterChoose(c, { confirmed: true });
  if (!state.repo || (path === "/" && url.searchParams.has("choose"))) return path === "/" ? O.choose(c) : O.redirect("/");
  if (path === "/") return home(c);
  if (path === "/authorize") return post ? consented(c, env) : consent(c, env);
  if (path === "/progress" && post) return progress(c);
  const ask = /^\/approve\/([\w-]{10,40})$/.exec(path);
  if (ask) return post ? answer(c, ask[1]) : showAsk(c, ask[1]);
  const waited = /^\/waiting\/(\w{10,40})$/.exec(path)?.[1];
  if (waited && post) { await throwAway(c.db, waited); return O.redirect("/"); }
  if (waited) { const u = await look(c.db, waited); return u ? P.unsavedPage(u, c.meta.zone) : O.redirect("/"); }
  if (path === "/done" && post) {
    await setMeta(c.db, "welcomed", "yes").run();
    return (await c.request.formData()).get("out") ? O.signOut(c) : O.redirect("/");
  }
  if (path === "/seen" && post) { await markSeen(c.db, (await c.request.formData()).getAll("key").map(String).slice(0, 50)); return O.redirect("/"); }
  if (path === "/no-link" && post) { const f = await c.request.formData(); await decline(c.db, String(f.get("src")), String(f.get("dst"))); return O.redirect("/"); }
  if (path === "/apps" && post) return changeApp(c, env);
  if (path === "/check" && post) { await O.checkRepository(c.db, c.session().gh); return O.redirect("/"); }
  if (path === "/rebuild" && post) {
    // What was learned stays: `learn` compares it with the text, and only asks the model about what is different.
    await c.db.batch([c.db.prepare("UPDATE documents SET sha = '', updated = NULL"), setMeta(c.db, "head", null), setMeta(c.db, "settings_sha", null)]);
    return O.redirect("/");
  }
  return P.message("Not here", "There is nothing at this address.", { status: 404 });
}

/** Where the owner is in the setup: adding an AI, trying it, seeing that it worked, or finished. */
const stepOf = (c, apps) => (!apps ? "ai" : c.meta.welcomed ? "home" : c.meta.first ? "won" : "try");

async function home(c) {
  const [apps, asks, left] = (await c.db.batch([
    c.db.prepare("SELECT id, name, host, confidential, open_until, created FROM apps ORDER BY created"),
    c.db.prepare("SELECT id, title FROM asks WHERE state = 'waiting' AND created > ? ORDER BY created DESC LIMIT 20").bind(now() - 86400),
    unsaved(c.db),
  ])).map((r) => r.results);
  const s = c.session();
  return P.homePage({
    aside: await setAsideNotes(c.db), stray: await strayAreas({ ...s, open: true }, true), links: await openLinks({ ...s, open: true }, 50),
    findings: read(c.meta.findings)?.items ?? [], upgrade: read(c.meta.upgrade), checked: read(c.meta.checked), every: c.meta.every || "daily",
    step: stepOf(c, apps.length), first: read(c.meta.first), asks, unsaved: left, origin: c.origin, github: c.web, repo: c.state.repo, isPublic: s.isPublic, version: pkg.version, newer: s.newer, project: PROJECT, login: c.state.app.owner?.login, zone: c.meta.zone,
    apps: apps.map((a) => ({ ...a, open: a.confidential && a.open_until > now() })),
  });
}

async function progress(c) {
  const s = c.session();
  const zone = zoneName((await c.request.formData().catch(() => null))?.get("zone"));
  if (zone && zone !== c.meta.zone) await setMeta(c.db, "zone", zone).run();
  const step = stepOf(c, (await c.db.prepare("SELECT count(*) AS n FROM apps").first()).n);
  try {
    const { left } = await catchUp(s);
    const { v } = (await c.db.prepare("SELECT v FROM meta WHERE k = 'progress'").first()) ?? { v: '{"done":0,"total":0}' };
    const total = await known(c.db, v);
    // Learning their meaning takes the most computing time, so the page leaves that to the work in the background.
    return Response.json({ done: left ? JSON.parse(v).done : total, total, left, learning: Number(s.meta.learning) || 0, step });
  } catch (e) {
    if (!e.status) throw e;
    return Response.json({ error: e.message, step });
  }
}

/** Another app's sign-in: show who is asking, then connect it once the owner says yes. */
async function consent(c, env) {
  const request = await env.OAUTH_PROVIDER.parseAuthRequest(c.request);
  const details = await env.OAUTH_PROVIDER.describeConsent(request);
  const { handle, headers } = await env.OAUTH_PROVIDER.beginConsent(request);
  return P.consentPage(details, handle, headers, new URL(request.redirectUri).origin, await connected(c, request.clientId));
}

/** The connections this app already has. Claude, for one, introduces itself the same way for every person and account. */
const connected = async (c, client) => (await c.db.prepare("SELECT id, name FROM apps WHERE client = ? ORDER BY created, id").bind(client).all()).results;
const oneLine = (v) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, 60);

async function consented(c, env) {
  const form = await c.request.formData(), handle = String(form.get("handle") ?? "");
  const decision = String(form.get("decision") ?? "");
  if (!/^(?:approve|another|same:\w+)$/.test(decision)) {
    const { headers } = await env.OAUTH_PROVIDER.denyConsent(c.request, handle);
    return new Response(null, { status: 302, headers });
  }
  const { request, headers } = await env.OAUTH_PROVIDER.approveConsent(c.request, handle, { scope: ["notes"] });
  const details = await env.OAUTH_PROVIDER.describeConsent(request);
  // Every account gets its own entry, so that confidential notes and "Disconnect" apply to that account alone.
  const host = new URL(request.redirectUri).hostname, known = await connected(c, request.clientId), another = decision === "another" && known.length > 0;
  const again = another ? null : known.find((a) => decision === `same:${a.id}`) ?? known[0];
  const id = again?.id ?? (await sha256(another ? `${request.clientId} ${crypto.randomUUID()}` : request.clientId)).slice(0, 20);
  const name = again?.name ?? ((another && oneLine(form.get("label"))) || oneLine(details.clientName) || "An AI");
  await c.db.prepare(`INSERT INTO apps (id, client, name, host, created) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET
    confidential = CASE WHEN host = excluded.host THEN confidential ELSE 0 END, open_until = 0, host = excluded.host, created = excluded.created`)
    .bind(id, request.clientId, name, host, now()).run();
  const { redirectTo } = await env.OAUTH_PROVIDER.completeAuthorization({ request, userId: String(c.state.app.owner.id), metadata: { app: id }, scope: ["notes"], props: { app: id },
    // The same account can be signed in on a second computer, and another account must not sign this one out.
    revokeExistingGrants: false });
  headers.set("Location", redirectTo);
  return new Response(null, { status: 302, headers });
}

async function changeApp(c, env) {
  const form = await c.request.formData(), id = String(form.get("id") ?? "");
  const app = await c.db.prepare("SELECT * FROM apps WHERE id = ?").bind(id).first();
  if (!app) return O.redirect("/");
  const set = (sql, ...v) => c.db.prepare(`UPDATE apps SET ${sql} WHERE id = ?`).bind(...v, id).run();
  switch (form.get("do")) {
    case "confidential-on": await set("confidential = 1"); break;
    case "confidential-off": await set("confidential = 0, open_until = 0"); break;
    case "close": await set("open_until = 0"); break;
    case "disconnect":
      // Removing it here ends its access at once; the rest is tidying up.
      await c.db.prepare("DELETE FROM apps WHERE id = ?").bind(id).run();
      if (!(await connected(c, app.client)).length) await env.OAUTH_PROVIDER.deleteClient(app.client);
      else await endSignIns(c, env, id);
      break;
    default:
  }
  return O.redirect("/");
}

/** Another account still uses the same app, so only this connection's sign-ins go. */
async function endSignIns(c, env, id) {
  const owner = String(c.state.app.owner.id);
  for (let cursor; ;) {
    const page = await env.OAUTH_PROVIDER.listUserGrants(owner, { cursor });
    for (const g of page.items) if (g.metadata?.app === id) await env.OAUTH_PROVIDER.revokeGrant(g.id, owner);
    if (!(cursor = page.cursor)) return;
  }
}

async function showAsk(c, id) {
  const ask = await c.db.prepare("SELECT * FROM asks WHERE id = ? AND created > ?").bind(id, now() - 86400).first();
  if (!ask) return P.answeredPage({ state: "gone", text: "This question is no longer open. Ask your AI to try again." });
  if (ask.state !== "waiting") return P.answeredPage({ state: ask.state, text: ask.result });
  return P.askPage(ask, await c.db.prepare("SELECT name FROM apps WHERE id = ?").bind(ask.app).first());
}

async function answer(c, id) {
  const yes = (await c.request.formData()).get("answer") === "yes";
  const ask = await c.db.prepare("SELECT app FROM asks WHERE id = ?").bind(id).first();
  const app = ask && (await c.db.prepare("SELECT * FROM apps WHERE id = ?").bind(ask.app).first());
  if (yes && !app) return P.answeredPage({ state: "gone", text: "The AI that asked for this is no longer connected, so nothing was changed." });
  // The change runs with the same view the AI had, so it cannot reach more than was shown.
  const open = !!app && app.confidential === 1 && app.open_until > now();
  return P.answeredPage(await answerAsk(c.session({ id: app?.id, name: app?.name, confidential: app?.confidential === 1 }, open), id, yes));
}

/** At most this many new apps may introduce themselves in an hour; a stranger could otherwise fill the database. */
const NEW_APPS_AN_HOUR = 20;

const providers = new Map();
function provider(origin) {
  let p = providers.get(origin);
  if (!p) {
    p = new OAuthProvider({
      apiRoute: "/mcp", apiHandler: ai, defaultHandler: pages,
      authorizeEndpoint: "/authorize", tokenEndpoint: "/oauth/token", clientRegistrationEndpoint: "/oauth/register",
      scopesSupported: ["notes"], requiredScopes: ["notes"], clientIdMetadataDocumentEnabled: true,
      resourceMetadata: { resource: `${origin}/mcp`, authorization_servers: [origin] },
      // A connection lasts for as long as it is used at least once in 90 days.
      refreshTokenTTL: 90 * 86400, refreshTokenIdleTTL: 90 * 86400,
      // Renewing needs the database. With an hour, as usual, no AI could set anything aside an hour after the allowance
      // is used up. "Disconnect" does not wait for this: it ends the access at once.
      accessTokenTTL: 7 * 86400,
      // Apps the owner never connected are removed every day instead.
      clientRegistrationTTL: undefined,
    });
    if (providers.size > 4) providers.clear();
    providers.set(origin, p);
  }
  return p;
}

async function tooManyNewApps(db) {
  const { n } = await db.prepare("SELECT count(*) AS n FROM kv WHERE k >= 'client:' AND k < 'client;' AND v ->> '$.registrationDate' > ?").bind(now() - 3600).first();
  return n >= NEW_APPS_AN_HOUR;
}

// The tables have to exist before the sign-in library looks for anything in them.
let tables = false;

async function serve(request, env, ctx) {
  const url = new URL(request.url);
  if (!tables) { await loadMeta(env.DB); tables = true; }
  // People paste the page's own address into their AI, because it is the one they know. Send the AI on to /mcp,
  // with the same request. The owner's own forms are not JSON, so they never get here.
  if (url.pathname === "/" && fromAnAi(request)) return new Response(null, { status: 307, headers: { Location: `${url.origin}/mcp` } });
  if (url.pathname === "/oauth/register" && request.method === "POST") {
    if (await tooManyNewApps(env.DB)) return Response.json({ error: "temporarily_unavailable", error_description: "Too many new apps. Try again in an hour." }, { status: 429 });
  }
  return provider(url.origin).fetch(request, { ...env, OAUTH_KV: new SignInStore(env.DB, { copies: env.WAITING }) }, ctx);
}

export default {
  async fetch(request, env, ctx) {
    try { return await serve(request, env, ctx); } catch (e) {
      if (!usedUp(e)) throw e;
      return sayUsedUp(request, (r) => aiWhilePaused(r, env, ctx, e));
    }
  },

  /**
   * Once an hour: read changed notes, see that the repository is still private, look for a new version. In the other
   * minutes, only while 2mem is still reading notes or learning their meaning, so a large copy is done in minutes, not
   * days. Those minutes look only at what 2mem wrote down last time, and do nothing when it is all done.
   */
  async scheduled(event, env) {
    const c = await load(env).catch((e) => { if (!usedUp(e)) throw e; });
    if (!c?.state.repo) return;
    const at = new Date(event.scheduledTime), hourly = at.getUTCMinutes() === 17;
    // The allowance is new at midnight UTC. Looking every minute all day would use up the other storage's own allowance.
    if (env.WAITING && (hourly || (c.meta.waiting && at.getUTCMinutes() % 5 === 0) || (at.getUTCHours() === 0 && at.getUTCMinutes() < 10))) {
      try { if (await collect(env.WAITING, c.db)) c.meta.waiting ??= "{}"; } catch (e) { console.warn("not collected", String(e?.message ?? e)); }
    }
    // Runs cut off by a used-up allowance look the same as runs cut off for computing time. That allowance is new each
    // UTC day, so only today's count is kept: what is really too heavy is cut off again within half an hour.
    const today = at.toISOString().slice(0, 10), was = read(c.meta.rest), rest = was?.day === today ? was : null;
    if (!hourly && (!behind(c.meta) || rest?.until > now())) return;
    // Cloudflare stops work that takes too much computing time without a word, and when that keeps happening it stops
    // everything else too. So the next run is put off first, longer each time, and taken back when this one ends well.
    const n = Math.min((rest?.n ?? 0) + 1, 6);
    await setMeta(c.db, "rest", { n, until: now() + 60 * 2 ** n, day: today }).run();
    const s = c.session();
    // One of these in each run, to stay within its computing time.
    let left = 0, reached = false;
    // Without GitHub nothing can be saved, and that is not the fault of what waits, so it is not tried.
    const jobs = [async () => { ({ left } = await catchUp(s)); reached = true; }, () => left || (c.meta.waiting && reached ? saveNext(c.db, c.meta, c.session) : updateToCheck(c.meta) ? checkUpdate(s) : hourly && checkIsDue(c.meta) ? checkRegularly(s) : c.meta.unsure ? lookAtSaves(s) : c.meta.roughen ? roughen(s) : c.meta.suggest && !(Number(s.meta.learning) > 0) ? suggest(s) : learn(s))];
    if (hourly) jobs.push(() => sweep(c.db), () => lookAtSaves(s));
    // It ended in the middle many times in a row, so something is too heavy for it. It goes on trying, but the owner should know.
    if (rest?.n >= STUCK) jobs.unshift(() => keep(c.db, [{ key: `stuck ${at.toISOString().slice(0, 10)}`, text: "2mem's work in the background was cut off several times in a row, most likely because it used more computing time than Cloudflare's free plan allows. Documents and saves are not affected, but searches may miss what is new. If this does not pass within a day, report it: the help page says how." }]));
    if (hourly && at.getUTCHours() % 6 === 0) jobs.unshift(() => O.checkRepository(c.db, s.gh), () => lookForNewVersion(c));
    for (const job of jobs) try { await job(); } catch (e) { console.warn("scheduled work", String(e?.message ?? e)); }
    await setMeta(c.db, "rest", null).run();
  },
};

/** An MCP request: JSON sent by POST, or a stream asked for. */
function fromAnAi(request) {
  const type = request.headers.get("content-type") ?? "", accept = request.headers.get("accept") ?? "";
  return (request.method === "POST" && type.includes("application/json")) || (request.method === "GET" && accept.includes("text/event-stream") && !accept.includes("text/html"));
}

const STUCK = 5;
const updateToCheck = (meta) => !!meta.upgrade && JSON.parse(meta.upgrade).state === "waiting";

/** Still reading notes from GitHub, saving what had to wait, learning their meaning, looking for possible links, or checking something. */
function behind(meta) {
  const { done = 0, total = 0 } = JSON.parse(meta.progress ?? "{}");
  return done < total || !!meta.waiting || Number(meta.learning) > 0 || !!meta.roughen || !!meta.suggest || !!meta.unsure || updateToCheck(meta);
}

async function lookForNewVersion(c) {
  const res = await fetch(`https://raw.githubusercontent.com/${PROJECT}/main/service/package.json`);
  const { version } = res.ok ? await res.json() : {};
  if (/^\d+\.\d+\.\d+$/.test(version)) await setMeta(c.db, "latest", version).run();
}
