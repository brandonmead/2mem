// Links that 2mem makes by itself: a text named a document by its exact title. Which ones, is decided in hints.js. Here they are
// saved, all those of one document at once. Nobody asked for them, so they never get in the way of anything else.
import { AGENT_LIFE, UPKEEP, setMeta } from "./store.js";
import { note as writeDown } from "./events.js";
import { saveSettled } from "./check.js";
import { TO_MAKE } from "./hints.js";
import { hasApproval } from "./ledger.js";
import { ordinary } from "./map.js";
import { Refusal } from "./note.js";
import { ASK_LIFE, BY_ITSELF, updateNotes } from "./save.js";
import { settingsOf } from "./upkeep.js";

const nowS = () => Math.floor(Date.now() / 1000);
/** A link makes another version of a document. This one still gets its next part, or somebody has a question or a suggestion about the version it has now. */
const BUSY = `(d.status = 'unfinished' OR EXISTS (SELECT 1 FROM asks a, json_each(a.shas) j WHERE j.key = d.path AND (a.state IN ('accepted', 'working')
  OR (a.state = 'waiting' AND a.created > ?1) OR (a.state = 'suggested' AND (a.app = '${UPKEEP}' OR a.created > ?2)))))`;
const times = () => [nowS() - ASK_LIFE, nowS() - AGENT_LIFE];

/** The links to make in one document, with whether each is still right. Nothing when the document has to wait. `open` is the state they are in now. */
async function toMake(s, src, open = TO_MAKE) {
  const { results } = await s.db.prepare(`SELECT p.dst, d.title AS from_title, t.title, coalesce(d.locked = 0 AND ${ordinary(s)} AND ${ordinary(s, "t")} AND t.status <> 'deprecated', 0) AS good,
      EXISTS (SELECT 1 FROM links l WHERE (l.src = p.src AND l.dst = p.dst) OR (l.src = p.dst AND l.dst = p.src)) AS linked
    FROM possible p JOIN documents d ON d.path = p.src LEFT JOIN documents t ON t.path = p.dst WHERE p.src = ?3 AND p.open = ${open} AND NOT ${BUSY}`).bind(...times(), src).all();
  return results;
}

/** For the hourly work: those that had to wait are looked at again. */
export const lookAgain = (db) => db.prepare(`INSERT INTO meta (k, v) SELECT 'linking', 'yes' WHERE EXISTS (SELECT 1 FROM possible WHERE open = ${TO_MAKE}) ON CONFLICT (k) DO NOTHING`);

/** In the background: the links of one document. What cannot be made is a possible link, like all others. */
export async function linkThemselves(s) {
  const { db } = s, answered = (src, links) => db.prepare("UPDATE possible SET open = 0 WHERE src = ? AND dst IN (SELECT value FROM json_each(?))").bind(src, JSON.stringify(links.map((l) => l.dst)));
  if (!settingsOf(s.meta).exact) return db.batch([db.prepare(`UPDATE possible SET open = 1 WHERE open = ${TO_MAKE}`), setMeta(db, "linking", null)]);
  const next = await db.prepare(`SELECT p.src FROM possible p JOIN documents d ON d.path = p.src WHERE p.open = ${TO_MAKE} AND NOT ${BUSY} LIMIT 1`).bind(...times()).first();
  if (!next) return setMeta(db, "linking", null).run();
  const { src } = next, all = await toMake(s, src), links = await hasApproval(db, src) ? [] : all.filter((l) => l.good && !l.linked);
  // Possible links first, so that each is tried only once, also when this run is cut off.
  await db.batch([answered(src, all.filter((l) => l.linked)), db.prepare(`UPDATE possible SET open = 1 WHERE src = ? AND open = ${TO_MAKE}`).bind(src)]);
  if (!links.length) return;
  // Looked at once more when everything that happened on GitHub is known: a name must not get into an ordinary document when it
  // is that of a confidential one since.
  s.must = async () => {
    const still = (await toMake(s, src, 1)).filter((l) => l.good && !l.linked).map((l) => l.dst);
    if (!links.every((l) => still.includes(l.dst)) || await hasApproval(db, src)) throw new Refusal("The document has to wait, or is another one now.");
  };
  try {
    // The reason is in the history, where an agent can read it that may not see the other document.
    await updateNotes(s, { reason: "Looked after by 2mem", changes: [{ doc: `/${src}`, edits: links.map((l) => ({ op: "add", field: "relates_to", value: { path: `/${l.dst}`, note: BY_ITSELF } })) }] });
  } catch (e) {
    console.warn("no link made", e?.name);
    // Nobody waits for it, so nobody has to hear that it was not saved.
    if (!s.committed) return s.print && saveSettled(db, s.print).run();
  }
  await answered(src, links).run();
  await writeDown(s, { what: "saved", title: `Linked "${links[0].from_title}" to ${links.map((l) => `"${l.title}"`).join(", ")}`, why: "Named in the text by the exact title" });
}
