// The first page shows what needs the owner now. What can wait is counted there, and has its own page.
import assert from "node:assert/strict";
import test from "node:test";
import { USUAL } from "../src/manage.js";
import { TYPES } from "../src/note.js";
import { UPKEEP } from "../src/store.js";
import { note } from "./fakes.js";
import { setup } from "./setup.js";

const SET = "# Settings\n\n## Areas\n\n- home: house and garden\n- health (confidential): medical\n", ON = `${SET}\n## Ledger\n\n- on\n`;
const day = (n) => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10);
const main = (html) => html.replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/g, "").replace(/^[\s\S]*?<main[^>]*>/, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ");
const item = (title, status, more = "") => note({ type: "item", title, status, more, body: "x" });
const idea = (t, id, app, extra = {}) => t.db.prepare("INSERT INTO asks (id, app, kind, print, title, detail, args, shas, state, result, created, strict) VALUES (?, ?, ?, ?, ?, 'why', '{}', '{}', 'suggested', '', ?, 0)")
  .bind(id, app, extra.kind ?? "update_doc", id, extra.title ?? `Idea ${id}`, Math.floor(Date.now() / 1000) - (extra.ago ?? 0)).run();

test("the first page is calm when nothing needs the owner, and holds no suggestion, no list of AIs and no link", async () => {
  const t = await setup({ "_meta/settings.md": SET, "concept/soil.md": note({ title: "Soil", body: "x" }) }), claude = await t.connect("Claude");
  await claude.use("find_docs");
  await idea(t, "tidy00000001", UPKEEP);
  const home = main((await t.page("/")).text);
  assert.match(home, /Nothing needs you right now/);
  assert.match(home, /1 suggestion 1 connected AI/);
  assert.doesNotMatch(home, /Idea tidy|Disconnect|Tidying up/);
  assert.match(main((await t.page("/suggestions")).text), /Tidying up \(1\)[\s\S]*Idea tidy00000001/);
  assert.match(main((await t.page("/ais")).text), /Claude at claude\.example[\s\S]*Disconnect/);
});

test("the first page shows the tasks that cannot wait, and a button there leads back there", async () => {
  const t = await setup({ "_meta/settings.md": ON, "item/late.md": item("Late one", "queued", `due: ${day(-2)}\n`), "item/soon.md": item("Soon one", "queued", `due: ${day(3)}\n`), "item/far.md": item("Far one", "queued", `due: ${day(40)}\n`),
    "item/going.md": item("Going one", "active"), "item/some.md": item("Some day", "queued"), "item/big.md": item("Big one", "queued", "importance: high\n"), "item/idea.md": item("An idea", "suggested") }), claude = await t.connect("Claude");
  await claude.use("find_docs");
  const p = (await t.page("/")).text, home = main(p);
  assert.match(home, /Your tasks now 4 Late one[\s\S]*Soon one[\s\S]*Going one[\s\S]*Big one/);
  assert.doesNotMatch(home, /Far one|Some day|An idea|Nothing needs you/);
  assert.match(home, /6 open tasks/);
  const form = /<form method="post" action="\/objects">(?:(?!<\/form>)[\s\S])*item\/late\.md[\s\S]*?<\/form>/.exec(p)[0];
  assert.match(form, /name="to" value="\/"/);
  const r = await t.page("/objects", { path: "item/late.md", from: "queued", status: "done", to: "/" });
  assert.deepEqual([r.status, r.to], [303, "/"]);
  assert.match(t.hub.text("item/late.md"), /status: done/);
  assert.equal((await t.page("/objects", { path: "item/soon.md", from: "queued", status: "active", to: "//elsewhere.example" })).to, "/objects");
});

test("the suggestions open on the first kind that has any, an answer stays there, and the count goes down", async () => {
  const t = await setup({ "_meta/settings.md": ON, "concept/a.md": note({ title: "A", body: "x" }), "concept/b.md": note({ title: "B", body: "x" }) }), claude = await t.connect("Claude");
  await claude.use("find_docs"); await t.db.prepare("DELETE FROM possible").run();
  assert.match(main((await t.page("/suggestions")).text), /From your agents \(0\) Tidying up \(0\) Links \( 0 \) Nothing to tidy up/);
  await t.db.prepare("INSERT INTO possible (src, dst, why) VALUES ('concept/a.md', 'concept/b.md', 'resembles')").run();
  assert.equal((await t.page("/suggestions")).to, "/links");
  await idea(t, "tidy00000001", UPKEEP); await idea(t, "tidy00000002", UPKEEP);
  assert.match(main((await t.page("/suggestions")).text), /Suggestions 3 [\s\S]*Tidying up 2mem looked/);
  const r = await t.page("/suggestions", { id: "tidy00000001", answer: "no", show: "tidy" });
  assert.deepEqual([r.status, r.to], [303, "/suggestions?show=tidy"]);
  assert.match(main((await t.page("/suggestions?show=tidy")).text), /Suggestions 2 /);
  assert.equal((await t.page("/suggestions", { id: "tidy00000002", answer: "no", show: "//elsewhere.example" })).to, "/suggestions?show=tidy");
});

test("a suggestion of an agent that is about to end is on the first page, and a fresh one is not", async () => {
  const t = await setup({ "_meta/settings.md": ON }), robot = await t.connect("Robot");
  await t.page("/apps", { id: robot.id, do: "agent", name: "sorter" });
  await idea(t, "fresh0000001", robot.id);
  assert.doesNotMatch(main((await t.page("/")).text), /ends on/);
  await idea(t, "old000000001", robot.id, { ago: 28 * 86400 });
  assert.match(main((await t.page("/")).text), /A suggestion from one of your agents ends on \d{4}-\d\d-\d\d/);
});

test("the settings explain every type, those that come with 2mem and those of the objects", async () => {
  assert.deepEqual(Object.keys(USUAL).sort(), Object.keys(TYPES).sort());
  const t = await setup({ "_meta/settings.md": SET }), p = main((await t.page("/settings")).text);
  for (const [name, [what, example]] of Object.entries(USUAL)) assert.ok(p.includes(`${name} : ${what}. For example: ${example}.`), name);
  for (const name of ["task", "approval", "connection", "role", "grant"]) assert.match(p, new RegExp(`The types of your objects[\\s\\S]* ${name} : `));
  assert.match(p, /Version \d+\.\d+\.\d+/);
});
