// How a save works: read the newest text, apply the change, check it, save it to GitHub in one step,
// then bring the map up to date. Nothing is saved unless every part of it passes.
import { MovedOn, blobSha } from "./github.js";
import * as M from "./map.js";
import { RESEMBLES, closest } from "./meaning.js";
import * as N from "./note.js";
import { moveHead, secret, setMeta, sha256 } from "./store.js";
import { now } from "./time.js";
import { setField } from "./yaml.js";

/** The change is fine, but the owner has to say yes to it first. */
export class NeedsOwner extends Error {
  constructor(title, detail, shas, hint) { super(title); Object.assign(this, { title, detail, shas, hint }); }
}

const TRIES = 3;
const refuse = (text) => { throw new N.Refusal(text); };
const pathOf = (p) => String(p).trim().replace(/^\/+/, "");

/**
 * Run one save. `plan(head)` returns { write: [{ path, text, before, sha }], remove: [{ path, sha }], title, asks, reply }.
 * It is run again on the newer notes when someone else saved in the meantime.
 */
async function save(s, plan, approved) {
  if (s.isPublic) refuse(`Nothing was saved. The documents repository has become public, so anyone can read it. The person should make it private again; their 2mem page explains how: ${s.origin}`);
  for (let attempt = 1; ; attempt++) {
    const { head, left } = await M.catchUp(s);
    if (left) refuse(`2mem is still reading ${left} changed document${left > 1 ? "s" : ""} from GitHub. Nothing was saved. Try again in a minute.`);
    const p = await plan(head);
    const write = p.write.filter((w) => w.text !== w.before);
    if (!write.length && !p.remove.length) return p.reply(null);

    const shas = Object.fromEntries([...p.write, ...p.remove].filter((w) => w.sha).map((w) => [w.path, w.sha]));
    if (p.asks.length) {
      if (!approved) throw new NeedsOwner(p.asks.map((a) => a.title).join("; "), p.asks.map((a) => a.detail).join("\n\n"), shas, p.asks.find((a) => a.hint)?.hint);
      // A yes covers the exact notes the owner was shown, not a later version of them.
      for (const [path, sha] of Object.entries(shas)) if (approved[path] !== sha) refuse("A document changed after you were asked. Nothing was changed. Ask the AI to try again.");
    }
    let commit;
    try {
      commit = await s.gh.commit({
        head, title: p.title.slice(0, 400), detail: [p.detail, `AI: ${s.app.name}`].filter(Boolean).join("\n\n"),
        write, remove: p.remove.map((r) => r.path),
      });
    } catch (e) {
      if (e instanceof MovedOn) {
        if (attempt < TRIES) continue;
        refuse("The documents are being changed by someone else right now. Nothing was saved. Try again in a minute.");
      }
      throw e;
    }
    // After a rename that touched very many notes, the next requests bring the map up to date in steps.
    if (write.length <= 20 && write.reduce((n, w) => n + w.text.length, 0) <= 250_000 + N.MAX_NEW_TEXT || !p.renamed) await mapSaved(s, head, commit, write, p.remove);
    return p.reply(commit);
  }
}

async function mapSaved(s, head, commit, write, remove) {
  try {
    const work = [moveHead(s.db, head, commit), ...remove.flatMap((r) => M.forget(s.db, r.path)), ...M.toLearn(s, write.length)];
    for (const w of write) {
      const sha = await blobSha(w.text);
      if (w.path === N.SETTINGS_PATH) {
        s.areas = N.keepClosed(s.areas, N.parseSettings(w.text).areas);
        work.push(setMeta(s.db, "areas", s.areas), setMeta(s.db, "settings_sha", sha));
      } else {
        const note = N.parse(w.path, w.text);
        work.push(...M.record(s.db, note, sha, { updated: w.linkOnly ? null : N.momentOf(note.fields.changed) ?? now(), old: w.mapped ? N.parse(w.path, w.before) : null }));
      }
    }
    await s.db.batch(work);
    s.meta.head = commit;
  } catch (e) {
    // The notes are safe on GitHub. The next request sees the difference and catches up.
    console.warn("map not updated after a save", String(e?.message ?? e));
  }
}

/** Checks that need to know about other notes. `also` lists the notes in the same save. */
async function crossCheck(s, note, also, { before, allowTags }) {
  const out = { errors: [], warnings: [] };
  const f = note.fields, was = before?.fields ?? {};
  const names = [f.title, ...N.aliasesOf(f)].filter((n) => typeof n === "string" && n.trim());
  const old = new Set([was.title, ...N.aliasesOf(was)].filter((n) => typeof n === "string").map(N.fold));
  const oldTags = new Set(N.tagsOf(was));
  const fresh = [...new Set(N.tagsOf(f))].filter((t) => !oldTags.has(t));
  const keys = names.map(N.fold);
  const links = [...new Set([...N.relatesOf(f).map((r) => r.path), ...N.bodyLinks(note.path, note.body).filter(Boolean)])];
  const oldLinks = new Set([...N.relatesOf(was).map((r) => r.path), ...(before ? N.bodyLinks(note.path, before.body) : [])]);
  const j = JSON.stringify;
  const [taken, there, known] = (await s.db.batch([
    s.db.prepare(`SELECT n.key, d.path, d.title, ${M.visible(s)} AS shown FROM names n JOIN documents d ON d.path = n.path
      WHERE n.key IN (SELECT value FROM json_each(?)) AND n.path <> ?`).bind(j(keys), note.path),
    s.db.prepare("SELECT path FROM documents WHERE path IN (SELECT value FROM json_each(?))").bind(j(links)),
    fresh.length ? s.db.prepare("SELECT DISTINCT tag FROM tags") : s.db.prepare("SELECT 1 WHERE 0"),
  ])).map((r) => r.results);

  const others = new Map(taken.map((t) => [t.key, t.shown ? `"${t.title}" (/${t.path})` : "another document"]));
  for (const a of also) if (a.path !== note.path) for (const n of [a.fields.title, ...N.aliasesOf(a.fields)]) others.set(N.fold(n), `"${a.fields.title}" in this save`);
  for (const n of names) {
    if (others.has(N.fold(n)) && !old.has(N.fold(n))) out.errors.push(`The name "${n}" is already used by ${others.get(N.fold(n))}. Add to that document, or choose a different name.`);
  }
  const exists = new Set([...there.map((r) => r.path), ...also.map((a) => a.path)]);
  for (const r of N.relatesOf(f)) if (!exists.has(r.path) && !oldLinks.has(r.path)) out.errors.push(`relates_to points at /${r.path}, which does not exist.`);
  for (const l of N.bodyLinks(note.path, note.body)) if (l && !exists.has(l) && !oldLinks.has(l) && l !== note.path) out.warnings.push(`The text links to /${l}, which does not exist yet.`);

  const tags = known.map((r) => r.tag);
  for (const t of fresh) {
    if (tags.includes(t)) continue;
    const near = allowTags ? null : N.similarTag(t, tags);
    if (near) out.errors.push(`The tag "${t}" is nearly the same as the existing tag "${near}". Use "${near}", or send allow_new_tags: true if it really means something else.`);
  }
  return out;
}

function report(errors) {
  if (errors.length) refuse(`Nothing was saved. Fix ${errors.length > 1 ? "these" : "this"} and try again:\n${errors.map((e) => `- ${e}`).join("\n")}`);
}

const trimReason = (r) => String(r ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
const confidentialNow = (s, f) => N.isConfidential(f) || s.areas.some((a) => a.confidential && a.name === N.areaOf(f));

export async function createNotes(s, args, approved) {
  const list = args.docs ?? args.notes;
  if (!Array.isArray(list) || !list.length) refuse('"docs" needs at least one document.');
  if (list.length > 10) refuse("Create at most 10 documents in one save.");
  const total = list.reduce((n, x) => n + String(x?.body ?? "").length, 0);
  if (total > N.MAX_NEW_TEXT) refuse(`That is ${total} characters of new text. Send at most ${N.MAX_NEW_TEXT} in one save, then add the rest with update_doc and "append".`);

  const ids = list.map(() => N.newId());
  return save(s, async (head) => {
    const made = list.map((x, i) => {
      if (!x || typeof x !== "object" || typeof x.title !== "string" || !x.title.trim()) refuse(`Document ${i + 1} needs a title.`);
      const { type, body, relates_to: rel, ...rest } = x;
      const odd = Object.keys(rest).filter((k) => !N.CREATABLE.has(k));
      if (odd.length) refuse(`Document ${i + 1}: ${odd.map((k) => `"${k}"`).join(", ")} cannot be set on a new document.`);
      if (!Object.hasOwn(N.TYPES, type ?? "")) refuse(`Document ${i + 1}: "type" must be one of: ${Object.keys(N.TYPES).join(", ")}.`);
      if (typeof body !== "string") refuse(`Document ${i + 1}: "body" must be the text of the document.`);
      const title = N.cleanTitle(x.title);
      if (!title || title.length > N.MAX_TITLE) refuse(`Document ${i + 1}: the title must have 1 to ${N.MAX_TITLE} characters.`);
      if (rel !== undefined && !Array.isArray(rel)) refuse(`Document ${i + 1}: "relates_to" must be a list.`);
      const path = `${N.folderOf(type)}/${N.slug(title)}.md`;
      const relates = (rel ?? []).map((r) => (r && typeof r === "object" && r.path ? { ...r, path: `/${pathOf(r.path)}` } : r));
      const text = N.compose({ ...rest, title, type, id: ids[i], status: x.status ?? (type === "original" ? "stable" : "draft"), relates_to: relates, body });
      return { path, text, body };
    });
    if (new Set(made.map((m) => m.path)).size < made.length) refuse("Two of these documents would get the same file name. Give them clearly different titles.");

    const notes = made.map((m) => N.parse(m.path, m.text));
    const errors = [], warnings = [];
    for (const note of notes) {
      const label = notes.length > 1 ? `${note.fields.title}: ` : "";
      errors.push(...N.problems(note, s.areas).map((p) => label + p.text));
      if (!note.body.trim()) errors.push(`${label}the document has no text`);
      const c = await crossCheck(s, note, notes, { allowTags: args.allow_new_tags === true });
      errors.push(...c.errors.map((e) => label + e)); warnings.push(...c.warnings);
    }
    const there = await s.gh.files(head, made.map((m) => m.path));
    const same = there.filter((t, i) => {
      const was = t && N.parse(made[i].path, t.text), now = notes[i];
      return was && was.body === now.body && was.fields.title === now.fields.title && was.fields.description === now.fields.description;
    });
    if (same.length === made.length) {
      return { write: [], remove: [], asks: [], reply: () => `Already saved, nothing to do: ${made.map((m) => `/${m.path}`).join(", ")}` };
    }
    there.forEach((t, i) => { if (t && !errors.length) errors.push(`A document already exists at /${made[i].path}. Read it and add to it, or choose a different title.`); });
    report(errors);

    return {
      write: made, remove: [], asks: [],
      title: made.length === 1 ? `Create ${made[0].path}` : `Create ${made.length} documents`,
      detail: trimReason(args.reason),
      reply: async () => {
        // The setup page waits for the first note an AI saves, to say that everything works.
        if (!s.meta.first) await setMeta(s.db, "first", { path: made[0].path, title: notes[0].fields.title }).run();
        return [`Saved ${made.length} new document${made.length > 1 ? "s" : ""}:`,
          ...made.map((m, i) => `- [${notes[i].fields.title}](/${m.path})${confidentialNow(s, notes[i].fields) ? " [confidential]" : ""}`),
          ...(await advice(s, notes, made.map((m) => m.body), warnings, { fresh: true }))].join("\n");
      },
    };
  }, approved);
}

/** Things worth doing next. Nothing here is ever done automatically. */
async function advice(s, notes, texts, warnings, { fresh = false } = {}) {
  const out = warnings.map((w) => `Note: ${w}`);
  // "Garden plan (/concept/garden-plan.md)" reads like a link but is none, so nothing connects the two.
  const bare = new Set(texts.flatMap((t) => [...t.replace(/`[^`]*`/g, "").matchAll(/(?<!\])\((\/[^\s()]+\.md)\)/g)].map((m) => m[1])));
  if (bare.size) out.push(`Note: named in the text but not linked: ${[...bare].slice(0, 5).join(", ")}. Write a link as [Title](/path.md).`);
  for (const [i, note] of notes.entries()) {
    const skip = new Set([note.path, ...notes.map((n) => n.path), ...N.relatesOf(note.fields).map((r) => r.path), ...N.bodyLinks(note.path, note.body).filter(Boolean)]);
    for (const m of await M.mentions(s, texts[i] ?? "", skip)) {
      out.push(`Possible link: "${note.fields.title}" mentions [${m.title}](/${m.path}). Add it to relates_to if it really belongs.`);
      skip.add(m.path);
    }
    // Looking for notes about the same thing costs a call to the model, so only for a few new notes.
    if (fresh && notes.length <= 3) {
      const { found: alike } = await closest(s, { query: `${note.fields.title}. ${note.fields.description}` }, { limit: 6, floor: RESEMBLES });
      for (const d of alike.filter((x) => !skip.has(x.path) && x.status !== "deprecated").slice(0, 2)) {
        out.push(`Possible link: "${note.fields.title}" resembles [${d.title}](/${d.path}). If they are about the same thing, keep one; if they belong together, link them.`);
      }
    }
    if (note.body.length > N.MAX_NEW_TEXT && note.body.length > N.MAX_NOTE / 2) out.push(`"${note.fields.title}" is very long. Splitting it into linked documents will make it easier to use.`);
  }
  return out;
}

const LOCKED = "This document is locked, so every change to it needs the person's yes. If they want it open for changes again, they can ask you to unlock it: set the field locked to false. That needs their yes too.";

export async function updateNotes(s, args, approved) {
  const list = args.changes;
  if (!Array.isArray(list) || !list.length) refuse('"changes" needs at least one document to change.');
  if (list.length > 10) refuse("Change at most 10 documents in one save.");
  for (const c of list) if (c && typeof c === "object" && c.doc === undefined) c.doc = c.note;
  for (const c of list) if (!c?.doc || !Array.isArray(c.edits) || !c.edits.length) refuse('Each change needs "doc" and at least one edit in "edits".');
  if (list.flatMap((c) => c.edits).filter((e) => e?.op === "rename").length > 1) refuse("Rename one document in each save.");

  return save(s, async (head) => {
    const targets = [];
    for (const c of list) {
      const restore = c.edits.find((e) => e?.op === "restore");
      if (pathOf(c.doc) === N.SETTINGS_PATH) targets.push(N.SETTINGS_PATH);
      else targets.push(await findOne(s, c.doc, restore));
    }
    if (new Set(targets).size < targets.length) refuse("The same document is listed twice. Put all its edits together.");
    const files = await s.gh.files(head, targets);

    const errors = [], warnings = [], asks = [], shown = [], done = [];
    const write = [], notes = [], texts = [], remove = [];
    let move = null;
    for (const [i, c] of list.entries()) {
      const path = targets[i], file = files[i];
      const name = `/${path}`;
      if (!file && !c.edits.every((e) => e.op === "restore")) refuse(`${name} no longer exists.`);
      const before = file ? file.text.replace(/\r\n/g, "\n") : "";
      const r = await N.applyEdits(before, c.edits, { version: file?.sha, older: (v) => olderText(s, path, v) });
      let { text } = r;
      shown.push(`${name}\n${r.shown.join("\n")}`);
      done.push(r.already);
      if (path === N.SETTINGS_PATH) {
        if (r.renamed !== null) refuse("The settings cannot be renamed.");
        if (text !== before) {
          const now = N.parseSettings(text).areas;
          if (!now.length) errors.push('The settings need at least one area under "## Areas", for example "- home: house and household".');
          const opened = s.areas.filter((a) => a.confidential && now.some((n) => n.name === a.name && !n.confidential)).map((a) => a.name);
          const left = s.areas.filter((a) => a.confidential && !a.gone && !now.some((n) => n.name === a.name)).map((a) => a.name);
          asks.push({ title: "Change your 2mem settings", detail: [
            `Your areas would become: ${now.map((a) => a.name + (a.confidential ? " (confidential)" : "")).join(", ")}`,
            opened.length && `No longer confidential: ${opened.join(", ")}. Every connected AI would be able to find and read those documents.`,
            left.length && `No longer an area: ${left.join(", ")}. Documents still in it stay confidential until they get another area.`,
            r.shown.join("\n")].filter(Boolean).join("\n\n") });
        }
        write.push({ path, text, before, sha: file?.sha });
        continue;
      }
      const old = N.parse(path, before);
      let note = N.parse(path, text);
      // A note the owner wrote on github.com may have no id yet; it gets one with its first save.
      if (note.header !== null && !note.headerError && !note.fields.id && text !== before) {
        text = N.join(`${note.header}\nid: ${N.newId()}`, note.body);
        note = N.parse(path, text);
      }
      // A copied note carries the date of its last change before that. From now on its history here says it.
      if (note.header !== null && note.fields.changed && text !== before) {
        text = N.join(setField(note.header, "changed", null), note.body);
        note = N.parse(path, text);
      }
      if (text.length > N.MAX_NOTE) errors.push(`${name} would be ${text.length} characters, more than 2mem can look after. Split it into linked documents.`);
      const knownProblems = new Set(file ? N.problems(old, s.areas).map((p) => p.code) : []);
      for (const p of N.problems(note, s.areas)) (knownProblems.has(p.code) ? warnings : errors).push(`${name}: ${p.text}`);
      notes.push(note); texts.push(c.edits.map((e) => e.with ?? e.text ?? "").join("\n"));
      write.push({ path, text, before, sha: file?.sha, mapped: !!file });
      if (r.renamed !== null) {
        const to = `${path.slice(0, path.lastIndexOf("/") + 1)}${N.slug(r.renamed)}.md`;
        if (to !== path) move = { from: path, to, name: to.slice(to.lastIndexOf("/") + 1), sha: file.sha };
      }

      if (file && text !== before) {
        const title = old.fields.title ?? path;
        const cut = N.isLargeCut(before, text) && `${name} would go from ${old.body.trim().length} to ${note.body.trim().length} characters.`;
        // A header that cannot be read must not open a note that says it is locked.
        if (N.isLocked(old.fields) || (old.headerError && /^\s*locked:/im.test(old.header ?? ""))) {
          const opens = !N.isLocked(note.fields);
          asks.push({ title: `${opens ? "Unlock" : "Change the locked document"} "${title}"`, hint: opens ? null : LOCKED,
            detail: [opens ? `After this, ${name} can be changed without asking you.` : `${name} is locked, so it only changes with your yes. It stays locked afterwards.`, cut, r.shown.join("\n")].filter(Boolean).join("\n\n") });
        } else if (path.startsWith("_originals/") && note.body !== old.body) {
          asks.push({ title: `Change the original "${title}"`, detail: `Originals are kept word for word. This would change ${name}:\n\n${r.shown.join("\n")}` });
        } else if (cut) {
          asks.push({ title: `Remove a large part of "${title}"`, detail: `${cut}\n\n${r.shown.join("\n")}` });
        }
        if (confidentialNow(s, old.fields) && !confidentialNow(s, note.fields)) {
          asks.push({ title: `Make "${title}" no longer confidential`, detail: `Every connected AI would be able to find and read ${name}.` });
        }
        const moved = Math.abs(note.body.length - old.body.length) > Math.max(1500, old.body.length * 0.2);
        if (moved && note.fields.description === old.fields.description) warnings.push(`${name}: the text changed a lot. Check that its description still says what the document says.`);
      }
    }
    const befores = new Map(write.map((w) => [w.path, w.before]));
    const linked = move ? await moveNote(s, head, move, { write, notes, remove, errors, warnings }) : null;
    for (const note of notes) {
      const was = move?.to === note.path ? move.from : note.path, before = befores.get(was);
      const c = await crossCheck(s, note, notes, { before: before ? N.parse(was, before) : null, allowTags: args.allow_new_tags === true });
      errors.push(...c.errors.map((e) => `/${note.path}: ${e}`)); warnings.push(...c.warnings);
    }
    report(errors);
    return {
      write, remove, asks, renamed: !!move,
      // The history of a renamed note is followed through this exact title.
      title: move ? renameTitle(move.from, move.to) : targets.length === 1 ? `Update ${targets[0]}` : `Update ${targets.length} documents`,
      detail: trimReason(args.reason),
      reply: async (commit) => {
        if (!commit) return `Nothing changed: ${done.every(Boolean) ? "the documents already say this" : "the result is the same as before"}.\n\n${shown.join("\n\n")}`;
        const undo = move ? "Saved. To undo the rename, rename it back." : `Saved. To undo, restore version ${head.slice(0, 10)}.`;
        return [undo, ...(move ? ["", `/${move.from} is now /${move.to}. The old title still finds it.`, linked] : []), "", shown.join("\n\n"), "",
          ...(await advice(s, notes, texts, warnings))].join("\n").trim();
      },
    };
  }, approved);
}

const MAX_LINKED = 100, MAX_LINKED_TEXT = 1_500_000;
const renameTitle = (from, to) => `Rename ${from} to ${to}`;

/** Give a note its new file name, and point every link in other notes at it, all in the same save. */
async function moveNote(s, head, move, { write, notes, remove, errors, warnings }) {
  const { from, to, name } = move;
  const [there] = await s.gh.files(head, [to]);
  if (there) errors.push(`Another document already has the file name /${to}. Choose a clearly different title.`);

  const relink = (path, text) => {
    const original = path.startsWith("_originals/");
    if (original && N.bodyLinks(path, N.parse(path, text).body).includes(from)) move.kept = [...(move.kept ?? []), path];
    return N.relink(path, text, from, name, { headerOnly: original });
  };
  for (const [i, w] of write.entries()) {
    if (w.path === N.SETTINGS_PATH) continue;
    w.text = relink(w.path, w.text);
    if (w.path === from) Object.assign(write[i], { path: to, before: null, sha: undefined, mapped: false });
  }
  for (const [i, n] of notes.entries()) {
    const path = n.path === from ? to : n.path;
    notes[i] = N.parse(path, write.find((w) => w.path === path).text);
  }
  remove.push({ path: from, sha: move.sha });

  const here = new Set([from, ...write.map((w) => w.path)]);
  const others = (await M.linkedFrom(s, from)).filter((o) => !here.has(o.path));
  if (others.length > MAX_LINKED || others.reduce((n, o) => n + o.size, 0) > MAX_LINKED_TEXT) {
    refuse("Nothing was saved. Too many documents link to this one to change them all in one save. Keep the title, and add the new name to its aliases instead.");
  }
  const files = await s.gh.files(head, others.map((o) => o.path));
  const changed = [];
  files.forEach((file, i) => {
    if (!file) return;
    const text = relink(file.path, file.text);
    if (text === file.text) return;
    write.push({ path: file.path, text, before: file.text, sha: file.sha, mapped: true, linkOnly: true });
    changed.push(others[i]);
  });
  const seen = new Set([...notes.map((n) => n.path), ...others.filter((o) => o.shown).map((o) => o.path)]);
  for (const p of move.kept ?? []) if (seen.has(p === from ? to : p)) warnings.push(`The text of the original /${p} still links to the old file name, because originals are kept word for word.`);
  const shown = changed.filter((o) => o.shown);
  return [shown.length ? `Links updated in: ${shown.slice(0, 20).map((o) => o.title).join(", ")}${shown.length > 20 ? ` and ${shown.length - 20} more` : ""}.` : "No other document you can see needed a link changed.",
    // Only an AI that may ask for confidential notes is told about them.
    s.app.confidential && shown.length < changed.length ? "Links in confidential documents were updated too." : ""].filter(Boolean).join(" ");
}

const RENAMED = /^Rename (\S.*?\.md) to (\S.*\.md)$/;
const renameOf = (h) => RENAMED.exec(h?.message.split("\n")[0] ?? "");

/** A note's history, following it back through earlier file names. */
export async function historyOf(s, path, limit = 20) {
  const out = [];
  let from;
  for (let hop = 0; hop < 6 && out.length < limit; hop++) {
    const past = await s.gh.history(path, limit, from);
    const at = past.findIndex((h) => renameOf(h)?.[2] === path);
    const own = (at < 0 ? past : past.slice(0, at + 1)).slice(from ? 1 : 0);
    out.push(...own.map((h) => ({ ...h, path })));
    if (at < 0) break;
    from = past[at].version; path = renameOf(past[at])[1];
  }
  return out.slice(0, limit);
}

/** Where a note went, for someone who still uses its old path. */
async function movedTo(s, path) {
  for (let hop = 0; hop < 5; hop++) {
    const to = renameOf((await s.gh.history(path, 1))[0]);
    if (to?.[1] !== path) return null;
    [, , path] = to;
    const hit = (await M.lookup(s, path)).find((h) => h.path === path);
    if (hit) return hit;
  }
  return null;
}

/** Turn what the AI called a note into one path, or explain why not. */
export async function findOne(s, ref, missingIsFine = false) {
  let hits = await M.lookup(s, ref);
  if (!hits.length && N.isNotePath(pathOf(ref))) hits = [await movedTo(s, pathOf(ref))].filter(Boolean);
  const seen = hits.filter((h) => h.shown);
  if (seen.length === 1) return seen[0].path;
  if (seen.length > 1) refuse(`More than one document is called "${ref}": ${seen.map((h) => `/${h.path}`).join(", ")}. Use the path.`);
  if (hits.length) throw new Hidden();
  if (missingIsFine && N.isNotePath(pathOf(ref))) return pathOf(ref);
  refuse(`There is no document called "${ref}". Use find_docs to look for it.`);
}

/** The note exists but is confidential and not open for this AI. */
export class Hidden extends Error {}

/** The text of a note at an earlier version, or just before it was deleted. */
export async function olderText(s, path, version) {
  if (!/^[0-9a-f]{7,40}$/i.test(version)) refuse('"version" is a code like "3f2a91c0de", shown in the document\'s history.');
  let [file] = await s.gh.files(version, [path]);
  if (!file) [file] = await s.gh.files(`${version}^`, [path]);
  if (!file) {
    // Before a rename the note had another file name.
    const names = [...new Set((await historyOf(s, path, 100)).map((h) => h.path))].filter((p) => p !== path);
    file = names.length ? (await s.gh.files(version, names)).find(Boolean) : null;
  }
  if (!file) refuse(`/${path} did not exist at version ${version}. Ask for the document's history to see its versions.`);
  if (!s.open && confidentialNow(s, N.parse(path, file.text).fields)) throw new Hidden();
  return file.text;
}

export async function deleteNote(s, args, approved) {
  const ref = args.doc ?? args.note;
  if (!ref) refuse('"doc" is missing.');
  return save(s, async (head) => {
    const path = await findOne(s, ref);
    const [file] = await s.gh.files(head, [path]);
    if (!file) refuse(`/${path} no longer exists.`);
    const note = N.parse(path, file.text);
    const { back } = await M.connections(s, path);
    const title = note.fields.title ?? path;
    return {
      write: [], remove: [{ path, sha: file.sha }],
      asks: [{
        title: `Delete "${title}"`,
        detail: [`/${path}, ${note.body.trim().length} characters.`, ...(N.isLocked(note.fields) ? ["This document is locked."] : []),
          back.length ? `${back.length} other document${back.length > 1 ? "s link" : " links"} to it: ${back.slice(0, 10).map((b) => b.title).join(", ")}.` : "No other document links to it.",
          "It stays in the history, so it can be brought back later."].join("\n"),
      }],
      title: `Delete ${path}`, detail: trimReason(args.reason),
      reply: () => `Deleted "${title}" (/${path}). To bring it back, ask the AI to restore version ${head.slice(0, 10)} of /${path}.`,
    };
  }, approved);
}

// The old names stay for approvals that were waiting when 2mem was updated to 1.1.1.
const RUN = { create_doc: createNotes, update_doc: updateNotes, delete_doc: deleteNote, create_note: createNotes, update_note: updateNotes, delete_note: deleteNote };
const ASK_LIFE = 24 * 3600;
const nowS = () => Math.floor(Date.now() / 1000);

export const SAID_NO = "The person said no. Nothing was changed.";
/** An answer is told once. After that the same call counts as a new one, or a second delete would look done when it is not. */
export const told = (s, id) => s.db.prepare("UPDATE asks SET print = print || ' told' WHERE id = ?").bind(id).run();

/** Run a change; when it needs the owner's yes, keep it and return the question instead. */
export async function runChange(s, tool, args) {
  const print = await sha256(JSON.stringify([s.app.id, tool, args]));
  // The same call again, after the owner answered, is how an AI learns what came of it.
  const last = await s.db.prepare("SELECT id, state, result FROM asks WHERE print = ? AND state IN ('done', 'declined', 'failed') AND created > ? ORDER BY state = 'done' DESC, created DESC LIMIT 1")
    .bind(print, nowS() - ASK_LIFE).first();
  if (last) {
    await told(s, last.id);
    if (last.state === "failed") refuse(last.result);
    return last.state === "done" ? { text: `The person said yes and it is done.\n\n${last.result}` } : { error: true, text: SAID_NO };
  }
  try { return { text: await RUN[tool](s, args) }; } catch (e) {
    if (!(e instanceof NeedsOwner)) throw e;
    return { ask: { ...(await keepAsk(s, { kind: tool, print, title: e.title, detail: e.detail, args, shas: e.shas })), hint: e.hint } };
  }
}

export async function keepAsk(s, { kind, print, title, detail, args = {}, shas = {} }) {
  const open = await s.db.prepare("SELECT id, title FROM asks WHERE print = ? AND state = 'waiting' AND shas = ? AND created > ?")
    .bind(print, JSON.stringify(shas), nowS() - ASK_LIFE).first();
  if (open) return open;
  const ask = { id: secret(16), title };
  await s.db.prepare("INSERT INTO asks (id, app, kind, print, title, detail, args, shas, state, result, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'waiting', '', ?)")
    .bind(ask.id, s.app.id, kind, print, title, detail, JSON.stringify(args), JSON.stringify(shas), nowS()).run();
  return ask;
}

/** The owner answered on their own page. Only that page calls this. */
export async function answerAsk(s, id, yes) {
  const ask = await s.db.prepare("SELECT * FROM asks WHERE id = ?").bind(id).first();
  if (!ask || ask.created < nowS() - ASK_LIFE) return { state: "gone", text: "This question is no longer open. Ask the AI to try again." };
  if (ask.state !== "waiting") return { state: ask.state, text: ask.result };
  const claim = await s.db.prepare("UPDATE asks SET state = ? WHERE id = ? AND state = 'waiting'").bind(yes ? "working" : "declined", id).run();
  if (!claim.meta.changes) return { state: "working", text: "This is already being handled." };
  const finish = async (state, text) => {
    await s.db.prepare("UPDATE asks SET state = ?, result = ? WHERE id = ?").bind(state, text, id).run();
    return { state, text };
  };
  if (!yes) return finish("declined", "You said no. Nothing was changed.");
  if (ask.kind === "open") {
    const { meta } = await s.db.prepare("UPDATE apps SET open_until = ? WHERE id = ? AND confidential = 1").bind(nowS() + 3600, ask.app).run();
    return meta.changes ? finish("done", "Your confidential documents are open to this AI for one hour.") : finish("failed", "This AI is not allowed to read confidential documents.");
  }
  try {
    return await finish("done", await RUN[ask.kind](s, JSON.parse(ask.args), JSON.parse(ask.shas)));
  } catch (e) {
    const known = e instanceof N.Refusal || e instanceof Hidden || e.name === "GitHubError" || e.status;
    if (!known) console.error("approved change failed", e?.stack ?? e);
    return finish("failed", e instanceof N.Refusal ? e.message : "It did not work and nothing was changed. Ask the AI to try again.");
  }
}
