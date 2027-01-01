// Changes that arrive while the day's free database allowance is used up. They are set aside in another storage in the
// owner's own account (Cloudflare KV, which has an allowance of its own), and saved after midnight UTC in the order in
// which they were sent, whichever AI, app or chat sent them. Every one goes through the same checks as any other change.
// What a check refuses then is not thrown away: its text stays on the owner's page until they say so.
import { LIMITS, appOf, isOpen } from "./agents.js";
import { didArrive, keep, markSeen, nameOf, questionKey, saveSettled } from "./check.js";
import { SUGGESTION, aboutAsks, answerInWords, answeredIn } from "./closed.js";
import { note } from "./events.js";
import { tellPaused, usedUp } from "./limit.js";
import { lookup } from "./map.js";
import * as N from "./note.js";
import { Hidden, checkInput, datedTitle, runChange, trimReason, waited } from "./save.js";
import { addNews, setMeta, sha256 } from "./store.js";
import { localTime } from "./time.js";

const PREFIX = "change:";
const KEEP = 30 * 86400; // seconds in the other storage; normally it is hours
const AT_ONCE = 10; // moved to the database in one run, to stay within what one run may do
const TRIES = 3;
const MOST_NAMES = 10; // new documents with one name, from one minute
const DAY = 86_400_000;
/** The most changes one connection may set aside, and how many it has. An agent may set aside as many as it may suggest. */
const MOST_WAITING = 50, SENT = "sent:";
const YEAR = 365 * 86400;
const pausedKey = (app) => `paused:${app}`, agentKey = (app) => `agent:${app}`;

/**
 * What the owner said about a connection on their page, kept in the other storage too, because the database may not answer
 * when it calls. `paused` is when its pause ends, in seconds, or 0. Costs a write only when the owner presses a button.
 */
export async function markApp(kv, app, { agent, paused = 0 }) {
  if (!kv) return;
  const left = Math.min(YEAR, paused - Math.floor(Date.now() / 1000));
  try {
    await Promise.all([left >= 60 ? kv.put(pausedKey(app), "yes", { expirationTtl: left }) : kv.delete(pausedKey(app)),
      agent ? kv.put(agentKey(app), "yes", { expirationTtl: YEAR }) : kv.delete(agentKey(app))]);
  } catch (e) { console.warn("connection not marked in the other storage", String(e?.message ?? e)); }
}

// --- While 2mem is paused ---

/** The answer to a tool call when the allowance is used up. `wait` is { kv, app }: where to set it aside, and who sent it. */
export async function whilePaused(wait, s, tool, args = {}) {
  // The change itself had arrived on GitHub; only what comes after it did not work any more.
  if (s?.committed ?? s?.settled) return { text: tellPaused.saved(s.committed ?? s.settled) };
  const change = !["find_docs", "read_doc"].includes(tool);
  if (!wait?.kv || !wait.app) return { text: tellPaused.lost(change), error: true };
  if (!change) return { text: tellPaused.read(await count(wait)), error: true };
  // It is about now. Hours later it could take the place of a newer one.
  if (args?.announcement) return { text: tellPaused.held("An announcement, or the answer to one, is not kept for later."), error: true };
  try { checkInput(tool, args); } catch (e) {
    if (!(e instanceof N.Refusal)) throw e;
    return { text: tellPaused.refused(e.message), error: true };
  }
  try {
    // A paused agent stays paused, and one connection cannot fill the other storage: the database that knows better does not answer now.
    if (await wait.kv.get(pausedKey(wait.app))) return { text: tellPaused.held("The person has paused this agent. Stop this work now, and do not try again before they start it again."), error: true };
    const print = await sha256(JSON.stringify([wait.app, tool, args])), key = PREFIX + print, title = nameOf(tool, args);
    // The same call again, from a chat that tries once more, is the same change.
    let before = await wait.kv.get(key, "json");
    if (!before) {
      const most = (await wait.kv.get(agentKey(wait.app))) ? LIMITS.suggestions : MOST_WAITING, sent = Number(await wait.kv.get(SENT + wait.app)) || 0;
      if (sent >= most) return { text: tellPaused.held(`This connection has set aside ${most} changes already, the most 2mem keeps for one. Send the rest after that.`), error: true };
      const at = nextMoment();
      try { await wait.kv.put(key, JSON.stringify({ tool, args, app: wait.app, at, print }), { expirationTtl: KEEP, metadata: { at, app: wait.app } }); } catch (e) {
        // The other storage takes one write a second for each name. The same call twice in one second: the first one is there.
        if (!(before = await wait.kv.get(key, "json"))) throw e;
      }
      // Counted until an hour after the day's allowance comes back, when what waits has gone to the database. The change is
      // set aside by now, so when this is refused, such as for two changes in one second, only the count is too low.
      if (!before) await wait.kv.put(SENT + wait.app, String(sent + 1), { expirationTtl: Math.max(60, Math.ceil((DAY - (at % DAY)) / 1000) + 3600) }).catch((e) => console.warn("change not counted", String(e?.message ?? e)));
    }
    return { text: tellPaused.waits(title, !!before) };
  } catch (e) {
    console.error("not set aside", e?.stack ?? e);
    return { text: tellPaused.lost(true), error: true };
  }
}

let latest = 0;
/** The time, but never the same twice, so that changes from the same thousandth of a second keep the order in which they came. */
const nextMoment = () => (latest = Math.max(Date.now(), latest + 1));

async function count({ kv, app }) {
  try {
    const { keys } = await kv.list({ prefix: PREFIX });
    return { all: keys.length, own: keys.filter((k) => k.metadata?.app === app).length };
  } catch { return { all: 0, own: 0 }; }
}

// --- Afterwards ---

/** Move what was set aside into the database, where nothing is ever counted twice. Returns whether there was anything. */
export async function collect(kv, db) {
  const { keys } = await kv.list({ prefix: PREFIX });
  if (!keys.length) return false;
  const first = keys.sort((a, b) => (a.metadata?.at ?? 0) - (b.metadata?.at ?? 0)).slice(0, AT_ONCE);
  // The other storage can name something for a minute before it shows its text, or after it was taken out. So the same one
  // may come twice, and one without a text stays there for the next run, with all that was sent after it: the order counts.
  const texts = await Promise.all(first.map((k) => kv.get(k.name, "json"))), none = texts.findIndex((i) => !i), items = none < 0 ? texts : texts.slice(0, none);
  if (!items.length) return false;
  await db.batch([...items.map((i) => db.prepare(`INSERT INTO asks (id, app, kind, print, title, detail, args, shas, state, result, created)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', '', ?) ON CONFLICT (id) DO NOTHING`)
    .bind(`w${i.print.slice(0, 12)}${i.at.toString(36)}`, i.app, i.tool, `${i.print} waiting`, nameOf(i.tool, i.args), trimReason(i.args.reason), JSON.stringify(i.args), JSON.stringify({ at: i.at, tries: 0 }), Math.floor(i.at / 1000))),
  db.prepare("INSERT INTO meta (k, v) VALUES ('waiting', '{}') ON CONFLICT (k) DO NOTHING")]);
  await Promise.all(first.slice(0, items.length).map((k) => kv.delete(k.name)));
  return true;
}

/** Why, in one line. When the first line only announces a list, that is the first reason in it. */
function inOneLine(why) {
  const [first, next = ""] = why.replace(/^Nothing was (?:saved|changed)\. /, "").split("\n"), reason = first.endsWith(":") && next.startsWith("- ") ? next.slice(2) : first;
  return /[.!?]$/.test(reason) ? reason : `${reason}.`;
}

/**
 * The change is kept, with the reason, until the owner has seen it and throws it away. When it was a new document, its
 * later parts must not end up in an older document with the same name, so the names are remembered, in the same step.
 */
async function setDown(s, row, why, closed, tally, noted = false) {
  const { at } = JSON.parse(row.shas), answer = await answerInWords(s, JSON.parse(row.args));
  if (answer) {
    // What the owner can do something with is the text they said yes to.
    const [id, ...more] = answeredIn(JSON.parse(row.args)), said = !more.length && await s.db.prepare("SELECT args FROM asks WHERE id = ? AND state = 'failed'").bind(id).first();
    row = { ...row, title: answer.title, args: said?.args ?? row.args }; closed ||= answer.closed;
  }
  for (const title of titlesOf(JSON.parse(row.args))) tally.names[key(row.app, title)] = { lost: true, closed };
  await s.db.batch([s.db.prepare("UPDATE asks SET state = 'unsaved', result = ?, title = ?, args = ? WHERE id = ?").bind(why, row.title, row.args, row.id), setMeta(s.db, "waiting", tally)]);
  if (!noted) await note(s, { what: "failed", title: row.title, why, closed });
  // Its documents can become confidential before the owner has seen this.
  const args = JSON.parse(row.args), docs = answer?.docs ?? [];
  if (!answer) docs.push(...(await Promise.all(docsIn(args).map((ref) => lookup(s, ref)))).flat().map((d) => d.path));
  await keep(s.db, [{ key: `wait ${row.id}`, closed, docs, text: `Not saved: "${row.title}", sent by ${s.app.name ?? "an AI"} on ${localTime(new Date(at).toISOString(), s.meta.zone)}, while 2mem was paused. Why: ${inOneLine(why)} Its text is kept on your 2mem page, under "Could not be saved".` }]);
  return "unsaved";
}

const SAID_NO_BEFORE = "You said no to exactly this earlier, so it was not saved.";

/** The documents that a change names. */
const docsIn = (args) => [args.doc, ...(Array.isArray(args.changes) ? args.changes.map((c) => c.doc ?? c.note) : [])].filter(Boolean);
/** A name, or a path with or without its slash. */
const key = (app, name) => `${app} ${N.fold(String(name).trim().replace(/^\/+/, ""))}`;
/** The names of the new documents in a change. */
const titlesOf = (args) => (args.docs ?? args.notes ?? []).map((d) => N.cleanTitle(d.title));

/**
 * Save the oldest one, as the AI that sent it, with what that AI was allowed to see at that moment. One in each run of
 * the work in the background, to stay within its computing time. `session(app, open)` makes the session.
 */
export async function saveNext(db, meta, session) {
  const tally = { done: 0, names: {}, ...JSON.parse(meta.waiting ?? "{}") };
  const row = await db.prepare("SELECT * FROM asks WHERE state = 'queued' ORDER BY shas ->> '$.at', id LIMIT 1").first();
  if (!row) {
    const { done } = tally;
    // What was not saved, or waits for a yes, has been told as a finding already.
    const news = done && `${done === 1 ? "The change" : `The ${done} changes`} that waited while 2mem was paused ${done === 1 ? "is" : "are"} saved now.`;
    return db.batch([setMeta(db, "waiting", null), ...(news ? [addNews(db, news)] : [])]);
  }
  const app = await db.prepare("SELECT * FROM apps WHERE id = ?").bind(row.app).first();
  const { at, tries, again } = JSON.parse(row.shas), sent = new Date(at).toISOString(), args = JSON.parse(row.args);
  const s = session({ ...appOf(app), id: row.app }, isOpen(app, at / 1000));
  s.sent = sent;
  // Another agent's document can have the name, which it may not hear, so its own got the date and time. What it sent after
  // that means its own one. Written down before the save, like in `saveUnderAnotherName`.
  const own = new Set();
  s.named = (list) => {
    for (const { names, title } of list) for (const k of names.map((n) => key(row.app, n))) { own.add(k); tally.names[k] = { title, own: true }; }
    return setMeta(db, "waiting", tally).run();
  };
  const finish = async (how) => { if (how === "done") tally.done++; await setMeta(db, "waiting", tally).run(); };
  if (!app) return finish(await setDown(s, row, "That AI is no longer connected.", true, tally));
  if (app.paused * 1000 > at) return finish(await setDown(s, row, "You had paused that agent.", true, tally));
  const done = async (result, how = "done") => { await db.prepare("UPDATE asks SET state = 'done', result = ? WHERE id = ?").bind(result.slice(0, 2000), row.id).run(); return finish(how); };
  // It was tried before. Did it arrive all the same? The moment it was sent is in its message, and only in that one.
  const there = (tries || again) && await didArrive(s, waited(s), at / 1000);
  if (there) return done("Saved.");
  if (there === null) return; // GitHub is away, so this is for the next run
  if (tries >= TRIES) return finish(await setDown(s, row, "2mem tried it three times and could not finish it.", true, tally));
  // Written down first: when Cloudflare cuts this off without a word, the next run still knows that it was tried.
  await db.prepare("UPDATE asks SET shas = ? WHERE id = ?").bind(JSON.stringify({ at, tries: tries + 1, again }), row.id).run();
  try {
    const r = await runChange(s, row.kind, await towards(s, tally, row, args));
    if (r.ask) return await finish(await asked(s, row, r.ask, args, tally));
    if (r.no) return await finish(await setDown(s, row, SAID_NO_BEFORE, s.open || (await aboutAsks(s, [r.no])).get(r.no).closed, tally));
    // The owner's answer to a suggestion. What is still being saved is not counted: when it fails, that is told by itself.
    if (r.lost) return await finish(await setDown(s, row, r.lost, false, tally, true));
    if (answeredIn(args).length) return await done(r.text, r.waits ? "waits" : "done");
    await note(s, { what: "saved", title: s.committed ?? row.title, why: "Sent while 2mem was paused", closed: s.touched ?? (s.open || isClosed(s, args)) });
    // Sent once more after it was refused, and right this time: its name counts again.
    for (const k of titlesOf(args).map((title) => key(row.app, title))) if (!own.has(k)) delete tally.names[k];
    return await done(r.text);
  } catch (e) {
    // It is looked after here, so it must not be reported as lost as well.
    if (s.print) await saveSettled(db, s.print).run();
    if (e.taken) return finish(await saveUnderAnotherName(s, row, args, e.taken, tally, done));
    const known = e instanceof N.Refusal || e instanceof Hidden;
    // GitHub is away, or something else is being saved: the same one again in a minute. Only a day of that is too long.
    if ((e.later || e.status >= 500 || e.status === 429 || usedUp(e)) && Date.now() - at < 2 * DAY) {
      return db.prepare("UPDATE asks SET shas = ? WHERE id = ?").bind(JSON.stringify({ at, tries, again: true }), row.id).run();
    }
    if (!known && !e.status) throw e; // counted above, and tried again
    return finish(await setDown(s, row, e instanceof Hidden ? "It is about a confidential document that was not open for that AI." : N.forOwner(e), e instanceof Hidden || !!e.closed || s.open || isClosed(s, args), tally));
  }
}

/** It needs the owner's yes, so it is a question or a suggestion now. The later parts of a new document in it have to wait for that yes too. */
async function asked(s, row, ask, args, tally) {
  const { closed } = (await aboutAsks(s, [ask.id])).get(ask.id), kept = await s.db.prepare("SELECT args FROM asks WHERE id = ?").bind(ask.id).first();
  await note(s, { what: ask.suggested ? "suggested" : "asked", title: ask.title, why: "Sent while 2mem was paused", closed });
  const docs = args.docs ?? args.notes ?? [], names = titlesOf(JSON.parse(kept.args));
  for (const [i, title] of titlesOf(args).entries()) tally.names[key(row.app, title)] = { title: names[i] ?? title, unfinished: docs[i].status === "unfinished", closed, ask: ask.id };
  await s.db.prepare("UPDATE asks SET state = 'asked' WHERE id = ?").bind(row.id).run();
  // What an agent suggests is on the owner's page anyway, and stays there for longer.
  if (!ask.suggested) await keep(s.db, [{ key: questionKey(ask.id), closed, text: `Waits for your yes: "${ask.title}", sent by ${s.app.name} while 2mem was paused. It is on your 2mem page, under "Waiting for your answer", for 24 hours.` }]);
  return "asked";
}

/** How many of the names with this time and a number are in use, so that a tenth document does not try nine names first. */
async function numbersInUse(s, was) {
  const keys = Array.from({ length: MOST_NAMES - 1 }, (_, i) => N.fold(datedTitle(was, s.meta.zone, s.sent, i + 1)));
  const { results } = await s.db.prepare("SELECT DISTINCT key FROM names WHERE key IN (SELECT value FROM json_each(?))").bind(JSON.stringify(keys)).all(), used = new Set(results.map((r) => r.key));
  const free = keys.findIndex((k) => !used.has(k));
  return free < 0 ? keys.length : free;
}

const isClosed = (s, args) => (args.docs ?? args.notes ?? []).some((d) => N.confidentialNow(s.areas, d ?? {}));

/**
 * Nobody can be asked now which document was meant, so the new one gets the time in its name and nothing is lost. This
 * is also what happens when two chats each made a document with the same name. When several did so in the same minute,
 * a number comes after the time.
 */
async function saveUnderAnotherName(s, row, args, taken, tally, done, turns = new Map()) {
  await Promise.all(taken.map(async (t) => {
    const was = [...turns].find(([title, n]) => datedTitle(title, s.meta.zone, s.sent, n) === t.title)?.[0] ?? t.title;
    turns.set(was, (turns.get(was) ?? await numbersInUse(s, was)) + 1);
  }));
  const names = new Map([...turns].map(([title, n]) => [title, datedTitle(title, s.meta.zone, s.sent, n)])), field = args.docs ? "docs" : "notes";
  const closed = s.open || isClosed(s, args);
  const docs = args[field].map((d) => (names.has(N.cleanTitle(d.title)) ? { ...d, title: names.get(N.cleanTitle(d.title)) } : d));
  // Written down before the save: when this is cut off right after it, the later parts still have to find the new one.
  for (const [was, title] of names) tally.names[key(row.app, was)] = { title, unfinished: args[field].find((x) => N.cleanTitle(x.title) === was).status === "unfinished", closed };
  await setMeta(s.db, "waiting", tally).run();
  try {
    s.called = names;
    const r = await runChange(s, row.kind, { ...args, [field]: docs });
    if (r.ask) return await asked(s, row, r.ask, args, tally);
    if (r.no) return await setDown(s, row, SAID_NO_BEFORE, closed, tally);
    await note(s, { what: "saved", title: s.committed ?? row.title, why: "Sent while 2mem was paused, and saved under another name", closed: s.touched ?? closed });
    await keep(s.db, [...names].map(([was, title]) => ({ key: `wait ${row.id} ${title}`, closed, text: `Saved under another name: "${title}", sent by ${s.app.name} while 2mem was paused. A document called "${was}" was there already, and nobody could be asked. Put the two together, or give the new one a name of its own.` })));
    await done(r.text);
    return "counted";
  } catch (e) {
    if (e.taken && Math.max(...turns.values()) < MOST_NAMES) return saveUnderAnotherName(s, row, args, e.taken, tally, done, turns);
    if (!(e instanceof N.Refusal || e instanceof Hidden)) throw e;
    return setDown(s, row, e.message || "It is about a confidential document.", closed, tally);
  }
}

/**
 * A later change that names a document whose new twin was just saved under another name. The parts of a long text belong
 * to the new one. For anything else nobody can tell which of the two was meant, and guessing could spoil the wrong one.
 */
async function towards(s, tally, row, args) {
  const twins = new Map(), twinOf = (ref) => tally.names[key(row.app, ref)], refs = docsIn(args);
  const asks = await Promise.all(refs.map((ref) => twinOf(ref)?.ask && s.db.prepare("SELECT state FROM asks WHERE id = ?").bind(twinOf(ref).ask).first()));
  for (const [i, ref] of refs.entries()) {
    const twin = twinOf(ref), was = asks[i];
    // It waits for the owner's yes. Once they said it, the document is there, under the name in the question.
    if (was && was.state !== "done") throw Object.assign(new N.Refusal(["declined", "failed"].includes(was.state) ? `This belongs to the new document "${twin.title}", which was not saved.`
      : `This belongs to the new document "${twin.title}", which waits for your yes. Say yes to that one first. Then add this text to it, or ask that AI to send it again.`), { closed: twin.closed });
    if (twin && !(was && N.fold(twin.title) === N.fold(String(ref)))) twins.set(ref, twin);
  }
  const to = (ref) => {
    const twin = twins.get(ref);
    if (twin?.lost) throw Object.assign(new N.Refusal(`The new document "${N.cleanTitle(String(ref))}" that this AI sent before was not saved, and this belongs to it. 2mem did not put it in another document with the same name.`), { closed: twin.closed });
    return twin;
  };
  if (args.doc && to(args.doc)?.own) return { ...args, doc: to(args.doc).title };
  if (args.doc && to(args.doc)) throw unclear(args.doc, to(args.doc));
  if (!Array.isArray(args.changes)) return args;
  return { ...args, changes: args.changes.map((c) => {
    const twin = to(c.doc ?? c.note);
    if (!twin) return c;
    if (!twin.own && (!twin.unfinished || !c.edits.some((e) => e?.op === "append"))) throw unclear(c.doc ?? c.note, twin);
    return { ...c, doc: twin.title };
  }) };
}
/** `closed`: the new one is confidential, so its name is only for the owner's page. */
const unclear = (name, twin) => Object.assign(new N.Refusal(`There are two documents it could mean, "${name}" and "${twin.title}". 2mem does not guess.`), { closed: twin.closed });

// --- The owner's page ---

export const unsaved = (db) => db.prepare("SELECT id, title FROM asks WHERE state = 'unsaved' ORDER BY created LIMIT 50");

/** One that could not be saved, in words a person can read and copy. */
export async function look(db, id) {
  const row = await db.prepare("SELECT a.*, p.name FROM asks a LEFT JOIN apps p ON p.id = a.app WHERE a.id = ? AND a.state = 'unsaved'").bind(id).first();
  return row && { id, title: row.title, app: row.name, reason: row.detail, why: row.result, at: new Date(JSON.parse(row.shas).at).toISOString(), text: inWords(JSON.parse(row.args)) };
}

export const throwAway = (db, id) => Promise.all([db.prepare("DELETE FROM asks WHERE id = ? AND state = 'unsaved'").bind(id).run(), markSeen(db, [`wait ${id}`])]);

export function inWords(args) {
  const value = (v) => (typeof v === "string" ? v : JSON.stringify(v));
  const fields = (o) => Object.entries(o).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => `${k}: ${value(v)}`);
  const docs = (args.docs ?? args.notes ?? []).map(({ body, ...rest }) => [...fields(rest), "", body].join("\n"));
  const changes = (args.changes ?? []).map((c) => SUGGESTION.test(c.doc) ? `Your answer: ${c.edits?.[0]?.value}` : [`In ${c.doc ?? c.note}:`, ...c.edits.map(({ op, ...rest }) => [`${op}`, ...fields(rest)].join("\n"))].join("\n\n"));
  return [...docs, ...changes, args.doc && `Delete ${args.doc}`].filter(Boolean).join("\n\n----\n\n");
}
