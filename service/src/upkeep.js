// Upkeep: once a week, in small steps while nothing else has to be done, 2mem looks for what could be tidied. It changes no
// document by itself. What it finds is a suggestion for the owner, kept with those of agents, and a "no" counts for good.
// Confidential documents, locked ones, sources, tasks and the working documents of agents are left out completely.
import { docsIn, hasBriefer, withDocs } from "./agents.js";
import { aboutAsks } from "./closed.js";
import * as M from "./map.js";
import { RESEMBLES, closest, compareDescriptions, look, together } from "./meaning.js";
import * as N from "./note.js";
import { chapters, isRefused, keepsApart } from "./reshape.js";
import { UPKEEP, secret, setMeta } from "./store.js";

const OFTEN = { weekly: 7, monthly: 30, off: 0 };
const MOST = 10, EACH = 2; // open suggestions in all, and of one kind: a long list would not be read
const NAMES = 4, VISITS = 30; // names of main documents, and visits that compare documents, each time
const TRIED = 5; // joins and splits that are tried out in one visit
const FEWEST = 20; // documents; with less there is nothing to tidy
const TRIES = 3, DAY = 86_400, KEEP = 30 * DAY;
const BRIEF = 2 * DAY; // so long the weekly list waits for the agent that briefs the owner
const nowS = () => Math.floor(Date.now() / 1000);

export const settingsOf = (meta) => ({ every: "weekly", learn: true, exact: true, ...JSON.parse(meta.upkeep_set ?? "{}") });

export function upkeepIsDue(meta, at = nowS()) {
  const days = OFTEN[settingsOf(meta).every], { run, last } = JSON.parse(meta.upkeep ?? "{}");
  return days > 0 && !!meta.head && meta.public !== "yes" && (!!run || !last || at >= last + days * DAY);
}

const plain = (s, d = "d") => `(${M.visible(s, d)} AND ${d}.locked = 0 AND ${d}.area NOT LIKE 'agent-_%' AND ${d}.type IN (${[...Object.keys(N.TYPES).filter((t) => t !== "original"), ...s.types.filter((t) => !t.ledger).map((t) => t.name)].map((t) => `'${t}'`).join(", ")}))`;
/** Types with states of their own have no "stable" or "deprecated", and may ask for fields that 2mem cannot fill in. */
const common = (s, d = "d") => `(${plain(s, d)} AND ${d}.type IN (${Object.keys(N.TYPES).filter((t) => t !== "original").map((t) => `'${t}'`).join(", ")}))`;
const set = (doc, field, value) => ({ doc: `/${doc}`, edits: [{ op: "set", field, value }] });
const quoted = (titles) => titles.map((t) => `"${t}"`).join(", ");

// --- What was asked, and which document was opened after it ---

/** One search, written down after the answer. Not when an agent asks, and not while confidential documents are open. */
export function searched(s, query, hits, good) {
  if (s.app?.agent || s.open || !settingsOf(s.meta).learn) return;
  const words = M.queryWords(query).sort().join(" ").slice(0, 200);
  if (!words) return;
  return after(s, s.db.prepare("INSERT OR IGNORE INTO asked (id, app, words, query, found, good) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(Date.now(), s.app?.id ?? "", words, query.slice(0, 200), JSON.stringify(hits.slice(0, 10).map((h) => h.path)), good ? 1 : 0));
}

/** The document that was opened from the last search of the same AI, a quarter of an hour ago at most. */
export function opened(s, path) {
  if (s.app?.agent || s.open || !settingsOf(s.meta).learn) return;
  return after(s, s.db.prepare(`UPDATE asked SET opened = ?1 WHERE id = (SELECT id FROM asked WHERE id > ?2 AND app = ?3 ORDER BY id DESC LIMIT 1) AND opened = ''
    AND EXISTS (SELECT 1 FROM json_each(found) WHERE value = ?1)`).bind(path, Date.now() - 900_000, s.app?.id ?? ""));
}

const after = (s, statement) => {
  const work = statement.run().catch((e) => console.warn("search not written down", String(e?.message ?? e)));
  if (s.later) s.later(work); else return work;
};
/** Kept for 30 days, and gone at once when the owner switches it off. */
export const forgetAsked = (db, meta) => db.prepare("DELETE FROM asked WHERE id < ?").bind(settingsOf(meta).learn ? (nowS() * 1000) - KEEP * 1000 : Number.MAX_SAFE_INTEGER);

// --- The steps ---

/** Is a main document found first? Asked without the rule that an exact name always leads, as in a question with more words. */
async function mainDocuments(s, run, state) {
  if (!run.list) {
    const { results } = await s.db.prepare(`SELECT d.path, d.title, a.value AS name FROM documents d, json_each((SELECT json_group_array(n.key) FROM names n WHERE n.path = d.path)) a
      WHERE d.search_priority = 'higher' AND ${plain(s)} ORDER BY d.path, a.value`).all();
    // A search reads more than anything else here, so a few names each time, and the next ones the time after.
    const from = results.length ? (state.main ?? 0) % results.length : 0;
    state.main = from + NAMES;
    run.list = [...results.slice(from), ...results.slice(0, from)].slice(0, NAMES).map((r) => [r.path, r.title, r.name]);
  }
  const next = run.list[run.n];
  if (!next) return {};
  const [path, title, name] = next, f = { query: name, limit: 20, unnamed: true };
  const [first] = together(await M.search(s, f), (await closest(s, f)).found, 1);
  const other = first && first.path !== path && await s.db.prepare(`SELECT d.path, d.title FROM documents d WHERE d.path = ? AND d.search_priority <> 'higher' AND ${plain(s)}`).bind(first.path).first();
  return { more: run.n + 1 < run.list.length, ideas: other ? [{ kind: "main", key: `${path} ${other.path}`, docs: [other.path], title: `Give "${other.title}" a lower search priority`,
    detail: `When you ask for "${name}", 2mem finds "${other.title}" before "${title}", which is one of your main documents. With a lower priority it is still found, after the rest.`, changes: [set(other.path, "search_priority", "lower")] }] : [] };
}

/** What the searches of the last 30 days say: names that are missing, questions without an answer, documents that only get in the way. */
async function fromSearches(s, run, state, { no }) {
  const { results: asked } = await s.db.prepare("SELECT words, query, found, good, opened FROM asked WHERE id > ? ORDER BY id DESC LIMIT 3000").bind((nowS() - KEEP) * 1000).all();
  if (!asked.length) return {};
  const same = [...Map.groupBy(asked, (r) => r.words)], seen = new Map(), read = new Map();
  for (const r of asked) {
    for (const p of JSON.parse(r.found)) seen.set(p, (seen.get(p) ?? 0) + 1);
    if (r.opened) read.set(r.opened, (read.get(r.opened) ?? 0) + 1);
  }
  const wish = same.flatMap(([, all]) => [...Map.groupBy(all.filter((r) => r.opened && JSON.parse(r.found).indexOf(r.opened) >= 2), (r) => r.opened)].filter(([, l]) => l.length >= 3).map(([path, l]) => ({ path, n: l.length, name: N.cleanTitle(l[0].query) })))
    .filter((w) => w.name.length <= 60);
  // Whether a document is of use can only be told once documents are opened at all.
  const unused = read.size && asked.filter((r) => r.opened).length >= 20 ? [...seen].filter(([p, n]) => n >= 15 && !read.has(p)) : [];
  const paths = [...new Set([...wish.map((w) => w.path), ...seen.keys()])];
  const [docs, names] = (await s.db.batch([
    s.db.prepare(`SELECT d.path, d.title, d.status, d.search_priority AS priority, d.type FROM documents d WHERE d.path IN (SELECT value FROM json_each(?)) AND ${plain(s)}`).bind(JSON.stringify(paths)),
    s.db.prepare("SELECT key FROM names WHERE key IN (SELECT value FROM json_each(?))").bind(JSON.stringify(wish.map((w) => N.fold(w.name)))),
  ])).map((r) => r.results);
  const doc = new Map(docs.map((d) => [d.path, d])), taken = new Set(names.map((r) => r.key));
  const old = [...seen].filter(([p, n]) => n >= 5 && !read.has(p) && doc.get(p)?.status === "deprecated" && !doc.get(p).priority && !no("old").includes(p)).map(([p]) => doc.get(p)).slice(0, 10);
  return { ideas: [
    ...wish.filter((w) => doc.has(w.path) && !taken.has(N.fold(w.name))).sort((a, b) => b.n - a.n).map((w) => ({ kind: "name", key: `${w.path} ${N.fold(w.name)}`, docs: [w.path], title: `Also call "${doc.get(w.path).title}" "${w.name}"`,
      detail: `You searched for "${w.name}" ${w.n} times and opened this document each time, but it was not among the first results. With this as another name it comes first.`, changes: [{ doc: `/${w.path}`, edits: [{ op: "add", field: "aliases", value: w.name }] }] })),
    ...same.filter(([, all]) => all.length >= 3 && all.every((r) => !r.good && !r.opened)).sort((a, b) => b[1].length - a[1].length).map(([words, all]) => ({ kind: "missing", key: words, docs: [], title: `Save an answer to "${N.cleanTitle(all[0].query)}"`,
      detail: `You asked for this ${all.length} times in the last 30 days, and no document fits it well. Tell your AI the answer, and ask it to save it.` })),
    ...(old.length ? [{ kind: "old", key: old.map((d) => d.path).join(" "), docs: old.map((d) => d.path), title: `Leave ${old.length === 1 ? "an old document" : `${old.length} old documents`} out of searches: ${quoted(old.map((d) => d.title))}`,
      detail: "They are marked as deprecated, still turn up in searches, and nobody opened them in the last 30 days. You can always get to them by name.", changes: old.map((d) => set(d.path, "search_priority", "excluded")) }] : []),
    ...unused.map(([p, n]) => ({ d: doc.get(p), n })).filter(({ d }) => d && d.status !== "deprecated" && !d.priority).sort((a, b) => b.n - a.n).map(({ d, n }) => ({ kind: "unused", key: d.path, docs: [d.path], title: `Give "${d.title}" a lower search priority`,
      detail: `It was among the results of ${n} searches in the last 30 days, and was never opened. With a lower priority it is still found, after the rest.`, changes: [set(d.path, "search_priority", "lower")] })),
  ] };
}

/** What the database can tell without comparing meanings: tags, drafts, what was replaced, and what is very long. */
async function fromLists(s, run, state, { no }) {
  const long = new Date(Date.now() - 60 * DAY * 1000).toISOString();
  const [tags, drafts, replaced, large] = (await s.db.batch([
    s.db.prepare(`SELECT t.tag, count(*) AS n, CASE WHEN count(*) <= 10 THEN json_group_array(t.path) END AS paths FROM tags t JOIN documents d ON d.path = t.path WHERE ${plain(s)} GROUP BY t.tag ORDER BY n DESC, t.tag`),
    s.db.prepare(`SELECT d.path, d.title FROM documents d WHERE d.status = 'draft' AND d.updated < ?1 AND d.path NOT IN (SELECT value FROM json_each(?2)) AND ${common(s)} ORDER BY d.updated, d.path LIMIT 20`).bind(long, JSON.stringify(no("draft"))),
    s.db.prepare(`SELECT d.path, d.title, t.title AS by FROM documents d JOIN links l ON l.src = d.path AND l.note = 'replaced by this' JOIN documents t ON t.path = l.dst WHERE d.status <> 'deprecated' AND ${common(s)} AND ${M.visible(s, "t")} ORDER BY d.path LIMIT 10`),
    s.db.prepare(`SELECT d.path, d.title, d.size FROM documents d WHERE d.size > 40000 AND ${common(s)} ORDER BY d.size DESC, d.path LIMIT 5`),
  ])).map((r) => r.results);
  const ideas = [];
  for (const [i, t] of tags.entries()) {
    // The one that fewer documents use gives way. A tag on many documents is a word the owner chose.
    const near = t.paths && N.similarTag(t.tag, tags.slice(0, i).map((x) => x.tag));
    const docs = near ? JSON.parse(t.paths) : [];
    if (near) ideas.push({ kind: "tag", key: [near, t.tag].join(" "), docs, title: `Use one tag, "${near}", instead of also "${t.tag}"`, detail: `They are nearly the same word. "${t.tag}" is on ${docs.length} document${docs.length > 1 ? "s" : ""}.`,
      changes: docs.map((p) => ({ doc: `/${p}`, edits: [{ op: "remove", field: "tags", value: t.tag }, { op: "add", field: "tags", value: near }] })) });
  }
  for (const d of replaced) ideas.push({ kind: "replaced", key: d.path, docs: [d.path], title: `Mark "${d.title}" as deprecated`, detail: `It says that "${d.by}" has replaced it, but it still counts as current.`, changes: [set(d.path, "status", "deprecated")] });
  for (let i = 0; i < drafts.length; i += 10) {
    const some = drafts.slice(i, i + 10);
    ideas.push({ kind: "draft", key: some.map((d) => d.path).join(" "), docs: some.map((d) => d.path), title: `Mark ${some.length === 1 ? "an old draft" : `${some.length} old drafts`} as stable: ${quoted(some.map((d) => d.title))}`,
      detail: 'They have been drafts for more than 60 days without a change. "Stable" tells your AIs that they can rely on them. Say no if they are not right yet.', changes: some.map((d) => set(d.path, "status", "stable")) });
  }
  for (const d of large) {
    const { results } = await s.db.prepare("SELECT text FROM sections WHERE path = ? ORDER BY n").bind(d.path).all();
    const own = chapters(results.map((r) => r.text).join(""));
    if (own.length) ideas.push({ kind: "split", key: d.path, docs: [d.path], title: `Split "${d.title}" into ${own.length + 1} documents`, strict: 1, args: { doc: d.path },
      detail: `It is very long (${d.size} characters), so your AIs can only read it in parts. Each of these would get a document of its own, with a link in its place. No text is lost.\n\n${own.map((c) => `- ${c.heading}`).join("\n")}` });
  }
  return { ideas };
}

/** Documents that nothing is linked with: what are they closest to? What it finds goes to the possible links. */
async function alone(s, run, state) {
  const d = s.ai && run.n < 10 && await s.db.prepare(`SELECT d.path, d.title, d.description FROM documents d WHERE d.path > ? AND d.status <> 'deprecated' AND ${plain(s)}
    AND NOT EXISTS (SELECT 1 FROM links WHERE src = d.path) AND NOT EXISTS (SELECT 1 FROM links WHERE dst = d.path)
    AND NOT EXISTS (SELECT 1 FROM possible WHERE src = d.path) AND d.path NOT IN (SELECT dst FROM possible) ORDER BY d.path LIMIT 1`).bind(state.alone ?? "").first();
  if (!d) { if (s.ai && run.n < 10) state.alone = ""; return {}; }
  state.alone = d.path;
  const { found } = await closest(s, { query: `${d.title}. ${d.description}` }, { limit: 4, floor: RESEMBLES });
  const near = found.filter((x) => x.path !== d.path && x.status !== "deprecated").slice(0, 2);
  if (near.length) await s.db.prepare("INSERT OR IGNORE INTO possible (src, dst, why) SELECT ?1, value, 'resembles' FROM json_each(?2)").bind(d.path, JSON.stringify(near.map((x) => x.path))).run();
  return { more: true };
}

// How alike two documents have to be, by the rough copy of how they begin. Tried with the real model on 33 made-up documents
// (December 2026): two about the same thing 0.78 and more, related ones 0.37 to 0.63, all others 0.53 at most.
const DOUBLE = 0.72, RELATED = 0.55, SHARED = 0.4; // SHARED: how many of their words two that say the same have in common
const SMALL = 1500, TOGETHER = 8000; // characters
const JOINED = ["concept", "reference", "procedure", "analysis"]; // a record or a profile is about one event or person, and stays by itself
const wordsOf = (t) => new Set(N.fold(t).match(/[\p{L}\p{N}]+/gu) ?? []);

/** Compare documents with the others in their area: near doubles, small ones that belong together, and descriptions that do not fit. */
async function alike(s, run, state, { room }) {
  if (!s.ai || run.n >= VISITS || !["double", "join", "about"].some((k) => room(k) > 0)) return {};
  const skip = run.skip ?? []; // looked at in this run already, and no room for what was found
  const first = await s.db.prepare(`SELECT d.area FROM meanings m JOIN documents d ON d.path = m.path WHERE m.compared <> m.sha AND m.rough IS NOT NULL AND d.status <> 'deprecated' AND ${plain(s)}
    AND m.path NOT IN (SELECT value FROM json_each(?)) LIMIT 1`).bind(JSON.stringify(skip)).first();
  if (!first) return {};
  // The first piece of a document holds its title, its description and how it begins: 64 bytes, in the first 88 characters.
  const { results: all } = await s.db.prepare(`SELECT d.path, d.title, d.description, d.type, d.status, d.size, d.sha, d.search_priority AS priority, substr(m.rough, 1, 88) AS rough, m.compared <> m.sha AS todo FROM documents d JOIN meanings m ON m.path = d.path
    WHERE d.area = ? AND m.rough IS NOT NULL AND d.status <> 'deprecated' AND ${plain(s)} ORDER BY d.path`).bind(first.area).all();
  // Fewer at a time in a large area, for the computing time.
  const some = all.filter((d) => d.todo && !skip.includes(d.path)).slice(0, Math.min(20, Math.max(5, Math.floor(8000 / all.length)))), near = look(all.map((d) => d.rough), some.map((d) => all.indexOf(d)));
  const known = new Set(Object.keys(N.TYPES));
  const head = s.meta.head ?? await s.gh.head();
  // All at the same time, so that what they need to read is one visit, and not one for each document.
  const ideas = (await Promise.all(some.map(async (d, i) => {
    const others = [];
    near[i].forEach((n, j) => { if (n >= RELATED && all[j] !== d) others.push({ ...all[j], alike: n }); });
    others.sort((a, b) => b.alike - a.alike);
    const twin = others[0]?.alike >= DOUBLE && Math.min(others[0].size, d.size) > Math.max(others[0].size, d.size) / 2 ? others[0] : null;
    // Two records can follow one pattern, such as a check-up in March and one in April, and still be about two things.
    if (twin && known.has(d.type) && known.has(twin.type) && d.type !== "record" && await nearlyTheSame(s, d.path, twin.path)) {
      const [a, b] = [d, twin].sort((x, y) => (x.path < y.path ? -1 : 1));
      return { kind: "double", key: `${a.path} ${b.path}`, docs: [a.path, b.path], title: `"${a.title}" and "${b.title}" say nearly the same`, detail: "Ask your AI to compare them, to put what is only in one into the other, and to delete the one you do not need." };
    }
    if (!JOINED.includes(d.type) || d.size > SMALL || d.priority || d.status === "draft") return null;
    let group = [d];
    for (const o of others) {
      if (group.length === 6) break;
      if (o.type === d.type && o.size <= SMALL && !o.priority && o.status !== "draft" && group.reduce((n, g) => n + g.size, o.size) <= TOGETHER) group.push(o);
    }
    if (group.length < 3) return null;
    // What a header says about where a text comes from is not in 2mem's own copy, so the few that would be joined are read.
    const heads = await s.gh.files(head, group.map((g) => g.path));
    group = group.filter((g, k) => heads[k] && !keepsApart(N.parse(g.path, heads[k].text)));
    if (group.length < 3) return null;
    // The longest one takes in the others, and keeps its name.
    const [into, ...rest] = group.toSorted((a, b) => b.size - a.size || (a.path < b.path ? -1 : 1)), docs = group.map((g) => g.path).sort();
    return { kind: "join", key: docs.join(" "), docs, strict: 1, args: { into: into.path, docs: rest.map((g) => g.path) }, title: `Put ${group.length} short documents together in "${into.title}"`,
      detail: `They are short and about related things: ${quoted(group.map((g) => g.title))}.\n\nEach would become a section of "${into.title}", word for word. The old titles still find it, and links lead to it. The separate files go away, and stay in the history.` };
  }))).filter(Boolean);
  const about = room("about") > 0 ? await compareDescriptions(s, some) : [];
  for (const d of about) ideas.push({ kind: "about", key: `${d.path} ${N.fold(d.description).slice(0, 80)}`, docs: [d.path], title: `Write a new description for "${d.title}"`, detail: `It says "${d.description}", and that no longer fits the text well, so searches can miss it. Ask your AI to read the document and to describe it again.` });
  return { more: true, ideas, compared: some.map((d) => d.path) };
}

async function nearlyTheSame(s, a, b) {
  const [x, y] = (await Promise.all([a, b].map((p) => s.db.prepare("SELECT text FROM sections WHERE path = ? ORDER BY n").bind(p).all()))).map((r) => wordsOf(r.results.map((p) => p.text).join(" ").slice(0, 20_000)));
  return x.size > 10 && x.intersection(y).size / x.union(y).size >= SHARED;
}

const STEPS = [mainDocuments, fromSearches, fromLists, alone, alike];

/** One visit of the work in the background. */
export async function upkeep(s) {
  const { db } = s, state = JSON.parse(s.meta.upkeep ?? "{}"), begin = !state.run, run = state.run ??= { step: 0, n: 0, tries: 0 };
  const write = () => setMeta(db, "upkeep", state);
  if (begin && (await db.prepare("SELECT count(*) AS n FROM documents").first()).n < FEWEST) return setMeta(db, "upkeep", { ...state, run: undefined, last: nowS() }).run();
  // Cut off here again and again? Then this step is left out this time.
  if (++run.tries > TRIES) Object.assign(run, { step: run.step + 1, n: 0, tries: 1, list: undefined });
  if (run.step < STEPS.length) await write().run();
  const [mine, now] = (await db.batch([db.prepare("SELECT id, kind, print, title, args, shas, state FROM asks WHERE app = ? AND state IN ('suggested', 'accepted', 'declined', 'done')").bind(UPKEEP),
    db.prepare(`SELECT d.path, d.sha FROM documents d WHERE d.path IN (SELECT x.key FROM asks a, json_each(a.shas) x WHERE a.app = ? AND a.state = 'suggested') AND ${M.ordinary(s)}`).bind(UPKEEP)])).map((r) => r.results);
  // A suggestion is about the documents as they were. When one of them changed, it is looked at again. One about a document
  // that is confidential now goes for good.
  const sha = new Map(now.map((d) => [d.path, d.sha])), past = mine.filter((a) => a.state === "suggested" && Object.entries(JSON.parse(a.shas)).some(([p, v]) => sha.get(p) !== v)).map((a) => a.id);
  const open = mine.filter((a) => ["suggested", "accepted"].includes(a.state) && !past.includes(a.id) && !a.print.startsWith("link ")), refused = JSON.parse(s.meta.upkeep_no ?? "[]"), known = new Set([...refused, ...mine.filter((a) => !past.includes(a.id)).map((a) => a.print)]);
  const room = (kind) => (open.length >= MOST ? 0 : EACH - open.filter((a) => a.print.startsWith(`${kind} `)).length);
  // A "no" to several at once is about each of them.
  const no = (kind) => [...mine.filter((a) => a.state === "declined" && a.print.startsWith(`${kind} `)).flatMap((a) => Object.keys(JSON.parse(a.shas))), ...refused.filter((p) => p.startsWith(`${kind} `)).flatMap(pathsIn)];
  const drop = past.length ? [db.prepare("DELETE FROM asks WHERE id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(past))] : [];
  if (run.step >= STEPS.length) return db.batch([...drop, setMeta(db, "upkeep", { ...state, run: undefined, last: nowS() }), ...(run.made ? [setMeta(db, "tidy", String(nowS()))] : [])]);

  const { ideas = [], more, compared = [] } = await STEPS[run.step](s, run, state, { room, no });
  const fresh = [], left = new Set();
  let tried = 0;
  for (const idea of ideas) {
    const print = `${idea.kind} ${idea.key}`;
    if (known.has(print) || saidNo(mine, refused, idea)) continue;
    // To see whether it can be done, all its documents are read, so only a few of those each time.
    if (room(idea.kind) <= 0 || (idea.args && ++tried > TRIED)) { for (const p of idea.docs) left.add(p); continue; }
    known.add(print);
    if (idea.args && await isRefused(s, idea.kind, idea.args)) continue;
    open.push({ print }); fresh.push({ ...idea, print });
  }
  const docs = [...new Set(fresh.flatMap((i) => i.docs))];
  const shas = new Map((docs.length ? (await db.prepare("SELECT path, sha FROM documents WHERE path IN (SELECT value FROM json_each(?))").bind(JSON.stringify(docs)).all()).results : []).map((d) => [d.path, d.sha]));
  run.made = (run.made ?? 0) + fresh.length; run.tries = 0;
  if (more) run.n++; else Object.assign(run, { step: run.step + 1, n: 0, list: undefined });
  const later = compared.filter((p) => left.has(p));
  if (later.length) run.skip = [...run.skip ?? [], ...later];
  await db.batch([...drop, ...fresh.map((i) => db.prepare("INSERT INTO asks (id, app, kind, print, title, detail, args, shas, state, result, created, strict) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'suggested', '', ?, ?)")
    .bind(secret(16), UPKEEP, i.args ? i.kind : i.changes ? "update_doc" : "advice", i.print, N.cleanTitle(i.title).slice(0, 300), `${i.detail}${i.changes?.length > 1 ? ` The documents: ${i.changes.map((c) => c.doc).join(", ")}.` : ""}`, JSON.stringify(i.args ?? (i.changes ? { reason: "Suggested by 2mem", changes: i.changes } : {})), JSON.stringify(Object.fromEntries(i.docs.map((p) => [p, shas.get(p) ?? ""]))), nowS(), i.strict ?? 0)),
  // What found no room is compared again next time.
  ...(compared.length ? [db.prepare("UPDATE meanings SET compared = sha WHERE path IN (SELECT value FROM json_each(?))").bind(JSON.stringify(compared.filter((p) => !left.has(p))))] : []),
  write()]);
}

/** The documents that a print names, for the kinds that are about nothing but a list of them. */
const pathsIn = (print) => print.slice(print.indexOf(" ") + 1).split(/(?<=\.md) /);
/** Said no to putting these together? Then not with one more or one less either. `refused`: see `rememberNo` in store.js. */
const saidNo = (mine, refused, idea) => idea.kind === "join" && [...mine.filter((a) => a.state === "declined" && a.kind === "join").map((a) => Object.keys(JSON.parse(a.shas))), ...refused.filter((p) => p.startsWith("join ")).map(pathsIn)]
  .some((docs) => idea.docs.filter((p) => docs.includes(p)).length >= 2);

// --- For the owner ---

export const openIdeas = async (db) => (await db.prepare("SELECT id, kind, title, detail, strict, created, shas, '2mem' AS name FROM asks WHERE app = ? AND state = 'suggested' ORDER BY strict, kind = 'advice', created, id").bind(UPKEEP).all()).results;
/** The same for an AI: without those about a document that became confidential since, which the next run takes away. */
export async function ideasFor(s) {
  const all = await openIdeas(s.db), about = s.open ? null : await aboutAsks(s, all.map((a) => a.id));
  return about ? all.filter((a) => !about.get(a.id)?.closed) : all;
}

/** An agent that writes the owner a brief has the weekly list now. */
export const passedOn = async (s) => { if (s.meta.tidy) await s.db.prepare("DELETE FROM meta WHERE k = 'tidy'").run(); };

/** The weekly list, said once: in the brief of an agent when there is one, or else in the next chat. */
export async function tidyNews(s) {
  if (!s.meta.tidy) return "";
  // An agent that never comes for it must not keep it from the owner.
  if (nowS() - Number(s.meta.tidy) < BRIEF && await hasBriefer(s)) return "";
  const { meta } = await s.db.prepare("DELETE FROM meta WHERE k = 'tidy'").run();
  delete s.meta.tidy;
  const list = meta.changes ? await ideasFor(s) : [];
  if (!list.length) return "";
  return [`Tell the person, after you have answered them: 2mem has ${list.length === 1 ? "a suggestion" : `${list.length} suggestions`} for tidying up. Nothing has been changed.`, ...(await withDocs(s, list.slice(0, 5))).map((a) => `- ${a.title}${docsIn(s, a)}`),
    `${list.length > 5 ? "All of them are" : "They are also"} on their 2mem page (${s.origin}/suggestions), and in find_docs with type suggestion. They can say yes or no to each, or leave it.`].join("\n");
}
