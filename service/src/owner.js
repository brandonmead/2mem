// Who the owner is, and the first setup. The owner is the GitHub account that created the connection
// in step 1; nobody else can sign in. There is no 2mem password.
import { GitHub, GitHubError, appToken } from "./github.js";
import { SETTINGS_PATH, keepClosed, parseSettings } from "./note.js";
import * as P from "./pages.js";
import { STARTER } from "./starter.js";
import { SignInStore, UPKEEP, secret, setMeta, sha256 } from "./store.js";

const SESSION = "__Host-2mem", TRIP = "__Host-2mem-trip";
const SESSION_DAYS = 14;
const FLAGS = "Path=/; Secure; HttpOnly; SameSite=Lax";

const cookie = (request, name) => {
  for (const part of (request.headers.get("cookie") ?? "").split(/;\s*/)) if (part.startsWith(`${name}=`)) return part.slice(name.length + 1);
  return "";
};
const go = (to, headers = {}) => new Response(null, { status: 303, headers: { Location: to, "Cache-Control": "no-store", ...headers } });
export const redirect = go;

/** Back to the owner's page, which then says once what was done. The browser brings the words, so nothing has to be written down. */
const SAID = "__Host-2mem-said";
export const say = (text, to = "/") => go(to, { "Set-Cookie": `${SAID}=${b64(text.slice(0, 700))}; ${FLAGS}; Max-Age=120` });
export function said(ctx) {
  try { return unb64(cookie(ctx.request, SAID)); } catch { return ""; }
}
export const saidOnce = { "Set-Cookie": `${SAID}=; ${FLAGS}; Max-Age=0` };

/** A change is only accepted from this service's own pages. */
export const ownForm = (request, origin) => request.headers.get("origin") === origin;

export async function signedIn(ctx) {
  const token = cookie(ctx.request, SESSION);
  return token ? (await new SignInStore(ctx.db).get(`session:${await sha256(token)}`)) === String(ctx.state.app?.owner.id) : false;
}

async function startSession(ctx) {
  const token = secret(32);
  await new SignInStore(ctx.db).put(`session:${await sha256(token)}`, String(ctx.state.app.owner.id), { expirationTtl: SESSION_DAYS * 86400 });
  return `${SESSION}=${token}; ${FLAGS}; Max-Age=${SESSION_DAYS * 86400}`;
}

export async function signOut(ctx) {
  await new SignInStore(ctx.db).delete(`session:${await sha256(cookie(ctx.request, SESSION))}`);
  return go("/", { "Set-Cookie": `${SESSION}=; ${FLAGS}; Max-Age=0` });
}

// What must survive the visit to GitHub is kept in the browser, so a stranger cannot fill the database.
const b64 = (s) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replaceAll("=", "");
const unb64 = (s) => new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));
const trip = (data) => `${TRIP}=${b64(JSON.stringify(data))}; ${FLAGS}; Max-Age=3600`;
const endTrip = `${TRIP}=; ${FLAGS}; Max-Age=0`;
function tripOf(ctx, kind) {
  let t;
  try { t = JSON.parse(unb64(cookie(ctx.request, TRIP))); } catch { return null; }
  const state = ctx.url.searchParams.get("state");
  return t?.kind === kind && state && t.state === state ? t : null;
}

const safePath = (to) => (typeof to === "string" && /^\/(?![/\\])[\x21-\x7e]*$/.test(to) && to.length < 2600 ? to : "/");

export async function signIn(ctx) {
  const state = secret(), verifier = secret(48);
  const challenge = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)))))
    .replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
  const q = new URLSearchParams({ client_id: ctx.state.app.clientId, redirect_uri: `${ctx.origin}/signed-in`, state, code_challenge: challenge, code_challenge_method: "S256", allow_signup: "false" });
  return go(`${ctx.web}/login/oauth/authorize?${q}`, { "Set-Cookie": trip({ kind: "sign-in", state, verifier, to: safePath(ctx.url.searchParams.get("to")) }) });
}

export async function afterSignIn(ctx) {
  const t = tripOf(ctx, "sign-in"), code = ctx.url.searchParams.get("code");
  if (!t || !code) return P.message("That did not work", "The sign-in took too long or was started in another browser.", { status: 400, again: "/sign-in?to=/" });
  const { app } = ctx.state;
  const res = await ctx.fetcher(`${ctx.web}/login/oauth/access_token`, {
    method: "POST", headers: { Accept: "application/json", "Content-Type": "application/json", "User-Agent": "2mem-service" },
    body: JSON.stringify({ client_id: app.clientId, client_secret: app.clientSecret, code, redirect_uri: `${ctx.origin}/signed-in`, code_verifier: t.verifier }),
  });
  const token = res.ok ? (await res.json()).access_token : null;
  if (!token) return P.message("That did not work", "GitHub did not confirm the sign-in.", { status: 400, again: "/sign-in?to=/" });
  const me = await ctx.fetcher(`${ctx.api}/user`, { headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "User-Agent": "2mem-service" } });
  if (!me.ok || (await me.json()).id !== app.owner.id) {
    // In a team everybody sees everybody's connectors, so this is often somebody who pressed Connect on a colleague's.
    const connecting = /^\/authorize\b/.test(t.to);
    return P.message("This is not your 2mem", P.notYours(connecting), { status: 403, again: connecting ? undefined : "/sign-in?to=/" });
  }
  const headers = new Headers({ Location: t.to, "Cache-Control": "no-store" });
  headers.append("Set-Cookie", await startSession(ctx));
  headers.append("Set-Cookie", endTrip);
  return new Response(null, { status: 303, headers });
}

/** Step 1: GitHub's own page creates a private connection from this filled-in form. */
export function connect(ctx) {
  const state = secret();
  const manifest = {
    name: `2mem-${secret(6).replace(/[^a-z0-9]/gi, "x").toLowerCase()}`,
    url: ctx.origin, redirect_url: `${ctx.origin}/setup/app`, callback_urls: [`${ctx.origin}/signed-in`], setup_url: `${ctx.origin}/setup/repo`,
    setup_on_update: true, public: false, default_permissions: { contents: "write", metadata: "read" }, default_events: [],
    hook_attributes: { url: `${ctx.origin}/unused`, active: false },
    description: "Lets my own 2mem read and save my documents.",
  };
  return P.connectPage({ github: ctx.web, manifest, state }, { headers: { "Set-Cookie": trip({ kind: "app", state }) } });
}

export async function afterConnect(ctx) {
  if (ctx.state.app) return go("/");
  const code = ctx.url.searchParams.get("code");
  if (!tripOf(ctx, "app") || !code) return P.message("That did not work", "The setup took too long or was started in another browser.", { status: 400, again: "/" });
  const res = await ctx.fetcher(`${ctx.api}/app-manifests/${encodeURIComponent(code)}/conversions`, { method: "POST", headers: { Accept: "application/vnd.github+json", "User-Agent": "2mem-service" } });
  if (!res.ok) return P.message("That did not work", "GitHub did not finish the connection. Start again; the unfinished one does no harm.", { status: 400, again: "/" });
  const got = await res.json();
  if (got.owner?.type === "Organization") return P.message("Use your own account", "2mem belongs to one person. Create the connection under your own GitHub account, not an organisation.", { status: 400, again: "/" });
  const app = { id: got.id, slug: got.slug, clientId: got.client_id, clientSecret: got.client_secret, pem: got.pem, owner: { id: got.owner.id, login: got.owner.login } };
  // Only the first connection counts, even if two arrive together.
  const { meta } = await ctx.db.prepare("INSERT INTO meta (k, v) VALUES ('app', ?) ON CONFLICT (k) DO NOTHING").bind(JSON.stringify(app)).run();
  if (!meta.changes) return go("/");
  ctx.state.app = app;
  const headers = new Headers({ Location: "/", "Cache-Control": "no-store" });
  headers.append("Set-Cookie", await startSession(ctx));
  headers.append("Set-Cookie", endTrip);
  return new Response(null, { status: 303, headers });
}

export const choose = (ctx, problem) => P.choosePage({ github: ctx.web, install: `${ctx.web}/apps/${ctx.state.app.slug}/installations/new`, bare: !!ctx.meta.bare, problem, back: !!ctx.state.repo });

/** The owner may start without the two files 2mem would add. Health and money stay confidential all the same. */
export async function startFiles(ctx) {
  const skip = (await ctx.request.formData()).get("files") === "skip";
  await setMeta(ctx.db, "bare", skip ? "yes" : null).run();
  return go("/?choose");
}

/** Step 2: look at what the owner gave access to, and only accept one private repository of theirs. */
export async function afterChoose(ctx, { confirmed = false } = {}) {
  const { app } = ctx.state;
  const gh = new GitHub({ db: ctx.db, api: ctx.api, state: { app }, fetcher: ctx.fetcher });
  const list = await (await gh.call("/app/installations", { token: await appToken(app) })).json();
  const mine = list.find((i) => i.account?.id === app.owner.id);
  if (!mine) return choose(ctx, "2mem cannot see a repository yet. Follow the two steps below.");
  gh.state.installation = mine.id;
  const { total_count: total, repositories: repos } = await (await gh.call("/installation/repositories?per_page=10")).json();
  if (!total) return choose(ctx, "No repository was chosen yet.");
  if (total > 1) return choose(ctx, `You gave access to ${total} repositories. 2mem should only reach your documents. Choose again, with "Only select repositories" and just one.`);
  const [r] = repos;
  if (!r.private) return choose(ctx, `${r.full_name} is public, so anyone could read your documents. Choose a private repository, or make this one private on GitHub first.`);

  const repo = { id: r.id, full: r.full_name, branch: r.default_branch || "main", installation: mine.id };
  gh.state = { app, repo };
  let head = await gh.head();
  const files = head ? await gh.tree(head) : [];
  const known = files.some((f) => f.path === SETTINGS_PATH);
  const others = files.filter((f) => !/^(?:README(?:\.md)?|LICENSE(?:\.\w+)?|\.gitignore|\.gitattributes)$/i.test(f.path));
  if (!known && others.length && !confirmed && ctx.state.repo?.id !== repo.id) return P.confirmPage({ repo: repo.full, count: files.length, bare: !!ctx.meta.bare });

  const bare = !!ctx.meta.bare;
  if (!head && !bare) head = await gh.firstFile("README.md", STARTER["README.md"], "Start my documents");
  const have = new Set(files.map((f) => f.path));
  const write = bare ? [] : Object.entries(STARTER).filter(([path]) => !have.has(path) && !(path === "README.md" && (files.length === 0 || files.some((f) => /^readme/i.test(f.path)))))
    .map(([path, text]) => ({ path, text }));
  if (write.length) await gh.commit({ head, title: "Add 2mem settings", detail: "", write });

  // A different repository means a different map.
  const same = ctx.state.repo?.id === repo.id;
  const clean = same ? [] : ["documents", "tags", "names", "links", "sections", "meanings", "hints", "possible", "baseline", "saves", "facts", "events", "asked", `asks WHERE app = '${UPKEEP}'`].map((t) => ctx.db.prepare(`DELETE FROM ${t}`));
  const closed = keepClosed(parseSettings(STARTER[SETTINGS_PATH]).areas, []);
  await ctx.db.batch([...clean, ...(same ? [] : [...["head", "settings_sha", "types", "types_sha", "processes", "ledger", "progress", "first", "skipped", "unread", "hints", "findings", "news", "upgrade", "upgrade_own", "upkeep_no", "gone", "checked", "every", "priorities", "limits", "filed", "upkeep", "upkeep_set", "tidy"].map((k) => setMeta(ctx.db, k, null)), setMeta(ctx.db, "areas", bare && !known ? closed : null)]),
    setMeta(ctx.db, "repo", repo), setMeta(ctx.db, "token", gh.state.token ?? null), setMeta(ctx.db, "public", null)]);
  return go("/");
}

/** Is the notes repository still private, and did its name or main branch change? */
export async function checkRepository(db, gh) {
  const res = await gh.call(`/repositories/${gh.state.repo.id}`);
  const r = await res.json();
  if (typeof r.private !== "boolean") throw new GitHubError("GitHub did not describe the repository.", 502);
  const repo = { ...gh.state.repo, full: r.full_name, branch: r.default_branch };
  await db.batch([setMeta(db, "public", r.private ? null : "yes"), setMeta(db, "repo", repo)]);
  return r.private;
}
