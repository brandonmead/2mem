// How a save works: read the newest text, apply the change, check it, save it to GitHub in one step,
// then bring the map up to date. Nothing is saved unless every part of it passes.
import { noteSave, saveArrived, saveFailed } from "./check.js";
import { MovedOn, blobSha } from "./github.js";
import { lookLater } from "./hints.js";
import * as M from "./map.js";
import * as N from "./note.js";
import { moveHead, secret, setMeta, sha256 } from "./store.js";
import { localTime, now } from "./time.js";
import { setField } from "./yaml.js";

/** The change is fine, but the owner has to say yes to it first. */
export class NeedsOwner extends Error {
  constructor(title, detail, shas, hint) { super(title); Object.assign(this, { title, detail, shas, hint }); }
}

const TRIES = 3;
const refuse = (text) => { throw new N.Refusal(text); };
/** Nothing is wrong with the change; it only came at the wrong moment. */
const notNow = (text) => { throw Object.assign(new N.Refusal(text), { later: true }); };
const pathOf = (p) => String(p).trim().replace(/^\/+/, "");

/**
 * Run one save. `plan(head)` returns { write: [{ path, text, before, sha }], remove: [{ path, sha }], title, asks, reply }.
 * It is run again on the newer notes when someone else saved in the meantime.
 */
async function save(s, plan, approved) {
  if (s.isPublic) refuse(`Nothing was saved. The documents repository has become public, so anyone can read it. The person should make it private again; their 2mem page explains how: ${s.origin}`);
  for (let attempt = 1; ; attempt++) {
    const { head, left } = await M.catchUp(s);
    if (left) notNow(`2mem is still reading ${left} changed document${left > 1 ? "s" : ""} from GitHub. Nothing was saved. Try again in a minute.`);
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
      const title = p.title.slice(0, 400);
      [commit] = await Promise.all([s.gh.commit({
        head, title, detail: [p.detail, waited(s), `AI: ${s.app.name}`].filter(Boolean).join("\n\n"),
        write, remove: p.remove.map((r) => r.path),
      }), noteSave(s, title, [...write.filter((w) => !w.linkOnly), ...p.remove])]);
    } catch (e) {
      if (e instanceof MovedOn) {
        if (attempt < TRIES) continue;
        notNow("The documents are being changed by someone else right now. Nothing was saved. Try again in a minute.");
      }
      throw e;
    }
    // Whatever goes wrong from here on, the change itself is saved.
    s.committed = p.title;
    // After a rename that touched very many notes, the next requests bring the map up to date in steps.
    if (write.length <= 20 && write.reduce((n, w) => n + w.text.length, 0) <= 250_000 + N.MAX_NEW_TEXT || !p.renamed) await mapSaved(s, head, commit, write, p);
    else await s.db.batch(letGo(s.db, p)).catch((e) => console.warn("removal not written down", String(e?.message ?? e)));
    return p.reply(commit);
  }
}

/** Removed through 2mem, so the next check has nothing to report about it. A new file name takes its possible links along. */
const letGo = (db, { remove, renamed }) => remove.flatMap(({ path }) => [db.prepare("DELETE FROM baseline WHERE path = ?").bind(path),
  ...["src", "dst"].map((end) => (renamed?.from === path ? db.prepare(`UPDATE OR REPLACE possible SET ${end} = ?2 WHERE ${end} = ?1`).bind(path, renamed.to) : db.prepare(`DELETE FROM possible WHERE ${end} = ?`).bind(path)))]);

async function mapSaved(s, head, commit, write, p) {
  try {
    const work = [moveHead(s.db, head, commit), ...saveArrived(s), ...p.remove.flatMap((r) => M.forget(s.db, r.path)), ...letGo(s.db, p), ...M.toLearn(s, write.length),
      ...lookLater(s, write.filter((w) => w.note && !w.linkOnly).map((w) => ({ path: w.path, text: w.added ?? "", fresh: !w.old, skip: !!w.note.fields.copied || confidentialNow(s, w.note.fields) })))];
    for (const w of write) {
      const sha = w.saved = await blobSha(w.text);
      if (w.path === N.SETTINGS_PATH) {
        const now = N.parseSettings(w.text);
        s.areas = N.keepClosed(s.areas, now.areas);
        work.push(setMeta(s.db, "areas", s.areas), setMeta(s.db, "every", now.every || null), setMeta(s.db, "settings_sha", sha));
      } else {
        // Most were parsed for the checks already. Doing it again costs the most for a long note.
        const note = w.note ?? N.parse(w.path, w.text);
        work.push(...M.record(s.db, note, sha, { updated: w.linkOnly ? null : N.momentOf(note.fields.changed) ?? now(), old: w.mapped ? w.old ?? N.parse(w.path, w.before) : null }));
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
async function crossCheck(s, note, also, { before, allowTags, isNew = true }) {
  const out = { errors: [], warnings: [], taken: null };
  const f = note.fields, was = before?.fields ?? {};
  const names = [f.title, ...N.aliasesOf(f)].filter((n) => typeof n === "string" && n.trim());
  const old = new Set([was.title, ...N.aliasesOf(was)].filter((n) => typeof n === "string").map(N.fold));
  const oldTags = new Set(N.tagsOf(was));
  const fresh = [...new Set(N.tagsOf(f))].filter((t) => !oldTags.has(t));
  const keys = names.map(N.fold);
  const links = [...new Set([...N.relatesOf(f).map((r) => r.path), ...N.linksOf(note).filter(Boolean)])];
  // A rename keeps the folder, so the links of the text before it lead to the same places.
  const oldLinks = new Set([...N.relatesOf(was).map((r) => r.path), ...(before ? N.linksOf(before) : [])]);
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
    // A new document with the name of an existing one: what was meant is for the person to say.
    if (n === f.title && isNew) out.taken = taken.find((t) => t.key === N.fold(n)) ?? null;
    if (n === f.title && out.taken) continue;
    if (others.has(N.fold(n)) && !old.has(N.fold(n))) out.errors.push(`The name "${n}" is already used by ${others.get(N.fold(n))}. Add to that document, or choose a different name.`);
  }
  const exists = new Set([...there.map((r) => r.path), ...also.map((a) => a.path)]);
  for (const r of N.relatesOf(f)) if (!exists.has(r.path) && !oldLinks.has(r.path)) out.errors.push(`relates_to points at /${r.path}, which does not exist.`);
  for (const l of N.linksOf(note)) if (l && !exists.has(l) && !oldLinks.has(l) && l !== note.path) out.warnings.push(`The text links to /${l}, which does not exist yet.`);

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

/** A name nobody uses yet: the same one with the date and time, shortened when the file name would lose those. */
export function datedTitle(title, zone, at = now()) {
  const stamp = `(${localTime(at, zone)})`;
  let letters = [...title];
  while (letters.length && !N.slug(`${letters.join("")} ${stamp}`).endsWith(N.slug(stamp))) letters = letters.slice(0, -1);
  return `${letters.join("").trim()} ${stamp}`.trim();
}

/** Some new documents have the name of an existing one. `taken` is [{ title, path, name, shown }], about the existing ones. */
function askAboutNames(s, taken) {
  const each = taken.map((t) => {
    // An AI that may not ask for confidential documents is not told that it is one.
    const closed = !t.shown && s.app.confidential;
    return [`The name "${t.title}" is already used by ${t.shown ? `[${t.name}](/${t.path})` : `another document${closed ? ", which is confidential" : ""}`}. Ask the person which they want:`,
      t.shown && "- Add this to that document. Read it first, then use update_doc.",
      closed && "- Add this to that document. They have to open their confidential documents to you first.",
      "- Save it under another name. They choose the name.",
      `- Save it now as "${datedTitle(t.title, s.meta.zone)}". The existing document stays as it is.`].filter(Boolean).join("\n");
  });
  throw Object.assign(new N.Question(`${each.join("\n\n")}\n\nDo not choose for them. Only when nobody can answer now, as in a scheduled task, save it under the name with the date and time, and tell them that you did.`), { taken });
}

/** The line in the history that says when a change was sent, because GitHub shows when it was saved. See waiting.js. */
export const waited = (s) => (s.sent ? `Sent ${s.sent}, while 2mem was paused` : "");
export const trimReason = (r) => String(r ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
const confidentialNow = (s, f) => N.confidentialNow(s.areas, f);

/** What can be seen to be wrong without looking anything up. */
function checkCreate(args) {
  const list = args.docs ?? args.notes;
  if (!Array.isArray(list) || !list.length) refuse('"docs" needs at least one document.');
  if (list.length > 10) refuse("Create at most 10 documents in one save.");
  const total = list.reduce((n, x) => n + String(x?.body ?? "").length, 0);
  if (total > N.MAX_NEW_TEXT) refuse(`That is ${total} characters of new text. Send at most ${N.MAX_NEW_TEXT} in one save. ${N.IN_PARTS}`);
  for (const [i, x] of list.entries()) {
    if (!x || typeof x !== "object" || typeof x.title !== "string" || !x.title.trim()) refuse(`Document ${i + 1} needs a title.`);
    const { type, body, relates_to: rel, ...rest } = x;
    const odd = Object.keys(rest).filter((k) => !N.CREATABLE.has(k));
    if (odd.length) refuse(`Document ${i + 1}: ${odd.map((k) => `"${k}"`).join(", ")} cannot be set on a new document.`);
    if (!Object.hasOwn(N.TYPES, type ?? "")) refuse(`Document ${i + 1}: "type" must be one of: ${Object.keys(N.TYPES).join(", ")}.`);
    if (typeof body !== "string") refuse(`Document ${i + 1}: "body" must be the text of the document.`);
    const title = N.cleanTitle(x.title);
    if (!title || title.length > N.MAX_TITLE) refuse(`Document ${i + 1}: the title must have 1 to ${N.MAX_TITLE} characters.`);
    if (rel !== undefined && !Array.isArray(rel)) refuse(`Document ${i + 1}: "relates_to" must be a list.`);
  }
  return list;
}

export async function createNotes(s, args, approved) {
  const list = checkCreate(args), ids = list.map(() => N.newId());
  return save(s, async (head) => {
    const made = list.map((x, i) => {
      const { type, body, relates_to: rel, ...rest } = x, title = N.cleanTitle(x.title);
      const path = `${N.folderOf(type)}/${N.slug(title)}.md`;
      const relates = (rel ?? []).map((r) => (r && typeof r === "object" && r.path ? { ...r, path: `/${pathOf(r.path)}` } : r));
      const text = N.compose({ ...rest, title, type, id: ids[i], status: x.status ?? (type === "original" ? "stable" : "draft"), relates_to: relates, body });
      return { path, text, body, added: body };
    });
    if (new Set(made.map((m) => m.path)).size < made.length) refuse("Two of these documents would get the same file name. Give them clearly different titles.");

    const notes = made.map((m) => N.parse(m.path, m.text));
    const errors = [], warnings = [], taken = new Map();
    for (const [i, note] of notes.entries()) {
      made[i].note = note;
      const label = notes.length > 1 ? `${note.fields.title}: ` : "";
      errors.push(...N.problems(note, s.areas).map((p) => label + p.text));
      if (!note.body.trim()) errors.push(`${label}the document has no text`);
      const c = await crossCheck(s, note, notes, { allowTags: args.allow_new_tags === true });
      errors.push(...c.errors.map((e) => label + e)); warnings.push(...c.warnings);
      if (c.taken) taken.set(note, { title: note.fields.title, path: c.taken.path, name: c.taken.title, shown: !!c.taken.shown });
    }
    const there = await s.gh.files(head, made.map((m) => m.path));
    const same = there.filter((t, i) => {
      const was = t && N.parse(made[i].path, t.text), now = notes[i];
      return was && was.body === now.body && was.fields.title === now.fields.title && was.fields.description === now.fields.description;
    });
    if (same.length === made.length) {
      return { write: [], remove: [], asks: [], reply: () => `Already saved, nothing to do: ${made.map((m) => `/${m.path}`).join(", ")}` };
    }
    // Another name can still lead to the same file name, such as "Garden plan!".
    for (const [i, t] of there.entries()) {
      if (!t || taken.has(notes[i])) continue;
      const hit = (await M.lookup(s, made[i].path)).find((d) => d.path === made[i].path);
      taken.set(notes[i], { title: notes[i].fields.title, path: made[i].path, name: hit?.title, shown: !!hit?.shown });
    }
    if (errors.length) errors.push(...[...taken.values()].map((t) => `The name "${t.title}" is already used by ${t.shown ? `"${t.name}" (/${t.path})` : "another document"}. Ask the person whether to add to that document, or which other name to use.`));
    report(errors);
    if (taken.size) askAboutNames(s, [...taken.values()]);

    return {
      write: made, remove: [], asks: [],
      title: made.length === 1 ? `Create ${made[0].path}` : `Create ${made.length} documents`,
      detail: trimReason(args.reason),
      reply: async () => {
        // The setup page waits for the first note an AI saves, to say that everything works.
        if (!s.meta.first) await setMeta(s.db, "first", { path: made[0].path, title: notes[0].fields.title }).run();
        return [`Saved ${made.length} new document${made.length > 1 ? "s" : ""}:`,
          ...made.map((m, i) => `- [${notes[i].fields.title}](/${m.path})${confidentialNow(s, notes[i].fields) ? " [confidential]" : ""}`),
          ...await advice(s, notes, made.map((m) => m.body), warnings, made),
          // After connecting, the person is in their AI, and nothing there leads back to the setup.
          !s.meta.first && !s.meta.welcomed && `\nThis is the first document from an AI, so 2mem works. Tell the person, and give them the link to their own 2mem page, where they finish the setup: ${s.origin}`].filter(Boolean).join("\n");
      },
    };
  }, approved);
}

/** Things worth doing next. Nothing here is ever done automatically. Possible links come later, see hints.js. */
async function advice(s, notes, texts, warnings, write) {
  const out = warnings.map((w) => `Note: ${w}`);
  for (const n of notes) {
    const saved = write.find((w) => w.path === n.path)?.saved;
    if (n.fields.status === "unfinished") out.push(`"${n.fields.title}" is marked unfinished. Add the next part with "append"${saved ? ` and version ${saved.slice(0, 10)}` : ""}. With the last part, set the status to draft or stable in the same save.`);
  }
  const text = texts.join("\n\n"), bare = N.bareLinks(text).slice(0, 5);
  if (bare.length) {
    const titles = await M.titlesOf(s, bare);
    out.push(`Note: named in the text but not linked: ${bare.map((p) => `/${p}`).join(", ")}. ${titles.size
      ? `Fix it now with update_doc: ${[...titles.values()].map((t) => N.asLink(text, t)).join("; ")}.` : "Write a link as [Title](/path.md)."}`);
  }
  for (const note of notes) {
    if (note.body.length > N.MAX_NEW_TEXT && note.body.length > N.MAX_NOTE / 2) out.push(`"${note.fields.title}" is very long. Splitting it into linked documents will make it easier to use.`);
  }
  return out;
}

const LOCKED = "This document is locked, so every change to it needs the person's yes. If they want it open for changes again, they can ask you to unlock it: set the field locked to false. That needs their yes too.";

function checkUpdate(args) {
  const list = args.changes;
  if (!Array.isArray(list) || !list.length) refuse('"changes" needs at least one document to change.');
  if (list.length > 10) refuse("Change at most 10 documents in one save.");
  for (const c of list) if (c && typeof c === "object" && c.doc === undefined) c.doc = c.note;
  for (const c of list) if (!c?.doc || !Array.isArray(c.edits) || !c.edits.length) refuse('Each change needs "doc" and at least one edit in "edits".');
  if (list.flatMap((c) => c.edits).filter((e) => e?.op === "rename").length > 1) refuse("Rename one document in each save.");
  return list;
}

export async function updateNotes(s, args, approved) {
  const list = checkUpdate(args);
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
      const r = await N.applyEdits(before, c.edits, { version: file?.sha, older: (v) => olderText(s, path, v), inOrder: !!s.sent });
      let { text } = r;
      shown.push(`${name}\n${r.shown.join("\n")}`);
      done.push(r.already);
      if (path === N.SETTINGS_PATH) {
        if (r.renamed !== null) refuse("The settings cannot be renamed.");
        if (text !== before) {
          const { areas: now, every } = N.parseSettings(text), was = N.parseSettings(before).every || "daily";
          if (!every && /^##\s+regular check\s*$/im.test(text)) errors.push(`Under "## Regular check" the settings need a line with one of these words: ${Object.keys(N.OFTEN).join(", ")}. For example "- weekly".`);
          if (!now.length) errors.push('The settings need at least one area under "## Areas", for example "- home: house and household".');
          const opened = s.areas.filter((a) => a.confidential && now.some((n) => n.name === a.name && !n.confidential)).map((a) => a.name);
          const left = s.areas.filter((a) => a.confidential && !a.gone && !now.some((n) => n.name === a.name)).map((a) => a.name);
          asks.push({ title: "Change your 2mem settings", detail: [
            `Your areas would become: ${now.map((a) => a.name + (a.confidential ? " (confidential)" : "")).join(", ")}`,
            opened.length && `No longer confidential: ${opened.join(", ")}. Every connected AI would be able to find and read those documents.`,
            (every || "daily") !== was && `The regular check would be: ${every || "daily"}${every === "off" ? ". After an update 2mem still checks once" : ""}.`,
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
      write.push({ path, text, before, sha: file?.sha, mapped: !!file, note, old, added: texts.at(-1) });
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
    const befores = new Map(write.map((w) => [w.path, w.before ? w.old : null]));
    const linked = move ? await moveNote(s, head, move, { write, notes, remove, errors, warnings }) : null;
    for (const note of notes) {
      const before = befores.get(move?.to === note.path ? move.from : note.path) ?? null;
      const c = await crossCheck(s, note, notes, { before, allowTags: args.allow_new_tags === true, isNew: false });
      errors.push(...c.errors.map((e) => `/${note.path}: ${e}`)); warnings.push(...c.warnings);
    }
    report(errors);
    return {
      write, remove, asks, renamed: move,
      // The history of a renamed note is followed through this exact title.
      title: move ? renameTitle(move.from, move.to) : targets.length === 1 ? `Update ${targets[0]}` : `Update ${targets.length} documents`,
      detail: trimReason(args.reason),
      reply: async (commit) => {
        if (!commit) return `Nothing changed: ${done.every(Boolean) ? "the documents already say this" : "the result is the same as before"}.\n\n${shown.join("\n\n")}`;
        const undo = move ? "Saved. To undo the rename, rename it back." : `Saved. To undo, restore version ${head.slice(0, 10)}.`;
        return [undo, ...(move ? ["", `/${move.from} is now /${move.to}. The old title still finds it.`, linked] : []), "", shown.join("\n\n"), "",
          ...await advice(s, notes, texts, warnings, write)].join("\n").trim();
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
    const w = write.find((x) => x.path === path);
    notes[i] = w.note = N.parse(path, w.text);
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

/**
 * A note's history, following it back through earlier file names. Those most likely come from its old titles, so
 * GitHub is asked about all of them at once; one after another takes half a second for each.
 */
export async function historyOf(s, path, limit = 20) {
  const { results } = await s.db.prepare("SELECT key FROM names WHERE path = ? AND kind = 'alias' LIMIT 8").bind(path).all();
  const names = new Set([path, ...results.map((r) => `${path.slice(0, path.lastIndexOf("/") + 1)}${N.slug(r.key)}.md`)]);
  const asked = new Map(await Promise.all([...names].map(async (p) => [p, await s.gh.history(p, limit)])));
  /** The part of an answer that starts at one version, or nothing when older saves may be missing from it. */
  const since = (list, version, need) => {
    const at = version ? list?.findIndex((h) => h.version === version) ?? -1 : 0;
    return list && at >= 0 && (list.length < limit || list.length - at > need) ? list.slice(at) : null;
  };
  const out = [];
  let from;
  for (let hop = 0; hop < 6 && out.length < limit; hop++) {
    const past = (from ? since(asked.get(path), from, limit - out.length) : asked.get(path)) ?? await s.gh.history(path, limit, from);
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

const checkDelete = (args) => args.doc ?? args.note ?? refuse('"doc" is missing.');

export async function deleteNote(s, args, approved) {
  const ref = checkDelete(args);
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
const CHECK = { create_doc: checkCreate, update_doc: checkUpdate, delete_doc: checkDelete };
/** For a change that has to wait: what is wrong with it at first sight is better heard now than tomorrow. */
export function checkInput(tool, args) {
  if (!args || typeof args !== "object" || Array.isArray(args)) refuse("The input must be an object.");
  CHECK[tool](args);
}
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
  s.print = print;
  try { return { text: await RUN[tool](s, args) }; } catch (e) {
    if (!(e instanceof NeedsOwner)) {
      if (!(e instanceof N.Refusal || e instanceof Hidden)) await saveFailed(s, tool, args);
      throw e;
    }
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
  s.print = ask.print;
  try {
    return await finish("done", await RUN[ask.kind](s, JSON.parse(ask.args), JSON.parse(ask.shas)));
  } catch (e) {
    const known = e instanceof N.Refusal || e instanceof Hidden || e.name === "GitHubError" || e.status;
    if (!known) console.error("approved change failed", e?.stack ?? e);
    return finish("failed", e instanceof N.Refusal ? e.message : "It did not work and nothing was changed. Ask the AI to try again.");
  }
}
