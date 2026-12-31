// What 2mem wrote down about documents, such as an open suggestion, an idea for tidying up, a finding or an old name, can be
// about one that became confidential since. So it is judged by the document as it is now, or as it was when it was last
// there, and not only by a mark from the day on which it was written.
import { ordinary } from "./map.js";
import { confidentialNow, fold } from "./note.js";
import { UPKEEP } from "./store.js";

/** What was deleted or renamed through 2mem, see `goneWork` in save.js. */
export const goneList = (meta) => { try { return JSON.parse(meta.gone ?? "[]"); } catch { return []; } };
/** Where its text is now: under its new file name (`to`), or in the document it was put into (`into`). */
export const leadsTo = (g) => g?.to ?? g?.into;

/**
 * For each of these paths: true when the document is confidential, false when it is not, and undefined when 2mem does not
 * know, such as for one that was deleted on GitHub. An old name counts as the document it leads to.
 */
export async function closedOf(s, paths) {
  const gone = new Map(goneList(s.meta).map((g) => [g.path, g])), all = new Set(paths);
  if (!all.size) return new Map();
  for (const p of all) if (leadsTo(gone.get(p))) all.add(leadsTo(gone.get(p)));
  const { results } = await s.db.prepare(`SELECT d.path, NOT ${ordinary(s)} AS closed FROM documents d WHERE d.path IN (SELECT value FROM json_each(?))`).bind(JSON.stringify([...all])).all();
  const there = new Map(results.map((d) => [d.path, !!d.closed]));
  const look = (path, seen = new Set()) => {
    const g = gone.get(path);
    if (there.has(path)) return there.get(path);
    if (!g || seen.has(path)) return undefined;
    if (g.closed || s.areas.some((a) => a.confidential && a.name === g.area)) return true;
    return leadsTo(g) ? look(leadsTo(g), seen.add(path)) : false;
  };
  return new Map([...new Set(paths)].map((p) => [p, look(p)]));
}

const LETTER = /[\p{L}\p{N}]/u, UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
/** A name as it is looked for in a text, where people write it without its accents, or with another apostrophe or hyphen. */
const plainly = (t) => fold(t).normalize("NFKD").replace(/\p{M}/gu, "").replace(/[‘’ʼ]/g, "'").replace(/[\u2010-\u2015\u2212]/g, "-");
/** Can a name begin or end between these two characters? Some languages put no spaces between their words. */
const apart = (a = "", b = "") => !LETTER.test(a) || !LETTER.test(b) || UNSPACED.test(a) || UNSPACED.test(b);
/**
 * For a text that was written down earlier, such as an event: does it name a document that is confidential now, by its title,
 * another name or its path? In doubt it does, such as when the title is an ordinary word. `cut`: the text was cut off, so what
 * it ends with can be the beginning of a name.
 */
export async function namesClosed(s) {
  const gone = goneList(s.meta), known = await closedOf(s, gone.map((g) => g.path));
  const { results } = await s.db.prepare(`SELECT d.path, n.key FROM documents d LEFT JOIN names n ON n.path = d.path WHERE NOT ${ordinary(s)}`).all();
  const all = new Set([...results.flatMap((r) => [r.path, r.key]), ...gone.filter((g) => known.get(g.path)).flatMap((g) => [g.path, g.title])].map((n) => plainly(n ?? "")).filter((n) => n.length > 1 || UNSPACED.test(n)));
  return (text, cut) => {
    const t = plainly(text);
    for (const n of all) {
      for (let at = t.indexOf(n); at >= 0; at = t.indexOf(n, at + 1)) if (apart(t[at - 1], n[0]) && apart(n.at(-1), t[at + n.length])) return true;
      if (cut) for (let k = Math.min(n.length - 1, t.length); k > 2; k--) if (t.endsWith(n.slice(0, k)) && apart(t[t.length - k - 1], n[0])) return true;
    }
    return false;
  };
}

/**
 * For each of these questions and suggestions: { closed, paths }. Closed when it was about something confidential when it was
 * asked, when one of its documents is confidential now or cannot be found, and when it makes or moves one that would be.
 * `args.about` names its documents; without it, `shas` does, which also has those in which only a link changes.
 */
export async function aboutAsks(s, ids) {
  if (!ids.length) return new Map();
  const { results } = await s.db.prepare(`SELECT a.id, a.app, a.strict, coalesce(a.args -> '$.about', (SELECT json_group_array(key) FROM json_each(a.shas))) AS paths,
      (SELECT json_group_array(json_object('area', x.value -> '$.area', 'confidential', x.value -> '$.confidential')) FROM json_each(coalesce(a.args -> '$.docs', a.args -> '$.notes', '[]')) x WHERE x.type = 'object') AS made,
      (SELECT json_group_array(json_object('area', e.value -> '$.value')) FROM json_each(coalesce(a.args -> '$.changes', '[]')) c, json_each(coalesce(c.value -> '$.edits', '[]')) e WHERE e.type = 'object' AND e.value ->> '$.field' = 'area') AS moved
    FROM asks a WHERE a.id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(ids)).all();
  const rows = results.map((r) => ({ ...r, paths: JSON.parse(r.paths), to: [...JSON.parse(r.made), ...JSON.parse(r.moved)] })), known = await closedOf(s, rows.flatMap((r) => r.paths));
  // An idea of 2mem itself is only ever about ordinary documents. One that is gone since makes it out of date, not confidential.
  return new Map(rows.map((r) => [r.id, { paths: r.paths, closed: r.strict === 2 || r.paths.some((p) => (r.app === UPKEEP ? known.get(p) : known.get(p) !== false)) || r.to.some((f) => confidentialNow(s.areas, f)) }]));
}

export const SUGGESTION = /^\s*suggestion:\s*([\w-]{10,40})\s*$/;
/** The numbers of the suggestions that a call answers. None for an ordinary change. */
export const answeredIn = (args) => (Array.isArray(args?.changes) ? args.changes : []).map((c) => SUGGESTION.exec(c?.doc)?.[1]).filter(Boolean);
/** An answer that was set aside, in words for the owner, and the documents it is about. Null for an ordinary change. */
export async function answerInWords(s, args) {
  const ids = answeredIn(args);
  if (!ids.length) return null;
  const about = [...(await aboutAsks(s, ids)).values()], closed = about.some((a) => a.closed);
  const { results } = closed ? { results: [] } : await s.db.prepare("SELECT title FROM asks WHERE id IN (SELECT value FROM json_each(?)) ORDER BY created, id").bind(JSON.stringify(ids)).all();
  return { closed, docs: about.flatMap((a) => a.paths), title: closed ? "Your answer about something confidential" : results.length ? `Your answer to: ${results.map((r) => r.title).join("; ")}`.slice(0, 400) : "Your answer to a suggestion" };
}

/** As much of a session as the two above need, for where there is only the database. */
export async function onlyRules(db) {
  const meta = Object.fromEntries((await db.prepare("SELECT k, v FROM meta WHERE k IN ('areas', 'gone', 'zone')").all()).results.map((r) => [r.k, r.v]));
  return { db, meta, areas: JSON.parse(meta.areas ?? "[]") };
}
