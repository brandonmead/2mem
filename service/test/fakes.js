// Stand-ins for GitHub and for Cloudflare's database, so the tests need no account and no network.
import { createHash, generateKeyPairSync } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { GitHub } from "../src/github.js";
import { loadMeta } from "../src/store.js";

/** Cloudflare D1's interface on top of the SQLite that comes with Node. */
export class FakeD1 {
  constructor() { this.db = new DatabaseSync(":memory:"); this.queries = 0; this.failNext = null; }

  prepare(sql, args = []) {
    const run = () => {
      const st = this.db.prepare(sql);
      // D1 accepts ?1-style numbers; Node wants those as named values.
      const bound = /\?\d/.test(sql) ? [Object.fromEntries(args.map((a, i) => [`?${i + 1}`, a]))] : args;
      if (/^\s*(SELECT|WITH)|\bRETURNING\b/i.test(sql)) { const results = st.all(...bound); return { results, meta: { changes: 0, rows_read: results.length, rows_written: 0 } }; }
      const n = Number(st.run(...bound).changes);
      return { results: [], meta: { changes: n, rows_read: 0, rows_written: n } };
    };
    return {
      bind: (...a) => {
        if (a.some((x) => x === undefined)) throw new Error(`undefined sent to the database: ${sql}`);
        if (a.length > 100) throw new Error("too many values");
        return this.prepare(sql, a);
      },
      run: async () => { this.queries++; return run(); },
      all: async () => { this.queries++; return run(); },
      first: async () => { this.queries++; return run().results[0] ?? null; },
      exec: run,
    };
  }

  async batch(list) {
    this.queries++;
    this.db.exec("BEGIN");
    try {
      if (this.failNext) { const e = this.failNext; this.failNext = null; throw e; }
      const out = list.map((s) => s.exec());
      this.db.exec("COMMIT");
      return out;
    } catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }
}

/** Cloudflare KV. `slow`: what was taken out can still be seen, as happens for a minute. `full`: its own allowance is used up. */
export class FakeKV {
  all = new Map(); calls = 0; slow = false; full = false;
  async get(k, type) { const v = this.all.get(k)?.value ?? null; return v && (type === "json" || type?.type === "json") ? JSON.parse(v) : v; }
  async put(k, value, { metadata, expirationTtl } = {}) {
    if (this.full) throw new Error("KV put() limit exceeded for the day.");
    if (typeof value !== "string" || !(expirationTtl >= 60) || Buffer.byteLength(k) > 512) throw new Error("KV would refuse this");
    this.all.set(k, { value, metadata });
  }
  async delete(k) { if (!this.slow) this.all.delete(k); }
  async list({ prefix = "" } = {}) { this.calls++; return { keys: this.of(prefix).map(([name, { metadata }]) => ({ name, metadata })), list_complete: true }; }
  of(prefix) { return [...this.all].filter(([k]) => k.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : 1)); }
}

const sha = (s) => createHash("sha1").update(s).digest("hex");
const blob = (text) => sha(Buffer.concat([Buffer.from(`blob ${Buffer.byteLength(text)}\0`), Buffer.from(text)]));
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
export const PEM = privateKey.export({ type: "pkcs1", format: "pem" });

/** A private repository on GitHub, with the few calls the service makes. */
export class FakeGitHub {
  constructor(files = null, { full = "owner/notes", isPrivate = true } = {}) {
    Object.assign(this, { full, isPrivate, commits: [], calls: [], beforeCommit: null, down: false, truncateOver: 512_000 });
    if (files) this.push(files, "start");
  }

  get now() { return this.commits.at(-1); }
  text(path) { return this.now?.files.get(path); }

  /** Someone changes files directly. A null text removes the file. */
  push(changes, message = "direct edit", by = "owner") {
    const files = new Map(this.now?.files);
    for (const [p, t] of Object.entries(changes)) if (t === null) files.delete(p); else files.set(p, t);
    const when = new Date(Date.UTC(2026, 0, 1) + this.commits.length * 60_000).toISOString();
    this.commits.push({ oid: sha(`${this.commits.length}${message}${[...files].join()}`), files, message, by, when, changed: Object.keys(changes) });
    return this.now.oid;
  }

  at(rev) {
    const up = rev.endsWith("^");
    const i = this.commits.findIndex((c) => c.oid.startsWith(rev.replace("^", "")));
    return i < 0 ? null : this.commits[up ? i - 1 : i];
  }

  fetcher = async (url, init = {}) => {
    const u = new URL(url), method = init.method ?? "GET", path = decodeURIComponent(u.pathname);
    this.calls.push(`${method} ${path}`);
    if (this.down) throw new TypeError("network is down");
    const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
    const body = init.body && String(init.headers?.["Content-Type"]).includes("json") ? JSON.parse(init.body) : null;
    const repo = { id: this.id ?? 7,full_name: this.full, private: this.isPrivate, default_branch: "main", owner: { login: "owner" } };

    if (path.endsWith("/conversions")) return json({ id: 1, slug: "2mem-test", client_id: "Iv1.test", client_secret: "s3cret", pem: PEM, owner: { id: 42, login: "owner" } }, 201);
    if (path === "/login/oauth/access_token") return json({ access_token: `user-${body?.code ?? new URLSearchParams(init.body).get("code")}` });
    if (path === "/user") return init.headers.Authorization === "Bearer user-stranger" ? json({ id: 99, login: "stranger" }) : json({ id: 42, login: "owner" });
    if (path === "/app/installations") return json([{ id: 5, account: { id: 42, login: "owner" } }]);
    if (path.endsWith("/access_tokens")) return json({ token: "inst-token", expires_at: new Date(Date.now() + 3_600_000).toISOString() }, 201);
    if (path === "/installation/repositories") return json({ total_count: (this.repos ?? [repo]).length, repositories: this.repos ?? [repo] });
    if (path === "/graphql") return json(this.graphql(body));
    if (path === `/repositories/${repo.id}`) return json(repo);

    const base = `/repos/${this.full}`;
    if (!path.startsWith(base)) return json({ message: "Not Found" }, 404);
    const rest = path.slice(base.length);
    if (rest === "/commits/main") return this.now ? new Response(this.now.oid) : json({ message: "Git Repository is empty." }, 409);
    if (rest === "/commits") {
      const p = u.searchParams.get("path");
      const last = u.searchParams.get("sha") === "main" ? this.commits.length : this.commits.indexOf(this.at(u.searchParams.get("sha"))) + 1;
      const list = this.commits.slice(0, last).filter((c) => !p || c.changed.includes(p)).reverse();
      return json(list.slice(0, Number(u.searchParams.get("per_page"))).map((c) => ({ sha: c.oid, commit: { message: c.message, committer: { date: c.when } }, author: { login: c.by } })));
    }
    if (rest.startsWith("/git/trees/")) {
      const c = this.at(rest.split("/").at(-1));
      return json({ truncated: false, tree: [...c.files].map(([p, t]) => ({ path: p, type: "blob", sha: blob(t), size: Buffer.byteLength(t) })) });
    }
    if (rest.startsWith("/git/blobs/")) {
      for (const c of this.commits) for (const t of c.files.values()) if (blob(t) === rest.split("/").at(-1)) return new Response(t);
      return json({}, 404);
    }
    if (rest.startsWith("/contents/") && method === "PUT") {
      const oid = this.push({ [rest.slice(10)]: Buffer.from(body.content, "base64").toString() }, body.message, "2mem-test[bot]");
      return json({ commit: { sha: oid } }, 201);
    }
    return json({ message: "Not Found" }, 404);
  };

  graphql({ query, variables: v }) {
    if (query.includes("createCommitOnBranch")) {
      const { input } = v;
      this.beforeCommit?.();
      if (input.expectedHeadOid !== this.now.oid) {
        // GitHub has two ways to say it. The first is what it answered to three real saves in December 2026.
        return { data: null, errors: [this.olderWords ? { type: "STALE_DATA", message: `Expected branch to point to "${input.expectedHeadOid}" but it did not. Pull and try again.` }
          : { message: `is at ${this.now.oid} but expected ${input.expectedHeadOid}` }] };
      }
      const changes = Object.fromEntries([
        ...input.fileChanges.additions.map((a) => [a.path, Buffer.from(a.contents, "base64").toString()]),
        ...input.fileChanges.deletions.map((d) => [d.path, null])]);
      const oid = this.push(changes, [input.message.headline, input.message.body].filter(Boolean).join("\n\n"), "2mem-test[bot]");
      return { data: { createCommitOnBranch: { commit: { oid } } } };
    }
    if (query.includes("history(first: 1")) {
      const seen = this.commits.slice(0, this.commits.indexOf(this.at(v.version)) + 1), object = {};
      for (const [k, p] of Object.entries(v)) {
        if (/^p\d+$/.test(k)) object[`d${k.slice(1)}`] = { nodes: seen.filter((c) => c.changed.includes(p)).slice(-1).map((c) => ({ committedDate: c.when })) };
      }
      return { data: { repository: { object } } };
    }
    const repository = {};
    for (const [k, expr] of Object.entries(v)) {
      if (!/^p\d+$/.test(k)) continue;
      const at = expr.indexOf(":"), text = this.at(expr.slice(0, at))?.files.get(expr.slice(at + 1));
      const cut = text !== undefined && Buffer.byteLength(text) > this.truncateOver;
      repository[`f${k.slice(1)}`] = text === undefined ? null : { oid: blob(text), text: cut ? text.slice(0, this.truncateOver) : text, isTruncated: cut, isBinary: false };
    }
    return { data: { repository } };
  }
}

export const SETTINGS = "# Settings\n\n## Areas\n\n- home: house and garden\n- work: job\n- health (confidential): medical\n";

export function note({ type = "concept", title, area = "home", status = "stable", description = `About ${title}.`, body = "", more = "", id } = {}) {
  return `---\ntype: ${type}\ntitle: ${title}\ndescription: ${description}\nid: ${id ?? `n${title.toLowerCase().replace(/\W/g, "")}`}\nstatus: ${status}\narea: ${area}\n${more}---\n\n${body}\n`;
}

/** Everything a tool call needs, wired to the stand-ins. */
export async function service(files = {}, app = {}) {
  const hub = new FakeGitHub({ "README.md": "# Documents\n", "_meta/settings.md": SETTINGS, ...files });
  const db = new FakeD1();
  await loadMeta(db);
  await db.prepare("INSERT INTO apps (id, client, name, host, confidential, created, heard) VALUES ('a1', 'c1', 'Claude', 'claude.ai', 1, 0, unixepoch())").run();
  return { hub, db, async session(over = {}) {
    const meta = await loadMeta(db);
    const state = { app: { clientId: "Iv1.test", slug: "2mem-test", pem: PEM }, repo: { id: 7, full: hub.full, branch: "main", installation: 5 }, token: meta.token && JSON.parse(meta.token) };
    return {
      db, meta, areas: JSON.parse(meta.areas ?? "[]"), types: JSON.parse(meta.types ?? "[]"), processes: JSON.parse(meta.processes ?? "[]"), origin: "https://my.example.com", open: false, app: { id: "a1", name: "Claude", confidential: true, ...app },
      gh: new GitHub({ db, state, fetcher: hub.fetcher }), ...over,
    };
  } };
}
