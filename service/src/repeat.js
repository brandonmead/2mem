// When an event comes back: how that is written, and which day is next. And what a save of an event comes to, such as the next
// date when it is done. Only calculations, so that no AI has to count days. Nothing here talks to GitHub or the database.
import { isDay } from "./note.js";

const MS = 86_400_000, WEEK = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const NTH = { first: 1, "1st": 1, second: 2, "2nd": 2, third: 3, "3rd": 3, fourth: 4, "4th": 4, last: -1 }, NTH_NAME = { 1: "first", 2: "second", 3: "third", 4: "fourth", [-1]: "last" };
/** Longer than this nobody means, and looking for the next day would take too long. */
const MOST = { day: 3650, week: 520, month: 120, year: 10 };

// A day as a number, so that one can be added.
const num = (day) => Date.parse(`${day}T00:00:00Z`) / MS, text = (n) => new Date(n * MS).toISOString().slice(0, 10);
const parts = (n) => { const d = new Date(n * MS); return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), w: d.getUTCDay() }; };
const lengthOf = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
const every = (x, n) => ((x % n) + n) % n === 0;
/** 0 is Sunday. The first day that computers count from was a Thursday. */
const weekdayOf = (n) => (((n + 4) % 7) + 7) % 7, monday = (n) => n - ((weekdayOf(n) + 6) % 7);

/** So many days, weeks, months or years after a day. One month after January 31 is the last day of February. */
export function later(day, n, unit = "day") {
  if (unit === "day" || unit === "week") return text(num(day) + n * (unit === "week" ? 7 : 1));
  const { y, m, d } = parts(num(day)), all = y * 12 + m + n * (unit === "year" ? 12 : 1), year = Math.floor(all / 12), month = all - year * 12;
  return text(Date.UTC(year, month, Math.min(d, lengthOf(year, month))) / MS);
}

/* How it is written */

const EXAMPLES = ['every year on May 1', 'every 3 months on day 15', 'every month on the last day', 'every 10 days', 'every week on Monday and Thursday', 'every month on the second Tuesday', 'every year on the last Friday of March', '30 days after it was done'];
export const HOW_TO = `Write it like one of these: ${EXAMPLES.map((e) => `"${e}"`).join(", ")}`;

const and = (list) => list.join(", ").replace(/, ([^,]*)$/, " and $1");
const cut = (t) => t.split(/\s*(?:,|&|\band\b)\s*/).filter(Boolean);
const named = (list, t) => { const x = t.replace(/\.$/, ""); return x.length < 3 ? -1 : list.findIndex((w) => [w.toLowerCase(), `${w.toLowerCase()}s`].includes(x) || (x.length <= 5 && w.toLowerCase().startsWith(x))); };
/** Every part has to be understood, or none of it counts. */
const allOf = (list, read) => { const out = list.map(read); return out.length && out.every((x) => x !== null) ? out : null; };
const weekdays = (t) => { const days = allOf(cut(t), (x) => { const i = named(WEEK, x); return i < 0 ? null : i; }); return days && [...new Set(days)].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)); };
const inOrder = (list) => [...new Set(list)].sort((a, b) => a - b);
/** A day of the month. The 31st is the last day, whatever the month has. */
const monthDay = (x) => { if (/^(?:the )?last day$/.test(x)) return 31; const n = Number(/^(?:on )?(?:the )?(?:day )?(\d{1,2})(?:st|nd|rd|th)?$/.exec(x)?.[1]); return n >= 1 && n <= 31 ? n : null; };
/** "May 1" and "1 May", as [month, day]. */
const yearDay = (x) => {
  const [, a, b] = /^(?:the )?(\S+?)\.? (?:the )?(\S+?)$/.exec(x.replace(" of ", " ")) ?? [], [m, d] = named(MONTH, a ?? "") >= 0 ? [a, b] : [b, a], month = named(MONTH, m ?? ""), day = monthDay(d ?? "");
  return month < 0 || !day || day > lengthOf(2024, month) ? null : [month, day];
};
/** "the first and third Tuesday". The fifth one is not there in every month, so that is not one. */
const nthOf = (t) => {
  const [, which, day] = /^(?:the )?(.+) (\S+)$/.exec(t) ?? [], weekday = named(WEEK, day ?? ""), nth = weekday < 0 ? null : allOf(cut(which), (x) => NTH[x.replace(/^the /, "")] ?? null);
  return nth && { nth: [...new Set(nth)].sort((a, b) => (a < 0) - (b < 0) || a - b), weekday };
};

/** A rule as 2mem writes it down. Read again, it gives the same rule. */
export function inWords(r) {
  const unit = `${r.n === 1 ? r.unit : `${r.n} ${r.unit}s`}`;
  if (r.after) return `${r.n} ${r.unit}${r.n === 1 ? "" : "s"} after it was done`;
  const nth = r.nth && `the ${and(r.nth.map((n) => NTH_NAME[n]))} ${WEEK[r.weekday]}`;
  const on = r.unit === "week" ? and(r.days.map((d) => WEEK[d])) : r.unit === "month" ? nth ?? and([...(r.days.some((d) => d < 31) ? [`day ${r.days.filter((d) => d < 31)[0]}`, ...r.days.filter((d) => d < 31).slice(1).map(String)] : []), ...(r.days.includes(31) ? ["the last day"] : [])])
    : r.unit === "year" ? (nth ? `${nth} of ${MONTH[r.month]}` : and(r.dates.map(([m, d]) => `${MONTH[m]} ${d}`))) : "";
  return `every ${unit}${on && ` on ${on}`}${r.from && r.n > 1 ? `, counted from ${r.from}` : ""}`;
}

/**
 * Read how an event repeats. `date` is the day it is on: what was left out, such as the day of the month, comes from there.
 * From then on it is written down, so that moving one date, or a short month, does not change the days after it.
 * Returns { rule, words } or { wrong }.
 */
export function readRepeat(written, date = "") {
  const wrong = (why) => ({ wrong: `${why}. ${HOW_TO}` }), no = () => wrong(`2mem does not understand "${written}" in "repeats"`);
  let t = String(written).trim().toLowerCase().replace(/\s+/g, " ").replace(/\.$/, "");
  const after = /^(\d{1,4}) (day|week|month|year)s? after (?:it (?:was|is) (?:last )?(?:done|finished)|(?:the )?last (?:time|one)|last_done|completion)$/.exec(t);
  const fits = (r) => (r.n >= 1 && r.n <= MOST[r.unit] ? { rule: r, words: inWords(r) } : wrong(`"${written}" is too far apart, or not a number 2mem can use`));
  if (after) return fits({ after: true, n: Number(after[1]), unit: after[2] });
  const from = /,? (?:counted )?from (\d{4}-\d\d-\d\d)$/.exec(t);
  if (from && !isDay(from[1])) return wrong(`${from[1]} is not a day that exists`);
  if (from) t = t.slice(0, from.index);
  t = { daily: "every day", weekly: "every week", monthly: "every month", quarterly: "every 3 months", yearly: "every year", annually: "every year", annual: "every year" }[t] ?? t;
  t = t.replace(/^each /, "every ").replace(/^every other /, "every 2 ").replace(/^every weekday$/, "every week on monday, tuesday, wednesday, thursday and friday");
  const back = /^(?:on )?(the .+ \S+) (?:of|in) (?:every|each) (month|quarter)$/.exec(t);
  if (back) t = `every ${back[2] === "quarter" ? "3 months" : "month"} on ${back[1]}`;
  t = t.replace(/^every quarter\b/, "every 3 months");
  const named1 = /^every (?!\d|day\b|week\b|month\b|year\b)(.+)$/.exec(t);
  if (named1) { const days = weekdays(named1[1]), nth = days ? null : nthOf(named1[1]); if (days) t = `every week on ${named1[1]}`; else if (nth) t = `every month on ${named1[1]}`; else if (allOf(cut(named1[1]), yearDay)) t = `every year on ${named1[1]}`; else return no(); }
  const m = /^every (?:(\d{1,4}) )?(day|week|month|year)s?(?: on (.+))?$/.exec(t);
  if (!m) return no();
  const unit = m[2], on = m[3], r = { unit, n: Number(m[1] ?? 1) }, p = date && parts(num(date)), needs = (what) => wrong(`"${written}" does not say ${what}, and there is no "date" to take it from`);
  if (unit === "day") { if (on) return no(); return fits(r); }
  if (r.n > 1 && (from || date)) r.from = from?.[1] ?? date;
  if (unit === "week") {
    if (!on && !p) return needs("on which day of the week");
    r.days = on ? weekdays(on) : [p.w];
    return r.days ? fits(r) : no();
  }
  if (unit === "month") {
    if (!on && !p) return needs("on which day of the month");
    const nth = on && nthOf(on), days = nth ? null : on ? allOf(cut(on), monthDay) : [p.d];
    if (!nth && !days) return no();
    return fits({ ...r, ...(nth ?? { days: inOrder(days) }) });
  }
  if (!on && !p) return needs("on which date");
  const [, first, month] = on ? /^(.+) (?:of|in) (\S+)$/.exec(on) ?? [] : [], nth = first && named(MONTH, month) >= 0 ? nthOf(first) : null;
  if (nth) return fits({ ...r, ...nth, month: named(MONTH, month) });
  const dates = on ? allOf(cut(on), yearDay) : [[p.m, p.d]];
  return dates ? fits({ ...r, dates: dates.sort(([a, b], [c, d]) => a - c || b - d) }) : no();
}

/* Which day is next */

/** Its days in one month, as the day of that month. A whole month at once: a year of dates for every event has to take almost no time. */
function inMonth(r, y, m, from) {
  const far = r.unit === "month" ? (from ? (y - from.y) * 12 + m - from.m : 0) : from ? y - from.y : 0;
  if (!every(far, r.n) || (r.unit === "year" && (r.nth ? r.month !== m : !r.dates.some(([x]) => x === m)))) return [];
  const long = lengthOf(y, m), first = Date.UTC(y, m, 1) / MS, upTo = (weekday, n) => (weekdayOf(n) - weekday + 7) % 7;
  // The last one is counted back from the end of the month, and the second one from the end of its second week.
  if (r.nth) return r.nth.map((k) => { const end = k < 0 ? long : k * 7; return end - upTo(r.weekday, first + end - 1); });
  return (r.unit === "month" ? r.days : r.dates.filter(([x]) => x === m).map(([, d]) => d)).map((d) => Math.min(d, long));
}
const fromOf = (r) => (r.n > 1 && r.from ? num(r.from) : null);
/** The nearest of its days after `n`, or before it when `way` is -1. */
function look(r, n, way) {
  const from = fromOf(r);
  if (r.unit === "week") {
    for (let i = 1, x = n + way; i <= 7 * (r.n + 1); i++, x += way) if (r.days.includes(weekdayOf(x)) && (from === null || every((monday(x) - monday(from)) / 7, r.n))) return x;
    return null;
  }
  const a = from === null ? null : parts(from), p = parts(n);
  for (let i = 0, { y, m } = p; i <= (r.unit === "year" ? 12 : 1) * (r.n + 1); i++) {
    const days = inMonth(r, y, m, a).filter((d) => i || (d - p.d) * way > 0);
    if (days.length) return Date.UTC(y, m, way > 0 ? Math.min(...days) : Math.max(...days)) / MS;
    m += way; if (m > 11) { m = 0; y++; } else if (m < 0) { m = 11; y--; }
  }
  return null;
}
/** Is this one of its days? */
const isOn = (r, n) => look(r, n - 1, 1) === n;
/** The first day of this rule on or after `day`. For one that says "every 2 weeks" and not since when, it is counted from there. */
export function firstDay(rule, day) {
  const n = num(day) - 1, at = look(rule.from ? rule : { ...rule, n: 1 }, n, 1);
  return at === null ? null : text(at);
}
export const fitsRule = (rule, day) => rule.after || rule.unit === "day" || isOn(rule, num(day));

/** The date after this one, by the rule alone. */
export function nextDate(rule, date) {
  const n = num(date), next = (x) => (rule.unit === "day" ? x + rule.n : look(rule, x, 1));
  let to = next(n);
  // Moved to a day shortly before its own, it still was that one. Moved to a later day, such as an extension, it was the one before.
  if (rule.unit !== "day" && !isOn(rule, n) && to !== null && to - n <= 7) { const was = look(rule, n, -1); if (was === null || n - was > to - n) to = next(to); }
  return to === null ? null : text(to);
}

/* Every date of one that repeats, for a year ahead. They are worked out from the one record, and never written down. */

export const YEAR = 366;
const MANY = 30, NOT_SO = /^(\d{4}-\d\d-\d\d)(?: (?:is )?(skipped|skip|cancelled)| (?:(?:is )?moved )?to (\d{4}-\d\d-\d\d))$/;
/** What is different for single dates of the series: [the date it would be, the date it is or null]. What cannot be read is left out. */
export const exceptionsOf = (v) => [v ?? []].flat().flatMap((x) => String(x).split("\n")).map((x) => NOT_SO.exec(x.trim().toLowerCase())).filter((m) => m && isDay(m[1]) && (m[2] || isDay(m[3]))).map((m) => [m[1], m[3] ?? null]);
const written = (list) => list.map(([from, to]) => (to ? `${from} to ${to}` : `${from} skipped`));
/** The date in the series that `date` stands for: another one when it was moved. */
const baseOf = (date, list) => list.find(([, to]) => to === date)?.[0] ?? date;
/** The next one in the series after `base`, with the day it is on. */
function step(rule, base, list) {
  const changed = new Map(list);
  for (let i = 0; i <= MANY; i++) {
    base = nextDate(rule, base);
    if (!base) return null;
    const date = changed.has(base) ? changed.get(base) : base;
    if (date) return { base, date };
  }
  return null;
}
/** `date`, and every one after it up to `until`: [{ base, date }]. One that counts from the day it was done has only its next date. */
export function series(rule, date, list, until) {
  const out = [{ base: baseOf(date, list), date }];
  for (let i = 0; rule && !rule.after && i < 2000; i++) { const next = step(rule, out.at(-1).base, list); if (!next || next.base > until) break; out.push(next); }
  return out.filter((x, i) => !i || x.date <= until);
}
/** Does it show every date, or one at a time? A meeting takes up a day long before it is there, so there it is every date. */
export const showsAll = (f) => !!f.repeats && (f.show || (f.kind === "meeting" ? "year" : "next")) === "year";

/** Which single changes still go with the series that begins at `date`: { list, wrong: [why not], gone: [which] }. */
function sorted(rule, date, list, today) {
  const end = later(today, YEAR), wrong = [], gone = [], out = [], base = baseOf(date, list), plain = series(rule, base, [], end).map((x) => x.base);
  const no = (x, why) => { wrong.push(why); gone.push(written([x])[0]); };
  for (const x of list) {
    const [from, to] = x;
    if (from === to) continue;
    if (to === date) { out.push(x); continue; }
    if (from <= base) { if (from === base) no(x, `${from} is its next date. To move it, change "date". To leave it out, set the status to skipped`); continue; }
    if (from > end) { no(x, `${from} is more than a year ahead. 2mem works the dates out for a year`); continue; }
    if (!plain.includes(from)) { no(x, `${from} is not one of its dates. The next ones are ${and(plain.slice(1, 5))}`); continue; }
    if (out.some(([d]) => d === from)) { no(x, `${from} is there twice`); continue; }
    out.push(x);
  }
  out.sort(([a], [b]) => (a < b ? -1 : 1));
  // Moved past another one, nobody could tell which of the two is next.
  const all = series(rule, date, out, end);
  for (const x of out.filter(([, to]) => to && to !== date)) {
    const i = all.findIndex((y) => y.base === x[0]), before = all[i - 1]?.date, next = all[i + 1]?.date ?? step(rule, x[0], out)?.date;
    if (i > 0 && (x[1] <= before || (next && x[1] >= next))) no(x, `${x[1]} is not between the dates before and after it, ${before} and ${next}`);
  }
  return { list: out.filter((x) => !gone.includes(written([x])[0])), wrong, gone };
}

/* What a save comes to */

const FILLS = ["show", "exceptions", "date", "repeats", "after", "days_after", "notice_days", "last_done", "after_done", "status", "kind"];
/** Does this save touch anything that is worked out here? `old` is null for a new event. */
export const aboutDates = (f, old) => !old || FILLS.some((k) => String(f[k] ?? "").trim() !== String(old[k] ?? "").trim());
/** How many days ahead it shows, when the event does not say so itself. */
export const NOTICE = { compliance: 30, usual: 7 };
const s = (n, word = "day") => `${n} ${word}${Number(n) === 1 ? "" : "s"}`;

/**
 * What 2mem fills in when an event is saved. `f` are its fields as they were sent, `old` those of before, or null for a new one.
 * `other` is the event or task that it comes after: { title, done, again }. `done` is the last day on which that was done, and
 * `again` whether it can be done once more.
 * Returns { set, said, wrong }: the fields to write (null takes one away), what to tell, and why it cannot be saved.
 */
export function workOut({ f, old, today, other = null }) {
  const is = (k) => String(f[k] ?? "").trim(), was = (k) => String(old?.[k] ?? "").trim(), changed = (k) => is(k) !== was(k);
  const out = { set: {}, said: [], wrong: [] }, { set, said } = out, wrong = (t) => { out.wrong.push(t); return out; };
  const state = is("status");
  if (state === "cancelled" || !aboutDates(f, old)) return out;
  for (const k of ["date", "last_done"]) if (is(k) && !isDay(is(k))) wrong(`"${k}" must be a day, such as 2026-05-01, without a time. A time of day goes in the text`);
  if (changed("last_done") && is("last_done") > today) wrong(`"last_done" is ${is("last_done")}, and that day is still to come`);
  for (const k of ["notice_days", "days_after"]) if (is(k) && !/^\d{1,4}$/.test(is(k))) wrong(`"${k}" must be a whole number of days, from 0 to 9999`);
  if (changed("after_done") && is("after_done")) wrong('leave out "after_done". 2mem fills it in itself');
  if (is("repeats") && is("after")) wrong('an event has "repeats" or "after", not both: it comes back by the calendar, or after something else is done');
  if (is("after") && !is("days_after")) wrong('"after" needs "days_after": how many days after the other one is done. 0 is the same day');
  if (is("days_after") && !is("after")) wrong('"days_after" needs "after": the path of the event or task that it comes after. For days after this one was done itself, use "repeats", such as "30 days after it was done"');
  if (out.wrong.length) return out;

  const kind = is("kind"), finishing = !!old && ["done", "skipped"].includes(state) && state !== was("status"), again = !!is("repeats") || (!!is("after") && !!other?.again);
  let date = is("date"), rule = null;
  if (is("repeats")) {
    const read = readRepeat(is("repeats"), finishing ? was("date") || date : date);
    if (read.wrong) return wrong(read.wrong);
    ({ rule } = read);
    if (!rule.after && rule.unit !== "day" && !date) { date = set.date = firstDay(rule, today); if (rule.n > 1 && !rule.from) rule.from = date; said.push(`The first date is ${date}.`); }
    if (inWords(rule) !== is("repeats")) set.repeats = inWords(rule);
  }
  if (!is("after") && is("after_done")) set.after_done = null;

  if (finishing) {
    if (state === "skipped" && !again) return wrong('only an event that repeats can be "skipped": its next date comes then. Set this one to "cancelled"');
    if (!again) { if (state === "done" && !changed("last_done")) set.last_done = kind === "meeting" && date && date < today ? date : today; return out; }
    if (changed("date")) return wrong('leave out "date" when one that repeats is done or skipped. 2mem works out the next date itself');
    if (is("after") && !date) return wrong(`it has no date now, because it waits until "${other.title}" is done. So there is nothing to finish`);
    // A meeting was on its day, also when somebody says so a week later.
    const on = changed("last_done") && is("last_done") ? is("last_done") : kind === "meeting" && date && date < today ? date : today;
    // Two AIs can hear the same "it is done". The second one must not finish the next one as well.
    if (state === "done" && was("last_done") === on && date >= today) return wrong(`it was done on ${on} already, and ${date} is the next one, so nothing was changed. If that one is finished too, give it the date after that`);
    const what = state === "done" ? `Done${date ? ` for ${date}` : ""}.` : `Skipped${date ? ` for ${date}` : ""}.`;
    if (state === "done") set.last_done = on;
    set.status = "planned";
    if (is("after")) { set.date = null; said.push(`${what} It gets its next date when "${other.title}" is done again.`); return out; }
    if (changed("exceptions")) return wrong('leave out "exceptions" when one is done or skipped, and change them in a save of their own');
    const list = exceptionsOf(f.exceptions), next = { missed: [] };
    if (rule.after) next.date = later(state === "done" ? on : today, rule.n, rule.unit);
    else {
      // What was missed is left out, unless every one has to be done: nobody holds last week's meeting.
      let at = step(rule, baseOf(date || today, list), list);
      while (at && at.date < today && kind !== "compliance") { next.missed.push(at.date); at = step(rule, at.base, list); }
      next.date = at?.date;
      const left = list.filter(([from]) => at && from >= at.base);
      if (left.length !== list.length) set.exceptions = left.length ? written(left) : null;
    }
    if (!next.date) return wrong(`2mem finds no next date for "${is("repeats")}". ${HOW_TO}`);
    set.date = next.date;
    said.push(`${what} The next date is ${next.date}.${next.missed.length ? ` Left out, because those days are over: ${next.missed.length > 3 ? `${next.missed.length} dates from ${next.missed[0]} to ${next.missed.at(-1)}` : and(next.missed)}.` : ""}${next.date < today ? " That day is over too, so it is late. If nothing had to be done for it, set it to skipped." : ""}`);
    return out;
  }

  if (old && again && state === "planned" && changed("last_done") && is("last_done")) said.push("Only the day it was last done was written down. To finish it and get its next date, set the status to done.");
  if (is("exceptions") && (!rule || rule.after)) { if (changed("exceptions")) return wrong('"exceptions" goes only with an event that "repeats" by the calendar, because otherwise its later dates are not known'); set.exceptions = null; }
  if (changed("show") && is("show") === "year" && (!rule || rule.after)) said.push("It shows only its next date: the one after that depends on the day something is done.");
  if (is("after")) {
    const same = old && !changed("after");
    if (same && !changed("days_after")) return out;
    if (!other) return wrong(`"after" names /${is("after").replace(/^\/+/, "")}, and there is no event or task there. Give the path of one`);
    if (date && changed("date")) { said.push(`It keeps the date you gave, ${date}. After that, it comes ${s(is("days_after"))} after "${other.title}" is done.`); if (other.done) set.after_done = other.done; return out; }
    const from = (same && was("after_done")) || other.done, day = from && later(from, Number(is("days_after")));
    if (from) set.after_done = from;
    if (day && (day >= today || (same && date))) { set.date = day; said.push(`"${other.title}" was done on ${from}, so the date is ${day}.`); }
    else { if (date) set.date = null; said.push(from ? `"${other.title}" was done on ${from}, and ${s(is("days_after"))} after that is over already. It gets its date the next time that is done.` : `It gets its date when "${other.title}" is done: ${is("days_after") === "0" ? "the same day" : `${s(is("days_after"))} after that`}.`); }
    return out;
  }
  if (!date && ["done", "skipped"].includes(state)) return out;
  if (!date && rule) {
    if (!is("last_done")) return wrong(`"date" is missing: the first day it is on${rule.after ? ', or "last_done", the day it was last done' : ""}`);
    date = set.date = later(is("last_done"), rule.n, rule.unit);
    said.push(`The date is ${date}.`);
  }
  if (!date) return wrong('"date" is missing: the day it is on. An event that comes so many days after another event or task has "after" and "days_after" instead');
  if (rule && !set.date && (!old || changed("repeats")) && !fitsRule(rule, date)) said.push(`Check the date: ${date} is a ${WEEK[parts(num(date)).w]} and does not fit "${inWords(rule)}". It stays as it is, and the one after it is ${nextDate(rule, date)}.`);
  if (is("exceptions") && rule && !rule.after && state === "planned" && ["exceptions", "date", "repeats"].some(changed)) {
    const sent = [f.exceptions].flat().flatMap((x) => String(x).split("\n")).map((x) => x.trim()).filter(Boolean), own = changed("exceptions"), moved = (x) => (x[1] && x[1] === was("date") && changed("date") && !own ? [x[0], date] : x);
    if (own && exceptionsOf(sent).length !== sent.length) return wrong('each of "exceptions" is one date of the series, written like "2026-06-09 to 2026-06-16" when that one is on another day, or "2026-07-14 skipped" when it is left out');
    if (own && sent.length > MANY) return wrong(`there can be at most ${MANY} "exceptions"`);
    const { list, wrong: why, gone } = sorted(rule, date, exceptionsOf(sent).map(moved), today);
    if (own && why.length) { out.wrong.push(...why); return out; }
    if (gone.length) said.push(`Its dates are different now, so this no longer counts: ${gone.join(", ")}.`);
    if (written(list).join() !== sent.join()) set.exceptions = list.length ? written(list) : null;
  }
  // Opened again: then it was not done after all.
  if (old && was("status") === "done" && state === "planned" && !changed("last_done") && is("last_done") && !again) set.last_done = null;
  return out;
}
