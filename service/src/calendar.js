// The events that are ahead, soonest first: for the AIs, and for the owner's page. And the background work that gives an event
// its date when the event or task it comes after is done. What a single save comes to is in repeat.js.
import { isAgent } from "./agents.js";
import { saveSettled } from "./check.js";
import { note as writeDown } from "./events.js";
import * as M from "./map.js";
import { Refusal, isDay } from "./note.js";
import { NOTICE, YEAR, exceptionsOf, later, readRepeat, series, showsAll } from "./repeat.js";
import { updateNotes } from "./save.js";
import { setMeta } from "./store.js";
import { localDay, now } from "./time.js";

const FIELDS = ["kind", "date", "repeats", "after", "days_after", "notice_days", "organization", "authority", "last_done", "after_done", "show", "exceptions"];
const fact = (name, of = "d") => `(SELECT substr(value, 1, ${name === "exceptions" ? 900 : 300}) FROM facts WHERE path = ${of}.path AND name = '${name}')`;
const whole = (v) => `(${v} <> '' AND ${v} NOT GLOB '*[^0-9]*')`;
/** LATE: its day is over. NOW: its notice has begun. AHEAD: later. NONE: it has no date, mostly because it waits for another one. */
export const LATE = 0, NOW = 1, AHEAD = 2, NONE = 3;

/**
 * Events, soonest first, each with the `part` it is in. Without a status only those that are still to come. `kind`: only this
 * kind. `pressing`: only what is late or whose notice has begun. `over`: only those that are done with.
 */
export async function coming(s, f, limit, skip = 0, { kind = "", pressing = false, over = false } = {}) {
  const { where, args } = M.filters(s, { ...f, type: "event" }), day = localDay(now(), s.meta.zone);
  const { results } = await s.db.prepare(`WITH every AS (SELECT ${M.columns(s)}, ${FIELDS.map((k) => `${fact(k)} AS x_${k}`).join(", ")} FROM documents d WHERE ${where.join(" AND ")}${f.status ? "" : ` AND d.status ${over ? "<>" : "="} 'planned'`}),
    placed AS (SELECT *, CASE WHEN date(x_date) IS NULL THEN ${NONE} WHEN substr(x_date, 1, 10) < ?1 THEN ${LATE}
      WHEN date(x_date, '-' || CASE WHEN ${whole("x_notice_days")} THEN min(CAST(x_notice_days AS INTEGER), 9999) WHEN x_kind = 'compliance' THEN ${NOTICE.compliance} ELSE ${NOTICE.usual} END || ' days') <= ?1 THEN ${NOW} ELSE ${AHEAD} END AS part FROM every)
    SELECT p.*, count(*) OVER () AS total, CASE WHEN ${M.visible(s, "o")} THEN o.title END AS first FROM placed p LEFT JOIN documents o ON o.path = ltrim(p.x_after, '/')
    WHERE (?2 = '' OR p.x_kind = ?2)${pressing ? ` AND p.part <= ${NOW}` : ""} ORDER BY ${over || (f.status && f.status !== "planned") ? "p.x_date DESC" : "p.part = 3, p.x_date"}, p.title, p.path LIMIT ?3 OFFSET ?4`.replaceAll("?1", `'${day}'`).replaceAll("?2", kind ? `'${kind.replaceAll("'", "''")}'` : "''").replace("?3", String(Number(limit))).replace("?4", String(Number(skip))))
    .bind(...args).all();
  return { rows: results.map((d) => ({ ...d, f: Object.fromEntries(FIELDS.filter((k) => d[`x_${k}`]).map((k) => [k, d[`x_${k}`]])) })), total: results[0]?.total ?? 0 };
}

const days = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
const n = (x) => `${x} day${x === 1 ? "" : "s"}`;
/** "in 12 days", "today", "3 days ago". */
export const away = (day, today) => { const d = days(today, day.slice(0, 10)); return d === 0 ? "today" : d === 1 ? "tomorrow" : d > 0 ? `in ${n(d)}` : `${n(-d)} ago`; };
/** How it comes back, in words. */
export const comesBack = (d) => (d.f.repeats ? d.f.repeats : d.f.after ? `${n(Number(d.f.days_after) || 0)} after ${d.first ? `"${d.first}"` : "another one"} is done` : "");

/** The next date of an event and those after it, up to `until`: [{ base, date }]. Of a late one that repeats, no others that are over. */
export function datesOf(d, today, until) {
  const date = (d.f.date ?? "").slice(0, 10);
  if (!isDay(date)) return [];
  const { rule } = d.f.repeats ? readRepeat(d.f.repeats, date) : {};
  return series(rule, date, exceptionsOf(d.f.exceptions), until).filter((x, i) => !i || x.date >= today);
}
/** So many events are looked at. Far more than somebody has; it keeps the work within what Cloudflare allows. */
const EVENTS = 500, DATES = 1000;
/**
 * Every date from one day to another, the soonest first, so that somebody who plans sees what is there already: { rows: [{ d, date, base }],
 * single, waiting, cut }. An event that shows one date at a time has only that one among the rows, and is in `single` when more are in between.
 */
export async function dates(s, f, from, until) {
  const { rows: all, total } = await coming(s, f, EVENTS), today = localDay(now(), s.meta.zone), rows = [], single = [];
  for (const d of all) {
    const list = datesOf(d, today, until), within = list.filter((x) => x.date >= from && x.date <= until);
    if (showsAll(d.f)) { rows.push(...within.map((x) => ({ ...x, d }))); continue; }
    if (within[0] && within[0] === list[0]) rows.push({ ...within[0], d });
    if (within.some((x) => x !== list[0])) single.push(d);
  }
  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.d.title < b.d.title ? -1 : 1));
  return { rows: rows.slice(0, DATES), single, waiting: all.filter((d) => !d.f.date), cut: total > all.length || rows.length > DATES };
}
/** The last day for which 2mem works out every date. */
export const yearAhead = (s) => later(localDay(now(), s.meta.zone), YEAR);
export const weekday = (day) => ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][new Date(`${day}T00:00:00Z`).getUTCDay()];

/** The dates of a period, for an AI. */
export async function period(s, f, from, until, limit, skip, line) {
  const kind = f.fields.find(([k]) => k === "kind")?.[1] ?? "", found = await dates(s, f, from, until), seen = new Set(), some = found.rows.slice(skip, skip + limit);
  const rows = some.map(({ d, date, base }) => {
    const about = seen.has(d.path) ? "" : d.description.replace(/\s+/g, " ").slice(0, 160); seen.add(d.path);
    return `- ${date}, ${weekday(date)}: ${line(d)}: ${[d.f.kind, d.f.organization && `for ${d.f.organization}`, base !== date && `moved from ${base}`].filter(Boolean).join("; ")}${about && `\n  ${about}`}`;
  });
  const names = (list, say) => `${list.slice(0, 10).map(say).join("; ")}${list.length > 10 ? `; and ${list.length - 10} more` : ""}`;
  const notes = [
    found.single.length && `These show one date at a time, and have more dates in this period: ${names(found.single, (d) => `[${d.title}](/${d.path}), ${d.f.repeats}`)}.`,
    found.waiting.length && `These have no date yet: ${names(found.waiting, (d) => `[${d.title}](/${d.path}), ${comesBack(d) || "no date"}`)}.`,
    found.cut && "There are more than 2mem can work out at once. Ask for a shorter period.",
    `This is only what 2mem knows${kind ? `, and only the kind ${kind}` : ""}. Before you plan something, look in the person's own calendar too, if you can. A time of day is in the text of an event.`,
  ].filter(Boolean);
  return { total: found.rows.length, rows, notes };
}

const GROUPS = ["Late", "Coming up now", "Later", "Without a date yet"];
/** The list for an AI. */
export async function calendar(s, f, limit, skip, line) {
  const { rows, total } = await coming(s, f, limit, skip), today = localDay(now(), s.meta.zone), open = !f.status || f.status === "planned";
  let group = "";
  return { total, rows: rows.map((d) => {
    const head = open && GROUPS[d.part] !== group ? `${group && "\n"}${group = GROUPS[d.part]}:\n` : "";
    const more = [d.f.date && `${d.f.date}${open ? `, ${away(d.f.date, today)}` : ""}`, d.f.kind, comesBack(d), d.f.organization && `for ${d.f.organization}`, d.f.authority && `to ${d.f.authority}`, d.f.last_done && `last done ${d.f.last_done}`].filter(Boolean).join("; ");
    const after = open && showsAll(d.f) ? datesOf(d, today, yearAhead(s)).slice(1) : [];
    return `${head}- ${line(d)}: ${more}\n  ${d.description.replace(/\s+/g, " ").slice(0, 160)}${after.length ? `\n  Also on: ${after.slice(0, ALSO).map((x) => x.date).join(", ")}${after.length > ALSO ? `, and ${after.length - ALSO} more within a year. Give from and until to see them` : ""}` : ""}`;
  }) };
}
const ALSO = 14;

/* An event that comes after another one */

/** At most so many in one run. The rest is for the next one. */
const AT_ONCE = 5;
/** Events whose other one was done since they last got a date from it. Not while one still has an open date: that one comes first. */
async function toDate(s) {
  const { results } = await s.db.prepare(`SELECT d.path, d.title, d.status, d.confidential, d.area, ${fact("date")} AS date, ${fact("days_after")} AS days, ${fact("after_done")} AS counted, o.type AS other, o.status AS state, o.since, ${fact("last_done", "o")} AS done, o.title AS first, o.confidential AS first_closed, o.area AS first_area
    FROM documents d JOIN facts x ON x.path = d.path AND x.name = 'after' JOIN documents o ON o.path = ltrim(x.value, '/')
    WHERE d.path > 'event/' AND d.path < 'event0' AND d.status IN ('planned', 'done') AND d.locked = 0 AND o.type IN ('event', 'item') ORDER BY d.path`).all();
  return results.map((d) => ({ ...d, done: d.other === "event" ? d.done : d.state === "done" && d.since ? localDay(d.since, s.meta.zone) : null }))
    .filter((d) => d.done && d.done > (d.counted ?? "") && !(d.status === "planned" && d.date) && /^\d{1,4}$/.test(d.days ?? "")).map((d) => ({ ...d, day: later(d.done, Number(d.days)) }));
}

/** For the hourly work: what could not be saved is tried again. */
export const lookForDates = async (s) => { if (s.meta.ledger && (await toDate(s)).length) await setMeta(s.db, "following", "yes").run(); };

/** In the background: give them their date. Nobody asked for it, so when it does not work it is tried again within the hour. */
export async function giveDates(s) {
  if (!s.meta.ledger) return setMeta(s.db, "following", null).run();
  const all = await toDate(s), some = all.slice(0, AT_ONCE);
  await setMeta(s.db, "following", all.length > some.length ? "yes" : null).run();
  if (!some.length) return;
  // Once more when everything that happened on GitHub is known.
  s.must = async (p) => {
    for (const d of some) { const f = p.write.find((w) => w.path === d.path)?.old?.fields; if (!f || (f.status === "planned" && f.date) || !["planned", "done"].includes(f.status) || String(f.after_done ?? "") !== (d.counted ?? "")) throw new Refusal("The event was changed in the meantime."); }
  };
  try {
    await updateNotes(s, { reason: "Looked after by 2mem", changes: some.map((d) => ({ doc: `/${d.path}`, edits: [["date", d.day], ["after_done", d.done], ...(d.status === "planned" ? [] : [["status", "planned"]])].map(([field, value]) => ({ op: "set", field, value })) })) });
  } catch (e) {
    console.warn("no date given", e?.name);
    if (!s.committed) { if (s.print) await saveSettled(s.db, s.print).run(); return; }
  }
  // The line names both of them.
  const closed = (d) => !!d.confidential || !!d.first_closed || s.areas.some((a) => a.confidential && [d.area, d.first_area].includes(a.name));
  for (const d of some) await writeDown(s, { what: "saved", title: `Gave "${d.title}" the date ${d.day}`, why: `${n(Number(d.days))} after "${d.first}" was done`, closed: closed(d) });
}

/** What the owner can choose from as the one before it: open tasks, and events that are still to come. */
export async function canComeFirst(s) {
  if (isAgent(s)) return [];
  const { results } = await s.db.prepare(`SELECT d.path, d.title, d.type FROM documents d WHERE ((d.path > 'event/' AND d.path < 'event0' AND d.status = 'planned') OR (d.path > 'item/' AND d.path < 'item0' AND d.status IN ('queued', 'active', 'waiting'))) AND ${M.visible(s)} ORDER BY d.type, lower(d.title) LIMIT 300`).all();
  return results;
}
