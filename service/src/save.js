// How a save works: read the newest text, apply the change, check it, save it to GitHub in one step,
// then bring the map up to date. Nothing is saved unless every part of it passes.
import { LIMITS, OPEN_FOR, accept, cutInChat, grantInWords, isAgent, isLogGrant, judge, loadGrants, maySee, overLimits, refuseAll, tooLate, tooManySuggestions, whoAsked } from "./agents.js";
import { againIn, callLine, didArrive, keep, markSeen, nameOf, noteSave, questionKey, saveArrived, saveFailed, saveSettled, withoutMark } from "./check.js";
import { SUGGESTION, aboutAsks, answeredIn, closedOf, goneList, leadsTo } from "./closed.js";
import { note as writeDown } from "./events.js";
import { GitHubError, MovedOn, blobSha } from "./github.js";
import { lookLater, offerAgain, takenOut } from "./hints.js";
import { OBJECTS, isApproved, ledgerTypes, placesFor } from "./ledger.js";
import { usedUp } from "./limit.js";
import * as M from "./map.js";
import * as N from "./note.js";
import { aboutDates, workOut } from "./repeat.js";
import { joinDocs, splitDoc } from "./reshape.js";
import { misunderstood, understood } from "./settings.js";
import { FORMERLY } from "./starter.js";
import { AGENT_LIFE, UPKEEP, baselineOf, endWorking, loadMeta, moveHead, rememberNo, secret, setMeta, setWorking, sha256 } from "./store.js";
import { localDay, localTime, now } from "./time.js";
import { PROCESSES_FOLDER, TYPES_FOLDER, firstState, fixedChanged, isRule, ledgerOff, nextStates, processesFor, startStates, step, typeNamed, withFile } from "./types.js";
import { setField } from "./yaml.js";

/** The change is fine, but the owner has to say yes to it first. */
export class NeedsOwner extends Error {
  constructor(title, detail, shas, more = {}) { super(title); Object.assign(this, { title, detail, shas, strict: 1 }, more); }
}

const TRIES = 4;
/** `kind` tells the owner's page which sentence is for the owner, see `forOwner`. */
const refuse = (text, kind) => { throw Object.assign(new N.Refusal(text), { kind }); };
/** Nothing is wrong with the change; it only came at the wrong moment. */
const notNow = (text) => { throw Object.assign(new N.Refusal(text), { later: true }); };
const pathOf = (p) => String(p).trim().replace(/^\/+/, "");

/** The rules are what an AI is held to, so no AI can change them, with or without a yes. */
function notTheRules(s, refs) {
  if (!refs.some((r) => isRule(`${N.fold(pathOf(r))}/`))) return;
  refuse(`What is in /_meta/ are the person's own rules. You can read them, and only the person can change them. Give them the exact text and where it goes:
- Their areas, and how often 2mem checks itself: ${s.origin}/settings
- Their own document types and processes, in files in /${TYPES_FOLDER} and /${PROCESSES_FOLDER}: https://github.com/${s.gh.state.repo.full} (how: https://2mem.org/own-types/)`);
}

/**
 * Several AIs saving at the same moment take turns, or most of them would be refused. Nobody waits while there is no crowd:
 * a turn is only taken by a save that lost to another one, and a save that starts while someone has it queues up too.
 * Returns how to give it back. After `most` milliseconds it goes ahead anyway; GitHub still refuses what does not fit.
 */
async function takeTurn(s, { most = 12_000 } = {}) {
  const id = secret(9), mine = (at) => s.db.prepare(`INSERT INTO meta (k, v) VALUES ('turn', ?1) ON CONFLICT (k) DO UPDATE SET v = excluded.v WHERE (meta.v ->> '$.until') < ?2`)
    .bind(JSON.stringify({ id, until: at + TURN }), at).run();
  for (const start = Date.now(); Date.now() - start < most;) {
    if ((await mine(Date.now())).meta.changes) break;
    // Each look is one of the 50 visits to the database that Cloudflare allows, and the save itself needs some: about one a
    // second. Not all at the same moment, or only one of a crowd would get through in each second.
    await new Promise((r) => setTimeout(r, 500 + Math.random() * 1000));
  }
  // What was loaded at the start is from before the others saved.
  const meta = await loadMeta(s.db), list = (k) => JSON.parse(meta[k] ?? "[]");
  for (const k of Object.keys(s.meta)) delete s.meta[k];
  Object.assign(s.meta, meta);
  Object.assign(s, { areas: list("areas"), types: list("types"), processes: list("processes") });
  return () => s.db.prepare("DELETE FROM meta WHERE k = 'turn' AND v ->> '$.id' = ?").bind(id).run().catch((e) => console.warn("turn not given back", String(e?.message ?? e)));
}
/** Longer than any save takes. One that was cut off holds up the others for this long at most. */
const TURN = 8000;
const isTaken = (meta) => !!meta.turn && JSON.parse(meta.turn).until > Date.now();

export async function save(s, plan, approved) {
  const turn = { back: isTaken(s.meta) ? await takeTurn(s) : null };
  try { return await saveNow(s, plan, approved, turn); } finally { await turn.back?.(); }
}

/** The same call is in the history already: its first try arrived while this one was being prepared. */
class Arrived extends Error {}
/** Without an answer, or with one that only says GitHub is overloaded, the save may still arrive a moment later. */
const mayStillArrive = (s, e) => !!s.onItsWay && (e.name === "TimeoutError" || [502, 503, 504].includes(e.status));

/**
 * Run one save. `plan(head)` returns { write: [{ path, text, before, sha }], remove: [{ path, sha }], title, about, asks, reply }.
 * It is run again on the newer notes when someone else saved in the meantime. `about` says in words what an agent suggests.
 */
async function saveNow(s, plan, approved, turn) {
  if (s.isPublic) refuse(`Nothing was saved. The documents repository has become public, so anyone can read it. The person should make it private again; their 2mem page explains how: ${s.origin}`, "public");
  for (let attempt = 1; ; attempt++) {
    const { head, left, moved } = await M.catchUp(s);
    if (left && moved && attempt < TRIES) { turn.back ??= await takeTurn(s); continue; }
    const minutes = Math.ceil(left / 20); // as many as the work in the background reads in a minute
    if (left) notNow(`2mem is still reading documents from GitHub, and saves nothing until that is done. ${left} ${left > 1 ? "are" : "is"} left, which takes about ${minutes > 1 ? `${minutes} minutes` : "a minute"}. Nothing was saved. Try again after that.`);
    // Only now is it certain on which text the plan is made. What arrives after this makes GitHub refuse the save, see below.
    if (s.earlier && attempt === 1) {
      const there = await didArrive(s, s.earlier.mark, s.earlier.at);
      if (there === null) throw new GitHubError(NOT_KNOWN, 503);
      if (there) throw new Arrived();
    }
    await loadGrants(s);
    const p = await plan(head);
    // What has to be true for this save, looked at when all that happened on GitHub is known.
    await s.must?.(p);
    const write = p.write.filter((w) => w.text !== w.before);
    if (!write.length && !p.remove.length) {
      // Done again, and the documents say it already: then that lost save is settled too.
      if (s.again?.length) await s.db.batch(saveArrived(s)).catch((e) => console.warn("lost save not settled", String(e?.message ?? e)));
      return p.reply(null);
    }

    const shas = Object.fromEntries([...p.write, ...p.remove].filter((w) => w.sha).map((w) => [w.path, w.sha]));
    // What a question is about: the documents that were there, without those in which only a link changes. And what a yes to
    // it runs, when the plan changed a name on the way.
    const more = { args: p.args, about: [...p.write.filter((w) => !w.linkOnly && (w.sha || (w.old && w.path !== p.renamed?.to))), ...p.remove].map((w) => w.path) };
    const closed = s.touched = [...write.flatMap((w) => [w.note, w.old]), ...p.remove.map((r) => r.note)].some((n) => n && confidentialNow(s, n.fields));
    if (isAgent(s)) {
      const { wrong, strict } = judge(s, write, p.renamed ? [] : p.remove);
      if (wrong.length) refuse(`Nothing was saved, because it is outside what the person lets you change:\n${wrong.map((w) => `- ${w}`).join("\n")}`);
      const full = await overLimits(s, write);
      if (full) refuse(full);
      // What would be confidential afterwards is never saved at once, whatever else allows it: the agent could not even see it then.
      if (strict >= 0 || closed || p.asks.length) {
        const all = [...(strict >= 0 || closed ? p.about ?? [] : []), ...p.asks];
        throw new NeedsOwner(all.map((a) => a.title).join("; ").slice(0, 300), wholeQuestion(p, p.detail && `Why: ${p.detail}`), shas, { ...more, strict: closed ? 2 : Math.max(strict, p.asks.length ? 1 : 0) });
      }
    }
    if (p.asks.length && !approved) throw new NeedsOwner(p.asks.map((a) => a.title).join("; "), wholeQuestion(p), shas, { ...more, hint: p.asks.find((a) => a.hint)?.hint });
    // A yes covers the exact notes the owner was shown, not a later version of them. What 2mem suggests names only the
    // documents it is about: in others, nothing but links to those changes.
    const links = new Set(s.app?.id === UPKEEP ? p.write.filter((w) => w.linkOnly).map((w) => w.path) : []);
    for (const [path, sha] of Object.entries(approved ? shas : {})) if (approved[path] !== sha && !links.has(path)) refuse("A document changed after you were asked. Nothing was changed. Ask the AI to try again.", "changed");
    let commit;
    try {
      // Every document in the save shows this message in its history. When one of them is confidential, the reason and its name
      // stay out, or an AI that may read only the others would read them there.
      const quiet = closed || write.some((w) => w.linkOnly && confidentialNow(s, N.parse(w.path, w.text).fields));
      const title = (quiet ? quietTitle(s, p, write) : p.title).slice(0, 400), at = nowS();
      s.print ??= secret(16); // what the owner does on their own page
      const mark = await callLine(s.print, at);
      s.onItsWay = { mark, at };
      [commit] = await Promise.all([s.gh.commit({
        head, title, mark, detail: [!quiet && p.detail, mark, waited(s), s.answer && answerLine(s.answer), s.app?.id === UPKEEP ? "By 2mem, as the owner wants" : s.app ? `AI: ${s.app.name}` : "By the owner, on the 2mem page", s.app && approved && `Approved by the owner ${s.via ? `in a chat, as ${s.via} says` : "on the 2mem page"}`].filter(Boolean).join("\n\n"),
        write, remove: p.remove.map((r) => r.path),
      }), noteSave(s, title, [...write.filter((w) => !w.linkOnly), ...p.remove], at)]);
    } catch (e) {
      if (e instanceof MovedOn) {
        s.onItsWay = undefined; // GitHub refused it, so it is certain that this one did not arrive
        // Was it the very same call that came first? Then its edits must not be made a second time.
        if (s.app && !s.answer && await s.gh.savedAfter(head, (await callLine(s.print, ""))).catch(() => false)) throw new Arrived();
        if (attempt < TRIES) { turn.back ??= await takeTurn(s); continue; }
        notNow("The documents are being changed by someone else right now. Nothing was saved. Try again in a minute.");
      }
      throw e;
    }
    // Whatever goes wrong from here on, the change itself is saved.
    s.committed = p.title;
    // After a rename that touched very many notes, the next requests bring the map up to date in steps.
    if (write.length <= 20 && write.reduce((n, w) => n + w.text.length, 0) <= 250_000 + N.MAX_NEW_TEXT || !(p.renamed || p.retitled)) await mapSaved(s, head, commit, write, p);
    else await s.db.batch([...letGo(s.db, p), ...goneWork(s, head, p, write)]).catch((e) => console.warn("removal not written down", String(e?.message ?? e)));
    // A new document is compared with from its first save, and an unfinished one from when it is finished. And what the owner
    // said yes to, such as a cut or a split, is the new size to compare with, or every later small change would ask again.
    const first = (w) => !w.mapped && w.path !== p.renamed?.to, unfinished = (n) => n.fields.status === "unfinished";
    const sizes = write.filter((w) => w.note && w.path !== N.SETTINGS_PATH && !unfinished(w.note) && (first(w) || (w.old && (unfinished(w.old) || (approved && w.note.body.length < w.old.body.length)))));
    if (sizes.length) await s.db.batch(sizes.map((w) => baselineOf(s.db, w.path))).catch((e) => console.warn("size not written down", String(e?.message ?? e)));
    // Only the words about it can still go wrong, and those must not make it look as if nothing was saved.
    try { return await p.reply(commit); } catch (e) {
      console.warn("saved, but not described", String(e?.message ?? e));
      return `Saved: ${p.title}. Do not send it again.`;
    }
  }
}

/**
 * What the owner reads before they answer: why they are asked, and then everything the save changes. A yes counts for the
 * whole save, so every document in it is shown, also one that would not need a yes by itself. `said`: in the words above already.
 */
function wholeQuestion(p, why) {
  const about = (p.about ?? []).filter((a) => !(a.said && p.asks.length));
  return shorten([why, ...p.asks.map((a) => a.detail), about.length > 1 && `Documents in this save: ${about.map((a) => `/${a.path}`).join(", ")}`, ...about.map((a) => a.detail)].filter(Boolean).join("\n\n"), p.asks.find((a) => a.rest)?.rest);
}
/** Enough for all the new text one save can bring, with the old text it replaces. Only something far longer is cut. */
const MOST_SHOWN = 100_000;
/** When it is too long, that is said at the top: nobody looks at the end of something that long to see whether it is all there. */
function shorten(text, rest = "If you need to see them first, say no, and ask for the change in smaller parts.") {
  const all = text.trim(), left = all.length - MOST_SHOWN;
  return left > 0 ? `NOT ALL OF IT IS SHOWN HERE: the last ${left} characters are missing. ${rest}\n\n${all.slice(0, MOST_SHOWN)}\n\n(Cut here.)` : all;
}

/**
 * The first line of the history of a save that touches a confidential document: how many documents, and the names of the
 * ordinary ones only. A rename keeps its own line, which the history follows; a confidential document never gets a new file name.
 */
function quietTitle(s, p, write) {
  if (p.renamed) return p.title;
  const closedIn = (...notes) => notes.some((n) => n && confidentialNow(s, n.fields));
  const docs = [...write.map((w) => ({ path: w.path, closed: closedIn(w.note ?? N.parse(w.path, w.text), w.old) })),
    ...p.remove.map((r) => ({ path: r.path, closed: !r.note || closedIn(r.note) }))];
  const open = docs.filter((d) => !d.closed).map((d) => d.path);
  return `Change ${docs.length} document${docs.length === 1 ? "" : "s"}${open.length ? `: ${open.slice(0, 10).join(", ")}${open.length > 10 ? ` and ${open.length - 10} more` : ""}` : ""}`;
}

/**
 * Removed through 2mem, so the next check has nothing to report about it. A new file name takes along its possible links, and
 * its size at the last check, or a rename would be a way around the question about a large cut.
 */
const letGo = (db, { remove, renamed }) => remove.flatMap(({ path }) => [renamed?.from === path ? db.prepare("UPDATE OR REPLACE baseline SET path = ?2 WHERE path = ?1").bind(path, renamed.to) : db.prepare("DELETE FROM baseline WHERE path = ?").bind(path),
  ...["src", "dst"].map((end) => (renamed?.from === path ? db.prepare(`UPDATE OR REPLACE possible SET ${end} = ?2 WHERE ${end} = ?1`).bind(path, renamed.to) : db.prepare(`DELETE FROM possible WHERE ${end} = ?`).bind(path)))]);

const KEEP_GONE = 100;
/**
 * What was deleted, or given another file name, through 2mem: the last 100, in the same save that did it. Later an AI that asks
 * for one by its old name is told what became of it. `version` is the one before the change, which is what a restore needs.
 */
function goneWork(s, head, p, written) {
  if (!p.remove.length) return [];
  const fresh = p.remove.map((r) => {
    const to = p.renamed?.from === r.path ? p.renamed : null;
    const fields = (to ? written.find((w) => w.path === to.to)?.old?.fields : r.note?.fields) ?? {};
    // Only what the document says itself: whether its area is confidential can change, so that is looked up when it is asked for.
    return { path: r.path, title: String((to ? to.was : fields.title) ?? r.path), version: head, when: now(), closed: N.isConfidential(fields) || !!r.note?.headerError, area: N.areaOf(fields), ...(to && { to: to.to }), ...(r.into && { into: r.into }) };
  });
  const back = new Set(written.map((w) => w.path));
  const next = [...fresh, ...goneList(s.meta).filter((g) => !back.has(g.path) && !fresh.some((f) => f.path === g.path))].slice(0, KEEP_GONE);
  s.meta.gone = JSON.stringify(next);
  return [setMeta(s.db, "gone", next)];
}

/** How many documents were deleted since a moment, of those this AI may hear of, or "" for none. A list of what changed cannot show them. */
export async function deletedSince(s, since, { type, area }) {
  const all = goneList(s.meta), some = all.filter((g) => !leadsTo(g) && g.when >= since && (!type || N.typeOfPath(g.path) === type) && (!area || g.area === area)), known = await closedOf(s, some.map((g) => g.path));
  const n = some.filter((g) => (s.open && !isAgent(s)) || (known.get(g.path) === false && maySee(s, N.typeOfPath(g.path), g.area))).length;
  return n ? `${all.length >= KEEP_GONE && all.at(-1).when >= since ? "At least " : ""}${n} document${n > 1 ? "s were" : " was"} deleted in that time.` : "";
}

/**
 * What is known of a document that is gone, for this name or path. `hidden`: this AI may not hear more, because the document,
 * or the one it became, is confidential or was when it was last there, or is not among what an agent was granted.
 */
async function wasGone(s, ref) {
  const g = goneList(s.meta).find((x) => x.path === pathOf(ref) || N.fold(x.title) === N.fold(ref));
  if (!g) return null;
  const closed = (await closedOf(s, [g.path])).get(g.path), at = leadsTo(g), away = isAgent(s) && at && !(await M.lookup(s, at)).some((d) => d.path === at && d.shown);
  // Renamed, or put into another one, and the new one was deleted on GitHub since: nobody knows what it had become, so nothing is said about it.
  if (closed === undefined && !s.open) return null;
  return { ...g, hidden: !s.open && (closed || away || !maySee(s, N.typeOfPath(g.path), g.area)) };
}

/** The person's own words for when it happened. A confidential document is not described to an AI that may not read it. */
function goneText(s, g) {
  if (g.hidden) return "A confidential document with that name was deleted or renamed. Its details are not shown to you.";
  const day = localDay(g.when, s.meta.zone);
  if (g.into) return `"${g.title}" (/${g.path}) was put into /${g.into} on ${day}, with all of its text. Use that path. To take them apart again, restore version ${g.version.slice(0, 10)} of both in one update_doc call. What changed in /${g.into} since then goes away with that.`;
  return g.to ? `"${g.title}" (/${g.path}) was renamed to /${g.to} on ${day}. Use that path.`
    : `"${g.title}" (/${g.path}) was deleted on ${day}. To bring it back, use ${changerOf(g.path)} on /${g.path} with a restore edit and the version ${g.version.slice(0, 10)}.`;
}

/** The document asked for was deleted, or renamed, through 2mem. */
export class Gone extends N.Refusal {
  constructor(s, entry) { super(goneText(s, entry)); Object.assign(this, { entry, kind: "gone" }); }
}

/** What a link that 2mem made by itself says about why it is there. */
export const BY_ITSELF = "named in the text";
/** Everything a document links to, in its text and in its header. */
const linkedIn = (s, note) => [...N.linksOf(note), ...N.relatesOf(note.fields).map((r) => r.path), ...N.pointersOf(note.fields, s.types).map((r) => r.path)];

/** What a save put into a text, for finding names in it. A name in a block of code is no name, also when only a piece of the block is new. */
function newText(body, pieces) {
  if (!/```|~~~/.test(body)) return pieces.join("\n");
  const plain = N.prose(body).replaceAll("\0", " ");
  return pieces.map((p) => { const t = p.trim(), at = body.indexOf(t); return at < 0 ? p : plain.slice(at, at + t.length); }).join("\n");
}

/** Which of these documents were renamed since a change that waited for a yes was sent, and to what. */
async function renamedSince(s, paths) {
  const to = new Map(goneList(s.meta).filter((g) => g.to).map((g) => [g.path, g.to])), now = (p) => { for (let hop = 0; hop < 6 && to.has(p); hop++) p = to.get(p); return p; };
  const moved = paths.filter((l) => l && to.has(l));
  if (!moved.length) return new Map();
  // The old name can be that of another document by now.
  const there = new Set((await s.db.prepare("SELECT path FROM documents WHERE path IN (SELECT value FROM json_each(?))").bind(JSON.stringify([...moved, ...moved.map(now)])).all()).results.map((r) => r.path));
  return new Map(moved.filter((l) => !there.has(l) && there.has(now(l))).map((l) => [l, now(l)]));
}
/** A text that waited, with its links to those. */
const followed = async (s, path, text) => [...await renamedSince(s, N.bodyLinks(path, N.split(text).body))].reduce((t, [l, to]) => N.relink(path, t, l, to.slice(to.lastIndexOf("/") + 1)), text);
/** The same for what goes into relates_to. */
async function followedLinks(s, value, list) {
  const v = N.fromText(value, list), all = [v].flat(), at = (x) => x?.path ?? x, to = await renamedSince(s, all.map(at).filter((p) => typeof p === "string").map(pathOf));
  if (!to.size) return value;
  const put = (x) => { const p = typeof at(x) === "string" && to.get(pathOf(at(x))); return p ? (typeof x === "string" ? `/${p}` : { ...x, path: `/${p}` }) : x; };
  return Array.isArray(v) ? v.map(put) : put(v);
}

async function mapSaved(s, head, commit, write, p) {
  const ledger = s.meta.ledger, rules = write.some((w) => w.path !== N.SETTINGS_PATH && isRule(w.path));
  try {
    const work = [moveHead(s.db, head, commit), ...saveArrived(s), ...(p.renamed ? [M.moveRow(s.db, p.renamed.from, p.renamed.to)] : []), ...p.remove.flatMap((r) => M.forget(s.db, r.path)), ...letGo(s.db, p), ...goneWork(s, head, p, write), ...M.toLearn(s, write.length),
      ...lookLater(s, write.filter((w) => w.note && !w.linkOnly).map((w) => ({ path: w.path, text: w.added ?? "", fresh: !w.old, skip: !!w.note.fields.copied || confidentialNow(s, w.note.fields) || N.isWorkArea(N.areaOf(w.note.fields)) })), isAgent(s) || s.suggested),
      ...takenOut(s, write.filter((w) => w.note && w.old && !w.linkOnly).map((w) => ({ path: w.path, was: linkedIn(s, w.old).filter((to) => !p.remove.some((r) => r.path === to)), now: linkedIn(s, w.note) })))];
    for (const w of write) {
      const sha = w.saved = await blobSha(w.text);
      if (w.path === N.SETTINGS_PATH) work.push(...M.takeSettings(s, w.text, sha));
      else if (!isRule(w.path)) {
        // Most were parsed for the checks already. Doing it again costs the most for a long note.
        const note = w.note ?? N.parse(w.path, w.text);
        work.push(...M.record(s.db, note, sha, { updated: w.linkOnly ? null : N.momentOf(note.fields.changed) ?? now(), old: w.mapped ? w.old ?? N.parse(w.path, w.before) : null, types: s.types }));
      }
    }
    // The ledger brings types along, a new type is one, and there can be documents of those already. So the next request compares everything.
    const again = rules || s.meta.ledger !== ledger;
    if (again) work.push(setMeta(s.db, "head", null));
    await s.db.batch(work);
    if (again) delete s.meta.head; else s.meta.head = commit;
  } catch (e) {
    // The notes are safe on GitHub. The next request sees the difference and catches up.
    console.warn("map not updated after a save", String(e?.message ?? e));
  }
}

/** Checks that need to know about other notes. `also` lists the notes in the same save. */
async function crossCheck(s, note, also, { before, allowTags, isNew = true }) {
  const out = { errors: [], warnings: [], taken: null };
  const f = note.fields, was = before?.fields ?? {};
  const names = [f.title, ...N.aliasesOf(f)].filter((n) => typeof n === "string" && n.trim());
  const old = new Set([was.title, ...N.aliasesOf(was)].filter((n) => typeof n === "string").map(N.fold));
  const oldTags = new Set(N.tagsOf(was));
  const fresh = [...new Set(N.tagsOf(f))].filter((t) => !oldTags.has(t));
  const keys = names.map(N.fold);
  const links = [...new Set([...N.relatesOf(f).map((r) => r.path), ...N.linksOf(note).filter(Boolean)])];
  // A rename keeps the folder, so the links of the text before it lead to the same places.
  const oldLinks = new Set([...N.relatesOf(was).map((r) => r.path), ...(before ? N.linksOf(before) : [])]);
  const j = JSON.stringify;
  // Not a batch of its own, so that the checks of all documents in a save are one visit.
  const [taken, there, known] = (await Promise.all([
    s.db.prepare(`SELECT n.key, d.path, d.title, ${M.visible(s)} AS shown FROM names n JOIN documents d ON d.path = n.path
      WHERE n.key IN (SELECT value FROM json_each(?)) AND n.path <> ?`).bind(j(keys), note.path),
    // For an agent, a document it may not see is not there, or its links would tell it which documents exist.
    s.db.prepare(`SELECT d.path FROM documents d WHERE d.path IN (SELECT value FROM json_each(?))${isAgent(s) ? ` AND ${M.visible(s)}` : ""}`).bind(j(links)),
    // Only tags it can see: a refusal names the one that is nearly the same.
    fresh.length ? s.db.prepare(`SELECT DISTINCT t.tag FROM tags t JOIN documents d ON d.path = t.path WHERE ${M.visible(s)}`) : s.db.prepare("SELECT 1 WHERE 0"),
  ].map((q) => q.all()))).map((r) => r.results);

  // An agent works alone, so a name that only documents it may not see have is not held against it: that would tell it they
  // are there. Any other AI has the person in the chat, who has to hear that the name is taken.
  // Of a document in the same save, the names it will have count, not the ones it had: a name can move from one to another.
  const clash = taken.filter((t) => (t.shown || !isAgent(s)) && !also.some((a) => a.path === t.path)).sort((a, b) => a.shown - b.shown);
  const others = new Map(clash.map((t) => [t.key, t.shown ? `"${t.title}" (/${t.path})` : "another document"]));
  for (const a of also) if (a.path !== note.path) for (const n of [a.fields.title, ...N.aliasesOf(a.fields)]) others.set(N.fold(n), `"${a.fields.title}" in this save`);
  for (const n of names) {
    // A new document with the name of an existing one: what was meant is for the person to say.
    if (n === f.title && isNew) out.taken = clash.findLast((t) => t.key === N.fold(n)) ?? null;
    if (n === f.title && out.taken) continue;
    if (others.has(N.fold(n)) && !old.has(N.fold(n))) out.errors.push(`The name "${n}" is already used by ${others.get(N.fold(n))}. ${others.get(N.fold(n)) === "another document" ? "Ask the person for a different name." : "Add to that document, or choose a different name."}`);
  }
  const exists = new Set([...there.map((r) => r.path), ...also.map((a) => a.path)]);
  for (const r of N.relatesOf(f)) if (!exists.has(r.path) && !oldLinks.has(r.path)) out.errors.push(`relates_to points at /${r.path}, which does not exist.`);
  for (const l of N.linksOf(note)) if (l && !exists.has(l) && !oldLinks.has(l) && l !== note.path) out.warnings.push(`The text links to /${l}, which does not exist yet.`);

  const tags = known.map((r) => r.tag);
  for (const t of fresh) {
    if (tags.includes(t)) continue;
    const near = allowTags ? null : N.similarTag(t, tags);
    if (near) out.errors.push(`The tag "${t}" is nearly the same as the existing tag "${near}". Use "${near}", or send allow_new_tags: true if it really means something else.`);
  }
  return out;
}

function report(errors) {
  if (errors.length) refuse(`Nothing was saved. Fix ${errors.length > 1 ? "these" : "this"} and try again:\n${errors.map((e) => `- ${e}`).join("\n")}`);
}

/** A name nobody uses yet: the same one with the date and time, shortened when the file name would lose those. `n` tells several from one minute apart. */
export function datedTitle(title, zone, at = now(), n = 1) {
  const stamp = `(${localTime(at, zone)})${n > 1 ? ` ${n}` : ""}`;
  let letters = [...title];
  while (letters.length && !N.slug(`${letters.join("")} ${stamp}`).endsWith(N.slug(stamp))) letters = letters.slice(0, -1);
  return `${letters.join("").trim()} ${stamp}`.trim();
}

/** Does a document this AI may not see have this name, or this file? `file` is what GitHub has at `path`. */
async function nameHidden(s, path, title, file) {
  if (file && !(await M.lookup(s, path)).some((d) => d.path === path && d.shown)) return true;
  return !!await s.db.prepare(`SELECT 1 AS yes FROM names n JOIN documents d ON d.path = n.path WHERE n.key = ? AND n.path <> ? AND NOT ${M.visible(s)} LIMIT 1`).bind(N.fold(title), path).first();
}

/** Some new documents have the name of an existing one. `taken` is [{ title, path, name, shown }], about the existing ones. One this AI may not see is only "another document". */
function askAboutNames(s, taken, count = 1) {
  const each = taken.map((t) => {
    return [`The name "${t.title}" is already used by ${t.shown ? `[${t.name}](/${t.path})` : "another document"}. Ask the person which they want:`,
      t.shown && `- Add this to that document. Read it first, then use ${changerOf(t.path)}.`,
      "- Save it under another name. They choose the name.",
      `- Save it now as "${datedTitle(t.title, s.meta.zone)}". The existing document stays as it is.`].filter(Boolean).join("\n");
  });
  throw Object.assign(new N.Question(`${count > 1 ? `None of the ${count} documents was saved yet.\n\n` : ""}${each.join("\n\n")}\n\nDo not choose for them. Only when nobody can answer now, as in a scheduled task, save it under the name with the date and time, and tell them that you did.`), { taken });
}

/** The line in the history that says when a change was sent, because GitHub shows when it was saved. See waiting.js. */
export const waited = (s) => (s.sent ? `Sent ${s.sent}, while 2mem was paused` : "");
export const trimReason = (r) => withoutMark(r).replace(/\s+/g, " ").trim().slice(0, 300);
const confidentialNow = (s, f) => N.confidentialNow(s.areas, f);

/**
 * What can be seen to be wrong without looking anything up. The person's own types are not known here (2mem may be
 * paused), so a type and its own fields are checked when the documents are made.
 */
function checkCreate(args) {
  const list = args.docs ?? args.notes;
  if (!Array.isArray(list) || !list.length) refuse('"docs" needs at least one document.');
  if (list.length > 10) refuse("Create at most 10 documents in one save.");
  const total = list.reduce((n, x) => n + String(x?.body ?? "").length, 0);
  if (total > N.MAX_NEW_TEXT) refuse(`That is ${total} characters of new text. Send at most ${N.MAX_NEW_TEXT} in one save. ${N.IN_PARTS}`);
  for (const [i, x] of list.entries()) {
    if (!x || typeof x !== "object" || typeof x.title !== "string" || !x.title.trim()) refuse(`Document ${i + 1} needs a title.`);
    const { type, body, relates_to: rel, fields } = x;
    if (typeof type !== "string" || !type.trim()) refuse(`Document ${i + 1}: "type" must be one of: ${Object.keys(N.TYPES).join(", ")}, or one of the person's own types.`);
    // "Concept" is meant as "concept". Types are all lowercase.
    x.type = type.trim().toLowerCase();
    for (const k of ["confidential", "locked"]) if (x[k] !== undefined && x[k] !== null) N.mustBeYesNo(k, x[k], `Document ${i + 1}: `);
    if (fields !== undefined && (!fields || typeof fields !== "object" || Array.isArray(fields))) refuse(`Document ${i + 1}: "fields" must be an object.`);
    if (typeof body !== "string") refuse(`Document ${i + 1}: "body" must be the text of the document.`);
    const title = N.cleanTitle(x.title);
    if (!title || title.length > N.MAX_TITLE) refuse(`Document ${i + 1}: the title must have 1 to ${N.MAX_TITLE} characters.`);
    if (rel !== undefined && !Array.isArray(rel)) refuse(`Document ${i + 1}: "relates_to" must be a list.`);
  }
  return list;
}

const today = (s) => localDay(now(), s.meta.zone);
/** What the rules say about a change of state. `was` is undefined for a new document. */
const stepOf = (s, note, was) => step({ types: s.types, processes: s.processes ?? [], name: N.typeOfPath(note.path), was, now: note.fields.status, fields: note.fields, day: today(s) });

/** The header without the lines that a mere change of state touches. */
const content = (f) => JSON.stringify(Object.entries(f).filter(([k]) => !["status", "changed", "id"].includes(k)).sort());

/** The whole header but the id, in a fixed order, to see whether two versions of a document have the same one. */
const wholeHeader = (f) => JSON.stringify(Object.entries(f).filter(([k]) => k !== "id").sort(([a], [b]) => (a < b ? -1 : 1)));

/** A document sent again, with the same text but another header: nothing was saved, and how to change the header. */
function headerDiffers(s, list) {
  const each = list.map(({ was, note }) => {
    const keys = [...new Set([...Object.keys(was.fields), ...Object.keys(note.fields)])].filter((k) => k !== "id" && JSON.stringify(was.fields[k]) !== JSON.stringify(note.fields[k]));
    // A task that comes back starts as "queued", and one that is done cannot go there: name a step that is allowed.
    const barred = keys.includes("status") && stepOf(s, note, was.fields.status).wrong.length > 0, ways = barred && note.fields.status !== "suggested" ? nextStates({ types: s.types, processes: s.processes ?? [], name: N.typeOfPath(note.path), was: was.fields.status, fields: note.fields }) : [];
    const sets = keys.map((k) => (k === "status" && barred ? (ways.length ? `set status to ${ways.map((w) => JSON.stringify(w)).join(" or ")}` : `leave the status as it is, ${JSON.stringify(was.fields.status)}`)
      : note.fields[k] === undefined ? `set ${k} to null (this removes it)` : `set ${k} to ${JSON.stringify(note.fields[k])}`));
    return `"${was.fields.title}" (/${was.path}) already exists with this text, but its header is different: ${keys.join(", ")}. To change that, use ${changerOf(was.path)} on /${was.path} with these set edits: ${sets.join("; ")}.`;
  });
  return `Nothing was saved. ${each.join("\n")}`;
}

/** An approval is about one version of one document: the one there is now, and the one the AI has read. */
async function whatToApprove(s, head, { doc, version }) {
  if (typeof doc !== "string" || !doc.trim() || typeof version !== "string") return {};
  const path = await findOne(s, doc), [file] = await s.gh.files(head, [path]);
  if (!file || !/^[0-9a-f]{7,40}$/i.test(version.trim()) || !file.sha.startsWith(version.trim().toLowerCase())) refuse(`"version" must be the version of /${path} as it is now. Read the document again, and use the version shown there.`);
  return { doc: `/${path}`, version: file.sha, ...(confidentialNow(s, N.parse(path, file.text).fields) && { confidential: true }) };
}

/** What the owner is shown before a step that only they can allow. An approval shows the text itself, as it is now. */
async function askForStep(s, head, note, old) {
  const f = note.fields, kind = typeNamed(s.types, N.typeOfPath(note.path));
  const own = (kind?.fields ?? []).filter((x) => f[x.name] !== undefined && f[x.name] !== null).map((x) => `${x.name}: ${[f[x.name]].flat().join(", ")}`);
  const ask = { title: `Move "${f.title}" from "${old.fields.status}" to "${f.status}"`, detail: [`/${note.path}`, f.description, ...own, kind?.ledger && kind.name === "grant" && grantInWords(f, isLogGrant(s.meta, f.id))].filter(Boolean).join("\n") };
  if (!kind?.ledger || kind.name !== "approval") return ask;
  const path = pathOf(f.doc ?? ""), [file] = await s.gh.files(head, [path]);
  if (!file || file.sha !== f.version) refuse(`/${path} was changed after this approval was asked for. Set this one to withdrawn, and ask for a new one with the version it has now.`);
  const about = N.parse(path, file.text);
  return { title: `Approve "${about.fields.title ?? path}"`, detail: [`${f.title}: ${f.description}`, `This is /${path}, version ${file.sha.slice(0, 10)}. Your yes counts for exactly this text:`, about.body.trim()].join("\n\n"), rest: "The whole document is on GitHub." };
}

/**
 * These new documents, when some get another name: `names` says which, by the path they would have had. What the others in
 * the same save link to by that path is the new document, so those links go along.
 */
function underNewNames(list, made, names) {
  const paths = new Map([...names].map(([path, n]) => [path, `${path.slice(0, path.lastIndexOf("/") + 1)}${N.slug(n.title)}.md`])), TOP = "---\n---\n";
  const swap = (v) => (typeof v === "string" ? (paths.has(pathOf(v)) ? `/${paths.get(pathOf(v))}` : v) : Array.isArray(v) ? v.map(swap) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, swap(x)])) : v);
  return list.map(({ title, body, ...rest }, i) => ({ ...swap(rest), title: names.get(made[i].path)?.title ?? title,
    body: [...paths].reduce((text, [from, to]) => N.relink(made[i].path, TOP + text, from, to.slice(to.lastIndexOf("/") + 1)).slice(TOP.length), body) }));
}

/**
 * New documents, with [[Garden plan]] in their texts as a link. They can name each other. Those that are confidential are left
 * out, as in M.byTitle. An original is kept word for word. And what the owner was asked about is saved as they were shown it:
 * worked out again for them, a title can lead to a document that the AI which wrote it may not know of.
 */
async function linkNew(s, docs) {
  const own = (x) => x.type !== "original" && typeof x.body === "string", TOP = "---\n---\n";
  if (s.answer) docs = await Promise.all(docs.map(async (x) => (x.relates_to ? { ...x, relates_to: await followedLinks(s, x.relates_to, true) } : x)));
  if (s.answer) return Promise.all(docs.map(async (x) => (own(x) ? { ...x, body: (await followed(s, `${N.folderOf(x.type)}/new.md`, TOP + x.body)).slice(TOP.length) } : x)));
  const titles = docs.filter(own).flatMap((x) => N.titlesIn(x.body));
  if (!titles.length) return docs;
  const known = await M.byTitle(s, titles), here = new Map(docs.filter((x) => !confidentialNow(s, x)).map((x) => [N.fold(N.cleanTitle(x.title)), `${N.folderOf(x.type)}/${N.slug(N.cleanTitle(x.title))}.md`]));
  // Sent while 2mem was paused, and saved under another name: the others in the same save mean this one.
  for (const [was, title] of s.called ?? []) if (here.has(N.fold(title))) here.set(N.fold(was), here.get(N.fold(title)));
  return docs.map((x) => (own(x) ? { ...x, body: N.withLinks(x.body, (title) => here.get(N.fold(title)) ?? known.get(N.fold(title))) } : x));
}

/**
 * The same for changes. `edit` makes them as they were sent. The links come after that, in the finished text: only there can be
 * seen what is code, which document this very save makes confidential, and which one it gives a new title. Returns
 * { edited, links }: `links` says where each title leads, and is kept with a question, so that a yes saves what was shown.
 */
async function linkChanges(s, args, sent, targets, edit) {
  const own = (i) => !targets[i].startsWith("_originals/"), texts = (i, ...keys) => (own(i) ? sent[i].edits.flatMap((e) => keys.map((k) => e?.[k])).filter((t) => typeof t === "string") : []);
  const titles = [...new Set(sent.flatMap((_, i) => texts(i, "with", "text", "find").flatMap(N.titlesIn)))];
  const known = s.answer ? new Map(Object.entries(args.links ?? {})) : await M.byTitle(s, titles), before = (title) => known.get(N.fold(title));
  const edited = await edit((i) => (titles.length && own(i) ? (t) => [N.withLinks(t, before), N.withLinks(t, before, { code: true })] : undefined)), links = {}, made = s.made = new Set();
  if (titles.length) {
    const notes = edited.map((r, i) => N.parse(targets[i], r.text)), shut = new Set(notes.filter((n) => n.headerError || confidentialNow(s, n.fields)).map((n) => n.path));
    const here = new Map(notes.filter((n, i) => edited[i].renamed !== null).map((n) => [N.fold(String(n.fields.title)), n.path]));
    const find = s.answer ? before : (title) => { const to = here.get(N.fold(title)) ?? before(title); return shut.has(to) ? undefined : to; };
    for (const t of titles) if (find(t)) links[N.fold(t)] = find(t);
    for (const [i, r] of edited.entries()) {
      if (!own(i) || !r.ours.length) continue;
      // Only what this save sends: the owner can have typed the same title elsewhere in the text, and is not shown that it changes.
      const { body } = N.split(r.text), done = [], from = (m) => r.ours.filter(([a, b]) => m.at < b && m.at + m.all.length > a);
      r.text = r.text.slice(0, r.text.length - body.length) + N.withLinks(body, find, { only: (m) => from(m).length > 0, made: (m) => done.push(...from(m).map((k) => [m.all, ...k])) });
      for (const [all] of done) made.add(all);
      for (const [k, at] of [["shown", 3], ["whole", 4]]) r[k] = r[k].map((t, n) => (done.some((x) => x[at] === n) ? N.withLinks(t, find, { only: (m) => done.some((x) => x[at] === n && x[0] === m.all), code: true }) : t));
    }
  }
  if (s.answer) for (const [i, r] of edited.entries()) if (own(i)) r.text = await followed(s, targets[i], r.text);
  return { edited, links };
}

const COUNTED = 'leave out "sent_back". 2mem counts it itself.';

/**
 * What 2mem fills in for an event, such as the next date of one that repeats. See workOut in repeat.js, which decides it; here
 * is looked up what it needs to know of the event or task that this one comes after. `together`: the new documents of this save.
 */
async function dated(s, f, old, { path, title }, together = []) {
  const itself = s.app?.id === UPKEEP, ref = String(f.after ?? "").trim(), day = today(s), none = { set: {}, said: [], wrong: [] };
  if (itself || !aboutDates(f, old)) return none;
  let other = null, at = "";
  if (ref) {
    const to = pathOf(ref), is = (x) => x.path === to || N.fold(x.title) === N.fold(ref), same = old && String(old.after ?? "").trim() === ref;
    if (is({ path, title })) return { ...none, wrong: ['"after" names this event itself. For days after it was last done, leave out "after" and "days_after", and use "repeats", such as "30 days after it was done"'] };
    const beside = together.find((x) => ["event", "item"].includes(x.type) && is(x));
    if (beside) { other = { title: beside.title, done: "", again: beside.type === "event" && beside.again }; at = beside.path; }
    else {
      const hits = (await M.lookup(s, ref)).filter((d) => ["event", "item"].includes(d.type) && (d.shown || (same && d.path === to))), [hit] = hits.length === 1 ? hits : hits.filter((d) => d.path === to);
      if (hit) {
        const { results } = await s.db.prepare("SELECT name, value FROM facts WHERE path = ? AND name IN ('last_done', 'repeats', 'after')").bind(hit.path).all(), fact = Object.fromEntries(results.map((r) => [r.name, r.value]));
        // One that this AI may not see is not named, but it still counts.
        other = { title: hit.shown ? hit.title : "the one before it", again: hit.type === "event" && !!(fact.repeats || fact.after), done: hit.type === "event" ? fact.last_done ?? "" : hit.status === "done" && hit.since ? localDay(hit.since, s.meta.zone) : "" };
        at = hit.path;
      }
    }
  }
  const d = workOut({ f, old, today: day, other });
  if (at && `/${at}` !== ref && !d.wrong.length) d.set.after = `/${at}`;
  if (!d.wrong.length) s.dated.push(...d.said.map((t) => `"${title}": ${t}`));
  return d;
}
/** Events that come after one of these, which was just done. They get their date in a moment, see calendar.js, so that no AI works it out as well. */
async function nowFollow(s, paths) {
  if (!paths.length) return [];
  const { results } = await s.db.prepare(`SELECT DISTINCT d.title FROM links l JOIN documents d ON d.path = l.src JOIN facts x ON x.path = d.path AND x.name = 'after' AND ltrim(x.value, '/') = l.dst
    WHERE l.dst IN (SELECT value FROM json_each(?)) AND l.src > 'event/' AND l.src < 'event0' AND d.status IN ('planned', 'done') AND ${M.visible(s)} LIMIT 5`).bind(JSON.stringify(paths)).all();
  return results.length ? [`2mem gives ${results.map((r) => `"${r.title}"`).join(", ")} the date now, which takes a minute or two: ${results.length > 1 ? "they come" : "it comes"} after this. Do not set it yourself.`] : [];
}

export async function createNotes(s, args, approved) {
  const sent = checkCreate(args), ids = sent.map(() => N.newId());
  return save(s, async (head) => {
    const list = await linkNew(s, sent);
    const build = async (x, i, docs) => {
      const { type, body, relates_to: rel, fields: sent, ...top } = x, title = N.cleanTitle(x.title);
      const kind = typeNamed(s.types, type), own = (kind?.fields ?? []).map((k) => k.name);
      // Some apps fill in every field they know, with nothing in the ones they do not use.
      const fields = Object.fromEntries(Object.entries(sent ?? {}).filter(([, v]) => v !== "" && v !== null).map(([k, v]) => [k, N.asKind(kind?.fields.find((y) => y.name === k)?.kind, v)]));
      const off = ledgerOff(s, type);
      if (off) refuse(`Document ${i + 1}: ${off}`);
      if (!kind && !Object.hasOwn(N.TYPES, type ?? "")) refuse(`Document ${i + 1}: "type" must be one of: ${[...Object.keys(N.TYPES), ...s.types.map((t) => t.name)].join(", ")}.`);
      const foreign = Object.keys(fields ?? {}).filter((k) => !own.includes(k));
      if (foreign.length) refuse(`Document ${i + 1}: ${foreign.map((k) => `"${k}"`).join(", ")} cannot be in "fields". ${own.length ? `The type ${type} has: ${own.join(", ")}` : `The type ${type} has no fields of its own`}.`);
      // Who suggested a task is what the owner goes by when they answer, so only 2mem writes it, for an agent.
      if (!isAgent(s) && kind?.ledger && type === "item" && [fields?.suggested_by, top.suggested_by].some((v) => v !== undefined)) refuse(`Document ${i + 1}: leave out "suggested_by". 2mem fills it in when an agent suggests a task.`);
      if (kind?.ledger && type === "assignment" && [fields?.sent_back, top.sent_back].some((v) => v !== undefined)) refuse(`Document ${i + 1}: ${COUNTED}`);
      const rest = { ...top, ...fields, ...(isAgent(s) && kind?.ledger && type === "item" && { suggested_by: s.app.agent }) };
      const odd = Object.keys(rest).filter((k) => !N.CREATABLE.has(k) && !own.includes(k));
      if (odd.length) refuse(`Document ${i + 1}: ${odd.map((k) => `"${k}"`).join(", ")} cannot be set on a new document.`);
      if (kind?.ledger && type === "approval") Object.assign(rest, await whatToApprove(s, head, rest));
      const path = `${N.folderOf(type)}/${N.slug(title)}.md`;
      const relates = (rel ?? []).map((r) => (r && typeof r === "object" && r.path ? { ...r, path: `/${pathOf(r.path)}` } : r));
      const status = N.stateWord(x.status || undefined, kind) ?? (type === "original" ? "stable" : isAgent(s) && kind?.ledger && type === "item" && !N.isWorkArea(N.areaOf(rest)) ? "suggested" : firstState(kind));
      if (s.places.has(path)) rest.rank = s.places.get(path).rank;
      if (kind?.ledger && type === "event") {
        const d = await dated(s, { ...rest, status }, null, { path, title }, docs.map((y) => ({ path: `${N.folderOf(y.type)}/${N.slug(N.cleanTitle(y.title))}.md`, title: N.cleanTitle(y.title), type: y.type, again: !!(y.fields?.repeats || y.fields?.after) })));
        if (d.wrong.length) refuse(`Document ${i + 1}, "${title}": ${d.wrong.join(". ")}.`);
        Object.assign(rest, d.set);
      }
      const text = N.compose({ ...rest, title, type, id: ids[i], status, relates_to: relates, body }, own);
      return { path, text, body, added: body };
    };
    const makeAll = async (docs) => {
      s.dated = [];
      s.places = await placesFor(s, docs.filter((x) => x.type === "item").map((x) => ({ path: `item/${N.slug(N.cleanTitle(x.title))}.md`, place: x.fields?.rank })));
      const all = await Promise.all(docs.map(build));
      if (new Set(all.map((m) => m.path)).size < all.length) refuse("Two of these documents would get the same file name. Give them clearly different titles.");
      return { made: all, there: await s.gh.files(head, all.map((m) => m.path)) };
    };
    let { made, there } = await makeAll(list), run = list === sent ? args : { ...args, notes: undefined, docs: list };
    // A name, or a file name, that a document an agent may not see has already: saved under the name with the date and time,
    // as the queue does at night, and nothing tells it why. Not even an "already saved" of its own earlier call.
    const names = new Map();
    const hidden = (docs) => Promise.all(docs.map((x, i) => nameHidden(s, made[i].path, N.cleanTitle(x.title), there[i])));
    if (isAgent(s)) for (const [i, yes] of (await hidden(list)).entries()) {
      const title = N.cleanTitle(list[i].title);
      if (yes) names.set(made[i].path, { was: title, title: datedTitle(title, s.meta.zone) });
    }
    if (names.size) {
      const docs = underNewNames(list, made, names);
      run = { ...args, notes: undefined, docs };
      ({ made, there } = await makeAll(docs));
      if ((await hidden(docs)).some(Boolean)) notNow("Nothing was saved. Try again in a minute.");
      await s.named?.([...names].map(([path, n]) => ({ names: [n.was, path], title: n.title })));
    }

    const notes = made.map((m) => N.parse(m.path, m.text));
    const errors = [], warnings = [], taken = new Map(), checks = await Promise.all(notes.map((note) => crossCheck(s, note, notes, { allowTags: args.allow_new_tags === true })));
    for (const [i, note] of notes.entries()) {
      made[i].note = note;
      const label = notes.length > 1 ? `${note.fields.title}: ` : "";
      errors.push(...N.problems(note, s.areas, s.types).map((p) => label + p.text));
      errors.push(...stepOf(s, note, undefined).wrong.map((w) => label + w));
      if (!note.body.trim()) errors.push(`${label}the document has no text`);
      const c = checks[i];
      errors.push(...c.errors.map((e) => label + e)); warnings.push(...c.warnings);
      if (c.taken) taken.set(note, { title: note.fields.title, path: c.taken.path, name: c.taken.title, shown: !!c.taken.shown });
    }
    // The same document sent again is only "already saved" when nothing differs but the id, the header included.
    // Neither is a link that 2mem added to it since.
    const olds = there.map((t, i) => t && N.parse(made[i].path, t.text));
    // Nor does an agent hear of a link in the header to a document it may not see.
    const unseen = isAgent(s) ? await hiddenOf(s, olds.flatMap((o) => (o ? [...N.relatesOf(o.fields), ...N.pointersOf(o.fields, s.types)].map((r) => r.path) : []))) : new Set();
    const twins = olds.map((was, i) => {
      const now = notes[i];
      if (was && unseen.size) for (const k of ["relates_to", "derived_from", "superseded_by"]) {
        const list = [was.fields[k] ?? []].flat(), left = list.filter((r) => !unseen.has(pathOf(String(r?.path ?? r))));
        if (left.length < list.length) if (left.length) was.fields[k] = left; else delete was.fields[k];
      }
      if (was && N.relatesOf(was.fields).some((r) => r.note === BY_ITSELF)) {
        const own = [was.fields.relates_to].flat().filter((r) => r?.note !== BY_ITSELF || N.relatesOf(now.fields).some((n) => n.path === pathOf(r.path ?? "")));
        if (own.length) was.fields.relates_to = own; else delete was.fields.relates_to;
      }
      return was && was.body === now.body && was.fields.title === now.fields.title && was.fields.description === now.fields.description ? was : null;
    });
    const differ = [], hits = await Promise.all(made.map(async (m, i) => there[i] && (await M.lookup(s, m.path)).find((d) => d.path === m.path)));
    for (const [i, was] of twins.entries()) {
      if (!was || wholeHeader(was.fields) === wholeHeader(notes[i].fields)) continue;
      // A document this AI may not see is dealt with as a taken name, below, and is not described here.
      if (hits[i]?.shown) differ.push({ was, note: notes[i] });
    }
    if (differ.length) refuse(headerDiffers(s, differ));
    if (twins.every((was, i) => was && wholeHeader(was.fields) === wholeHeader(notes[i].fields))) {
      return { write: [], remove: [], asks: [], reply: () => `Already saved, nothing to do: ${made.map((m) => `/${m.path}`).join(", ")}` };
    }
    // Another name can still lead to the same file name, such as "Garden plan!".
    for (const [i, t] of there.entries()) {
      if (!t || taken.has(notes[i])) continue;
      taken.set(notes[i], { title: notes[i].fields.title, path: made[i].path, name: hits[i]?.title, shown: !!hits[i]?.shown });
    }
    if (errors.length) errors.push(...[...taken.values()].map((t) => `The name "${t.title}" is already used by ${t.shown ? `"${t.name}" (/${t.path})` : "another document"}. Ask the person whether to add to that document, or which other name to use.`));
    report(errors);
    if (taken.size) askAboutNames(s, [...taken.values()], made.length);

    return {
      write: made, remove: [], asks: [], args: run,
      title: made.length === 1 ? `Create ${made[0].path}` : `Create ${made.length} documents`,
      detail: trimReason(args.reason),
      about: notes.map((n) => ({ path: n.path, title: `New ${n.fields.type} "${n.fields.title}"`, detail: `New: /${n.path}\n\n${n.header.replace(/^id:.*\n?/m, "").replace(/^rank: .*$/m, (l) => (s.places.has(n.path) ? `rank: ${s.places.get(n.path).place}` : l)).trim()}\n\n${n.body.trim()}` })),
      reply: async () => {
        // The setup page waits for the first note an AI saves, to say that everything works.
        if (!s.meta.first) await setMeta(s.db, "first", { path: made[0].path, title: notes[0].fields.title }).run();
        return [`Saved ${made.length} new document${made.length > 1 ? "s" : ""}:`,
          ...made.map((m, i) => `- [${notes[i].fields.title}](/${m.path})${confidentialNow(s, notes[i].fields) ? " [confidential]" : ""}`),
          ...nowClosed(s, notes.filter((n) => confidentialNow(s, n.fields))),
          ...stillToAsk(s, notes),
          ...await advice(s, notes, made.map((m) => m.body), warnings, made),
          // After connecting, the person is in their AI, and nothing there leads back to the setup.
          !s.meta.first && !s.meta.welcomed && !isAgent(s) && `\nThis is the first document from an AI, so 2mem works. Tell the person, and give them the link to their own 2mem page, where they finish the setup: ${s.origin}`].filter(Boolean).join("\n");
      },
    };
  }, approved);
}

/** For an AI that has confidential documents closed: what it just made confidential is out of its reach now, and it should know. */
const nowClosed = (s, notes) => (s.open || !notes.length ? [] : [`Confidential now: ${notes.map((n) => `"${n.fields.title}"`).join(", ")}. You cannot read or change ${notes.length > 1 ? "them" : "it"} any more${s.app.confidential && !isAgent(s) ? ", unless the person opens their confidential documents to you" : ""}. Do not copy from ${notes.length > 1 ? "them" : "it"} into ordinary documents.`]);

/** A grant or an approval counts only after the person's yes, and only a change of its status asks them for it. A task an agent suggests waits for them too. */
const stillToAsk = (s, notes) => notes.filter((n) => typeNamed(s.types, n.fields.type)?.ledger).map((n) => (
  ["grant", "approval"].includes(n.fields.type) && n.fields.status === "asked" ? `\nThis ${n.fields.type} does not count yet: the person has not been asked. Now set the status of /${n.path} to given with save_record. ${isAgent(s) ? "That is a suggestion, which the person sees on their 2mem page. Until they say yes, go on without it." : "That gives you a link for them."}`
    : isAgent(s) && n.fields.type === "item" && n.fields.status === "suggested" && `\n"${n.fields.title}" is only suggested. Do not work on it until the person agrees. Then its status is queued.`)).filter(Boolean);

/** Things worth doing next. Nothing here is ever done automatically. Possible links come later, see hints.js. */
async function advice(s, notes, texts, warnings, write) {
  const out = [...s.dated ?? [], ...warnings.map((w) => `Note: ${w}`)];
  out.push(...await nowFollow(s, notes.filter((n) => ["item", "event"].includes(N.typeOfPath(n.path)) && (s.finished?.has(n.path))).map((n) => n.path)));
  for (const n of notes) {
    const saved = write.find((w) => w.path === n.path)?.saved;
    if (n.fields.status === "unfinished") out.push(`"${n.fields.title}" is marked unfinished. Add the next part with "append"${saved ? ` and version ${saved.slice(0, 10)}` : ""}. With the last part, set the status to ${startStates({ types: s.types, processes: s.processes ?? [], name: N.typeOfPath(n.path), fields: n.fields }).join(" or ")} in the same save.`);
  }
  // The same words for a name that nobody has and for one of a confidential document. Only what is new in this save, and is not
  // code where it is now.
  const loose = s.loose = notes.flatMap((n, i) => { const fresh = n.fields.type === "original" ? [] : N.inBrackets(texts[i] ?? "").filter((t) => !s.made?.has(t)); return fresh.length ? N.titleLinks(n.body, new Set(fresh)) : []; }).slice(0, 5);
  if (loose.length) out.push(`Note: left as plain text, because 2mem found no single document to link to under that name: ${loose.map((t) => `[[${t}]]`).join(", ")}. Check the title, or write the link as [Title](/path.md).`);
  // A path by itself is only pointed out when it is new, is not code where it is now, and there is such a document. About one that
  // this AI may not see, nothing is said.
  const text = texts.join("\n\n"), written = N.bareLinks(text), alone = [...new Set(notes.flatMap((n, i) => {
    const fresh = n.fields.type === "original" ? [] : N.barePaths(texts[i] ?? "").filter((p) => p !== n.path && !written.includes(p)), all = fresh.length ? N.barePaths(n.body) : [];
    return fresh.filter((p) => all.includes(p));
  }))], there = alone.length ? await M.titlesOf({ ...s, open: false }, alone) : new Map();
  const bare = [...written, ...alone.filter((p) => there.has(p))], shown = bare.slice(0, 5);
  if (shown.length) {
    const titles = new Map([...there, ...(written.length ? await M.titlesOf(s, written) : [])]), known = shown.filter((p) => titles.has(p));
    out.push(`Note: named in the text but not linked: ${shown.map((p) => `/${p}`).join(", ")}${bare.length > 5 ? `, and ${bare.length - 5} more, which find_docs with problems lists` : ""}. ${known.length
      ? `Fix it now with update_doc: ${known.map((p) => N.asLink(notes.find((n) => n.body.includes(`/${p}`))?.body ?? text, titles.get(p))).join("; ")}.` : "Write a link as [Title](/path.md)."}`);
  }
  for (const n of notes) if (s.places?.has(n.path) && !["done", "dropped", "suggested"].includes(n.fields.status)) out.push(`"${n.fields.title}" is number ${s.places.get(n.path).place} in the person's order now.`);
  for (const note of notes) {
    if (note.body.length > N.MAX_NEW_TEXT && note.body.length > N.MAX_NOTE / 2) out.push(`"${note.fields.title}" is very long. Splitting it into linked documents will make it easier to use.`);
  }
  return out;
}

const LOCKED = "This document is locked, so every change to it needs the person's yes. If they want it open for changes again, they can ask you to unlock it: set the field locked to false. That needs their yes too.";

function checkUpdate(args) {
  const list = args.changes;
  if (!Array.isArray(list) || !list.length) refuse('"changes" needs at least one document to change.');
  if (list.length > 10) refuse("Change at most 10 documents in one save.");
  for (const c of list) if (c && typeof c === "object" && c.doc === undefined) c.doc = c.note;
  for (const c of list) if (!c?.doc || !Array.isArray(c.edits) || !c.edits.length) refuse('Each change needs "doc" and at least one edit in "edits".');
  if (list.flatMap((c) => c.edits).filter((e) => e?.op === "rename").length > 1) refuse("Rename one document in each save.");
  return list;
}

const givesPlace = (e) => e?.op === "set" && e.field === "rank";
/** The documents that an edit of relates_to is about. */
const relatedIn = (e) => (e?.field === "relates_to" ? [N.fromText(e.value, e.op === "set")].flat().map((v) => v?.path ?? v).filter((p) => typeof p === "string").map(pathOf) : []);
/** Those of them that are there, and that this AI may not see. */
const notSeen = (s, sent) => hiddenOf(s, sent.flatMap((c) => c.edits.flatMap(relatedIn)));
async function hiddenOf(s, paths) {
  return new Set(paths.length ? (await s.db.prepare(`SELECT d.path FROM documents d WHERE d.path IN (SELECT value FROM json_each(?)) AND NOT ${M.visible(s)}`).bind(JSON.stringify(paths)).all()).results.map((r) => r.path) : []);
}

export async function updateNotes(s, args, approved, { recordsOnly = false } = {}) {
  let sent = checkUpdate(args);
  if (s.answer) sent = await Promise.all(sent.map(async (c) => ({ ...c, edits: await Promise.all(c.edits.map(async (e) => (["set", "add"].includes(e?.op) && e.field === "relates_to" ? { ...e, value: await followedLinks(s, e.value, e.op === "set") } : e))) })));
  notTheRules(s, sent.map((c) => c.doc));
  return save(s, async (head) => {
    s.ends = new Map(); s.dated = []; s.finished = new Set();
    const targets = await Promise.all(sent.map((c) => findOne(s, c.doc, c.edits.find((e) => e?.op === "restore"))));
    const other = recordsOnly && targets.find((p) => !OBJECTS.includes(N.typeOfPath(p)));
    if (other) refuse(`save_record is only for records of 2mem's objects: ${OBJECTS.join(", ")}. /${other} is a document. Use update_doc for it.`);
    if (new Set(targets).size < targets.length) refuse("The same document is listed twice. Put all its edits together.");
    const files = await s.gh.files(head, targets);

    const errors = [], warnings = [], asks = [], shown = [], whole = [], said = new Set(), done = [];
    const write = [], notes = [], texts = [], remove = [], kept = [];
    let move = null, retitled = null;
    // A document that was joined into another one can come back in the same save. Then it takes its names back with it.
    const texts0 = new Map(), older = (path, v) => { const k = `${path} ${v}`; if (!texts0.has(k)) texts0.set(k, olderText(s, path, v)); return texts0.get(k); };
    const back = new Set();
    await Promise.all(sent.map(async (c, i) => {
      if (sent.length < 2 || files[i] || c.edits[0]?.op !== "restore" || typeof c.edits[0].version !== "string") return;
      const { fields } = N.parse(targets[i], await older(targets[i], c.edits[0].version));
      for (const n of [fields.title, ...N.aliasesOf(fields)]) if (typeof n === "string") back.add(N.fold(n));
    }));
    for (const [i, c] of sent.entries()) {
      if (!files[i] && c.edits[0].op !== "restore") refuse(`/${targets[i]} no longer exists.`, "gone");
      if (!files[i] && c.edits.some((e) => !["restore", "set", "rename"].includes(e.op))) refuse(`/${targets[i]} was deleted. In the call that brings it back, only "set" and "rename" can follow the restore. Make the other changes after that.`);
    }
    const befores0 = files.map((file) => (file ? file.text.replace(/\r\n/g, "\n") : ""));
    // The edits of all documents at the same time, so that what they need to look up is one visit, and not one for each.
    // `last` is what the header of a deleted document said when it was last there.
    const unseen = isAgent(s) ? await notSeen(s, sent) : new Set();
    // The number that was sent is a place in the person's order. The file gets what puts it there, and people see the place.
    s.places = await placesFor(s, sent.flatMap((c, i) => c.edits.filter(givesPlace).slice(-1).map((e) => ({ path: targets[i], place: e.value }))));
    const placed = (path, edits, before) => {
      if (s.places.has(path)) return edits.map((e) => (givesPlace(e) ? { ...e, value: s.places.get(path).rank } : e));
      // The others closed the gap when this one was finished. Opened again, it waits in the backlog, or it would push them down.
      const to = path.startsWith("item/") && s.types.some((t) => t.name === "item" && t.ledger) && edits.findLast((e) => e?.op === "set" && e.field === "status")?.value, f = to ? N.parse(path, before).fields : {};
      return to && ["done", "dropped"].includes(f.status) && !["done", "dropped"].includes(N.stateWord(to, typeNamed(s.types, "item"))) && f.rank !== undefined ? [...edits, { op: "set", field: "rank", value: "" }] : edits;
    };
    const { edited, links } = await linkChanges(s, args, sent, targets, (linked) => Promise.all(sent.map(async (c, i) => {
      const path = targets[i], file = files[i], last = file ? null : (await lastFields(s, path, true))?.fields ?? { rough: true, doubt: true };
      const r = await N.applyEdits(befores0[i], placed(path, c.edits, befores0[i]), { version: file?.sha, older: (v) => older(path, v), last: () => last && { ...last }, back: file ? back : null, closed: (f) => confidentialNow(s, f), type: typeNamed(s.types, N.typeOfPath(path)), inOrder: !!s.sent, linked: linked(i), unseen });
      if (s.places.has(path)) r.shown = r.shown.map((l) => l.replace(/^\+ rank: \S+$/, `+ rank: ${s.places.get(path).place}`));
      if (c.edits.some((e) => e.op === "restore")) await mendLinks(s, path, r, targets, N.parse(path, befores0[i]));
      return { ...r, last };
    })));
    let run = { ...args, links };
    // Also what 2mem wrote down about the deleted ones: one that was put into another document is as closed as that one is now.
    const ended = await closedOf(s, targets.filter((_, i) => !files[i]));
    const sizes = new Map((await s.db.prepare("SELECT path, chars FROM baseline WHERE path IN (SELECT value FROM json_each(?))").bind(JSON.stringify(targets)).all()).results.map((b) => [b.path, b.chars]));
    for (const [i, c] of sent.entries()) {
      const path = targets[i], file = files[i], before = befores0[i], r = edited[i];
      const name = `/${path}`;
      // A link that is there to a document this agent may not see: the same words as for one that does not exist.
      const named = c.edits.filter((e) => e.op !== "remove").flatMap(relatedIn);
      if (unseen.size) for (const l of N.relatesOf(N.parse(path, before).fields)) if (unseen.has(l.path) && named.includes(l.path)) errors.push(`${name}: relates_to points at /${l.path}, which does not exist.`);
      const kind = typeNamed(s.types, N.typeOfPath(path)), handed = !!kind?.ledger && kind.name === "assignment";
      if (handed && c.edits.some((e) => e.field === "sent_back")) refuse(`${name}: ${COUNTED}`);
      let { text } = r;
      const old = N.parse(path, before);
      let note = N.parse(path, text);
      // A new title that a document an agent may not see has, as a name or a file name: the date and time are added, as for a
      // new document, and nothing says why. A yes to it runs with that title too.
      if (isAgent(s) && r.renamed !== null && note.header !== null && !note.headerError && N.fold(r.renamed) !== N.fold(String(old.fields.title ?? ""))) {
        const at = `${path.slice(0, path.lastIndexOf("/") + 1)}${N.slug(r.renamed)}.md`, [there] = at === path ? [null] : await s.gh.files(head, [at]);
        if (await nameHidden(s, at, r.renamed, there)) {
          const dated = datedTitle(r.renamed, s.meta.zone);
          r.shown = r.shown.map((l) => l.replace(/^(- title: .*\n\+ title: ).*$/s, (_, first) => first + dated));
          run = { ...run, changes: sent.map((x) => (x === c ? { ...x, edits: x.edits.map((e) => (e.op === "rename" ? { ...e, title: dated } : e)) } : x)) };
          await s.named?.([{ names: [r.renamed, at], title: dated }]);
          r.renamed = dated; text = N.join(setField(note.header, "title", dated), note.body); note = N.parse(path, text);
        }
      }
      shown.push(`${name}\n${r.shown.join("\n")}`); whole.push(r.whole);
      done.push(r.already);
      // A note the owner wrote on github.com may have no id yet; it gets one with its first save.
      if (note.header !== null && !note.headerError && !note.fields.id && text !== before) {
        text = N.join(setField(note.header, "id", N.newId()), note.body);
        note = N.parse(path, text);
      }
      // A copied note carries the date of its last change before that. From now on its history here says it.
      if (note.header !== null && note.fields.changed && text !== before) {
        text = N.join(setField(note.header, "changed", null), note.body);
        note = N.parse(path, text);
      }
      // Work that came back can be sent once more. After that the owner looks at it, or two AIs could go on like that for ever.
      // The count is kept here, so that bringing back an earlier version does not start it again.
      const times = handed ? Number(old.fields.sent_back) || 0 : 0, again = handed && old.fields.status === "returned" && note.fields.status === "sent";
      if (handed && file && note.header !== null && !note.headerError && !old.headerError && (Number(note.fields.sent_back) || 0) !== times + (again ? 1 : 0)) {
        text = N.join(setField(note.header, "sent_back", times + (again ? 1 : 0)), note.body);
        note = N.parse(path, text);
      }
      // An event that repeats is not over when it is done: it gets its next date. The step that was asked for is the one the rules are about.
      const asked = note;
      if (kind?.ledger && ["item", "event"].includes(kind.name) && note.fields.status === "done" && old.fields.status !== "done") s.finished.add(path);
      if (kind?.ledger && kind.name === "event" && file && text !== before && note.header !== null && !note.headerError && !old.headerError && c.edits[0].op !== "restore") {
        const d = await dated(s, note.fields, old.fields, { path, title: note.fields.title });
        for (const w of d.wrong) errors.push(`${name}: ${w}`);
        if (!d.wrong.length && Object.keys(d.set).length) {
          text = N.join(Object.entries(d.set).reduce((h, [k, v]) => setField(h, k, v), note.header), note.body);
          note = N.parse(path, text);
          whole[i] = [...r.whole, ...d.said];
        }
      }
      if (text.length > N.MAX_NOTE) errors.push(`${name} would be ${text.length} characters, more than 2mem can look after. Split it into linked documents.`);
      const knownProblems = new Set(file ? N.problems(old, s.areas, s.types).map((p) => p.code) : []);
      for (const p of N.problems(note, s.areas, s.types)) (knownProblems.has(p.code) ? warnings : errors).push(`${name}: ${p.text}${file ? "" : '. To bring it back all the same, put a "set" edit that corrects this after the restore, in the same call'}`);
      if (file && !old.headerError && text !== before) {
        const rule = stepOf(s, asked, old.fields.status ?? ""), type = N.typeOfPath(path);
        for (const w of rule.wrong) errors.push(`${name}: ${w}`);
        for (const k of fixedChanged(kind, old.fields, note.fields)) errors.push(`${name}: "${k}" cannot be changed after the first save. Make a new document of the type ${type} instead`);
        if (rule.approval && !rule.wrong.length) {
          if (asked.body !== old.body || content(asked.fields) !== content(old.fields)) errors.push(`${name}: this step needs an approval of the text as it was, so change only the status in this save`);
          else if (!await isApproved(s.db, path, file.sha)) errors.push(`${name}: this step needs the person's approval of this version first. Make a document of the type approval with doc "/${path}" and version "${file.sha.slice(0, 10)}", and set its status to given. The person is asked then`);
        }
        const left = processesFor(s.processes ?? [], type, old.fields).filter((p) => p.moves.some(([, , only]) => only?.by || only?.approval) && !processesFor([p], type, note.fields).length);
        if ((rule.asks.length || (again && times > 0)) && !rule.wrong.length) {
          asks.push(await askForStep(s, head, asked, old));
          if (note.body === old.body && content(note.fields) === content(old.fields)) said.add(path);
        }
        for (const p of left) asks.push({ title: `Take "${old.fields.title ?? path}" out of the process "${p.name}"`, detail: `${name} would no longer be held to the steps of ${p.name}: ${p.about}` });
      }
      // What the document was: as it is now, as far as its header can be read, or as it was when it was last there.
      const was = !file ? r.last : old.headerError ? N.roughly(old.header ?? N.topOf(before), (f) => confidentialNow(s, f)) : old.fields;
      if (!file && was.rough && N.isLocked(was) && !N.isLocked(note.fields)) asks.push({ title: `Unlock "${note.fields.title ?? path}"`, detail: `After this, ${name} can be changed without asking you.` });
      if (!file && !was.rough) {
        for (const k of fixedChanged(kind, was, note.fields)) errors.push(`${name}: "${k}" cannot be changed after the first save. Make a new document of the type ${N.typeOfPath(path)} instead`);
        if (N.isLocked(was) && !N.isLocked(note.fields)) asks.push({ title: `Unlock "${was.title ?? path}"`, detail: `After this, ${name} can be changed without asking you.` });
      }
      if (text !== before && !note.headerError && !confidentialNow(s, note.fields)) {
        if (confidentialNow(s, was) || ended.get(path)) asks.push({ title: `Make "${was.title ?? note.fields.title ?? path}" no longer confidential`, detail: `Every connected AI would be able to find and read ${name}.` });
        // Until now it was kept closed, because nobody can tell what it was. An earlier version does not tell it either.
        else if (was.doubt && c.edits[0].op === "restore") asks.push({ title: `Bring back "${note.fields.title ?? path}", open to all your AIs`, detail: `The lines at the top of ${name} ${file ? "cannot be read" : "could not be read when it was deleted"}, so 2mem cannot tell whether it was confidential. After this, every connected AI can find and read it.` });
      }
      // Bringing back a deleted document, or one whose header cannot be read, must not be a way around its steps.
      if ((!file || (old.headerError && c.edits[0].op === "restore")) && !startStates({ types: s.types, processes: s.processes ?? [], name: N.typeOfPath(path), fields: note.fields }).includes(note.fields.status) && stepOf(s, note, undefined).wrong.length) {
        asks.push({ title: `Bring back "${note.fields.title ?? path}" as "${note.fields.status}"`, detail: [file ? `The lines at the top of ${name} cannot be read. It would have this status again, without going through its steps.` : `${name} was deleted. It would be there again with this status, without going through its steps.`, kind?.ledger && kind.name === "grant" && grantInWords(note.fields, isLogGrant(s.meta, note.fields.id))].filter(Boolean).join("\n") });
      }
      notes.push(note); texts.push(c.edits.map((e) => e.with ?? e.text ?? "").join("\n"));
      write.push({ path, text, before, sha: file?.sha, mapped: !!file, note, old, added: newText(note.body, c.edits.map((e) => e.with ?? e.text ?? "").filter((t) => typeof t === "string")) });
      if (r.renamed !== null) {
        const to = `${path.slice(0, path.lastIndexOf("/") + 1)}${N.slug(r.renamed)}.md`;
        // A new file name is written into every document that links to it, and into their history, where any AI may read it.
        // One that was deleted comes back under the file name it had, which its history follows, whatever its title is now.
        // For the same reason, links to a confidential one keep their words.
        const closed = confidentialNow(s, old.fields) || confidentialNow(s, note.fields), was = typeof old.fields.title === "string" ? old.fields.title : undefined;
        const as = { from: path, to, name: to.slice(to.lastIndexOf("/") + 1), sha: file?.sha, was, title: r.renamed };
        if (file && to !== path && closed) kept.push(path);
        else if (file && to !== path) move = as;
        else if (file && !closed && was && was !== r.renamed) retitled = as;
      }

      if (file && text !== before) {
        const title = old.fields.title ?? path;
        // Also against the size written down for it: several small cuts are a large one too. Not when this save adds text.
        const after = note.body.trim().length, base = sizes.get(path) ?? 0;
        const cut = (N.isLargeCut(before, text) && `${name} would go from ${old.body.trim().length} to ${after} characters.`)
          || (after < old.body.trim().length && base - after > 400 && after < base * 0.75 && `${name} would go from the ${base} characters it had not long ago to ${after}.`);
        // The next part of a long original: it is not finished until its status says so.
        const arriving = old.fields.status === "unfinished" && !c.edits.some((e) => ["replace", "rewrite", "restore"].includes(e.op));
        // A header that cannot be read must not open a note that says it is locked.
        if (N.isLocked(old.fields) || (old.headerError && (N.isLocked(was) || /^\s*locked:/im.test(old.header ?? "")))) {
          const opens = !N.isLocked(note.fields);
          asks.push({ title: `${opens ? "Unlock" : "Change the locked document"} "${title}"`, hint: opens ? null : LOCKED,
            detail: [opens ? `After this, ${name} can be changed without asking you.` : `${name} is locked, so it only changes with your yes. It stays locked afterwards.`, cut].filter(Boolean).join("\n\n") });
        } else if (path.startsWith("_originals/") && note.body !== old.body && !arriving) {
          asks.push({ title: `Change the original "${title}"`, detail: `Originals are kept word for word. This would change ${name}.` });
        } else if (path.startsWith("_originals/") && note.fields.status === "unfinished" && old.fields.status !== "unfinished") {
          asks.push({ title: `Open the original "${title}" for more text`, detail: `${name} would count as unfinished again. More text can then be added to it without asking you.` });
        } else if (cut) {
          asks.push({ title: `Remove a large part of "${title}"`, detail: cut });
        }
        const moved = Math.abs(note.body.length - old.body.length) > Math.max(1500, old.body.length * 0.2);
        if (moved && note.fields.description === old.fields.description) warnings.push(`${name}: the text changed a lot. Check that its description still says what the document says.`);
      }
    }
    const befores = new Map(write.map((w) => [w.path, w.before ? w.old : null]));
    const linked = move ?? retitled ? await moveNote(s, head, move ?? retitled, { write, notes, remove, errors, warnings }) : null;
    const checks = await Promise.all(notes.map((note) => crossCheck(s, note, notes, { before: befores.get(move?.to === note.path ? move.from : note.path) ?? null, allowTags: args.allow_new_tags === true, isNew: false })));
    for (const [i, c] of checks.entries()) { errors.push(...c.errors.map((e) => `/${notes[i].path}: ${e}`)); warnings.push(...c.warnings); }
    report(errors);
    return {
      write, remove, asks, renamed: move, retitled: !!retitled, args: run,
      about: write.filter((w) => !w.linkOnly).map((w, i) => ({ path: targets[i], title: `Change "${w.old.fields.title ?? w.note.fields.title ?? w.path}"`, said: said.has(targets[i]), same: w.text === w.before,
        detail: [`In /${targets[i]}:`, N.headerText(...[[w.old.fields, "was"], [w.note.fields, "place"]].map(([f, k]) => (s.places.has(targets[i]) ? { ...f, rank: s.places.get(targets[i])[k] } : f))), ...whole[i], move?.from === targets[i] && `Its file is renamed to /${move.to}, and the links to it in other documents are changed too.`].filter(Boolean).join("\n\n") })).filter((a) => !a.same),
      // The history of a renamed note is followed through this exact title.
      title: move ? renameTitle(move.from, move.to) : targets.length === 1 ? `Update ${targets[0]}` : `Update ${targets.length} documents`,
      detail: trimReason(args.reason),
      reply: async (commit) => {
        if (!commit) return `Nothing changed: ${done.every(Boolean) ? "the documents already say this" : "the result is the same as before"}.\n\n${shown.join("\n\n")}`;
        // A step that only goes one way, such as ending a grant, is not undone by an earlier version either.
        const oneWay = write.some((w) => !w.linkOnly && w.mapped && w.old && w.note && w.old.fields.status !== w.note.fields.status && stepOf(s, w.old, w.note.fields.status ?? "").wrong.length);
        const undo = move || kept.length ? "Saved. To undo the rename, rename it back." : oneWay ? "Saved. The step to this status cannot be undone." : `Saved. To undo, restore version ${head.slice(0, 10)}.`;
        const same = kept.length ? ["", "The file name stays the same, because it is confidential, so links to it keep working. The old title still finds it."] : [];
        const closed = nowClosed(s, write.filter((w) => !w.linkOnly && w.note && w.old && confidentialNow(s, w.note.fields) && !confidentialNow(s, w.old.fields)).map((w) => w.note));
        return [undo, ...(move ? ["", `/${move.from} is now /${move.to}. The old title still finds it.`, linked] : linked ? ["", linked] : []), ...same, "", shown.join("\n\n"), "", ...closed, ...(closed.length ? [""] : []),
          ...await advice(s, notes, texts, warnings, write)].join("\n").trim();
      },
    };
  }, approved);
}

/**
 * An earlier version can link to documents that are gone by now, or have another file name. Such a link in relates_to follows
 * a rename 2mem knows of, and is left out otherwise, or two documents that link to each other could never both come back.
 * `also` are the documents in the same save. Links in the text stay as they were, with a warning. For an agent, a document it
 * may not see is left out in the same way, or the answer would tell it that the document is there. What the document as it is
 * now (`old`) links to stays in any case.
 */
async function mendLinks(s, path, r, also, old) {
  const { header, body } = N.split(r.text), { fields, headerError } = N.parse(path, r.text), links = N.relatesOf(fields).map((l) => l.path);
  if (headerError || !links.length) return;
  const renamed = new Map(goneList(s.meta).filter(leadsTo).map((g) => [g.path, leadsTo(g)]));
  const now = (p) => { for (let hop = 0; hop < 6 && renamed.has(p); hop++) p = renamed.get(p); return p; };
  const { results } = await s.db.prepare(`SELECT d.path, ${M.visible(s)} AS shown FROM documents d WHERE d.path IN (SELECT value FROM json_each(?))`).bind(JSON.stringify([...links, ...links.map(now)])).all();
  const there = new Map([...results.filter((d) => d.shown || !isAgent(s)).map((d) => [d.path, !!d.shown]), ...[...also, ...N.relatesOf(old.fields).map((l) => l.path)].map((p) => [p, true])]), kept = [], said = [];
  for (const l of [fields.relates_to].flat()) {
    const from = typeof l?.path === "string" ? pathOf(l.path) : null, to = from && !there.has(from) ? now(from) : from;
    if (to === from && (from === null || there.has(from))) kept.push(l);
    else if (!there.get(to)) said.push(`The link to /${from} in relates_to was left out, because that document is gone${isAgent(s) ? ", or you may not see it" : ""}.`);
    else {
      said.push(`The link to /${from} in relates_to now leads to /${to}.`);
      if (!links.includes(to)) kept.push({ ...l, path: `/${to}` });
    }
  }
  if (!said.length) return;
  r.text = N.join(setField(header, "relates_to", kept.length ? kept : null), body);
  r.shown.push(...said);
}

export const MAX_LINKED = 100, MAX_LINKED_TEXT = 1_500_000;
const renameTitle = (from, to) => `Rename ${from} to ${to}`;

/**
 * Give a note its new file name, and point every link in other notes at it, all in the same save. A link whose words are the
 * old title says the new one from then on, except in a locked document: there only the address changes. When the new title
 * gives the same file name, such as "Garden Plan" for "Garden plan", only those words are left to do.
 */
async function moveNote(s, head, move, { write, notes, remove, errors, warnings }) {
  const { from, to, name } = move, stays = from === to;
  const [there] = stays ? [] : await s.gh.files(head, [to]);
  if (there) errors.push(`Another document already has the file name /${to}. Choose a clearly different title.`);

  const relink = (path, text, locked) => {
    const original = path.startsWith("_originals/");
    if (original && !stays && N.bodyLinks(path, N.parse(path, text).body).includes(from)) move.kept = [...(move.kept ?? []), path];
    return N.relink(path, text, from, name, { headerOnly: original, ...(!locked && { was: move.was, title: move.title }) });
  };
  for (const [i, w] of write.entries()) {
    w.text = relink(w.path, w.text, N.isLocked(w.note.fields));
    if (w.path === from && !stays) Object.assign(write[i], { path: to, before: null, sha: undefined, mapped: false });
  }
  for (const [i, n] of notes.entries()) {
    const path = n.path === from ? to : n.path;
    const w = write.find((x) => x.path === path);
    notes[i] = w.note = N.parse(path, w.text);
  }
  if (!stays) remove.push({ path: from, sha: move.sha });

  const here = new Set([from, ...write.map((w) => w.path)]);
  const others = (await M.linkedFrom(s, from)).filter((o) => !here.has(o.path));
  if (others.length > MAX_LINKED || others.reduce((n, o) => n + o.size, 0) > MAX_LINKED_TEXT) {
    if (stays) return "Links to it lead to the right place, but may still say the old title: too many documents link to it to change them all in one save.";
    refuse("Nothing was saved. Too many documents link to this one to change them all in one save. Keep the title, and add the new name to its aliases instead.");
  }
  const files = await s.gh.files(head, others.map((o) => o.path));
  const changed = [];
  files.forEach((file, i) => {
    if (!file) return;
    const text = relink(file.path, file.text, others[i].locked);
    if (text === file.text) return;
    write.push({ path: file.path, text, before: file.text, sha: file.sha, mapped: true, linkOnly: true });
    changed.push(others[i]);
  });
  const seen = new Set([...notes.map((n) => n.path), ...others.filter((o) => o.shown).map((o) => o.path)]);
  for (const p of move.kept ?? []) if (seen.has(p === from ? to : p)) warnings.push(`The text of the original /${p} still links to the old file name, because originals are kept word for word.`);
  const shown = changed.filter((o) => o.shown);
  // A save turns [[a title]] into a link. One written on GitHub is still only text, so say where they are left.
  const wiki = typeof move.was === "string" ? await M.wikiLinked(s, move.was, here) : [];
  return [shown.length ? `Links updated in: ${shown.slice(0, 20).map((o) => o.title).join(", ")}${shown.length > 20 ? ` and ${shown.length - 20} more` : ""}.` : stays ? "" : "No other document you can see needed a link changed.",
    // Only an AI that may ask for confidential notes is told about them.
    s.app.confidential && shown.length < changed.length ? "Links in confidential documents were updated too." : "",
    wiki.length ? `Links written as [[${move.was}]] were not changed, in: ${wiki.slice(0, 20).map((o) => o.title).join(", ")}${wiki.length > 20 ? ` and ${wiki.length - 20} more` : ""}. They were not written through 2mem, so they are only text. To make them links, replace each with [the new title](/${to}).` : ""].filter(Boolean).join(" ");
}

const RENAMED = /^Rename (\S.*?\.md) to (\S.*\.md)$/;
const renameOf = (h) => RENAMED.exec(h?.message.split("\n")[0] ?? "");

/**
 * A note's history, following it back through earlier file names. Those most likely come from its old titles, so
 * GitHub is asked about all of them at once; one after another takes half a second for each.
 */
export async function historyOf(s, path, limit = 20) {
  const { results } = await s.db.prepare("SELECT key FROM names WHERE path = ? AND kind = 'alias' LIMIT 8").bind(path).all();
  const names = new Set([path, ...results.map((r) => `${path.slice(0, path.lastIndexOf("/") + 1)}${N.slug(r.key)}.md`)]);
  const asked = new Map(await Promise.all([...names].map(async (p) => [p, await s.gh.history(p, limit)])));
  /** The part of an answer that starts at one version, or nothing when older saves may be missing from it. */
  const since = (list, version, need) => {
    const at = version ? list?.findIndex((h) => h.version === version) ?? -1 : 0;
    return list && at >= 0 && (list.length < limit || list.length - at > need) ? list.slice(at) : null;
  };
  const out = [];
  let from;
  for (let hop = 0; hop < 6 && out.length < limit; hop++) {
    const past = (from ? since(asked.get(path), from, limit - out.length) : asked.get(path)) ?? await s.gh.history(path, limit, from);
    const at = past.findIndex((h) => renameOf(h)?.[2] === path);
    const own = (at < 0 ? past : past.slice(0, at + 1)).slice(from ? 1 : 0);
    out.push(...own.map((h) => ({ ...h, path })));
    if (at < 0) break;
    from = past[at].version; path = renameOf(past[at])[1];
  }
  return out.slice(0, limit);
}

/** The newest save that touched this file. Asked for once in each try of a save, for all who need it. */
function newestOf(s, path) {
  s.ends ??= new Map();
  if (!s.ends.has(path)) s.ends.set(path, s.gh.history(path, 1).then((h) => h[0]));
  return s.ends.get(path);
}

/** Where a note went, for someone who still uses its old path. */
async function movedTo(s, path) {
  for (let hop = 0; hop < 5; hop++) {
    const to = renameOf(await newestOf(s, path));
    if (to?.[1] !== path) return null;
    [, , path] = to;
    const hit = (await M.lookup(s, path)).find((h) => h.path === path);
    if (hit) return hit;
  }
  return null;
}

/** Turn what the AI called a note into one path, or explain why not. */
export async function findOne(s, ref, missingIsFine = false) {
  let hits = await M.lookup(s, ref);
  if (!hits.length && N.isNotePath(pathOf(ref), s.types)) hits = [await movedTo(s, pathOf(ref))].filter(Boolean);
  const seen = hits.filter((h) => h.shown);
  if (seen.length === 1) return seen[0].path;
  if (seen.length > 1) refuse(`More than one document is called "${ref}": ${seen.map((h) => `/${h.path}`).join(", ")}. Use the path.`);
  if (hits.length) { if (isAgent(s)) refuse(NOT_FOR_AGENT); throw new Hidden(); }
  const gone = await wasGone(s, ref);
  if (gone?.hidden && isAgent(s)) refuse(NOT_FOR_AGENT);
  if (gone && missingIsFine) return gone.path;
  if (missingIsFine && N.isNotePath(pathOf(ref), s.types)) return pathOf(ref);
  if (gone) throw new Gone(s, gone);
  const folder = pathOf(ref).split("/")[0], broken = `${TYPES_FOLDER}${folder}.md`;
  if (pathOf(ref).includes("/") && !typeNamed(s.types, folder) && (s.meta.types_sha ?? "").split("\n").some((l) => l.startsWith(`${broken} `))) {
    refuse(`/${pathOf(ref)} cannot be read, because the file that says what a "${folder}" document is, /${broken}, has a mistake. Documents of that type cannot be found or read until the person fixes that file.`);
  }
  refuse(isAgent(s) ? NOT_FOR_AGENT : `There is no document called "${ref}". Use find_docs to look for it.`, "missing");
}

/** What an agent is told about a document that is not there, and the same about one it may not see, so it cannot tell them apart. */
export const NOT_FOR_AGENT = "There is no document with that name or path among the ones you may see. Use find_docs to look for it. find_docs with no input says what you may read, and how to ask for more.";

/** The note exists but is confidential and not open for this AI. */
export class Hidden extends Error {}

/** The text of a note at an earlier version, or just before it was deleted. */
export async function olderText(s, path, version) {
  if (!/^[0-9a-f]{7,40}$/i.test(version)) refuse('"version" is a code like "3f2a91c0de", shown in the document\'s history.');
  let [file] = await s.gh.files(version, [path]);
  if (!file) [file] = await s.gh.files(`${version}^`, [path]);
  if (!file) {
    // Before a rename the note had another file name.
    const names = [...new Set((await historyOf(s, path, 100)).map((h) => h.path))].filter((p) => p !== path);
    file = names.length ? (await s.gh.files(version, names)).find(Boolean) : null;
  }
  if (!file) {
    const here = (await M.lookup(s, path)).find((d) => d.path === path && d.shown);
    // Both kinds look the same. The one read_doc shows at the top is for a rewrite, and only says which text it is.
    refuse(isAgent(s) && !here ? NOT_FOR_AGENT : `${here?.sha.startsWith(version.toLowerCase()) ? `${version} is the version of the text as it is now, for a rewrite or an append.` : `/${path} did not exist at version ${version}.`} An earlier text needs a version from the history: use read_doc with show history.`);
  }
  // With a header that cannot be read, nobody can tell whether it was confidential. So it is as closed as such a document is now.
  const { fields: was, headerError } = N.parse(path, file.text);
  if ((!s.open && (headerError || confidentialNow(s, was))) || !maySee(s, N.typeOfPath(path), N.areaOf(was)) || await endedHidden(s, path)) throw new Hidden();
  return file.text;
}

/** A document that is gone stays as closed as it was at its end, whatever an older version of it said. Costs nothing for one that is there. */
async function endedHidden(s, path) {
  if (s.open || (await M.lookup(s, path)).some((d) => d.path === path)) return false;
  const known = (await closedOf(s, [path])).get(path);
  // What 2mem wrote down says whether it was confidential. For anything else its last text is read.
  if (known !== undefined && !isAgent(s)) return known;
  const last = known ? null : await lastFields(s, path);
  return !last || confidentialNow(s, last.fields) || !maySee(s, N.typeOfPath(last.path), N.areaOf(last.fields));
}

/** The header a document had just before it went, under the last file name it had. Null when nobody can tell, or with `rough` what can be told. */
async function lastFields(s, path, rough) {
  for (let hop = 0; hop < 6; hop++) {
    const end = await newestOf(s, path), to = renameOf(end);
    if (!end) return null;
    if (to?.[1] === path) { [, , path] = to; continue; }
    const [file] = await s.gh.files(`${end.version}^`, [path]), last = file && N.parse(path, file.text);
    // A header nobody can read might have said that it is confidential.
    if (last?.headerError && rough) return { ...last, fields: N.roughly(last.header ?? N.topOf(file.text), (f) => confidentialNow(s, f)) };
    return !last || last.headerError ? null : last;
  }
  return null;
}

const checkDelete = (args) => args.doc ?? args.note ?? refuse('"doc" is missing.');

export async function deleteNote(s, args, approved) {
  const ref = checkDelete(args);
  notTheRules(s, [ref]);
  return save(s, async (head) => {
    let path;
    try { path = await findOne(s, ref); } catch (e) {
      // Deleted already, perhaps by an earlier call: nothing is wrong, and nothing is left to do.
      if (e instanceof Gone && !e.entry.to) return { write: [], remove: [], asks: [], reply: () => (e.entry.into && !e.entry.hidden ? `Nothing was deleted: that document is not there any more. Its text is a part of /${e.entry.into} now.` : `Nothing to do: it is deleted already. ${e.message}`) };
      throw e;
    }
    const [file] = await s.gh.files(head, [path]);
    if (!file) refuse(`/${path} no longer exists.`, "gone");
    const note = N.parse(path, file.text);
    const { back } = await M.connections(s, path);
    const title = note.fields.title ?? path;
    return {
      write: [], remove: [{ path, sha: file.sha, note }],
      asks: [{
        title: `Delete "${title}"`,
        detail: [`/${path}, ${note.body.trim().length} characters.`, ...(N.isLocked(note.fields) ? ["This document is locked."] : []),
          back.length ? `${back.length} other document${back.length > 1 ? "s link" : " links"} to it: ${back.slice(0, 10).map((b) => b.title).join(", ")}.` : "No other document links to it.",
          "It stays in the history, so it can be brought back later."].join("\n"),
      }],
      title: `Delete ${path}`, detail: trimReason(args.reason),
      reply: () => `Deleted "${title}" (/${path}). To bring it back, ask the AI to restore version ${head.slice(0, 10)} of /${path}.`,
    };
  }, approved);
}

/** The settings as they are now, for the owner's page. */
export async function readSettings(s) {
  const [file] = await s.gh.files(await s.gh.head(), [N.SETTINGS_PATH]);
  return { text: file?.text.replace(/\r\n/g, "\n") ?? "", version: file?.sha ?? "" };
}

/**
 * The owner changes the settings on their own page. `version` is the one the page showed, so that a change made elsewhere
 * in the meantime is not undone. Returns { opens } instead of saving when areas would stop being confidential and the
 * owner has not said that this is meant.
 */
export async function changeSettings(s, { text, version, sure }) {
  const fresh = `${text.replace(/\r\n/g, "\n").trim()}\n`.replace(...FORMERLY).replace(/^##[ \t]+ledger[ \t]*$/gim, "## Objects");
  let opens = [], left = [], open = [];
  const result = await save(s, async (head) => {
    const [file] = await s.gh.files(head, [N.SETTINGS_PATH]);
    if ((file?.sha ?? "") !== version) refuse("Nothing was saved, because your settings were changed somewhere else since you opened this page. Open the page again and make your change there.");
    const { areas: now, every, priorities, unclear, ledger, noLimit, odd } = N.parseSettings(fresh), errors = misunderstood(fresh);
    for (const h of N.headingsTwice(fresh)) errors.push(`The heading "## ${h}" is there twice. Keep one, with the lines you want under it.`);
    for (const line of odd) errors.push(`Under "## Upkeep", "${line}" is not clear. The lines there are "- weekly", "- monthly" or "- off", and "- learn from searches: off" and "- link exact titles: on", each with on or off.`);
    for (const line of noLimit) errors.push(`Under "## Agents", "${line}" is not clear. The lines there are "- calls an hour: ${LIMITS.calls}", "- active items: ${LIMITS.active}" and "- open suggestions: ${LIMITS.suggestions}", each with a number of at least 1.`);
    if (!ledger && /^##\s+objects\s*$/im.test(fresh)) errors.push('Under "## Objects" there has to be a line that says "- on" or "- off".');
    if (fresh.length > N.MAX_NEW_TEXT) errors.push("The text is too long.");
    if (!now.length) errors.push('There has to be at least one area under "## Areas", for example "- home: house and household".');
    if (!every && /^##\s+regular check\s*$/im.test(fresh)) errors.push(`Under "## Regular check" there has to be a line with one of these words: ${Object.keys(N.OFTEN).join(", ")}. For example "- weekly".`);
    // The ledger's types can keep their line while it is off, or switching it off would stop every later save of the settings.
    const types = [...new Set([...Object.keys(N.TYPES), ...s.types.map((t) => t.name), ...withFile(s.meta), ...ledgerTypes().map((t) => t.name)])];
    for (const line of unclear) errors.push(`Under "## Search priority", "${line}" is not clear. Write a type, or the word area and one of your areas, and one of these words: ${Object.keys(N.PRIORITIES).join(", ")}. For example "- record: lower" or "- area work: lower".`);
    for (const t of Object.keys(priorities)) if (t.startsWith("area ")) {
      if (!now.some((a) => a.name === t.slice(5))) errors.push(`Under "## Search priority", "${t.slice(5)}" is not one of your areas.`);
    } else if (!types.includes(t)) errors.push(`Under "## Search priority", "${t}" is not a type. Yours are: ${types.join(", ")}.`);
    report(errors);
    opens = sure ? [] : s.areas.filter((a) => a.confidential && now.some((n) => n.name === a.name && !n.confidential)).map((a) => a.name);
    left = s.areas.filter((a) => a.confidential && !a.gone && !now.some((n) => n.name === a.name)).map((a) => a.name);
    // An area that got another name may have lost its "(confidential)" on the way.
    if (left.length) open = now.filter((a) => !a.confidential && !s.areas.some((b) => b.name === a.name)).map((a) => a.name);
    // An ordinary area that is not in the list any more, with documents in it: perhaps its line was meant to say something else.
    const away = s.areas.filter((a) => !a.confidential && !now.some((n) => n.name === a.name)).map((a) => a.name);
    const lost = away.length ? (await s.db.prepare("SELECT area, count(*) AS n FROM documents WHERE confidential = 0 AND area IN (SELECT value FROM json_each(?)) GROUP BY area ORDER BY area").bind(JSON.stringify(away)).all()).results : [];
    const done = opens.length ? [] : [{ path: N.SETTINGS_PATH, text: fresh, before: file?.text.replace(/\r\n/g, "\n") ?? "", sha: file?.sha }];
    return { write: done, remove: [], asks: [], title: "Change the 2mem settings", reply: (commit) => [commit ? "Your settings are saved." : "Nothing changed.", understood(fresh),
      left.length && `No longer an area: ${left.join(", ")}. Documents still in it stay confidential until they get another area.`,
      lost.length && `Not in your list any more: ${lost.map((a) => `${a.area} (${a.n} document${a.n === 1 ? "" : "s"})`).join(", ")}. Your AIs can still read what is in there. If it should be confidential, write "- ${lost[0].area} (confidential)".`,
      open.length && `New, and open: ${open.join(", ")}. Your AIs can read what is saved there. If it should be confidential, write "- ${open[0]} (confidential)".`].filter(Boolean).join("\n\n") };
  });
  return opens.length ? { opens } : { text: result };
}

/**
 * A new type of document of the owner's own. One that is there already is changed on GitHub, not here. Files that are in its folder
 * already become documents, which AIs can read: unless the owner said yes to that, returns how many, and saves nothing.
 */
export async function addType(s, { path, text, name, title, sure }) {
  let there = 0;
  await save(s, async (head) => {
    if ((await s.gh.files(head, [path]))[0]) refuse(`Nothing was saved, because ${path} is there already. Choose another name, or change that file on GitHub.`);
    there = sure ? 0 : (await s.gh.tree(head)).filter((f) => f.path.startsWith(`${name}/`) && f.path.endsWith(".md")).length;
    return { write: there ? [] : [{ path, text, before: "" }], remove: [], asks: [], title, reply: () => "" };
  });
  return there;
}

/**
 * A change that the owner makes on their own page, which is their yes at the same time. Returns { done }, or { unsure } with
 * what to tell them when GitHub gave no answer and it cannot be found out now whether it arrived. An error means that nothing
 * was saved.
 */
export async function asOwner(s, work) {
  try { return { done: await work() }; } catch (e) {
    // Refused after it lost to another save: the owner hears it now, so it must not be reported as cut off later.
    if (s.noted && (e instanceof N.Refusal || e instanceof Hidden)) await saveSettled(s.db, s.print).run();
    if (e instanceof N.Refusal || e instanceof Hidden || usedUp(e)) throw e;
    console.error("change on the owner's page failed", e?.stack ?? e);
    const there = !!s.onItsWay && await didArrive(s, s.onItsWay.mark, s.onItsWay.at);
    if (there) { s.committed ??= "saved"; return {}; }
    // What is left in the list of saves is looked at in a few minutes, and told when it did not arrive.
    if (there === null || mayStillArrive(s, e)) { await setMeta(s.db, "unsure", "yes").run(); return { unsure: `${UNSURE} If it was not, 2mem tells you.` }; }
    if (s.noted) await saveSettled(s.db, s.print).run();
    throw e.status ? e : new GitHubError(["TimeoutError", "TypeError"].includes(e.name) ? "GitHub could not be reached, so nothing was changed. Try again in a minute." : "Something went wrong in 2mem, and nothing was changed. Try again in a minute.", 503);
  }
}
/** The same for a change of documents. What only the owner can allow is allowed right here: this is the owner. */
export const updateAsOwner = (s, changes) => asOwner(s, () => updateNotes(s, changes).catch((e) => { if (!(e instanceof NeedsOwner)) throw e; return updateNotes(s, changes, e.shas); }));

/**
 * For save_record, which adds records with "docs" and changes them with "changes". Only records of 2mem's objects, never a
 * document: people can let this tool work without a question while they look at every document first, so it must not be a way
 * around that. Which documents "changes" is about is only known once they are found, so updateNotes looks at that.
 */
function checkRecords(args) {
  const some = (v) => v !== undefined && v !== null && !(Array.isArray(v) && !v.length);
  if (some(args.docs) === some(args.changes)) refuse('Give either "docs", for new records, or "changes", for records that are there already. Both take two calls.');
  if (some(args.changes)) {
    if (answeredIn(args).length) refuse("save_record cannot answer a suggestion. Use update_doc for that.");
    return checkUpdate(args);
  }
  const list = checkCreate(args), i = list.findIndex((x) => !OBJECTS.includes(x.type));
  if (i >= 0) refuse(`Number ${i + 1}, "${N.cleanTitle(list[i].title)}": save_record is only for records of 2mem's objects: ${OBJECTS.join(", ")}. "${list[i].type}" is a kind of document. Use create_doc for it.`);
  return list;
}
// An async function, so that a refusal comes out the same way as from the others.
const saveRecords = async (s, args, approved) => { checkRecords(args); return args.changes?.length ? updateNotes(s, args, approved, { recordsOnly: true }) : createNotes(s, args, approved); };
/** The tool that changes the document with this path. */
const changerOf = (path) => (OBJECTS.includes(N.typeOfPath(path)) ? "save_record" : "update_doc");

// The old names stay for approvals that were waiting when 2mem was updated to 1.1.1.
const RUN = { create_doc: createNotes, save_record: saveRecords, update_doc: updateNotes, delete_doc: deleteNote, create_note: createNotes, update_note: updateNotes, delete_note: deleteNote };
const CHECK = { create_doc: checkCreate, save_record: checkRecords, update_doc: checkUpdate, delete_doc: checkDelete };
/** For a change that has to wait: what is wrong with it at first sight is better heard now than tomorrow. */
export function checkInput(tool, args) {
  if (!args || typeof args !== "object" || Array.isArray(args)) refuse("The input must be an object.");
  CHECK[tool](args);
}
export const ASK_LIFE = 24 * 3600;
const nowS = () => Math.floor(Date.now() / 1000);

export const SAID_NO = "The person said no. Nothing was changed.";
/** An answer is told once. After that the same call counts as a new one, or a second delete would look done when it is not. */
export const told = (s, id) => s.db.prepare("UPDATE asks SET print = print || ' told' WHERE id = ?").bind(id).run();

const lifeOf = (s) => (isAgent(s) ? AGENT_LIFE : ASK_LIFE);

const NOT_KNOWN = "GitHub cannot be reached, so 2mem cannot tell whether the first try was saved. Nothing was done now.";
/** What makes two calls the same one: not their reason, and not spaces at the end of a text. Or a no would not stick. */
const trimmed = (v) => (typeof v === "string" ? v.trimEnd() : Array.isArray(v) ? v.map(trimmed) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, trimmed(x)])) : v);
const sameCall = ({ reason, ...rest }) => trimmed(rest);

/** Run a change; when it needs the owner's yes, keep it and return the question instead. */
export async function runChange(s, tool, args) {
  if (tool === "update_doc" && !isAgent(s) && answeredIn(args).length) return answerInChat(s, args.changes);
  const print = s.call = await sha256(JSON.stringify([s.app.id, tool, sameCall(args)]));
  s.again = againIn(args);
  // The same call again, after the owner answered, is how an AI learns what came of it. And after an answer that got lost.
  const [[last], [begun]] = (await s.db.batch([s.db.prepare("SELECT id, state, result FROM asks WHERE print = ? AND state IN ('done', 'declined', 'failed') AND created > ? ORDER BY state = 'done' DESC, created DESC LIMIT 1").bind(print, nowS() - lifeOf(s)),
    s.db.prepare("SELECT title, closed, at FROM saves WHERE print = ? AND paths <> '[]'").bind(print)])).map((r) => r.results);
  const already = async (title) => {
    s.print = print; s.committed = title; s.touched ??= !!begun?.closed;
    await s.db.batch(saveArrived(s));
    return { text: `Already saved: "${title}". The first try had arrived after all, so nothing was done a second time.` };
  };
  if (begun) {
    s.earlier = { mark: await callLine(print, begun.at), at: begun.at };
    const there = await didArrive(s, s.earlier.mark, begun.at);
    if (there === null) throw new GitHubError(NOT_KNOWN, 503);
    if (there) return already(begun.title);
  }
  if (last) {
    // An agent comes back with the same idea every night. The owner said no once, and that is enough.
    if (!isAgent(s) || last.state !== "declined") await told(s, last.id);
    // It was carried out as the owner, so what came of it can name documents an agent may not see. Those stay for the owner.
    if (last.state === "failed") refuse(isAgent(s) ? "The person said yes, but it could not be saved, so nothing was changed. The reason is on their 2mem page. Go on with your other work." : last.result);
    return last.state === "done" ? { text: `The person said yes and it is done.\n\n${isAgent(s) ? last.result.split("\n\n")[0] : last.result}` } : { error: true, text: SAID_NO, no: last.id };
  }
  s.print = print;
  try { return { text: await RUN[tool](s, args) }; } catch (e) {
    if (e instanceof Arrived) return already(begun?.title ?? nameOf(tool, args));
    // It lost to another save, and the newer documents do not allow it: that is an answer, so nothing is left to look after.
    const answered = e instanceof NeedsOwner || e instanceof N.Refusal || e instanceof Hidden;
    if (answered && s.noted) await saveSettled(s.db, print).run().catch((x) => console.warn("save not settled", String(x?.message ?? x)));
    if (!answered) await saveFailed(s, tool, args);
    if (!(e instanceof NeedsOwner)) throw e;
    // What a yes runs is what the owner is shown: with the name the document gets, when that is another one than was sent.
    return { ask: { ...(await keepAsk(s, { kind: tool, print, title: e.title, detail: e.detail, args: { ...(e.args ?? args), about: e.about }, shas: e.shas, strict: e.strict })), hint: e.hint, suggested: isAgent(s) } };
  }
}

export async function keepAsk(s, { kind, print, title, detail, args = {}, shas = {}, strict = 0 }) {
  const state = isAgent(s) ? "suggested" : "waiting";
  const open = await s.db.prepare("SELECT id, title FROM asks WHERE print = ? AND state IN (?, 'accepted') AND shas = ? AND created > ?")
    .bind(print, state, JSON.stringify(shas), nowS() - lifeOf(s)).first();
  if (open) return open;
  // One that takes the place of an earlier version of itself needs no room of its own.
  const full = isAgent(s) && !await s.db.prepare("SELECT 1 FROM asks WHERE print = ? AND state = 'suggested'").bind(print).first() && await tooManySuggestions(s);
  if (full) refuse(full);
  const ask = { id: secret(16), title };
  await s.db.batch([
    // The same suggestion about an older version of a document: its place is taken by the new one.
    s.db.prepare("DELETE FROM asks WHERE print = ? AND state = 'suggested'").bind(print),
    s.db.prepare("INSERT INTO asks (id, app, kind, print, title, detail, args, shas, state, result, created, strict) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?)")
      .bind(ask.id, s.app.id, kind, print, title, detail, JSON.stringify(args), JSON.stringify(shas), state, nowS(), strict)]);
  return ask;
}

const OPEN = ["waiting", "suggested", "accepted"];
/** One question or suggestion, as long as it still counts. */
export const openAsk = async (db, id) => {
  const ask = await db.prepare("SELECT * FROM asks WHERE id = ?").bind(id).first();
  return ask && (ask.app === UPKEEP || ask.created > nowS() - (ask.state === "waiting" ? ASK_LIFE : AGENT_LIFE)) ? ask : null;
};

/**
 * The owner answered in a chat with their own AI, which could make these changes itself just as well. What only the owner
 * can allow stays for their own page. Returns { text, lost, waits }. `lost`: why an answer could not be carried out. `waits`:
 * something the owner accepted is not saved yet. An answer that is carried out at night goes by those, see waiting.js.
 */
async function answerInChat(s, changes) {
  const picked = { accepted: [], refused: [] }, before = { saved: [], saving: [], refused: [], failed: [] }, about = await aboutAsks(s, answeredIn({ changes }));
  const named = (list) => list.map((a) => (a.strict === 2 && !s.open ? "one about something confidential" : a.title)).join("; ");
  for (const c of changes) {
    const id = SUGGESTION.exec(c?.doc)?.[1], [edit, ...more] = Array.isArray(c?.edits) ? c.edits : [];
    if (!id) refuse("Answer suggestions in a call of their own, without other changes.");
    if (more.length || edit?.op !== "set" || edit.field !== "status" || !Object.hasOwn(picked, edit.value)) refuse('A suggestion takes one edit: set the field status to "accepted" or "refused", as the person said.');
    const ask = await openAsk(s.db, id);
    if (ask && about.get(id)?.closed) ask.strict = 2;
    // The same answer again, such as after a call whose answer got lost: nothing is wrong, and nothing is left to do.
    const same = edit.value === "refused" ? { declined: "refused" } : { done: "saved", accepted: "saving", working: "saving", failed: "failed" };
    if (Object.hasOwn(same, ask?.state ?? "")) { before[same[ask.state]].push(ask); continue; }
    // What was accepted and is not being saved yet can still be taken back.
    if (ask?.state !== "suggested" && !(ask?.state === "accepted" && edit.value === "refused")) refuse(`${c.doc} no longer waits for an answer. find_docs with type suggestion lists what does.`);
    if (ask.strict && edit.value === "accepted") refuse(`Only the person can say yes to this one, on their own page: ${s.origin}/approve/${id}`);
    if (cutInChat(ask) && edit.value === "accepted") refuse(`"${ask.title}" is too long to be shown whole in a chat, so the person can say yes to it only on their own page, where they can read it: ${s.origin}/approve/${id}`);
    picked[edit.value].push(ask);
  }
  const r = picked.refused.length && await sayNo(s, picked.refused.map((a) => a.id), `Answered in a chat, as ${s.app.name} says`);
  const late = r && r.refused < picked.refused.length ? tooLate(r) : "";
  const no = late || r.checking ? `Refused: ${r.refused}. ${tooLate(r)}` : r && `Refused: ${named(picked.refused)}. Nothing of that was changed.`;
  const [one] = picked.accepted;
  let ok = "", waits = picked.accepted.length > 1 || before.saving.length > 0;
  const lost = [late, ...before.failed.map((a) => a.result)].filter(Boolean);
  if (picked.accepted.length === 1) {
    const { id, name } = await whoAsked(s.db, one.app) ?? {};
    // As on the owner's page: what a disconnected agent suggested is not carried out under nobody's name.
    const r = id ? await answerAsk({ ...s, app: { id, name, agent: "" }, open: false, via: s.app.name }, one.id, true) : { state: "gone", text: "The agent that suggested this is no longer connected, so nothing was changed." };
    const later = ["accepted", "working"].includes(r.state);
    waits ||= later;
    if (r.state === "done") s.settled = named([one]);
    ok = r.state === "done" ? `Accepted.\n\n${r.text}` : later ? `Accepted, but not saved yet. ${r.text}` : `Accepted, but NOT SAVED: ${r.text}`;
    if (r.state !== "done" && !later) lost.push(r.text);
  } else if (one) {
    await accept(s.db, picked.accepted.map((a) => a.id), s.app.name);
    ok = `Accepted: ${picked.accepted.map((a) => a.title).join("; ")}. 2mem saves them now, one a minute. If one cannot be saved, it says so.`;
  }
  const again = [before.saved.length && `Accepted before, and saved: ${named(before.saved)}.`, before.saving.length && `Accepted before, and being saved: ${named(before.saving)}. If it cannot be saved, 2mem says so.`,
    before.refused.length && `Refused before: ${named(before.refused)}. Nothing of that was changed.`, ...before.failed.map((a) => `Accepted before, but NOT SAVED: ${named([a])}.${a.strict === 2 && !s.open ? "" : ` ${a.result}`}`)].filter(Boolean).join("\n");
  return { text: [ok, no, again].filter(Boolean).join("\n\n"), lost: lost.join(" "), waits };
}

/** Is this a link that 2mem is to make? */
const isLink = (ask) => ask.app === UPKEEP && ask.print.startsWith("link ");
/**
 * Where its two documents are now: [the one that gets the link, the one it leads to], with null for one that is gone. By
 * their ids: since the owner chose the link, one can have been renamed, and another document can have got its old name.
 */
async function linkNow(s, ask) {
  const { about, ids = [] } = JSON.parse(ask.args);
  const { results } = await s.db.prepare("SELECT path, id FROM documents WHERE path IN (?1, ?2) OR id IN (?3, ?4)").bind(...about, ids[0] ?? null, ids[1] ?? null).all();
  return about.map((path, i) => {
    const same = results.filter((d) => (ids[i] ? d.id === ids[i] : d.path === path));
    return (same.find((d) => d.path === path) ?? (same.length === 1 ? same[0] : null))?.path ?? null;
  });
}
const NOT_THERE = "Nothing was changed, because one of the two documents is not there any more under that name, or cannot be read.";
/** What to add to the reason why a link could not be made. */
async function backOnList(s, ask) {
  const link = await linkNow(s, ask);
  return link.every(Boolean) && await offerAgain(s, link) ? " It is among the possible links again." : "";
}

/** The owner answered, on their own page or, for a suggestion that allows it, in a chat. */
export async function answerAsk(s, id, yes) {
  const ask = await openAsk(s.db, id);
  if (!ask) return { state: "gone", text: "This question is no longer open. Ask the AI to try again." };
  if (ask.state === "working") return { state: "working", text: BUSY };
  if (!OPEN.includes(ask.state)) return { state: ask.state, text: ask.result };
  const wanted = s.meta.ledger || ask.state !== "waiting", suggested = ask.state !== "waiting";
  // The owner's yes is what allows it now, not what the agent was granted.
  s = { ...s, ...(isAgent(s) && { app: { ...s.app, agent: "" } }), touched: undefined, answer: id, suggested };
  // A document can have become confidential since it was suggested. On their own page the owner can still say yes to it.
  const closed = wanted && !!(await aboutAsks(s, [id])).get(id)?.closed;
  if (closed && suggested && !s.via) s.open = true;
  const before = workOf(s.meta)[id], work = { from: suggested ? "suggested" : "waiting", since: before?.since ?? nowS(), at: nowS(), tries: (before?.tries ?? 0) + 1 };
  // While it waits to be saved, the result of a suggestion says in whose chat the owner said yes.
  const [claim] = (await s.db.batch([...(yes ? [setWorking(s.db, id, work, ask.state)] : []), s.db.prepare("UPDATE asks SET state = ?, result = ? WHERE id = ? AND state = ?").bind(yes ? "working" : "declined", yes && suggested ? s.via ?? "" : "", id, ask.state)])).slice(-1);
  if (!claim.meta.changes) return { state: "working", text: BUSY };
  const finish = async (state, text) => {
    const shut = closed || !!s.touched || !!s.open;
    if (state === "failed" && isLink(ask)) text += await backOnList(s, ask);
    await s.db.batch([s.db.prepare("UPDATE asks SET state = ?, result = ? WHERE id = ?").bind(state, text, id), ...(yes || before ? [saveSettled(s.db, ask.print), ...endWorking(s.db, id)] : [])]);
    // An earlier yes that was not carried out has been told. This is the answer to that, and to the message that this waits.
    const old = s.meta.findings?.includes(id) ? JSON.parse(s.meta.findings).items.map((i) => i.key).filter((k) => k.startsWith(`answer ${id} `) || k === questionKey(id)) : [];
    if (old.length) await markSeen(s.db, old);
    if (wanted) {
      await writeDown(s, { what: { done: "accepted", failed: "failed" }[state] ?? "declined", title: ask.title, why: state === "failed" ? text : s.via ? `Answered in a chat, as ${s.via} says` : "Answered by the owner", closed: shut }, true);
    }
    return { state, text, closed: shut };
  };
  if (!yes) {
    // A yes from before can have been tried already, see `sayNo`.
    const there = before ? await wasSaved(s, id, before) : false;
    if (there) return finish("done", tooLate({ done: 1 }));
    if (ask.app === UPKEEP) await rememberNo(s.db, [ask.print]);
    const r = await finish("declined", there === null ? tooLate({ checking: 1 }) : "You said no. Nothing was changed.");
    if (there === null) await lookSoon(s.db, id, before, "declined").run();
    return r;
  }
  if (ask.kind === "open") {
    const { meta } = await s.db.prepare("UPDATE apps SET open_until = ? WHERE id = ? AND confidential = 1").bind(nowS() + OPEN_FOR, ask.app).run();
    return meta.changes ? finish("done", "Your confidential documents are open to this AI for one hour.") : finish("failed", "This AI is not allowed to read confidential documents.");
  }
  s.print = ask.print;
  let text, saved = false;
  try {
    // An earlier try can have arrived after all, although GitHub's answer did not. While that is not known, it is not done again.
    if (before) saved = await wasSaved(s, id, work);
    if (saved === null) notNow("GitHub could not be reached.");
    // What 2mem suggests is either a small change that also fits a newer version, or a big one for exactly the versions it is about.
    const run = { ...RUN, join: joinDocs, split: splitDoc, advice: () => "Good. This is off the list." }[ask.kind];
    const args = JSON.parse(ask.args);
    s.again = againIn(args);
    if (isLink(ask) && !saved) {
      const link = await linkNow(s, ask);
      if (!link.every(Boolean)) refuse(NOT_THERE);
      const [{ edits: [edit] }] = args.changes;
      args.about = link; args.changes = [{ doc: `/${link[0]}`, edits: [{ ...edit, value: { ...edit.value, path: `/${link[1]}` } }] }];
      // Links are made one a minute, so one of the two can have become confidential since. In an ordinary document, the link
      // would tell every AI the name of a confidential one.
      s.must = async () => {
        // Nobody looked yet whether that one was confidential at its end.
        if ((await linkNow(s, ask)).some((p, i) => p !== link[i])) { s.touched = true; refuse(NOT_THERE); }
        const known = await closedOf(s, link);
        if (!known.get(link[1]) || known.get(link[0])) return;
        s.touched = true;
        refuse("Nothing was changed, because the document it leads to is confidential now. The link would tell all your AIs its name.");
      };
    }
    // A link the owner chose on their page: that was their yes, whatever the document says now.
    text = saved ? ARRIVED : isLink(ask) ? await run(s, args).catch((e) => {
      if (!(e instanceof NeedsOwner)) throw e;
      return args.by === "owner" ? run(s, args, e.shas) : refuse("Nothing was changed, because the document needs your yes for every change by now.");
    })
      : await run(s, args, ask.app === UPKEEP && !ask.strict ? undefined : JSON.parse(ask.shas));
    saved ||= !!s.committed;
  } catch (e) {
    const known = e instanceof N.Refusal || e instanceof Hidden || e.name === "GitHubError" || e.status;
    if (!known) console.error("approved change failed", e?.stack ?? e);
    // Only what went to GitHub can have arrived.
    if (saved !== null) saved = !!s.committed || (!!s.onItsWay && await wasSaved(s, id, work));
    if (saved) text = s.committed ? `Saved: ${s.committed}.` : ARRIVED;
    // GitHub is away for a moment, or something else is being saved. Nobody waits for the answer to a suggestion, so it is
    // done again in a minute, a few times.
    const again = suggested && (!known || e.later || e.status >= 500 || e.status === 429);
    if (!saved && again && work.tries < MOST_TRIES) {
      await s.db.batch(onceMore(s.db, ask, work));
      return { state: "accepted", text: "It could not be saved just now. 2mem tries again by itself in a minute. If it cannot be saved at all, you hear about it." };
    }
    // No answer for so long can also mean that GitHub is still at it. `lookAtWorking` finds out.
    if (saved === null || (!saved && mayStillArrive(s, e))) {
      await lookSoon(s.db, id, work, "working").run();
      return { state: "working", text: UNSURE };
    }
    if (!saved && again) return finish("failed", `2mem tried it ${MOST_TRIES} times. The last time: ${e.later || e.status ? e.message : ["TimeoutError", "TypeError"].includes(e.name) ? "GitHub could not be reached." : "Something went wrong in 2mem."}`);
    if (!saved) return finish("failed", e instanceof N.Refusal ? N.forOwner(e, suggested && !isLink(ask) ? "suggested" : "asked") : "It did not work and nothing was changed. Ask the AI to try again.");
  }
  // It is saved, whatever goes wrong while that is written down. Then `lookAtWorking` does that later.
  return finish("done", text).catch((e) => { if (!saved) throw e; console.error("answer not written down", e?.stack ?? e); return { state: "done", text }; });
}

/**
 * The owner says no. What they had accepted before, and 2mem tried already, can have arrived although GitHub did not say so.
 * Then the no comes too late. While that cannot be found out, nobody says that nothing was changed, and 2mem looks again
 * later. A suggestion that was never tried costs no look. Returns what `refuseAll` returns, with `checking`: how many of those.
 */
export async function sayNo(s, ids, why) {
  const tried = Object.entries(workOf(s.meta)).filter(([id, w]) => ids.includes(id) && !w.at), unsure = [];
  for (const [id, work] of tried) {
    const there = await wasSaved(s, id, work);
    if (there) await arrivedAnyway(s, id, work);
    if (there === null) unsure.push([id, work]);
  }
  const r = await refuseAll(s.db, ids, why);
  const looks = unsure.length ? await s.db.batch(unsure.map(([id, work]) => lookSoon(s.db, id, work, "declined"))) : [];
  return { ...r, checking: looks.filter((x) => x.meta.changes).length };
}

// --- A yes that was cut off ---

const PATIENCE = 600, MOST_TRIES = 3; // seconds, far longer than any save takes
export const BUSY = "This is being handled. Look again in a moment. If it broke off, 2mem notices that within about a quarter of an hour, or when its pause for the day is over, and then does it again or asks you again.";
const ARRIVED = "The change is saved.";
const workOf = (meta) => JSON.parse(meta.working ?? "{}");
/** The line in the history by which 2mem recognizes the save that came of an answer. */
const answerLine = (id) => `Answer ${id.slice(0, 12)}`;
const wasSaved = (s, id, work) => didArrive(s, answerLine(id), work.since);
export const UNSURE = "2mem is checking whether it was saved, because GitHub did not answer. Look again in a few minutes.";
/** To be looked at by `lookAtWorking` in about three minutes, when GitHub is done with it for certain. */
const lookSoon = (db, id, work, state) => setWorking(db, id, { ...work, at: nowS() - PATIENCE + 180 }, state);
/** One that has been carried out for too long to be still going on. Costs nothing: `meta` is there already. */
export const cutOff = (meta) => (meta.working ? Object.entries(workOf(meta)).find(([, w]) => w.at && w.at < nowS() - PATIENCE)?.[0] : undefined);

/** Back among what the owner accepted. The entry stays, without the moment, because it counts the tries. */
const onceMore = (db, ask, { at, ...work }) => [setWorking(db, ask.id, work, "working"), db.prepare("UPDATE asks SET state = 'accepted' WHERE id = ? AND state = 'working'").bind(ask.id),
  saveSettled(db, ask.print), setMeta(db, "accepted", "yes")];

/** It turned out later that it was saved. Written down as if it had been said at once. */
async function arrivedAnyway(s, id, work) {
  const { closed } = (await aboutAsks(s, [id])).get(id), ask = await s.db.prepare("SELECT title, print, result FROM asks WHERE id = ?").bind(id).first();
  await s.db.batch([s.db.prepare("UPDATE asks SET state = 'done', result = ? WHERE id = ?").bind(ARRIVED, id), saveSettled(s.db, ask.print), ...endWorking(s.db, id)]);
  await writeDown(s, { what: "accepted", title: ask.title, why: ask.result ? `Answered in a chat, as ${ask.result} says` : "Answered by the owner", closed }, s.meta.ledger || work.from !== "waiting");
}

/**
 * In the background: the run that carried out a yes was cut off, by Cloudflare or by the used-up allowance. When the change
 * arrived, all is well. When not, an accepted suggestion is done again, and a question is asked again.
 */
export async function lookAtWorking(db, meta, session) {
  const id = cutOff(meta), work = workOf(meta)[id], ask = await db.prepare("SELECT * FROM asks WHERE id = ?").bind(id).first();
  if (!["working", "declined"].includes(ask?.state)) return db.batch(endWorking(db, id));
  const name = (await whoAsked(db, ask.app))?.name, s = session({ id: ask.app, name: name ?? "an AI" });
  const end = (state, text) => db.batch([db.prepare("UPDATE asks SET state = ?, result = ? WHERE id = ?").bind(state, text, id), saveSettled(db, ask.print), ...endWorking(db, id)]);
  // The hour for confidential documents may have begun or not. The AI that needs it asks again.
  if (ask.kind === "open") return end("failed", "It broke off. Ask the AI to try again.");
  const { closed } = (await aboutAsks(s, [id])).get(id), there = await wasSaved(s, id, work);
  if (there === null) return; // GitHub is away, so this is for the next run
  // The owner said no after a try of which nobody knew whether it had arrived, see `sayNo`.
  if (ask.state === "declined") {
    if (!there) return db.batch([saveSettled(db, ask.print), ...endWorking(db, id)]);
    await end("done", ARRIVED);
    return keep(db, [{ key: `suggestion ${id}`, closed, text: `You said no to "${ask.title}"${name ? ` from ${name}` : ""}, but it had been saved before that. To undo it, ask your AI to bring back the earlier version.` }]);
  }
  if (there) return arrivedAnyway(s, id, work);
  if (work.from !== "waiting") {
    if (work.tries < MOST_TRIES) return db.batch(onceMore(db, ask, work));
    const why = `2mem tried it ${MOST_TRIES} times, and it was cut off each time.${isLink(ask) ? await backOnList(s, ask) : ""}`;
    await end("failed", why);
    return keep(db, [{ key: `suggestion ${id}`, closed, text: `You accepted "${ask.title}"${name ? ` from ${name}` : ""}, but it could not be saved: ${why}` }]);
  }
  await db.batch([
    // The AI may have asked again in the meantime. Then that question is the one to answer.
    db.prepare("DELETE FROM asks WHERE id = ?1 AND EXISTS (SELECT 1 FROM asks o WHERE o.print = asks.print AND o.id <> ?1 AND o.state = 'waiting' AND o.created > ?2)").bind(id, nowS() - ASK_LIFE),
    db.prepare("UPDATE asks SET state = 'waiting', result = '', created = ? WHERE id = ?").bind(nowS(), id), saveSettled(db, ask.print), ...endWorking(db, id)]);
  await keep(db, [{ key: `answer ${id} ${work.at}`, closed, text: `Your yes was not carried out: "${ask.title}". It broke off, and nothing was changed. It is on your 2mem page again, under "Waiting for your answer", for 24 hours. If you still want it, say yes once more.` }]);
}
