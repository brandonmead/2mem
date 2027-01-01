// Keeping the map in step with the notes on GitHub, and asking it questions.
// The notes always win: whatever the map says can be thrown away and worked out again.
import { isAgent, within } from "./agents.js";
import { keep } from "./check.js";
import { goneList } from "./closed.js";
import { LEDGER_PRINT, ledgerTypes } from "./ledger.js";
import * as N from "./note.js";
import { baselineOf, moveHead, setMeta, sha256 } from "./store.js";
import { dayStart, now } from "./time.js";
import { PROCESSES_FOLDER, TYPES_FOLDER, isProcessFile, isTypeFile, settle, typeNamed } from "./types.js";

const STEP_FILES = 20;
const STEP_BYTES = 250_000;

/**
 * Statements that record one note. `old` is the previous text when the map already holds exactly that. `byHand`: somebody
 * changed it on GitHub, so a link that is gone was taken away, and 2mem does not make it again. For its own saves, see `takenOut`.
 */
export function record(db, note, sha, { updated = null, old = null, types = [], byHand = false } = {}) {
  const f = note.fields, path = note.path;
  const text = (v) => (typeof v === "string" ? v : "");
  const title = text(f.title).trim() || path.split("/").at(-1).replace(/\.md$/, "");
  const names = [[title, "title"], ...N.aliasesOf(f).map((a) => [a, "alias"])]
    .map(([name, kind]) => [N.fold(name), kind, firstWord(name)]).filter(([k]) => k);
  const links = new Map(N.linksOf(note).filter((l) => l && l !== path).map((l) => [l, [l, 0, ""]]));
  // The document an approval is about. That can go away or change, and there is nothing to put right in the approval then.
  if (N.typeOfPath(path) === "approval" && text(f.doc)) links.set(text(f.doc).replace(/^\/+/, ""), [text(f.doc).replace(/^\/+/, ""), 0, "an approval of this document"]);
  // The same for the task a piece of work was handed out for: it shows with the task, and follows it to a new name.
  if (N.typeOfPath(path) === "assignment" && /^\/?[^/\s]+\/\S+\.md$/.test(text(f.for_task).trim())) links.set(text(f.for_task).trim().replace(/^\/+/, ""), [text(f.for_task).trim().replace(/^\/+/, ""), 0, "work handed out for this task"]);
  for (const r of N.pointersOf(f, types)) if (r.path !== path) links.set(r.path, [r.path, 1, r.why]);
  for (const r of N.relatesOf(f)) if (r.path !== path) links.set(r.path, [r.path, 1, r.note || r.rel]);
  // What an event comes after. When that is gone, the event waits for ever, so then there is something to put right.
  const first = N.typeOfPath(path) === "event" && /^\/?[^/\s]+\/\S+\.md$/.test(text(f.after).trim()) ? text(f.after).trim().replace(/^\/+/, "") : "";
  if (first && first !== path) links.set(first, [first, 1, "it comes after this one"]);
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
        N.isConfidential(f) || note.headerError ? 1 : 0, note.body.length, updated, JSON.stringify(N.problems(note, [], types).map((p) => p.text)),
        N.isLocked(f) ? 1 : 0, N.momentOf(f.created), N.momentOf(f.copied), N.priorityOf(f)),
    db.prepare("DELETE FROM tags WHERE path = ?").bind(path),
    db.prepare("INSERT OR IGNORE INTO tags (tag, path) SELECT value, ?1 FROM json_each(?2)").bind(path, JSON.stringify(tags)),
    db.prepare("DELETE FROM names WHERE path = ?").bind(path),
    db.prepare("INSERT OR IGNORE INTO names (key, path, kind, first) SELECT value ->> 0, ?1, value ->> 1, value ->> 2 FROM json_each(?2)").bind(path, JSON.stringify(names)),
    ...(byHand ? [db.prepare(`INSERT INTO possible (src, dst, why, open) SELECT src, dst, 'mentions', 0 FROM links WHERE src = ?1 AND dst NOT IN (SELECT value FROM json_each(?2)) AND dst IN (SELECT path FROM documents)
      ON CONFLICT (src, dst) DO UPDATE SET open = 0`).bind(path, JSON.stringify([...links.keys()]))] : []),
    db.prepare("DELETE FROM links WHERE src = ?").bind(path),
    db.prepare("INSERT OR IGNORE INTO links (src, dst, stated, note) SELECT ?1, value ->> 0, value ->> 1, value ->> 2 FROM json_each(?2)").bind(path, JSON.stringify([...links.values()])),
  ];

  // The fields that only its type has. A list is kept with one word on each line.
  const kind = typeNamed(types, N.typeOfPath(path));
  if (kind?.fields.length) {
    const facts = kind.fields.map(({ name }) => [name, [f[name] ?? []].flat().map(String).join("\n")]).filter(([, v]) => v);
    out.push(db.prepare("DELETE FROM facts WHERE path = ?").bind(path),
      db.prepare("INSERT OR IGNORE INTO facts (path, name, value) SELECT ?1, value ->> 0, value ->> 1 FROM json_each(?2)").bind(path, JSON.stringify(facts)));
  }
  // An event can come after this one, or this is an event that does. Then the next run of the background work looks whether it gets its date, see calendar.js.
  if (kind?.ledger && ["event", "item"].includes(kind.name)) out.push(db.prepare(`INSERT INTO meta (k, v) SELECT 'following', 'yes' WHERE ?2 = 1 OR EXISTS (SELECT 1 FROM links WHERE dst = ?1 AND src > 'event/' AND src < 'event0') ON CONFLICT (k) DO NOTHING`).bind(path, first ? 1 : 0));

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

export const forget = (db, path) => ["documents WHERE path", "tags WHERE path", "names WHERE path", "links WHERE src", "sections WHERE path", "meanings WHERE path", "hints WHERE path", "facts WHERE path"]
  .map((t) => db.prepare(`DELETE FROM ${t} = ?`).bind(path));

/** A new file name is no new state: the row moves along first, and the rest of it is written again under the new name. */
export const moveRow = (db, from, to) => db.prepare("UPDATE OR IGNORE documents SET path = ?2 WHERE path = ?1").bind(from, to);

/** Only a key to look names up by. It is kept in the database, so it stays as it is: up to the first vowel sign, in a script that has those. */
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

const LISTED = 200; // files named on the owner's page; the rest is counted
/**
 * Text files 2mem does not look at, because they are not in the folder of a type. The usual files of a repository are left
 * out, and so are tasks while the ledger is off: those only wait until it is on again.
 */
const outsideTypes = (tree, types) => tree.map((t) => t.path).filter((p) => p.endsWith(".md") && !N.isNotePath(p, types) && !p.startsWith("_meta/") && !/(?:^|\/)\./.test(p)
  && !typeNamed(ledgerTypes(), p.split("/")[0])
  && !/(?:^|\/)readme\.md$/i.test(p) && !/^(?:license|changelog|contributing|security|code_of_conduct|agents|claude|gemini)\.md$/i.test(p));

/**
 * What is in the repository and an AI cannot find: files outside the folders of the types, and documents whose header
 * nobody can read, which stay closed. The paths are for the owner's own page; an AI only hears how many there are.
 */
export async function unusable(db, meta) {
  const { files = [], n = 0 } = meta.unread ? JSON.parse(meta.unread) : {};
  // A header that can be read and has no id always says so.
  const { results } = await db.prepare(`SELECT path, problems ->> 0 AS why FROM documents WHERE id IS NULL AND confidential = 1 AND instr(problems, 'id\\" is missing') = 0 AND problems NOT IN ('[]', ?) ORDER BY path LIMIT 200`)
    .bind(JSON.stringify([ASIDE])).all();
  return { files, n, headers: results };
}
export const howMany = ({ n, headers }) => {
  const all = n + headers.length;
  return all ? `${all === 1 ? "1 file in the documents repository cannot be used: its" : `${all} files in the documents repository cannot be used: their`} folder or the lines at the top are not what 2mem needs.` : "";
};

/** Look which files those are now, and tell the owner when there are new ones. `tree` is the whole repository. */
export async function noteUnusable(s, tree) {
  const paths = outsideTypes(tree, s.types), before = s.meta.unread ? JSON.parse(s.meta.unread) : { files: [], n: 0, headers: 0 };
  const now = { files: paths.slice(0, LISTED), n: paths.length };
  const all = await unusable(s.db, { unread: JSON.stringify(now) });
  now.headers = all.headers.map((h) => h.path);
  const text = JSON.stringify(now);
  if (text === s.meta.unread || (!s.meta.unread && !howMany(all))) return;
  await setMeta(s.db, "unread", howMany(all) ? now : null).run();
  s.meta.unread = howMany(all) ? text : undefined;
  const known = new Set([...before.files, ...(before.headers || [])]), fresh = [...now.files, ...now.headers].some((p) => !known.has(p));
  const said = howMany(all);
  // Fewer than before, and none of them new: the open message gets the new number, and nobody is told again.
  const open = !fresh && said && JSON.parse(s.meta.findings ?? "{}").items?.find((i) => i.key.startsWith("files "))?.key;
  if (fresh || !said || open) await keep(s.db, said ? [{ key: open || `files ${await sha256(text)}`, text: `${said} The 2mem page lists them, under "Your documents".`, closed: false }] : [], ["files"]);
}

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

/** What the settings file says counts from now on. Returns the statements that write it down. */
export function takeSettings(s, text, sha) {
  const { areas, every, priorities, ledger, limits, upkeep } = N.parseSettings(text), tidy = Object.keys(upkeep).length ? upkeep : null, moved = Object.keys(priorities).length > 0, limited = Object.keys(limits).length > 0;
  s.meta.limits = limited ? JSON.stringify(limits) : undefined;
  s.areas = N.keepClosed(s.areas, areas);
  s.meta.upkeep_set = tidy ? JSON.stringify(tidy) : undefined;
  s.meta.priorities = moved ? JSON.stringify(priorities) : undefined;
  s.meta.ledger = ledger === "on" ? "on" : undefined;
  return [setMeta(s.db, "areas", s.areas), setMeta(s.db, "every", every || null), setMeta(s.db, "priorities", moved ? priorities : null), setMeta(s.db, "ledger", s.meta.ledger ?? null), setMeta(s.db, "limits", limited ? limits : null), setMeta(s.db, "upkeep_set", tidy), setMeta(s.db, "settings_sha", sha)];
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
  const first = [], rules = [];
  if ((settings?.sha ?? "") !== (meta.settings_sha ?? "")) {
    const [file] = settings ? await gh.files(head, [N.SETTINGS_PATH]) : [null];
    first.push(...takeSettings(s, file?.text ?? "", settings?.sha ?? null));
    rules.push({ path: N.SETTINGS_PATH, what: settings ? "changed" : "deleted", title: "Your 2mem settings" });
    meta.settings_sha = settings?.sha ?? "";
  }

  const have = new Map((await db.prepare(`SELECT d.path, d.sha, d.title, NOT ${ordinary(s)} AS hidden FROM documents d`).all()).results.map((r) => [r.path, r]));
  const defined = tree.filter((t) => isTypeFile(t.path) || isProcessFile(t.path)).sort((a, b) => (a.path < b.path ? -1 : 1));
  const print = [...defined.map((t) => `${t.path} ${t.sha}`), ...(meta.ledger ? [LEDGER_PRINT] : [])].join("\n");
  let wrong = null;
  if (print !== (meta.types_sha ?? "")) {
    const files = defined.length ? (await gh.files(head, defined.map((t) => t.path))).filter(Boolean) : [];
    const was = new Map(s.types.map((t) => [t.name, JSON.stringify(t)]));
    const got = settle({ before: s.types, were: s.processes, files, used: new Set(tree.map((t) => t.path.split("/")[0])), ledger: meta.ledger ? ledgerTypes() : [] });
    s.types = got.types; s.processes = got.processes;
    // Documents of a type that has no good file are not read at all, so say how many are missing for that reason.
    const lost = (w) => {
      const name = isTypeFile(w.path) ? w.path.slice(TYPES_FOLDER.length, -3) : "";
      const n = name && !typeNamed(s.types, name) ? tree.filter((t) => t.path.startsWith(`${name}/`) && t.path.endsWith(".md")).length : 0;
      return n ? `. ${n === 1 ? "1 file is" : `${n} files are`} in the folder /${name}/ and cannot be found or read until this is fixed` : "";
    };
    wrong = got.wrong.map((w) => ({ key: `type ${w.path} ${defined.find((t) => t.path === w.path)?.sha ?? ""}`, text: w.text + lost(w), closed: false }));
    // What is wrong with a document depends on its type, so those of a changed type are read again.
    const other = s.types.filter((t) => was.get(t.name) !== JSON.stringify(t)).map((t) => `${t.name}/`);
    const same = new Map(tree.map((t) => [t.path, t.sha]));
    for (const d of have.values()) if (d.sha === same.get(d.path) && other.some((folder) => d.path.startsWith(folder))) d.sha = "";
    first.push(setMeta(db, "types", s.types.length ? s.types : null), setMeta(db, "processes", s.processes.length ? s.processes : null), setMeta(db, "types_sha", print || null),
      db.prepare("UPDATE documents SET sha = '' WHERE path IN (SELECT value FROM json_each(?))").bind(JSON.stringify([...have.values()].filter((d) => !d.sha).map((d) => d.path))));
    for (const [folder, title] of [[TYPES_FOLDER, "Your own document types"], [PROCESSES_FOLDER, "Your own processes"]]) {
      const [then, today] = [meta.types_sha ?? "", print].map((p) => p.split("\n").filter((l) => l.startsWith(folder)).join("\n"));
      if (then !== today) rules.push({ path: folder, what: today ? "changed" : "deleted", title });
    }
    meta.types_sha = print;
  }
  const notes = tree.filter((t) => N.isNotePath(t.path, s.types));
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
        ...rules,
        ...gone.map((path) => ({ path, what: "deleted", title: have.get(path).title, hidden: !!have.get(path).hidden })),
        // One that is only read again was not changed by anybody.
        ...step.filter(({ path }) => have.get(path)?.sha !== "").map(({ path }) => ({ path, what: have.has(path) ? "changed" : "added" }))]);
    }
  } catch (e) {
    // GitHub being away says nothing about the note.
    if (step.length) await setMeta(db, "trying", null).run();
    throw e;
  }
  const became = new Map(gone.length ? goneList(meta).filter((g) => g.to && here.has(g.to) && !have.has(g.to)).map((g) => [g.path, g.to]) : []);
  const work = [...first, ...gone.flatMap((p) => [...(became.has(p) ? [moveRow(db, p, became.get(p))] : []), ...forget(db, p)]), ...aside.flatMap((t) => setAside(db, t))];
  for (const file of got) {
    if (!file) continue;
    try {
      const note = N.parse(file.path, file.text);
      // A copied note keeps its own date until it changes. For other notes of a first import `findDates` asks GitHub afterwards.
      const was = meta.head && have.get(file.path);
      const updated = was ? (was.sha ? now() : null) : N.momentOf(note.fields.changed) ?? (meta.head ? now() : null);
      work.push(...record(db, note, file.sha, { updated, types: s.types, byHand: !!was?.sha }));
      // Made shorter on GitHub: that is its size now, and no reason to ask about a later change.
      if (was?.sha) work.push(baselineOf(db, file.path, { shorter: true }));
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
    return { head, left: meta.head === head ? 0 : Math.max(1, left), moved: true };
  }
  if (to) meta.head = to;
  delete meta.trying;
  if (outside) meta.outside = JSON.stringify(outside);
  if (wrong) await keep(db, wrong, ["type"]);
  const unread = meta.unread;
  if (!left) await noteUnusable(s, tree);
  if (wrong || meta.unread !== unread) meta.findings = (await db.prepare("SELECT v FROM meta WHERE k = 'findings'").first())?.v;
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

/** SQL for the notes that are not confidential. */
export function ordinary(s, alias = "d") {
  const areas = s.areas.filter((a) => a.confidential).map((a) => `'${a.name.replaceAll("'", "''")}'`);
  return `(${alias}.confidential = 0${areas.length ? ` AND ${alias}.area NOT IN (${areas.join(", ")})` : ""})`;
}
/** SQL for what this AI may see. `open` is true while the owner has opened confidential notes for it. An agent sees what it was granted. */
export const visible = (s, alias = "d") => (isAgent(s) ? `(${ordinary(s, alias)} AND ${within(s, alias)})` : s.open ? "1" : ordinary(s, alias));

/** SQL for a link `l` that leads nowhere. For an agent, one to a document it may not see does too, or its links would tell it which documents exist. */
export const nowhere = (s) => `NOT EXISTS (SELECT 1 FROM documents t WHERE t.path = l.dst${isAgent(s) ? ` AND ${visible(s, "t")}` : ""})`;

/** Is this note confidential, by itself or by its area? Only asked about notes this AI may see, so while they are open. */
export const isClosed = (s, d) => !!d.confidential || s.areas.some((a) => a.confidential && a.name === d.area);

/**
 * A document's own search priority, or else the one its area has in the settings, or else its type there or in the type's
 * own file. Empty is normal. It is worked out while searching, so a change in the settings counts at once and no document is
 * read again. `inArea`: the area was asked for by name, so what is said about the area does not count.
 */
export function priority(s, inArea = false) {
  const said = Object.entries(JSON.parse(s.meta.priorities ?? "{}")), value = (v) => (v === "normal" ? "" : v);
  const all = { ...Object.fromEntries((s.types ?? []).filter((t) => t.priority).map((t) => [t.name, t.priority])), ...Object.fromEntries(said.filter(([k]) => !k.startsWith("area "))) };
  const types = Object.entries(all).filter(([, v]) => v !== "normal").map(([type, v]) => ` WHEN '${type}' THEN '${v}'`).join("");
  const areas = inArea ? "" : said.filter(([k]) => k.startsWith("area ")).map(([k, v]) => ` WHEN '${k.slice(5).replaceAll("'", "''")}' THEN '${value(v)}'`).join("");
  const byType = types ? `CASE d.type${types} ELSE '' END` : "''";
  return `CASE d.search_priority WHEN 'normal' THEN ''${types || areas ? ` WHEN '' THEN ${areas ? `CASE d.area${areas} ELSE ${byType} END` : byType}` : ""} ELSE d.search_priority END`;
}

export const columns = (s) => `d.path, d.sha, d.id, d.type, d.title, d.description, d.status, d.area, d.confidential, d.size, d.updated, d.problems, d.locked, d.created, d.copied, d.since, ${priority(s)} AS search_priority, ${OUTDATED} AS outdated`;
/** SQL: a yes to a version that is not the one the document has now. See isApproved in ledger.js. An empty sha waits to be read again. */
const OUTDATED = `CASE WHEN d.type = 'approval' AND d.status = 'given' THEN NOT EXISTS (SELECT 1 FROM facts fd JOIN facts fv ON fv.path = fd.path AND fv.name = 'version'
  JOIN documents t ON t.path = ltrim(fd.value, '/') WHERE fd.path = d.path AND fd.name = 'doc' AND t.sha IN (fv.value, '')) ELSE 0 END`;

/** Find one note by its path, id, title or other name. */
export async function lookup(s, ref) {
  const path = String(ref).trim().replace(/^\/+/, "");
  const { results } = await s.db.prepare(`SELECT ${columns(s)}, ${visible(s)} AS shown, (d.path = ?1 OR d.id = ?1) AS exact FROM documents d
    WHERE d.path = ?1 OR d.id = ?1 OR d.path IN (SELECT path FROM names WHERE key = ?2) LIMIT 10`).bind(path, N.fold(ref)).all();
  const exact = results.filter((r) => r.exact);
  return (exact.length ? exact : results).map((r) => ({ ...r, shown: !!r.shown }));
}

const STOP = new Set(("a about all also am an and any are as at be been but by can could did do does for from get had has have how i if in into is it its "
  + "just me my no not of on or our should so some than that the their them then there these they this to up was we were what when where which who why will with would you your").split(" "));

export function queryWords(q) {
  // With its vowel signs (\p{M}), or a word in Hindi, Tamil or Thai would be looked for as loose letters, which are everywhere.
  // The index does cut there, but it finds the pieces of one word only side by side and in order.
  const all = [...new Set((N.fold(q).match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu) ?? []))].slice(0, 24);
  const kept = all.filter((w) => !STOP.has(w));
  return kept.length ? kept : all;
}

export function filters(s, f) {
  const where = [visible(s)], args = [];
  const is = (sql, v) => { where.push(sql); args.push(v); };
  if (f.type) is("d.type = ?", f.type);
  if (f.area) is("d.area = ?", f.area);
  if (f.status) is("d.status = ?", f.status);
  if (f.search_priority) is(`${priority(s)} = ?`, f.search_priority === "normal" ? "" : f.search_priority);
  if (f.changed_since) is("d.updated >= ?", dayStart(f.changed_since, s.meta.zone));
  if (f.unmoved_since) is("d.since < ?", dayStart(f.unmoved_since, s.meta.zone));
  if (f.locked) where.push("d.locked = 1");
  for (const t of f.tags ?? []) is("d.path IN (SELECT path FROM tags WHERE tag = ?)", t);
  for (const [name, value] of f.fields ?? []) {
    where.push("EXISTS (SELECT 1 FROM facts x WHERE x.path = d.path AND x.name = ? AND instr(char(10) || lower(x.value) || char(10), char(10) || lower(?) || char(10)))");
    args.push(name, value);
  }
  if (f.problems) {
    const own = N.listed(s.areas);
    const areas = own.length ? ` OR (d.area <> '' AND d.area NOT LIKE 'agent-_%' AND d.area NOT IN (${own.map((a) => `'${a.name.replaceAll("'", "''")}'`).join(", ")}))` : "";
    where.push(`(d.problems <> '[]'${areas}${isAgent(s) ? "" : ` OR d.path IN (SELECT l.src FROM links l WHERE l.stated = 1 AND ${nowhere(s)})`})`);
  }
  return { where, args };
}

/** What a search leaves out, unless it is asked for. The working documents of agents are only for those who ask for that area. */
export const ORIGINALS = (f) => (f.type ? "1" : "d.type <> 'original'");
export const EXCLUDED = (s, f) => [f.search_priority ? "1" : `${priority(s, !!f.area)} <> 'excluded'`, f.area || isAgent(s) ? "" : " AND d.area NOT LIKE 'agent-_%'"].join("");

/**
 * How much a place in the results counts. Tried on a real library (December 2026): with 1.5 a main list came first for what
 * it is about and stayed away from the top elsewhere, while with 2 it came second for a question that only shared a word.
 * What is done or dropped stands behind what is still to do.
 */
const past = (d) => d.status === "deprecated" || (d.type === "item" && ["done", "dropped"].includes(d.status)) || (d.type === "event" && ["done", "skipped", "cancelled"].includes(d.status));
export const weight = (d) => (past(d) || d.search_priority === "lower" ? 0.4 : d.search_priority === "higher" ? 1.5 : 1);

/** The best sections for some words, at most two from each note. */
export async function search(s, f) {
  const words = queryWords(f.query);
  const { where, args } = filters(s, f), all = where.join(" AND ");
  where.push(ORIGINALS(f));
  const ask = (joiner) => s.db.prepare(`SELECT ${columns(s)}, s.n, s.heading, bm25(words, 10, 5, 4, 1) AS score,
      snippet(words, 3, '', '', '…', 36) AS snip FROM words JOIN sections s ON s.id = words.rowid JOIN documents d ON d.path = s.path
      WHERE words MATCH ? AND ${where.join(" AND ")} AND ${EXCLUDED(s, f)} ORDER BY score LIMIT 60`)
    .bind(words.map((w) => `"${w}"`).join(joiner), ...args);
  // Whoever gives the exact name means that document, also when it is an original.
  const named = s.db.prepare(`SELECT ${columns(s)} FROM documents d WHERE d.path IN (SELECT path FROM names WHERE key = ?) AND ${all} LIMIT 3`)
    .bind(N.fold(f.query), ...args);
  // A title of only symbols has no words, but it still has an exact name.
  if (!words.length) {
    return f.query?.trim() ? (await named.all()).results.map((r) => ({ ...r, named: true, score: 1000, why: "its name is what was asked for", parts: [] })) : [];
  }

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
  // `unnamed`: as if the name were only a part of the question.
  for (const r of f.unnamed ? [] : exact) add({ ...r, named: true }, "its name is what was asked for", 1000);
  for (const r of every) add({ ...r, every: true }, words.length > 1 ? "has all the words" : "has the word", 100 - r.score);
  for (const r of some) add(r, "has some of the words", -r.score);
  return [...found.values()].sort((a, b) => b.score - a.score).slice(0, f.limit ?? 8);
}

const COUNTED = 20;
/**
 * The originals that match a search which left them out, best first: { titles, n, more }. `every`: only those with all the
 * words, for when other documents have them too. When none do, some of the words are enough.
 */
export async function originals(s, f, { every, skip = [] }) {
  const words = queryWords(f.query);
  if (!words.length) return null;
  const { where, args } = filters(s, f);
  // With no originals at all, as in many libraries, this ends after one row instead of going through every match.
  const { results } = await s.db.prepare(`SELECT d.title FROM words JOIN sections s ON s.id = words.rowid JOIN documents d ON d.path = s.path
    WHERE EXISTS (SELECT 1 FROM documents WHERE path > '_originals/' AND path < '_originals0') AND words MATCH ? AND s.path > '_originals/' AND s.path < '_originals0' AND ${where.join(" AND ")} AND ${EXCLUDED(s, f)} AND d.path NOT IN (SELECT value FROM json_each(?)) GROUP BY d.path ORDER BY min(rank) LIMIT ?`)
    .bind(words.map((w) => `"${w}"`).join(every ? " AND " : " OR "), ...args, JSON.stringify(skip), COUNTED + 1).all();
  return results.length ? { titles: results.slice(0, 3).map((r) => r.title), n: Math.min(results.length, COUNTED), more: results.length > COUNTED } : null;
}

/** Which of these tags no document has that this AI may see. */
export async function unknownTags(s, tags) {
  const { results } = await s.db.prepare(`SELECT DISTINCT t.tag FROM tags t JOIN documents d ON d.path = t.path WHERE t.tag IN (SELECT value FROM json_each(?)) AND ${visible(s)}`).bind(JSON.stringify(tags)).all();
  return tags.filter((t) => !results.some((r) => r.tag === t));
}

/** Notes by their facts alone, newest change first. */
export async function list(s, f, limit, skip = 0) {
  const { where, args } = filters(s, f);
  // Counted on its own: in one statement every document would count as four rows read instead of two.
  const [page, count] = await s.db.batch([
    s.db.prepare(`SELECT ${columns(s)} FROM documents d WHERE ${where.join(" AND ")} ORDER BY ${f.unmoved_since ? "d.since" : "d.updated IS NULL, d.updated DESC"}, d.title, d.path LIMIT ? OFFSET ?`).bind(...args, limit, skip),
    s.db.prepare(`SELECT count(*) AS n FROM documents d WHERE ${where.join(" AND ")}`).bind(...args)]);
  return { notes: page.results, total: page.results.length ? count.results[0].n : 0 };
}

/** What is wrong with a note. The area is looked at now, because the owner can change the areas. */
export function wrongWith(s, d) {
  const out = JSON.parse(d.problems), own = N.listed(s.areas);
  if (d.area && own.length && !N.isWorkArea(d.area) && !own.some((a) => a.name === d.area)) out.push(`area "${d.area}" is not one of the owner's areas`);
  return out;
}

/** How many notes have an area that is no longer one of the owner's areas. `all` counts confidential ones too. */
export async function strayAreas(s, all = false) {
  const own = N.listed(s.areas);
  if (!own.length) return 0;
  return (await s.db.prepare(`SELECT count(*) AS n FROM documents d WHERE d.area <> '' AND d.area NOT LIKE 'agent-_%' AND d.area NOT IN (SELECT value FROM json_each(?))${all ? "" : ` AND ${visible(s)}`}`)
    .bind(JSON.stringify(own.map((a) => a.name))).first()).n;
}

/** How many notes link, in their text rather than their header, to a file that is not a note. Not a problem, but worth a look. */
export async function lostTextLinks(s) {
  return (await s.db.prepare(`SELECT count(DISTINCT l.src) AS n FROM links l JOIN documents d ON d.path = l.src
    WHERE l.stated = 0 AND d.type <> 'approval' AND ${visible(s)} AND ${nowhere(s)}`).first()).n;
}

/** The titles of these files, as far as they are notes this AI may know about. */
export const titlesOf = async (s, paths) => new Map((await s.db.prepare(`SELECT d.path, d.title FROM documents d WHERE d.path IN (SELECT value FROM json_each(?)) AND ${visible(s)}`)
  .bind(JSON.stringify(paths)).all()).results.map((r) => [r.path, r]));

/** Notes that name another note with its address but without a link, and what to write instead. Originals stay word for word. */
export async function bareMentions(s) {
  const { results } = await s.db.prepare(`SELECT d.path, d.title, s.text FROM sections s JOIN documents d ON d.path = s.path
    WHERE (s.text GLOB '*[^]](/*.md*' OR s.text GLOB '*[ *"''_|,;:\`' || char(9, 10) || ']/[a-zA-Z0-9_]*.md*' OR s.text GLOB '/[a-zA-Z0-9_]*.md*') AND d.type <> 'original' AND ${visible(s)} ORDER BY d.path, s.n LIMIT 300`).all();
  const found = results.flatMap((r) => { const written = N.bareLinks(r.text); return [...written.map((to) => ({ ...r, to })), ...N.barePaths(r.text).filter((to) => to !== r.path && !written.includes(to)).map((to) => ({ ...r, to, alone: true }))]; });
  if (!found.length) return [];
  // The title of a confidential document is not offered for a text that may be open to all.
  const [titles, open] = await Promise.all([false, true].map((alone) => { const some = found.filter((f) => !!f.alone === alone); return some.length ? titlesOf(alone ? { ...s, open: false } : s, some.map((f) => f.to)) : new Map(); }));
  // Once for each document, however many of its parts name the same one: an edit that fits two places is refused.
  return [...Map.groupBy(found, (f) => `${f.path} ${f.to}`).values()].flatMap((all) => {
    const [f] = all, to = all.map((x) => (x.alone ? open : titles).get(x.to)).find(Boolean);
    return to ? [{ path: f.path, title: f.title, fix: `${N.asLink(all.map((x) => x.text).join("\n"), to)}${all.length > 1 ? `, in ${all.length} parts of the text` : ""}` }] : [];
  });
}

/**
 * Where links by title lead, from the folded title to one path. A title counts before another name, and a name that fits several
 * documents leads nowhere. Neither does one of a confidential document: the link would put its file name into a text others can read.
 */
export async function byTitle(s, titles) {
  if (!titles.length) return new Map();
  const { results } = await s.db.prepare(`SELECT n.key, n.kind, d.path FROM names n JOIN documents d ON d.path = n.path WHERE n.key IN (SELECT value FROM json_each(?)) AND ${visible(s)} AND ${ordinary(s)}`).bind(JSON.stringify(titles.map(N.fold))).all();
  return new Map([...Map.groupBy(results, (r) => r.key)].flatMap(([key, rows]) => {
    const own = rows.filter((r) => r.kind === "title"), paths = new Set((own.length ? own : rows).map((r) => r.path));
    return paths.size === 1 ? [[key, [...paths][0]]] : [];
  }));
}

/** Other documents this AI may see that hold a link such as [[Garden plan]], which a rename does not change. `skip` are paths. */
export async function wikiLinked(s, title, skip = new Set()) {
  const words = queryWords(title);
  if (!words.length) return [];
  const { results } = await s.db.prepare(`SELECT d.path, d.title, s.text FROM words JOIN sections s ON s.id = words.rowid JOIN documents d ON d.path = s.path
    WHERE words MATCH ? AND ${visible(s)} LIMIT 100`).bind(`"${words.join(" ")}"`).all();
  const link = new RegExp(`\\[\\[\\s*${N.fold(title).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*[\\]|#]`, "i");
  const seen = new Map();
  for (const r of results) if (!skip.has(r.path) && link.test(N.fold(r.text))) seen.set(r.path, r);
  return [...seen.values()];
}

/** Does a confidential note match too? Answers only yes or no, never which. */
export async function hiddenMatch(s, f) {
  if (s.open) return false;
  const words = f.query ? queryWords(f.query) : [];
  // A search with nothing to look for matches nothing, so there is nothing to say about confidential documents.
  if (f.query && !words.length) return false;
  const { where, args } = filters({ ...s, open: true }, f);
  where.push(`NOT ${visible(s)}`);
  if (words.length) where.push(EXCLUDED(s, f));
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
    s.db.prepare(`SELECT ${columns(s)}, l.note, l.stated FROM links l JOIN documents d ON d.path = l.dst WHERE l.src = ? AND ${see} ORDER BY l.stated DESC LIMIT ?`).bind(path, limit),
    s.db.prepare(`SELECT ${columns(s)}, l.note, l.stated FROM links l JOIN documents d ON d.path = l.src WHERE l.dst = ? AND ${see} ORDER BY l.stated DESC LIMIT ?`).bind(path, limit),
    phrases.length
      ? s.db.prepare(`SELECT DISTINCT ${columns(s)} FROM words JOIN sections s ON s.id = words.rowid JOIN documents d ON d.path = s.path
          WHERE words MATCH ? AND d.path <> ? AND ${see} LIMIT ?`).bind(phrases.join(" OR "), path, limit)
      : s.db.prepare("SELECT 1 WHERE 0"),
    // An agent can read the links in the text anyway. Of one in the header it hears nothing, or it would learn that name here.
    s.db.prepare(`SELECT l.dst FROM links l WHERE l.src = ? AND ${nowhere(s)}${isAgent(s) ? " AND l.stated = 0" : ""} LIMIT 20`).bind(path),
  ])).map((r) => r.results);
  const linked = new Set([...out, ...back].map((r) => r.path));
  return { out, back, said: said.filter((r) => !linked.has(r.path)), lost: lost.map((r) => r.dst) };
}

/** Every note that links to this one, hidden ones too: a rename must not break their links. */
export async function linkedFrom(s, path) {
  return (await s.db.prepare(`SELECT d.path, d.title, d.size, d.locked, ${visible(s)} AS shown FROM links l JOIN documents d ON d.path = l.src WHERE l.dst = ? ORDER BY d.path`).bind(path).all()).results;
}

/** Notes next to the best results, for context. */
export async function neighbours(s, paths, limit = 4) {
  if (!paths.length) return [];
  const { results } = await s.db.prepare(`SELECT ${columns(s)}, min(x.src) AS src, min(x.note) AS note, count(*) AS n FROM (
      SELECT dst AS path, src, note FROM links WHERE stated = 1 AND src IN (SELECT value FROM json_each(?1))
      UNION ALL SELECT src, dst, note FROM links WHERE stated = 1 AND dst IN (SELECT value FROM json_each(?1))) x
    JOIN documents d ON d.path = x.path WHERE ${visible(s)} AND d.path NOT IN (SELECT value FROM json_each(?1)) AND d.status <> 'deprecated' AND ${EXCLUDED(s, {})}
    GROUP BY d.path ORDER BY n DESC LIMIT ?2`).bind(JSON.stringify(paths), limit).all();
  return results;
}

/** A letter, a digit or a vowel sign. Not the signs that only change how an emoji looks. */
const IN_WORD = /[\p{L}\p{N}]|(?![\ufe00-\ufe0f\u20e3])\p{M}/u;
/** Names of other notes that appear in some text. Looks up only names whose first word is there. */
export async function mentions(s, text, skip, limit = 5) {
  let folded = N.fold(N.prose(text));
  const words = [...new Set(folded.match(/[\p{L}\p{N}]+/gu) ?? [])].slice(0, 4000);
  if (!words.length) return [];
  const { results } = await s.db.prepare(`SELECT n.key, n.kind, d.path, d.title, d.status FROM names n JOIN documents d ON d.path = n.path
    WHERE n.first IN (SELECT value FROM json_each(?)) AND length(n.key) >= 5 AND ${visible(s)} LIMIT 400`).bind(JSON.stringify(words)).all();
  const out = new Map();
  // The longest names first, and what they stand for is taken out: "Garden plan 2027" does not name the document "Garden plan".
  for (const r of results.toSorted((a, b) => b.key.length - a.key.length || (a.kind === "title" ? -1 : 1))) {
    let at = folded.indexOf(r.key), found = false;
    while (at >= 0) {
      // Inside a longer word it is not the name. The name itself can still come after that.
      if (IN_WORD.test(folded[at - 1] ?? " ") || IN_WORD.test(folded[at + r.key.length] ?? " ")) { at = folded.indexOf(r.key, at + 1); continue; }
      found = true;
      folded = `${folded.slice(0, at)}\n${folded.slice(at + r.key.length)}`;
      at = folded.indexOf(r.key, at);
    }
    if (!found || skip.has(r.path) || out.has(r.path)) continue;
    // Sure enough to link without asking: its own title, which no other document has, and not of something that is out of date.
    // With two words or more that say something, because "The plan" and "To do" are in many sentences that mean something else.
    const says = (r.key.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu) ?? []).filter((w) => !STOP.has(w)).length > 1;
    out.set(r.path, { path: r.path, title: r.title, sure: says && r.kind === "title" && r.status !== "deprecated" && !results.some((o) => o.key === r.key && o.kind === "title" && o.path !== r.path) });
    if (out.size >= limit) break;
  }
  return [...out.values()];
}

/** The size and shape of the whole collection. */
export async function overview(s) {
  const see = visible(s);
  const [all, tags] = (await s.db.batch([
    s.db.prepare(`SELECT d.type, d.area, count(*) AS n FROM documents d WHERE ${see} GROUP BY 1, 2`),
    s.db.prepare(`SELECT t.tag AS k, count(*) AS n FROM tags t JOIN documents d ON d.path = t.path WHERE ${see} GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 40`),
  ])).map((r) => r.results);
  const by = (name) => {
    const sums = new Map();
    for (const r of all) if (r[name]) sums.set(r[name], (sums.get(r[name]) ?? 0) + r.n);
    return [...sums].map(([k, n]) => ({ k, n })).sort((a, b) => b.n - a.n || (a.k < b.k ? -1 : 1));
  };
  return { types: by("type"), areas: by("area"), tags };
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
