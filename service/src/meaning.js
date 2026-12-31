// Search by meaning, so "holiday" also finds a note that says "trip". Each piece of a note is turned
// into 256 numbers by a model in the owner's own Cloudflare account, and kept in the owner's database.
// Word search never depends on this: when the model is away or the day's allowance is used up, it is skipped.
import { EXCLUDED, ORIGINALS, UNKNOWN, columns, filters, findDates, weight } from "./map.js";

const MODEL = "@cf/google/embeddinggemma-2";
const SIZE = 256;
const ROW = 258; // an entry as stored: 256 whole numbers from -127 to 127, then its length in two parts
const PIECE = 3000; // characters in one piece
const STEP = { notes: 10, pieces: 20 };
// How alike a piece must be to count, on its own and compared with the best one. To be tuned on real notes.
const FLOOR = 0.35, BEHIND_BEST = 0.12;
// Tried with this model on 35 made-up documents (December 2026). A question or a description scored 0.69 to 0.85 with a text
// that answers it, and 0.52 to 0.70 with one that has nothing to do with it.
export const RESEMBLES = 0.7; // for suggesting a link, and for a search that found an answer
const FITS = 0.62; // a description that scores less with all of its own text has nothing to do with it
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

// A rough copy of an entry: each of its numbers in four steps, 64 bytes instead of 258. It is quick to load and to
// compare, and picks the pieces worth a proper look; the full numbers decide. Pieces, not whole notes: a few long notes
// can hold most of a library. Tried on a real library of 5,800 pieces with 52 searches (December 2026): a look at the
// best 200 kept every best result and 99% of all results shown, and loaded a tenth of what the best 64 notes did.
const ROUGH = SIZE / 4, LOOK = 256, STEPS = [-3, -1, 1, 3];
function roughOf(v) {
  const n = v.length / ROW, out = new Int8Array(n * ROUGH);
  for (let p = 0; p < n; p++) {
    const from = p * ROW, edge = lengthAt(v, from) / Math.sqrt(SIZE);
    for (let i = 0; i < SIZE; i++) {
      const x = v[from + i];
      out[p * ROUGH + (i >> 2)] |= (x < 0 ? (x < -edge ? 0 : 1) : (x > edge ? 3 : 2)) << ((i & 3) * 2);
    }
  }
  return out;
}
const roughText = (text) => toText(roughOf(fromText(text)));

/** Adds to `out` how alike each rough entry is to `q`. What every possible byte adds is worked out once for each search. */
function roughly(q) {
  const adds = new Float64Array(ROUGH * 256), squares = new Float64Array(256);
  for (let b = 0; b < 256; b++) {
    const four = [0, 2, 4, 6].map((at) => STEPS[(b >> at) & 3]);
    squares[b] = four.reduce((n, x) => n + x * x, 0);
    for (let k = 0; k < ROUGH; k++) adds[k * 256 + b] = four[0] * q[k * 4] + four[1] * q[k * 4 + 1] + four[2] * q[k * 4 + 2] + four[3] * q[k * 4 + 3];
  }
  return (r, out) => {
    for (let at = 0; at < r.length; at += ROUGH) {
      let dot = 0, sum = 0;
      for (let k = 0; k < ROUGH; k++) { const b = r[at + k] & 255; dot += adds[k * 256 + b]; sum += squares[b]; }
      out.push(dot / Math.sqrt(sum));
    }
  };
}

/** The pieces that look most alike, as [path, which piece]. */
function likely(q, rows, look) {
  const compare = roughly(q), scores = [], upto = [];
  for (const r of rows) { compare(fromText(r.rough), scores); upto.push(scores.length); }
  const edge = scores.length > look ? Float64Array.from(scores).sort()[scores.length - look] : -Infinity, out = [];
  for (let r = 0, i = 0; r < rows.length; r++) for (const from = i; i < upto[r]; i++) if (scores[i] >= edge) out.push([rows[r].path, i - from]);
  return out;
}

/** After an update: make the rough copies that are missing, from what is already known. Returns how many it made. */
export async function roughen(s, limit = 40) {
  const { results } = await s.db.prepare("SELECT path, v FROM meanings WHERE rough IS NULL LIMIT ?").bind(limit).all();
  await s.db.batch([...results.map((r) => s.db.prepare("UPDATE meanings SET rough = ?3 WHERE path = ?1 AND v = ?2").bind(r.path, r.v, roughText(r.v))),
    ...(results.length < limit ? [s.db.prepare("DELETE FROM meta WHERE k = 'roughen'")] : [])]);
  return results.length;
}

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
    LEFT JOIN meanings m ON m.path = d.path WHERE ${UNKNOWN} ORDER BY d.path LIMIT ?`).bind(STEP.notes).all();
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
  await db.batch([...plans.map(({ d, entries, whole }) => {
    const v = entries.map((e) => e[2]).join("");
    return db.prepare(`INSERT INTO meanings (path, sha, marks, v, rough) SELECT ?1, ?2, ?3, ?4, ?5 WHERE EXISTS (SELECT 1 FROM documents WHERE path = ?1)
      ON CONFLICT (path) DO UPDATE SET sha = excluded.sha, marks = excluded.marks, v = excluded.v, rough = excluded.rough`)
      .bind(d.path, whole ? d.sha : "", JSON.stringify(entries.map(([n, m]) => [n, m])), v, roughText(v));
  }),
  db.prepare("INSERT INTO meta (k, v) VALUES ('learning', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v").bind(String(left))]);
  s.meta.learning = String(left);
  return left;
}

/** As many notes as may be compared, those changed last first, when there are more pieces than `most`. */
function newest(rows, most) {
  const pieces = (r) => (r.rough ? Math.floor(r.rough.length * 0.75 / ROUGH) : r.size / WIDTH);
  if (rows.reduce((n, r) => n + pieces(r), 0) <= most) return rows;
  const order = rows.toSorted((a, b) => !a.updated - !b.updated || (a.updated < b.updated ? 1 : a.updated > b.updated ? -1 : a.path < b.path ? -1 : 1));
  let n = 0;
  const end = order.findIndex((r) => (n += pieces(r)) > most);
  return order.slice(0, end);
}

/**
 * The pieces closest in meaning to some words, best first. Empty when this cannot be done now.
 * `short` is set when not every note could be compared: how many were, how many were not, and how far back it went.
 */
export async function closest(s, f, { limit = 12, floor = FLOOR, most = MOST, look = LOOK } = {}) {
  if (!s.ai) return { found: [] };
  // While most notes have no entry yet, the few that do would come up for every search, so wait.
  const built = await building(s);
  if (built && built.done * 2 < built.total) return { found: [], building: built };
  const { where, args } = filters(s, f);
  where.push(ORIGINALS(f), EXCLUDED(s, f));
  let q, all, rows, full;
  try {
    // Two rows for each note. Counting in the database as well took seven, and rows are what the free plan counts.
    [[q], { results: all }] = await Promise.all([
      measure(s.ai, [`task: search result | query: ${f.query.slice(0, 1000)}`]),
      s.db.prepare(`SELECT m.path, m.rough, d.updated, CASE WHEN m.rough IS NULL THEN length(m.v) END AS size
        FROM meanings m JOIN documents d ON d.path = m.path WHERE ${where.join(" AND ")}`).bind(...args).all(),
    ]);
    rows = newest(all, most);
    // Right after an update some have no rough copy yet. Those all get the proper look, so nothing is missed.
    const whole = rows.filter((r) => r.rough === null).map((r) => r.path);
    full = (await s.db.batch([
      s.db.prepare(`SELECT m.path, w.value ->> 1 AS piece, substr(m.v, (w.value ->> 1) * ${WIDTH} + 1, ${WIDTH}) AS v FROM json_each(?) w JOIN meanings m ON m.path = w.value ->> 0`)
        .bind(JSON.stringify(likely(q, rows.filter((r) => r.rough), look))),
      ...(whole.length ? [s.db.prepare("SELECT path, 0 AS piece, v FROM meanings WHERE path IN (SELECT value FROM json_each(?))").bind(JSON.stringify(whole))] : []),
    ])).flatMap((r) => r.results);
  } catch (e) {
    console.warn("search by meaning is not available", String(e?.message ?? e).slice(0, 200));
    return { found: [] };
  }
  const left = rows.length ? all.length - rows.length : 0;
  const short = left > 0 ? { compared: rows.length, left, since: rows.map((r) => r.updated).filter(Boolean).sort()[0] } : undefined;
  const notes = new Map();
  for (const r of full) {
    const v = fromText(r.v);
    for (let start = 0, i = r.piece; start < v.length; start += ROW, i++) {
      let dot = 0;
      for (let k = 0; k < SIZE; k++) dot += q[k] * v[start + k];
      const alike = dot / lengthAt(v, start) / lengthAt(q, 0);
      if (!(alike <= notes.get(r.path)?.alike)) notes.set(r.path, { path: r.path, at: i, alike });
    }
  }
  const best = [...notes.values()].sort((a, b) => b.alike - a.alike);
  const near = best.slice(0, limit).filter((b) => b.alike >= Math.max(floor, best[0].alike - BEHIND_BEST));
  if (!near.length) return { found: [], short, building: built };
  // `marks` says which section each piece came from.
  const { results } = await s.db.prepare(`SELECT ${columns(s)}, s.n, s.heading, substr(s.text, 1, 300) AS snip FROM json_each(?) w
    JOIN meanings m ON m.path = w.value ->> 0 JOIN documents d ON d.path = m.path
    JOIN sections s ON s.path = d.path AND s.n = json_extract(m.marks, '$[' || (w.value ->> 1) || '][0]')`).bind(JSON.stringify(near.map((b) => [b.path, b.at]))).all();
  const alike = new Map(near.map((b) => [b.path, b.alike]));
  return { found: results.map((r) => ({ ...r, alike: alike.get(r.path) })).sort((a, b) => b.alike - a.alike), short, building: built };
}

/** For upkeep: how alike some documents are to all of them, from the rough copy of how each one begins. */
export function look(rough, which) {
  const all = rough.map((t) => fromText(t).slice(0, ROUGH));
  return which.map((i) => {
    const q = Array.from({ length: SIZE }, (_, k) => STEPS[(all[i][k >> 2] >> ((k & 3) * 2)) & 3]), length = Math.sqrt(q.reduce((n, x) => n + x * x, 0));
    const compare = roughly(q), out = [];
    for (const r of all) compare(r, out);
    return out.map((x) => x / length);
  });
}

/**
 * For upkeep: the documents whose own description would not find their text. Only longer ones, with a text in several
 * pieces: the first piece holds the description itself, so it says nothing.
 */
export async function compareDescriptions(s, docs) {
  const { results } = await s.db.prepare("SELECT path, v FROM meanings WHERE length(v) >= ?2 AND path IN (SELECT value FROM json_each(?1))").bind(JSON.stringify(docs.filter((d) => d.description.trim()).map((d) => d.path)), 4 * WIDTH).all();
  if (!results.length) return [];
  const v = new Map(results.map((r) => [r.path, fromText(r.v)])), some = docs.filter((d) => v.has(d.path));
  let asked;
  try { asked = await measureMany(s.ai, some.map((d) => `task: search result | query: ${d.description.slice(0, 1000)}`)); } catch { return []; }
  return some.filter((d, i) => {
    const all = v.get(d.path), q = asked[i];
    for (let start = ROW; start < all.length; start += ROW) {
      let dot = 0;
      for (let k = 0; k < SIZE; k++) dot += q[k] * all[start + k];
      if (dot / lengthAt(all, start) / lengthAt(q, 0) >= FITS) return false;
    }
    return true;
  });
}

/**
 * How many notes have their meaning entry, when not all of them do yet. Null when all do. Notes are counted only then:
 * the total in `progress` is from the last time they were read from GitHub, and does not know later saves.
 */
export async function building(s) {
  const left = Number(s.meta.learning) || 0;
  const total = left > 0 ? await known(s.db, s.meta.progress) : 0;
  return total ? { done: Math.max(0, total - left), total } : null;
}

/** How many notes there are: those in the database, or while they are still being read from GitHub, all that are there. */
export async function known(db, progress) {
  const { done = 0, total = 0 } = JSON.parse(progress ?? "{}");
  return done < total ? total : (await db.prepare("SELECT count(*) AS n FROM documents").first()).n;
}

/** One list from both searches. A note that does well in both comes first; an exact name always leads. */
export function together(byWords, byMeaning, limit) {
  const all = new Map();
  byWords.forEach((h, i) => all.set(h.path, { ...h, score: (h.named ? 10 : 0) + (h.every ? 1 : 0.6) / (10 + i) }));
  byMeaning.forEach((r, i) => {
    const score = Math.min(1, weight(r)) / (10 + i), hit = all.get(r.path);
    if (hit) { hit.score += score; hit.why += ", and is close in meaning"; } else {
      const { n, heading, snip, ...d } = r;
      all.set(r.path, { ...d, score, why: "is close in meaning", parts: [{ n, heading, snip: snip.replace(/^#+ .*\n+/, "") }] });
    }
  });
  // A long list holds many words, so words alone also find it for questions about something else. A higher priority counts
  // only when its meaning fits too, or when there is nothing to tell that from.
  const fits = new Set(byMeaning.map((r) => r.path));
  for (const h of byWords) if (weight(h) > 1 && (fits.has(h.path) || !fits.size)) {
    const lifted = all.get(h.path);
    lifted.score *= weight(h); lifted.why += ", and has a higher search priority";
  }
  return [...all.values()].sort((a, b) => b.score - a.score).slice(0, limit);
}
