// Objects, as the owner sees them: documents that several AIs can work from, such as tasks. The owner switches them on in the
// settings. Their types are written in the same form as the ones an owner makes, and held to by the same rules. Until 2.0.2
// this was called the ledger, and inside the program it still is.
import { isAgent } from "./agents.js";
import * as M from "./map.js";
import { Refusal } from "./note.js";
import { dayStart, localDay, now } from "./time.js";
import { TYPES_FOLDER, parseType } from "./types.js";

const FILES = {
  item: `type: item
description: what has to be done, by whom and by when
fields:
  - {name: next_move, about: who has to do something now}
  - {name: due, kind: date, about: the day it was promised for}
  - {name: importance, values: [high, normal, low]}
  - {name: rank, kind: number, about: "its place in the person's own order, 1 first. Without one it is in the backlog"}
  - {name: agent, about: the AI that works on it}
  - {name: suggested_by, fixed: true, about: the agent that suggested it. 2mem fills this in}
states: [suggested, queued, active, waiting, done, dropped]
start: [queued, suggested, active, waiting]
moves:
  - {from: suggested, to: [queued, dropped]}
  - {from: queued, to: [active, waiting, done, dropped]}
  - {from: active, to: [queued, waiting, done, dropped]}
  - {from: waiting, to: [queued, active, done, dropped]}
  - {from: done, to: [active, queued]}
  - {from: dropped, to: queued}`,
  assignment: `type: assignment
description: one piece of work that is handed to one AI or session, and what came of it
search_priority: lower
fields:
  - {name: to, required: true, fixed: true, about: the agent or session that does it}
  - {name: from, about: who handed it over}
  - {name: for_task, about: "the task it serves, as its path, such as /item/fix-the-roof.md"}
  - {name: key, about: "what this run is for, such as a commit or the version of a document. A new key means new work"}
  - {name: done_when, required: true, about: how to tell that it is finished}
  - {name: results, about: where the output and any files are}
  - {name: stop_reason, about: why it was stopped while it was running}
  - {name: sent_back, kind: number, about: how often it was sent back. 2mem counts this}
states: [sent, accepted, running, returned, done, failed, cancelled]
start: sent
moves:
  - {from: sent, to: [accepted, cancelled]}
  - {from: accepted, to: [running, cancelled]}
  - {from: running, to: [returned, failed]}
  - {from: running, to: cancelled, needs: stop_reason}
  - {from: returned, to: [done, sent]}
  - {from: failed, to: [sent, cancelled]}`,
  event: `type: event
description: "what comes up on a day, once or again and again, such as a yearly report or a meeting"
fields:
  - {name: kind, values: [compliance, meeting, other], required: true, about: "compliance is what has to be filed, paid or renewed for somebody else"}
  - {name: date, kind: date, about: the day it is on or due. One that repeats always shows its next day here}
  - {name: repeats, about: "how it comes back, such as every year on May 1, every 10 days, every week on Monday, every month on the second Tuesday, or 30 days after it was done"}
  - {name: after, about: "instead of repeats: the event or task it comes after, such as the meeting before the minutes"}
  - {name: days_after, kind: number, about: how many days after that one is done}
  - {name: show, values: [next, year], about: "next shows one date at a time, year shows every date for a year ahead. Without it: year for a meeting, next for others"}
  - {name: exceptions, kind: list, about: "single later dates that are different, such as 2026-06-09 to 2026-06-16, or 2026-07-14 skipped"}
  - {name: notice_days, kind: number, about: "how many days before it has to show. Without it: 30 for compliance, 7 for others"}
  - {name: organization, about: the organization or person it is for}
  - {name: authority, about: who it goes to}
  - {name: last_done, kind: date, about: the day it was last done. 2mem fills this in}
  - {name: after_done, kind: date, about: the day from which days_after was counted. 2mem fills this in}
states: [planned, done, skipped, cancelled]
start: planned
moves:
  - {from: planned, to: [done, skipped, cancelled]}
  - {from: [done, skipped, cancelled], to: planned}`,
  card: `type: card
description: what a role for an AI is there for, and how it works. Instructions only
fields:
  - {name: name, required: true, about: the role in lowercase words joined by hyphens}
  - {name: host, about: the app it runs in}
  - {name: version}`,
  connection: `type: connection
description: what a connection to another service reaches, and whether it works
fields:
  - {name: kind, values: [mcp, api, command-line, other], required: true}
  - {name: host, about: the app or AI that uses it}
  - {name: scope, about: what it may do}
  - {name: limits, about: what it cannot do}
  - {name: tools, kind: list, about: the tools last seen}
  - {name: secret_kept_in, about: the name of the place. Never the secret itself}
  - {name: expires, kind: date}
  - {name: last_heard, kind: date}
  - {name: expected_days, kind: number, about: how many days without a word are normal}
  - {name: importance, values: [high, normal, low]}
  - {name: quiet_until, kind: date, about: until then an outage does not matter}
  - {name: quiet_because}
states: [active, degraded, needs-reconnecting, error, silent, quiet, retired]`,
  approval: `type: approval
description: what did the person say yes to, for exactly which version of a document
search_priority: lower
fields:
  - {name: doc, required: true, fixed: true, about: the document it is about}
  - {name: version, required: true, fixed: true, about: the version read_doc shows. The yes counts for no other one}
states: [asked, given, refused, withdrawn]
moves:
  - {from: asked, to: given, by: owner}
  - {from: asked, to: [refused, withdrawn]}
  - {from: given, to: withdrawn}`,
  grant: `type: grant
description: what may this agent see and change, and until when
search_priority: lower
fields:
  - {name: agent, required: true, fixed: true}
  - {name: access, values: [read, write], required: true, fixed: true}
  - {name: areas, kind: list, fixed: true}
  - {name: types, kind: list, fixed: true}
  - {name: until, kind: date, fixed: true}
states: [asked, given, ended]
moves:
  - {from: asked, to: given, by: owner}
  - {from: [asked, given], to: ended}`,
};

export const OBJECTS = Object.keys(FILES);

/** Changes when the types above do, so that a copy of 2mem that was updated takes the new ones. */
export const LEDGER_PRINT = "ledger 7";
export const ledgerTypes = () => Object.entries(FILES).map(([name, text]) => parseType(`${TYPES_FOLDER}${name}.md`, `---\n${text}\n---\n`, { ledger: true }).type);

const LONG = 14, SOON = 7;
const OWN = "In the person's own order, by rank", GROUPS = ["Past the promised day", `Waiting for more than ${LONG} days`, `Promised for the next ${SOON} days`, "Being worked on", "Next", "Waiting", "Suggested by an AI: for the person to accept or drop"];
const shift = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * The promised day in the person's own time. A due value with a time, such as 2026-12-21T23:00Z, is another day in Auckland.
 * The database knows no time zones, so it moves by how far the zone is ahead today; the day shown is worked out exactly.
 */
function dueDay(s, field) {
  const day = localDay(now(), s.meta.zone), ahead = Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(dayStart(day, s.meta.zone))) / 1000);
  return `coalesce(CASE WHEN length(${field}) > 10 THEN date(${field}, '${ahead} seconds') END, substr(${field}, 1, 10))`;
}
const exactDue = (s, d) => (d.due_at?.length > 10 && !Number.isNaN(Date.parse(d.due_at)) ? localDay(new Date(Date.parse(d.due_at)).toISOString(), s.meta.zone) : d.due);

const ROUGHLY = "CASE importance WHEN 'high' THEN 0 WHEN 'low' THEN 2 ELSE 1 END, due IS NULL, due, updated, path";
/** A rank as a number. What somebody wrote there by hand and is none counts as no rank, not as 0. */
const asRank = (v) => `CASE WHEN ${v} GLOB '[-0-9]*' AND ${v} GLOB '*[0-9]*' AND substr(${v}, 2) NOT GLOB '*[^0-9.]*' AND ${v} NOT GLOB '*.*.*' THEN CAST(${v} AS REAL) END`;

/**
 * The open items in the order in which to do them. Those with a rank come first, each with its `place` among them. The others
 * follow by `part`, one of GROUPS. `first`: how many places of the person's own order are enough. Then only those are given, and
 * what cannot wait, and what is late comes before them all.
 */
async function inOrder(s, f, limit, skip, first = 0) {
  const { where, args } = M.filters(s, f), day = localDay(now(), s.meta.zone);
  const field = (name) => `(SELECT substr(value, 1, 200) FROM facts WHERE path = d.path AND name = '${name}')`;
  const { results } = await s.db.prepare(`WITH open AS (SELECT ${M.columns(s)}, ${dueDay(s, field("due"))} AS due, ${field("due")} AS due_at, ${field("next_move")} AS next_move, ${field("importance")} AS importance, ${field("agent")} AS agent, ${field("rank")} AS written
      FROM documents d WHERE ${where.join(" AND ")} AND d.status NOT IN ('done', 'dropped')),
    sorted AS (SELECT *, CASE WHEN status <> 'suggested' THEN ${asRank("written")} END AS rank, CASE WHEN status = 'suggested' THEN 6 WHEN due < ? THEN 0 WHEN status = 'waiting' AND since < ? THEN 1 WHEN due <= ? THEN 2
      WHEN status = 'active' THEN 3 WHEN status = 'waiting' THEN 5 ELSE 4 END AS part FROM open),
    placed AS (SELECT *, CASE WHEN rank IS NOT NULL THEN row_number() OVER (PARTITION BY rank IS NULL ORDER BY rank, ${ROUGHLY}) END AS place FROM sorted)
    SELECT *, count(*) OVER () AS total FROM placed ${first ? `WHERE part <= 3 OR (importance = 'high' AND status = 'queued') OR place <= ${first}` : ""}
    ORDER BY ${first ? "part > 0, " : ""}place IS NULL, place, part, ${ROUGHLY} LIMIT ? OFFSET ?`)
    .bind(...args, day, dayStart(shift(day, -LONG), s.meta.zone), shift(day, SOON), limit, skip).all();
  return results.map((d) => ({ ...d, due: exactDue(s, d) }));
}
/** What the owner's page shows first: late, the top of their own order, waiting for long, promised for the next days, begun, or of high importance. */
export async function pressing(s, limit) {
  const rows = await inOrder(s, { type: "item" }, limit, 0, limit);
  return { rows: rows.map((d) => ({ ...d, note: [d.place && `Number ${d.place} in your order.`, d.part === 1 ? `Waiting for more than ${LONG} days.` : d.status === "active" ? "Being worked on." : d.status === "waiting" && "Waiting."].filter(Boolean).join(" ") })), total: rows[0]?.total ?? 0 };
}
/** All of them, for the page where the owner puts them in order. */
export async function ordered(s, limit, skip) {
  const rows = await inOrder(s, { type: "item" }, limit, skip), day = localDay(now(), s.meta.zone);
  return { rows, total: rows[0]?.total ?? 0, raise: skip ? [] : toRaise(await inOrder(s, { type: "item" }, MOST, 0), day).slice(0, FIRST) };
}
const MOST = 10_000, FIRST = 5;
/**
 * A date never changes the person's order. It is only a reason to suggest another place: for what is late or promised for the
 * next days, and is not among the first ones. Without an order there is nothing to change: these come first already.
 */
const toRaise = (rows, day) => (rows.some((d) => d.place) ? rows : []).filter((d) => ["queued", "active"].includes(d.status) && d.due && d.due <= shift(day, SOON) && !(d.place <= FIRST && d.place));

/**
 * The tasks with a place in the person's order, whoever asks, so that a number means the same everywhere: the one on their own
 * page. Titles in here are only for the owner.
 */
const wholeOrder = async (s) => (await inOrder(Object.assign(Object.create(s), { open: true, app: {} }), { type: "item" }, MOST, 0)).filter((d) => d.place);
/** The number of each task. An agent gets none: a gap would tell it of a task it may not see. */
const numbersFor = async (s) => new Map(isAgent(s) ? [] : (await wholeOrder(s)).map((d) => [d.path, d.place]));
export const numberOf = async (s, path) => (await numbersFor(s)).get(path);

/** A number between these two, as short as possible. */
function between(a, b, at) {
  if (a === undefined) return b === undefined ? 1 : Math.ceil(b) - 1;
  if (b === undefined) return Math.floor(a) + 1;
  // Below one millionth a number is written in another way, which the database does not read as a rank.
  for (let digits = 0; digits <= (Math.abs(a) < 1 ? 6 : 12); digits++) {
    const n = Number(((a + b) / 2).toFixed(digits));
    if (n > a && n < b) return n;
  }
  throw new Refusal(`There is no room left at number ${at}, so nothing was changed. An AI can make room: it takes the number away from every task from ${at} on, and then gives them their numbers again, in the same order.`);
}
/**
 * What to write as the rank of these items, [{ path, place }], for each to get the place that was asked for:
 * Map path => { rank, place, was }. The one that has the place, and those after it, count one further from then on. Only the
 * items that were asked for change, so each gets a number between those of its neighbors.
 */
export async function placesFor(s, wanted) {
  const asked = s.types.some((t) => t.name === "item" && t.ledger) ? wanted.filter((w) => w.path.startsWith("item/") && ["number", "string"].includes(typeof w.place) && String(w.place).trim() && Number.isFinite(Number(w.place))).map((w) => ({ path: w.path, place: Math.ceil(Number(w.place)) })) : [];
  if (!asked.length) return new Map();
  const all = await wholeOrder(s), old = new Map(all.map((d) => [d.path, d])), list = all.filter((d) => !asked.some((w) => w.path === d.path));
  for (const { path, place } of asked.toSorted((a, b) => a.place - b.place)) {
    const at = Math.min(list.length + 1, Math.max(1, place)), a = list[at - 2]?.rank, b = list[at - 1]?.rank, is = old.get(path);
    const stays = is && ((asked.length === 1 && is.place === at) || ((a === undefined || a < is.rank) && (b === undefined || is.rank < b)));
    list.splice(at - 1, 0, { path, rank: stays ? is.rank : between(a, b, at) });
  }
  return new Map(asked.map(({ path }) => { const i = list.findIndex((d) => d.path === path); return [path, { rank: list[i].rank, place: i + 1, was: old.get(path)?.place }]; }));
}

/** The same in words. What is late, or has waited long, says so. */
export async function agenda(s, f, limit, skip, line) {
  const results = await inOrder(s, f, limit, skip), day = localDay(now(), s.meta.zone), ranked = results.some((d) => d.place);
  const numbers = ranked ? await numbersFor(s) : new Map(), raise = ranked && !isAgent(s) ? toRaise(results.map((d) => ({ ...d, place: numbers.get(d.path) })), day) : [];
  let group = "";
  const rows = results.map((d) => {
    const late = d.due && d.due < day ? Math.round((Date.parse(day) - Date.parse(d.due)) / 86_400_000) : 0;
    const more = [numbers.has(d.path) && `rank ${numbers.get(d.path)}`, d.importance && d.importance !== "normal" && `${d.importance} importance`, d.next_move ? `next move: ${d.next_move}` : d.status === "waiting" && "nobody is named for the next move",
      d.due && `promised for ${d.due}${late ? `, ${late} day${late > 1 ? "s" : ""} ago` : ""}`, d.agent && `agent: ${d.agent}`].filter(Boolean).join("; ");
    const now = d.place ? OWN : `${ranked && d.part < 6 ? "Backlog, not in that order. " : ""}${GROUPS[d.part]}`, head = now === group ? "" : `${group && "\n"}${now}:\n`;
    group = now;
    return `${head}- ${line(d)}${more ? `: ${more}` : ""}\n  ${d.description.replace(/\s+/g, " ").slice(0, 160)}`;
  });
  return { rows, total: results[0]?.total ?? 0, raise: raise.length ? `\n\nLate or due soon, and not among the first ${FIRST} of the person's order: ${raise.slice(0, FIRST).map((d) => `[${d.title}](/${d.path})`).join(", ")}. A date does not change the order. You can suggest a better place, but set a rank only when the person says yes.` : "" };
}

/** All tasks side by side, for "how do things stand": what is in each state, with what was finished in the last week. */
export const COLUMNS = { suggested: "Suggested by an AI, for the person to accept or drop", queued: "To do", active: "Being worked on", waiting: "Waiting", done: "Finished in the last 7 days" }, IN_COLUMN = 10;
/** The tasks of every column, at most `most` in each, with how many there are. */
export async function onBoard(s, f, most = IN_COLUMN) {
  const { where, args } = M.filters(s, { ...f, type: "item" }), week = dayStart(shift(localDay(now(), s.meta.zone), -7), s.meta.zone);
  const field = (name) => `(SELECT substr(value, 1, 200) FROM facts WHERE path = d.path AND name = '${name}')`;
  const { results } = await s.db.prepare(`WITH all_items AS (SELECT ${M.columns(s)}, ${dueDay(s, field("due"))} AS due, ${field("due")} AS due_at, ${field("agent")} AS agent, ${field("importance")} AS importance, ${field("next_move")} AS next_move, ${field("rank")} AS written FROM documents d WHERE ${where.join(" AND ")}
      AND (d.status IN ('suggested', 'queued', 'active', 'waiting') OR (d.status = 'done' AND d.since >= ?))),
    ranked AS (SELECT *, CASE WHEN status NOT IN ('done', 'suggested') THEN ${asRank("written")} END AS rank FROM all_items),
    placed AS (SELECT *, count(*) OVER (PARTITION BY status) AS n, row_number() OVER (PARTITION BY status ORDER BY CASE WHEN status = 'done' THEN since END DESC, rank IS NULL, rank, ${ROUGHLY}) AS place FROM ranked)
    SELECT * FROM placed WHERE place <= ? ORDER BY status, place`).bind(...args, week, most).all();
  return Map.groupBy(results.map((d) => ({ ...d, due: exactDue(s, d) })), (d) => d.status);
}
export async function board(s, f, line) {
  const by = await onBoard(s, f), numbers = [...by.values()].flat().some((d) => d.rank !== null) ? await numbersFor(s) : new Map();
  return Object.entries(COLUMNS).map(([status, name]) => {
    const rows = by.get(status) ?? [], n = rows[0]?.n ?? 0;
    return `${name} (${n})${rows.length ? `:\n${rows.map((d) => `- ${line(d)}${[numbers.has(d.path) && `rank ${numbers.get(d.path)}`, d.importance === "high" && "high importance", d.due && status !== "done" && `promised for ${d.due}`, d.agent && `agent: ${d.agent}`].filter(Boolean).map((x) => `; ${x}`).join("")}`).join("\n")}` : ""}${n > rows.length ? `\n- and ${n - rows.length} more: find_docs with type item and status ${status}` : ""}`;
  }).join("\n\n");
}

/** Everything else in the ledger of one kind, newest first, with the fields it has. */
export async function kept(s, type, limit, skip = 0) {
  const { results } = await s.db.prepare(`SELECT ${M.columns(s)}, (SELECT json_group_object(name, substr(value, 1, ${type === "grant" ? 5000 : 300})) FROM facts WHERE path = d.path) AS f, count(*) OVER () AS total
    FROM documents d WHERE d.path > ?1 || '/' AND d.path < ?1 || '0' AND ${M.visible(s)} ORDER BY d.updated DESC, d.path LIMIT ?2 OFFSET ?3`).bind(type, limit, skip).all();
  return { rows: results.map((d) => ({ ...d, f: JSON.parse(d.f ?? "{}") })), total: results[0]?.total ?? 0 };
}

/** The tasks that have no column on the board for good: finished, dropped, or with a status that is not one of the steps. */
const PAST = (s) => `FROM documents d WHERE d.path > 'item/' AND d.path < 'item0' AND d.status NOT IN ('suggested', 'queued', 'active', 'waiting') AND ${M.visible(s)}`;
export const countPast = async (s) => (await s.db.prepare(`SELECT count(*) AS n ${PAST(s)}`).first()).n;
export async function past(s, limit, skip = 0) {
  const { results } = await s.db.prepare(`SELECT ${M.columns(s)}, count(*) OVER () AS total ${PAST(s)} ORDER BY d.updated DESC, d.path LIMIT ? OFFSET ?`).bind(limit, skip).all();
  return { rows: results, total: results[0]?.total ?? 0 };
}

/** Is there a yes to this document, or a question for one? Any change to it would end that. */
export const hasApproval = async (db, path) => !!await db.prepare(`SELECT 1 FROM facts f JOIN documents d ON d.path = f.path WHERE f.name = 'doc' AND f.value = ? AND d.path > 'approval/' AND d.path < 'approval0' AND d.status IN ('asked', 'given') LIMIT 1`).bind(`/${path}`).first();

/** Did the owner approve exactly this version of this document? */
export const isApproved = async (db, path, sha) => !!await db.prepare(`SELECT 1 FROM documents d WHERE d.path > 'approval/' AND d.path < 'approval0' AND d.status = 'given'
  AND EXISTS (SELECT 1 FROM facts WHERE path = d.path AND name = 'doc' AND value = ?) AND EXISTS (SELECT 1 FROM facts WHERE path = d.path AND name = 'version' AND value = ?) LIMIT 1`).bind(`/${path}`, sha).first();
