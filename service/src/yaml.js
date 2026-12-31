// The header of a note is YAML between two `---` lines. This reads the plain subset that people
// and note apps write, and refuses anything else by name instead of guessing.
// Every value stays text, except true, false and empty (null).

export class HeaderError extends Error {}

const KEY = /^([A-Za-z_][\w-]*):(?:\s+(.*))?$/;

export function parseYaml(text) {
  const lines = text.split("\n").map((l) => l.replace(/\r$/, ""));
  const out = {};
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim() || line.trimStart().startsWith("#")) { i++; continue; }
    const m = KEY.exec(line);
    if (!m) throw new HeaderError(`header line ${i + 1} is not "name: value"`);
    const key = m[1].toLowerCase(); // people also type "Area:"
    if (Object.hasOwn(out, key)) throw new HeaderError(`"${key}" appears twice in the header`);
    let end = i + 1;
    while (end < lines.length && !KEY.test(lines[end])) end++;
    const block = lines.slice(i + 1, end);
    out[key] = readValue((m[2] ?? "").trim(), block, i + 1);
    i = end;
  }
  return out;
}

function readValue(inline, block, at) {
  if (/^[|>][+-]?\d?$/.test(inline)) return readText(inline, block);
  const rest = block.filter((l) => l.trim() && !l.trimStart().startsWith("#"));
  const value = stripComment(inline);
  if (value) {
    if (rest.length) throw new HeaderError(`header line ${at + 1} does not belong to anything`);
    return scalarOrFlow(value, at);
  }
  if (!rest.length) return null;
  return rest[0].trimStart().startsWith("-") ? readList(rest, at) : readMap(rest, at);
}

function readText(mark, block) {
  const lines = [...block];
  while (lines.length && !lines.at(-1).trim()) lines.pop();
  const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length), 99);
  const body = lines.map((l) => l.slice(indent));
  return mark[0] === ">" ? body.join(" ").replace(/\s+/g, " ").trim() : body.join("\n");
}

function readList(lines, at) {
  const indent = lines[0].length - lines[0].trimStart().length;
  const items = [];
  for (const line of lines) {
    const own = line.length - line.trimStart().length;
    const text = line.trim();
    if (own === indent && /^-(\s|$)/.test(text)) items.push([text.slice(1).trim()]);
    else if (own > indent && items.length) items.at(-1).push(text);
    else throw new HeaderError(`the list starting near header line ${at + 1} has uneven spacing`);
  }
  return items.map((parts) => {
    const first = stripComment(parts[0]);
    if (!/^["'{[]/.test(first) && /^[A-Za-z_][\w-]*:(\s|$)/.test(first)) return readMap([first, ...parts.slice(1)], at);
    if (parts.length > 1) throw new HeaderError(`a list item near header line ${at + 1} runs over several lines`);
    return first ? scalarOrFlow(first, at) : null;
  });
}

function readMap(lines, at) {
  const out = {};
  for (const line of lines) {
    const m = KEY.exec(line.trim());
    if (!m) throw new HeaderError(`the entry near header line ${at + 1} is not "name: value"`);
    const value = stripComment((m[2] ?? "").trim());
    out[m[1]] = value ? scalarOrFlow(value, at) : null;
  }
  return out;
}

function stripComment(s, pairs = true) {
  let quote = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if ((c === "\\" && quote === '"') || (pairs && isApostrophe(s, i, quote))) i++;
      else if (c === quote) quote = "";
    } else if ((c === '"' || c === "'") && (i === 0 || /[\s,[{:]/.test(s[i - 1]))) quote = c;
    // Only after a space or a tab, as in every other program. Any other white space belongs to the text. But after a list or a
    // quote that has ended, no more text can come: a no-break space, typed by accident, must not make the header unreadable.
    else if (c === "#" && (i === 0 || /[ \t]/.test(s[i - 1]) || (/\s/.test(s[i - 1]) && /^(?:\[[^]*\]|\{[^]*\}|"[^]*"|'[^]*')$/.test(s.slice(0, i).trim())))) return s.slice(0, i).trim();
  }
  return quote && pairs ? stripComment(s, false) : s.trim();
}

/**
 * Inside single quotes, two of them are an apostrophe and not the end: 'Anna''s list'. When the quote is never closed that way,
 * somebody typed one too many, as in 'Anna''. Then `pairs` is false, and the first one is the end.
 */
const isApostrophe = (s, i, quote) => quote === "'" && s[i] === "'" && s[i + 1] === "'";

function scalarOrFlow(s, at) {
  if (s[0] === "[") {
    if (!s.endsWith("]")) throw new HeaderError(`header line ${at} has a "[" without its "]"`);
    return splitFlow(s.slice(1, -1), at).map((v) => scalarOrFlow(v, at));
  }
  if (s[0] === "{") {
    if (!s.endsWith("}")) throw new HeaderError(`header line ${at} has a "{" without its "}"`);
    const out = {};
    for (const part of splitFlow(s.slice(1, -1), at)) {
      const m = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(part);
      if (!m) throw new HeaderError(`header line ${at} has an entry that is not "name: value"`);
      out[m[1]] = m[2] ? scalarOrFlow(m[2], at) : null;
    }
    return out;
  }
  return scalar(s, at);
}

function splitFlow(s, at, pairs = true) {
  const out = [];
  let depth = 0, quote = "", from = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if ((c === "\\" && quote === '"') || (pairs && isApostrophe(s, i, quote))) i++;
      else if (c === quote) quote = "";
    } else if ((c === '"' || c === "'") && /^\s*$/.test(s.slice(Math.max(from, lastBreak(s, i)), i))) quote = c;
    else if (c === "[" || c === "{") depth++;
    else if (c === "]" || c === "}") depth--;
    else if (c === "," && !depth) { out.push(s.slice(from, i).trim()); from = i + 1; }
  }
  if (quote && pairs) return splitFlow(s, at, false);
  if (quote) throw new HeaderError(`header line ${at} has a quote that is never closed`);
  const last = s.slice(from).trim();
  if (last) out.push(last);
  return out.filter((v) => v !== "");
}

// Start of the current value: just after the nearest `,`, `:`, `[` or `{` before position i.
function lastBreak(s, i) {
  for (let j = i - 1; j >= 0; j--) if (",[{".includes(s[j]) || (s[j] === ":" && s[j + 1] === " ")) return j + 1;
  return 0;
}

const ESCAPES = { '"': '"', "\\": "\\", "/": "/", n: "\n", t: "\t", r: "\r", b: "\b", f: "\f" };

function scalar(s, at) {
  if (s[0] === '"') {
    if (s.length < 2 || !s.endsWith('"')) throw new HeaderError(`header line ${at} has a quote that is never closed`);
    return s.slice(1, -1).replace(/\\(u[0-9a-fA-F]{4}|.)/g, (_, e) => {
      if (e[0] === "u" && e.length === 5) return String.fromCharCode(parseInt(e.slice(1), 16));
      if (!Object.hasOwn(ESCAPES, e)) throw new HeaderError(`header line ${at} has an unknown "\\${e}"`);
      return ESCAPES[e];
    });
  }
  if (s[0] === "'") {
    if (s.length < 2 || !s.endsWith("'")) throw new HeaderError(`header line ${at} has a quote that is never closed`);
    return s.slice(1, -1).replaceAll("''", "'");
  }
  if (/^[&*!%@`]/.test(s)) throw new HeaderError(`header line ${at} starts with "${s[0]}"; put the value in double quotes`);
  if (s === "true") return true;
  if (s === "false") return false;
  if (s === "null" || s === "~") return null;
  return s;
}

const PLAIN = /^[A-Za-z0-9/_(][^\n"'{}[\],&*!|>%@`]*$/;

function writeScalar(v) {
  if (v === null || v === undefined) return "null";
  if (typeof v === "boolean") return String(v);
  const s = String(v);
  const plain = PLAIN.test(s) && s === s.trim() && !/: |:$|\s#/.test(s) && !/^(true|false|null|yes|no|on|off|~)$/i.test(s)
    && !/^[\d.+-]+$/.test(s);
  return plain ? s : JSON.stringify(s);
}

function writeFlow(v) {
  if (Array.isArray(v)) return `[${v.map(writeFlow).join(", ")}]`;
  if (v && typeof v === "object") return `{${Object.entries(v).map(([k, x]) => `${k}: ${writeFlow(x)}`).join(", ")}}`;
  return writeScalar(v);
}

/** One header field as text, without a final line break. */
export function writeField(key, value) {
  if (Array.isArray(value) && value.some((v) => v && typeof v === "object")) {
    return [`${key}:`, ...value.map((v) => `  - ${writeFlow(v)}`)].join("\n");
  }
  return `${key}: ${writeFlow(value)}`;
}

/** One more item at the end of a list that has a line for each. Nothing when the field is written in another way. */
export function addItem(header, key, value) {
  const lines = header.split("\n"), at = lines.findIndex((l) => KEY.exec(l)?.[1].toLowerCase() === key);
  if (at < 0 || !/^[^:]+:\s*(?:#.*)?$/.test(lines[at])) return null;
  let last = 0, indent = "";
  for (let i = at + 1; i < lines.length && !KEY.test(lines[i]); i++) {
    if (!lines[i].trim() || /^\s*#/.test(lines[i])) continue;
    if (!last) indent = /^\s*/.exec(lines[i])[0];
    last = i;
  }
  return last ? [...lines.slice(0, last + 1), `${indent}- ${writeFlow(value)}`, ...lines.slice(last + 1)].join("\n") : null;
}

/** Replace, add or (with null) remove one field, leaving every other header line as it was. */
export function setField(header, key, value) {
  const lines = header.split("\n");
  const at = lines.findIndex((l) => KEY.exec(l)?.[1].toLowerCase() === key);
  const fresh = value === null || value === undefined ? [] : writeField(key, value).split("\n");
  if (at < 0) return [...lines, ...fresh].join("\n");
  // Up to the next field. Remarks stay: also one between the items of a list, but not as a part of it.
  let end = at + 1, last = at;
  for (; end < lines.length && !KEY.test(lines[end]); end++) if (!lines[end].startsWith("#")) last = end;
  const remarks = lines.slice(at + 1, last + 1).filter((l) => l.startsWith("#"));
  return [...lines.slice(0, at), ...fresh, ...remarks, ...lines.slice(last + 1)].join("\n");
}
