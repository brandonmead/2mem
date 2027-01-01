// The map: a D1 database that can always be rebuilt from the notes, plus this service's own records
// (its GitHub connection, the connected AIs, sign-ins and questions waiting for the owner).
import pkg from "../package.json" with { type: "json" };
import { TYPES } from "./note.js";

const SCHEMA = 12;

// What every document was like at the last check: which version, and how much text. `closed` is about confidential ones.
const BASELINE = "CREATE TABLE IF NOT EXISTS baseline (path TEXT PRIMARY KEY, sha TEXT NOT NULL, title TEXT NOT NULL, closed INTEGER NOT NULL, chars INTEGER NOT NULL) WITHOUT ROWID";

const TABLES = [
  BASELINE,
  // Saves on their way to GitHub. What stays here did not arrive, or 2mem never heard that it did.
  `CREATE TABLE IF NOT EXISTS saves (print TEXT PRIMARY KEY, app TEXT NOT NULL, title TEXT NOT NULL, paths TEXT NOT NULL, closed INTEGER NOT NULL, at INTEGER NOT NULL) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS documents (path TEXT PRIMARY KEY, sha TEXT NOT NULL, id TEXT, type TEXT NOT NULL, title TEXT NOT NULL,
     description TEXT NOT NULL, status TEXT NOT NULL, area TEXT NOT NULL, confidential INTEGER NOT NULL, size INTEGER NOT NULL,
     updated TEXT, problems TEXT NOT NULL, locked INTEGER NOT NULL DEFAULT 0, created TEXT, copied TEXT, search_priority TEXT NOT NULL DEFAULT '', since TEXT) WITHOUT ROWID`,
  `CREATE INDEX IF NOT EXISTS documents_id ON documents (id)`,
  // `since`: when a document came into the state it is in, which an edit of anything else leaves alone. The database keeps it
  // itself, so that it also stays right while an older version of 2mem is put back for a while. Without a known day it waits for one.
  `CREATE TRIGGER IF NOT EXISTS documents_in AFTER INSERT ON documents WHEN new.since IS NULL BEGIN
     UPDATE documents SET since = new.updated WHERE path = new.path; END`,
  // When no day came with the change, the one that is there belongs to the change before it.
  `CREATE TRIGGER IF NOT EXISTS documents_moved AFTER UPDATE OF status ON documents WHEN old.status <> new.status BEGIN
     UPDATE documents SET since = CASE WHEN new.updated IS old.updated AND new.updated IS NOT NULL THEN strftime('%Y-%m-%dT%H:%M:%SZ', 'now') ELSE new.updated END WHERE path = new.path; END`,
  `CREATE TRIGGER IF NOT EXISTS documents_dated AFTER UPDATE OF updated ON documents WHEN new.since IS NULL AND new.updated IS NOT NULL BEGIN
     UPDATE documents SET since = new.updated WHERE path = new.path AND since IS NULL; END`,
  // What came into its state before this moment may have been in it for longer than `since` says.
  `INSERT INTO meta (k, v) VALUES ('since_from', strftime('%Y-%m-%dT%H:%M:%SZ', 'now')) ON CONFLICT (k) DO NOTHING`,
  `CREATE TABLE IF NOT EXISTS tags (tag TEXT NOT NULL, path TEXT NOT NULL, PRIMARY KEY (tag, path)) WITHOUT ROWID`,
  `CREATE INDEX IF NOT EXISTS tags_path ON tags (path)`,
  // The fields that only one type of document has, such as the day a task was promised for.
  `CREATE TABLE IF NOT EXISTS facts (path TEXT NOT NULL, name TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (path, name)) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS names (key TEXT NOT NULL, path TEXT NOT NULL, kind TEXT NOT NULL, first TEXT NOT NULL, PRIMARY KEY (key, path)) WITHOUT ROWID`,
  `CREATE INDEX IF NOT EXISTS names_first ON names (first)`,
  `CREATE INDEX IF NOT EXISTS names_path ON names (path)`,
  `CREATE TABLE IF NOT EXISTS links (src TEXT NOT NULL, dst TEXT NOT NULL, stated INTEGER NOT NULL, note TEXT NOT NULL, PRIMARY KEY (src, dst)) WITHOUT ROWID`,
  `CREATE INDEX IF NOT EXISTS links_dst ON links (dst)`,
  `CREATE TABLE IF NOT EXISTS sections (id INTEGER PRIMARY KEY, path TEXT NOT NULL, n INTEGER NOT NULL, level INTEGER NOT NULL,
     title TEXT NOT NULL, heading TEXT NOT NULL, extra TEXT NOT NULL, text TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS sections_path ON sections (path, n)`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS words USING fts5 (title, heading, extra, text, content='sections', content_rowid='id', tokenize='porter unicode61')`,
  `CREATE TRIGGER IF NOT EXISTS sections_in AFTER INSERT ON sections BEGIN
     INSERT INTO words (rowid, title, heading, extra, text) VALUES (new.id, new.title, new.heading, new.extra, new.text); END`,
  `CREATE TRIGGER IF NOT EXISTS sections_out AFTER DELETE ON sections BEGIN
     INSERT INTO words (words, rowid, title, heading, extra, text) VALUES ('delete', old.id, old.title, old.heading, old.extra, old.text); END`,
  `CREATE TRIGGER IF NOT EXISTS sections_edit AFTER UPDATE OF title, heading, extra, text ON sections BEGIN
     INSERT INTO words (words, rowid, title, heading, extra, text) VALUES ('delete', old.id, old.title, old.heading, old.extra, old.text);
     INSERT INTO words (rowid, title, heading, extra, text) VALUES (new.id, new.title, new.heading, new.extra, new.text); END`,
  // What each piece of a note means, as numbers, and a rough copy for a quick first look. One row for a whole note keeps searching fast.
  // `compared`: the version that was last compared with the other documents, see upkeep.js.
  `CREATE TABLE IF NOT EXISTS meanings (path TEXT PRIMARY KEY, sha TEXT NOT NULL, marks TEXT NOT NULL, v TEXT NOT NULL, rough TEXT, compared TEXT NOT NULL DEFAULT '') WITHOUT ROWID`,
  // The searches of the last 30 days: the first ten results, and which of them was opened. For upkeep, and only for that. The number is the time.
  `CREATE TABLE IF NOT EXISTS asked (id INTEGER PRIMARY KEY, app TEXT NOT NULL, words TEXT NOT NULL, query TEXT NOT NULL, found TEXT NOT NULL, good INTEGER NOT NULL, opened TEXT NOT NULL DEFAULT '')`,
  // New text in which the background work still has to look for possible links.
  `CREATE TABLE IF NOT EXISTS hints (path TEXT PRIMARY KEY, text TEXT NOT NULL, fresh INTEGER NOT NULL) WITHOUT ROWID`,
  // What it found. An open one stays until the link is made, or until the owner says it is not needed, which is remembered.
  `CREATE TABLE IF NOT EXISTS possible (src TEXT NOT NULL, dst TEXT NOT NULL, why TEXT NOT NULL, open INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (src, dst)) WITHOUT ROWID`,
  // The connected AIs. `confidential` is the owner's switch; `open_until` is the hour they allowed. One that works alone has
  // a name in `agent`, can be paused, and the owner may want to hear when it was silent for so many days (`quiet`).
  `CREATE TABLE IF NOT EXISTS apps (id TEXT PRIMARY KEY, client TEXT NOT NULL, name TEXT NOT NULL, host TEXT NOT NULL, confidential INTEGER NOT NULL DEFAULT 0,
     open_until INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, agent TEXT NOT NULL DEFAULT '', paused INTEGER NOT NULL DEFAULT 0, quiet INTEGER NOT NULL DEFAULT 0,
     heard INTEGER NOT NULL DEFAULT 0, hour INTEGER NOT NULL DEFAULT 0, calls INTEGER NOT NULL DEFAULT 0) WITHOUT ROWID`,
  // What happened, while the ledger is on. The number of a row is its time, in thousandths of a second. See events.js.
  `CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, who TEXT NOT NULL, what TEXT NOT NULL, title TEXT NOT NULL, why TEXT NOT NULL, closed INTEGER NOT NULL, n INTEGER NOT NULL DEFAULT 1)`,
  `CREATE TABLE IF NOT EXISTS asks (id TEXT PRIMARY KEY, app TEXT NOT NULL, kind TEXT NOT NULL, print TEXT NOT NULL, title TEXT NOT NULL,
     detail TEXT NOT NULL, args TEXT NOT NULL, shas TEXT NOT NULL, state TEXT NOT NULL, result TEXT NOT NULL, created INTEGER NOT NULL, strict INTEGER NOT NULL DEFAULT 0) WITHOUT ROWID`,
  // Sign-in records. Keys that could be used to sign in are stored only as hashes.
  `CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL, expires INTEGER) WITHOUT ROWID`,
  `CREATE INDEX IF NOT EXISTS kv_expires ON kv (expires) WHERE expires IS NOT NULL`,
  `INSERT INTO meta (k, v) VALUES ('schema', '${SCHEMA}'), ('version', '${pkg.version}') ON CONFLICT (k) DO UPDATE SET v = excluded.v`,
];

/**
 * Write down what every document is like now. A document whose version is the same keeps what was written before, so that
 * a damaged copy still shows. So does one that is waiting to be read again; when nothing was written about it before, at
 * least that it is there.
 */
export const refreshBaseline = (db) => [
  db.prepare("DELETE FROM baseline WHERE path NOT IN (SELECT path FROM documents)"),
  db.prepare(BASELINE_NOW("(SELECT path, sum(length(text)) AS chars FROM sections GROUP BY path) x ON x.path = d.path WHERE true")),
];
const BASELINE_NOW = (from) => `INSERT INTO baseline (path, sha, title, closed, chars) SELECT d.path, d.sha, d.title,
      d.confidential = 1 OR d.area IN (SELECT value ->> 'name' FROM json_each(coalesce((SELECT v FROM meta WHERE k = 'areas'), '[]')) WHERE value ->> 'confidential'), coalesce(x.chars, 0)
    FROM documents d LEFT JOIN ${from}
    ON CONFLICT (path) DO UPDATE SET sha = excluded.sha, title = excluded.title, closed = excluded.closed, chars = excluded.chars WHERE baseline.sha <> excluded.sha AND excluded.sha <> ''`;
/**
 * The same for one document, between two checks: when it is new or finished, and when it was made shorter with the owner's yes
 * or on GitHub. `shorter`: only when that is so. Reads and writes a few rows.
 */
export const baselineOf = (db, path, { shorter = false } = {}) => db.prepare(BASELINE_NOW(`(SELECT ?1 AS path, sum(length(text)) AS chars FROM sections WHERE path = ?1) x ON true WHERE d.path = ?1${shorter ? " AND EXISTS (SELECT 1 FROM baseline b WHERE b.path = ?1 AND b.chars > x.chars)" : ""}`)).bind(path);

export function isNewer(a, b) {
  const [x, y] = [a, b].map((v) => /^(\d+)\.(\d+)\.(\d+)$/.exec(v ?? "")?.slice(1).map(Number));
  if (!x || !y) return false;
  const i = x.findIndex((n, k) => n !== y[k]);
  return i >= 0 && x[i] > y[i];
}

/** What is known of an update. A second copy, because an older version that still answers for a while writes its own over the first. */
export const setUpgrade = (db, u) => [setMeta(db, "upgrade", u), setMeta(db, "upgrade_own", u)];

/** The first moment of another version, before it changes anything: what is there, and the last save before it. */
const beforeUpdate = (db, meta) => [db.prepare(BASELINE), ...refreshBaseline(db),
  ...setUpgrade(db, { from: meta.version === pkg.version ? "" : meta.version ?? "", to: pkg.version, head: meta.head ?? "", at: Math.floor(Date.now() / 1000), state: "waiting" })];

const OVERLAP = 1800;
/**
 * While Cloudflare puts an update in place, the old and the new program answer in turns for some minutes. The old one takes
 * that for an update from the new one to itself. Then this gives back what the new one wrote down, and nothing starts again.
 */
function ownRecord(meta) {
  const u = JSON.parse(meta.upgrade ?? "null"), own = JSON.parse(meta.upgrade_own ?? "null");
  return u?.from === pkg.version && isNewer(pkg.version, u.to) && u.at > Date.now() / 1000 - OVERLAP && own?.to === pkg.version ? own : null;
}

// What an update changes in a database that is already in use. Nothing in it is thrown away.
const CHANGES = {
  2: ["ALTER TABLE documents ADD COLUMN locked INTEGER NOT NULL DEFAULT 0", "ALTER TABLE documents ADD COLUMN created TEXT", "ALTER TABLE documents ADD COLUMN copied TEXT"],
  // The background work fills the new column, a few notes at a time, and then removes this reminder.
  3: ["ALTER TABLE meanings ADD COLUMN rough TEXT", "UPDATE meanings SET rough = NULL WHERE rough IS NOT NULL", "INSERT INTO meta (k, v) VALUES ('roughen', 'yes') ON CONFLICT (k) DO NOTHING"],
  6: ["ALTER TABLE documents ADD COLUMN search_priority TEXT NOT NULL DEFAULT ''"],
  // Documents of the owner's own types are read once more, for the fields only those have.
  7: [`UPDATE documents SET sha = '' WHERE type NOT IN (${Object.keys(TYPES).map((t) => `'${t}'`).join(", ")})`],
  // Nobody knows when the AIs that are there called last, so that is counted from now on.
  8: ["ALTER TABLE apps ADD COLUMN agent TEXT NOT NULL DEFAULT ''", "ALTER TABLE apps ADD COLUMN paused INTEGER NOT NULL DEFAULT 0", "ALTER TABLE apps ADD COLUMN quiet INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE apps ADD COLUMN heard INTEGER NOT NULL DEFAULT 0", "UPDATE apps SET heard = unixepoch() WHERE heard = 0", "ALTER TABLE asks ADD COLUMN strict INTEGER NOT NULL DEFAULT 0"],
  9: ["ALTER TABLE apps ADD COLUMN hour INTEGER NOT NULL DEFAULT 0", "ALTER TABLE apps ADD COLUMN calls INTEGER NOT NULL DEFAULT 0"],
  10: ["ALTER TABLE meanings ADD COLUMN compared TEXT NOT NULL DEFAULT ''"],
  // The last change of any kind is the earliest day that is sure.
  11: ["ALTER TABLE documents ADD COLUMN since TEXT", "UPDATE documents SET since = updated WHERE since IS NULL"],
  // The log went by the name "event" until 2.0.6, and an event is something else since. What a grant from before opens stays the
  // same, and its text cannot change, so it is written down here which ones those are. Also when there are none: a later one is none of them.
  12: [`INSERT INTO meta (k, v) SELECT 'log_grants', json_group_array(d.id) FROM documents d JOIN facts x ON x.path = d.path AND x.name = 'types'
    WHERE d.path > 'grant/' AND d.path < 'grant0' AND d.id IS NOT NULL AND instr(char(10) || lower(x.value) || char(10), char(10) || 'event' || char(10)) > 0 ON CONFLICT (k) DO NOTHING`],
};

/** Everything in `meta`, creating the tables the first time. */
export async function loadMeta(db) {
  const read = async () => Object.fromEntries((await db.prepare("SELECT k, v FROM meta").all()).results.map((r) => [r.k, r.v]));
  let meta = {};
  try { meta = await read(); } catch (e) {
    if (!/no such table/i.test(String(e?.message))) throw e;
  }
  if (Number(meta.schema) !== SCHEMA || meta.version !== pkg.version) {
    // While an update is going on, the old and the new program can take turns. What was written down first is what counts.
    const u = meta.upgrade && JSON.parse(meta.upgrade), own = ownRecord(meta);
    if (own) await setMeta(db, "upgrade", own).run();
    else if ((meta.repo || meta.head) && !(u?.to === pkg.version && u.state === "waiting")) await db.batch(beforeUpdate(db, meta));
    const steps = meta.schema ? Object.entries(CHANGES).filter(([to]) => to > Number(meta.schema)).flatMap(([, sql]) => sql) : [];
    for (const sql of steps) try { await db.prepare(sql).run(); } catch (e) {
      // The column is there already when two requests arrive at the same moment, or when an earlier version of 2mem was
      // put back for a while. A table that is missing is made below.
      if (!/duplicate column|no such table/i.test(String(e?.message))) throw e;
    }
    // A version before 1.3.0 left out the documents of the owner's own types, so after one the library is compared again.
    await db.batch([...TABLES.map((sql) => db.prepare(sql)), ...(meta.types && meta.version !== pkg.version ? [setMeta(db, "head", null)] : [])]);
    meta = await read();
  }
  return meta;
}

/** `meta` together with one row of something else, in a single visit. The tables must be there already. */
export async function loadWith(db, other) {
  const [meta, more] = await db.batch([db.prepare("SELECT k, v FROM meta"), other]);
  return { meta: Object.fromEntries(meta.results.map((r) => [r.k, r.v])), row: more.results[0] ?? null };
}

/**
 * What is asked for at the same moment becomes one visit or request, because Cloudflare allows only 50 of each in one run.
 * `run` gets everything that was asked for, and returns an answer to each.
 */
export function together(run) {
  let waiting = null;
  const go = async () => {
    const all = waiting; waiting = null;
    try { const got = await run(all.map((x) => x.what)); all.forEach((x, i) => x.yes(got[i])); } catch (e) { for (const x of all) x.no(e); }
  };
  return (what) => new Promise((yes, no) => {
    if (!waiting) { waiting = []; queueMicrotask(go); }
    waiting.push({ what, yes, no });
  });
}

export const setMeta = (db, k, v) => (v === null
  ? db.prepare("DELETE FROM meta WHERE k = ?").bind(k)
  : db.prepare("INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v").bind(k, typeof v === "string" ? v : JSON.stringify(v)));

/**
 * What the owner said yes to and is being carried out, or has to be tried again, in `meta`: { id: { from, since, at, tries } }.
 * A run can be cut off without a word, and then only this says when it began. Written in one step with the state itself.
 */
export const setWorking = (db, id, work, state) => db.prepare(`INSERT INTO meta (k, v) SELECT 'working', json_object(?1, json(?2)) WHERE EXISTS (SELECT 1 FROM asks WHERE id = ?1 AND state = ?3)
  ON CONFLICT (k) DO UPDATE SET v = json_set(v, '$."' || ?1 || '"', json(?2))`).bind(id, JSON.stringify(work), state);
export const endWorking = (db, id) => [db.prepare(`UPDATE meta SET v = json_remove(v, '$."' || ? || '"') WHERE k = 'working'`).bind(id), db.prepare("DELETE FROM meta WHERE k = 'working' AND v = '{}'")];

const MOST_NO = 300;
/**
 * What the owner refused of what 2mem itself suggested: the `print` of each, which names the kind and the documents. The rows
 * say it too, but an older version of 2mem that is put back for a while deletes those after a week.
 */
export const rememberNo = (db, prints) => db.batch(prints.map((p) => db.prepare(`INSERT INTO meta (k, v) VALUES ('upkeep_no', json_array(?1))
  ON CONFLICT (k) DO UPDATE SET v = json_insert(CASE WHEN json_array_length(v) >= ${MOST_NO} THEN json_remove(v, '$[0]') ELSE v END, '$[#]', ?1)`).bind(p)));

/** Something to tell the person once, after what waits to be told already. */
export const addNews = (db, text) => db.prepare("INSERT INTO meta (k, v) VALUES ('news', ?) ON CONFLICT (k) DO UPDATE SET v = v || ' ' || excluded.v").bind(text);

/**
 * Move the map from one version of the notes to the next. The first statement fails, and so undoes
 * the whole batch, when something else moved the map in the meantime.
 */
export const moveHead = (db, from, to) => db.prepare(
  `INSERT INTO meta (k, v) VALUES ('head', CASE WHEN ?1 = '' OR EXISTS (SELECT 1 FROM meta WHERE k = 'head') THEN ?2 ELSE NULL END)
   ON CONFLICT (k) DO UPDATE SET v = CASE WHEN v = ?1 THEN ?2 ELSE NULL END`,
).bind(from, to);

/**
 * The small part of Cloudflare KV that the sign-in library uses, kept in the database instead. `copies` is a real one: it
 * gets a copy of what recognizes a connected AI, for the hours in which the database does not answer. See waiting.js.
 */
export class SignInStore {
  constructor(db, { now = () => Math.floor(Date.now() / 1000), copies } = {}) { this.db = db; this.now = now; this.copies = copies; }

  async copy(k, work) {
    if (!this.copies || !k.startsWith("token:")) return;
    // Without the copy everything still works, except for setting changes aside on a day like that.
    try { await work(this.copies); } catch (e) { console.warn("sign-in not copied", String(e?.message ?? e)); }
  }

  async get(k, options) {
    const row = await this.db.prepare("SELECT v FROM kv WHERE k = ? AND (expires IS NULL OR expires > ?)").bind(k, this.now()).first();
    if (!row) return null;
    return (typeof options === "string" ? options : options?.type) === "json" ? JSON.parse(row.v) : row.v;
  }

  async put(k, v, { expirationTtl, expiration } = {}) {
    const expires = expiration ?? (expirationTtl ? this.now() + expirationTtl : null);
    await Promise.all([this.db.prepare("INSERT INTO kv (k, v, expires) VALUES (?, ?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v, expires = excluded.expires")
      .bind(k, v, expires).run(), this.copy(k, (kv) => kv.put(k, v, { expirationTtl: Math.max(60, (expires ?? this.now() + 3600) - this.now()) }))]);
  }

  async delete(k) { await Promise.all([this.db.prepare("DELETE FROM kv WHERE k = ?").bind(k).run(), this.copy(k, (kv) => kv.delete(k))]); }

  async list({ prefix = "", limit = 1000, cursor = "" } = {}) {
    const { results } = await this.db.prepare("SELECT k, expires FROM kv WHERE k >= ?1 AND k < ?2 AND k > ?3 AND (expires IS NULL OR expires > ?4) ORDER BY k LIMIT ?5")
      .bind(prefix, `${prefix}\u{10ffff}`, cursor, this.now(), limit + 1).all();
    const more = results.length > limit;
    const page = results.slice(0, limit);
    return {
      keys: page.map((r) => (r.expires ? { name: r.k, expiration: r.expires } : { name: r.k })),
      list_complete: !more,
      ...(more ? { cursor: page.at(-1).k } : {}),
    };
  }
}

/** How long a suggestion of an agent waits for an answer, and how long a "no" to it is remembered. */
export const AGENT_LIFE = 30 * 86400;
/** What stands in the place of a connected AI when 2mem itself suggests something, see upkeep.js. */
export const UPKEEP = "upkeep";

/** Daily tidying: old sign-ins, old questions, and apps that introduced themselves but were never connected. */
export const sweep = (db, now = Math.floor(Date.now() / 1000)) => db.batch([
  db.prepare("DELETE FROM kv WHERE expires IS NOT NULL AND expires <= ?").bind(now),
  db.prepare("DELETE FROM kv WHERE k >= 'client:' AND k < 'client;' AND v ->> '$.registrationDate' < ? AND substr(k, 8) NOT IN (SELECT client FROM apps)").bind(now - 86400),
  // What waited and could not be saved stays until the owner throws it away: it can be the only copy.
  // What an agent suggested, and the answer to it, counts for longer. What 2mem suggested waits for an answer, and a "no" to it is kept.
  db.prepare(`DELETE FROM asks WHERE created < CASE WHEN app = '${UPKEEP}' THEN ?3 WHEN app IN (SELECT id FROM apps WHERE agent <> '') THEN ?1 ELSE ?2 END AND state NOT IN ('queued', 'unsaved')
    AND NOT (app = '${UPKEEP}' AND state IN ('suggested', 'accepted', 'declined'))`).bind(now - AGENT_LIFE, now - 7 * 86400, now - 90 * 86400),
  // The message about a question goes with the question, see `questionKey` in check.js. One waits for a day.
  db.prepare(`UPDATE meta SET v = json_set(v, '$.items', (SELECT json_group_array(json(value)) FROM json_each(meta.v, '$.items') WHERE value ->> 'key' NOT LIKE 'question %'
    OR EXISTS (SELECT 1 FROM asks a WHERE a.id = substr(value ->> 'key', 10) AND a.state IN ('waiting', 'working') AND a.created > ?))) WHERE k = 'findings' AND instr(v, '"question ') > 0`).bind(now - 86400),
  db.prepare("DELETE FROM meta WHERE k = 'findings' AND json_array_length(v, '$.items') = 0"),
]);

export async function sha256(text) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function secret(bytes = 24) {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(bytes)))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}
