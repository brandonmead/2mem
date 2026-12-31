// The person's own order of their tasks: the rank, what comes after it, and moving one task without changing the others.
import assert from "node:assert/strict";
import test from "node:test";
import { localDay } from "../src/time.js";
import { SETTINGS, note } from "./fakes.js";
import { setup as empty } from "./setup.js";

const ON = `${SETTINGS}\n## Ledger\n\n- on\n`, ORDER = "/objects?show=order";
const day = (n) => localDay(new Date(Date.now() + n * 86_400_000).toISOString(), "UTC");
const item = (title, status = "queued", more = "") => note({ type: "item", title, status, more, body: `About ${title}.` });
const main = (t) => t.replace(/^[\s\S]*<main[^>]*>|<\/main>[\s\S]*$/g, "").replace(/<[^>]+>/g, " ").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n)).replace(/\s+/g, " ").trim();
async function setup(files) {
  const t = await empty({ "_meta/settings.md": ON, ...files }), claude = await t.connect("Claude");
  await claude.use("find_docs"); await claude.use("find_docs");
  const list = async (more) => (await claude.use("find_docs", { type: "item", ...more })).text;
  return { ...t, claude, list, names: async (more) => [...(await list(more)).matchAll(/- \[([^\]]+)\]/g)].map((m) => m[1]),
    rank: (name) => /^rank: ["']?([-\d.]+)["']?$/m.exec(t.hub.text(`item/${name}.md`) ?? "")?.[1],
    move: (name, place) => t.page("/objects", { to: ORDER, path: `item/${name}.md`, place: String(place), move: "yes" }),
    set: async (doc, field, value) => (await claude.use("update_doc", { reason: "x", changes: [{ doc, edits: [{ op: "set", field, value }] }] })).text };
}
const FIVE = { "item/a.md": item("Aa", "queued", "rank: 3\n"), "item/b.md": item("Bb", "waiting", "rank: 1\n"), "item/c.md": item("Cc", "active", `rank: 2.5\ndue: ${day(-4)}\n`), "item/d.md": item("Dd", "queued", `due: ${day(-1)}\n`), "item/e.md": item("Ee", "queued", "importance: high\n") };

test("tasks with a rank come first, in exactly that order, and the others follow as before", async () => {
  const t = await setup({ ...FIVE, "item/f.md": item("Ff", "queued", "rank: soon\n"), "item/g.md": item("Gg", "suggested", "rank: 0\n"), "item/h.md": item("Hh", "done", "rank: 0\n") });
  assert.deepEqual(await t.names(), ["Bb", "Cc", "Aa", "Dd", "Ee", "Ff", "Gg"]);
  const text = await t.list();
  assert.match(text, /^7 open items[^\n]*\n[^\n]*\n\nIn the person's own order, by rank:\n- \[Bb\][^\n]*rank 1; nobody is named[\s\S]*\[Cc\][^\n]*rank 2; promised for \S+, 4 days ago[\s\S]*\[Aa\][^\n]*rank 3[\s\S]*\n\nBacklog, not in that order\. Past the promised day:\n- \[Dd\]/);
  assert.deepEqual(await t.names({ status: "queued" }), ["Aa", "Dd", "Ee", "Ff"]);
  assert.deepEqual(await t.names({ limit: 2, page: 2 }), ["Aa", "Dd"]);
  const board = (await t.claude.use("find_docs", { type: "board" })).text;
  assert.match(board, /To do \(4\):\n- \[Aa\][^\n]*; rank 3\n- \[Ee\]/);
});

test("a number that is taken moves that task and those after it down by one, and the file of no other task changes", async () => {
  const t = await setup(Object.fromEntries([1, 2, 3, 4, 5, 6].map((i) => [`item/t${i}.md`, item(`T${i}`, "queued", i < 6 ? `rank: ${i}\n` : "")]))), files = () => [1, 2, 3, 4, 5].map((i) => t.hub.text(`item/t${i}.md`)), was = files();
  const said = await t.set("T6", "rank", 3); assert.match(said, /"T6" is number 3 in the person's order now/); assert.match(said, /\+ rank: 3\n/);
  assert.deepEqual(files(), was); assert.deepEqual(await t.names(), ["T1", "T2", "T6", "T3", "T4", "T5"]);
  assert.match(await t.list(), /\[T6\][^\n]*rank 3\n[\s\S]*\[T3\][^\n]*rank 4\n[\s\S]*\[T5\][^\n]*rank 6\n/);
  assert.match((await t.claude.use("read_doc", { doc: "T6" })).text, /rank: 3;/); assert.match((await t.claude.use("read_doc", { doc: "T3" })).text, /rank: 4;/);
  // The same call again changes nothing. A number between two is the later one of them.
  assert.match(await t.set("T6", "rank", 3), /Nothing changed/); assert.match(await t.set("T6", "rank", 1.5), /number 2 in/);
  // Several in one save all get the number that was asked for, also when one of them leaves a place before another.
  await t.claude.use("update_doc", { reason: "x", changes: [["T5", 1], ["T1", 4]].map(([doc, value]) => ({ doc, edits: [{ op: "set", field: "rank", value }] })) });
  const now = await t.names(); assert.equal(now[0], "T5"); assert.equal(now[3], "T1");
  assert.deepEqual(await t.names({ status: "queued", limit: 2 }), now.slice(0, 2));
});

test("done and dropped tasks leave their place to the ones after them, and one that is opened again waits in the backlog", async () => {
  const t = await setup(Object.fromEntries([1, 2, 3, 4].map((i) => [`item/t${i}.md`, item(`T${i}`, "queued", `rank: ${i}\n`)])));
  await t.set("T1", "status", "done"); await t.page("/objects", { path: "item/t3.md", from: "queued", status: "dropped" });
  assert.match(await t.list(), /\[T2\][^\n]*rank 1\n[\s\S]*\[T4\][^\n]*rank 2\n/);
  await t.page("/objects", { path: "item/t1.md", from: "done", status: "active" }); assert.equal(t.rank("t1"), undefined);
  assert.match(await t.list(), /\[T2\][^\n]*rank 1\n[\s\S]*\[T4\][^\n]*rank 2\n[\s\S]*Backlog[^\n]*\n- \[T1\]/);
  await t.set("T3", "status", "queued"); assert.equal(t.rank("t3"), undefined);
});

test("a date never changes the order: it is only pointed out that a task could come sooner", async () => {
  const files = { "item/new.md": item("New one", "queued", `due: ${day(2)}\n`), "item/idea.md": item("Idea") };
  for (let i = 1; i <= 7; i++) files[`item/r${i}.md`] = item(`R${i}`, "queued", `rank: ${i}\n${i === 7 ? `due: ${day(-3)}\n` : i === 2 ? `due: ${day(1)}\n` : ""}`);
  const t = await setup(files), text = await t.list();
  assert.deepEqual(await t.names(), ["R1", "R2", "R3", "R4", "R5", "R6", "R7", "New one", "Idea", "R7", "New one"].slice(0, 9));
  assert.match(text, /not among the first 5 of the person's order: \[R7\]\(\/item\/r7\.md\), \[New one\]\(\/item\/new\.md\)\. A date does not change the order\.[^\n]*only when the person says yes/);
  const page = main((await t.page(ORDER)).text);
  assert.match(page, /Due soon, but not near the top[\s\S]*R7[\s\S]*New one[\s\S]*Your open tasks in order 9[\s\S]*R1[\s\S]*Backlog: no number yet New one[\s\S]*Idea/);
  // Somebody who keeps no order hears nothing of one.
  const u = await setup({ "item/a.md": item("Aa", "queued", `due: ${day(-1)}\n`) }); assert.doesNotMatch(await u.list(), /Backlog|order:/); assert.doesNotMatch(main((await u.page(ORDER)).text), /near the top|Backlog/);
});

test("what somebody wrote as a rank and is no number counts as none", async () => {
  const odd = { dash: "-", range: "1-2", day: "2026-12-24", version: "1.2.3", word: "soon" };
  const t = await setup({ "item/a.md": item("Aa", "queued", "rank: 1\n"), ...Object.fromEntries(Object.entries(odd).map(([k, v]) => [`item/${k}.md`, item(k, "queued", `rank: ${v}\n`)])) });
  assert.equal((await t.list()).match(/: rank /g).length, 1);
});

test("an AI gives a rank with a new task, up to ten in one save, also one that is taken", async () => {
  const t = await setup({}), docs = (from, n) => Array.from({ length: n }, (_, i) => ({ type: "item", title: `Task ${from + i}`, description: "x", area: "home", body: "Something to do.", fields: { rank: from + i } }));
  for (const from of [1, 11, 21, 31]) assert.match((await t.claude.use("create_doc", { reason: "x", docs: docs(from, from === 31 ? 7 : 10) })).text, /^Saved/);
  assert.deepEqual(await t.names({ limit: 50 }), Array.from({ length: 37 }, (_, i) => `Task ${i + 1}`));
  assert.match((await t.claude.use("create_doc", { reason: "x", docs: [{ ...docs(3, 1)[0], title: "Another" }] })).text, /"Another" is number 3 in the person's order now/);
  assert.match((await t.claude.use("create_doc", { reason: "y", docs: [{ ...docs(3, 1)[0], title: "Another" }] })).text, /Already saved/);
  assert.deepEqual((await t.names()).slice(0, 4), ["Task 1", "Task 2", "Another", "Task 3"]);
  assert.match(await t.set("Another", "rank", "first"), /"rank" must be a number|rank[^\n]*a number/);
  await t.set("Another", "rank", ""); assert.equal((await t.names({ limit: 50 })).at(-1), "Another");
});

test("a number means the same as on the owner's page, and the name of a confidential task is not given away", async () => {
  const t = await setup({ "item/pills.md": note({ type: "item", title: "Pills", status: "queued", area: "health", more: `rank: 2\ndue: ${day(-1)}\n` }), "item/a.md": item("Aa", "queued", "rank: 1\n"), "item/b.md": item("Bb", "queued", "rank: 3\n"), "item/c.md": item("Cc") });
  assert.doesNotMatch(await t.set("Cc", "rank", 3), /Pills/); const text = await t.list();
  assert.doesNotMatch(text, /Pills/i); assert.match(text, /\[Cc\][^\n]*rank 3\n[\s\S]*\[Bb\][^\n]*rank 4/);
  assert.match(main((await t.page(ORDER)).text), /Aa[\s\S]*Pills[\s\S]*Cc[\s\S]*Bb/);
});

test("the owner moves a task to a place, and only that one task changes", async () => {
  const t = await setup(FIVE), before = t.hub.text("item/b.md"), n = t.hub.commits.length;
  assert.match(main((await t.page(ORDER)).text), /Your open tasks in order 5 [\s\S]*Bb Waiting\.[\s\S]*Cc Being worked on\. Late, was due[\s\S]*Aa To do\.[\s\S]*Dd[\s\S]*Ee/);
  const values = async () => [...(await t.page(ORDER)).text.split("Your open tasks in order")[1].matchAll(/name="place"[^>]*value="(\d*)"/g)].map((m) => m[1]);
  assert.deepEqual(await values(), ["1", "2", "3", "", ""]);
  const r = await t.move("e", 1); assert.deepEqual([r.status, r.to], [303, ORDER]);
  assert.equal(t.rank("e"), "0"); assert.deepEqual(await t.names(), ["Ee", "Bb", "Cc", "Aa", "Dd"]);
  await t.move("e", 3); assert.equal(t.rank("e"), "2.8"); assert.deepEqual(await t.names(), ["Bb", "Cc", "Ee", "Aa", "Dd"]);
  await t.move("e", 99); assert.equal(t.rank("e"), "4");
  assert.equal(t.hub.text("item/b.md"), before); assert.equal(t.hub.commits.length, n + 3);
  await t.move("e", 4); assert.equal(t.hub.commits.length, n + 3, "it is there already");
  await t.move("e", ""); assert.equal(t.rank("e"), undefined); assert.deepEqual(await values(), ["1", "2", "3", "", ""]);
  for (const odd of ["0", "-1", "1.5", "x"]) assert.match(main((await t.move("a", odd)).text), /is not a place in your order[\s\S]*Your open tasks in order/);
  assert.match(main((await t.page("/log")).text), /changed the task Ee/i);
});

test("with no number left between two, nothing changes and the owner hears what to do", async () => {
  const t = await setup({ "item/a.md": item("Aa", "queued", "rank: 2\n"), "item/b.md": item("Bb", "queued", "rank: 2\n"), "item/c.md": item("Cc") }), n = t.hub.commits.length;
  assert.match(main((await t.move("c", 2)).text), /no room left at number 2, so nothing was changed[\s\S]*Your open tasks in order/);
  assert.equal(t.hub.commits.length, n);
  // What it says to do then works.
  await t.set("Bb", "rank", ""); await t.set("Bb", "rank", 2); assert.match(await t.set("Cc", "rank", 2), /number 2 in/); assert.deepEqual(await t.names(), ["Aa", "Cc", "Bb"]);
  // Between the same two again and again: each number stays between, and none of the others changes.
  const u = await setup({ "item/a.md": item("Aa", "queued", "rank: 1\n"), "item/b.md": item("Bb", "queued", "rank: 2\n"), "item/c.md": item("Cc"), "item/d.md": item("Dd") });
  for (let i = 0; i < 10; i++) { await u.move("c", 2); await u.move("d", 2); }
  assert.deepEqual(await u.names(), ["Aa", "Dd", "Cc", "Bb"]); assert.ok(Number(u.rank("d")) > 1 && Number(u.rank("d")) < Number(u.rank("c")));
});

test("what is done, dropped or only suggested has no place, and a task that comes back starts without one", async () => {
  const t = await setup({ "item/a.md": item("Aa", "done", "rank: 1\n"), "item/b.md": item("Bb", "suggested"), "item/c.md": item("Cc", "queued", "rank: 2\n") });
  assert.match(main((await t.move("a", 1)).text), /Only an open task has a place/); assert.match(main((await t.move("b", 1)).text), /"Bb" is only suggested/);
  assert.equal((await t.page("/new", { type: "item", to: "/objects", title: "Aa", area: "home" })).status, 303);
  assert.match(t.hub.text("item/a.md"), /status: queued/); assert.equal(t.rank("a"), undefined);
  assert.doesNotMatch((await t.page("/new?type=item")).text, /name="f\.rank"/);
});

test("the first page: what is late, then the first five of the own order, then what cannot wait", async () => {
  const files = { "item/late.md": item("Late one", "queued", `due: ${day(-2)}\n`), "item/soon.md": item("Soon one", "queued", `due: ${day(3)}\n`) };
  for (let i = 1; i <= 9; i++) files[`item/r${i}.md`] = item(`Ranked ${i}`, "queued", `rank: ${i}\n`);
  const t = await setup(files), home = main((await t.page("/")).text);
  assert.match(home, /Your tasks now 7 Late one[\s\S]*Ranked 1\. Number 1 in your order\.[\s\S]*Ranked 4[\s\S]*And 2 more/); assert.doesNotMatch(home, /Ranked 5|Ranked 6/);
});

test("an agent can only suggest a place in the order, also for a task of its own", async () => {
  const t = await setup({ "grant/home.md": note({ type: "grant", title: "Home", status: "given", more: "agent: researcher\naccess: write\nareas:\n  - home\n" }), "item/mine.md": item("Mine", "active", "agent: researcher\n"), "item/fence.md": item("Fence") }), robot = await t.connect("Robot");
  await t.page("/apps", { id: robot.id, do: "agent", name: "Researcher", sure: "yes" });
  const make = async (title, area, fields) => (await robot.use("create_doc", { reason: "x", docs: [{ type: "item", title, description: "x", area, status: "suggested", body: "Something to do.", fields }] })).text;
  assert.match((await robot.use("update_doc", { reason: "x", changes: [{ doc: "Mine", edits: [{ op: "set", field: "rank", value: 1 }] }] })).text, /^SUGGESTED, NOT SAVED/);
  // The owner is asked about the number itself, and a yes gives the task that number.
  await t.set("Fence", "rank", 1); const ask = await t.db.prepare("SELECT * FROM asks WHERE state = 'suggested' ORDER BY created LIMIT 1").first();
  assert.match(ask.detail, /\+ rank: "?1\b/); await t.page(`/approve/${ask.id}`, { answer: "yes" }); assert.deepEqual(await t.names(), ["Mine", "Fence"]);
  // It sees the order, and no numbers: a gap would tell it of a task it may not see.
  assert.doesNotMatch((await robot.use("find_docs", { type: "item" })).text, /rank \d/);
  assert.match(await make("Me first", "home", { rank: 1 }), /^SUGGESTED, NOT SAVED/);
  assert.match(await make("Me too", "agent-researcher", { rank: 1 }), /^SUGGESTED, NOT SAVED/);
  assert.match(await make("Fine", "home", {}), /^Saved/);
});
