// What 2mem understands of the owner's settings, said back to them, and what looks meant for 2mem but is not understood.
// Only a save on the owner's page is refused for that. Reading takes what it can, or a slip would lock somebody out.
import { HEADINGS, areaOfLine, fold, headingOf, parseSettings, plainText, settingOf, split } from "./note.js";

const LIMIT_WORDS = { calls: "calls an hour", active: "active items", suggestions: "open suggestions" };
const WORD = "confidential";

/** What counts, in one line for the owner. */
export function understood(text) {
  const { areas, every, priorities, ledger, limits, upkeep } = parseSettings(text);
  const closed = new Set(areas.filter((a) => a.confidential).map((a) => a.name)), open = new Set(areas.map((a) => a.name).filter((n) => !closed.has(n)));
  const list = (name, items) => items.length > 0 && `${name}: ${items.join(", ")}.`;
  return [list(closed.size === 1 ? "Confidential area" : "Confidential areas", [...closed]) || "No area is confidential.", list(open.size === 1 ? "Open area" : "Open areas", [...open]), `Regular check: ${every || "daily"}.`,
    list("Search priority", Object.entries(priorities).map(([what, how]) => `${what} ${how}`)), `Objects: ${ledger || "off"}.`,
    list("Agents", Object.entries(limits).map(([what, n]) => `${n} ${LIMIT_WORDS[what]}`)),
    list("Upkeep", [upkeep.every ?? "weekly", upkeep.learn === false && "without learning from searches", upkeep.exact === false && "exact titles are only suggested as links"].filter(Boolean))].filter(Boolean).join(" ");
}

/** How many letters two words differ. Two letters that changed places count as one. */
function apart(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length];
}
/** With two letters wrong, the first one has to be right: "Ideas" is a word of its own, and not a slip for "Areas". */
const isNear = (a, b) => apart(a, b) <= (a[0] === b[0] ? 2 : 1);

const wordsOf = (t) => fold(t).match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
const nearWord = (w) => w.startsWith("confidenti") || isNear(w, WORD);
/** "conf" can begin many words, such as conferences. In brackets, or alone after the colon, a short form means only one thing. */
const shortWord = (w) => nearWord(w) || w.startsWith("confident") || (w.length >= 4 && WORD.startsWith(w));
const BRACKETS = /[([]([^)\]]*)(?:[)\]]|$)/g;
const inBrackets = (t) => [...t.matchAll(BRACKETS)].some((m) => { const w = wordsOf(m[1]); return w.length > 0 && shortWord(w[0]); });
/** "Nothing confidential here" says the opposite. */
const NOT = /(?<![\p{L}\p{N}])(?:not|nothing|non|no|never|isn['’]t|without)(?:\s+(?:longer|anything|at all))?[\s-]+confidential\p{L}*/giu;
const looksClosed = (all) => { const t = all.replace(NOT, " "), alone = wordsOf(t.split(":").slice(1).join(":")); return wordsOf(t).some(nearWord) || inBrackets(t) || (alone.length === 1 && shortWord(alone[0])); };

/** The line as it has to be for a confidential area. */
function closedLine(t) {
  const [, head, rest = ""] = /^([^:]*)(?::(.*))?$/s.exec(t), about = rest.replace(BRACKETS, (all) => (inBrackets(all) ? "" : all)).trim(), left = wordsOf(about);
  const name = head.replace(BRACKETS, " ").replace(/[*_`"]/g, "").split(/\s+/).filter((w) => w && !wordsOf(w).some(nearWord)).join(" ") || WORD;
  return `- ${name} (confidential)${left.length && !(left.length === 1 && shortWord(left[0])) ? `: ${about}` : ""}`;
}

/** Sentences may begin like this. */
const NOTES = new Set(["note", "notes", "tip", "example", "examples", "for example", "remember", "important", "warning"]);
/** A line without a dash that looks like an area: one or two words, and then a colon, or a word in brackets that closes it. */
function looksLikeArea(t) {
  const m = /^([\p{L}\p{M}\p{N}*_&'’/.-]+(?: [\p{L}\p{M}\p{N}*_&'’/.-]+)?) ?([([][^)\]]*[)\]])? ?(:(?:\s.*)?)?$/u.exec(t.replace(/\s+/g, " "));
  return !!m && !NOTES.has(fold(m[1])) && (!!m[3] || looksClosed(t));
}

/** What the owner seems to mean and 2mem would not do, with the line to write instead. */
export function misunderstood(text) {
  const out = [], { areas, said } = parseSettings(text);
  let here = "";
  for (const line of split(plainText(text)).body.split("\n")) {
    const t = line.trim(), h = /^ {0,3}(#{1,6})\s*(.*?)[\s#]*$/.exec(line);
    if (h) {
      const name = headingOf(h[2].replace(/[*_`"':.]/g, "")), known = HEADINGS[name], near = !known && Object.keys(HEADINGS).find((k) => isNear(name, k) || isNear(name, fold(HEADINGS[k])));
      if (known && headingOf(/^##\s+(.*?)\s*$/.exec(line)?.[1] ?? "") !== name) out.push(`"${t}" does not count as a heading. Write it like this: "## ${known}".`);
      if (near) out.push(`2mem does not know the heading "${t}". Do you mean "## ${HEADINGS[near]}"? Then write that. Is it a heading of your own? Then give it a name that looks less like it.`);
      if (known || near || /^##\s/.test(line)) here = known ? name : "";
      continue;
    }
    if (!t || !HEADINGS[here]) continue;
    const under = `Under "## ${HEADINGS[here]}", "${t}"`, dash = /^[-*+]\s/.test(t), bare = t.replace(/^(?:[-*+•‣·▪◦●–—>\s]+|\d+[.)]\s+)+/, "");
    if (here === "areas") {
      const area = areaOfLine(line), words = wordsOf(bare);
      if (!area && words.length === 1 && shortWord(words[0])) out.push(`${under} does nothing on a line of its own. Write it after the name of the area, on the same line, like this: "- health (confidential)".`);
      else if (area ? !area.confidential && looksClosed(bare) : looksLikeArea(bare) && !/^(?: {2,}|\t)/.test(line)) {
        const right = looksClosed(bare) ? closedLine(bare) : `- ${bare}`;
        out.push(area ? `${under} does not make this area confidential. If it should be, write: "${right}". If not, leave that word out.`
          : `${under} does not count, because an area begins with a dash and a space. Write it like this: "${right}". If it is only a note, write it without the colon.`);
      }
      continue;
    }
    const plain = here === "ledger" ? bare.replace(/^(?:objects|ledger)\W+/i, "") : bare, means = settingOf(here, plain);
    const counts = dash ? settingOf(here, t.replace(/^[-*+]\s+/, "")) : here === "regular check" && !/^[•–—>]/.test(t);
    if (!counts && means?.whole) out.push(`${under} does not count. Write it like this: "- ${plain}".`);
    else if (!counts && dash && ["ledger", "regular check"].includes(here) && looksLikeArea(bare)) out.push(`${under} does nothing there. An area belongs under "## Areas". If it is only a note, leave out the dash.`);
  }
  // The same thing said twice, with different answers.
  const both = (under, lines) => out.push(`Under "## ${HEADINGS[under]}" there is ${[...new Set(lines)].map((l) => `"${l}"`).join(" and ")}. Keep one.`);
  for (const [, same] of Map.groupBy(said.filter((x) => x.dash || x.whole), (x) => `${x.here} ${x.key}`)) if (new Set(same.map((x) => x.value)).size > 1) both(same[0].here, same.map((x) => x.line));
  for (const [name, same] of Map.groupBy(areas, (a) => a.name)) if (new Set(same.map((a) => a.confidential)).size > 1) both("areas", [`- ${name} (confidential)`, `- ${name}`]);
  return out;
}
