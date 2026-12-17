// The map: a D1 database that can always be rebuilt from the notes, plus this service's own records
// (its GitHub connection, the connected AIs, sign-ins and questions waiting for the owner).
const SCHEMA = 2;

const TABLES = [
  `CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS documents (path TEXT PRIMARY KEY, sha TEXT NOT NULL, id TEXT, type TEXT NOT NULL, title TEXT NOT NULL,
     description TEXT NOT NULL, status TEXT NOT NULL, area TEXT NOT NULL, confidential INTEGER NOT NULL, size INTEGER NOT NULL,
     updated TEXT, problems TEXT NOT NULL, locked INTEGER NOT NULL DEFAULT 0, created TEXT, copied TEXT) WITHOUT ROWID`,
  `CREATE INDEX IF NOT EXISTS documents_id ON documents (id)`,
  `CREATE TABLE IF NOT EXISTS tags (tag TEXT NOT NULL, path TEXT NOT NULL, PRIMARY KEY (tag, path)) WITHOUT ROWID`,
  `CREATE INDEX IF NOT EXISTS tags_path ON tags (path)`,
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
  // What each piece of a note means, as numbers. One row for a whole note keeps searching fast.
  `CREATE TABLE IF NOT EXISTS meanings (path TEXT PRIMARY KEY, sha TEXT NOT NULL, marks TEXT NOT NULL, v TEXT NOT NULL) WITHOUT ROWID`,
  // The connected AIs. `confidential` is the owner's switch; `open_until` is the hour they allowed.
  `CREATE TABLE IF NOT EXISTS apps (id TEXT PRIMARY KEY, client TEXT NOT NULL, name TEXT NOT NULL, host TEXT NOT NULL, confidential INTEGER NOT NULL DEFAULT 0,
     open_until INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS asks (id TEXT PRIMARY KEY, app TEXT NOT NULL, kind TEXT NOT NULL, print TEXT NOT NULL, title TEXT NOT NULL,
     detail TEXT NOT NULL, args TEXT NOT NULL, shas TEXT NOT NULL, state TEXT NOT NULL, result TEXT NOT NULL, created INTEGER NOT NULL) WITHOUT ROWID`,
  // Sign-in records. Keys that could be used to sign in are stored only as hashes.
  `CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL, expires INTEGER) WITHOUT ROWID`,
  `CREATE INDEX IF NOT EXISTS kv_expires ON kv (expires) WHERE expires IS NOT NULL`,
  `INSERT INTO meta (k, v) VALUES ('schema', '${SCHEMA}') ON CONFLICT (k) DO UPDATE SET v = excluded.v`,
];

// What an update changes in a database that is already in use. Nothing in it is thrown away.
const CHANGES = {
  2: ["ALTER TABLE documents ADD COLUMN locked INTEGER NOT NULL DEFAULT 0", "ALTER TABLE documents ADD COLUMN created TEXT", "ALTER TABLE documents ADD COLUMN copied TEXT"],
};

/** Everything in `meta`, creating the tables the first time. */
export async function loadMeta(db) {
  const read = async () => Object.fromEntries((await db.prepare("SELECT k, v FROM meta").all()).results.map((r) => [r.k, r.v]));
  let meta = {};
  try { meta = await read(); } catch (e) {
    if (!/no such table/i.test(String(e?.message))) throw e;
  }
  if (Number(meta.schema) !== SCHEMA) {
    const steps = meta.schema ? Object.entries(CHANGES).filter(([to]) => to > Number(meta.schema)).flatMap(([, sql]) => sql) : [];
    try { await db.batch([...steps, ...TABLES].map((sql) => db.prepare(sql))); } catch (e) {
      // Two requests can arrive at the same moment; the other one has already made the change.
      if (!/duplicate column/i.test(String(e?.message))) throw e;
    }
    meta = await read();
  }
  return meta;
}

export const setMeta = (db, k, v) => (v === null
  ? db.prepare("DELETE FROM meta WHERE k = ?").bind(k)
  : db.prepare("INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v").bind(k, typeof v === "string" ? v : JSON.stringify(v)));

/**
 * Move the map from one version of the notes to the next. The first statement fails, and so undoes
 * the whole batch, when something else moved the map in the meantime.
 */
export const moveHead = (db, from, to) => db.prepare(
  `INSERT INTO meta (k, v) VALUES ('head', CASE WHEN ?1 = '' OR EXISTS (SELECT 1 FROM meta WHERE k = 'head') THEN ?2 ELSE NULL END)
   ON CONFLICT (k) DO UPDATE SET v = CASE WHEN v = ?1 THEN ?2 ELSE NULL END`,
).bind(from, to);

/** The small part of Cloudflare KV that the sign-in library uses, kept in the database instead. */
export class SignInStore {
  constructor(db, now = () => Math.floor(Date.now() / 1000)) { this.db = db; this.now = now; }

  async get(k, options) {
    const row = await this.db.prepare("SELECT v FROM kv WHERE k = ? AND (expires IS NULL OR expires > ?)").bind(k, this.now()).first();
    if (!row) return null;
    return (typeof options === "string" ? options : options?.type) === "json" ? JSON.parse(row.v) : row.v;
  }

  async put(k, v, { expirationTtl, expiration } = {}) {
    const expires = expiration ?? (expirationTtl ? this.now() + expirationTtl : null);
    await this.db.prepare("INSERT INTO kv (k, v, expires) VALUES (?, ?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v, expires = excluded.expires")
      .bind(k, v, expires).run();
  }

  async delete(k) { await this.db.prepare("DELETE FROM kv WHERE k = ?").bind(k).run(); }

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

/** Daily tidying: old sign-ins, old questions, and apps that introduced themselves but were never connected. */
export const sweep = (db, now = Math.floor(Date.now() / 1000)) => db.batch([
  db.prepare("DELETE FROM kv WHERE expires IS NOT NULL AND expires <= ?").bind(now),
  db.prepare("DELETE FROM kv WHERE k >= 'client:' AND k < 'client;' AND v ->> '$.registrationDate' < ? AND substr(k, 8) NOT IN (SELECT client FROM apps)").bind(now - 86400),
  db.prepare("DELETE FROM asks WHERE created < ?").bind(now - 7 * 86400),
]);

export async function sha256(text) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function secret(bytes = 24) {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(bytes)))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}
