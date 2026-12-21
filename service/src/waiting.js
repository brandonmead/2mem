// Changes that arrive while the day's free database allowance is used up. They are set aside in another storage in the
// owner's own account (Cloudflare KV, which has an allowance of its own), and saved after midnight UTC in the order in
// which they were sent, whichever AI, app or chat sent them. Every one goes through the same checks as any other change.
// What a check refuses then is not thrown away: its text stays on the owner's page until they say so.
import { keep, markSeen, nameOf } from "./check.js";
import { tellPaused, usedUp } from "./limit.js";
import * as N from "./note.js";
import { Hidden, checkInput, datedTitle, runChange, trimReason, waited } from "./save.js";
import { setMeta, sha256 } from "./store.js";
import { localTime } from "./time.js";

const PREFIX = "change:";
const KEEP = 30 * 86400; // seconds in the other storage; normally it is hours
const AT_ONCE = 10; // moved to the database in one run, to stay within what one run may do
const TRIES = 3;
const DAY = 86_400_000;

// --- While 2mem is paused ---

/** The answer to a tool call when the allowance is used up. `wait` is { kv, app }: where to set it aside, and who sent it. */
export async function whilePaused(wait, s, tool, args = {}) {
  // The change itself had arrived on GitHub; only what comes after it did not work any more.
  if (s?.committed) return { text: tellPaused.saved(s.committed) };
  const change = !["find_docs", "read_doc"].includes(tool);
  if (!wait?.kv || !wait.app) return { text: tellPaused.lost(change), error: true };
  if (!change) return { text: tellPaused.read(await count(wait)), error: true };
  try { checkInput(tool, args); } catch (e) {
    if (!(e instanceof N.Refusal)) throw e;
    return { text: tellPaused.refused(e.message), error: true };
  }
  try {
    const print = await sha256(JSON.stringify([wait.app, tool, args])), key = PREFIX + print, title = nameOf(tool, args);
    // The same call again, from a chat that tries once more, is the same change.
    const before = await wait.kv.get(key, "json");
    if (!before) {
      const at = Date.now();
      await wait.kv.put(key, JSON.stringify({ tool, args, app: wait.app, at, print }), { expirationTtl: KEEP, metadata: { at, app: wait.app } });
    }
    return { text: tellPaused.waits(title, !!before) };
  } catch (e) {
    console.error("not set aside", e?.stack ?? e);
    return { text: tellPaused.lost(true), error: true };
  }
}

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
  const items = (await Promise.all(first.map((k) => kv.get(k.name, "json")))).filter(Boolean);
  // The other storage can go on showing something for a minute after it was taken out, so the same one may come twice.
  if (items.length) await db.batch([...items.map((i) => db.prepare(`INSERT INTO asks (id, app, kind, print, title, detail, args, shas, state, result, created)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', '', ?) ON CONFLICT (id) DO NOTHING`)
    .bind(`w${i.print.slice(0, 12)}${i.at.toString(36)}`, i.app, i.tool, `${i.print} waiting`, nameOf(i.tool, i.args), trimReason(i.args.reason), JSON.stringify(i.args), JSON.stringify({ at: i.at, tries: 0 }), Math.floor(i.at / 1000))),
  db.prepare("INSERT INTO meta (k, v) VALUES ('waiting', '{}') ON CONFLICT (k) DO NOTHING")]);
  await Promise.all(first.map((k) => kv.delete(k.name)));
  return true;
}

/** The change is kept, with the reason, until the owner has seen it and throws it away. */
async function setDown(s, row, why, closed) {
  const { at } = JSON.parse(row.shas);
  await s.db.prepare("UPDATE asks SET state = 'unsaved', result = ? WHERE id = ?").bind(why, row.id).run();
  await keep(s.db, [{ key: `wait ${row.id}`, closed, text: `Not saved: "${row.title}", sent by ${s.app.name ?? "an AI"} on ${localTime(new Date(at).toISOString(), s.meta.zone)}, while 2mem was paused. Why: ${why.replace(/^Nothing was (?:saved|changed)\. /, "").split("\n")[0]} Its text is kept on your 2mem page, under "Could not be saved".` }]);
  return "unsaved";
}

const key = (app, name) => `${app} ${N.fold(String(name))}`;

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
    return db.batch([setMeta(db, "waiting", null), ...(news ? [setMeta(db, "news", [meta.news, news].filter(Boolean).join(" "))] : [])]);
  }
  const app = await db.prepare("SELECT * FROM apps WHERE id = ?").bind(row.app).first();
  const { at, tries, again } = JSON.parse(row.shas), sent = new Date(at).toISOString(), args = JSON.parse(row.args);
  const confidential = app?.confidential === 1, s = session({ id: row.app, name: app?.name, confidential }, confidential && app.open_until * 1000 > at);
  s.sent = sent;
  const finish = async (how) => { if (how === "done") tally.done++; await setMeta(db, "waiting", tally).run(); };
  if (!app) return finish(await setDown(s, row, "That AI is no longer connected.", true));
  if (tries >= TRIES) return finish(await setDown(s, row, "2mem tried it three times and could not finish it.", true));
  // Written down first: when Cloudflare cuts this off without a word, the next run still knows that it was tried.
  await db.prepare("UPDATE asks SET shas = ? WHERE id = ?").bind(JSON.stringify({ at, tries: tries + 1, again }), row.id).run();
  const done = async (result) => { await db.prepare("UPDATE asks SET state = 'done', result = ? WHERE id = ?").bind(result.slice(0, 2000), row.id).run(); return finish("done"); };
  if ((tries || again) && await arrived(s, row)) return done("Saved.");

  try {
    const r = await runChange(s, row.kind, towards(tally, row, args));
    if (!r.ask) return await done(r.text);
    await db.prepare("UPDATE asks SET state = 'asked' WHERE id = ?").bind(row.id).run();
    await keep(db, [{ key: `wait ${row.id}`, closed: true, text: `Waits for your yes: "${r.ask.title}", sent by ${app.name} while 2mem was paused. It is on your 2mem page, under "Waiting for your answer", for 24 hours.` }]);
    return await finish("asked");
  } catch (e) {
    // Nothing had gone to GitHub yet, and it is looked after here, so it must not be reported as lost as well.
    await db.prepare("DELETE FROM saves WHERE print = ? AND paths = '[]'").bind(s.print ?? "").run();
    if (e.taken) return finish(await saveUnderAnotherName(s, row, args, e.taken, tally, done));
    const known = e instanceof N.Refusal || e instanceof Hidden;
    // GitHub is away, or something else is being saved: the same one again in a minute. Only a day of that is too long.
    if ((e.later || e.status >= 500 || e.status === 429 || usedUp(e)) && Date.now() - at < 2 * DAY) {
      return db.prepare("UPDATE asks SET shas = ? WHERE id = ?").bind(JSON.stringify({ at, tries, again: true }), row.id).run();
    }
    if (!known && !e.status) throw e; // counted above, and tried again
    return finish(await setDown(s, row, e instanceof Hidden ? "It is about a confidential document that was not open for that AI." : e.message, e instanceof Hidden || s.open || isClosed(s, args)));
  }
}

const isClosed = (s, args) => (args.docs ?? args.notes ?? []).some((d) => N.confidentialNow(s.areas, d ?? {}));

/**
 * Nobody can be asked now which document was meant, so the new one gets the time in its name and nothing is lost. This
 * is also what happens when two chats each made a document with the same name.
 */
async function saveUnderAnotherName(s, row, args, taken, tally, done) {
  const names = new Map(taken.map((t) => [t.title, datedTitle(t.title, s.meta.zone, s.sent)])), field = args.docs ? "docs" : "notes";
  const closed = s.open || isClosed(s, args);
  const docs = args[field].map((d) => (names.has(N.cleanTitle(d.title)) ? { ...d, title: names.get(N.cleanTitle(d.title)) } : d));
  try {
    const r = await runChange(s, row.kind, { ...args, [field]: docs });
    for (const [was, title] of names) {
      const d = args[field].find((x) => N.cleanTitle(x.title) === was);
      tally.names[key(row.app, was)] = { title, unfinished: d.status === "unfinished" };
      await keep(s.db, [{ key: `wait ${row.id} ${title}`, closed, text: `Saved under another name: "${title}", sent by ${s.app.name} while 2mem was paused. A document called "${was}" was there already, and nobody could be asked. Put the two together, or give the new one a name of its own.` }]);
    }
    await done(r.text);
    return "counted";
  } catch (e) {
    if (!(e instanceof N.Refusal || e instanceof Hidden)) throw e;
    return setDown(s, row, e.message || "It is about a confidential document.", closed);
  }
}

/**
 * A later change that names a document whose new twin was just saved under another name. The parts of a long text belong
 * to the new one. For anything else nobody can tell which of the two was meant, and guessing could spoil the wrong one.
 */
function towards(tally, row, args) {
  const to = (ref) => tally.names[key(row.app, ref)];
  if (args.doc && to(args.doc)) throw unclear(args.doc, to(args.doc));
  if (!Array.isArray(args.changes)) return args;
  return { ...args, changes: args.changes.map((c) => {
    const twin = to(c.doc ?? c.note);
    if (!twin) return c;
    if (!twin.unfinished || !c.edits.some((e) => e?.op === "append")) throw unclear(c.doc ?? c.note, twin);
    return { ...c, doc: twin.title };
  }) };
}
const unclear = (name, twin) => new N.Refusal(`There are two documents it could mean, "${name}" and "${twin.title}". 2mem does not guess.`);

/** It was cut off before. Did it arrive all the same? Its message in the history carries the moment it was sent. */
async function arrived(s, row) {
  const was = await s.db.prepare("SELECT paths FROM saves WHERE at >= ? AND app = ?").bind(Math.floor(JSON.parse(row.shas).at / 1000), s.app.name ?? "").all();
  for (const { paths } of was.results) {
    const [path] = JSON.parse(paths);
    if (path && (await s.gh.history(path, 10)).some((h) => h.message.includes(waited(s)))) return true;
  }
  return false;
}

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
  const changes = (args.changes ?? []).map((c) => [`In ${c.doc ?? c.note}:`, ...c.edits.map(({ op, ...rest }) => [`${op}`, ...fields(rest)].join("\n"))].join("\n\n"));
  return [...docs, ...changes, args.doc && `Delete ${args.doc}`].filter(Boolean).join("\n\n----\n\n");
}
