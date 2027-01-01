// The owner's own kinds of document, as they describe them in _meta/types/, and their processes, in _meta/processes/. Only
// the owner writes these files; an AI can read them. Nothing here talks to GitHub or Cloudflare.
import * as N from "./note.js";

export const TYPES_FOLDER = "_meta/types/", PROCESSES_FOLDER = "_meta/processes/";
/** The rules folder: an AI reads it, and never changes it. */
export const isRule = (path) => path.startsWith("_meta/");
export const isTypeFile = (path) => /^_meta\/types\/[^/]+\.md$/.test(path);
/** The names of the types that have a file, also when that has a mistake in it and the type cannot be used just now. */
export const withFile = (meta) => (meta.types_sha ?? "").split("\n").map((l) => l.replace(/ \S*$/, "")).filter(isTypeFile).map((p) => p.slice(TYPES_FOLDER.length, -3));
export const isProcessFile = (path) => /^_meta\/processes\/[^/]+\.md$/.test(path);
export const MAX_TYPES = 30;
const MAX_FILE = 20_000;
/** The types of 2mem's own objects, see ledger.js. Their names are never free, or switching it on could clash with an own type. */
export const LEDGER_NAMES = ["item", "assignment", "card", "connection", "approval", "grant", "event", "log", "process", "suggestion", "announcement", "board"];

const NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/, FIELD = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;
/** What a field can hold, and how to say that it does not. */
const KINDS = {
  text: [(v) => typeof v === "string", "text"],
  number: [(v) => typeof v === "string" && /^-?\d+(?:\.\d+)?$/.test(v), "a number"],
  date: [(v) => typeof v === "string" && !!N.momentOf(v), "a day such as 2026-01-31"],
  yes_no: [(v) => typeof v === "boolean", "true or false"],
  list: [(v) => Array.isArray(v) && v.every((x) => typeof x === "string"), "a list of words"],
};
const PARTS = new Set(["type", "description", "fields", "states", "start", "moves", "search_priority"]);
const PROCESS_PARTS = new Set(["process", "description", "type", "area", "tag", "start", "moves"]);
const FIELD_PARTS = new Set(["name", "kind", "values", "required", "fixed", "about"]);
const MOVE_PARTS = new Set(["from", "to", "needs", "after", "by", "approval"]);
const words = (v) => (Array.isArray(v) ? v : [v]).filter((x) => typeof x === "string" && x.trim()).map((x) => x.trim());
const given = (v) => v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && !v.length);
const nameOf = (path) => path.slice(path.lastIndexOf("/") + 1, -3);

/** The lines both kinds of file have: a name that is the file's name, and what it is for. */
function readFile(path, text, key, parts) {
  const wrong = [], say = (t) => { wrong.push(t); };
  if (text.length > MAX_FILE) return { wrong: ["the file is too long"] };
  const { fields: f, headerError } = N.parse(path, text);
  if (headerError) return { wrong: [headerError] };
  const name = nameOf(path);
  for (const k of Object.keys(f)) if (!parts.has(k)) say(`"${k}" is not a line 2mem knows here; use ${[...parts].join(", ")}`);
  if (!NAME.test(name)) say("the file name must be lowercase words joined by hyphens");
  if (f[key] !== name) say(`"${key}" must be the same as the file name: ${name}`);
  if (typeof f.description !== "string" || !f.description.trim()) say(`"description" is missing: ${key === "type" ? "the question such a document answers" : "what this process is for"}`);
  return { f, name, wrong, say, about: String(f.description ?? "").trim() };
}

/** The states a new document can start in, when the file says so. */
function readStart(f, all, say) {
  const start = [...new Set(words(f.start))];
  if (given(f.start) && !start.length) say('"start" must be a state, or a list of them');
  for (const s of start) if (!all.includes(s)) say(`"start" names the state "${s}", which is not one of: ${all.join(", ")}`);
  return start;
}

/** The allowed steps, as [from, to] or [from, to, conditions]. The conditions are these four and no others, so that each can be checked. */
function readMoves(f, all, fields, say) {
  const moves = [];
  if (given(f.moves) && !Array.isArray(f.moves)) say('"moves" must be a list');
  for (const m of Array.isArray(f.moves) ? f.moves : []) {
    const from = words(m?.from), to = words(m?.to), needs = words(m?.needs), odd = Object.keys(m ?? {}).filter((k) => !MOVE_PARTS.has(k));
    if (!from.length || !to.length) { say('each move needs "from" and "to"'); continue; }
    if (odd.length) { say(`${odd.map((k) => `"${k}"`).join(", ")} at a move is not a word 2mem knows here; use ${[...MOVE_PARTS].join(", ")}`); continue; }
    for (const s of [...from, ...to]) if (!all.includes(s)) say(`a move names the state "${s}", which is not one of: ${all.join(", ")}`);
    for (const x of needs) if (!fields.some((y) => y.name === x) && !N.isField(x)) say(`a move needs the field "${x}", which this type does not have`);
    if (given(m.after) && !fields.some((y) => y.name === m.after && y.kind === "date")) say(`"after" must name a field of this type that holds a date, not "${m.after}"`);
    if (given(m.by) && m.by !== "owner") say('"by" can only be owner: then you are asked before the step is made');
    if (given(m.approval) && typeof m.approval !== "boolean") say('"approval" must be true or false');
    const only = { ...(needs.length && { needs }), ...(given(m.after) && { after: m.after }), ...(m.by === "owner" && { by: "owner" }), ...(m.approval === true && { approval: true }) };
    for (const a of from) for (const b of to) moves.push([a, b, ...(Object.keys(only).length ? [only] : [])]);
  }
  return moves;
}

/** Read one definition. Returns { type } when every line of it is clear, and otherwise { wrong }: what to put right. */
export function parseType(path, text, { ledger = false } = {}) {
  const { f, name, wrong, say, about } = readFile(path, text, "type", PARTS);
  if (!f) return { wrong };
  if (Object.hasOwn(N.TYPES, name)) say(`"${name}" is a type 2mem has already`);
  if (!ledger && LEDGER_NAMES.includes(name)) say(`"${name}" is a name 2mem keeps for its own objects. Choose another one`);

  const fields = [];
  if (given(f.fields) && !Array.isArray(f.fields)) say('"fields" must be a list');
  for (const x of Array.isArray(f.fields) ? f.fields : []) {
    const id = x && typeof x === "object" && typeof x.name === "string" ? x.name : "";
    if (!FIELD.test(id)) { say("each field needs a name in lowercase, such as due_date"); continue; }
    if (N.isField(id)) say(`the field "${id}" exists in every document already`);
    if (fields.some((y) => y.name === id)) say(`the field "${id}" is there twice`);
    for (const k of Object.keys(x)) if (!FIELD_PARTS.has(k)) say(`"${k}" at the field "${id}" is not a word 2mem knows here; use ${[...FIELD_PARTS].join(", ")}`);
    const kind = x.kind ?? "text", values = words(x.values);
    if (!Object.hasOwn(KINDS, kind)) say(`the kind of "${id}" must be one of: ${Object.keys(KINDS).join(", ")}`);
    if (given(x.values) && !values.length) say(`"values" of "${id}" must be a list of words`);
    if (values.length && !["text", "list"].includes(kind)) say(`"${id}" can only have a list of values when its kind is text or list`);
    for (const k of ["required", "fixed"]) if (given(x[k]) && typeof x[k] !== "boolean") say(`"${k}" of "${id}" must be true or false`);
    fields.push({ name: id, kind, ...(values.length && { values }), ...(x.required === true && { required: true }), ...(x.fixed === true && { fixed: true }), ...(typeof x.about === "string" && x.about.trim() && { about: x.about.trim() }) });
  }

  const states = [...new Set(words(f.states))];
  if (given(f.states) && (!Array.isArray(f.states) || !states.length)) say('"states" must be a list of words');
  for (const s of states) if (!NAME.test(s)) say(`the state "${s}" must be lowercase words joined by hyphens`);
  const all = states.length ? states : Object.keys(N.STATUSES);
  const start = readStart(f, all, say), moves = readMoves(f, all, fields, say);
  // For every document of this type at once, such as all archives. See `priority` in map.js for what comes before it.
  const priority = N.priorityOf(f);
  if (given(f.search_priority) && !priority) say(`"search_priority" must be one of: ${Object.keys(N.PRIORITIES).join(", ")}`);
  if (wrong.length) return { wrong };
  return { type: { name, about, fields, ...(states.length && { states }), ...(start.length && { start }), ...(moves.length && { moves }), ...(priority && { priority }), ...(ledger && { ledger: true }) } };
}

/** Read one process: the steps that documents of one type go through, everywhere or in one area or with one tag. */
export function parseProcess(path, text, types) {
  const { f, name, wrong, say, about } = readFile(path, text, "process", PROCESS_PARTS);
  if (!f) return { wrong };
  const of = String(f.type ?? ""), type = typeNamed(types, of);
  if (!type && !Object.hasOwn(N.TYPES, of)) say(`"type" must be the type it is for, one of: ${[...Object.keys(N.TYPES), ...types.map((t) => t.name)].join(", ")}`);
  if (type?.ledger && ["approval", "grant"].includes(of)) say(`the steps of an ${of} are fixed, because other rules rest on them`);
  for (const k of ["area", "tag"]) if (given(f[k]) && typeof f[k] !== "string") say(`"${k}" must be one word`);
  const all = statesOf(type).filter((s) => s !== "unfinished" || type?.states?.includes(s));
  const start = readStart(f, all, say), moves = readMoves(f, all, type?.fields ?? [], say);
  if (!moves.length && !wrong.length) say('"moves" is missing: the steps that are allowed');
  if (wrong.length) return { wrong };
  return { process: { name, about, type: of, ...(given(f.area) && { area: N.areaKey(f.area) }), ...(given(f.tag) && { tag: f.tag }), ...(start.length && { start }), moves } };
}

export const typeNamed = (types, name) => types.find((t) => t.name === name);
/** The states a document of this kind can be in. "unfinished" belongs to 2mem: it marks a long text that is still arriving. */
export const statesOf = (type) => (type?.states ? [...type.states, ...(type.states.includes("unfinished") ? [] : ["unfinished"])] : Object.keys(N.STATUSES));
/** Where a new document starts, unless its AI says otherwise. */
export const firstState = (type) => type?.start?.[0] ?? type?.states?.[0] ?? "draft";

/** What is wrong with the fields that only this kind of document has. */
export function fieldProblems(type, f, add) {
  for (const { name, kind, values, required } of type.fields) {
    const v = f[name];
    if (!given(v)) { if (required) add(`missing:${name}`, `"${name}" is missing: every ${type.name} has one`); continue; }
    const [fits, what] = KINDS[kind];
    if (!fits(v)) add(`kind:${name}`, `"${name}" must be ${what}`);
    else for (const x of values ? [v].flat() : []) if (!values.includes(x)) add(`value:${name}:${x}`, `${name} "${x}" must be one of: ${values.join(", ")}`);
  }
}

/** The fields that stay as they were first saved, and were changed after all. */
export const fixedChanged = (type, was, now) => (type?.fields ?? []).filter((x) => x.fixed && JSON.stringify(was[x.name] ?? null) !== JSON.stringify(now[x.name] ?? null)).map((x) => x.name);

/** The processes for a document as it is written here. */
export const processesFor = (processes, name, f) => processes.filter((p) => p.type === name && (!p.area || p.area === N.areaOf(f)) && (!p.tag || N.tagsOf(f).includes(p.tag)));

/** Where a new one can start: as its rules say, or else in those starting states of its type that ask for nothing. */
const startsOf = (rule, type) => {
  if (rule.start) return rule.start;
  const usual = type?.start ?? [firstState(type)], free = usual.filter((s) => !rule.moves.some(([, to, only]) => to === s && only));
  return free.length ? free : [firstState(type)];
};
const a = (word) => `${/^[aeiou]/.test(word) ? "an" : "a"} ${word}`;

/**
 * May this document go from one state to another? `was` is undefined for a new one. Returns the reasons why not in `wrong`, and
 * in `asks` and `approvals` what has to be there besides: the owner's yes, or an approval of the version before.
 * Without any steps every change is fine. So is one from a state that is no longer in the definition, or a document could
 * never leave it. After "unfinished" a document starts like a new one.
 */
export function step({ types, processes, name, was, now, fields, day }) {
  const type = typeNamed(types, name), own = processesFor(processes, name, fields);
  const rules = own.length ? own : type?.moves ? [type] : [];
  const out = { wrong: [], asks: [], approval: false };
  if (was === now) return out;
  for (const rule of rules) {
    const by = rule === type ? "" : ` (process ${rule.name})`;
    if (was === undefined || was === "unfinished") {
      const starts = startsOf(rule, type);
      if (now !== "unfinished" && !starts.includes(now)) out.wrong.push(`${a(`new ${name}`)} starts as ${starts.map((s) => `"${s}"`).join(" or ")}${by}`);
      continue;
    }
    if (!statesOf(type).includes(was)) continue;
    const from = rule.moves.filter(([x]) => x === was), hit = from.find(([, to]) => to === now), to = [...new Set(from.map(([, x]) => x))];
    if (!hit) { out.wrong.push(`${a(name)} cannot go from "${was}" to "${now}"${by}. ${to.length ? `From "${was}" it can go to: ${to.join(", ")}` : `"${was}" is where it ends`}`); continue; }
    const only = hit[2] ?? {}, missing = (only.needs ?? []).filter((k) => !given(fields[k])), date = only.after && N.momentOf(fields[only.after]);
    if (missing.length) out.wrong.push(`to go to "${now}", ${missing.map((k) => `"${k}"`).join(" and ")} must be filled in${by}`);
    if (only.after && !(date && date.slice(0, 10) < day)) out.wrong.push(`it can only go to "${now}" after the day in "${only.after}"${date ? `, ${date.slice(0, 10)}` : ", which is not filled in"}${by}`);
    if (only.approval) out.approval = true;
    if (only.by) out.asks.push(rule.name);
  }
  return out;
}

/** Where a document can go from this state. Every rule that counts for it has to allow it. */
export function nextStates({ types, processes, name, was, fields }) {
  const type = typeNamed(types, name), own = processesFor(processes, name, fields), rules = own.length ? own : [type];
  return statesOf(type).filter((to) => rules.every((r) => (r?.moves ?? []).some(([from, x]) => from === was && x === to)));
}

/** The types an AI may ask for by name, although they are only there while objects are on. Returns what to say then, or "". */
export const ledgerOff = (s, name) => (["item", "assignment", "event", "board", "approval", "grant", "card", "connection"].includes(name) && !typeNamed(s.types, name === "board" ? "item" : name)
  ? `Tasks, events, approvals and the like ("${name}") are objects, and objects are switched off. The person can switch them on in their settings: ${s.origin}/settings. Until then, keep it in an ordinary document.` : "");

/** The states a new or finished-writing document can start in now, for the message that asks for one. */
export function startStates({ types, processes, name, fields }) {
  const type = typeNamed(types, name), own = processesFor(processes, name, fields), rules = own.length ? own : type?.moves ? [type] : [];
  return rules.length ? rules.map((r) => startsOf(r, type)).reduce((x, y) => x.filter((s) => y.includes(s))) : type?.states ?? ["draft", "stable"];
}

const condition = (only) => [only.needs && `needs ${only.needs.join(" and ")}`, only.after && `after the day in ${only.after}`, only.approval && "needs an approval of this version", only.by && "needs the person's yes"].filter(Boolean).join(", ");
const moveList = (moves) => {
  const by = new Map(); // from the same state, on the same conditions
  for (const [x, y, only] of moves) { const key = `${x}|${only ? condition(only) : ""}`; by.set(key, [...(by.get(key) ?? []), y]); }
  return [...by].map(([key, to]) => { const [x, only] = key.split("|"); return `${x} to ${to.join(" or ")}${only ? ` (${only})` : ""}`; }).join(", ");
};

/** One line for an AI: what this kind is for, and what it needs. */
export const describe = (t) => [`${t.name}: ${t.about}`,
  t.fields.length && `fields: ${t.fields.map((x) => `${x.name} (${[x.values ? x.values.join(" / ") : x.kind.replace("_", "/"), x.required && "required", x.fixed && "cannot be changed later", x.about].filter(Boolean).join(", ")})`).join("; ")}`,
  t.states && `status: ${t.states.join(", ")}`,
  t.start && `a new one starts as: ${t.start.join(" or ")}`,
  t.moves && `allowed moves: ${moveList(t.moves)}`,
  t.gone && (t.ledger ? "the person switched objects off, but there are still documents of this type" : "its definition was removed, so the last one still counts")].filter(Boolean).join(". ");

/** One line about a process. */
export const describeProcess = (p) => `${p.name}: ${p.about}. For type ${p.type}${p.area ? ` in the area ${p.area}` : ""}${p.tag ? ` with the tag ${p.tag}` : ""}. ${p.start ? `A new one starts as: ${p.start.join(" or ")}. ` : ""}Allowed moves: ${moveList(p.moves)}`;

/**
 * The rules that count from now on. `files` are the ones on GitHub now, `before` and `were` the types and processes in
 * force, `used` the names that documents still have, `ledger` its types when the owner has switched it on. A file with a
 * mistake changes nothing: the last good one stays. So does a type that was removed while there are documents of its kind,
 * or those would silently be left out.
 */
export function settle({ before, were = [], files, used, ledger = [] }) {
  const types = [], processes = [], wrong = [];
  const read = (list, folder, what, had, parse, out) => {
    for (const { path, text } of list.slice(0, MAX_TYPES)) {
      const name = nameOf(path), old = had.find((x) => x.name === name && !x.ledger), got = parse(path, text);
      if (got[what]) out.push(got[what]);
      else {
        if (old) out.push({ ...old, gone: undefined });
        wrong.push({ path, text: `the ${what} "${name}" has a mistake (/${path}): ${got.wrong.slice(0, 5).join("; ")}. ${old ? "Until it is right, the last good version counts" : `Until it is right, this ${what} does not exist`}` });
      }
    }
    if (list.length > MAX_TYPES) wrong.push({ path: folder, text: `there are more than ${MAX_TYPES} files in /${folder}. Only the first ${MAX_TYPES} count` });
  };
  read(files.filter((f) => isTypeFile(f.path)), TYPES_FOLDER, "type", before, (p, t) => parseType(p, t), types);
  types.push(...ledger);
  for (const t of before) if (!typeNamed(types, t.name) && used.has(t.name)) types.push({ ...t, gone: true });
  read(files.filter((f) => isProcessFile(f.path)), PROCESSES_FOLDER, "process", were, (p, t) => parseProcess(p, t, types), processes);
  return { types, processes, wrong };
}
