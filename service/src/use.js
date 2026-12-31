// How much of Cloudflare's free daily allowance 2mem uses, so the owner hears of it before the day's share is gone. The
// database says with every answer how many rows it read and wrote. Each request adds that up, and writes one row at its end, after
// the AI has its answer. Other programs in the same Cloudflare account share the allowance and are not seen here.
import { keep } from "./check.js";
import { until } from "./limit.js";
import { setMeta, together } from "./store.js";

const DAY = { read: 5_000_000, written: 100_000, calls: 100_000 };
const EARLY = 0.5, SAVING = 0.75;
const WEEK = 7;
const KEY = "use ";
/** Cloudflare's day begins at midnight UTC everywhere. */
const dayOf = (at) => new Date(at).toISOString().slice(0, 10);

/** The database, with a count of the rows that everything done through it reads and writes. Reads that start together are one visit. */
export function meter(db) {
  const use = { read: 0, written: 0 };
  const add = (r) => { use.read += r?.meta?.rows_read ?? 0; use.written += r?.meta?.rows_written ?? 0; return r; };
  const read = together(async (list) => (list.length > 1 ? db.batch(list) : [await list[0].all()]));
  const wrap = (st) => ({
    st, bind: (...v) => wrap(st.bind(...v)), all: async () => add(await read(st)), run: async () => add(await st.run()),
    first: async (column) => { const row = add(await read(st)).results[0] ?? null; return row && column ? row[column] : row; },
  });
  return { use, db: { prepare: (sql) => wrap(db.prepare(sql)), batch: async (list) => (await db.batch(list.map((x) => x.st))).map(add) } };
}

/**
 * Count one request, or not. Writing a row for each of them would let a stranger, or an agent that does not stop, use up the
 * day with requests that are refused. So of those only one in `use.every` is written down, for all of them.
 */
export async function count(db, use, calls, chance = Math.random()) {
  const n = use.every ?? 1;
  if (!(use.read || use.written) || chance * n >= 1) return;
  await addUp(db, use.kind, { read: use.read * n, written: use.written * n }, calls * n).run().catch((e) => console.warn("use not counted", String(e?.message ?? e)));
}

/** Add one piece of work to today's count. `kind` is a word for the owner, such as "searches". `calls`: requests from outside, so 0 for the work in the background. */
export function addUp(db, kind, { read, written }, calls = 1, at = Date.now()) {
  const part = `$.by."${kind}"`;
  return db.prepare(`INSERT INTO meta (k, v) VALUES (?1, json_object('read', ?2, 'written', ?3, 'calls', ?4, 'by', json_object(?5, json_array(max(?4, 1), ?2, ?3)))) ON CONFLICT (k) DO UPDATE SET
    v = json_set(v, '$.read', (v ->> '$.read') + ?2, '$.written', (v ->> '$.written') + ?3, '$.calls', (v ->> '$.calls') + ?4,
      ?6, json_array(coalesce(json_extract(v, ?6 || '[0]'), 0) + max(?4, 1), coalesce(json_extract(v, ?6 || '[1]'), 0) + ?2, coalesce(json_extract(v, ?6 || '[2]'), 0) + ?3))`)
    .bind(KEY + dayOf(at), read, written + 1, calls, kind, part);
}

const today = (meta, at) => { const v = meta[KEY + dayOf(at)]; return v ? JSON.parse(v) : { read: 0, written: 0, calls: 0, by: {} }; };
const NAMES = { read: "rows read from the database", written: "rows written to it", calls: "requests" };
const mostUsed = (day) => Object.keys(DAY).map((k) => [k, day[k] / DAY[k]]).sort((a, b) => b[1] - a[1])[0];

/** From three quarters on, work that can wait until tomorrow does, so that searching and saving go on. */
export const isSaving = (meta, at = Date.now()) => mostUsed(today(meta, at))[1] >= SAVING;

// From 999,500 on, rounding to thousands would print "1000,000"; whole millions lose the ".0".
const round = (n) => (n >= 999_500 ? `${Number((n / 1e6).toFixed(1))} million` : n >= 1000 ? `${Math.round(n / 1000)},000` : String(Math.round(n)));

/** For the owner's page: today, a usual day, and what takes the most. */
export function useToday(meta, at = Date.now()) {
  const day = today(meta, at), [key] = mostUsed(day);
  const past = Object.keys(meta).filter((k) => k.startsWith(KEY) && k !== KEY + dayOf(at)).map((k) => JSON.parse(meta[k])[key]).sort((a, b) => a - b);
  const all = day[key] || 1;
  return {
    saving: isSaving(meta, at), until: until(at),
    parts: Object.keys(DAY).map((k) => ({ name: NAMES[k], share: Math.min(100, Math.round(100 * day[k] / DAY[k])), used: round(day[k]), of: round(DAY[k]) })),
    // Two days say nothing yet about what is usual.
    usual: past.length > 2 ? `On a usual day it is ${Math.round(100 * past[past.length >> 1] / DAY[key])}% (${NAMES[key]}).` : "",
    most: Object.entries(day.by).map(([name, [n, read, written]]) => ({ name, n, share: Math.round(100 * (key === "calls" ? n : key === "read" ? read : written) / all) })).filter((x) => x.share > 0).sort((a, b) => b.share - a.share).slice(0, 5),
  };
}

/** Told once for each step, by the work in the background, so that no request has to look. Yesterday's is taken back. */
export async function warnOfUse(db, meta, at = Date.now()) {
  const day = dayOf(at), [key, share] = mostUsed(today(meta, at)), step = share >= SAVING ? 75 : share >= EARLY ? 50 : 0;
  const mark = step ? `${day} ${step}` : null;
  if ((meta.told_use ?? null) === mark || (step && meta.told_use === `${day} 75`)) return;
  const { most, usual } = useToday(meta, at);
  await keep(db, step ? [{ key: `use ${mark}`, text: `${step === 75 ? "Three quarters" : "Half"} of the free allowance that Cloudflare gives for today ${step === 75 ? "are" : "is"} used up by your 2mem alone (${round(today(meta, at)[key])} of ${round(DAY[key])} ${NAMES[key]}).${most[0] ? ` Most of it went to ${most[0].name}.` : ""}${usual && ` ${usual}`} ${step === 75
    ? "Work that can wait is put off until the new day, so that searching and saving go on. If the rest is used up as well, changes are set aside and saved the next day."
    : "Nothing has to be done. At three quarters, 2mem puts off work that can wait."} The new day begins ${until(at)}.` }] : [], ["use"]);
  await setMeta(db, "told_use", mark).run();
}

/** Older days are not needed any more. */
export const forgetUse = (db, at = Date.now()) => db.prepare("DELETE FROM meta WHERE k >= ? AND k < ?").bind(KEY, KEY + dayOf(at - WEEK * 86_400_000));
