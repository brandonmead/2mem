// What a note is, and the rules it has to meet. Nothing here talks to GitHub or Cloudflare.
import { HeaderError, parseYaml, setField, writeField } from "./yaml.js";

/** Each kind of note has its own folder, and answers one question for the reader. */
export const TYPES = {
  concept: "what is this, and why does it matter",
  procedure: "how do I do this, step by step",
  reference: "what is the value, spec or fact",
  specification: "what should be built, and to what design",
  decision: "what was chosen, why, and what was rejected",
  profile: "who or what is this named person, place, group or product",
  analysis: "what did we find when we looked",
  narrative: "what am I saying to an audience",
  record: "what happened, and when",
  original: "someone else's text, or a source, kept word for word",
};
export const STATUSES = {
  draft: "not yet trustworthy",
  stable: "trustworthy as written",
  unfinished: "only the first part of a long text; the rest is not saved yet",
  deprecated: "kept for history, not to be relied on",
};
/** Where a document comes in a search, for the few that should not simply be found like the others. */
export const PRIORITIES = {
  higher: "a main list or overview that should come first",
  lower: "raw material, or less important than the rest",
  excluded: "left out of every search; only its name, a link or a list leads to it",
};
export const SETTINGS_PATH = "_meta/settings.md";
export const MAX_NEW_TEXT = 40_000;
export const MAX_NOTE = 1_000_000;
/** How a text that is too long for one save goes in. Until the last part, everybody can see that something is missing. */
export const IN_PARTS = 'Save the first part with the status "unfinished". Then add the rest with update_doc and "append", one part after another, each with the version the last save gave. With the last part, set the status to draft or stable.';

const FIELDS = new Set(["type", "title", "description", "id", "status", "area", "confidential", "locked", "search_priority", "tags", "aliases",
  "relates_to", "creator", "rights", "license", "sources", "generated", "verified", "superseded_by", "derived_from",
  "derived_sections", "created", "changed", "copied"]);
/** For notes brought in from elsewhere: when they were made, last changed, and copied. In universal time. */
const MOMENTS = ["created", "changed", "copied"];
const FIELD_ORDER = [...FIELDS];
/** Fields an AI may give a new note. The service makes the id itself. */
export const CREATABLE = new Set([...FIELDS].filter((k) => k !== "id"));
const LISTS = new Set(["tags", "aliases", "relates_to", "sources", "verified", "superseded_by", "derived_sections"]);
const NOTE_PATH = new RegExp(`^(?:${Object.keys(TYPES).filter((t) => t !== "original").join("|")}|_originals)/(?:[^/]+/)*[^/]+\\.md$`);
const TAG = /^[\p{L}\p{M}\p{N}]+(?:-[\p{L}\p{M}\p{N}]+)*$/u;
const isTag = (t) => typeof t === "string" && TAG.test(t) && t === t.toLowerCase();
export const MAX_TITLE = 200;
/** A title on one line, without characters nobody can see. */
export const cleanTitle = (t) => t.replace(/[\s\p{Cc}]+/gu, " ").trim();

export const folderOf = (type) => (type === "original" ? "_originals" : type);
export const isNotePath = (path) => NOTE_PATH.test(path);
export const typeOfPath = (path) => (path.startsWith("_originals/") ? "original" : path.split("/")[0]);
export const fold = (s) => String(s).normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();

/** The file name for a title, in any alphabet. At most 80 characters, and 240 bytes as file systems need. */
export function slug(title) {
  const s = title.normalize("NFKD").replace(/[̀-ͯ]/g, "").normalize("NFC").toLowerCase()
    .replace(/['’]/g, "").replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
  const letters = [...s].slice(0, 80);
  while (new TextEncoder().encode(letters.join("")).length > 240) letters.pop();
  return letters.join("").replace(/-+$/, "") || `note-${[...title].reduce((h, c) => (Math.imul(h, 31) + c.codePointAt(0)) >>> 0, 7).toString(36)}`;
}

/** An area as it is compared, so that "Health" and "health" are the same one. */
export const areaKey = (v) => fold(v).replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
/** A note's area, or "" when it has none. A list of one counts as that one. */
export const areaOf = (f) => { const [a, ...more] = asList(f.area); return typeof a === "string" && !more.length ? areaKey(a) : ""; };

export function newId(random = crypto.getRandomValues(new Uint8Array(10))) {
  return "n" + [...random].map((b) => "0123456789abcdefghjkmnpqrstvwxyz"[b & 31]).join("");
}

/** Split a file into its header text and its body. `header` is null when there is none. */
export function split(text) {
  const t = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  if (!t.startsWith("---\n") && !t.startsWith("---\r\n")) return { header: null, body: t, open: "" };
  const start = t.indexOf("\n") + 1;
  const close = /^---[ \t]*\r?$/m;
  const m = close.exec(t.slice(start));
  if (!m) return { header: null, body: t, open: "" };
  const header = t.slice(start, start + m.index).replace(/\r?\n$/, "");
  let end = start + m.index + m[0].length;
  if (t[end] === "\n") end++;
  return { header, body: t.slice(end) };
}

export const join = (header, body) => `---\n${header}\n---\n${body}`;

export function parse(path, text) {
  const { header, body } = split(text.replace(/\r\n/g, "\n"));
  let fields = {}, headerError = header === null ? "the document has no header between two --- lines" : null;
  if (header !== null) {
    try { fields = parseYaml(header); } catch (e) {
      if (!(e instanceof HeaderError)) throw e;
      headerError = e.message;
    }
  }
  return { path, header, body, fields, headerError };
}

/** Cut the body at its headings. Joining every `text` gives the body back exactly. */
export function sections(body) {
  const out = [];
  let heading = "", level = 0, from = 0, pos = 0, fence = "";
  while (pos < body.length) {
    let end = body.indexOf("\n", pos);
    end = end < 0 ? body.length : end + 1;
    const c = body.charCodeAt(pos);
    if (c === 96 || c === 126 || c === 32) {
      const m = /^ {0,3}(`{3,}|~{3,})/.exec(body.slice(pos, Math.min(end, pos + 40)));
      if (m) {
        if (!fence) fence = m[1];
        else if (m[1][0] === fence[0] && m[1].length >= fence.length) fence = "";
      }
    } else if (c === 35 && !fence) {
      const m = /^(#{1,6})[ \t]+(.*?)[ \t#]*$/.exec(body.slice(pos, end).trimEnd());
      if (m) {
        if (pos > from || heading) out.push({ heading, level, text: body.slice(from, pos) });
        heading = m[2] || "(untitled)"; level = m[1].length; from = pos;
      }
    }
    pos = end;
  }
  if (from < body.length || heading || !out.length) out.push({ heading, level, text: body.slice(from) });
  return out;
}

/** The part of the body under a heading, including its smaller headings. Returns [from, to]. */
export function findSection(body, name) {
  const want = fold(String(name).replace(/^#+\s*/, ""));
  const parts = sections(body);
  const hits = [];
  let pos = 0;
  for (let i = 0; i < parts.length; i++) {
    if (parts[i].heading && fold(parts[i].heading) === want) {
      let to = pos + parts[i].text.length;
      for (let j = i + 1; j < parts.length && parts[j].level > parts[i].level; j++) to += parts[j].text.length;
      hits.push([pos, to]);
    }
    pos += parts[i].text.length;
  }
  if (!hits.length) {
    const names = parts.filter((p) => p.heading).slice(0, 30).map((p) => p.heading);
    throw new Refusal(`There is no section called "${name}".` + (names.length ? ` Sections: ${names.join("; ")}.` : ""));
  }
  if (hits.length > 1) throw new Refusal(`${hits.length} sections are called "${name}". Use a "replace" edit with exact text instead.`);
  return hits[0];
}

/** A save that is refused, with the reason in plain words. */
export class Refusal extends Error {}
/** A save that waits for a choice only the person can make. */
export class Question extends Refusal {}

const LINK = /\]\(\s*<?([^)\s>]+\.md)(?:#[^)\s>]*)?>?(?:\s+"[^"]*")?\s*\)/g;

/** Resolve a link target against the note it is written in. Null when it leaves the repository. */
export function resolve(from, target) {
  let t = target;
  try { t = decodeURIComponent(target); } catch { /* keep as written */ }
  if (/^[a-z][a-z0-9+.-]*:/i.test(t)) return undefined;
  const parts = t.startsWith("/") ? [] : from.split("/").slice(0, -1);
  for (const p of t.split("/")) {
    if (!p || p === ".") continue;
    if (p === "..") { if (!parts.length) return null; parts.pop(); } else parts.push(p);
  }
  return parts.join("/");
}

/** Links written in the body, outside comments and code blocks. */
export function bodyLinks(path, body) {
  if (!body.includes(".md")) return [];
  const text = body.replace(/<!--[\s\S]*?-->/g, "").replace(/^(`{3,}|~{3,})[\s\S]*?^\1/gm, "");
  const out = new Set();
  for (const m of text.matchAll(LINK)) {
    const to = resolve(path, m[1]);
    if (to !== undefined) out.add(to);
  }
  return [...out];
}
/** "Garden plan (/concept/garden-plan.md)" reads like a link but is none, so nothing connects the two. Code is left out. */
export const bareLinks = (text) => [...new Set([...text.replace(/`[^`]*`/g, "").matchAll(/(?<!\])\(\/([^\s()]+\.md)\)/g)].map((m) => m[1]))];
/** What to do about one of them, exact enough for a single replace edit when the title is written out in the text. */
export function asLink(text, { title, path }) {
  const plain = `${title} (/${path})`, link = `[${title}](/${path})`;
  return text.includes(plain) ? `replace "${plain}" with "${link}"` : `write the link to /${path} as ${link}`;
}
/** The same for a parsed note. One save asks for them several times, and in a long note finding them takes a while. */
export const linksOf = (note) => (note.links ??= bodyLinks(note.path, note.body));

/**
 * Point every link to `from` at a new file name in the same folder. Only link targets change, never
 * the wording, and nothing inside comments or code. `headerOnly` is for originals, which stay word for word.
 */
export function relink(path, text, from, name, { headerOnly = false } = {}) {
  const body = split(text).body, top = text.slice(0, text.length - body.length);
  const swap = (t) => t.slice(0, t.lastIndexOf("/") + 1) + name;
  const whole = new RegExp(`(^|[^\\w./-])(/?)${from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w/-])`, "gm");
  const newTop = top.replace(whole, (_, before, slash) => `${before}${slash}${swap(from)}`);
  if (headerOnly || !body.includes(".md")) return newTop + body;
  const any = new RegExp(`<!--[\\s\\S]*?-->|^(\`{3,}|~{3,})[\\s\\S]*?^\\1|${LINK.source}`, "gm");
  return newTop + body.replace(any, (all, fence, target) => (target && resolve(path, target) === from ? all.replace(target, () => swap(target)) : all));
}

const asList = (v) => (v === null || v === undefined ? [] : Array.isArray(v) ? v : [v]);
export const tagsOf = (f) => asList(f.tags).filter((t) => typeof t === "string");
export const aliasesOf = (f) => asList(f.aliases).filter((t) => typeof t === "string" && t.trim());
export const relatesOf = (f) => asList(f.relates_to).filter((r) => r && typeof r === "object" && typeof r.path === "string")
  .map((r) => ({ path: r.path.replace(/^\/+/, ""), note: typeof r.note === "string" ? r.note : "", rel: typeof r.rel === "string" ? r.rel : "" }));
/** Notes named in the other header fields that can point at one. */
export const pointersOf = (f) => [["superseded_by", "replaced by this"], ["derived_from", "made from this"]].flatMap(([k, why]) => asList(f[k])
  .map((v) => String(v?.path ?? v).replace(/^\/+/, "")).filter(isNotePath).map((path) => ({ path, why })));
/** People also write "yes" by hand, so whatever is not clearly a no counts as a yes. */
const isOn = (v) => !["", "false", "no", "off", "0"].includes(fold(v ?? ""));
/** An area that cannot be read keeps the note closed too. */
export const isConfidential = (f) => isOn(f.confidential) || (!areaOf(f) && asList(f.area).length > 0);
/** The same, with the areas the owner keeps closed. */
export const confidentialNow = (areas, f) => isConfidential(f) || areas.some((a) => a.confidential && a.name === areaOf(f));
/** Confidential is about who sees a note. Locked is about whether it can change. */
export const isLocked = (f) => isOn(f.locked);
/** Empty for nearly all documents, and for a word 2mem does not know: that must never hide anything. */
export const priorityOf = (f) => (Object.hasOwn(PRIORITIES, fold(f.search_priority ?? "")) ? fold(f.search_priority) : "");
/** A day, or a moment in universal time. Null when it is neither. */
export const momentOf = (v) => (typeof v === "string" && /^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d)?Z)?$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null);

/** Rules a note can be checked against on its own. Each problem has a stable `code`. */
export function problems(note, areas) {
  const { path, fields: f, headerError } = note;
  const out = [];
  const add = (code, text) => out.push({ code, text });
  if (headerError) { add("header", headerError); return out; }
  const type = typeOfPath(path);
  for (const k of Object.keys(f)) if (!FIELDS.has(k)) add(`field:${k}`, `"${k}" is not a field 2mem knows`);
  for (const k of ["id", "type", "title", "description", "status"]) {
    if (typeof f[k] !== "string" || !f[k].trim()) add(`missing:${k}`, `"${k}" is missing`);
  }
  if (f.type && f.type !== type) add("type", `type "${f.type}" does not match the folder "${path.split("/")[0]}"`);
  if (f.status && !Object.hasOwn(STATUSES, f.status)) add("status", `status "${f.status}" must be one of: ${Object.keys(STATUSES).join(", ")}`);
  if (f.search_priority && !priorityOf(f)) add("search_priority", `search_priority "${f.search_priority}" must be one of: ${Object.keys(PRIORITIES).join(", ")}. Without this line a document is found like any other`);
  if (type === "original") {
    for (const k of ["creator", "rights"]) if (!f[k]) add(`missing:${k}`, `"${k}" is missing: an original says who made it and how it may be used`);
  } else if (!f.area) add("missing:area", `"area" is missing`);
  const own = listed(areas);
  if (f.area && own.length && !own.some((a) => a.name === areaOf(f))) {
    add("area", `area "${typeof f.area === "object" ? JSON.stringify(f.area) : f.area}" is not one of the owner's areas: ${own.map((a) => a.name).join(", ")}`);
  }
  for (const k of LISTS) if (f[k] !== null && f[k] !== undefined && !Array.isArray(f[k])) add(`list:${k}`, `"${k}" must be a list`);
  for (const k of MOMENTS) if (f[k] !== null && f[k] !== undefined && !momentOf(f[k])) add(`moment:${k}`, `"${k}" must be a day such as 2026-01-31, or a moment in universal time such as 2026-01-31T14:05:00Z`);
  for (const t of asList(f.tags)) if (!isTag(t)) add(`tag:${t}`, `tag "${t}" must be lowercase words joined by hyphens`);
  for (const r of asList(f.relates_to)) {
    if (!r || typeof r !== "object" || typeof r.path !== "string") add("relates", `each "relates_to" entry needs a path`);
    else if (!r.note && !r.rel) add(`relates:${r.path}`, `the link to ${r.path} needs a short note saying why it is there`);
  }
  if (linksOf(note).includes(null)) add("link:outside", "a link points outside the documents");
  return out;
}

/** Build the text of a new note. */
export function compose(input) {
  const fields = {};
  for (const k of FIELD_ORDER) {
    const v = input[k];
    if (v === undefined || v === null || v === "" || v === false || (Array.isArray(v) && !v.length)) continue;
    fields[k] = v;
  }
  const header = Object.entries(fields).map(([k, v]) => writeField(k, v)).join("\n");
  const body = String(input.body ?? "").replace(/\r\n/g, "\n").trim();
  return join(header, `\n${body}\n`);
}

const SETTABLE = new Set([...FIELDS].filter((k) => !["id", "type", "title", "changed"].includes(k)));
const clip = (s, n = 240) => (s.length > n ? `${s.slice(0, n)}…` : s);
const lines = (mark, s) => clip(s.trim()).split("\n").map((l) => `${mark} ${l}`).join("\n");

/**
 * Apply edits to a note's text. All of them work or a Refusal is thrown and nothing changes.
 * `ctx.version` is the version the edits are applied to; `ctx.older(version)` fetches an old text. `ctx.inOrder`: these
 * are saved one after another in the order in which they were sent, so the parts of a long text cannot get mixed up.
 */
export async function applyEdits(text, edits, ctx) {
  let { header, body } = split(text.replace(/\r\n/g, "\n"));
  const shown = [];
  let added = 0, already = 0, renamed = null, inOrder = !!ctx.inOrder || !isUnfinished(header);
  const needHeader = () => { if (header === null) throw new Refusal("This document has no header. Use a \"rewrite\" edit to give it one."); };

  for (const [i, e] of edits.entries()) {
    const which = edits.length > 1 ? `Edit ${i + 1}: ` : "";
    if (!e || typeof e !== "object") throw new Refusal(`${which}An edit must be an object with an "op".`);
    for (const k of ["set", "add", "remove"].includes(e.op) ? ["op", "field"] : ["op"]) if (typeof e[k] !== "string") throw new Refusal(`${which}"${k}" is missing.`);
    const str = (k) => {
      if (typeof e[k] !== "string") throw new Refusal(`${which}"${k}" is missing.`);
      return e[k].replace(/\r\n/g, "\n");
    };
    if (e.op === "replace") {
      const find = str("find"), put = str("with");
      if (!find) throw new Refusal(`${which}"find" is empty. To add text, use "append".`);
      const at = body.indexOf(find);
      if (at < 0) {
        // Short text could be there by chance, so only longer text counts as "already done".
        if (put.trim().length >= 12 && body.includes(put)) { already++; shown.push(`(the new text was already there)\n${lines("=", put)}`); continue; }
        const inHeader = header?.includes(find);
        throw new Refusal(which + (inHeader
          ? 'That text is in the header. Use a "set", "add" or "remove" edit for header fields.'
          : "The text to replace was not found. Read the document again and copy the exact text."));
      }
      if (body.indexOf(find, at + 1) >= 0) throw new Refusal(`${which}The text to replace appears more than once. Include more of the text around it.`);
      body = body.slice(0, at) + put + body.slice(at + find.length);
      added += put.length;
      shown.push([find && lines("-", find), put.trim() && lines("+", put)].filter(Boolean).join("\n"));
    } else if (e.op === "append") {
      const add = str("text").trim();
      if (!add) throw new Refusal(`${which}"text" is empty.`);
      const [from, to] = e.section ? findSection(body, e.section) : [0, body.length];
      if (body.slice(from, to).trimEnd().endsWith(add)) { already++; shown.push(`(already at the end)\n${lines("=", add)}`); continue; }
      // Two parts of a long text sent at the same time would end up in any order.
      if (!inOrder && !e.section) {
        if (!sameVersion(e.version, ctx.version)) throw new Refusal(`${which}This document is unfinished, so its parts have to arrive one after another. Its version is now ${ctx.version?.slice(0, 10)}, and it ends with "${body.trimEnd().slice(-120).trimStart()}". If your part comes right after that, send it with this version. If not, send the missing part first.`);
        inOrder = true;
      }
      const before = body.slice(0, to).trimEnd(), after = body.slice(to);
      // A list item joins the list above it; anything else starts a new paragraph.
      const tight = /^([-*+]|\d+[.)]) /.test(add) && /^\s*([-*+]|\d+[.)]) /.test(before.slice(before.lastIndexOf("\n") + 1));
      body = `${before}${before ? (tight ? "\n" : "\n\n") : ""}${add}\n${after ? `\n${after.trimStart()}` : ""}`;
      added += add.length;
      shown.push(lines("+", add));
    } else if (e.op === "set") {
      needHeader();
      if (e.field === "title") throw new Refusal(`${which}Use a "rename" edit to change the title. It also renames the file and updates the links to it.`);
      if (!SETTABLE.has(e.field)) throw new Refusal(`${which}"${e.field}" cannot be changed here.` + (e.field === "type" ? " Create a new document of the right type, then delete this one." : ` These fields can be changed: ${[...SETTABLE].join(", ")}.`));
      let value = e.value;
      if (LISTS.has(e.field) && value !== null && !Array.isArray(value)) throw new Refusal(`${which}"${e.field}" takes a list.`);
      if (typeof value === "string") value = value.trim();
      const empty = value === "" || value === null || value === undefined || value === false || (Array.isArray(value) && !value.length);
      header = setField(header, e.field, empty ? null : value);
      added += JSON.stringify(value ?? "").length;
      shown.push(`+ ${clip(empty ? `${e.field} removed` : writeField(e.field, value))}`);
    } else if (e.op === "add" || e.op === "remove") {
      needHeader();
      if (!["tags", "aliases", "relates_to"].includes(e.field)) throw new Refusal(`${which}"${e.op}" works on tags, aliases and relates_to.`);
      const list = asList(parseOrRefuse(header)[e.field]);
      const same = e.field === "relates_to"
        ? (a, b) => (a?.path ?? a).replace(/^\/+/, "") === (b?.path ?? b).replace(/^\/+/, "")
        : (a, b) => fold(a) === fold(b);
      if (e.value === null || e.value === undefined || (e.field === "relates_to" && typeof (e.value.path ?? e.value) !== "string")) {
        throw new Refusal(`${which}"value" is missing${e.field === "relates_to" ? ' (for example {"path": "/concept/x.md", "note": "why"})' : ""}.`);
      }
      const at = list.findIndex((v) => same(v, e.value));
      if (e.op === "add") { if (at >= 0) list[at] = e.value; else list.push(e.value); } else {
        if (at < 0) { already++; shown.push(`(${e.field} did not have it)`); continue; }
        list.splice(at, 1);
      }
      header = setField(header, e.field, list.length ? list : null);
      added += JSON.stringify(e.value).length;
      shown.push(`${e.op === "add" ? "+" : "-"} ${e.field}: ${clip(JSON.stringify(e.value))}`);
    } else if (e.op === "rename") {
      needHeader();
      const title = cleanTitle(str("title"));
      if (!title) throw new Refusal(`${which}"title" is empty.`);
      if (title.length > MAX_TITLE) throw new Refusal(`${which}The title is too long. Use at most ${MAX_TITLE} characters.`);
      const f = parseOrRefuse(header), was = typeof f.title === "string" ? f.title.trim() : "";
      renamed = title;
      if (was === title) { already++; shown.push(`(the title is already "${clip(title)}")`); continue; }
      // The old title stays as another name, so people and other notes that use it still find this one.
      const others = aliasesOf(f).filter((a) => ![title, was].some((n) => fold(n) === fold(a)));
      if (was && fold(was) !== fold(title)) others.push(was);
      header = setField(setField(header, "title", title), "aliases", others.length ? others : null);
      added += title.length;
      shown.push(`- title: ${clip(was)}\n+ title: ${clip(title)}`);
    } else if (e.op === "rewrite") {
      const fresh = str("text");
      if (!e.version) throw new Refusal(`${which}A rewrite needs "version": the version shown when you last read the whole document.`);
      if (!sameVersion(e.version, ctx.version)) {
        throw new Refusal(`${which}The document has changed since you read it. Read it again, then make your change on the new text.`);
      }
      const part = split(fresh);
      if (part.header !== null) throw new Refusal(`${which}Send only the text below the header. Use "set" for header fields.`);
      body = `\n${fresh.trim()}\n`;
      added += fresh.length;
      shown.push("(the whole text was replaced)");
    } else if (e.op === "restore") {
      const old = split((await ctx.older(str("version"))).replace(/\r\n/g, "\n"));
      // The id stays the same, and so does the lock: bringing back an old text is not a way to unlock a note.
      const now = header === null ? null : parseOrRefuse(header);
      header = old.header;
      if (header !== null && now?.id) header = setField(header, "id", now.id);
      if (header !== null && now) header = setField(header, "locked", isLocked(now) ? true : null);
      body = old.body;
      shown.push(`(brought back the version from ${clip(e.version, 12)})`);
    } else throw new Refusal(`${which}"${e.op}" is not a kind of edit. Use replace, append, set, add, remove, rename, rewrite or restore.`);
  }
  if (added > MAX_NEW_TEXT) throw new Refusal(`That is ${added} characters of new text. Send at most ${MAX_NEW_TEXT} in one save. ${IN_PARTS}`);
  return { text: header === null ? body : join(header, body), shown, already: already === edits.length, renamed };
}

const sameVersion = (said, version) => String(said ?? "").length >= 7 && !!version?.startsWith(said);
const isUnfinished = (header) => /^status:[ \t]*["']?unfinished\b/m.test(header ?? "");

function parseOrRefuse(header) {
  try { return parseYaml(header); } catch (e) { throw new Refusal(`The document's header cannot be read: ${e.message}.`); }
}

/** Share of the text that a change takes away, ignoring very small cuts. */
export function isLargeCut(before, after) {
  const a = split(before).body.trim().length, b = split(after).body.trim().length;
  return a - b > 400 && (a - b) / a >= 0.25;
}

/** How often 2mem compares all documents by itself, in days. */
export const OFTEN = { daily: 1, weekly: 7, monthly: 30, off: 0 };

/**
 * The owner's areas, from the list under "## Areas" in the settings file, and how often to check, from the first line
 * with one of those words under "## Regular check". `every` is empty when it is not there.
 */
export function parseSettings(text) {
  const areas = [];
  let body = split(text).body, here = "", every = "";
  for (const line of body.split("\n")) {
    const h = /^##\s+(.*?)\s*$/.exec(line);
    if (h) { here = fold(h[1]); continue; }
    if (here === "regular check") every ||= /^[\s*+_`"'-]*(daily|weekly|monthly|off)\b(?!\s*,)/i.exec(line)?.[1].toLowerCase() ?? "";
    // People edit this list by hand, so "**Health & Fitness** [Confidential]: ..." has to work too.
    const m = here === "areas" && /^\s*[-*+]\s+([^:]+?)\s*(?::(.*))?$/.exec(line);
    if (!m) continue;
    const name = areaKey(m[1].replace(/[([][^)\]]*[)\]]/g, " "));
    if (name) areas.push({ name, confidential: (/\bconfidential\b/i.test(m[1]) && name !== "confidential") || /[([]\s*confidential\s*[)\]]/i.test(line), about: (m[2] ?? "").trim() });
  }
  return { areas, every };
}

/** The areas in the settings now, without the ones `keepClosed` remembers. */
export const listed = (areas) => areas.filter((a) => !a.gone);

/**
 * A confidential area that disappears from the settings, by renaming it or by a slip, must not open the
 * notes that are still in it. It is remembered as closed until it is listed again.
 */
export const keepClosed = (before, now) => [...now, ...before.filter((a) => a.confidential && !now.some((n) => n.name === a.name)).map((a) => ({ name: a.name, confidential: true, gone: true }))];

const stem = (w) => w.replace(/ies$/, "y").replace(/(?<=[^s])s$/, "").replace(/(ch|sh|x)e$/, "$1");
const shape = (t) => t.split("-").map(stem).sort().join("-");

/** An existing tag that is probably the same tag written differently, or null. */
export function similarTag(tag, existing) {
  const s = shape(tag), flat = tag.replaceAll("-", "");
  for (const t of existing) {
    if (t === tag) return null;
    if (shape(t) === s || t.replaceAll("-", "") === flat) return t;
  }
  for (const t of existing) {
    if (tag.replace(/\d/g, "") === t.replace(/\d/g, "")) continue;
    if (Math.min(tag.length, t.length) >= 6 && oneApart(tag, t)) return t;
  }
  return null;
}

// True when one added, missing or different letter separates the two words.
function oneApart(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const x = a.slice(i), y = b.slice(i);
  return x.slice(1) === y.slice(1) || x.slice(1) === y || x === y.slice(1);
}
