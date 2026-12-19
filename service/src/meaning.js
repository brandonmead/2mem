// Search by meaning, so "holiday" also finds a note that says "trip". Each piece of a note is turned
// into 256 numbers by a model in the owner's own Cloudflare account, and kept in the owner's database.
// Word search never depends on this: when the model is away or the day's allowance is used up, it is skipped.
import { COLUMNS, filters, findDates } from "./map.js";

const MODEL = "@cf/google/embeddinggemma-2";
const SIZE = 256;
const ROW = 258; // an entry as stored: 256 whole numbers from -127 to 127, then its length in two parts
const PIECE = 3000; // characters in one piece
const STEP = { notes: 10, pieces: 20 };
// How alike a piece must be to count, on its own and compared with the best one. To be tuned on real notes.
const FLOOR = 0.35, BEHIND_BEST = 0.12;
export const RESEMBLES = 0.5; // for suggesting a link
// Comparing more than this could use up the free computing time of one request, so the notes changed
// longest ago are then found by words only, and the person is told so. Measured on Cloudflare's free plan
// (December 2026): 20,000 pieces took 30 to 90 ms, like saving a note; 50,000 took about 250 ms.
export const MOST = 20000;

async function measure(ai, input) {
  const { data } = await ai.run(MODEL, { input, dimensions: SIZE });
  return data.toSorted((a, b) => a.index - b.index).map(({ embedding }) => {
    let top = 0, sum = 0;
    for (const x of embedding) top = Math.max(top, Math.abs(x));
    const entry = new Int8Array(ROW);
    for (let i = 0; i < SIZE; i++) { entry[i] = Math.round((embedding[i] / (top || 1)) * 127); sum += entry[i] * entry[i]; }
    const length = Math.max(1, Math.round(Math.sqrt(sum)));
    entry[SIZE] = length >> 7; entry[SIZE + 1] = length & 127;
    return entry;
  });
}

/** Cloudflare does not say how many pieces it takes at once, so a refused lot is tried again in small ones. */
async function measureMany(ai, input, small = 8) {
  try { return await measure(ai, input); } catch (e) {
    if (input.length <= small) throw e;
    const out = [];
    for (let i = 0; i < input.length; i += small) out.push(...await measure(ai, input.slice(i, i + small)));
    return out;
  }
}

const toText = (v) => btoa(String.fromCharCode(...new Uint8Array(v.buffer, v.byteOffset, v.length)));
function fromText(t) {
  if (Uint8Array.fromBase64) return new Int8Array(Uint8Array.fromBase64(t).buffer);
  const s = atob(t), out = new Int8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
const WIDTH = (ROW / 3) * 4; // characters one entry takes when written down

const lengthAt = (v, start) => v[start + SIZE] * 128 + v[start + SIZE + 1];

/** A short name for a piece of text, to see whether it changed. */
function mark(text) {
  let h = 0x811c9dc5, g = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); h = Math.imul(h ^ c, 0x01000193); g = Math.imul(g ^ c, 0x85ebca6b); }
  return (h >>> 0).toString(36) + (g >>> 0).toString(36);
}

/**
 * Work through notes whose meaning is not known yet, a few at a time. Pieces that did not change keep
 * their entry. Returns how many notes are left, or null when the model cannot be used now.
 */
export async function learn(s) {
  if (!s.ai) return null;
  const { db } = s;
  // The dates decide which notes are compared first, see MOST.
  try { await findDates(s); } catch (e) { console.warn("dates not found", String(e?.message ?? e).slice(0, 200)); }
  const { results: notes } = await db.prepare(`SELECT d.path, d.sha, d.title, m.marks, m.v, count(*) OVER () AS total FROM documents d
    LEFT JOIN meanings m ON m.path = d.path WHERE m.sha IS NOT d.sha ORDER BY d.path LIMIT ?`).bind(STEP.notes).all();
  if (!notes.length) {
    if (s.meta.learning) { await db.prepare("DELETE FROM meta WHERE k = 'learning'").run(); delete s.meta.learning; }
    return 0;
  }
  const { results: parts } = await db.prepare("SELECT path, n, heading, extra, text FROM sections WHERE path IN (SELECT value FROM json_each(?)) ORDER BY path, n")
    .bind(JSON.stringify(notes.map((d) => d.path))).all();

  const asks = [], plans = [];
  let done = 0;
  for (const d of notes) {
    const known = new Map(JSON.parse(d.marks ?? "[]").map(([, m], i) => [m, d.v.slice(i * WIDTH, (i + 1) * WIDTH)]));
    const plan = { d, entries: [], whole: true };
    for (const p of parts) {
      if (p.path !== d.path) continue;
      const text = [p.extra, p.text].filter((t) => t.trim()).join("\n").trim();
      for (let at = 0; at < text.length; at += PIECE) {
        const input = `title: ${d.title}${p.heading && p.heading !== d.title ? `, ${p.heading}` : ""} | text: ${text.slice(at, at + PIECE)}`;
        const m = mark(input), have = known.get(m);
        if (have) plan.entries.push([p.n, m, have]);
        else if (asks.length < STEP.pieces) { const e = [p.n, m, null]; asks.push([input, e]); plan.entries.push(e); } else plan.whole = false;
      }
    }
    plans.push(plan);
    if (plan.whole) done++; else break;
  }
  if (asks.length) {
    let got;
    try { got = await measureMany(s.ai, asks.map(([input]) => input)); } catch (e) {
      console.warn("search by meaning is not available", String(e?.message ?? e).slice(0, 200));
      return null;
    }
    asks.forEach(([, e], i) => { e[2] = toText(got[i]); });
  }
  const left = notes[0].total - done;
  // A note that was deleted in the meantime must not get an entry again.
  await db.batch([...plans.map(({ d, entries, whole }) => db.prepare(`INSERT INTO meanings (path, sha, marks, v) SELECT ?1, ?2, ?3, ?4 WHERE EXISTS (SELECT 1 FROM documents WHERE path = ?1)
    ON CONFLICT (path) DO UPDATE SET sha = excluded.sha, marks = excluded.marks, v = excluded.v`)
    .bind(d.path, whole ? d.sha : "", JSON.stringify(entries.map(([n, m]) => [n, m])), entries.map((e) => e[2]).join(""))),
  db.prepare("INSERT INTO meta (k, v) VALUES ('learning', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v").bind(String(left))]);
  s.meta.learning = String(left);
  return left;
}

/**
 * The pieces closest in meaning to some words, best first. Empty when this cannot be done now.
 * `short` is set when not every note could be compared: how many were, how many were not, and how far back it went.
 */
export async function closest(s, f, { limit = 12, floor = FLOOR, most = MOST } = {}) {
  if (!s.ai) return { found: [] };
  // While most notes have no entry yet, the few that do would come up for every search, so wait.
  const built = building(s);
  if (built && built.done * 2 < built.total) return { found: [], building: built };
  const { where, args } = filters(s, f);
  if (!f.type) where.push("d.type <> 'original'");
  let q, rows;
  try {
    [[q], { results: rows }] = await Promise.all([
      measure(s.ai, [`task: search result | query: ${f.query.slice(0, 1000)}`]),
      s.db.prepare(`SELECT path, marks, v, updated, total FROM (SELECT m.path, m.marks, m.v, d.updated, count(*) OVER () AS total, sum(length(m.v)) OVER (ORDER BY d.updated IS NULL, d.updated DESC, d.path) AS upto
        FROM meanings m JOIN documents d ON d.path = m.path WHERE ${where.join(" AND ")}) WHERE upto <= ?`).bind(...args, most * WIDTH).all(),
    ]);
  } catch (e) {
    console.warn("search by meaning is not available", String(e?.message ?? e).slice(0, 200));
    return { found: [] };
  }
  const left = rows.length ? rows[0].total - rows.length : 0;
  const short = left > 0 ? { compared: rows.length, left, since: rows.map((r) => r.updated).filter(Boolean).sort()[0] } : undefined;
  const best = [];
  for (const r of rows) {
    const v = fromText(r.v);
    let at = -1, top = -Infinity;
    for (let start = 0, i = 0; start < v.length; start += ROW, i++) {
      let dot = 0;
      for (let k = 0; k < SIZE; k++) dot += q[k] * v[start + k];
      dot /= lengthAt(v, start);
      if (dot > top) { top = dot; at = i; }
    }
    if (at >= 0) best.push({ path: r.path, marks: r.marks, at, alike: top / lengthAt(q, 0) });
  }
  best.sort((a, b) => b.alike - a.alike);
  const near = best.slice(0, limit).filter((b) => b.alike >= Math.max(floor, best[0].alike - BEHIND_BEST));
  if (!near.length) return { found: [], short, building: built };
  const wanted = near.map((b) => [b.path, JSON.parse(b.marks)[b.at][0]]);
  const { results } = await s.db.prepare(`SELECT ${COLUMNS}, s.n, s.heading, substr(s.text, 1, 300) AS snip FROM json_each(?) w
    JOIN documents d ON d.path = w.value ->> 0 JOIN sections s ON s.path = d.path AND s.n = w.value ->> 1`).bind(JSON.stringify(wanted)).all();
  const order = new Map(near.map((b, i) => [b.path, i]));
  return { found: results.sort((a, b) => order.get(a.path) - order.get(b.path)), short, building: built };
}

/**
 * How many notes have their meaning entry, when not all of them do yet. Null when all do. Read from what `learn`
 * last wrote, so that a search does not have to count every note.
 */
export function building(s) {
  const left = Number(s.meta.learning) || 0;
  const { total = 0 } = JSON.parse(s.meta.progress ?? "{}");
  return left > 0 && total ? { done: Math.max(0, total - left), total } : null;
}

/** One list from both searches. A note that does well in both comes first; an exact name always leads. */
export function together(byWords, byMeaning, limit) {
  const all = new Map();
  byWords.forEach((h, i) => all.set(h.path, { ...h, score: (h.named ? 10 : 0) + (h.every ? 1 : 0.6) / (10 + i) }));
  byMeaning.forEach((r, i) => {
    const score = (r.status === "deprecated" ? 0.4 : 1) / (10 + i), hit = all.get(r.path);
    if (hit) { hit.score += score; hit.why += ", and is close in meaning"; } else {
      const { n, heading, snip, ...d } = r;
      all.set(r.path, { ...d, score, why: "is close in meaning", parts: [{ n, heading, snip: snip.replace(/^#+ .*\n+/, "") }] });
    }
  });
  return [...all.values()].sort((a, b) => b.score - a.score).slice(0, limit);
}
