// Where every request arrives: an AI at /mcp, the sign-in of an AI, or the owner in a browser.
import { AuthorizationError, CimdFetchError, OAuthProvider } from "@cloudflare/workers-oauth-provider";
import pkg from "../package.json" with { type: "json" };
import { NO_END, accept, agentName, appOf, countCall, grants, heardFrom, inWords, isOpen, isPaused, saveAccepted, statesOfAsks, tooLate, waitingFor, whoAsked, withDocs, workArea } from "./agents.js";
import { forPage } from "./announce.js";
import { coming, giveDates, lookForDates } from "./calendar.js";
import { checkIsDue, checkRegularly, checkUpdate, keep, lookAtSaves, markSeen } from "./check.js";
import { fileEvents, forgetEvents, note } from "./events.js";
import { GitHub } from "./github.js";
import * as Desk from "./desk.js";
import { suggest } from "./hints.js";
import * as H from "./home.js";
import { pressing } from "./ledger.js";
import { sayUsedUp, usedUp, usedUpPage } from "./limit.js";
import { linkThemselves, lookAgain } from "./linking.js";
import { catchUp, setAsideNotes, strayAreas, takeSettings, unusable } from "./map.js";
import { handleMcp } from "./mcp.js";
import { known, learn, roughen } from "./meaning.js";
import { hush, measured, unnamed } from "./measure.js";
import * as O from "./owner.js";
import * as P from "./pages.js";
import { Refusal, SETTINGS_PATH, forOwner, momentOf, noTools } from "./note.js";
import { BUSY, answerAsk, asOwner, changeSettings, cutOff, lookAtWorking, openAsk, readSettings, sayNo, updateAsOwner } from "./save.js";
import { understood } from "./settings.js";
import { PROJECT, STARTER } from "./starter.js";
import { SignInStore, UPKEEP, isNewer, loadMeta, loadWith, setMeta, sha256, sweep } from "./store.js";
import { dayStart, localDay, zoneName } from "./time.js";
import { forgetAsked, openIdeas, settingsOf, upkeep, upkeepIsDue } from "./upkeep.js";
import { count, forgetUse, isSaving, meter, useToday, warnOfUse } from "./use.js";
import { collect, look, markApp, saveNext, throwAway, unsaved } from "./waiting.js";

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
    // Which version this is, which one is out, and where to get it.
    program: () => ({ version: pkg.version, newer: isNewer(meta.latest, pkg.version) ? meta.latest : "", upgrade: read(meta.upgrade), project: PROJECT, github: env.GITHUB_WEB ?? "https://github.com", login: state.app?.owner?.login, zone: meta.zone }),
    session: (app, open = false) => ({
      db: env.DB, ai: env.AI, meta, app, open, origin: url?.origin, areas: read(meta.areas) ?? [], types: read(meta.types) ?? [], processes: read(meta.processes) ?? [], isPublic: meta.public === "yes",
      web: state.repo && `${env.GITHUB_WEB ?? "https://github.com"}/${state.repo.full}/blob/${state.repo.branch}`,
      newer: isNewer(meta.latest, pkg.version) ? meta.latest : "", gh: new GitHub({ db: env.DB, api, state }),
    }),
  };
}

/** The AI's requests. The sign-in library has already checked who is asking. */
const ai = {
  async fetch(request, env, ctx) {
    return handleMcp(request, async () => {
      const { meta, row: app } = await loadWith(env.DB, env.DB.prepare("SELECT * FROM apps WHERE id = ?").bind(String(ctx.props?.app ?? "")));
      const c = await load(env, request, meta);
      if (!c.state.repo || !app) return null;
      const s = Object.assign(c.session(appOf(app), isOpen(app)), { use: env.USE, later: (work) => ctx.waitUntil(work) });
      const { over, work } = app.agent && !isPaused(s) ? countCall(env.DB, app, meta) : { work: heardFrom(env.DB, app) };
      if (work) ctx.waitUntil(work);
      return Object.assign(s, { over });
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
    // Trying again repeats the same step: during the setup, that is not the first page.
    const again = new URL(request.url).pathname.startsWith("/setup/") ? "/setup/repo" : "/";
    try { return await route(await load(env, request), env); } catch (e) {
      if (e instanceof AuthorizationError && e.redirectTo) return Response.redirect(e.redirectTo, 302);
      if (e instanceof AuthorizationError) return P.message("That did not work", `${e.description} Start again from your AI.`, { status: 400 });
      if (e instanceof CimdFetchError) return P.message("That did not work", "2mem could not check who made this app. Start again from your AI.", { status: 400 });
      if (usedUp(e)) return usedUpPage(new URL(request.url).pathname);
      if (e?.status) return P.message("GitHub did not answer as expected", e.message, { status: 502, again });
      console.error("page failed", e?.stack ?? e);
      return P.message("Something went wrong", "Nothing was lost. Try again in a minute.", { status: 500, again });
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
  if (env.USE) env.USE.every = 1;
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
  if (waited) {
    const u = await look(c.db, waited);
    if (!u) return O.redirect("/");
    if (!post) return P.unsavedPage(u, c.meta.zone);
    if ((await c.request.formData()).get("sure") !== "yes") return P.throwAwayPage(u);
    await throwAway(c.db, waited);
    return O.say(`Thrown away: ${u.title}`);
  }
  if (path === "/done" && post) {
    const f = await c.request.formData();
    // "Skip this" on the last step goes on to the congratulations, which then has no first document to show.
    if (f.get("skip")) { await setMeta(c.db, "skipped", "yes").run(); return O.redirect("/"); }
    await setMeta(c.db, "welcomed", "yes").run();
    return f.get("out") ? O.signOut(c) : O.redirect("/");
  }
  if (path === "/seen" && post) { await markSeen(c.db, (await c.request.formData()).getAll("key").map(String).slice(0, 50)); return O.say("Taken off the list. Your AIs do not remind you of it any more."); }
  if (path === "/announcement" && post) return Desk.answerAnnouncement(c);
  if (path === "/links") return post ? Desk.answeredLinks(c) : Desk.links(c);
  // It was called the ledger before 2.0.2: a bookmark, or a page that was open during the update, still leads there.
  if (path === "/ledger" && !post) return O.redirect(`/objects${c.url.search}`);
  if (path === "/objects" || path === "/ledger") return post ? Desk.changeTask(c) : Desk.ledger(c);
  if (path === "/log" && !post) return Desk.log(c);
  if (path === "/new") return post ? Desk.create(c) : Desk.blank(c);
  if (path === "/types") return post ? Desk.createType(c) : Desk.blankType(c);
  if (path === "/help" && !post) return P.helpPage({ nav: await Desk.navFor(c, path), github: c.web, project: PROJECT });
  if (path === "/settings") return post ? saveSettings(c) : settings(c);
  if (path === "/ais" && !post) return ais(c);
  if (path === "/apps" && post) return changeApp(c, env);
  if (path === "/suggestions") return post ? answerSuggestions(c) : suggestions(c);
  if (path === "/grants" && post) return endGrant(c);
  if (path === "/check" && post) return O.say(await O.checkRepository(c.db, c.session().gh) ? "Your documents repository is private." : "Your documents repository is still public.");
  if (path === "/rebuild" && post) {
    // What was learned stays: `learn` compares it with the text, and only asks the model about what is different.
    await c.db.batch([c.db.prepare("UPDATE documents SET sha = '', updated = NULL"), setMeta(c.db, "head", null), setMeta(c.db, "settings_sha", null), setMeta(c.db, "types_sha", null)]);
    return O.say("2mem reads all your documents again. You see below how far it is.");
  }
  return P.message("Not here", "There is nothing at this address.", { status: 404 });
}

/** The owner's settings, to change here. Someone who started without the settings file gets the usual text to begin with. */
async function settings(c) {
  const s = c.session(), { text, version } = await readSettings(s);
  // What the page says about them has to be what counts.
  await takeAgain(c, s, { text, version });
  if (!c.url.searchParams.has("text")) return Desk.settings(c, { text, version });
  return P.settingsPage({ nav: await Desk.navFor(c, "/settings"), text: text || STARTER[SETTINGS_PATH], version, now: countsNow(s, text), types: s.types, github: c.web, repo: c.state.repo });
}

/** A new version can understand more of the same settings, such as "- therapy: confidential". So each version takes them once more. */
async function takeAgain(c, s, found) {
  if (!c.meta.settings_sha || c.meta.settings_by === pkg.version) return;
  const { text, version } = found ?? await readSettings(s);
  // Changed since? Then they are read anyway.
  if (version === s.meta.settings_sha) await c.db.batch([...takeSettings(s, text, version), setMeta(c.db, "settings_by", pkg.version)]);
}

/** Without a settings file nothing of the usual text counts yet, but what is confidential stays that way. */
function countsNow(s, text) {
  if (text) return understood(text);
  const closed = s.areas.filter((a) => a.confidential).map((a) => a.name);
  return `You have no settings yet. ${closed.length ? `Confidential all the same: ${closed.join(", ")}. ` : ""}The text below is the usual one. It counts once you press Save.`;
}

async function saveSettings(c) {
  const f = await c.request.formData(), s = c.session();
  if (!f.has("text")) return Desk.saveForm(c, f);
  const text = String(f.get("text") ?? ""), version = String(f.get("version") ?? "");
  const again = async (more) => {
    const now = more?.now ?? await readSettings(s).catch(() => null);
    return P.settingsPage({ nav: await Desk.navFor(c, "/settings"), text, version, types: s.types, github: c.web, repo: c.state.repo, ...more, now: now && countsNow(s, now.text) });
  };
  // "No, go back" from the page that asks once more: the typed text comes back in the editor, nothing is saved.
  if (f.get("edit") === "yes") return again();
  try {
    const { unsure, done = { text: "Your settings are saved." } } = await asOwner(s, () => changeSettings(s, { text, version, sure: f.get("sure") === "yes" }));
    if (unsure) return again({ wrong: `${unsure} Your text is still in the editor below.`, title: "Not known yet" });
    if (!done.opens) await note(s, { what: "owner", title: "changed the settings" });
    return done.opens ? P.openAreasPage({ opens: done.opens, fields: [["version", version], ["text", text]] }) : P.message("Your settings", done.text, { back: ["/settings", "Back to your settings"] });
  } catch (e) {
    if (e.status) return again({ wrong: e.message });
    if (!(e instanceof Refusal)) throw e;
    // The file changed since the page was opened: the old version could never be saved. Keep the person's text, take the
    // current version, and show what is there now, so that pressing Save is a choice.
    const now = await readSettings(s).catch(() => null);
    if (now && now.version !== version) {
      return again({ now, version: now.version, wrong: "Nothing was saved, because your settings were changed somewhere else since you opened this page.", newer: now.text });
    }
    return again({ now, wrong: forOwner(e) });
  }
}

/** Where the owner is in the setup: adding an AI, trying it, seeing that it worked, or finished. */
// Someone who finished the setup keeps their management page when the last AI is disconnected. Skipping the test goes on to "won".
const stepOf = (c, apps) => (c.meta.welcomed ? "home" : !apps ? "ai" : c.meta.first || c.meta.skipped ? "won" : "try");

async function home(c) {
  const [apps, asks, left, items] = (await c.db.batch([
    c.db.prepare("SELECT * FROM apps ORDER BY created"),
    c.db.prepare("SELECT id, title, created, CASE app WHEN '" + UPKEEP + "' THEN '2mem' ELSE (SELECT name FROM apps WHERE apps.id = asks.app) END AS name, count(*) OVER () AS total FROM asks WHERE state = 'waiting' AND created > ? ORDER BY created, id LIMIT 20").bind(now() - 86400),
    unsaved(c.db),
  ])).map((r) => r.results);
  const s = c.session(undefined, true), said = O.said(c), more = said ? { said, headers: O.saidOnce } : {}, step = stepOf(c, apps.length);
  const d = {
    ...c.program(), said, step, first: read(c.meta.first), asks, unsaved: left, crowd: await tooManyNewApps(c.db), findings: read(c.meta.findings)?.items ?? [], origin: c.origin, repo: c.state.repo, isPublic: s.isPublic,
    aside: await setAsideNotes(c.db), unread: await unusable(c.db, c.meta), stray: await strayAreas(s, true),
  };
  if (step !== "home") return P.homePage({ ...d, ...await theAIs(c, apps) }, more);
  const waiting = await Desk.waiting(c), on = !!c.meta.ledger;
  return H.mainPage({
    ...d, announcement: await forPage(s), github: c.web, nav: { here: "/", count: waiting.total }, waiting, apps: apps.map(asShown), use: useToday(c.meta), checked: read(c.meta.checked), every: c.meta.every || "daily", today: localDay(new Date().toISOString(), c.meta.zone),
    open: on ? (await c.db.prepare("SELECT count(*) AS n FROM documents WHERE path > 'item/' AND path < 'item0' AND status IN ('queued', 'active', 'waiting')").first()).n : null, pressing: on ? await pressing(s, 5) : undefined, soon: on ? await coming(s, {}, 5, 0, { pressing: true }) : undefined,
  }, more);
}

const asShown = (a) => ({ ...a, open: isOpen(a), last: Math.max(a.heard, a.created), pausedNow: a.paused > now(), noEnd: a.paused >= NO_END, grants: [] });
/** The connected AIs, with what each agent may do. Grants belong to a name: `unused` are those of a name that no connected agent has. The next connection that gets that name would have them. */
async function theAIs(c, apps) {
  const agents = apps.some((a) => a.agent), given = agents || c.meta.ledger ? await grants(c.db, c.meta.zone) : [];
  const names = new Set(apps.filter((a) => a.agent).map((a) => a.agent)), told = given.map((g) => ({ path: g.path, agent: g.agent, words: inWords(g) }));
  return { ledger: !!c.meta.ledger || agents, unused: told.filter((g) => !names.has(g.agent)), apps: apps.map((a) => ({ ...asShown(a), grants: a.agent ? told.filter((g) => g.agent === a.agent) : [] })) };
}

async function ais(c) {
  const { results } = await c.db.prepare("SELECT * FROM apps ORDER BY created").all(), said = O.said(c);
  return H.aisPage({ ...await theAIs(c, results), nav: await Desk.navFor(c, "/ais"), origin: c.origin, zone: c.meta.zone, github: c.web, repo: c.state.repo }, said ? { said, headers: O.saidOnce } : {});
}

/** What waits as a suggestion. Without a choice it opens on the first kind that has any. */
async function suggestions(c) {
  const waiting = await Desk.waiting(c), asked = c.url.searchParams.get("show"), said = O.said(c), every = settingsOf(c.meta).every;
  const show = ["agents", "tidy"].includes(asked) ? asked : waiting.agents ? "agents" : waiting.tidy ? "tidy" : waiting.links ? "links" : "tidy";
  if (show === "links") return O.redirect("/links");
  // What an agent suggested still waits when that connection is personal again, and the chat still lists it.
  const [suggested, items] = show === "agents" ? await Promise.all([waitingFor(c.db), c.db.prepare("SELECT path, title, description FROM documents WHERE path > 'item/' AND path < 'item0' AND status = 'suggested' ORDER BY updated, path LIMIT 50").all().then((r) => r.results)]) : [[], []];
  const s = c.session(undefined, true);
  return H.suggestionsPage({ show, waiting, nav: { here: "/suggestions", count: waiting.total }, suggested: await withDocs(s, suggested), items, ideas: show === "tidy" ? await withDocs(s, await openIdeas(c.db)) : [], looks: every !== "off", often: { weekly: "once a week", monthly: "once a month", off: "no longer" }[every],
    zone: c.meta.zone, github: c.web, repo: c.state.repo }, said ? { said, headers: O.saidOnce } : {});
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
/** Two connections with the same name could not be told apart on the page, so the second one gets a number. */
async function freeName(db, name, id) {
  const taken = new Set((await db.prepare("SELECT name FROM apps WHERE id <> ?").bind(id).all()).results.map((a) => a.name));
  let free = name;
  for (let n = 2; taken.has(free); n++) free = `${name} (${n})`;
  return free;
}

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
  const name = again?.name ?? await freeName(c.db, (another && oneLine(form.get("label"))) || oneLine(details.clientName) || "An AI", id);
  await c.db.prepare(`INSERT INTO apps (id, client, name, host, created) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET
    confidential = CASE WHEN host = excluded.host THEN confidential ELSE 0 END, open_until = 0, host = excluded.host, created = excluded.created`)
    .bind(id, request.clientId, name, host, now()).run();
  await byOwner(c, `connected ${name}${again ? " again" : ""}`);
  const { redirectTo } = await env.OAUTH_PROVIDER.completeAuthorization({ request, userId: String(c.state.app.owner.id), metadata: { app: id }, scope: ["notes"], props: { app: id },
    // The same account can be signed in on a second computer, and another account must not sign this one out.
    revokeExistingGrants: false });
  headers.set("Location", redirectTo);
  return new Response(null, { status: 302, headers });
}

async function changeApp(c, env) {
  const form = await c.request.formData(), id = String(form.get("id") ?? "");
  const app = await c.db.prepare("SELECT * FROM apps WHERE id = ?").bind(id).first();
  // During the setup the AIs are on the first page. Afterwards they have their own.
  const to = form.get("to") === "/" || !c.meta.welcomed ? "/" : "/ais", back = [to, "Go back"];
  if (!app) return O.redirect(to);
  const set = (sql, ...v) => c.db.prepare(`UPDATE apps SET ${sql} WHERE id = ?`).bind(...v, id).run();
  // The name a connection had before it became an agent, to give it back when it is the owner's own again.
  const ownName = `own_name ${id}`;
  let renamed = "", name = app.name;
  switch (form.get("do")) {
    case "confidential-on": await set("confidential = 1"); break;
    case "confidential-off": await set("confidential = 0, open_until = 0"); break;
    case "close": await set("open_until = 0"); break;
    case "agent": {
      name = oneLine(form.get("name"));
      const agent = /[\p{L}\p{N}]/u.test(name) ? agentName(name) : "";
      if (!agent) return P.message("This agent needs a name", "Give it a short name, such as researcher.", { back });
      const other = await c.db.prepare("SELECT 1 FROM apps WHERE agent = ? AND id <> ?").bind(agent, id).first();
      if (agent === "2mem") return P.message("That name is taken", "2mem uses that name for itself. Choose a different one.", { back });
      if (other || c.session().areas.some((a) => a.name === workArea(agent))) return P.message("That name is taken", `Another agent${other ? "" : ", or one of your areas,"} already has the name ${agent}. Choose a different one.`, { back });
      // What was granted, and the work area, belong to the name: an earlier agent's are given to this one only when the owner says so.
      const all = await grants(c.db, c.meta.zone), given = all.filter((g) => g.agent === agent), docsOf = async (a) => (await c.db.prepare("SELECT count(*) AS n FROM documents WHERE area = ?").bind(workArea(a)).first()).n, docs = await docsOf(agent);
      if (app.agent !== agent && (given.length || docs) && form.get("sure") !== "yes") return P.agentNamePage({ app, agent, name, grants: given.map((g) => ({ words: inWords(g) })), docs, back: to });
      const moves = app.agent && app.agent !== agent, left = moves ? all.filter((g) => g.agent === app.agent).length : 0, own = moves ? await docsOf(app.agent) : 0;
      name = await freeName(c.db, name, id);
      await set("agent = ?, name = ?, confidential = 0, open_until = 0", agent, name);
      if (!app.agent) await setMeta(c.db, ownName, app.name).run();
      if (left || own) renamed = [`${name} works as the agent ${agent} now.`,
        left && `${left === 1 ? `The grant of ${app.agent} stays` : `The ${left} grants of ${app.agent} stay`} with the name ${app.agent}, so ${agent} sees only its own working documents until you grant it more. They are under AIs, as "Grants no agent uses", where you can end them.`,
        own && `${own === 1 ? "The working document" : `The ${own} working documents`} of ${app.agent} ${own === 1 ? "stays" : "stay"} in the area ${workArea(app.agent)}, which ${agent} does not see.`].filter(Boolean).join(" ");
      break;
    }
    case "personal":
      name = await freeName(c.db, c.meta[ownName] ?? app.name, id);
      await set("agent = '', paused = 0, quiet = 0, name = ?", name);
      await setMeta(c.db, ownName, null).run();
      break;
    case "pause": {
      const until = String(form.get("until") ?? "").slice(0, 10);
      // The day is the last one it is paused, so it ends where the next day begins in the owner's zone.
      const next = momentOf(until) && new Date(Date.parse(`${until}T00:00:00Z`) + 86400_000).toISOString().slice(0, 10);
      await set("paused = ?", next ? Math.max(now(), Math.floor(Date.parse(dayStart(next, c.meta.zone)) / 1000)) : NO_END);
      break;
    }
    case "resume": await set("paused = 0"); break;
    case "quiet": await set("quiet = ?", Math.min(365, Math.max(0, Math.floor(Number(form.get("days"))) || 0))); break;
    case "disconnect":
      if (form.get("sure") !== "yes") return P.disconnectPage(app, to);
      // Removing it here ends its access at once; the rest is tidying up.
      await c.db.batch([c.db.prepare("DELETE FROM apps WHERE id = ?").bind(id), setMeta(c.db, ownName, null)]);
      if (!(await connected(c, app.client)).length) await env.OAUTH_PROVIDER.deleteClient(app.client);
      else await endSignIns(c, env, id);
      break;
    default: return O.redirect(to);
  }
  if (["agent", "personal", "pause", "resume", "disconnect"].includes(form.get("do"))) {
    const row = await c.db.prepare("SELECT agent, paused FROM apps WHERE id = ?").bind(id).first();
    await markApp(env.WAITING, id, { agent: !!row?.agent, paused: row?.paused ?? 0 });
  }
  const did = { "confidential-on": "may ask for confidential documents", "confidential-off": "may not ask for confidential documents any more", close: "confidential documents closed again", agent: `works alone, as the agent ${agentName(form.get("name"))}`,
    personal: "is a personal connection again", pause: "paused", resume: "goes on", quiet: "how long it may be silent", disconnect: "disconnected" }[form.get("do")];
  await note(c.session(), { what: "owner", title: `${app.name}: ${did}` }, c.meta.ledger || app.agent || form.get("do") === "agent");
  const days = Number(form.get("days")) || 0;
  return renamed ? P.message("Renamed", renamed, { back }) : O.say({ "confidential-on": `${name} may ask you now to open confidential documents.`, "confidential-off": `${name} may not ask for confidential documents any more.`,
    close: `Closed again: ${name} cannot read your confidential documents now.`, agent: `${name} works alone now, as the agent ${agentName(name)}.`, personal: `${name} is a personal connection again, and not an agent.`, pause: `${name} is paused.`, resume: `${name} goes on.`,
    quiet: days >= 1 ? `You hear about it when ${name} is silent for too long.` : `You do not hear about it when ${name} is silent.`, disconnect: `${name} is disconnected.` }[form.get("do")], to);
}

/** The owner ends a grant from their page, such as one that no connected agent uses. */
async function endGrant(c) {
  const f = await c.request.formData(), doc = String(f.get("path") ?? ""), to = f.get("to") === "/objects?show=grant" ? f.get("to") : "/ais";
  const give = f.get("do") === "give", not = give ? "The grant does not count" : "The grant was not ended", back = [to, "Go back"];
  const row = /^grant\/.+\.md$/.test(doc) && await c.db.prepare("SELECT title, status, sha FROM documents WHERE path = ?").bind(doc).first();
  if (!row) return P.message(not, "2mem cannot find this grant. Perhaps it was renamed or deleted since you opened the page.", { back });
  // A yes is for the text that was on the page.
  if (give && (row.status !== "asked" || row.sha !== f.get("sha"))) return P.message(not, "It was changed or answered since you opened the page. Go back and look at it once more.", { back });
  const s = c.session(undefined, true);
  // The same once more with what is on GitHub now, which 2mem can be a minute behind.
  if (give) s.must = (p) => { if (p.write.find((w) => w.path === doc)?.sha !== f.get("sha")) throw new Refusal("It was changed since you opened the page. Go back and look at it once more."); };
  const changes = { reason: give ? "Given on the 2mem page" : "Ended on the 2mem page", changes: [{ doc: `/${doc}`, edits: [{ op: "set", field: "status", value: give ? "given" : "ended" }] }] };
  try {
    const { unsure } = await updateAsOwner(s, changes);
    if (unsure) return P.message("Not known yet", unsure, { back });
  } catch (e) {
    if (!(e instanceof Refusal || e.status)) throw e;
    return P.message(not, e.status ? e.message : forOwner(e), { back });
  }
  await byOwner(c, `${give ? "gave" : "ended"} the grant ${row.title}`, { closed: !!s.touched });
  return O.say(give ? `Given: ${row.title}` : "The grant is ended. The document about it stays, with the status ended.", to);
}

/** The owner answers several suggestions of agents at once: changes, and tasks that are documents already. */
async function answerSuggestions(c) {
  const form = await c.request.formData(), yes = form.get("answer") === "yes", ids = form.getAll("id").map(String), tasks = form.getAll("item").map(String).slice(0, 50);
  const told = [], good = [], to = `/suggestions?show=${form.get("show") === "agents" ? "agents" : "tidy"}`, back = [to, "Back to the suggestions"];
  let moved = 0;
  if (!ids.length && !tasks.length) return P.message("Nothing was marked", "Nothing was changed, because you did not mark anything. Go back, mark what you want to answer, and press the button again.", { back });
  for (let i = 0; i < tasks.length; i += 10) {
    const changes = { reason: "Answered on the 2mem page", changes: tasks.slice(i, i + 10).map((doc) => ({ doc, edits: [{ op: "set", field: "status", value: yes ? "queued" : "dropped" }] })) };
    const s = c.session(undefined, true);
    try {
      const { unsure } = await updateAsOwner(s, changes);
      if (unsure) { told.push(`Not known yet: ${changes.changes.map((x) => x.doc).join(", ")}. ${unsure}`); continue; }
      await byOwner(c, `${yes ? "accepted" : "dropped"} suggested tasks: ${changes.changes.map((x) => x.doc).join(", ")}`, { closed: !!s.touched });
      moved += changes.changes.length;
    } catch (e) {
      if (!(e instanceof Refusal || e.status)) throw e;
      told.push(`Not changed: ${changes.changes.map((x) => x.doc).join(", ")}. ${e.status ? e.message : forOwner(e)}`);
    }
  }
  if (yes && moved) good.push(`${moved === 1 ? "1 task" : `${moved} tasks`} accepted.`);
  const [one, ...more] = ids;
  if (!yes) {
    const r = await sayNo(c.session(), ids), n = r.refused + moved, late = ids.length - r.refused - r.done - r.working;
    if (n) good.push(`You said no to ${n}.${r.checking ? "" : " Nothing was changed there."}`);
    if (late) good.push(r.earlier === late ? `You said no to ${late} earlier.` : `${late === 1 ? "1 was" : `${late} were`} answered or ended earlier, and nothing was changed now.`);
    good.push(tooLate(r));
  } else if (one && !more.length) {
    const ask = await openAsk(c.db, one), app = ask && await whoAsked(c.db, ask.app);
    const r = app ? await answerAsk(c.session(appOf(app)), one, true) : { state: "gone", text: ask ? "The agent that suggested this is no longer connected, so nothing was changed." : "This suggestion is no longer open, so nothing was changed." };
    if (r.state === "accepted" && !told.length && !good.length) return P.answeredPage(r);
    if (!["done", "accepted"].includes(r.state)) told.push(ask?.state === "declined" ? "You said no to this earlier. Nothing was changed." : r.text);
    else good.push(r.state === "done" ? `Done. ${noTools(r.text)}` : r.text);
  } else if (one) {
    // A page opened earlier can show what was answered since, in a chat or in another tab: only what still waited is saved.
    const was = await statesOfAsks(c.db, ids), n = (await accept(c.db, ids))[0].meta.changes, before = ids.length - n;
    const said = [["yes", (was.accepted ?? 0) + (was.working ?? 0) + (was.done ?? 0)], ["no", was.declined ?? 0]].filter(([, m]) => m).map(([w, m]) => `${m} with ${w}`).join(" and ");
    const already = before ? ` ${before === 1 ? "1 of them was" : `${before} of them were`} answered already${said && ` (${said})`}, so nothing more happens there.` : "";
    good.push(n ? `2mem saves ${n === 1 ? "this change" : `these ${n} changes`} now, one a minute. You do not have to wait. If one cannot be saved any more, you hear about it.${already}`
      : `Nothing more to do: all of these were answered already, such as in a chat or in another tab${said && ` (${said})`}.`);
  }
  const text = [...told, ...good].filter(Boolean).join("\n\n");
  return told.length ? P.message("Not everything worked", text, { back }) : yes && one ? P.message("Accepted", text, { back }) : O.say(text, to);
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
  const ask = await openAsk(c.db, id);
  if (!ask) return P.answeredPage({ state: "gone", text: "This question is no longer open. Ask your AI to try again." });
  if (ask.state === "accepted") return P.answeredPage({ state: "accepted", text: "2mem saves this by itself in a few minutes. If it cannot be saved, you hear about it." });
  if (ask.state === "working") return P.answeredPage({ state: "working", text: BUSY });
  const app = await whoAsked(c.db, ask.app);
  if (ask.kind === "open" && ask.state === "done") return P.openedPage(app, isOpen(app), c.meta.zone);
  if (!["waiting", "suggested"].includes(ask.state)) return P.answeredPage({ state: ask.state, text: ask.result });
  return P.askPage((await withDocs(c.session(undefined, true), [ask]))[0], app, { github: c.web, repo: c.state.repo });
}

async function answer(c, id) {
  const yes = (await c.request.formData()).get("answer") === "yes";
  const ask = await c.db.prepare("SELECT app, kind FROM asks WHERE id = ?").bind(id).first();
  const app = ask && await whoAsked(c.db, ask.app);
  if (yes && !app) {
    // The page's script reloads after the answer, so what is said has to be kept on the question itself.
    const text = "The AI that asked for this is no longer connected, so nothing was changed.";
    await c.db.prepare("UPDATE asks SET state = 'failed', result = ? WHERE id = ? AND state IN ('waiting', 'suggested')").bind(text, id).run();
    return P.answeredPage({ state: "failed", text });
  }
  // The change runs with the same view the AI had, so it cannot reach more than was shown.
  const r = await answerAsk(c.session(appOf(app), isOpen(app)), id, yes);
  if (ask?.kind !== "open" || r.state !== "done") return P.answeredPage(r);
  const after = await whoAsked(c.db, ask.app);
  return P.openedPage(after, isOpen(after), c.meta.zone);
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

/** What the owner calls this kind of request, until a tool says it more exactly. */
const kindOf = (path) => (path === "/mcp" ? "connected AIs" : path === "/token" || path === "/authorize" || path.includes("oauth") ? "sign-ins" : "your 2mem page");
/** Until it is known who is asking. */
const SOME = 10;

export default {
  async fetch(request, env, ctx) {
    const { db, use } = meter(env.DB), rest = [];
    Object.assign(use, { kind: kindOf(new URL(request.url).pathname), every: SOME });
    const started = Date.now(), send = !!env.MEASURE;
    if (send) hush();
    const left = (work) => { rest.push(work); ctx.waitUntil(send ? work.catch(() => console.error("work after the answer failed")) : work); };
    const counted = { ...env, DB: db, USE: use }, wait = { waitUntil: left, props: ctx.props };
    let out;
    try { return out = await serve(request, counted, wait); } catch (e) {
      if (!usedUp(e)) throw send ? unnamed() : e;
      Object.assign(use, { up: true, result: "paused" });
      return await sayUsedUp(request, (r) => aiWhilePaused(r, counted, wait, e));
    } finally {
      const ended = Date.now();
      // After the answer has gone out, and after what else was left for then.
      if (send || !use.up) {
        ctx.waitUntil(Promise.allSettled(rest).then(() => !use.up && count(env.DB, use, 1)).then(() => send && measured(use, ended - started, !out || out.status >= 500 ? "failed" : out.status >= 400 ? "refused" : "ok")));
      }
    }
  },

  /**
   * Once an hour: read changed notes, see that the repository is still private, look for a new version. In the other
   * minutes, only while 2mem is still reading notes or learning their meaning, so a large copy is done in minutes, not
   * days. Those minutes look only at what 2mem wrote down last time, and do nothing when it is all done.
   */
  async scheduled(event, env) {
    const { db, use } = meter(env.DB), at = new Date(event.scheduledTime), hourly = at.getUTCMinutes() === 17, started = Date.now(), send = !!env.MEASURE;
    if (send) hush();
    try {
      const c = await load({ ...env, DB: db }).catch((e) => { if (!usedUp(e)) throw e; });
      if (!c?.state.repo) return;
      // Most minutes only look whether there is something to do. Writing each of them down would cost more than they do, so
      // the run once an hour counts the others with it.
      const others = hourly ? use.read * 59 : 0;
      use.read += others;
      use.kind = "work in the background";
      if (!await background(c, env, at, hourly)) return;
      await count(env.DB, use, 0);
      if (send) measured({ ...use, read: use.read - others }, Date.now() - started, "ok");
    } catch (e) { throw send ? unnamed() : e; }
  },
};

/** Returns whether there was something to do. */
async function background(c, env, at, hourly) {
  const saving = isSaving(c.meta, at.getTime());
  await warnOfUse(c.db, c.meta, at.getTime()).catch((e) => console.warn("no warning about the allowance", String(e?.message ?? e)));
  // The allowance is new at midnight UTC. Looking every minute all day would use up the other storage's own allowance.
  if (env.WAITING && (hourly || (c.meta.waiting && at.getUTCMinutes() % 5 === 0) || (at.getUTCHours() === 0 && at.getUTCMinutes() < 10))) {
    try { if (await collect(env.WAITING, c.db)) c.meta.waiting ??= "{}"; } catch (e) { console.warn("not collected", String(e?.message ?? e)); }
  }
  // Runs cut off by a used-up allowance look the same as runs cut off for computing time. That allowance is new each
  // UTC day, so only today's count is kept: what is really too heavy is cut off again within half an hour.
  const today = at.toISOString().slice(0, 10), was = read(c.meta.rest), rest = was?.day === today ? was : null;
  if (!hourly && (!behind(c.meta, saving) || rest?.until > now())) return false;
  // Cloudflare stops work that takes too much computing time without a word, and when that keeps happening it stops
  // everything else too. So the next run is put off first, longer each time, and taken back when this one ends well.
  const n = Math.min((rest?.n ?? 0) + 1, 6);
  await setMeta(c.db, "rest", { n, until: now() + 60 * 2 ** n, day: today }).run();
  const s = c.session();
  let left = 0, reached = false;
  /** One of these in each run, to stay within its computing time. */
  const one = () => {
    if (left) return;
    // Without GitHub nothing can be saved, and that is not the fault of what waits, so it is not tried.
    if (reached && cutOff(c.meta)) return lookAtWorking(c.db, c.meta, c.session);
    if (c.meta.waiting && reached) return saveNext(c.db, c.meta, c.session);
    if (c.meta.accepted && reached) return saveAccepted(c.db, c.session, answerAsk);
    // Most of the day's allowance is gone: the rest of this can wait until tomorrow.
    if (saving) return c.meta.unsure ? lookAtSaves(s) : undefined;
    if (updateToCheck(c.meta)) return checkUpdate(s);
    if (hourly && checkIsDue(c.meta)) return checkRegularly(s);
    if (c.meta.unsure) return lookAtSaves(s);
    // Before the work on searches and links: somebody was told that this takes a minute or two.
    if (c.meta.following && reached) return giveDates(c.session({ id: UPKEEP, name: "2mem" }));
    if (c.meta.roughen) return roughen(s);
    if (c.meta.suggest && !(Number(s.meta.learning) > 0)) return suggest(s);
    if (c.meta.linking && reached) return linkThemselves(c.session({ id: UPKEEP, name: "2mem" }));
    return !(Number(s.meta.learning) > 0) && upkeepIsDue(c.meta) ? upkeep(s) : learn(s);
  };
  const jobs = [async () => {
    ({ left } = await catchUp(s)); reached = true;
    await takeAgain(c, s).catch((e) => console.warn("settings not taken again", String(e?.message ?? e)));
    // What this run saves for others goes by the settings as they are now, such as an area that is confidential since today.
    for (const k of ["areas", "types", "processes"]) c.meta[k] = JSON.stringify(s[k]);
  }, one];
  if (hourly) jobs.push(() => sweep(c.db), () => lookAgain(c.db).run(), () => lookForDates(s), () => c.db.batch([forgetUse(c.db), forgetEvents(c.db), forgetAsked(c.db, c.meta)]), () => lookAtSaves(s), () => reached && c.meta.ledger && !s.isPublic && fileEvents(s));
  // It ended in the middle many times in a row, so something is too heavy for it. It goes on trying, but the owner should know.
  if (rest?.n >= STUCK) jobs.unshift(() => keep(c.db, [{ key: `stuck ${at.toISOString().slice(0, 10)}`, text: "2mem's work in the background was cut off several times in a row, most likely because it used more computing time than Cloudflare's free plan allows. Documents and saves are not affected, but searches may miss what is new. If this does not pass within a day, report it: the help page says how." }]));
  if (hourly && at.getUTCHours() % 6 === 0) jobs.unshift(() => O.checkRepository(c.db, s.gh), () => lookForNewVersion(c));
  for (const job of jobs) try { await job(); } catch (e) { console.warn("scheduled work", String(e?.message ?? e)); }
  await setMeta(c.db, "rest", null).run();
  return true;
}

/** An MCP request: JSON sent by POST, or a stream asked for. */
function fromAnAi(request) {
  const type = request.headers.get("content-type") ?? "", accept = request.headers.get("accept") ?? "";
  return (request.method === "POST" && type.includes("application/json")) || (request.method === "GET" && accept.includes("text/event-stream") && !accept.includes("text/html"));
}

const STUCK = 5;
const updateToCheck = (meta) => !!meta.upgrade && JSON.parse(meta.upgrade).state === "waiting";

/** Still reading notes from GitHub, saving what had to wait, learning their meaning, looking for possible links, or checking something. */
function behind(meta, saving) {
  const { done = 0, total = 0 } = JSON.parse(meta.progress ?? "{}");
  return done < total || !!meta.waiting || !!meta.accepted || !!meta.unsure || !!cutOff(meta) || (!saving && (Number(meta.learning) > 0 || !!meta.roughen || !!meta.suggest || !!meta.linking || !!meta.following || updateToCheck(meta) || upkeepIsDue(meta)));
}

/** Something the owner did on their own page, for the record. */
const byOwner = (c, title, more) => note(c.session(), { what: "owner", title, ...more });

async function lookForNewVersion(c) {
  const res = await fetch(`https://raw.githubusercontent.com/${PROJECT}/main/service/package.json`);
  const { version } = res.ok ? await res.json() : {};
  if (/^\d+\.\d+\.\d+$/.test(version)) await setMeta(c.db, "latest", version).run();
}
