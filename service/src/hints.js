// Possible links. Looking for them during a save took two thirds of its computing time. So a save only writes down what
// is new, the work in the background looks a little later, and the next answer of any tool says what it found.
import { COLUMNS, mentions, visible } from "./map.js";
import { RESEMBLES, closest } from "./meaning.js";
import { setMeta } from "./store.js";

const FEW = 3; // more documents in one save are an import, where suggestions would only be noise
const ENOUGH = 20, KEEP = 40_000; // characters of new text
const READY = 10; // suggestions waiting to be told; older ones make room here, and stay in the list of possible links

/**
 * Statements that write down which saved documents are worth a look: [{ path, text, fresh, skip }]. Confidential ones are
 * skipped, because whatever is found is told to the next AI, and so are copies from elsewhere.
 */
export function lookLater(s, list) {
  const worth = list.length > FEW ? [] : list.filter((x) => !x.skip && x.text.trim().length >= ENOUGH);
  if (!worth.length) return [];
  s.meta.suggest = "yes";
  return [...worth.map((x) => s.db.prepare(`INSERT INTO hints (path, text, fresh) VALUES (?1, ?2, ?3) ON CONFLICT (path) DO UPDATE SET
    text = substr(text || char(10) || excluded.text, 1, ${KEEP}), fresh = max(fresh, excluded.fresh)`).bind(x.path, x.text.slice(0, KEEP), x.fresh ? 1 : 0)),
  setMeta(s.db, "suggest", "yes")];
}

/** In the background: look at one saved document. */
export async function suggest(s) {
  const h = await s.db.prepare(`SELECT h.path, h.text, h.fresh, d.title, d.description, ${visible(s)} AS shown FROM hints h LEFT JOIN documents d ON d.path = h.path LIMIT 1`).first();
  if (!h) return s.db.prepare("DELETE FROM meta WHERE k = 'suggest' AND NOT EXISTS (SELECT 1 FROM hints)").run();
  const found = [];
  if (h.shown) {
    const { results: linked } = await s.db.prepare("SELECT dst AS path FROM links WHERE src = ?1 UNION SELECT src FROM links WHERE dst = ?1").bind(h.path).all();
    const skip = new Set([h.path, ...linked.map((l) => l.path)]);
    for (const m of await mentions(s, h.text, skip)) { found.push([h.path, m.path, "mentions"]); skip.add(m.path); }
    if (h.fresh) {
      const { found: alike } = await closest(s, { query: `${h.title}. ${h.description}` }, { limit: 6, floor: RESEMBLES });
      found.push(...alike.filter((d) => !skip.has(d.path) && d.status !== "deprecated").slice(0, 2).map((d) => [h.path, d.path, "resembles"]));
    }
  }
  const before = JSON.parse((await s.db.prepare("SELECT v FROM meta WHERE k = 'hints'").first())?.v ?? "[]");
  // Found before, in either direction? Then it was told already, or the owner said no, and it is not brought up again.
  // Only a name in the text is news about two that merely resembled each other.
  const { results: known } = found.length ? await s.db.prepare("SELECT src, dst, why, open FROM possible WHERE src = ?1 OR dst = ?1").bind(h.path).all() : { results: [] };
  const fresh = found.filter(([a, b, why]) => !known.some((k) => (k.src === a && k.dst === b && !(k.open && k.why !== why && why === "mentions")) || (k.src === b && k.dst === a)));
  const ready = [...before.filter(([a, b]) => !fresh.some(([x, y]) => a === x && b === y)), ...fresh].slice(-READY);
  // Saved again in the meantime? Then the text is longer now, and stays for the next run.
  await s.db.batch([s.db.prepare("DELETE FROM hints WHERE path = ?1 AND text = ?2").bind(h.path, h.text), ...(fresh.length ? [setMeta(s.db, "hints", ready),
    s.db.prepare("INSERT INTO possible (src, dst, why) SELECT value ->> 0, value ->> 1, value ->> 2 FROM json_each(?) WHERE true ON CONFLICT (src, dst) DO UPDATE SET why = excluded.why").bind(JSON.stringify(fresh))] : [])]);
}

/** Every possible link that nobody made yet and the owner did not decline: at most `limit`, and how many there are. */
export async function openLinks(s, limit) {
  const { results } = await s.db.prepare(`SELECT p.src, p.dst, p.why, d.title AS a, t.title AS b, count(*) OVER () AS total FROM possible p
    JOIN documents d ON d.path = p.src JOIN documents t ON t.path = p.dst
    WHERE p.open = 1 AND d.status <> 'deprecated' AND t.status <> 'deprecated' AND ${visible(s)} AND ${visible(s, "t")}
      AND NOT EXISTS (SELECT 1 FROM links l WHERE (l.src = p.src AND l.dst = p.dst) OR (l.src = p.dst AND l.dst = p.src))
    ORDER BY p.src, p.dst LIMIT ?`).bind(limit).all();
  return { rows: results, total: results[0]?.total ?? 0 };
}
export const decline = (db, src, dst) => db.prepare("UPDATE possible SET open = 0 WHERE src = ? AND dst = ?").bind(src, dst).run();

/** What was found, said once: only what this AI may see, and what nobody linked in the meantime. */
export async function suggestions(s) {
  if (!s.meta.hints) return "";
  const pairs = JSON.parse(s.meta.hints);
  const { results } = await s.db.prepare(`SELECT ${COLUMNS} FROM documents d WHERE d.path IN (SELECT value FROM json_each(?)) AND ${visible(s)}`).bind(JSON.stringify(pairs.flatMap(([a, b]) => [a, b]))).all();
  const { results: linked } = await s.db.prepare("SELECT src, dst FROM links WHERE src IN (SELECT value ->> 0 FROM json_each(?1)) OR dst IN (SELECT value ->> 0 FROM json_each(?1))").bind(s.meta.hints).all();
  const { meta } = await s.db.prepare("DELETE FROM meta WHERE k = 'hints' AND v = ?").bind(s.meta.hints).run();
  delete s.meta.hints;
  if (!meta.changes) return "";
  const name = new Map(results.map((d) => [d.path, `[${d.title}](/${d.path})`]));
  const joined = new Set(linked.flatMap((l) => [`${l.src} ${l.dst}`, `${l.dst} ${l.src}`]));
  const rows = pairs.filter(([a, b]) => name.has(a) && name.has(b) && !joined.has(`${a} ${b}`)).map(([a, b, why]) => `- ${name.get(a)} ${why} ${name.get(b)}`);
  return rows.length ? `Possible links, found by 2mem for documents saved a little earlier:\n${rows.join("\n")}\nAdd one to relates_to only if it really belongs. If two are about the same thing, tell the person, and offer to keep one. They stay listed under find_docs with problems, and on the person's 2mem page.` : "";
}
