// Putting small related documents together, and splitting a long one. Only after the owner's yes on their own page, and each
// in one save. No sentence is lost: what is moved is moved whole, and the documents that go away stay in the history.
import { linkedFrom } from "./map.js";
import * as N from "./note.js";
import { MAX_LINKED, MAX_LINKED_TEXT, save } from "./save.js";
import { setField } from "./yaml.js";

const refuse = (text, kind) => { throw Object.assign(new N.Refusal(text), { kind }); };
const nameOf = (path) => path.slice(path.lastIndexOf("/") + 1);
const titleOf = (n) => n.fields.title ?? nameOf(n.path);
const list = (v) => (Array.isArray(v) ? v : v ? [v] : []);
const unique = (values, key = N.fold) => [...new Map(values.map((v) => [key(v), v])).values()];
const parts = (path, body) => N.sections(body).map((p, i) => ({ ...p, at: i }));

/** Headings one step lower, so that the sections of a document stay under its title. Code stays as it is. */
const lower = (body) => N.sections(body).map((p) => (p.level && p.level < 6 ? `#${p.text}` : p.text)).join("");

/** The text of a document that goes into another one: its title as a heading, what it says about itself, and all of its text. */
function asSection(n) {
  const [first, ...rest] = N.sections(n.body.trim()), title = titleOf(n), about = n.fields.description?.trim() ?? "";
  // A text that begins with its own title would say it twice.
  const same = first.level > 0 && N.fold(first.heading) === N.fold(title);
  const text = same ? first.text.slice(first.text.indexOf("\n") < 0 ? first.text.length : first.text.indexOf("\n") + 1) + rest.map((p) => p.text).join("") : n.body;
  return [`## ${title}`, about && !N.fold(n.body).includes(N.fold(about)) && about, lower(text.trim())].filter(Boolean).join("\n\n");
}

async function readAll(s, head, paths) {
  const files = await s.gh.files(head, paths);
  files.forEach((f, i) => f ?? refuse(`/${paths[i]} no longer exists.`, "gone"));
  return files.map((f) => ({ path: f.path, sha: f.sha, before: f.text.replace(/\r\n/g, "\n"), note: N.parse(f.path, f.text.replace(/\r\n/g, "\n")) }));
}

/** `from`: the documents its text comes from. What was wrong with one of those already does not stop it. */
const check = (s, note, ...from) => {
  const old = new Set(from.flatMap((n) => N.problems(n, s.areas, s.types)).map((p) => p.code));
  const wrong = N.problems(note, s.areas, s.types).filter((p) => !old.has(p.code));
  if (wrong.length) refuse(`"${titleOf(note)}": ${wrong.map((p) => p.text).join("; ")}.`);
};

/** Where a text comes from, which a join would throw away with the header of the documents that go. */
const ORIGIN = ["sources", "creator", "rights", "license", "derived_from", "verified"];
/** Why a document stays out of a join, or null: what it says about where it comes from would be lost, or a draft would become part of a finished text. */
export function keepsApart(n) {
  if (String(n.fields.status ?? "").toLowerCase() === "draft") return `"${titleOf(n)}" is a draft`;
  const has = ORIGIN.filter((k) => [n.fields[k]].flat().some((v) => v !== undefined && v !== null && String(v).trim()));
  return has.length ? `"${titleOf(n)}" says where it comes from (${has.join(", ")}), and that would be lost` : null;
}

const planJoin = (s, { into, docs }) => async (head) => {
  const [main, ...others] = await readAll(s, head, [into, ...docs]);
  const apart = [main, ...others].map((x) => keepsApart(x.note)).filter(Boolean);
  if (apart.length) refuse(`Nothing was changed. These documents are better kept apart: ${apart.join("; ")}.`);
  const gone = new Set(docs), here = new Set([into, ...docs]), name = nameOf(into);
  const point = (path, text) => docs.reduce((t, from) => N.relink(path, t, from, name, { headerOnly: path.startsWith("_originals/") }), text);

  let { header } = main.note;
  const f = main.note.fields, all = [main, ...others].map((x) => x.note);
  const set = (field, value) => { header = setField(header, field, value.length ? value : null); };
  set("aliases", unique(all.flatMap((n) => [...(n === main.note ? [] : [titleOf(n)]), ...N.aliasesOf(n.fields)])).filter((a) => N.fold(a) !== N.fold(titleOf(main.note))));
  set("tags", unique(all.flatMap((n) => N.tagsOf(n.fields))));
  set("relates_to", unique(all.flatMap((n) => list(n.fields.relates_to)).filter((r) => !here.has(String(r?.path ?? r).replace(/^\/+/, ""))), (r) => String(r?.path ?? r).replace(/^\/+/, "")));
  header = setField(header, "description", `${String(f.description ?? "").trim().replace(/[.\s]*$/, ".")} Also about: ${others.map((o) => titleOf(o.note)).join("; ")}.`.trim());
  const text = point(into, N.join(header, `${main.note.body.trimEnd()}\n\n${others.map((o) => asSection(o.note)).join("\n\n")}\n`)), note = N.parse(into, text);
  check(s, note, ...all);

  // Every other document that points at one of them points at the joined one afterwards.
  const from = new Map((await Promise.all(docs.map((d) => linkedFrom(s, d)))).flat().filter((d) => !here.has(d.path)).map((d) => [d.path, d]));
  if (from.size > MAX_LINKED || [...from.values()].reduce((n, d) => n + d.size, 0) > MAX_LINKED_TEXT) refuse("Too many documents link to these to change them all in one save.");
  const linking = (await s.gh.files(head, [...from.keys()])).filter(Boolean).map((file) => {
    const before = file.text.replace(/\r\n/g, "\n"), now = N.parse(file.path, point(file.path, before)), said = list(now.fields.relates_to);
    // Two links that lead to the same document now: the first one stays.
    const once = unique(said, (r) => String(r?.path ?? r).replace(/^\/+/, ""));
    return { path: file.path, before, sha: file.sha, mapped: true, linkOnly: true, text: once.length < said.length ? N.join(setField(now.header, "relates_to", once), now.body) : point(file.path, before) };
  });
  const titles = others.map((o) => titleOf(o.note)), changed = linking.filter((w) => w.text !== w.before).map((w) => from.get(w.path));
  const named = changed.filter((d) => d.shown).slice(0, 10).map((d) => d.title), more = changed.length - named.length;
  const links = changed.length ? ` Links in these documents lead to it now: ${[named.join(", "), more && `${more} ${named.length ? "more" : "that are not named here"}`].filter(Boolean).join(" and ")}.` : "";
  return {
    write: [{ path: into, text, before: main.before, sha: main.sha, mapped: true, note, old: main.note, added: "" }, ...linking],
    remove: others.map((o) => ({ path: o.path, sha: o.sha, note: o.note, into })),
    asks: [{ title: `Put ${docs.length + 1} documents together in "${titleOf(main.note)}"`, detail: titles.join(", ") }],
    title: `Put ${docs.length} documents into ${into}`, detail: `Now in it: ${[...gone].map((p) => `/${p}`).join(", ")}`,
    reply: () => `Done. /${into} now also holds: ${titles.join(", ")}. Their old titles still find it.${links} To undo this, ask your AI to restore version ${head.slice(0, 10)} of /${into} and of ${docs.map((d) => `/${d}`).join(", ")}, all in one save.${links && ` The links in the other documents still lead to /${into} after that.`}`,
  };
};
/** `into` takes in the text of `docs`. They are of one type, so they share a folder and their links stay right. */
export const joinDocs = (s, args, approved) => save(s, planJoin(s, args), approved);

const LEAST = 2000; // characters; a shorter section stays where it is
/** The sections of a long document that can stand alone: those of the highest level that has at least three long ones. */
export function chapters(body) {
  const all = parts("", body);
  for (let level = 1; level <= 3; level++) {
    const starts = all.filter((p) => p.level === level);
    const found = starts.map((p) => {
      const next = all.find((q) => q.at > p.at && q.level > 0 && q.level <= level)?.at ?? all.length;
      return { heading: p.heading, from: p.at, to: next, text: all.slice(p.at, next).map((q) => q.text).join("") };
    }).filter((c) => c.text.length >= LEAST);
    if (found.length >= 3) return found;
  }
  return [];
}

const planSplit = (s, { doc }) => {
  const ids = Array.from({ length: 40 }, () => N.newId());
  return async (head) => {
    const [main] = await readAll(s, head, [doc]), { note } = main, f = note.fields, type = N.typeOfPath(doc), folder = doc.slice(0, doc.lastIndexOf("/") + 1);
    const cut = chapters(note.body).slice(0, ids.length);
    if (cut.length < 2) refuse("This document has no long sections any more.");
    const used = new Set([doc]), all = parts(doc, note.body), made = cut.map((c, i) => {
      const plain = N.cleanTitle(`${titleOf(note)}: ${c.heading}`).slice(0, N.MAX_TITLE - 4);
      let title = plain;
      for (let n = 2; used.has(`${folder}${N.slug(title)}.md`); n++) title = `${plain} ${n}`;
      const path = `${folder}${N.slug(title)}.md`, line = c.text.indexOf("\n") + 1 || c.text.length;
      used.add(path);
      const text = N.compose({ type, title, id: ids[i], description: `${c.heading}, a part of "${titleOf(note)}".`, status: f.status, area: f.area, confidential: f.confidential, tags: N.tagsOf(f),
        relates_to: [{ path: `/${doc}`, note: "this is a part of it" }], body: c.text.slice(line) });
      return { path, title, text, note: N.parse(path, text), added: "", heading: c.text.slice(0, line).trimEnd() };
    });
    if ((await s.gh.files(head, made.map((m) => m.path))).some(Boolean)) refuse("There are documents already with the names that the parts would get.");
    let body = "", at = 0;
    cut.forEach((c, i) => { body += `${all.slice(at, c.from).map((p) => p.text).join("")}${made[i].heading}\n\nThis part has a document of its own: [${made[i].title}](/${made[i].path}).\n\n`; at = c.to; });
    body = `${(body + all.slice(at).map((p) => p.text).join("")).trimEnd()}\n`;
    const text = N.join(note.header, body), after = N.parse(doc, text);
    check(s, after, note);
    for (const m of made) check(s, m.note, note);
    return {
      write: [{ path: doc, text, before: main.before, sha: main.sha, mapped: true, note: after, old: note, added: "" }, ...made], remove: [],
      asks: [{ title: `Split "${titleOf(note)}" into ${made.length + 1} documents`, detail: made.map((m) => m.title).join("\n") }],
      title: `Split ${doc} into ${made.length + 1} documents`,
      reply: () => `Done. "${titleOf(note)}" now links to its parts: ${made.map((m) => `[${m.title}](/${m.path})`).join(", ")}. To undo this, restore version ${head.slice(0, 10)} of /${doc}, and delete the parts.`,
    };
  };
};
/** Each long section becomes a document of its own. The heading stays, with a link to where its text is now. */
export const splitDoc = (s, args, approved) => save(s, planSplit(s, args), approved);

/** Would this join or split be refused as the documents are now? Then nobody has to be asked about it. */
export async function isRefused(s, kind, args) {
  try { await { join: planJoin, split: planSplit }[kind](s, args)(s.meta.head ?? await s.gh.head()); return false; } catch (e) {
    if (e instanceof N.Refusal) return true;
    throw e;
  }
}
