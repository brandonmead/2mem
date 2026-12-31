// Mistakes people make by hand, odd input from an AI, and long random use.
import assert from "node:assert/strict";
import test from "node:test";
import * as M from "../src/map.js";
import * as N from "../src/note.js";
import { answerAsk, changeSettings, readSettings } from "../src/save.js";
import { loadMeta } from "../src/store.js";
import { callTool } from "../src/tools.js";
import { note, service } from "./fakes.js";

const call = async (sv, name, args, over) => callTool(await sv.session(over), name, args);
const settings = (...lines) => `# Settings\n\n## Areas\n\n${lines.join("\n")}\n`;

test("a document marked private by hand stays closed, however it was written", async () => {
  const raw = (title, lines) => `---\ntype: record\ntitle: ${title}\ndescription: secretword\nstatus: stable\nid: ${title}\n${lines}\n---\n\nsecretword\n`;
  const closed = { yes: "area: home\nconfidential: yes", capital: "area: home\nconfidential: True", one: "area: home\nconfidential: 1", key: "area: home\nConfidential: true", mark: "area: home\nconfidential: x",
    area: "area: Health", areakey: "Area: health", list: "area: [health]", two: "area: [home, health]", space: 'area: "health "', broken: "area: home\nconfidential true" };
  const open = { no: "area: home\nconfidential: no", off: "area: home\nconfidential: false", empty: "area: home\nconfidential:", homecap: "area: Home" };
  const sv = await service(Object.fromEntries(Object.entries({ ...closed, ...open }).map(([t, l]) => [`record/${t}.md`, raw(t, l)])));
  const { text } = await call(sv, "find_docs", { query: "secretword", limit: 50 });
  for (const t of Object.keys(closed)) {
    assert.ok(!text.includes(`/record/${t}.md`), t);
    assert.match((await call(sv, "read_doc", { doc: `/record/${t}.md` })).text, /confidential/, t);
  }
  for (const t of Object.keys(open)) assert.ok(text.includes(`/record/${t}.md`), t);
});

test("changing the list of areas never opens a confidential area by accident", async () => {
  const sv = await service({ "record/doc.md": note({ type: "record", title: "Doc", area: "health", body: "secretword" }) });
  const seen = async () => (await call(sv, "find_docs", { query: "secretword" })).text.includes("/record/doc.md");
  assert.equal(await seen(), false);
  for (const line of ["- medical (confidential): x", "- **health** (confidential): x", "- Health (Confidential)", "- health [confidential]: x", "- health: x (confidential)", "", "- helth: x"]) {
    sv.hub.push({ "_meta/settings.md": settings("- home: x", line) });
    assert.equal(await seen(), false, line);
  }
  sv.hub.push({ "_meta/settings.md": null });
  assert.equal(await seen(), false);
  sv.hub.push({ "_meta/settings.md": settings("- home: x", "- health: no longer private") });
  assert.equal(await seen(), true); // the owner said so plainly
});

test("the owner is told what a change of areas opens and what it leaves closed", async () => {
  const sv = await service({ "record/doc.md": note({ type: "record", title: "Doc", area: "health", body: "secretword" }) });
  const change = async (to, more) => {
    const s = await sv.session({ app: undefined }), { text, version } = await readSettings(s);
    return changeSettings(s, { text: text.replace(/- .*medical/, to), version, ...more });
  };
  const seen = async () => (await call(sv, "find_docs", { query: "secretword" })).text.includes("/record/doc.md");
  const before = sv.hub.commits.length;
  assert.match((await change("- body (confidential): medical")).text, /No longer an area: health\. Documents still in it stay confidential/);
  assert.equal(await seen(), false);
  await change("- health (confidential): medical");
  assert.deepEqual(await change("- health: medical"), { opens: ["health"] });
  assert.equal(sv.hub.commits.length, before + 2, "nothing is saved before the second yes");
  assert.equal(await seen(), false);
  assert.match((await change("- health: medical", { sure: true })).text, /^Your settings are saved\.\n\n/);
  assert.equal(await seen(), true);
  assert.match(sv.hub.commits.at(-1).message ?? "", /By the owner, on the 2mem page/);
  await assert.rejects(change("- health: other", { version: "0".repeat(40) }), /changed somewhere else since you opened this page/);
});

test("titles, tags and areas in any language", async () => {
  const sv = await service({ "_meta/settings.md": settings("- 家: 家のこと", "- santé (confidential): x") });
  const add = (title, more) => call(sv, "create_doc", { docs: [{ type: "concept", title, description: `${title}.`, area: "家", body: "x", ...more }] });
  assert.match((await add("旅行の計画", { tags: ["旅行"] })).text, /\/concept\/旅行の計画\.md/);
  assert.match((await add("旅行の写真")).text, /\/concept\/旅行の写真\.md/);
  assert.match((await add("Santé", { area: "Santé" })).text, /\/concept\/sante\.md\) \[confidential\]/);
  assert.match((await call(sv, "update_doc", { changes: [{ doc: "旅行の写真", edits: [{ op: "rename", title: "京都の写真" }] }] })).text, /京都の写真\.md/);
  assert.ok(new TextEncoder().encode(`${N.slug("𠮷".repeat(200))}.md`).length <= 255);
  assert.notEqual(N.slug("!!!"), N.slug("???"));
});

test("odd input is explained, never saved and never a crash", async () => {
  const sv = await service({ "concept/a.md": note({ title: "A", body: "Alpha one." }) });
  const before = sv.hub.commits.length;
  const n = { type: "concept", title: "T", description: "D.", area: "home", body: "x" };
  const bad = [
    ["create_doc", { docs: [{ ...n, body: { a: 1 } }] }], ["create_doc", { docs: [{ ...n, title: "\n" }] }], ["create_doc", { docs: [{ ...n, title: "x".repeat(300) }] }], ["create_doc", { docs: [null] }],
    ["create_doc", { notes: "x" }], ["create_doc", {}], ...[null, "x", {}, { op: 5 }, { op: "set" }, { op: "add", field: "tags", value: {} }].map((e) => ["update_doc", { changes: [{ doc: "A", edits: [e] }] }]),
    ["update_doc", { changes: [null] }], ["read_doc", { doc: {} }], ["read_doc", {}], ["delete_doc", { doc: [] }], ["find_docs", { query: ["x"] }], ["find_docs", { type: "idea" }], ["find_docs", { area: "nowhere" }],
    ["find_docs", { status: 5 }], ["find_docs", { changed_since: "last week" }], ["find_docs", []], ["find_docs", "x"]];
  for (const [tool, args] of bad) {
    const r = await call(sv, tool, args);
    assert.ok(r.error && r.text.length > 10 && !r.text.includes("undefined"), `${tool} ${JSON.stringify(args)}: ${r.text}`);
  }
  assert.equal(sv.hub.commits.length, before);
  for (const q of ['"', "*", "a AND", "NEAR(", "🙂", "x".repeat(20_000), "-", "title:x", "{}"]) assert.ok(!(await call(sv, "find_docs", { query: q })).error, q.slice(0, 20));
  for (const limit of [2.5, -1, 0, 1e9, "7", NaN]) assert.ok(!(await call(sv, "find_docs", { area: "home", limit })).error);
});

/** Everything the map holds, in a form that can be compared. Row numbers and dates may differ. */
async function contents(db) {
  const q = async (sql) => (await db.prepare(sql).all()).results;
  return {
    documents: await q("SELECT path, sha, id, type, title, description, status, area, confidential, size, problems FROM documents ORDER BY path"),
    tags: await q("SELECT * FROM tags ORDER BY path, tag"), names: await q("SELECT * FROM names ORDER BY path, key, kind"),
    links: await q("SELECT * FROM links ORDER BY src, dst"), sections: await q("SELECT path, n, level, title, heading, extra, text FROM sections ORDER BY path, n"),
  };
}

for (const seed of [1, 2, 3]) {
  test(`long random use, run ${seed}: nothing is lost and the map always matches the documents`, async () => {
    let x = seed * 7919;
    const rnd = (n) => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return (x >>> 8) % n; };
    const pick = (a) => a[rnd(a.length)];
    const word = () => pick(["plan", "garden", "été", "旅行", "car's", "a: b", "# not", "\"quoted\"", "[x]", "```", "--- ", "🙂", "Straße", "100%", "$&", "$1", "\\n", "'"]);
    const words = (n) => Array.from({ length: 1 + rnd(n) }, word).join(" ");
    const sv = await service({});
    const live = async () => (await sv.db.prepare("SELECT path, title FROM documents").all()).results;
    const tally = { saved: 0, refused: 0 };
    for (let step = 0; step < 150; step++) {
      const all = await live(), target = all.length ? pick(all) : null;
      const size = sv.hub.now.files.size, what = rnd(12);
      let r;
      if (what < 4 || !target) {
        r = await call(sv, "create_doc", { docs: [{ type: pick(["concept", "decision", "record"]), title: `${words(2)} ${step}`, description: words(4), area: pick(["home", "work", "Home"]), tags: [pick(["garden", "car", "旅行"])],
          aliases: [`${words(2)} alias ${step}`], body: `${words(9)}\n\n## Part ${word()}\n\n${words(9)}${target ? `\n\nSee [it](/${target.path}).` : ""}`, relates_to: target ? [{ path: `/${target.path}`, note: words(3) }] : [] }], allow_new_tags: true });
      } else if (what < 7) r = await call(sv, "update_doc", { changes: [{ doc: `/${target.path}`, edits: [{ op: "append", text: `## More ${step}\n\n${words(12)}` }, { op: "set", field: "description", value: words(5) }] }] });
      else if (what < 9) r = await call(sv, "update_doc", { changes: [{ doc: `/${target.path}`, edits: [{ op: "rename", title: `${words(2)} renamed ${step}` }] }] });
      else if (what === 9) {
        const text = sv.hub.text(target.path);
        sv.hub.push({ [target.path]: pick([text.replaceAll("\n", "\r\n"), `${text}\n${words(5)}\n`, text.replace("status:", "Status:"), text.replace(/^---\n/, "")]) });
      } else if (what === 10) {
        // Someone else saves at the same moment.
        sv.hub.beforeCommit = () => { sv.hub.beforeCommit = null; sv.hub.push({ [`record/hand-${step}.md`]: note({ type: "record", title: `Hand ${step}`, body: words(6) }) }); };
        r = await call(sv, "update_doc", { changes: [{ doc: `/${target.path}`, edits: [{ op: "append", text: words(8) }] }] });
        sv.hub.beforeCommit = null;
      } else {
        r = await call(sv, "delete_doc", { doc: `/${target.path}` });
        const id = /approve\/(\S+)/.exec(r.text)?.[1];
        if (id) assert.equal((await answerAsk(await sv.session(), id, true)).state, "done");
      }
      if (r) tally[r.error ? "refused" : "saved"]++;
      if (r?.error) assert.ok(!/went wrong/i.test(r.text), r.text);
      if (what !== 11) assert.ok(sv.hub.now.files.size >= size, "a file disappeared");
    }
    assert.ok(tally.saved > 80, JSON.stringify(tally));

    let left; do ({ left } = await M.catchUp(await sv.session())); while (left);
    const s = await sv.session(), fresh = (await service({})).db;
    const again = { ...s, db: fresh, meta: await loadMeta(fresh), areas: [], gh: Object.assign(Object.create(Object.getPrototypeOf(s.gh)), s.gh, { db: fresh }) };
    do ({ left } = await M.catchUp(again)); while (left);
    assert.deepEqual(await contents(sv.db), await contents(fresh));
    // No link was broken by a rename: each one leads to a note, or to one that was deleted.
    const gone = new Set(sv.hub.commits.filter((c) => c.message.startsWith("Delete ")).map((c) => c.message.split("\n")[0].slice(7)));
    for (const { dst } of (await fresh.prepare("SELECT dst FROM links WHERE NOT EXISTS (SELECT 1 FROM documents d WHERE d.path = dst)").all()).results) assert.ok(gone.has(dst), `broken link to ${dst}`);
  });
}
