// Keeping the map in step with the notes on GitHub, and asking it questions.
// The notes always win: whatever the map says can be thrown away and worked out again.
import * as N from "./note.js";
import { moveHead, setMeta } from "./store.js";
import { dayStart, now } from "./time.js";

const STEP_FILES = 20;
const STEP_BYTES = 250_000;

/** Statements that record one note. `old` is the previous text when the map already holds exactly that. */
export function record(db, note, sha, { updated = null, old = null } = {}) {
  const f = note.fields, path = note.path;
  const text = (v) => (typeof v === "string" ? v : "");
  const title = text(f.title).trim() || path.split("/").at(-1).replace(/\.md$/, "");
  const names = [[title, "title"], ...N.aliasesOf(f).map((a) => [a, "alias"])]
    .map(([name, kind]) => [N.fold(name), kind, firstWord(name)]).filter(([k]) => k);
  const links = new Map(N.linksOf(note).filter((l) => l && l !== path).map((l) => [l, [l, 0, ""]]));
  for (const r of N.pointersOf(f)) if (r.path !== path) links.set(r.path, [r.path, 1, r.why]);
  for (const r of N.relatesOf(f)) if (r.path !== path) links.set(r.path, [r.path, 1, r.note || r.rel]);
  const tags = [...new Set(N.tagsOf(f))];
  const extra = [text(f.description), N.aliasesOf(f).join(", "), tags.join(", ").replaceAll("-", " ")].filter(Boolean).join("\n");
  const rows = (body) => N.sections(body).map((s) => [s.level, s.heading, s.text]);
  const now = rows(note.body);

  const out = [
    db.prepare(`INSERT INTO documents (path, sha, id, type, title, description, status, area, confidential, size, updated, problems, locked, created, copied, search_priority)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (path) DO UPDATE SET sha = excluded.sha, id = excluded.id, type = excluded.type,
      title = excluded.title, description = excluded.description, status = excluded.status, area = excluded.area,
      confidential = excluded.confidential, size = excluded.size, updated = coalesce(excluded.updated, updated), problems = excluded.problems,
      locked = excluded.locked, created = excluded.created, copied = excluded.copied, search_priority = excluded.search_priority`)
      .bind(path, sha, text(f.id) || null, N.typeOfPath(path), title, text(f.description), text(f.status), N.areaOf(f),
        // A header nobody can read might have said "confidential", so treat it that way until it is fixed.
        N.isConfidential(f) || note.headerError ? 1 : 0, note.body.length, updated, JSON.stringify(N.problems(note, []).map((p) => p.text)),
        N.isLocked(f) ? 1 : 0, N.momentOf(f.created), N.momentOf(f.copied), N.priorityOf(f)),
    db.prepare("DELETE FROM tags WHERE path = ?").bind(path),
    db.prepare("INSERT OR IGNORE INTO tags (tag, path) SELECT value, ?1 FROM json_each(?2)").bind(path, JSON.stringify(tags)),
    db.prepare("DELETE FROM names WHERE path = ?").bind(path),
    db.prepare("INSERT OR IGNORE INTO names (key, path, kind, first) SELECT value ->> 0, ?1, value ->> 1, value ->> 2 FROM json_each(?2)").bind(path, JSON.stringify(names)),
    db.prepare("DELETE FROM links WHERE src = ?").bind(path),
    db.prepare("INSERT OR IGNORE INTO links (src, dst, stated, note) SELECT ?1, value ->> 0, value ->> 1, value ->> 2 FROM json_each(?2)").bind(path, JSON.stringify([...links.values()])),
  ];

  // Only rewrite the sections that changed: the same start and end are left alone.
  let start = 0, tail = 0, was = [];
  if (old) {
    was = rows(old.body);
    const same = (a, b) => a[2] === b[2];
    while (start < was.length && start < now.length && same(was[start], now[start])) start++;
    while (tail < was.length - start && tail < now.length - start && same(was[was.length - 1 - tail], now[now.length - 1 - tail])) tail++;
  }
  const gone = old ? was.length - tail : -1;
  if (!old) out.push(db.prepare("DELETE FROM sections WHERE path = ?").bind(path));
  else if (gone > start) out.push(db.prepare("DELETE FROM sections WHERE path = ? AND n >= ? AND n < ?").bind(path, start, gone));
  if (old && tail && was.length !== now.length) {
    out.push(db.prepare("UPDATE sections SET n = n + ? WHERE path = ? AND n >= ?").bind(now.length - was.length, path, gone));
  }
  for (const chunk of chunks(now.slice(start, now.length - tail).map((r, i) => [start + i, ...r]))) {
    out.push(db.prepare(`INSERT INTO sections (path, n, level, title, heading, extra, text)
      SELECT ?1, value ->> 0, value ->> 1, ?2, value ->> 2, '', value ->> 3 FROM json_each(?3)`).bind(path, title, JSON.stringify(chunk)));
  }
  out.push(db.prepare("UPDATE sections SET title = ?2 WHERE path = ?1 AND title <> ?2").bind(path, title));
  out.push(db.prepare("UPDATE sections SET extra = ?2 WHERE path = ?1 AND n = 0 AND extra <> ?2").bind(path, extra));
  out.push(db.prepare("UPDATE sections SET extra = '' WHERE path = ?1 AND n > 0 AND extra <> ''").bind(path));
  return out;
}

// One value sent to the database may be at most 2 MB, so a very long note goes in as a few.
function* chunks(rows, limit = 600_000) {
  let part = [], size = 0;
  for (const r of rows) {
    if (part.length && size + r[3].length > limit) { yield part; part = []; size = 0; }
    part.push(r); size += r[3].length;
  }
  if (part.length) yield part;
}

export const forget = (db, path) => ["documents WHERE path", "tags WHERE path", "names WHERE path", "links WHERE src", "sections WHERE path", "meanings WHERE path", "hints WHERE path"]
  .map((t) => db.prepare(`DELETE FROM ${t} = ?`).bind(path));

const firstWord = (s) => N.fold(s).match(/[\p{L}\p{N}]+/u)?.[0] ?? "";

/** What is said about a note that 2mem could not take in. It stays in GitHub, untouched. */
export const ASIDE = "2mem could not read this document, probably because it is too long, so it was set aside. Split it into smaller documents on GitHub";

/** Statements that set one note aside, so that it cannot hold up all the others. A note seen for the first time stays closed. */
const setAside = (db, { path, sha, size }) => [
  db.prepare(`INSERT INTO documents (path, sha, type, title, description, status, area, confidential, size, updated, problems)
    VALUES (?, ?, ?, ?, '', '', '', 1, ?, ?, ?) ON CONFLICT (path) DO UPDATE SET sha = excluded.sha, size = excluded.size, updated = excluded.updated, problems = excluded.problems`)
    .bind(path, sha, N.typeOfPath(path), path.split("/").at(-1).replace(/\.md$/, ""), size, now(), JSON.stringify([ASIDE])),
  db.prepare("DELETE FROM sections WHERE path = ?").bind(path), db.prepare("DELETE FROM meanings WHERE path = ?").bind(path),
];
export const setAsideNotes = async (db) => (await db.prepare("SELECT path FROM documents WHERE problems = ? ORDER BY path").bind(JSON.stringify([ASIDE])).all()).results.map((r) => r.path);

// Cloudflare stops a request that takes too long without any warning, so a note that does this is only noticed
// the next time. One that stopped it three times, at least ten seconds apart, is set aside.
const ATTEMPTS = 3, APART = 10_000;

const OUTSIDE = 30; // changes remembered by name

/** SQL: the meaning of this note is not known, or it is from an older text. A note waiting to be read again does not count. */
export const UNKNOWN = "d.sha <> '' AND m.sha IS NOT d.sha";
/** Count those, when several notes were read at once: after "Read all documents again" most are known already. */
const countUnknown = (db) => [
  db.prepare(`INSERT INTO meta (k, v) SELECT 'learning', CAST(count(*) AS TEXT) FROM documents d LEFT JOIN meanings m ON m.path = d.path WHERE ${UNKNOWN}
    ON CONFLICT (k) DO UPDATE SET v = excluded.v`),
  db.prepare("SELECT v FROM meta WHERE k = 'learning'"),
];

/** Write down that some notes still need their meaning, so that the next run in the background works on them. */
export function toLearn(s, n) {
  if (!s.ai || !n) return [];
  s.meta.learning = String((Number(s.meta.learning) || 0) + n);
  return [setMeta(s.db, "learning", s.meta.learning)];
}

/** Remember what was changed on GitHub without 2mem, until the owner has been told. */
function remember(before, items) {
  const o = before ? JSON.parse(before) : { items: [], more: false };
  const all = new Map([...o.items, ...items].map((i) => [i.path, i]));
  return { items: [...all.values()].slice(0, OUTSIDE), more: o.more || all.size > OUTSIDE };
}

/**
 * Bring the map up to date with GitHub, a limited amount at a time.
 * Returns the version it looked at and how many notes are still to be read.
 */
export async function catchUp(s, { files = STEP_FILES, bytes = STEP_BYTES } = {}) {
  const { db, gh, meta } = s;
  const head = await gh.head();
  if (head === (meta.head ?? "")) return { head, left: 0 };
  if (!head) return { head, left: 0 };

  const tree = await gh.tree(head);
  const settings = tree.find((t) => t.path === N.SETTINGS_PATH);
  let first = [];
  if ((settings?.sha ?? "") !== (meta.settings_sha ?? "")) {
    const [file] = settings ? await gh.files(head, [N.SETTINGS_PATH]) : [null];
    const now = N.parseSettings(file?.text ?? "");
    s.areas = N.keepClosed(s.areas, now.areas);
    first = [setMeta(db, "areas", s.areas), setMeta(db, "every", now.every || null), setMeta(db, "settings_sha", settings?.sha ?? null)];
    meta.settings_sha = settings?.sha ?? "";
  }

  const have = new Map((await db.prepare(`SELECT d.path, d.sha, d.title, NOT ${visible({ ...s, open: false })} AS hidden FROM documents d`).all()).results.map((r) => [r.path, r]));
  const notes = tree.filter((t) => N.isNotePath(t.path));
  const changed = notes.filter((t) => have.get(t.path)?.sha !== t.sha);
  const here = new Set(notes.map((t) => t.path));
  const gone = [...have.keys()].filter((p) => !here.has(p));

  // Did the last attempt to read the first of these end without a word? Then take that one alone, and in the end leave it.
  const key = changed.length ? `${changed[0].sha} ${changed[0].path}` : "";
  let trying = meta.trying ? JSON.parse(meta.trying) : null;
  if (trying?.key !== key) trying = { key, n: 0, at: Date.now() };
  else if (Date.now() - trying.at >= APART) trying = { key, n: trying.n + 1, at: Date.now() };
  const step = [];
  let size = 0;
  for (const t of changed) {
    if (step.length && (trying.n || step.length >= files || size + t.size > bytes)) break;
    step.push(t); size += t.size;
  }
  const aside = trying.n >= ATTEMPTS ? step : [];
  let got = [], outside = null;
  try {
    if (step.length && !aside.length) {
      await setMeta(db, "trying", trying).run();
      got = await gh.files(head, step.map((t) => t.path));
    }
    if (meta.head && (changed.length || gone.length || first.length) && (meta.outside || await gh.savedByOthers(meta.head, head))) {
      outside = remember(meta.outside, [
        ...(first.length ? [{ path: N.SETTINGS_PATH, what: settings ? "changed" : "deleted", title: "Your 2mem settings" }] : []),
        ...gone.map((path) => ({ path, what: "deleted", title: have.get(path).title, hidden: !!have.get(path).hidden })),
        ...step.map(({ path }) => ({ path, what: have.has(path) ? "changed" : "added" }))]);
    }
  } catch (e) {
    // GitHub being away says nothing about the note.
    if (step.length) await setMeta(db, "trying", null).run();
    throw e;
  }
  const work = [...first, ...gone.flatMap((p) => forget(db, p)), ...aside.flatMap((t) => setAside(db, t))];
  for (const file of got) {
    if (!file) continue;
    try {
      const note = N.parse(file.path, file.text);
      // A copied note keeps its own date until it changes. For other notes of a first import `findDates` asks GitHub afterwards.
      const updated = meta.head && have.has(file.path) ? now() : N.momentOf(note.fields.changed) ?? (meta.head ? now() : null);
      work.push(...record(db, note, file.sha, { updated }));
    } catch (e) {
      console.error("document set aside", String(e?.message ?? e));
      work.push(...setAside(db, step.find((t) => t.path === file.path)));
    }
  }
  const left = changed.length - step.length;
  const to = left ? meta.head ?? "" : head;
  if (to || meta.head) work.unshift(moveHead(db, meta.head ?? "", to));
  work.push(setMeta(db, "progress", { done: notes.length - left, total: notes.length }));
  if (step.length) work.push(setMeta(db, "trying", null));
  if (outside) work.push(setMeta(db, "outside", outside));
  const count = step.length > 0 && !!s.ai;
  if (count) work.push(...countUnknown(db));
  try {
    const did = await db.batch(work);
    if (count) meta.learning = did.at(-1).results[0].v;
  } catch (e) {
    if (!isMoved(e)) throw e;
    // Another request moved the map first. Its result is as good as ours; look again.
    Object.assign(meta, { head: undefined }, Object.fromEntries((await db.prepare("SELECT k, v FROM meta WHERE k IN ('head')").all()).results.map((r) => [r.k, r.v])));
    return { head, left: meta.head === head ? 0 : Math.max(1, left) };
  }
  if (to) meta.head = to;
  delete meta.trying;
  if (outside) meta.outside = JSON.stringify(outside);
  return { head, left };
}

/** Notes that were there before 2mem have no date yet. Ask GitHub when they last changed, a few at a time. */
export async function findDates(s, limit = 20) {
  if (!s.meta.head) return;
  const { results } = await s.db.prepare("SELECT path FROM documents WHERE updated IS NULL ORDER BY path LIMIT ?").bind(limit).all();
  if (!results.length) return;
  const paths = results.map((r) => r.path), dates = await s.gh.dates(s.meta.head, paths);
  await s.db.prepare("UPDATE documents SET updated = j.value ->> 1 FROM json_each(?) j WHERE documents.path = j.value ->> 0 AND documents.updated IS NULL")
    .bind(JSON.stringify(paths.map((p, i) => [p, dates[i]]))).run();
}

export const isMoved = (e) => /NOT NULL constraint failed: meta\.v/i.test(String(e?.message ?? e) + String(e?.cause?.message ?? ""));

/** SQL that hides confidential notes. `open` is true while the owner has opened them for this AI. */
export function visible(s, alias = "d") {
  if (s.open) return "1";
  const areas = s.areas.filter((a) => a.confidential).map((a) => `'${a.name.replaceAll("'", "''")}'`);
  return `(${alias}.confidential = 0${areas.length ? ` AND ${alias}.area NOT IN (${areas.join(", ")})` : ""})`;
}

/** Is this note confidential, by itself or by its area? Only asked about notes this AI may see, so while they are open. */
export const isClosed = (s, d) => !!d.confidential || s.areas.some((a) => a.confidential && a.name === d.area);

export const COLUMNS = "d.path, d.sha, d.id, d.type, d.title, d.description, d.status, d.area, d.confidential, d.size, d.updated, d.problems, d.locked, d.created, d.copied, d.search_priority";

/** Find one note by its path, id, title or other name. */
export async function lookup(s, ref) {
  const path = String(ref).trim().replace(/^\/+/, "");
  const { results } = await s.db.prepare(`SELECT ${COLUMNS}, ${visible(s)} AS shown, (d.path = ?1 OR d.id = ?1) AS exact FROM documents d
    WHERE d.path = ?1 OR d.id = ?1 OR d.path IN (SELECT path FROM names WHERE key = ?2) LIMIT 10`).bind(path, N.fold(ref)).all();
  const exact = results.filter((r) => r.exact);
  return (exact.length ? exact : results).map((r) => ({ ...r, shown: !!r.shown }));
}

const STOP = new Set(("a about all also am an and any are as at be been but by can could did do does for from get had has have how i if in into is it its "
  + "just me my no not of on or our should so some than that the their them then there these they this to up was we were what when where which who why will with would you your").split(" "));

export function queryWords(q) {
  const all = [...new Set((N.fold(q).match(/[\p{L}\p{N}]+/gu) ?? []))].slice(0, 24);
  const kept = all.filter((w) => !STOP.has(w));
  return kept.length ? kept : all;
}

export function filters(s, f) {
  const where = [visible(s)], args = [];
  const is = (sql, v) => { where.push(sql); args.push(v); };
  if (f.type) is("d.type = ?", f.type);
  if (f.area) is("d.area = ?", f.area);
  if (f.status) is("d.status = ?", f.status);
  if (f.search_priority) is("d.search_priority = ?", f.search_priority);
  if (f.changed_since) is("d.updated >= ?", dayStart(f.changed_since, s.meta.zone));
  if (f.locked) where.push("d.locked = 1");
  for (const t of f.tags ?? []) is("d.path IN (SELECT path FROM tags WHERE tag = ?)", t);
  if (f.problems) {
    const own = N.listed(s.areas);
    const areas = own.length ? ` OR (d.area <> '' AND d.area NOT IN (${own.map((a) => `'${a.name.replaceAll("'", "''")}'`).join(", ")}))` : "";
    where.push(`(d.problems <> '[]'${areas} OR d.path IN (SELECT l.src FROM links l WHERE l.stated = 1 AND NOT EXISTS (SELECT 1 FROM documents t WHERE t.path = l.dst)))`);
  }
  return { where, args };
}

/** What a search leaves out, unless it is asked for. */
export const ORIGINALS = (f) => (f.type ? "1" : "d.type <> 'original'");
export const EXCLUDED = (f) => (f.search_priority ? "1" : "d.search_priority <> 'excluded'");

/**
 * How much a place in the results counts. Tried on a real library (December 2026): with 1.5 a main list came first for what
 * it is about and stayed away from the top elsewhere, while with 2 it came second for a question that only shared a word.
 */
export const weight = (d) => (d.status === "deprecated" || d.search_priority === "lower" ? 0.4 : d.search_priority === "higher" ? 1.5 : 1);

/** The best sections for some words, at most two from each note. */
export async function search(s, f) {
  const words = queryWords(f.query);
  const { where, args } = filters(s, f);
  where.push(ORIGINALS(f));
  const ask = (joiner) => s.db.prepare(`SELECT ${COLUMNS}, s.n, s.heading, bm25(words, 10, 5, 4, 1) AS score,
      snippet(words, 3, '', '', '…', 36) AS snip FROM words JOIN sections s ON s.id = words.rowid JOIN documents d ON d.path = s.path
      WHERE words MATCH ? AND ${where.join(" AND ")} AND ${EXCLUDED(f)} ORDER BY score LIMIT 60`)
    .bind(words.map((w) => `"${w}"`).join(joiner), ...args);
  const named = s.db.prepare(`SELECT ${COLUMNS} FROM documents d WHERE d.path IN (SELECT path FROM names WHERE key = ?) AND ${where.join(" AND ")} LIMIT 3`)
    .bind(N.fold(f.query), ...args);
  if (!words.length) return [];

  const [exact, every] = (await s.db.batch([named, ask(" AND ")])).map((r) => r.results);
  // Few notes hold every word in one section: also take notes that hold some of them.
  const some = new Set(every.map((r) => r.path)).size < (f.limit ?? 8) && words.length > 1 ? (await ask(" OR ").all()).results : [];
  const found = new Map();
  const add = (r, why, score) => {
    const hit = found.get(r.path) ?? { ...r, score: 0, why, parts: [] };
    hit.score = Math.max(hit.score, score * Math.min(1, weight(r))); // what comes higher is lifted once, at the end
    if (r.snip !== undefined && hit.parts.length < 2 && !hit.parts.some((p) => p.n === r.n)) hit.parts.push({ n: r.n, heading: r.heading, snip: r.snip });
    found.set(r.path, hit);
  };
  for (const r of exact) add({ ...r, named: true }, "its name is what was asked for", 1000);
  for (const r of every) add({ ...r, every: true }, words.length > 1 ? "has all the words" : "has the word", 100 - r.score);
  for (const r of some) add(r, "has some of the words", -r.score);
  return [...found.values()].sort((a, b) => b.score - a.score).slice(0, f.limit ?? 8);
}

/** Notes by their facts alone, newest change first. */
export async function list(s, f, limit, skip = 0) {
  const { where, args } = filters(s, f);
  const { results } = await s.db.prepare(`SELECT ${COLUMNS}, count(*) OVER () AS total FROM documents d WHERE ${where.join(" AND ")}
    ORDER BY d.updated IS NULL, d.updated DESC, d.title, d.path LIMIT ? OFFSET ?`).bind(...args, limit, skip).all();
  return { notes: results, total: results[0]?.total ?? 0 };
}

/** What is wrong with a note. The area is looked at now, because the owner can change the areas. */
export function wrongWith(s, d) {
  const out = JSON.parse(d.problems), own = N.listed(s.areas);
  if (d.area && own.length && !own.some((a) => a.name === d.area)) out.push(`area "${d.area}" is not one of the owner's areas`);
  return out;
}

/** How many notes have an area that is no longer one of the owner's areas. `all` counts confidential ones too. */
export async function strayAreas(s, all = false) {
  const own = N.listed(s.areas);
  if (!own.length) return 0;
  return (await s.db.prepare(`SELECT count(*) AS n FROM documents d WHERE d.area <> '' AND d.area NOT IN (SELECT value FROM json_each(?))${all ? "" : ` AND ${visible(s)}`}`)
    .bind(JSON.stringify(own.map((a) => a.name))).first()).n;
}

/** How many notes link, in their text rather than their header, to a file that is not a note. Not a problem, but worth a look. */
export async function lostTextLinks(s) {
  return (await s.db.prepare(`SELECT count(DISTINCT l.src) AS n FROM links l JOIN documents d ON d.path = l.src
    WHERE l.stated = 0 AND ${visible(s)} AND NOT EXISTS (SELECT 1 FROM documents t WHERE t.path = l.dst)`).first()).n;
}

/** The titles of these files, as far as they are notes this AI may know about. */
export const titlesOf = async (s, paths) => new Map((await s.db.prepare(`SELECT d.path, d.title FROM documents d WHERE d.path IN (SELECT value FROM json_each(?)) AND ${visible(s)}`)
  .bind(JSON.stringify(paths)).all()).results.map((r) => [r.path, r]));

/** Notes that name another note with its address but without a link, and what to write instead. Originals stay word for word. */
export async function bareMentions(s) {
  const { results } = await s.db.prepare(`SELECT d.path, d.title, s.text FROM sections s JOIN documents d ON d.path = s.path
    WHERE s.text GLOB '*[^]](/*.md)*' AND d.type <> 'original' AND ${visible(s)} ORDER BY d.path, s.n LIMIT 300`).all();
  const found = results.flatMap((r) => N.bareLinks(r.text).map((to) => ({ ...r, to })));
  if (!found.length) return [];
  const titles = await titlesOf(s, found.map((f) => f.to));
  return found.filter((f) => titles.has(f.to)).map((f) => ({ path: f.path, title: f.title, fix: N.asLink(f.text, titles.get(f.to)) }));
}

/** Does a confidential note match too? Answers only yes or no, never which. */
export async function hiddenMatch(s, f) {
  if (s.open) return false;
  const words = f.query ? queryWords(f.query) : [];
  const { where, args } = filters({ ...s, open: true }, f);
  where.push(`NOT ${visible(s)}`);
  if (words.length) where.push(EXCLUDED(f));
  const sql = words.length
    ? `SELECT 1 FROM words JOIN sections s ON s.id = words.rowid JOIN documents d ON d.path = s.path WHERE words MATCH ? AND ${where.join(" AND ")} LIMIT 1`
    : `SELECT 1 FROM documents d WHERE ${where.join(" AND ")} LIMIT 1`;
  return !!(await s.db.prepare(sql).bind(...(words.length ? [words.map((w) => `"${w}"`).join(" AND ")] : []), ...args).first());
}

/** What a note is connected to: stated links both ways, and notes that mention one of its names. */
export async function connections(s, path, limit = 40) {
  const { results: names } = await s.db.prepare("SELECT key FROM names WHERE path = ?").bind(path).all();
  const phrases = names.map((n) => n.key).filter((k) => k.length >= 4).slice(0, 12)
    .map((k) => `text : "${k.replaceAll('"', '""')}"`);
  const see = visible(s);
  const [out, back, said, lost] = (await s.db.batch([
    s.db.prepare(`SELECT ${COLUMNS}, l.note, l.stated FROM links l JOIN documents d ON d.path = l.dst WHERE l.src = ? AND ${see} ORDER BY l.stated DESC LIMIT ?`).bind(path, limit),
    s.db.prepare(`SELECT ${COLUMNS}, l.note, l.stated FROM links l JOIN documents d ON d.path = l.src WHERE l.dst = ? AND ${see} ORDER BY l.stated DESC LIMIT ?`).bind(path, limit),
    phrases.length
      ? s.db.prepare(`SELECT DISTINCT ${COLUMNS} FROM words JOIN sections s ON s.id = words.rowid JOIN documents d ON d.path = s.path
          WHERE words MATCH ? AND d.path <> ? AND ${see} LIMIT ?`).bind(phrases.join(" OR "), path, limit)
      : s.db.prepare("SELECT 1 WHERE 0"),
    s.db.prepare("SELECT l.dst FROM links l WHERE l.src = ? AND NOT EXISTS (SELECT 1 FROM documents t WHERE t.path = l.dst) LIMIT 20").bind(path),
  ])).map((r) => r.results);
  const linked = new Set([...out, ...back].map((r) => r.path));
  return { out, back, said: said.filter((r) => !linked.has(r.path)), lost: lost.map((r) => r.dst) };
}

/** Every note that links to this one, hidden ones too: a rename must not break their links. */
export async function linkedFrom(s, path) {
  return (await s.db.prepare(`SELECT d.path, d.title, d.size, ${visible(s)} AS shown FROM links l JOIN documents d ON d.path = l.src WHERE l.dst = ? ORDER BY d.path`).bind(path).all()).results;
}

/** Notes next to the best results, for context. */
export async function neighbours(s, paths, limit = 4) {
  if (!paths.length) return [];
  const { results } = await s.db.prepare(`SELECT ${COLUMNS}, min(x.src) AS src, min(x.note) AS note, count(*) AS n FROM (
      SELECT dst AS path, src, note FROM links WHERE stated = 1 AND src IN (SELECT value FROM json_each(?1))
      UNION ALL SELECT src, dst, note FROM links WHERE stated = 1 AND dst IN (SELECT value FROM json_each(?1))) x
    JOIN documents d ON d.path = x.path WHERE ${visible(s)} AND d.path NOT IN (SELECT value FROM json_each(?1)) AND d.status <> 'deprecated' AND d.search_priority <> 'excluded'
    GROUP BY d.path ORDER BY n DESC LIMIT ?2`).bind(JSON.stringify(paths), limit).all();
  return results;
}

/** Names of other notes that appear in some text. Looks up only names whose first word is there. */
export async function mentions(s, text, skip, limit = 5) {
  const folded = N.fold(text);
  const words = [...new Set(folded.match(/[\p{L}\p{N}]+/gu) ?? [])].slice(0, 4000);
  if (!words.length) return [];
  const { results } = await s.db.prepare(`SELECT n.key, d.path, d.title FROM names n JOIN documents d ON d.path = n.path
    WHERE n.first IN (SELECT value FROM json_each(?)) AND length(n.key) >= 5 AND ${visible(s)} LIMIT 400`).bind(JSON.stringify(words)).all();
  const out = new Map();
  for (const r of results) {
    if (skip.has(r.path) || out.has(r.path)) continue;
    const at = folded.indexOf(r.key);
    if (at < 0 || /[\p{L}\p{N}]/u.test(folded[at - 1] ?? " ") || /[\p{L}\p{N}]/u.test(folded[at + r.key.length] ?? " ")) continue;
    out.set(r.path, { path: r.path, title: r.title });
    if (out.size >= limit) break;
  }
  return [...out.values()];
}

/** The size and shape of the whole collection. */
export async function overview(s) {
  const see = visible(s);
  const [types, areas, tags] = (await s.db.batch([
    s.db.prepare(`SELECT d.type AS k, count(*) AS n FROM documents d WHERE ${see} GROUP BY 1 ORDER BY 2 DESC`),
    s.db.prepare(`SELECT d.area AS k, count(*) AS n FROM documents d WHERE ${see} AND d.area <> '' GROUP BY 1`),
    s.db.prepare(`SELECT t.tag AS k, count(*) AS n FROM tags t JOIN documents d ON d.path = t.path WHERE ${see} GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 40`),
  ])).map((r) => r.results);
  return { types, areas, tags };
}

/** Only the part of a note under one heading, or null when the name does not lead to exactly one. */
export async function oneSection(s, path, name) {
  const all = (await s.db.prepare("SELECT n, level, heading FROM sections WHERE path = ? ORDER BY n").bind(path).all()).results;
  const want = N.fold(String(name).replace(/^#+\s*/, "")), at = all.findIndex((p) => p.heading && N.fold(p.heading) === want);
  if (at < 0 || all.some((p, i) => i > at && N.fold(p.heading) === want)) return null;
  const end = all.find((p, i) => i > at && p.level <= all[at].level);
  return (await s.db.prepare("SELECT level, heading, text FROM sections WHERE path = ? AND n >= ? AND n < ? ORDER BY n").bind(path, all[at].n, end?.n ?? 1e9).all()).results;
}

export async function fullText(s, path) {
  const { results } = await s.db.prepare("SELECT level, heading, text FROM sections WHERE path = ? ORDER BY n").bind(path).all();
  return results;
}
