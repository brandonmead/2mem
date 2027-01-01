// What happens behind the menu on the owner's page: the ledger, the log, possible links, the settings and new documents. The
// owner is signed in by now, and every form came from this page. Every save goes through the same checks as one from an AI.
import { countSuggestions, inWords } from "./agents.js";
import { ANSWERS, answerIt, tomorrow } from "./announce.js";
import { canComeFirst, coming, dates, yearAhead } from "./calendar.js";
import { note, eventsFor } from "./events.js";
import { oneLine, saysAll, typeFile, valuesOf, withSettings } from "./forms.js";
import { answerLinks, countLinks, openLinks } from "./hints.js";
import { countPast, kept, ledgerTypes, onBoard, ordered, past, placesFor } from "./ledger.js";
import * as D from "./manage.js";
import { catchUp } from "./map.js";
import { MAX_NEW_TEXT, Refusal, SETTINGS_PATH, TYPES, areaKey, fold, forOwner, headingsTwice, listed, parseSettings } from "./note.js";
import * as O from "./owner.js";
import { message, openAreasPage } from "./pages.js";
import { addType, asOwner, changeSettings, createNotes, readSettings, updateAsOwner } from "./save.js";
import { STARTER } from "./starter.js";
import { localDay, localTime } from "./time.js";
import { withFile } from "./types.js";
import { settingsOf } from "./upkeep.js";
import { useToday } from "./use.js";

const PAIRS = 25, IN_COLUMN = 20, ENTRIES = 25, EVENTS = 50, IN_ORDER = 100;
const saidTo = (c) => { const said = O.said(c); return said ? { said, headers: O.saidOnce } : {}; };
const pageNo = (c) => Math.min(1000, Math.max(1, Math.floor(Number(c.url.searchParams.get("page"))) || 1));
/** How much waits as a suggestion, of each kind and in all. */
export async function waiting(c, links) {
  const [n, l] = await Promise.all([countSuggestions(c.db), links ?? countLinks(c.session(undefined, true))]);
  return { ...n, links: l.total, total: n.tidy + n.agents + l.total };
}
/** The menu, for a page that needs nothing else from here. */
export const navFor = async (c, here) => ({ here, count: (await waiting(c)).total });
/** What every one of these pages needs. */
async function base(c, here, links) {
  const s = c.session(undefined, true), n = await waiting(c, links);
  return { s, nav: { here: here === "/links" ? "/suggestions" : here, count: n.total }, waiting: n, here, github: c.web, repo: c.state.repo, zone: c.meta.zone, today: localDay(new Date().toISOString(), c.meta.zone), areas: listed(s.areas), types: s.types };
}
/** What a refusal says to a person. Anything else is a fault, and goes on to where faults are handled. */
const whyNot = (e) => { if (e.status) return e.message; if (e instanceof Refusal) return forOwner(e); throw e; };
/** Above a message that says 2mem is still finding out: "Not saved" would be a guess. */
const UNKNOWN = "Not known yet";
/** Only to a page of the owner's own. */
const backTo = (v, usual) => (/^\/(?:objects|log|settings)(?:\?show=[a-z]+)?$/.test(String(v ?? "")) ? String(v) : usual);
const byOwner = (c, title, more) => note(c.session(), { what: "owner", title, ...more });
/** A type that was just made, or the ledger's own, counts from the next page on. When this fails, the next minute does it. */
const takeIn = (s) => catchUp(s).catch((e) => console.warn("new types are taken in later", String(e?.message ?? e)));

/** A button under the announcement on the first page. */
export async function answerAnnouncement(c) {
  const f = await c.request.formData(), said = String(f.get("answer") ?? ""), answer = said === "tomorrow" ? "later" : said, s = c.session(undefined, true);
  if (!ANSWERS.includes(answer)) return O.say("Nothing was changed.");
  try {
    const { again } = await answerIt(s, { id: String(f.get("id") ?? ""), answer, remind_at: said === "tomorrow" ? tomorrow(c.meta.zone) : undefined });
    await byOwner(c, s.committed[0].toLowerCase() + s.committed.slice(1));
    return O.say(again ? `It comes back ${again}.` : answer === "done" ? "Done. It is not shown again." : "It is not shown again.");
  } catch (e) { return O.say(whyNot(e)); }
}

/* Possible links */

const WHY = ["mentions", "resembles"];
export async function links(c) {
  const s = c.session(undefined, true), count = await countLinks(s), why = WHY.includes(c.url.searchParams.get("why")) ? c.url.searchParams.get("why") : "";
  // After the last ones of a page were answered, there may be no such page any more.
  const at = Math.min(pageNo(c), Math.max(1, Math.ceil((why ? count[why] : count.total) / PAIRS)));
  return D.linksPage({ ...await base(c, "/links", count), count, why, at, size: PAIRS, itself: settingsOf(c.meta).exact, rows: await openLinks(s, PAIRS, { why, skip: (at - 1) * PAIRS }) }, saidTo(c));
}
export async function answeredLinks(c) {
  const f = await c.request.formData(), one = f.get("one-yes") ?? f.get("one-no"), here = f.get("here") === "yes", why = WHY.includes(f.get("why")) ? f.get("why") : "";
  const pairs = (one ? [one] : f.getAll("link").slice(0, 50)).map((l) => String(l).split(" > ")).filter((l) => l.length === 2), to = `/links${why && `?why=${why}`}`;
  if (!pairs.length) return message("Nothing was chosen", "Nothing was changed, because you did not choose anything. Go back, mark the pairs you want to answer, and press the button again.", { back: [to, "Back to the possible links"] });
  const yes = one ? f.has("one-yes") : f.get("answer") === "yes", n = await answerLinks(c.session(), pairs, yes);
  if (here) return Response.json({ done: true, text: !n ? "Answered already, such as in another tab." : yes ? "2mem links these two now." : "Ignored." }, { headers: { "Cache-Control": "no-store" } });
  return O.say(!n ? "Nothing more to do: these were answered already, such as in another tab." : yes ? `2mem makes ${n === 1 ? "this link" : `these ${n} links`} now, one a minute. You do not have to wait.` : `Ignored: ${n === 1 ? "1 possible link" : `${n} possible links`}.`, to);
}

/* Objects */

export async function ledger(c, wrong, heading) {
  const d = await base(c, "/objects");
  if (!c.meta.ledger) return D.ledgerOffPage(d);
  const asked = c.url.searchParams.get("show") ?? c.show, show = [...D.LEDGER_TABS.map(([k]) => k), "past", "order"].includes(asked) ? asked : "item", at = pageNo(c), size = show === "order" ? IN_ORDER : ENTRIES;
  const only = show === "event" && ["compliance", "meeting", "other", "over", "dates"].includes(c.url.searchParams.get("kind")) ? c.url.searchParams.get("kind") : "";
  const what = only === "dates" ? { only, ...await dates(d.s, {}, d.today, yearAhead(d.s)) } : show === "event" ? { only, ...await coming(d.s, {}, ENTRIES, (at - 1) * ENTRIES, only === "over" ? { over: true } : { kind: only }) } : show === "order" ? await ordered(d.s, size, (at - 1) * size) : show === "item" ? { board: await onBoard(d.s, {}, IN_COLUMN), past: await countPast(d.s) } : show === "past" ? await past(d.s, ENTRIES, (at - 1) * ENTRIES) : await kept(d.s, show, ENTRIES, (at - 1) * ENTRIES);
  // Right after the ledger was switched on, or after many files came in, 2mem has not seen all of them yet.
  const { done = 0, total = 0 } = JSON.parse(c.meta.progress ?? "{}");
  return D.ledgerPage({ ...d, ...what, show, at, size, wrong, heading, reading: done < total ? { done, total } : null }, saidTo(c));
}
const PAST = "/objects?show=past", ORDER = "/objects?show=order";
const MOVED = { queued: "is on your list to do", active: "is being worked on", waiting: "is waiting", done: "is done", dropped: "is dropped" };
const NOW = { queued: "to do", active: "being worked on", waiting: "waiting", done: "done", dropped: "dropped" };
/** A button under a task: another state, or the fields that were filled in there. */
export async function changeTask(c) {
  const f = await c.request.formData(), path = String(f.get("path") ?? ""), status = String(f.get("status") ?? "");
  const move = f.get("move") === "yes", change = move || f.get("edit") === "yes", to = [PAST, ORDER, "/"].includes(f.get("to")) ? f.get("to") : "/objects";
  // What went wrong is said above the page it was done on.
  if (to === ORDER) c.show = "order";
  if (/^event\/.+\.md$/.test(path)) return changeEvent(c, f, path, status);
  if (!/^item\/.+\.md$/.test(path) || !(Object.hasOwn(MOVED, status) || change)) return ledger(c, "2mem did not understand which task this is about, so nothing was changed. Try again from this page.");
  const row = await c.db.prepare("SELECT title, status FROM documents WHERE path = ?").bind(path).first();
  if (!row) return ledger(c, "This task is not there any more, so nothing was changed.");
  // The page can be old: an AI may have finished this task, or given it another day, since it was opened.
  const stale = (now) => (!change && f.has("from") && fold(f.get("from")) !== fold(now) ? `Nothing was changed, because "${row.title}" ${MOVED[now] ?? `has the status ${now}`} by now. Below is how it is.` : "");
  if (stale(row.status)) return ledger(c, stale(row.status));
  const typed = move ? [] : ["due", "importance", "next_move"].filter((k) => oneLine(f.get(k), 200) !== oneLine(f.get(`was ${k}`), 200));
  let place = null;
  if (move) {
    const asked = oneLine(f.get("place"), 20);
    if (asked && !/^[1-9]\d{0,5}$/.test(asked)) return ledger(c, `"${asked}" is not a place in your order. Type a whole number from 1 up, or nothing.`);
    if (["done", "dropped", "suggested"].includes(row.status)) return ledger(c, `Only an open task has a place in your order, and "${row.title}" ${MOVED[row.status] ?? "is only suggested"}.`);
    try { place = { asked, ...(asked && (await placesFor(c.session(undefined, true), [{ path, place: asked }])).get(path)) }; } catch (e) { return ledger(c, whyNot(e)); }
  }
  if (change && !typed.length && (!place || (place.place && place.place === place.was))) return O.say("Nothing was changed.", to);
  const edits = place ? [{ op: "set", field: "rank", value: place.asked }] : change ? typed.map((field) => ({ op: "set", field, value: oneLine(f.get(field), 200) })) : [{ op: "set", field: "status", value: status }];
  const s = c.session(undefined, true);
  // The same once more with what is on GitHub now, which 2mem can be a minute behind.
  s.must = (p) => { const now = p.write.find((w) => w.path === path)?.old?.fields.status; if (now && stale(now)) throw new Refusal(stale(now)); };
  try {
    const { unsure } = await updateAsOwner(s, { reason: "Changed on the 2mem page", changes: [{ doc: `/${path}`, edits }] });
    if (unsure) return ledger(c, unsure, UNKNOWN);
  } catch (e) {
    // That a step is not possible from where the task is now says less than that it was changed in the meantime.
    const now = e instanceof Refusal && await c.db.prepare("SELECT status FROM documents WHERE path = ?").bind(path).first();
    return ledger(c, (now && stale(now.status)) || whyNot(e));
  }
  const { title } = row;
  await byOwner(c, change ? `changed the task ${title}` : `set the task ${title} to ${NOW[status]}`, { closed: !!s.touched });
  return O.say(place ? (place.place ? `"${title}" is number ${place.place} in your order.` : `"${title}" has no number any more.`) : change ? `Saved: ${title}` : `"${title}" ${MOVED[status]}.`, to);
}

/** A button under an event. 2mem works out the next date of one that repeats, and says which. */
async function changeEvent(c, f, path, status) {
  c.show = "event";
  const edit = String(f.get("edit") ?? ""), change = ["yes", "show", "move", "skip"].includes(edit), to = f.get("to") === "/" ? "/" : "/objects?show=event", row = await c.db.prepare("SELECT title, status, coalesce((SELECT value FROM facts WHERE path = ?1 AND name = 'date'), '') AS date, coalesce((SELECT value FROM facts WHERE path = ?1 AND name = 'exceptions'), '') AS exceptions FROM documents WHERE path = ?1").bind(path).first();
  if (!row) return ledger(c, "This event is not there any more, so nothing was changed.");
  if (!change && !["done", "skipped", "cancelled", "planned"].includes(status)) return ledger(c, "2mem did not understand what to do with this event, so nothing was changed. Try again from this page.");
  const from = String(f.get("from") ?? ""), on = String(f.get("on") ?? ""), date = oneLine(f.get("date"), 20), done = oneLine(f.get("done_on"), 20);
  // An AI may have said that it is done already. Then this would finish the one after it as well.
  const stale = (now) => { const day = String(now.date ?? "").slice(0, 10); return fold(String(now.status ?? "")) !== fold(from) || day !== on ? `Nothing was changed, because "${row.title}" was changed since you opened the page: it is ${now.status} now${day && `, with the date ${day}`}. Below is how it is.` : ""; };
  if (stale(row)) return ledger(c, stale(row));
  if (edit === "yes" && date === on) return O.say("Nothing was changed.", to);
  const one = oneLine(f.get("one"), 20), other = oneLine(f.get("other"), 20), single = ["move", "skip"].includes(edit), had = row.exceptions.split("\n").filter(Boolean);
  if (edit === "move" && !other) return ledger(c, "Nothing was changed. Choose the new day first, or press Skip it.");
  const s = c.session(undefined, true);
  // The same once more with what is on GitHub now, which 2mem can be a minute behind.
  s.must = (p) => {
    const now = p.write.find((w) => w.path === path)?.old?.fields; if (!now) return;
    if (stale(now)) throw new Refusal(stale(now));
    if (single && [now.exceptions ?? []].flat().join("\n") !== had.join("\n")) throw new Refusal(`Nothing was changed, because other dates of "${row.title}" were changed a moment ago. Try again.`);
  };
  const edits = single ? [["exceptions", [...had.filter((x) => !x.startsWith(one)), edit === "skip" ? `${one} skipped` : `${one} to ${other}`]]] : edit === "show" ? [["show", f.get("show") === "year" ? "year" : "next"]] : change ? [["date", date]] : [["status", status], ...(status === "done" && done ? [["last_done", done]] : [])];
  try {
    const { unsure } = await updateAsOwner(s, { reason: "Changed on the 2mem page", changes: [{ doc: `/${path}`, edits: edits.map(([field, value]) => ({ op: "set", field, value })) }] });
    if (unsure) return ledger(c, unsure, UNKNOWN);
  } catch (e) { return ledger(c, whyNot(e)); }
  await byOwner(c, single ? `changed one date of the event ${row.title}` : edit === "show" ? `changed which dates of the event ${row.title} are shown` : change ? `gave the event ${row.title} another date` : `set the event ${row.title} to ${status}`, { closed: !!s.touched });
  return O.say(s.dated?.length ? s.dated.join(" ") : single ? (edit === "skip" ? `"${row.title}" is left out on ${one}.` : `"${row.title}" is on ${other} instead of ${one}.`) : change ? `Saved: ${row.title}` : `"${row.title}" is ${status}.`, to);
}

/* The log */

export async function log(c) {
  const d = await base(c, "/log"), q = c.url.searchParams, what = oneLine(q.get("what"), 20), words = oneLine(q.get("q"), 100), at = pageNo(c);
  const { rows, more } = await eventsFor(d.s, { query: words, what, limit: EVENTS, page: at });
  if (!c.meta.ledger && !rows.length && !what && !words && at === 1) return D.logOffPage(d);
  const names = JSON.stringify([...new Set(rows.flatMap((e) => e.title.split(D.NAMED).filter((_, i) => i % 2).map(D.bare)))]);
  // A title that two documents have leads to neither.
  const found = names === "[]" ? [] : (await c.db.prepare("SELECT title AS name, min(path) AS path, title FROM documents WHERE title IN (SELECT value FROM json_each(?1)) GROUP BY title HAVING count(*) = 1 UNION ALL SELECT path, path, title FROM documents WHERE path IN (SELECT value FROM json_each(?1))").bind(names).all()).results;
  return D.logPage({ ...d, docs: new Map(found.map((x) => [x.name, x])), on: !!c.meta.ledger, what, q: words, at, rows, more }, saidTo(c));
}

/* A new document */

const agentsOf = async (c) => (await c.db.prepare("SELECT agent FROM apps WHERE agent <> '' ORDER BY agent").all()).results.map((a) => a.agent);
/** The kind that was asked for, or null. A ledger that is off has none of its types. */
const typeFor = (d, name) => D.canMake(d).find((t) => t.name === name) ?? null;
const comesFirst = (d, type) => (type?.ledger && type.name === "event" ? canComeFirst(d.s) : []);
const usualBack = (c, type) => (type?.ledger ? (type.name === "item" ? "/objects" : `/objects?show=${type.name}`) : "/");

export async function blank(c) {
  const d = await base(c, ""), type = typeFor(d, c.url.searchParams.get("type"));
  return D.newPage({ ...d, type, agents: await agentsOf(c), before: await comesFirst(d, type), back: usualBack(c, type) });
}
/** What was chosen for a grant, put into `values`. Returns what is missing. An empty list would mean "all of them", so that is only so when it was chosen in those words. */
function grantFrom(f, d, values) {
  const open = d.areas.filter((a) => !a.confidential).map((a) => a.name), until = String(f.get("f.until") ?? ""), write = f.get("f.access") === "write";
  values.in = f.getAll("in").map(String); values.of = f.getAll("of").map(String);
  if (f.get("which") !== "all" && !values.in.length) return "Choose the areas this grant is for, or choose every area.";
  if (f.get("kinds") !== "all" && !values.of.length) return "Choose the types of document this grant is for, or choose every type.";
  // Both at once could open more than was meant.
  if (f.get("which") === "all" && values.in.length) return "You chose every area, and also marked some. Choose \"Only these\", or take the marks away.";
  if (f.get("kinds") === "all" && values.of.length) return "You chose every type, and also marked some. Choose \"Only these\", or take the marks away.";
  if (f.get("which") !== "all" && values.in.some((a) => !open.includes(a))) return "One of these areas is confidential now, or no longer there. Choose again.";
  if (until && until < d.today) return "The last day is in the past. Choose a later one, or leave it empty.";
  if (!open.length) return "Every area you have is confidential, and an agent never sees those. Add another area in your settings first.";
  const areas = f.get("which") === "all" ? [] : values.in, types = f.get("kinds") === "all" ? [] : values.of, agent = String(f.get("f.agent") ?? "");
  values["f.areas"] = areas.join(","); values["f.types"] = types.join(",");
  values.area = areas[0] ?? open[0];
  values.title = oneLine(values.title, 150) || oneLine(`${agent} may ${write ? "read and change" : "read"}${areas.length ? `: ${areas.join(", ")}` : " all that is not confidential"}, given ${d.today}`, 150);
  values.description = `The agent ${agent} may ${inWords({ write, areas, types, until })}.`;
  return "";
}

export async function create(c) {
  const f = await c.request.formData(), d = await base(c, ""), type = typeFor(d, f.get("type"));
  if (!type) return message("Nothing was saved", "This kind of document cannot be made here now. Were objects switched off in the meantime? Go back in your browser to copy what you typed.", { back: ["/new", "Choose another kind"] });
  const values = Object.fromEntries([...f].map(([k, v]) => [k, String(v)])), wrong = type.name === "grant" && grantFrom(f, d, values), title = oneLine(values.title, 200), to = backTo(values.to, usualBack(c, type)), s = c.session(undefined, true);
  const again = async (wrong, heading) => D.newPage({ ...d, type, values, wrong, heading, agents: await agentsOf(c), before: await comesFirst(d, type), back: to });
  const list = (v) => v.split(",").map((x) => x.trim()).filter(Boolean);
  // Chosen from the list, unless it was written in words.
  if (type.ledger && type.name === "event" && values.often && !String(values["f.repeats"] ?? "").trim()) values["f.repeats"] = values.often;
  const fields = Object.fromEntries(type.fields.map((k) => { const v = String(values[`f.${k.name}`] ?? "").trim(); return [k.name, k.kind === "list" ? list(v) : k.kind === "yes_no" && v ? v === "true" : v]; }).filter(([, v]) => v !== "" && !(Array.isArray(v) && !v.length)));
  if (wrong) return again(wrong);
  if (!title) return again("Give it a title first.");
  // A short thing, such as a task, is all in its title.
  const description = oneLine(values.description) || title, body = String(values.body ?? "").replace(/\r\n/g, "\n").trim() || description;
  if (body.length > MAX_NEW_TEXT) return again(`This text has ${body.length.toLocaleString("en-US")} characters, and ${MAX_NEW_TEXT.toLocaleString("en-US")} fit in here. Save it in two documents, or give it to your AI, which can save it in parts.`);
  if (type.name === "item") {
    const { results } = await c.db.prepare("SELECT path, title, status, area FROM documents WHERE path > 'item/' AND path < 'item0' AND lower(title) = lower(?)").bind(title).all();
    const open = results.find((t) => Object.hasOwn(MOVED, t.status) && !["done", "dropped"].includes(t.status)), old = results.find((t) => ["done", "dropped"].includes(t.status)), [other] = results;
    if (open) return again(`"${open.title}" is on your list already.`);
    if (old) return openAgain(c, old, { fields, asked: new Set(Object.keys(values).filter((k) => k.startsWith("f.")).map((k) => k.slice(2))), to, same: old.area === values.area && !values.description && !values.body }, again);
    if (other) return again(other.status === "suggested" ? `An AI suggested "${other.title}" already. You can accept it under Objects.` : `There is a task "${other.title}" already, with the status "${other.status}". You find it under Finished and dropped tasks.`);
  }
  try {
    const { unsure } = await asOwner(s, () => createNotes(s, { reason: "Written on the 2mem page", docs: [{ type: type.name, title, description, area: values.area, body, ...(Object.keys(fields).length && { fields }) }] }));
    if (unsure) return again(unsure, UNKNOWN);
  } catch (e) { return again(whyNot(e)); }
  await byOwner(c, `wrote ${title}`, { closed: !!s.touched });
  if (type.name !== "grant") return O.say(`Saved: ${title}${s.dated?.length ? `. ${s.dated.join(" ")}` : ""}${s.loose?.length ? `. This stays plain text, because 2mem found no single document with that title: ${s.loose.map((t) => `[[${t}]]`).join(", ")}` : ""}`, to);
  // A grant counts only after a yes. The owner made this one themselves, on this page, so that is it.
  const made = await c.db.prepare("SELECT path FROM documents WHERE type = 'grant' AND title = ? AND status = 'asked'").bind(title).first();
  try {
    const { unsure } = await updateAsOwner(c.session(undefined, true), { reason: "Given on the 2mem page", changes: [{ doc: `/${made.path}`, edits: [{ op: "set", field: "status", value: "given" }] }] });
    if (unsure) return message("Not known yet", unsure, { back: [to, "Back to the grants"] });
  } catch (e) { return message("The grant does not count yet", `It is saved, but not given. ${whyNot(e)}`, { back: [to, "Back to the grants"] }); }
  await byOwner(c, `gave the grant ${title}`, { closed: !!s.touched });
  return O.say(`Given: ${title}`, to);
}

/** A task that comes back, such as "Call Bob": the finished one is opened again, with the day and the importance of this time. `asked`: the fields that were in the form. */
async function openAgain(c, old, { fields, asked, to, same }, again) {
  if (!same) return again(`You finished "${old.title}" before. Give this one another title, for example with the month, or open the old one again under Finished and dropped tasks.`);
  const s = c.session(undefined, true), edits = [["status", "queued"], ...["due", "importance", "next_move", "rank", ...(asked.has("agent") ? ["agent"] : [])].map((k) => [k, fields[k] ?? ""])].map(([field, value]) => ({ op: "set", field, value }));
  // An AI can have opened it again already, with a day and a next move of its own.
  s.must = (p) => { if (fold(p.write.find((w) => w.path === old.path)?.old?.fields.status ?? "") !== fold(old.status)) throw new Refusal(`"${old.title}" was changed a moment ago, so nothing was saved. Look under Objects.`); };
  try {
    const { unsure } = await updateAsOwner(s, { reason: "Opened again on the 2mem page", changes: [{ doc: `/${old.path}`, edits }] });
    if (unsure) return again(unsure, UNKNOWN);
  } catch (e) { return again(whyNot(e)); }
  await byOwner(c, `opened the task ${old.title} again`, { closed: !!s.touched });
  return O.say(`"${old.title}" was ${old.status} before, and is on your list again.`, to);
}

/* A type of the owner's own */

export const blankType = async (c) => D.typePage(await base(c, "/settings"));
export async function createType(c) {
  const f = await c.request.formData(), kinds = f.getAll("kind"), need = f.getAll("need"), s = c.session(undefined, true);
  const values = { name: oneLine(f.get("name"), 40), about: oneLine(f.get("about"), 200), steps: oneLine(f.get("steps")), fields: f.getAll("field").slice(0, 30).map((name, i) => ({ name: oneLine(name, 40), kind: String(kinds[i] ?? "text"), required: need[i] === "yes" })).filter((x) => x.name) };
  const again = async (wrong, heading) => D.typePage({ ...await base(c, "/settings"), values, wrong, heading });
  try {
    const { path, text, name } = typeFile(values);
    const { unsure, done: there } = await asOwner(s, () => addType(s, { path, text, name, title: `Add the document type ${name}`, sure: f.get("sure") === "yes" && f.get("asked") === name }));
    if (unsure) return again(unsure, UNKNOWN);
    if (there) return D.typePage({ ...await base(c, "/settings"), values, there, folder: name });
    await takeIn(s);
    await byOwner(c, `made the document type ${name}`);
    return O.say(`Your type "${name}" is ready. Write one here, or ask your AI to.`, "/settings");
  } catch (e) { return again(whyNot(e)); }
}

/* The settings */

/** The form as the settings are now or, with `want`, as it was just filled in: one mistake must not cost the rest of the work. */
async function form(c, { text, version }, wrong, want, { inText, heading } = {}) {
  const last = c.meta.checked ? JSON.parse(c.meta.checked) : null, now = valuesOf(text || STARTER[SETTINGS_PATH]), kept = (k) => want?.[k] ?? now[k];
  const values = { ...now, ...Object.fromEntries(["ledger", "every", "upkeep", "learn", "exact"].map((k) => [k, kept(k)])), add: want?.add ?? [],
    areas: now.areas.map((a) => ({ ...a, ...want?.areas[a.name], gone: !!want?.remove.includes(a.name) })), priorities: { ...now.priorities, ...want?.priorities }, limits: { ...now.limits, ...want?.limits } };
  return D.settingsForm({ ...await base(c, "/settings"), values, version, bare: !text, wrong, inText, heading, twice: headingsTwice(text), unsaved: !!want, use: useToday(c.meta), program: c.program(),
    checked: last?.checked ? `Last time, ${localTime(new Date(last.checked * 1000).toISOString(), c.meta.zone)}: ${last.text}` : "" }, saidTo(c));
}
export const settings = (c, found) => form(c, found);

/** What the form asks for. What is not in it, such as when only the ledger is switched on, stays as it is. */
function wanted(f, was) {
  // A long description comes back as it was, unless it was really changed.
  const about = (name) => { const v = oneLine(f.get(`about ${name}`), LONG), old = was.areas.find((a) => a.name === name)?.about ?? ""; return v === oneLine(old, LONG) ? old : v; };
  const text = (k) => (f.has(k) ? String(f.get(k)) : undefined), yes = (k) => (f.has(k) ? f.get(k) === "on" : undefined), one = (k, of) => (of.includes(f.get(k)) ? f.get(k) : undefined);
  const whos = f.getAll("new-who"), abouts = f.getAll("new-about"), from = (start, use) => Object.fromEntries([...f].filter(([k]) => k.startsWith(start)).map(([k, v]) => [k.slice(start.length), use(String(v))]));
  return { ledger: one("ledger", ["on", "off"]), every: one("every", ["daily", "weekly", "monthly", "off"]), upkeep: one("upkeep", ["weekly", "monthly", "off"]), learn: yes("learn"), exact: yes("exact"),
    areas: Object.fromEntries(f.getAll("area").map((name) => [String(name), { about: about(String(name)), confidential: f.get(`who ${name}`) !== "open" }])), remove: f.getAll("gone").map(String),
    // As it was typed, also without a name that can be used: it comes back in the form then.
    add: f.getAll("new").map((name, i) => ({ name: oneLine(name, 60), about: oneLine(abouts[i]), confidential: whos[i] !== "open" })).filter((a) => a.name || a.about),
    priorities: from("first ", (v) => v), limits: from("limit ", Number) };
}

const LONG = MAX_NEW_TEXT;

export async function saveForm(c, f) {
  const s = c.session(), to = backTo(f.get("to"), "/settings"), found = await readSettings(s), was = found.text || STARTER[SETTINGS_PATH];
  const now = valuesOf(was), want = wanted(f, now), again = (wrong, more) => form(c, found, wrong, want, more);
  for (const [k, n] of Object.entries(want.limits)) if (!(Number.isInteger(n) && n > 0)) delete want.limits[k];
  if (f.has("version") && String(f.get("version")) !== found.version) {
    // Such as after a save whose answer got lost on the way.
    if (found.text && f.get("edit") !== "yes" && saysAll(was, want)) return O.say("Your settings are saved.", to);
    return form(c, found, "Nothing was saved, because your settings were changed somewhere else since you opened this page. Below is how they are now. Make your change once more.");
  }
  if (f.get("edit") === "yes") return again("Nothing has changed yet. What you filled in is still here.");
  if (want.add.some((a) => !areaKey(a.name))) return again("One of the new areas has no name that 2mem can use. Give it a name, such as garden.");
  // The place in searches goes with an area that is taken off the list, and with a type that is not there any more. This page
  // does not show those lines, and with them nothing could be saved. A type that was added on GitHub a moment ago is there,
  // and so is one whose file has a mistake in it.
  await takeIn(s);
  const types = new Set([...Object.keys(TYPES), ...ledgerTypes().map((t) => t.name), ...s.types.map((t) => t.name), ...withFile(s.meta)]), names = new Set([...parseSettings(was).areas.map((a) => a.name).filter((n) => !want.remove.includes(n)), ...want.add.map((a) => areaKey(a.name))]);
  const lost = Object.keys(now.priorities).filter((k) => (k.startsWith("area ") ? !names.has(k.slice(5)) : !types.has(k)));
  const priorities = { ...want.priorities, ...Object.fromEntries([...want.remove.map((n) => `area ${n}`).filter((k) => !names.has(k.slice(5))), ...lost].map((k) => [k, ""]))}, out = lost.filter((k) => !want.remove.includes(k.replace(/^area /, "")));
  let text;
  try { text = withSettings(was, { ...want, priorities }); } catch (e) { return again(whyNot(e), { inText: true }); }
  if (found.text && text === was) return O.say("Nothing was changed.", to);
  try {
    const { unsure, done } = await asOwner(s, () => changeSettings(s, { text, version: found.version, sure: f.get("sure") === "yes" }));
    if (unsure) return again(unsure, { heading: UNKNOWN });
    if (done?.opens) return openAreasPage({ opens: done.opens, fields: [...f].filter(([k]) => k !== "sure" && k !== "edit").map(([k, v]) => [k, String(v)]).concat(f.has("version") ? [] : [["version", found.version]]) });
    await takeIn(s);
    await byOwner(c, "changed the settings");
    // The second part repeats every setting, and the form shows those.
    const [first, , ...more] = (done?.text ?? "Your settings are saved.").split("\n\n");
    return O.say([want.ledger === "on" && to !== "/settings" ? "Objects and the log are switched on." : first, ...more, out.length && `Taken out of "Search priority", because there is no such type or area any more: ${out.map((k) => `"${k}: ${now.priorities[k]}"`).join(", ")}.`].filter(Boolean).join("\n\n"), to);
  } catch (e) { return again(whyNot(e), { inText: e instanceof Refusal }); }
}
