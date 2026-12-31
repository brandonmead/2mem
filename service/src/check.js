// Finding problems right away: a comparison after every update, saves that never arrived, and telling the owner about
// both, in the next answer of any AI and on their own page, until they have seen it.
import { usedUp } from "./limit.js";
import { checkConnections } from "./agents.js";
import { aboutAsks, answeredIn, closedOf } from "./closed.js";
import { ASIDE, forget, noteUnusable, ordinary } from "./map.js";
import { OFTEN, confidentialNow, isNotePath } from "./note.js";
import pkg from "../package.json" with { type: "json" };
import { addNews, refreshBaseline, setMeta, setUpgrade, sha256 } from "./store.js";
import { localTime } from "./time.js";

const now = () => Math.floor(Date.now() / 1000);
const FEW = 10; // named one by one; the rest is counted
const MOST = 50; // findings kept at once
const AGAIN = 3600; // an AI hears the same findings at most once an hour
const TRIES = 3;
/** A try that stopped only because the daily allowance ran out does not count: put the count back, when writing still works. */
const notCounted = (work, back) => work.catch(async (e) => { if (usedUp(e)) await back.run().catch(() => {}); throw e; });
const PATIENCE = 43_200; // half a day for the rest of a long text to arrive

/**
 * Keep findings until the owner has seen them: [{ key, text, closed }]. The text of a closed one is about a confidential
 * document. What the owner has seen already is not brought up again. `whole` names the kinds, the first word of a key, of
 * which these are all there are now: others of that kind have been put right, so they go, and count as new if they return.
 * `right(key)` says the same of single ones. One that is open already gets the text and the `closed` of now, and is not new.
 * `docs` are the paths it is about, when its key does not say so.
 */
export const keep = (db, items, whole = [], right = () => false) => rewrite(db, (got) => {
  const here = new Map(items.map((i) => [i.key, i])), stays = (key) => here.has(key) || !(whole.includes(key.split(" ")[0]) || right(key));
  const old = got.findings ?? { items: [], told: 0 }, left = old.items.filter((i) => stays(i.key)).map((i) => here.get(i.key) ?? i);
  const seen = (got.seen ?? []).filter(stays), have = new Set([...seen, ...left.map((i) => i.key)]);
  const fresh = items.filter((i) => !have.has(i.key)), all = [...left, ...fresh].slice(-MOST);
  return { ...(fresh.length || JSON.stringify(left) !== JSON.stringify(old.items) ? { findings: all.length ? { items: all, told: fresh.length ? 0 : old.told } : null } : {}),
    ...(seen.length < (got.seen ?? []).length ? { seen } : {}) };
});

/** The owner pressed "I have seen this" on a page that showed these. */
export const markSeen = (db, keys) => rewrite(db, (got) => {
  const done = new Set(keys), items = (got.findings?.items ?? []).filter((i) => !done.has(i.key));
  return { ...(got.findings ? { findings: items.length ? { ...got.findings, items } : null } : {}), seen: [...new Set([...(got.seen ?? []), ...done])].slice(-200) };
});

const TURNS = 4;
/**
 * Change both lists. Something else can write to them between the reading and the writing, so each is written only when it
 * is still what was read; otherwise all of it is done again on what is there now.
 */
async function rewrite(db, change) {
  for (let turn = 1; turn <= TURNS; turn++) {
    const { results } = await db.prepare("SELECT k, v FROM meta WHERE k IN ('findings', 'seen')").all();
    const was = Object.fromEntries(results.map((r) => [r.k, r.v])), next = change(Object.fromEntries(results.map((r) => [r.k, JSON.parse(r.v)])));
    const work = Object.entries(next).filter(([k, v]) => v || was[k]).map(([k, v]) => (!was[k] ? db.prepare("INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT (k) DO NOTHING").bind(k, JSON.stringify(v))
      : v ? db.prepare("UPDATE meta SET v = ?3 WHERE k = ?1 AND v = ?2").bind(k, was[k], JSON.stringify(v)) : db.prepare("DELETE FROM meta WHERE k = ? AND v = ?").bind(k, was[k])));
    if (!work.length || (await db.batch(work)).every((r) => r.meta.changes)) return;
  }
  console.warn("a finding was not written down, because others were being written all the time");
}

/** An older version that answers in turns with this one, or was put back for a while, leaves messages about an update to itself. Those would confuse. */
const aboutThis = (text) => text.replace(/2mem was updated (?:from \S+ )?to (\S+)\. .*?(?=2mem was updated |The (?:change|\d+ changes) that waited |$)/gs, (all, to) => (to === pkg.version ? all : "")).trim();

/** Which of these are about something confidential now? One can have been written down before its document became confidential. */
async function lookAgain(s, items) {
  const pathsOf = (i) => i.docs ?? [/^(?:lost \d+|aside|id|title|unfinished) (.+)$/s.exec(i.key)?.[1]].filter(Boolean), askOf = (i) => /^(?:suggestion|answer|question) (\S+)/.exec(i.key)?.[1];
  const known = await closedOf(s, items.flatMap(pathsOf)), about = await aboutAsks(s, items.map(askOf).filter(Boolean));
  return items.map((i) => ({ ...i, closed: i.closed || pathsOf(i).some((p) => known.get(p)) || !!about.get(askOf(i))?.closed }));
}

/** The message about a question that waits for a yes. It goes when the question has been answered, or is too old: see `answerAsk` and `sweep`. */
export const questionKey = (id) => `question ${id}`;

/** For a save that an AI sent. One that was cut off got no answer, so this is the only place where the AI can learn its mark. */
const markOf = (key) => { const call = /^save ([0-9a-f]{8})[0-9a-f]{56} /.exec(key)?.[1]; return call ? ` (For you, not for the person: whoever does it again ends the reason with [again ${call}], and this message goes away.)` : ""; };

/** What the next answer of a tool starts with: how an update went, once, and what the owner has not seen yet. */
export async function findings(s) {
  const out = [];
  if (s.meta.news) {
    const { meta } = await s.db.prepare("DELETE FROM meta WHERE k = 'news' AND v = ?").bind(s.meta.news).run();
    const news = aboutThis(s.meta.news);
    if (meta.changes && news) out.push(`Tell the person: ${news}`);
    delete s.meta.news;
  }
  const f = s.meta.findings && JSON.parse(s.meta.findings), items = (f?.items ?? []).filter((i) => aboutThis(i.text));
  if (items.length && f.told < now() - AGAIN) {
    const { meta } = await s.db.prepare("UPDATE meta SET v = ?2 WHERE k = 'findings' AND v = ?1").bind(s.meta.findings, JSON.stringify({ ...f, told: now() })).run();
    const open = s.open || !meta.changes ? items : (await lookAgain(s, items)).filter((i) => !i.closed);
    if (meta.changes && !open.length) out.push(`Tell the person now: There is something about a confidential document on their 2mem page: ${s.origin}`);
    else if (meta.changes) out.push(["Tell the person now: 2mem found something that needs their attention.", ...open.slice(0, FEW).map((i) => `- ${i.text}${markOf(i.key)}`),
      `${open.length > FEW || open.length < items.length ? "Everything is listed" : "This is also listed"} on their own 2mem page, where they can press "I have seen this": ${s.origin}`].join("\n"));
  }
  return out.join("\n\n");
}

// --- Saves that never arrived ---

/**
 * Written down at the moment a save goes to GitHub, and taken away when it has arrived. What is left over was cut off
 * halfway, by Cloudflare or by GitHub being away. Never in the way of the save itself.
 */
export async function noteSave(s, title, files, at) {
  const closed = files.some((w) => !w.note || confidentialNow(s.areas, w.note.fields));
  s.noted = true;
  try {
    await s.db.prepare("INSERT INTO saves (print, app, title, paths, closed, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (print) DO UPDATE SET title = excluded.title, paths = excluded.paths, closed = excluded.closed, at = excluded.at")
      .bind(s.print, s.app?.name ?? "", title, JSON.stringify(files.map((w) => w.path)), closed ? 1 : 0, at).run();
  } catch (e) { console.warn("save not written down", String(e?.message ?? e)); }
}
/** It is certain what became of the save, and it has been told. */
export const saveSettled = (db, print) => db.prepare("DELETE FROM saves WHERE print = ?").bind(print);

/**
 * The line in the message of a save by which 2mem recognizes it for certain. It is made from the call and says nothing about
 * the text. The moment is part of it, because the same call can be made again later, and that is another save.
 */
export const callLine = async (print, at) => `Call ${(await sha256(print)).slice(0, 12)} ${at}`;
export const isCallLine = (line) => /^Call [0-9a-f]{12} \d+$/.test(line);

/**
 * Did this call arrive? The one place that answers it, by a line in the history that only this save has. True or false, or
 * null when that cannot be found out now. `since` is in seconds; the clocks of Cloudflare and GitHub may differ a little.
 */
export const didArrive = (s, line, since) => s.gh.hasSaved(line, since - 600).catch((e) => { console.warn("not known whether it arrived", String(e?.message ?? e)); return null; });

/**
 * An AI that does a lost save again has mostly read the document once more and words its change differently, so to 2mem it
 * is another call. That it is the same change only the AI can say: several of its sessions can be at work in one document.
 * So it gets a mark, made from the lost call, and puts that in its reason. Without it the message stays, and nothing is hidden.
 */
const MARK = /\s*\[again((?: [0-9a-f]{8}){1,9})\]/gi;
export const againIn = (args) => (typeof args?.reason === "string" ? [...args.reason.matchAll(MARK)].flatMap((m) => m[1].trim().toLowerCase().split(" ")).slice(0, 9) : []);
export const withoutMark = (reason) => String(reason ?? "").replace(MARK, "");
/** With the marks of the tries before it, or the message about those would stay when the third one works. */
export const doAgain = (s) => (s?.call ? `When you do it again in other words, end the reason with [again ${[...new Set([...(s.again ?? []), s.call.slice(0, 8)])].slice(-9).join(" ")}]. Then 2mem knows that this one is settled, and does not report it as lost.` : "");

export function saveArrived(s) {
  if (!s.print) return [];
  const calls = [s.print, ...(s.again ?? [])], list = JSON.stringify(calls);
  const work = [s.db.prepare("DELETE FROM saves WHERE EXISTS (SELECT 1 FROM json_each(?) c WHERE instr(saves.print, c.value) = 1)").bind(list)], f = s.meta.findings && JSON.parse(s.meta.findings);
  // Reported as not saved before, and now it is: nothing left to tell. Taken out by the database itself, so that what
  // came in since this request began stays.
  const items = f?.items.filter((i) => !calls.some((c) => i.key.startsWith(`save ${c}`)));
  if (items && items.length < f.items.length) {
    work.push(s.db.prepare("UPDATE meta SET v = json_set(v, '$.items', (SELECT json_group_array(json(i.value)) FROM json_each(meta.v, '$.items') i WHERE NOT EXISTS (SELECT 1 FROM json_each(?) c WHERE instr(i.value ->> 'key', 'save ' || c.value) = 1))) WHERE k = 'findings'").bind(list),
      s.db.prepare("DELETE FROM meta WHERE k = 'findings' AND json_array_length(v, '$.items') = 0"));
    if (items.length) s.meta.findings = JSON.stringify({ ...f, items }); else delete s.meta.findings;
  }
  return work;
}

/** A change in a few words, from nothing but the request. */
export function nameOf(tool, args) {
  // The number of a suggestion says nothing to a person.
  const answers = answeredIn(args).length;
  if (answers) return answers > 1 ? `Your answers to ${answers} suggestions` : "Your answer to a suggestion";
  const list = (args.changes ?? args.docs ?? args.notes ?? [args]).map((x) => x?.title ?? x?.doc ?? x?.note).filter((t) => typeof t === "string");
  return `${{ c: "Create", u: "Update", d: "Delete", s: args.changes?.length ? "Update" : "Create" }[tool[0]]} ${list.join(", ")}`.slice(0, 400);
}

const SENT = '["?"]'; // it went to GitHub, but which documents it was about could not be written down
/** A save that broke off with an error. When it did not even get as far as GitHub, only the request says what it was. */
export async function saveFailed(s, tool, args) {
  const title = nameOf(tool, args), sent = s.onItsWay;
  try {
    // One that went to GitHub, and could not be written down before, is still looked for by its line.
    await s.db.batch([s.db.prepare(`INSERT INTO saves (print, app, title, paths, closed, at) VALUES (?, ?, ?, ?, 1, ?) ON CONFLICT (print) DO ${sent ? "UPDATE SET paths = excluded.paths, at = excluded.at WHERE paths = '[]'" : "NOTHING"}`)
      .bind(s.print, s.app.name ?? "", title, sent ? SENT : "[]", sent?.at ?? now()), setMeta(s.db, "unsure", "yes")]);
  } catch (e) { console.warn("failed save not written down", String(e?.message ?? e)); }
}

/** In the background: did the saves that were left over arrive after all? Those that did not are told to the owner. */
export async function lookAtSaves(s, { wait = 180 } = {}) {
  // What the owner said yes to is looked after by `lookAtWorking` in save.js, which can also do it again.
  const { results } = await s.db.prepare(`SELECT * FROM saves WHERE at < ?${s.meta.working ? " AND print NOT IN (SELECT print FROM asks WHERE state IN ('working', 'accepted'))" : ""} ORDER BY at LIMIT 5`).bind(now() - wait).all();
  for (const r of results) {
    const there = r.paths !== "[]" && await didArrive(s, await callLine(r.print, r.at), r.at);
    if (there === null) return; // GitHub is away, so this is for the next time
    if (!there) {
      const when = localTime(new Date(r.at * 1000).toISOString(), s.meta.zone);
      await keep(s.db, [{ key: `save ${r.print} ${r.at}`, closed: !!r.closed, docs: r.paths === SENT ? [] : JSON.parse(r.paths), text: `Not saved: "${r.title}", by ${r.app || "you, on your 2mem page,"} on ${when}. It broke off, and nothing of it arrived. If it is still needed, ${r.app ? "ask that AI to do it again" : "do it again there"}.` }]);
    }
    await s.db.prepare("DELETE FROM saves WHERE print = ? AND at = ?").bind(r.print, r.at).run();
  }
  await s.db.prepare("DELETE FROM meta WHERE k = 'unsure' AND NOT EXISTS (SELECT 1 FROM saves)").run();
}

// --- The comparison ---

const some = (rows, text) => [...rows.slice(0, FEW).map(text), ...(rows.length > FEW ? [{ ...text(rows[FEW]), text: `and ${rows.length - FEW} more like the ones above` }] : [])];
const named = (r) => `"${r.title}" (/${r.path})`;

/**
 * Compare three things: the files on GitHub, 2mem's own copy, and what was written down before. The database does the
 * comparing. What is wrong with the copy is put right, by reading those documents again. Returns null when a save came
 * in between; then it is for the next run.
 */
export async function compare(s) {
  const { db } = s, head = s.meta.head;
  const everything = await s.gh.tree(head), tree = JSON.stringify(everything.filter((t) => isNotePath(t.path, s.types)).map((t) => [t.path, t.sha]));
  const hidden = `NOT ${ordinary(s)} AS closed`;
  const [at, total, lost, astray, extra, damaged, changed, ids, titles, aside, unfinished] = (await db.batch([
    db.prepare("SELECT v FROM meta WHERE k = 'head'"),
    db.prepare("SELECT count(*) AS n FROM json_each(?)").bind(tree),
    db.prepare("SELECT path, title, closed FROM baseline WHERE path NOT IN (SELECT value ->> 0 FROM json_each(?)) ORDER BY path").bind(tree),
    db.prepare("SELECT t.value ->> 0 AS path FROM json_each(?) t LEFT JOIN documents d ON d.path = t.value ->> 0 WHERE d.sha IS NOT (t.value ->> 1)").bind(tree),
    db.prepare("SELECT path FROM documents WHERE path NOT IN (SELECT value ->> 0 FROM json_each(?))").bind(tree),
    // The same version of a document always has the same text, so its length cannot have changed.
    db.prepare(`SELECT b.path FROM baseline b JOIN documents d ON d.path = b.path AND d.sha = b.sha
      LEFT JOIN (SELECT path, sum(length(text)) AS chars FROM sections GROUP BY path) x ON x.path = b.path WHERE coalesce(x.chars, 0) <> b.chars`),
    db.prepare("SELECT count(*) AS n FROM baseline b JOIN documents d ON d.path = b.path WHERE d.sha <> b.sha AND b.sha <> ''"),
    db.prepare(`SELECT d.path, d.title, d.id, ${hidden} FROM documents d WHERE d.id IN (SELECT id FROM documents WHERE id IS NOT NULL GROUP BY id HAVING count(*) > 1) ORDER BY d.id, d.path`),
    db.prepare(`SELECT d.path, d.title, ${hidden} FROM documents d WHERE lower(d.title) IN (SELECT lower(title) FROM documents GROUP BY 1 HAVING count(*) > 1) ORDER BY lower(d.title), d.path`),
    db.prepare("SELECT path, title, 1 AS closed FROM documents WHERE problems = ? ORDER BY path").bind(JSON.stringify([ASIDE])),
    db.prepare(`SELECT d.path, d.title, ${hidden} FROM documents d WHERE d.status = 'unfinished' AND d.updated < ? ORDER BY d.path`).bind(new Date(Date.now() - PATIENCE * 1000).toISOString()),
  ])).map((r) => r.results);
  if (at[0]?.v !== head) return null;
  // Also what was there before 2mem looked for this. When documents are read again, that looks for it afterwards.
  await noteUnusable(s, everything);

  const again = [...new Set([...astray, ...damaged].map((r) => r.path))];
  if (again.length || extra.length) {
    // What is written down about a damaged one is made again too, in case that was the part that was wrong.
    await db.batch([db.prepare("DELETE FROM baseline WHERE path IN (SELECT value FROM json_each(?))").bind(JSON.stringify(damaged.map((r) => r.path))),
      db.prepare("UPDATE documents SET sha = '' WHERE path IN (SELECT value FROM json_each(?))").bind(JSON.stringify(again)), ...extra.slice(0, 50).flatMap((r) => forget(db, r.path)),
      db.prepare("DELETE FROM meta WHERE k = 'head' AND v = ?").bind(head)]);
  }
  const there = new Set(JSON.parse(tree).map(([path]) => path));
  return { inPlace: (key) => there.has(/^lost \d+ (.+)$/s.exec(key)?.[1]), total: total[0].n, changed: changed[0].n, lost: await notThrough2mem(s, lost, head), again: [...again, ...extra.map((r) => r.path)], ids, titles, aside, unfinished };
}

const WRONG = ["aside", "id", "title", "unfinished"];
/**
 * Without those that went through 2mem itself, when it could not write that down any more: the last save of the document says
 * so. Only the first ones are looked at, each with a request of its own; more than that were not lost by one save.
 */
async function notThrough2mem(s, lost, head) {
  const last = await Promise.all(lost.slice(0, 2 * FEW).map((r) => s.gh.history(r.path, 1, head)));
  return lost.filter((_, i) => !last[i]?.[0]?.message.split("\n").some(isCallLine));
}

/** What needs the owner's attention whenever it is looked at, not only after an update. */
const wrong = (c) => [
  ...some(c.aside, (r) => ({ key: `aside ${r.path}`, closed: true, text: `Cannot be read by 2mem: /${r.path}. The file on GitHub is untouched.` })),
  ...some(c.ids, (r) => ({ key: `id ${r.path}`, closed: !!r.closed, text: `Has the same id as another document: ${named(r)}, id ${r.id}. Give one of the two another id on GitHub, or delete the one that is not needed.` })),
  ...some(c.titles, (r) => ({ key: `title ${r.path}`, closed: !!r.closed, text: `Has the same title as another document: ${named(r)}. Ask your AI to rename one, or to put them together.` })),
  ...some(c.unfinished, (r) => ({ key: `unfinished ${r.path}`, closed: !!r.closed, text: `Still unfinished: ${named(r)}. The rest of this long text never arrived. Ask your AI to send the rest, or to set the status to draft if nothing is missing.` })),
];
const about = (c, ...lists) => new Set([...c.aside, ...c.ids, ...c.titles, ...c.unfinished, ...lists.flat()].map((r) => r.path)).size;
const documents = (n) => `${n} document${n === 1 ? "" : "s"}`;
const inPlace = (n) => `${n === 1 ? "the 1 document" : `all ${documents(n)}`} in place`;
const repaired = (c) => c.again.length && `2mem's own copy of ${documents(c.again.length)} was not right and is being read again from GitHub, where nothing was touched.`;

/** In the background, right after another version started running: is everything still there, and the same? */
export async function checkUpdate(s) {
  const u = JSON.parse(s.meta.upgrade), { db } = s;
  const title = `2mem was updated ${u.from ? `from ${u.from} ` : ""}to ${u.to}.`;
  const finish = async (news) => {
    const last = { ...u, state: "done", checked: now(), news };
    // Something else can wait to be told already, such as that changes from a paused day are saved.
    await db.batch([...setUpgrade(db, last), addNews(db, news), ...refreshBaseline(db)]);
    s.meta.upgrade = JSON.stringify(last);
  };
  // Cloudflare stops work that takes too long without a word. Then say so, instead of trying for ever.
  if (u.tries >= TRIES) {
    await keep(db, [{ key: `update ${u.at}`, text: `${title} The check afterwards could not be finished, so nobody knows yet whether all documents are still there. They are safe on GitHub.` }]);
    return finish(`${title} The check afterwards could not be finished.`);
  }
  await setMeta(db, "upgrade", { ...u, tries: (u.tries ?? 0) + 1 }).run();
  const c = await notCounted(compare(s), setMeta(db, "upgrade", u));
  if (!c) return null;

  await keep(db, [...some(c.lost, (r) => ({ key: `lost ${u.at} ${r.path}`, closed: !!r.closed, text: `Gone since the update to ${u.to}: ${named(r)}. If nobody deleted it, ask your AI to restore ${u.head ? `version ${u.head.slice(0, 10)} of /${r.path}` : "it"}.` })), ...wrong(c)], WRONG, c.inPlace);
  const found = about(c, c.lost);
  return finish([title,
    found ? `The check afterwards found something about ${documents(found)}, and looked at ${c.total}.` : `The check afterwards found ${inPlace(c.total)}.`,
    c.changed && `${c.changed === 1 ? "1 was" : `${c.changed} were`} changed since the update began.`,
    repaired(c)].filter(Boolean).join(" "));
}

// --- The regular check ---

const often = (meta) => meta.every || "daily";
/** A day after the last one, or what the owner chose. A check after an update counts too. Runs once an hour, so a little early is fine. */
export function checkIsDue(meta) {
  const days = OFTEN[often(meta)], last = Math.max(0, ...[meta.checked, meta.upgrade].map((v) => (v ? JSON.parse(v).checked ?? 0 : 0)));
  return days > 0 && now() - last > days * 86400 - 1800;
}

/** In the background, as often as the owner wants: the same comparison. Nobody hears of it when all is well. */
export async function checkRegularly(s) {
  const { db } = s, was = JSON.parse(s.meta.checked ?? "{}"), at = now();
  const done = (text) => db.batch([setMeta(db, "checked", { checked: at, text }), ...refreshBaseline(db)]);
  if (was.tries >= TRIES) {
    const day = new Date(at * 1000).toISOString();
    await keep(db, [{ key: `check ${day.slice(0, 10)}`, text: `The regular check could not be finished ${TRIES} times in a row, last on ${localTime(day, s.meta.zone)}. Your documents are safe on GitHub. If this comes back, report it: the help page says how.` }]);
    return done("It could not be finished.");
  }
  await setMeta(db, "checked", { ...was, tries: (was.tries ?? 0) + 1 }).run();
  const c = await notCounted(compare(s), setMeta(db, "checked", was));
  if (!c) return setMeta(db, "checked", was).run();
  await checkConnections(s);
  const copy = repaired(c), found = about(c, c.lost);
  // What was deleted or renamed through 2mem is no longer in the list it compares with, see `letGo` in save.js.
  await keep(db, [...some(c.lost, (r) => ({ key: `lost ${at} ${r.path}`, closed: !!r.closed, text: `Deleted, or given another file name, but not through 2mem: ${named(r)}. If you did this on GitHub yourself, all is well. If not, ask your AI to bring it back: every version is kept.` })), ...wrong(c),...(copy ? [{ key: `copy ${at}`, text: `${copy} You do not have to do anything, unless this keeps coming back.` }] : [])], WRONG, c.inPlace);
  return done(found ? `It found something about ${documents(found)}, and looked at ${c.total}.` : `It found ${inPlace(c.total)}.${copy ? ` ${copy}` : ""}`);
}
