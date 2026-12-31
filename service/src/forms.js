// What the owner fills in on their page, turned into the files behind it: the settings, and a type of their own. Only the
// lines that change are touched, so what the owner wrote there themselves stays. Nothing here talks to GitHub or Cloudflare.
import { LIMITS } from "./agents.js";
import { HEADINGS, Refusal, areaKey, areaOfLine, fold, headingOf, parseSettings, plainText, settingOf } from "./note.js";
import { TYPES_FOLDER, parseType } from "./types.js";

const LIMIT_LINES = { calls: "calls an hour", active: "active items", suggestions: "open suggestions" };
export const oneLine = (v, most = 300) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, most);

/** The lines of the text under one heading, as [first, last + 1], or null. A heading of another level does not end it, as when it is read. */
function under(lines, here) {
  const is = (l) => /^##\s+(.*?)\s*$/.exec(plainText(l)), at = lines.findIndex((l) => is(l) && headingOf(is(l)[1]) === here);
  if (at < 0) return null;
  const next = lines.findIndex((l, i) => i > at && is(l));
  return [at + 1, next < 0 ? lines.length : next];
}

// A line is read without the characters nobody sees, and stays as it is: in the owner's own words, those can belong to an emoji.
const areaIn = (l) => areaOfLine(plainText(l));
const dashed = (l) => /^\s*[-*+]\s/.test(plainText(l));
const saidIn = (here, l) => settingOf(here, plainText(l).replace(/^\s*[-*+]\s+/, ""));
const keyOf = (here, l) => (dashed(l) || here === "regular check" ? saidIn(here, l)?.key : undefined);
/** The end of what is written at line `i`: a long one can go on in the lines below it. `own`: only those that are set in, so surely belong to it. */
function endOf(lines, i, own) {
  for (i++; i < lines.length && (own ? /^\s+\S/ : /\S/).test(lines[i]) && !/^\s*#/.test(lines[i]) && !dashed(lines[i]) && !areaIn(lines[i]); i++);
  return i;
}

/** Put a line after the last one of the list there, or make the heading when it is missing. */
function insert(lines, here, line) {
  const part = under(lines, here);
  if (!part) { while (lines.length && !lines.at(-1).trim()) lines.pop(); lines.push("", `## ${HEADINGS[here]}`, "", line, ""); return; }
  const [from, to] = part;
  let last = -1, text = from - 1;
  for (let i = from; i < to; i++) { if (here === "areas" ? areaIn(lines[i]) : dashed(lines[i])) last = i; if (lines[i].trim()) text = i; }
  if (last >= 0) lines.splice(endOf(lines, last), 0, line); else lines.splice(text + 1, 0, "", line);
}

/** Give one setting this line, or none. Only the first one counts, so the others that say the same thing go. */
function put(lines, here, key, line) {
  const part = under(lines, here), at = part ? lines.flatMap((l, i) => (i >= part[0] && i < part[1] && keyOf(here, l) === key ? [i] : [])) : [];
  // For the regular check a line with a dash counts before one without. One without is only the setting when it says nothing
  // else: "Off means that nobody looks" is a sentence of the owner's own, and stays.
  const setting = at.filter((i) => dashed(lines[i]) || saidIn(here, lines[i]).whole), keep = line === null ? undefined : setting.find((i) => dashed(lines[i])) ?? setting[0];
  for (const i of setting.toReversed()) if (i === keep) lines[i] = line; else lines.splice(i, 1);
  if (line !== null && keep === undefined) insert(lines, here, line);
}

const areaLine = (a) => `- ${a.name}${a.confidential ? " (confidential)" : ""}${a.about ? `: ${a.about}` : ""}`;

/** Every setting as it counts now, with what counts when nothing is written down. */
export function valuesOf(text) {
  const p = parseSettings(text), part = under(plainText(text).split("\n"), "areas");
  // One line can close two names, such as "Confidential clients". Those are left to the text itself, and shown with their whole
  // name: an area "clients" with a line of its own is another one, and as open as that line says.
  const all = (part ? plainText(text).split("\n").slice(...part).map(areaOfLine).filter(Boolean) : []).map(({ also, ...a }) => (also ? { ...a, name: also, fixed: true } : a));
  // An area that is there twice is confidential when one of the two says so.
  const rows = all.filter((a, i) => all.findIndex((b) => b.name === a.name) === i).map((a) => ({ ...a, confidential: all.some((b) => b.name === a.name && b.confidential) }));
  return { areas: rows, every: p.every || "daily", ledger: p.ledger || "off", priorities: p.priorities, limits: p.limits,
    upkeep: p.upkeep.every ?? "weekly", learn: p.upkeep.learn !== false, exact: p.upkeep.exact !== false };
}

/**
 * The settings with only these changes. `want` can hold: areas { name: { about, confidential } }, remove [name], add [{ name, about,
 * confidential }], every, ledger, upkeep, learn, exact, priorities { key: how, or "" for the usual }, limits { key: number }. What is
 * not in it stays. Afterwards the new text is read again, and refused when it does not say exactly what was wanted.
 */
export function withSettings(text, want) {
  const was = valuesOf(text), lines = text.replace(/\r\n?/g, "\n").split("\n");
  const wanted = want.areas ?? {}, remove = new Set(want.remove ?? []), add = (want.add ?? []).map((a) => ({ ...a, name: areaKey(a.name) })).filter((a) => a.name);
  const part = under(lines, "areas"), twice = add.find((a, i) => add.findIndex((b) => b.name === a.name) !== i);
  if (twice) throw new Refusal(`Nothing was saved, because you added the area "${twice.name}" twice. Take one of the two away.`);
  if (part) for (let i = part[1] - 1; i >= part[0]; i--) {
    const a = areaIn(lines[i]), w = a && !a.also && Object.hasOwn(wanted, a.name) ? wanted[a.name] : null;
    if (a && !a.also && remove.has(a.name)) lines.splice(i, endOf(lines, i, true) - i);
    else if (w) {
      // Of two lines for one area, only the first has the words that were in the form.
      const about = lines.slice(part[0], i).map(areaIn).some((b) => b && !b.also && b.name === a.name) ? a.about : w.about;
      if (w.confidential !== a.confidential || about !== a.about) {
        // Words that did not change stay as they were written, with what the form cannot show.
        const raw = lines[i].slice(lines[i].indexOf(":") + 1).trim();
        lines[i] = areaLine({ name: a.name, confidential: w.confidential, about: about === a.about && plainText(raw).trim() === about ? raw : about });
      }
    }
  }
  for (const a of add) {
    if (was.areas.some((x) => x.name === a.name && !remove.has(x.name))) throw new Refusal(`The area "${a.name}" is in your list already.`);
    insert(lines, "areas", areaLine(a));
  }
  const differs = (k) => want[k] !== undefined && want[k] !== was[k];
  if (differs("every")) put(lines, "regular check", "every", `- ${want.every}`);
  if (differs("ledger")) put(lines, "ledger", "ledger", `- ${want.ledger}`);
  if (differs("upkeep")) put(lines, "upkeep", "every", `- ${want.upkeep}`);
  if (differs("learn")) put(lines, "upkeep", "learn", `- learn from searches: ${want.learn ? "on" : "off"}`);
  if (differs("exact")) put(lines, "upkeep", "exact", `- link exact titles: ${want.exact ? "on" : "off"}`);
  for (const [k, how] of Object.entries(want.priorities ?? {})) if ((was.priorities[k] ?? "") !== how) put(lines, "search priority", k, how ? `- ${k}: ${how}` : null);
  for (const [k, n] of Object.entries(want.limits ?? {})) if ((was.limits[k] ?? LIMITS[k]) !== n) put(lines, "agents", k, `- ${LIMIT_LINES[k]}: ${n}`);

  const out = lines.join("\n"), now = valuesOf(out), has = (name, a) => now.areas.some((x) => x.name === name && x.confidential === a.confidential && !x.fixed);
  const right = Object.entries(wanted).every(([name, a]) => remove.has(name) || has(name, a)) && add.every((a) => has(a.name, a)) && [...remove].every((name) => add.some((a) => a.name === name) || !now.areas.some((x) => x.name === name))
    && ["every", "ledger", "upkeep", "learn", "exact"].every((k) => now[k] === (want[k] ?? was[k]))
    && Object.entries({ ...was.priorities, ...want.priorities }).every(([k, how]) => (now.priorities[k] ?? "") === how) && Object.entries({ ...was.limits, ...want.limits }).every(([k, n]) => (now.limits[k] ?? LIMITS[k]) === n);
  if (!right) throw new Refusal("Nothing was saved, because 2mem could not write this change into your settings without changing something else. A name of an area cannot contain the word confidential. For anything else, change the text of your settings yourself: the link is at the bottom of this page.");
  return out;
}

/** Do the settings say all of this already? Such as after a save of which nobody knew at first whether it had arrived. */
export function saysAll(text, want) {
  const now = valuesOf(text), same = (name, a) => now.areas.some((x) => x.name === name && x.confidential === a.confidential && x.about === a.about), gone = new Set(want.remove);
  return want.add.every((a) => same(areaKey(a.name), a)) && Object.entries(want.areas).every(([name, a]) => (gone.has(name) ? want.add.some((b) => areaKey(b.name) === name) || !now.areas.some((x) => x.name === name) : same(name, a)))
    && ["every", "ledger", "upkeep", "learn", "exact"].every((k) => want[k] === undefined || now[k] === want[k])
    && Object.entries(want.priorities).every(([k, how]) => (now.priorities[k] ?? "") === how || (k.startsWith("area ") && gone.has(k.slice(5)))) && Object.entries(want.limits).every(([k, n]) => (now.limits[k] ?? LIMITS[k]) === n);
}

const latin = (v) => fold(String(v ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/ß/g, "ss"));
/** A name with letters that a field or a type cannot have. Leaving those out would make another word of it, or nothing at all. */
const foreign = (v) => /[^a-z0-9]/.test(latin(v).replace(/[^\p{L}\p{N}]/gu, "")) || !/[a-z0-9]/.test(latin(v));
const word = (v, by) => latin(v).replace(/[^a-z0-9]+/g, by).replace(new RegExp(`^${by}+|${by}+$`, "g"), "");
/** A type of the owner's own, from the form: { path, text }. `fields` is [{ name, kind, required }], and `steps` is what its documents go through. */
export function typeFile({ name, about, fields, steps }) {
  const id = word(name, "-"), path = `${TYPES_FOLDER}${id}.md`, q = (v) => JSON.stringify(oneLine(v));
  if (!String(name ?? "").trim()) throw new Refusal("Give the type a name, such as recipe.");
  const given = fields.filter((f) => String(f.name ?? "").trim()), all = String(steps ?? "").split(/[,\n]/).filter((x) => x.trim());
  const odd = [["type", name], ...given.map((f) => ["field", f.name]), ...all.map((x) => ["step", x])].find(([, v]) => foreign(v));
  if (odd) throw new Refusal(`Nothing was saved, because the name of the ${odd[0]} "${oneLine(odd[1])}" can only have the letters a to z and digits. What you write in the documents themselves can be in any language.`);
  const digit = [["type", name], ...given.map((f) => ["field", f.name]), ...all.map((x) => ["step", x])].find(([, v]) => !/^[^a-z0-9]*[a-z]/.test(latin(v)));
  if (digit) throw new Refusal(`Nothing was saved, because the name of the ${digit[0]} "${oneLine(digit[1])}" has to begin with a letter.`);
  const rows = given.map((f) => ({ ...f, id: word(f.name, "_") }));
  const states = [...new Set(all.map((s) => word(s, "-")))];
  const text = ["---", `type: ${id}`, `description: ${q(about)}`, rows.length && "fields:", ...rows.map((f) => `  - {name: "${f.id}", kind: ${f.kind}${f.required ? ", required: true" : ""}}`),
    states.length && `states: [${states.map((x) => `"${x}"`).join(", ")}]`, "---", "", `# ${oneLine(name)}`, "", "Made on the 2mem page.", ""].filter((l) => l !== 0 && l !== false).join("\n");
  const { wrong } = parseType(path, text);
  if (wrong) throw new Refusal(`Nothing was saved. ${wrong.map((w) => `${w[0].toUpperCase()}${w.slice(1)}.`).join(" ")}`);
  return { path, text, name: id };
}
