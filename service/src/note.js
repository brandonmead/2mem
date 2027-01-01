// What a note is, and the rules it has to meet. Nothing here talks to GitHub or Cloudflare.
import { fieldProblems, statesOf, typeNamed } from "./types.js";
import { HeaderError, addItem, parseYaml, setField, writeField } from "./yaml.js";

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
  normal: "like any other, for a document whose type has another priority",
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
export const isField = (name) => FIELDS.has(name);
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
/** A document lives in the folder of its type. `types` are the ones the owner added. */
export const isNotePath = (path, types = []) => NOTE_PATH.test(path) || (path.endsWith(".md") && !path.endsWith("/.md") && path.includes("/") && !!typeNamed(types, path.split("/")[0]));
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
// Characters nobody sees. Some languages spell with them, so a name has to come out the same wherever it is written.
const UNSEEN = /[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
export const areaKey = (v) => fold(v).replace(UNSEEN, "").replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
/** A note's area, or "" when it has none. A list of one counts as that one. */
export const areaOf = (f) => { const [a, ...more] = asList(f.area); return typeof a === "string" && !more.length ? areaKey(a) : ""; };

/** The working documents of an agent. Such an area does not have to be in the settings. */
export const isWorkArea = (area) => /^agent-./.test(area);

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
/**
 * The same refusal for the owner, who did not make the change and cannot send it again: what happened, without the advice for
 * the AI. `kind` is set where it is refused. `was`: "suggested" or "asked", when the owner said yes to it.
 */
export function forOwner(e, was) {
  const why = { changed: `The document was changed since this was ${was ?? "sent"}, so nothing was saved.`, gone: "The document is not there any more, so nothing was saved.",
    missing: was ? "The document is not there any more, so nothing was saved." : "There is no document with that name, so nothing was saved.",
    noText: "The text it wanted to change was not found in the document, so nothing was saved.", taken: "Another document has that name already, so nothing was saved.",
    public: "Your documents repository is public now, so nothing was saved. Make it private first." }[e.taken ? "taken" : e.kind] ?? (noTools(e.message) || "It did not pass a check, so nothing was saved.");
  return was === "suggested" ? `${why} The suggestion is off the list.` : why;
}

/** What was written for an AI, without the sentences that tell it which tool to use. Those mean nothing to a person. */
export const noTools = (text) => text.replace(/(?:[^.!?\n]|[.!?](?!\s|$))*\b(?:find_docs|read_doc|create_doc|save_record|update_doc|delete_doc)\b(?:[^.!?\n]|[.!?](?!\s|$))*[.!?]?/g, "").replace(/\n{3,}/g, "\n\n").trim();

/** Every link to a document in `prose`: in a comment or in code it is an example of what to write. No path is longer than this. */
const LINKS = /\]\(\s*<?([^)\s>#]{1,500}\.md)(?:#[^)\s>]{0,500})?>?(?:\s+(?:"[^"]{0,500}"|'[^']{0,500}'|\([^)]{0,500}\)))?\s*\)/dg;
/** The other way to write one: [the plan][1] in the text, and "[1]: /concept/plan.md" on a line of its own. */
const ADDRESSES = /^ {0,3}\[[^\]\n]{1,200}\]:[ \t]*<?([^)\s>#]{1,500}\.md)(?:#[^\s>]{0,500})?>?(?=[ \t\r]*$|[ \t]+["'(])/dgm;
/** Where each of them leads, with the place of that in the text: [target, from]. */
const targetsIn = (body) => { const text = prose(body); return [...text.matchAll(LINKS), ...text.matchAll(ADDRESSES)].map((m) => [m[1], m.indices[1][0]]).sort((a, b) => a[1] - b[1]); };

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

/** Links written in the body, outside comments and code. */
export function bodyLinks(path, body) {
  if (!body.includes(".md")) return [];
  const out = new Set();
  for (const [target] of targetsIn(body)) {
    const to = resolve(path, target);
    if (to !== undefined) out.add(to);
  }
  return [...out];
}
/** "Garden plan (/concept/garden-plan.md)" reads like a link but is none, so nothing connects the two. Code is left out. */
export const bareLinks = (text) => [...new Set([...text.replace(/`[^`]*`/g, "").matchAll(/(?<!\])\(\/([^\s()]+\.md)\)/g)].map((m) => m[1]))];
/**
 * The other ways to name one without a link: /concept/garden-plan.md by itself, also as code between backticks. That can be an
 * example or a file elsewhere, so it counts only when there is such a document. A block of code is left out.
 */
export function barePaths(text) {
  // Every length has a limit, so that an odd text cannot use up the computing time of a save.
  if (!/(?<![^\s("'*_|,;:`])\/[^\s()<>[\]"'`*|,;:]{1,500}\.md/.test(text)) return [];
  const alone = prose(text.replace(/(?<!`)`(\/[^\s`]{1,500}\.md)`(?!`)/g, "\u0001$1\u0001")), rest = alone.replace(/\[\[[^[\]\n]{0,500}\]\]|\[[^[\]\n]{0,500}\]\([^()\n]{0,500}\)|<[^<>\n]{0,500}>|^ {0,3}\[[^[\]\n]{1,500}\]:.*$/gm, " ");
  return [...new Set([...rest.matchAll(/(?<![^\s("'*_|,;:\u0001])\/(?!\/)([^\s()<>[\]"'`*|,;:\u0001]{1,500}\.md)(?![\w/#-]|\.\w)/g)].map((m) => m[1]))];
}
/** What to do about one of them, exact enough for a single replace edit when that leaves no doubt about the place. */
export function asLink(text, { title, path }) {
  const plain = `${title} (/${path})`, link = `[${title}](/${addressOf(path)})`;
  const once = (x) => text.split(x).length === 2, find = text.includes(plain) ? once(plain) && plain : !text.includes(`(/${path})`) && [`\`/${path}\``, `/${path}`].find(once);
  return find ? `replace "${find}" with "${link}"` : `write the link to /${path} as ${link}`;
}
/** A path as a link can hold it. Files made on GitHub can have a space or a bracket in their name, which would end the link there. */
export const addressOf = (path) => path.replace(/[\s%#?<>()[\]"\\]/g, (c) => ({ "(": "%28", ")": "%29" })[c] ?? encodeURIComponent(c));
/** The address at which the person opens a file in their browser. `web`: that of their repository. */
export const webAddress = (web, path) => `${web}/${path.split("/").map(encodeURIComponent).join("/").replace(/[()]/g, addressOf)}`;

const empty = (t) => t.replace(/[^\n]/g, "\0"), width = (t) => t.replaceAll("\t", "    ").length;
/** Code between backticks in one paragraph: it ends at as many backticks as it began with. */
function withoutSpans(text) {
  const runs = [...text.matchAll(/`+/g)], alone = new Set();
  let out = "", at = 0;
  for (let i = 0; i < runs.length; i++) {
    // One that was typed as a sign, \`, begins no code. Inside code there are no such signs, so any run can end it.
    let signs = 0;
    while (text[runs[i].index - 1 - signs] === "\\") signs++;
    const n = runs[i][0].length - (signs % 2);
    if (!n) continue;
    let end = i + 1;
    while (!alone.has(n) && end < runs.length && runs[end][0].length !== n) end++;
    if (alone.has(n) || end >= runs.length) { alone.add(n); continue; }
    const to = runs[end].index + n;
    out += text.slice(at, runs[i].index) + empty(text.slice(runs[i].index, to));
    at = to; i = end;
  }
  return out + text.slice(at);
}
/** The same for comments that end. One right after a backtick is about comments. */
function withoutComments(text) {
  let out = "", at = 0;
  for (;;) {
    let from = text.indexOf("<!--", at);
    while (from > 0 && text[from - 1] === "`") from = text.indexOf("<!--", from + 1);
    const end = from < 0 ? -1 : text.indexOf("-->", from + 4);
    if (end < 0) return out + text.slice(at);
    out += text.slice(at, from) + empty(text.slice(from, end + 3));
    at = end + 3;
  }
}
/**
 * A text with everything that is code or a comment blanked out, and all the rest at the same place. Also code inside a list or
 * a quote, code that is only indented, and a block that nobody ended.
 */
export function prose(text) {
  const last = text.lastIndexOf("-->");
  // `fence`: the block of code we are in: its mark, how far in it stands, whether in a quote, and where the text of its list
  // item begins. It ends there where GitHub ends it, or every link after it would be missed.
  let fence = null, comment = false, list = false, open = true, at = 0, item = 0;
  const lines = text.split("\n").map((line) => {
    const start = at; at += line.length + 1;
    if (comment) {
      const end = line.indexOf("-->");
      if (end < 0) return empty(line);
      comment = false; line = empty(line.slice(0, end + 3)) + line.slice(end + 3);
    }
    if (fence && (fence.quoted ? !/^ {0,3}>/.test(line) : fence.item && line.trim() && width(/^[ \t]*/.exec(line)[0]) < fence.item)) { fence = null; open = true; }
    if (fence) {
      const before = (fence.quoted ? /^[ \t>]*/ : /^[ \t]*/).exec(line)[0], mark = /^(`{3,}|~{3,})\s*$/.exec(line.slice(before.length))?.[1];
      if (mark?.startsWith(fence.mark) && width(before) < fence.at + 4) { fence = null; open = true; }
      return empty(line);
    }
    const lead = /^(?:[ \t]|>|[-*+][ \t]|\d{1,9}[.)][ \t])*/.exec(line)[0], inside = line.slice(lead.length), mark = /^(?:`{3,}(?=[^`]*$)|~{3,})/.exec(inside)?.[0];
    const quoted = /^ {0,3}>/.test(line), begins = !quoted && /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]/.test(line);
    if (begins) item = width(lead);
    if (mark) { fence = { mark, quoted, at: width(lead), item: !quoted && (begins || list) && width(lead) >= item ? item : 0 }; list ||= begins; return empty(line); }
    if (!line.trim()) { open = true; return line; }
    // Indented by four spaces after an empty line is code, but in a list it is the next paragraph of an item.
    if (open && !list && /^(?: {4}| {0,3}\t)/.test(line)) return empty(line);
    if (/^ {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]/.test(line)) list = true; else if (open && /^\S/.test(line)) list = false;
    open = false;
    // Only at the beginning of a line does a comment go on over empty lines. In a sentence it ends with the paragraph, see below.
    if (inside.startsWith("<!--") && !inside.includes("-->") && start + lead.length < last) { comment = true; return lead + empty(inside); }
    return line;
  });
  // Code between backticks ends with its paragraph, list item, heading or row of a table.
  const parts = [], heading = /^#{1,6}[ \t]/;
  for (const [i, line] of lines.entries()) {
    const above = lines[i - 1];
    if (!i || !line.trim() || !above.trim() || heading.test(above) || /^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)]|#{1,6})[ \t]|\|)/.test(line)) parts.push([line]); else parts.at(-1).push(line);
  }
  return parts.map((part) => withoutSpans(withoutComments(part.join("\n")))).join("\n");
}

/**
 * A link by title, as people type it: [[Garden plan]], [[Garden plan|the plan]] or [[Garden plan#Beds]]. A save turns it into
 * an ordinary link, so that it works everywhere and follows a rename. Comments and code are left alone.
 */
const BY_TITLE = /(?<![!\\])\[\[(?!\s)((?:[^[\]\n\0]|\[[^[\]\n\0]*\])+)\]\](?!\()/g;
const byTitle = (text, code = false) => (text.includes("[[") ? [...(code ? text : prose(text)).matchAll(BY_TITLE)].map((m) => ({ at: m.index, all: m[0], inner: m[1] })) : []);
/** In a table, people write \| for the line in between. */
const titleIn = (t) => t.replaceAll("\\|", "|").replace(/\\$/, "").trim();
/** What it can mean, the whole of it first: a title can have a # or a | in it too. */
function readings(inner) {
  const bar = inner.lastIndexOf("|"), left = bar > 0 ? inner.slice(0, bar) : inner, words = bar > 0 ? inner.slice(bar + 1).trim() : "", hash = left.lastIndexOf("#");
  return [{ title: titleIn(inner) }, ...(bar > 0 ? [{ title: titleIn(left), words }] : []),
    ...(hash > 0 ? [{ title: titleIn(left.slice(0, hash)), heading: titleIn(left.slice(hash + 1)), words }] : [])].filter((r) => r.title);
}
/** All of them in a piece of text, brackets included. Whether it is code depends on where the piece ends up. */
export const inBrackets = (text) => [...text.matchAll(BY_TITLE)].map((m) => m[0]);
/** Every title that could be meant in this text. */
export const titlesIn = (text) => [...new Set([...text.matchAll(BY_TITLE)].flatMap((m) => readings(m[1]).map((r) => r.title)))];
/** What is between those brackets, as it was typed, outside code. `only` are the ones it is about, as in `inBrackets`. */
export const titleLinks = (text, only) => [...new Set(byTitle(text).filter((m) => !only || only.has(m.all)).map((m) => titleIn(m.inner)))];
/**
 * `find` gives the path that a title leads to, or nothing. Then the text stays as it was typed. `only` says which ones it is
 * about, by what was typed and where it stands, and `made` hears of each that became a link. `code`: also those in code, for a
 * piece of a text that says nothing about where it stands.
 */
export function withLinks(text, find, { only, made, code } = {}) {
  let out = "", at = 0;
  for (const m of byTitle(text, code)) {
    const meant = only && !only(m) ? null : readings(m.inner).find((r) => find(r.title));
    if (!meant) continue;
    made?.(m);
    let words = meant.words || (meant.heading ? `${meant.title}: ${meant.heading}` : meant.title);
    if (m.inner.includes("\\|")) words = words.replace(/(?<!\\)\|/g, "\\|");
    out += `${text.slice(at, m.at)}[${words}](/${addressOf(find(meant.title))}${meant.heading ? `#${slug(meant.heading)}` : ""})`;
    at = m.at + m.all.length;
  }
  return out + text.slice(at);
}

/** The same for a parsed note. One save asks for them several times, and in a long note finding them takes a while. */
export const linksOf = (note) => (note.links ??= bodyLinks(note.path, note.body));

/**
 * Point every link to `from` at a new file name in the same folder, and nothing inside comments or code. The words of a link
 * that are exactly the title it had (`was`) become its new one (`title`). Any other words are the writer's own, and stay.
 * `headerOnly` is for originals, which stay word for word.
 */
export function relink(path, text, from, name, { headerOnly = false, was = "", title = "" } = {}) {
  const body = split(text).body, top = text.slice(0, text.length - body.length);
  // A title with one of these signs would end the link early.
  const words = was && title && was !== title && !/[[\]\\|`<>]/.test(title);
  /** Where the old title is in the words of the link whose address begins at `start`, or -1: "[Plan]" and "[Plan: Costs]". */
  const titleAt = (start) => {
    const near = body.slice(Math.max(at, start - 500), start), end = near.lastIndexOf("](");
    if (!words || end < 0 || !/^\]\(\s*<?$/.test(near.slice(end))) return -1;
    const open = Math.max(near.slice(0, end).endsWith(`[${was}`) ? end - was.length - 1 : -1, near.lastIndexOf(`[${was}: `, end));
    return open < 0 || /[\]\n]/.test(near.slice(open + 1 + was.length, end)) ? -1 : start - near.length + open + 1;
  };
  const swap = (t) => t.slice(0, t.lastIndexOf("/") + 1) + name;
  const whole = new RegExp(`(^|[^\\w./-])(/?)${from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w/-])`, "gm");
  const newTop = top.replace(whole, (_, before, slash) => `${before}${slash}${swap(from)}`);
  if (headerOnly || !body.includes(".md")) return newTop + body;
  let out = "", at = 0;
  for (const [target, start] of targetsIn(body)) {
    if (resolve(path, target) !== from) continue;
    const t = titleAt(start);
    out += (t < 0 ? body.slice(at, start) : body.slice(at, t) + title + body.slice(t + was.length, start)) + swap(target);
    at = start + target.length;
  }
  return newTop + out + body.slice(at);
}

const asList = (v) => (v === null || v === undefined ? [] : Array.isArray(v) ? v : [v]);
export const tagsOf = (f) => asList(f.tags).filter((t) => typeof t === "string");
export const aliasesOf = (f) => asList(f.aliases).filter((t) => typeof t === "string" && t.trim());
export const relatesOf = (f) => asList(f.relates_to).filter((r) => r && typeof r === "object" && typeof r.path === "string")
  .map((r) => ({ path: r.path.replace(/^\/+/, ""), note: typeof r.note === "string" ? r.note : "", rel: typeof r.rel === "string" ? r.rel : "" }));
/** Notes named in the other header fields that can point at one. */
export const pointersOf = (f, types) => [["superseded_by", "replaced by this"], ["derived_from", "made from this"]].flatMap(([k, why]) => asList(f[k])
  .map((v) => String(v?.path ?? v).replace(/^\/+/, "")).filter((p) => isNotePath(p, types)).map((path) => ({ path, why })));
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
export const momentOf = (v) => (typeof v === "string" && /^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d)?Z)?$/.test(v) && isDay(v.slice(0, 10)) && !Number.isNaN(Date.parse(v)) ? v : null);
/** "Stable" and "stable" are the same status, and the owner's own spelling wins. Tags stay strict; these are only words from a list. */
export const stateWord = (v, kind) => (typeof v === "string" ? statesOf(kind).find((x) => x.toLowerCase() === v.trim().toLowerCase()) ?? v.trim().toLowerCase() : v);
/**
 * In a file written by hand anything but a clear no counts as yes, so nothing is ever left open by a typo. A tool call
 * is not written by hand: "maybe" is refused, so that nobody thinks it was understood.
 */
export function mustBeYesNo(field, value, which = "") {
  if (!["confidential", "locked"].includes(field)) return;
  if (typeof value !== "boolean" && !["true", "false", "yes", "no"].includes(fold(value ?? ""))) throw new Refusal(`${which}"${field}" must be true or false.`);
}
/** A day that exists: 2026-02-30 would quietly become March 2, so it has to come back unchanged. */
export const isDay = (v) => typeof v === "string" && /^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;

/** Rules a note can be checked against on its own. Each problem has a stable `code`. `types` are the ones the owner added. */
export function problems(note, areas, types = []) {
  const { path, fields: f, headerError } = note;
  const out = [];
  const add = (code, text) => out.push({ code, text });
  if (headerError) { add("header", headerError); return out; }
  const type = typeOfPath(path), kind = typeNamed(types, type);
  for (const k of Object.keys(f)) if (!FIELDS.has(k) && !kind?.fields.some((x) => x.name === k)) add(`field:${k}`, `"${k}" is not a field 2mem knows`);
  for (const k of ["id", "type", "title", "description", "status"]) {
    if (typeof f[k] !== "string" || !f[k].trim()) add(`missing:${k}`, `"${k}" is missing`);
  }
  if (f.type && f.type !== type) add("type", `type "${f.type}" does not match the folder "${path.split("/")[0]}"`);
  const states = statesOf(kind);
  if (f.status && !states.includes(f.status)) add("status", `status "${f.status}" must be one of: ${states.join(", ")}`);
  if (kind) fieldProblems(kind, f, add);
  if (f.search_priority && !priorityOf(f)) add("search_priority", `search_priority "${f.search_priority}" must be one of: ${Object.keys(PRIORITIES).join(", ")}. Without this line a document is found like any other`);
  if (type === "original") {
    for (const k of ["creator", "rights"]) if (!f[k]) add(`missing:${k}`, `"${k}" is missing: an original says who made it and how it may be used`);
  } else if (!f.area) add("missing:area", `"area" is missing`);
  const own = listed(areas);
  if (f.area && own.length && !isWorkArea(areaOf(f)) && !own.some((a) => a.name === areaOf(f))) {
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

/** Build the text of a new note. `more` are the names of the fields that only its type has. */
export function compose(input, more = []) {
  const fields = {};
  for (const k of [...FIELD_ORDER, ...more]) {
    const v = typeof input[k] === "number" ? String(input[k]) : input[k];
    if (v === undefined || v === null || v === "" || (v === false && FIELDS.has(k)) || (Array.isArray(v) && !v.length)) continue;
    fields[k] = v;
  }
  const header = Object.entries(fields).map(([k, v]) => writeField(k, v)).join("\n");
  const body = String(input.body ?? "").replace(/\r\n/g, "\n").trim();
  return join(header, `\n${body}\n`);
}

const SETTABLE = new Set([...FIELDS].filter((k) => !["id", "type", "title", "changed"].includes(k)));
const clip = (s, n = 240) => (s.length > n ? `${s.slice(0, n)}…` : s);
const marked = (mark, s) => s.trim().split("\n").map((l) => `${mark} ${l}`).join("\n");
const lines = (mark, s) => marked(mark, clip(s.trim()));

/** The header fields that differ, without the two that 2mem looks after itself. */
const differing = (was, now) => [...new Set([...Object.keys(was), ...Object.keys(now)])].filter((k) => !["id", "changed"].includes(k) && JSON.stringify(was[k] ?? null) !== JSON.stringify(now[k] ?? null));
/** Those in full: each line as it was, and as it is now. */
export const headerText = (was, now) => differing(was, now).flatMap((k) => [[was, "-"], [now, "+"]].filter(([f]) => (f[k] ?? null) !== null).map(([f, mark]) => marked(mark, writeField(k, f[k])))).join("\n");

/** Some apps send a list or an object as JSON text. Anything that does not read as what is expected stays as it was sent. */
export function fromText(v, list) {
  if (typeof v !== "string" || !v.trim().startsWith(list ? "[" : "{")) return v;
  try { return JSON.parse(v); } catch { return v; }
}
/** The same for the value of a field, by what that field can hold. */
export const asKind = (kind, v) => (kind === "list" ? fromText(v, true) : kind === "yes_no" && /^\s*(?:true|false)\s*$/i.test(v) ? /true/i.test(v) : v);

/** Does the text before end with a table, and is what comes after it more rows, not a table of its own? */
function isRowFor(before, add) {
  const above = before.slice(before.lastIndexOf("\n\n") + 1).trim().split("\n"), rows = add.trim().split("\n");
  const isRow = (l) => l.trimStart().startsWith("|"), isRule = (l) => isRow(l) && l.includes("-") && /^[\s|:-]+$/.test(l);
  return isRow(rows[0]) && !isRule(rows[1] ?? "") && isRow(above.at(-1)) && above.slice(1).some(isRule);
}

/**
 * Apply edits to a note's text. All of them work or a Refusal is thrown and nothing changes. `shown` is for the AI, which
 * sent the text itself, so long parts are cut. `whole` is what happens to the text below the header, for the owner, who is
 * asked and has to see all of it.
 * `ctx.version` is the version the edits are applied to; `ctx.older(version)` fetches an old text. `ctx.type` is the
 * owner's own type, when the document has one. `ctx.inOrder`: these are saved one after another in the order in which
 * they were sent, so the parts of a long text cannot get mixed up. `ctx.linked(text)` gives the ways in which a text can be
 * there, with its [[titles]] as the links that an earlier save made of them: an AI sends its own words again as it wrote them.
 * `ours` in the result is where the text that was sent stands: [from, to, which of `shown`, which of `whole`].
 */
export async function applyEdits(text, edits, ctx) {
  let { header, body } = split(text.replace(/\r\n/g, "\n"));
  const shown = [], whole = [];
  let added = 0, already = 0, renamed = null, inOrder = !!ctx.inOrder || !isUnfinished(header);
  const linked = (t) => [...new Set(ctx.linked?.(t) ?? [])].filter((x) => x !== t);
  let ours = [];
  const landed = (from, to, n) => {
    const by = n - (to - from);
    ours = ours.flatMap(([a, b, ...k]) => [a < from && [a, Math.min(b, from), ...k], b > to && [Math.max(a, to) + by, b + by, ...k]].filter(Boolean));
    if (n) ours.push([from, from + n, shown.length, whole.length]);
  };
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
      let find = str("find");
      const put = str("with"), many = `${which}The text to replace appears more than once. Include more of the text around it.`;
      if (!find) throw new Refusal(`${which}"find" is empty. To add text, use "append".`);
      let at = body.indexOf(find);
      const link = linked(find).filter((t) => body.includes(t));
      if (link.length) {
        if (at >= 0 || link.length > 1) throw new Refusal(many);
        [find] = link; at = body.indexOf(find);
      }
      if (at < 0) {
        // Short text could be there by chance, so only longer text counts as "already done".
        if (put.trim().length >= 12 && [put, ...linked(put)].some((p) => body.includes(p) && !find.includes(p))) { already++; shown.push(`(the new text was already there)\n${lines("=", put)}`); continue; }
        // Not for the lines that lead to other documents: it can be that this AI may not know of those.
        const inHeader = header?.split("\n").filter((l) => /^[a-z_]+: /.test(l) && !/^(?:relates_to|derived_from|superseded_by):|\.md/.test(l)).join("\n").includes(find);
        throw Object.assign(new Refusal(which + (inHeader
          ? 'That text is in the header. Use a "set", "add" or "remove" edit for header fields.'
          : "The text to replace was not found. Read the document again and copy the exact text.")), { kind: "noText" });
      }
      if (body.indexOf(find, at + 1) >= 0) throw new Refusal(many);
      landed(at, at + find.length, put.length);
      body = body.slice(0, at) + put + body.slice(at + find.length);
      added += put.length;
      shown.push([find && lines("-", find), put.trim() && lines("+", put)].filter(Boolean).join("\n"));
      whole.push([marked("-", find), put.trim() && marked("+", put)].filter(Boolean).join("\n"));
    } else if (e.op === "append") {
      // The spaces before its first line stay: they say that a list item is under another one, or that it is code.
      const add = str("text").replace(/^\s*\n/, "").trimEnd();
      if (!add) throw new Refusal(`${which}"text" is empty.`);
      const [from, to] = e.section ? findSection(body, e.section) : [0, body.length];
      if ([add, ...linked(add)].some((t) => body.slice(from, to).trimEnd().endsWith(t))) {
        already++;
        shown.push(`(not added again, because the same text already ends ${e.section ? "this section" : "the document"}. To add it once more, add something that tells the two apart, such as the date.)\n${lines("=", add)}`);
        continue;
      }
      // Two parts of a long text sent at the same time would end up in any order.
      if (!inOrder && !e.section) {
        if (!sameVersion(e.version, ctx.version)) throw new Refusal(`${which}This document is unfinished, so its parts have to arrive one after another. Its version is now ${ctx.version?.slice(0, 10)}, and it ends with "${body.trimEnd().slice(-120).trimStart()}". If your part comes right after that, send it with this version. If not, send the missing part first.`);
        inOrder = true;
      }
      const before = body.slice(0, to).trimEnd(), after = body.slice(to);
      // A list item joins the list above it, and a row the table above it; anything else starts a new paragraph.
      const tight = [add, before.slice(before.lastIndexOf("\n") + 1)].every((t) => /^\s*([-*+]|\d+[.)]) /.test(t)) || isRowFor(before, add);
      const own = `${before ? (tight ? "\n" : "\n\n") : ""}${add}\n${after ? "\n" : ""}`, rest = after.trimStart();
      landed(before.length, body.length - rest.length, own.length);
      body = `${before}${own}${rest}`;
      added += add.length;
      shown.push(lines("+", add));
      whole.push(`Added ${e.section ? `under the heading "${e.section}"` : "at the end"}:\n${marked("+", add)}`);
    } else if (e.op === "set") {
      needHeader();
      if (e.field === "title") throw new Refusal(`${which}Use a "rename" edit to change the title. It also renames the file and updates the links to it.`);
      const own = ctx.type?.fields.find((x) => x.name === e.field);
      if (!own && !SETTABLE.has(e.field)) throw new Refusal(`${which}"${e.field}" cannot be changed here.` + (e.field === "type" ? " Create a new document of the right type, then delete this one." : ` These fields can be changed: ${[...SETTABLE, ...(ctx.type?.fields ?? []).map((x) => x.name)].join(", ")}.`));
      let value = asKind(LISTS.has(e.field) ? "list" : own?.kind, typeof e.value === "number" ? String(e.value) : e.value);
      if (e.field === "status") value = stateWord(value, ctx.type);
      if (value !== null && value !== undefined) mustBeYesNo(e.field, value, which);
      if ((LISTS.has(e.field) || own?.kind === "list") && value !== null && !Array.isArray(value)) throw new Refusal(`${which}"${e.field}" takes a list.`);
      if (typeof value === "string") value = value.trim();
      // "no" is an answer in a field the owner asks for. In the others it is the same as leaving the line out.
      const empty = value === "" || value === null || value === undefined || (value === false && !own) || (Array.isArray(value) && !value.length);
      header = setField(header, e.field, empty ? null : value);
      added += JSON.stringify(value ?? "").length;
      shown.push(`+ ${clip(empty ? `${e.field} removed` : writeField(e.field, value))}`);
    } else if (e.op === "add" || e.op === "remove") {
      needHeader();
      if (!["tags", "aliases", "relates_to"].includes(e.field)) throw new Refusal(`${which}"${e.op}" works on tags, aliases and relates_to.`);
      const list = asList(parseOrRefuse(header)[e.field]), value = e.field === "relates_to" ? fromText(e.value, false) : e.value;
      const same = e.field === "relates_to"
        ? (a, b) => (a?.path ?? a).replace(/^\/+/, "") === (b?.path ?? b).replace(/^\/+/, "")
        : (a, b) => fold(a) === fold(b);
      if (value === null || value === undefined || (e.field === "relates_to" && typeof (value.path ?? value) !== "string")) {
        throw new Refusal(`${which}"value" is missing${e.field === "relates_to" ? ' (for example {"path": "/concept/x.md", "note": "why"})' : ""}.`);
      }
      // An agent is not told that a link to a document it may not see is there.
      const at = e.op === "remove" && e.field === "relates_to" && ctx.unseen?.has(String(value.path ?? value).trim().replace(/^\/+/, "")) ? -1 : list.findIndex((v) => same(v, value));
      if (e.op === "add") { if (at >= 0) list[at] = value; else list.push(value); } else {
        if (at < 0) { already++; shown.push(`(${e.field} did not have it)`); continue; }
        list.splice(at, 1);
      }
      // One more line where that is possible, so that remarks between and behind the others stay.
      const more = e.op === "add" && at < 0 && addItem(header, e.field, value);
      const reads = () => { try { return JSON.stringify(asList(parseYaml(more)[e.field])) === JSON.stringify(list); } catch { return false; } };
      header = more && reads() ? more : setField(header, e.field, list.length ? list : null);
      added += JSON.stringify(value).length;
      shown.push(`${e.op === "add" ? "+" : "-"} ${e.field}: ${clip(JSON.stringify(value))}`);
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
      // Not for one that comes back with another title: then the old one belongs to somebody else by now. `ctx.back` is null for those.
      if (was && fold(was) !== fold(title) && ctx.back !== null) others.push(was);
      header = setField(setField(header, "title", title), "aliases", others.length ? others : null);
      added += title.length;
      shown.push(`- title: ${clip(was)}\n+ title: ${clip(title)}`);
    } else if (e.op === "rewrite") {
      const fresh = str("text");
      if (!e.version) throw new Refusal(`${which}A rewrite needs "version": the version shown when you last read the whole document.`);
      if (!sameVersion(e.version, ctx.version)) {
        throw new Refusal(`${which}The document has changed since you read it. Read it again, then make your change on the new text, with the version that read_doc shows at the top (not one from the history).`);
      }
      const part = split(fresh);
      if (part.header !== null) throw new Refusal(`${which}Send only the text below the header. Use "set" for header fields.`);
      landed(0, body.length, fresh.trim().length + 2);
      whole.push(`The whole text is replaced. The new text:\n\n${fresh.trim()}\n\nThe old text, which goes away:\n\n${body.trim()}`);
      body = `\n${fresh.trim()}\n`;
      added += fresh.length;
      shown.push("(the whole text was replaced)");
    } else if (e.op === "restore") {
      const old = split((await ctx.older(str("version"))).replace(/\r\n/g, "\n"));
      // The id stays the same, and so does the lock: bringing back an old text is not a way to unlock a note, nor to open a
      // confidential one. So do the names: the title is part of the file name, and others use it by now. For a document that
      // is gone, its last version says what these were.
      let now = null, rough = null;
      const goes = body.trim();
      if (header !== null) try { now = parseYaml(header); } catch { rough = roughly(header, ctx.closed); }
      else if (goes) rough = roughly(topOf(body), ctx.closed);
      else { const last = await ctx.last?.(); if (last?.rough) rough = last; else now = last; }
      // Except the names of documents that come back in the same save: `ctx.back`.
      if (now?.aliases && ctx.back?.size) { const left = asList(now.aliases).filter((a) => !ctx.back.has(fold(String(a)))); now.aliases = left.length ? left : null; }
      header = old.header;
      if (header !== null && now?.id) header = setField(header, "id", now.id);
      if (header !== null && now) for (const [k, v] of [["locked", isLocked(now) ? true : null], ...(now.title ? [["title", now.title], ["aliases", now.aliases]] : [])]) header = setField(header, k, v);
      // A header with a mistake is what a restore is for. Only what must not get lost is taken from it.
      if (header !== null && rough?.id) header = setField(header, "id", rough.id);
      if (header !== null && rough && isLocked(rough)) header = setField(header, "locked", true);
      const last = now ?? rough, stays = header !== null && last && ctx.closed?.(last) && !ctx.closed(parseOrRefuse(header));
      if (stays) header = setField(header, "confidential", true);
      body = old.body; ours = [];
      const was = old.header === null || !now ? null : parseOrRefuse(old.header), other = was && differing(now, parseOrRefuse(header));
      shown.push([`(brought back the version from ${clip(e.version, 12)}${stays ? ". It stays confidential, as it was last" : ""})`, other?.length && `Changed in the header: ${other.join(", ")}.`,
        rough && "The lines at the top could not be read, so those are from the earlier version too.",
        was && now.title && differing(was, now).some((k) => ["title", "aliases"].includes(k)) && "The title and other names stay as they are now."].filter(Boolean).join("\n"));
      whole.push(`The text that comes back, from the version ${clip(e.version, 12)}:\n\n${body.trim()}${goes && goes !== body.trim() ? `\n\nThe text of now, which goes away:\n\n${goes}` : ""}`);
    } else throw new Refusal(`${which}"${e.op}" is not a kind of edit. Use replace, append, set, add, remove, rename, rewrite or restore.`);
  }
  if (added > MAX_NEW_TEXT) throw new Refusal(`That is ${added} characters of new text. Send at most ${MAX_NEW_TEXT} in one save. ${IN_PARTS}`);
  return { text: header === null ? body : join(header, body), shown, whole, already: already === edits.length, renamed, ours };
}

const sameVersion = (said, version) => String(said ?? "").length >= 7 && !!version?.startsWith(said);
const isUnfinished = (header) => /^status:[ \t]*["']?unfinished\b/m.test(header ?? "");

function parseOrRefuse(header) {
  try { return parseYaml(header); } catch (e) { throw new Refusal(`The document's header cannot be read: ${e.message}.`); }
}

/**
 * From a header that cannot be read as a whole: the lines that say who may see and change the document, as far as they can be
 * told. A line can be there twice, which may be the very mistake. Then the one that closes counts. `closed` judges an area.
 * `rough` says that this is no more than that, and `doubt` that there is not exactly one area, so nobody can tell whether it was closed.
 */
export function roughly(header, closed = () => false) {
  const lines = header.replace(/\r/g, "").split("\n"), bare = (v) => v.trim().replace(/^["']|["']$/g, "");
  const all = (k) => lines.flatMap((l, i) => {
    const m = new RegExp(`^[ \\t]*["']?${k}["']?[ \\t]*:[ \\t]*(.*?)[ \\t]*(?:#.*)?$`, "i").exec(l), below = [];
    if (!m) return [];
    // A list: on the same line, or each on a line of its own below it.
    if (!m[1]) for (let j = i + 1; /^\s*-\s+\S/.test(lines[j] ?? ""); j++) below.push(lines[j].replace(/^\s*-\s+/, ""));
    return (m[1] ? m[1].replace(/^\[|\]$/g, "").split(",") : below).map(bare).filter(Boolean);
  });
  const id = all("id").find((v) => /^[\w-]+$/.test(v)), areas = all("area"), area = areas.find((a) => closed({ area: a })) ?? areas[0];
  return { ...(id && { id }), ...(area && { area }), ...Object.fromEntries(["locked", "confidential"].filter((k) => all(k).some(isOn)).map((k) => [k, true])), rough: true, doubt: new Set(areas.map(areaKey)).size !== 1 };
}
/** Where the header must be in a text without one that can be found: a line of dashes can be gone, or something stands above it. */
export const topOf = (text) => text.split("\n").slice(0, 60).join("\n");

/** Share of the text that a change takes away, ignoring very small cuts. */
export function isLargeCut(before, after) {
  const a = split(before).body.trim().length, b = split(after).body.trim().length;
  return a - b > 400 && (a - b) / a >= 0.25;
}

/** How often 2mem compares all documents by itself, in days. */
export const OFTEN = { daily: 1, weekly: 7, monthly: 30, off: 0 };

/** A file from Windows ends its lines in another way, and text copied from a page can hold characters nobody sees, also within a word. */
export const plainText = (text) => text.replace(/\r\n?/g, "\n").replace(UNSEEN, "");

/** The headings of the settings. "Objects" was called "Ledger" before 2.0.2. A file with that name counts as it always did. */
export const HEADINGS = { areas: "Areas", "regular check": "Regular check", "search priority": "Search priority", ledger: "Objects", agents: "Agents", upkeep: "Upkeep" };
export const headingOf = (words) => (fold(words) === "objects" ? "ledger" : fold(words));
/** Headings of the settings that are there twice. The first line counts then, so what was added at the end would do nothing. */
export function headingsTwice(text) {
  const all = [...text.matchAll(/^##\s+(areas|objects|ledger|regular check|search priority|agents|upkeep)\s*$/gim)].map((m) => headingOf(m[1]));
  return [...new Set(all.filter((h, i) => all.indexOf(h) !== i))].map((h) => HEADINGS[h]);
}

/**
 * The owner's areas, from the list under "## Areas" in the settings file, and how often to check, from the first line
 * with one of those words under "## Regular check". `every` is empty when it is not there. Under "## Search priority" a
 * line such as "- record: lower" moves a whole type; `unclear` are the lines there that say something else. `said` is every
 * line that counts under another heading than the areas. Reading never refuses anything: only a save does, see settings.js.
 */
export function parseSettings(text) {
  const areas = [], said = [], unclear = [], noLimit = [], odd = [], wrong = { "search priority": unclear, agents: noLimit, upkeep: odd };
  let here = "";
  for (const line of split(plainText(text)).body.split("\n")) {
    const h = /^##\s+(.*?)\s*$/.exec(line);
    if (h) { here = headingOf(h[1]); continue; }
    if (here === "areas") { const area = areaOfLine(line); if (area) areas.push(area); continue; }
    const dash = /^\s*[-*+]\s/.test(line), got = settingOf(here, line.replace(/^\s*[-*+]\s+/, ""));
    // How often to check may also be a line without a dash.
    if (got && (dash || here === "regular check")) said.push({ ...got, here, dash, line: line.trim() });
    else if (dash) wrong[here]?.push(line.trim());
  }
  const of = (name) => said.filter((x) => x.here === name), all = (name) => Object.fromEntries(of(name).map((x) => [x.key, x.value]));
  const check = of("regular check"), every = (check.find((x) => x.dash) ?? check[0])?.value ?? "";
  // The short name of "Confidential clients" must not close an area "clients" that has a line of its own.
  const own = new Set(areas.filter((a) => !a.also).map((a) => a.name));
  const each = areas.flatMap(({ also, ...a }) => (!also ? [a] : [...(own.has(a.name) ? [] : [a]), { ...a, name: also }]));
  return { areas: each, every, priorities: all("search priority"), unclear, ledger: of("ledger")[0]?.value ?? "", limits: all("agents"), noLimit, upkeep: all("upkeep"), odd, said };
}

/**
 * One line of the list of areas, or null. People edit it by hand, and on a phone, so "• **Health & Fitness** [Confidential]: ..."
 * and "- health, confidential" have to work too. The word that closes the area is never a part of its name, and what comes
 * after it is about the area: with another name, the area that was meant would stay open.
 */
export function areaOfLine(line) {
  const m = /^\s*(?:[-*+–—]\s+|[•‣·▪◦●]\s*)([^:]+?)\s*(?::(.*))?$/.exec(line);
  if (!m) return null;
  const head = m[1], nameIn = (t) => areaKey(t.replace(/[([][^)\]]*[)\]]/g, " "));
  const brackets = /[([{<（⟨][^)\]}>）⟩]*\bconfidential\b[^)\]}>）⟩]*[)\]}>）⟩]/i.exec(head), word = brackets ?? /\bconfidential\b/i.exec(head);
  let before = word ? head.slice(0, word.index) : head, after = word ? head.slice(word.index + word[0].length) : "";
  // "client confidential papers" is all one name.
  if (word && !brackets && nameIn(before) && !/^\W*[-–—,;/]/.test(after)) { before += after; after = ""; }
  const name = nameIn(before) || nameIn(after) || (word && !brackets ? "confidential" : "");
  if (!name) return null;
  // "Confidential clients" can also be the whole name, unless a comma or a dash sets the word apart. Then both are closed.
  const apart = word && (/(?:[,;/–—]|\s-)\s*$/.test(head.slice(0, word.index)) || /^\s*(?:[,;/–—]|-\s)/.test(head.slice(word.index + word[0].length)));
  const also = word && !brackets && !apart && nameIn(head) !== name ? nameIn(head) : "";
  const more = nameIn(before) ? after.replace(/^[^\p{L}\p{N}([]+/u, "").trim() : "";
  const about = [more, (m[2] ?? "").trim()].filter(Boolean).join(": ");
  return { name, ...(also && { also }), about, confidential: (!!word && name !== "confidential") || /[([]\s*confidential\s*[)\]]/i.test(line) || /^[*_`"']*confidential[*_`"'.]*$/i.test(about) };
}

/**
 * What a line under one of the other headings says, without its dash: { key, value, whole }, or null. `whole`: it says
 * nothing else, so it is not the beginning of a sentence.
 */
export function settingOf(here, line) {
  const t = fold(line.replace(/[*_`"']/g, "").replace(here === "regular check" ? /^[\s+-]+/ : "", ""));
  const is = (key, value, m) => ({ key, value, whole: !/[\p{L}\p{N}]/u.test(t.slice(m[0].length).replace(/\(.*?\)/g, "")) });
  let m;
  if (here === "regular check") return (m = /^(daily|weekly|monthly|off)\b(?!\s*,)/.exec(t)) && is("every", m[1], m);
  if (here === "ledger") return (m = /^(on|off)\b/.exec(t)) && is("ledger", m[1], m);
  if (here === "search priority") {
    const area = /^area (.+?) ?: ?(\w+)\b/.exec(t);
    m = area ?? /^([a-z0-9]+(?:-[a-z0-9]+)*) ?: ?(\w+)\b/.exec(t);
    return m && Object.hasOwn(PRIORITIES, m[2]) ? is(area ? `area ${areaKey(m[1])}` : m[1], m[2], m) : null;
  }
  if (here === "agents") {
    m = /^(calls an hour|active items|open suggestions) ?: ?(\d{1,5})\b/.exec(t);
    return Number(m?.[2]) > 0 ? { key: { c: "calls", a: "active", o: "suggestions" }[t[0]], value: Number(m[2]), whole: true } : null;
  }
  if (here === "upkeep") {
    m = /^(?:(weekly|monthly|off)|(learn from searches|link exact titles) ?: ?(on|off))\b/.exec(t);
    return m && (m[1] ? is("every", m[1], m) : { key: m[2][1] === "e" ? "learn" : "exact", value: m[3] === "on", whole: true });
  }
  return null;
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
