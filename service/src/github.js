// The connection to the owner's private notes repository, through the owner's own GitHub App.
import { setMeta, together } from "./store.js";

const utf8 = new TextEncoder();
const AGENT = "2mem-service";

export class GitHubError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}
/** Someone else saved between our read and our save. */
export class MovedOn extends Error {}

export function base64(bytes) {
  if (bytes.toBase64) return bytes.toBase64();
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const base64url = (bytes) => base64(bytes).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");

/** The name git gives a file with this content. */
export async function blobSha(text) {
  const body = utf8.encode(text), head = utf8.encode(`blob ${body.length}\0`);
  const all = new Uint8Array(head.length + body.length);
  all.set(head); all.set(body, head.length);
  const d = new Uint8Array(await crypto.subtle.digest("SHA-1", all));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// GitHub hands out an older key format than the browser crypto accepts; this adds the missing wrapper.
function pkcs8(pem) {
  const der = Uint8Array.from(atob(pem.replace(/-----[^-]+-----|\s/g, "")), (c) => c.charCodeAt(0));
  if (!pem.includes("RSA PRIVATE KEY")) return der;
  const len = (n) => [0x82, n >> 8, n & 255];
  const kind = [0x02, 0x01, 0x00, 0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];
  const inner = [...kind, 0x04, ...len(der.length)];
  const head = [0x30, ...len(inner.length + der.length), ...inner];
  const out = new Uint8Array(head.length + der.length);
  out.set(head); out.set(der, head.length);
  return out;
}

export async function appToken(app, now = Math.floor(Date.now() / 1000)) {
  const part = (o) => base64url(utf8.encode(JSON.stringify(o)));
  const text = `${part({ alg: "RS256", typ: "JWT" })}.${part({ iat: now - 60, exp: now + 540, iss: app.clientId })}`;
  const key = await crypto.subtle.importKey("pkcs8", pkcs8(app.pem), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  return `${text}.${base64url(new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, utf8.encode(text))))}`;
}

export class GitHub {
  /** `state` holds app, repo and token, as stored in the database. */
  constructor({ db, api = "https://api.github.com", state, fetcher = fetch }) {
    Object.assign(this, { db, api, state, fetcher: (...a) => fetcher(...a) });
  }

  async call(path, { method = "GET", token, accept = "application/vnd.github+json", body, ok404 = false } = {}) {
    const res = await this.fetcher(`${this.api}${path}`, {
      method,
      headers: {
        Accept: accept, "User-Agent": AGENT, "X-GitHub-Api-Version": "2022-11-28",
        Authorization: `Bearer ${token ?? (await this.token())}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(20_000),
    });
    if (res.ok || (ok404 && res.status === 404) || res.status === 409 || res.status === 422) return res;
    const limited = res.status === 429 || (res.status === 403 && (res.headers.get("retry-after") || res.headers.get("x-ratelimit-remaining") === "0"));
    if (limited) throw new GitHubError("GitHub asks us to slow down. Try again in a few minutes.", 429);
    if (res.status === 401 || res.status === 403 || res.status === 404) {
      throw new GitHubError("GitHub no longer lets this service reach the documents. The owner can reconnect it on the service page.", res.status);
    }
    throw new GitHubError(`GitHub is not answering properly (${res.status}). Try again shortly.`, res.status);
  }

  /** A one-hour key for the notes repository, kept in the database until shortly before it ends. */
  async token() {
    const now = Date.now();
    if (this.state.token?.until > now + 120_000) return this.state.token.value;
    const { app, repo } = this.state;
    const res = await this.call(`/app/installations/${repo?.installation ?? this.state.installation}/access_tokens`, {
      method: "POST", token: await appToken(app), body: repo?.id ? { repository_ids: [repo.id] } : {},
    });
    const got = await res.json();
    this.state.token = { value: got.token, until: Date.parse(got.expires_at) };
    if (repo) await setMeta(this.db, "token", this.state.token).run();
    return got.token;
  }

  get base() { return `/repos/${this.state.repo.full}`; }

  /** The newest version of the notes, or "" when the repository is still empty. */
  async head() {
    const res = await this.call(`${this.base}/commits/${encodeURIComponent(this.state.repo.branch)}`, { accept: "application/vnd.github.sha" });
    return res.ok ? (await res.text()).trim() : "";
  }

  /** Did anyone but 2mem itself save since `from`? Looks at the latest saves only, which is enough to notice it. */
  async savedByOthers(from, head) {
    const res = await this.call(`${this.base}/commits?sha=${head}&per_page=10`);
    const list = res.ok ? await res.json() : [], at = list.findIndex((c) => c.sha === from);
    return (at < 0 ? list : list.slice(0, at)).some((c) => c.author?.login !== `${this.state.app.slug}[bot]`);
  }

  /**
   * Is there a save since that moment, in seconds, with this line in its message? "No" only when all of them were looked at:
   * any answer that is not a list, and more saves than fit in five pages, is an error, for `didArrive` to take as not known.
   */
  async hasSaved(line, since) {
    for (let page = 1; page <= 5; page++) {
      const res = await this.call(`${this.base}/commits?sha=${encodeURIComponent(this.state.repo.branch)}&since=${new Date(since * 1000).toISOString()}&per_page=100&page=${page}`);
      if (res.status === 409 && /empty/i.test(await res.text())) return false;
      if (!res.ok) throw new GitHubError(`GitHub is not answering properly (${res.status}). Try again shortly.`, res.status);
      const list = await res.json();
      if (list.some((c) => c.commit.message.split("\n").includes(line))) return true;
      if (list.length < 100) return false;
    }
    throw new GitHubError("There are too many saves to look through.", 503);
  }

  /** Has a save that came after the version `head` a line that begins like this? */
  async savedAfter(head, start) {
    const res = await this.call(`${this.base}/commits?sha=${encodeURIComponent(this.state.repo.branch)}&per_page=100`);
    const list = res.ok ? await res.json() : [], at = list.findIndex((c) => c.sha === head);
    return (at < 0 ? list : list.slice(0, at)).some((c) => c.commit.message.split("\n").some((l) => l.startsWith(start)));
  }

  /** Every file at a version: path, sha and size. */
  async tree(head) {
    const res = await this.call(`${this.base}/git/trees/${head}?recursive=1`);
    const got = await res.json();
    if (got.truncated) throw new GitHubError("The documents repository has too many files to read in one go.", 413);
    return got.tree.filter((t) => t.type === "blob").map((t) => ({ path: t.path, sha: t.sha, size: t.size }));
  }

  async graphql(query, variables) {
    const res = await this.call("/graphql", { method: "POST", body: { query, variables } });
    const got = await res.json();
    if (got.errors?.length) {
      const text = got.errors.map((e) => e.message).join("; ");
      if (got.errors.some((e) => e.type === "STALE_DATA") || /expected .*(branch|head).*(point|but)|\bis at [0-9a-f]{7,} but expected [0-9a-f]{7,}/i.test(text)) throw new MovedOn(text);
      if (got.errors.some((e) => e.type === "RATE_LIMITED")) throw new GitHubError("GitHub asks us to slow down. Try again in a few minutes.", 429);
      throw new GitHubError(`GitHub refused: ${text.slice(0, 300)}`, 502);
    }
    return got.data;
  }

  /** Read several files at one version in a single request. Missing files come back as null. */
  async files(version, paths) {
    return !paths.length || !version ? paths.map(() => null) : this.read(paths.map((path) => ({ version, path })));
  }

  /** Lists of files that are asked for at the same moment, whatever their versions, in one request. */
  read = together(async (lists) => { const got = await this.filesAt(lists.flat()); return lists.map((l) => got.splice(0, l.length)); });

  async filesAt(list) {
    const [owner, name] = this.state.repo.full.split("/"), paths = list.map((f) => f.path);
    const vars = { owner, name };
    const asks = list.map((f, i) => { vars[`p${i}`] = `${f.version}:${f.path}`; return `f${i}: object(expression: $p${i}) { ... on Blob { oid text isTruncated isBinary } }`; });
    const query = `query($owner: String!, $name: String!, ${paths.map((_, i) => `$p${i}: String!`).join(", ")}) { repository(owner: $owner, name: $name) { ${asks.join(" ")} } }`;
    const { repository } = await this.graphql(query, vars);
    if (!repository) throw new GitHubError("GitHub no longer lets this service reach the documents. The owner can reconnect it on the service page.", 404);
    return Promise.all(paths.map(async (path, i) => {
      const f = repository[`f${i}`];
      if (!f?.oid) return null;
      if (f.isTruncated || f.isBinary || f.text === null) {
        const res = await this.call(`${this.base}/git/blobs/${f.oid}`, { accept: "application/vnd.github.raw+json" });
        return { path, sha: f.oid, text: await res.text() };
      }
      return { path, sha: f.oid, text: f.text };
    }));
  }

  /** When each file last changed, as far back as GitHub's history goes. Unknown ones come back as null. */
  async dates(version, paths) {
    const [owner, name] = this.state.repo.full.split("/");
    const vars = { owner, name, version };
    const asks = paths.map((p, i) => { vars[`p${i}`] = p; return `d${i}: history(first: 1, path: $p${i}) { nodes { committedDate } }`; });
    const query = `query($owner: String!, $name: String!, $version: String!, ${paths.map((_, i) => `$p${i}: String!`).join(", ")}) { repository(owner: $owner, name: $name) { object(expression: $version) { ... on Commit { ${asks.join(" ")} } } } }`;
    const { repository } = await this.graphql(query, vars);
    return paths.map((_, i) => repository?.object?.[`d${i}`]?.nodes[0]?.committedDate ?? null);
  }

  /**
   * Save every change as one commit, or none of them. Throws MovedOn when `head` is no longer the newest. `mark` is the line
   * in `detail` by which this save is recognized, see `callLine` in check.js. Only a save that is whole carries it.
   */
  async commit({ head, title, detail, mark, write = [], remove = [] }) {
    if (!head) { // the very first save into an empty repository: one file makes the branch, the rest follow
      const [first, ...rest] = write;
      const said = rest.length ? detail.split("\n\n").filter((l) => l !== mark).join("\n\n") : detail;
      const made = await this.firstFile(first.path, first.text, [title, said].filter(Boolean).join("\n\n"));
      return rest.length ? this.commit({ head: made, title, detail, mark, write: rest }) : made;
    }
    const data = await this.graphql(
      "mutation($input: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $input) { commit { oid } } }",
      { input: {
        branch: { repositoryNameWithOwner: this.state.repo.full, branchName: this.state.repo.branch },
        message: { headline: title, body: detail },
        expectedHeadOid: head,
        fileChanges: {
          additions: write.map((f) => ({ path: f.path, contents: base64(utf8.encode(f.text)) })),
          deletions: remove.map((path) => ({ path })),
        },
      } },
    );
    return data.createCommitOnBranch.commit.oid;
  }

  /** The first file of an empty repository has to be made this way; GitHub then creates the branch. */
  async firstFile(path, text, message) {
    const res = await this.call(`${this.base}/contents/${path.split("/").map(encodeURIComponent).join("/")}`, {
      method: "PUT", body: { message, content: base64(utf8.encode(text)), branch: this.state.repo.branch },
    });
    if (!res.ok) throw new GitHubError(`GitHub would not create the first file (${res.status}).`, res.status);
    return (await res.json()).commit.sha;
  }

  /** Saves that touched a file, newest first, looking back from `from` (a version, or the newest one). */
  async history(path, limit = 20, from = this.state.repo.branch) {
    const res = await this.call(`${this.base}/commits?path=${encodeURIComponent(path)}&sha=${encodeURIComponent(from)}&per_page=${limit}`);
    if (!res.ok) return [];
    return (await res.json()).map((c) => ({
      version: c.sha, when: c.commit.committer?.date ?? c.commit.author?.date, message: c.commit.message,
      by: c.author?.login ?? c.commit.author?.name ?? "unknown",
    }));
  }
}
