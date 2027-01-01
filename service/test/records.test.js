// save_record, the tool for tasks and the other objects, and the assignment: one piece of work handed to one AI.
import assert from "node:assert/strict";
import test from "node:test";
import { TOOLS } from "../src/tools.js";
import { SETTINGS, note } from "./fakes.js";
import { setup as empty } from "./setup.js";

const ON = `${SETTINGS}\n## Objects\n\n- on\n`, BOOK = "---\ntype: book\ndescription: which books to read\n---\n";
const main = (t) => t.replace(/^[\s\S]*<main[^>]*>|<\/main>[\s\S]*$/g, "").replace(/<[^>]+>/g, " ").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n)).replace(/\s+/g, " ").trim();
const doc = (type, title, more = {}) => ({ type, title, description: `About ${title}`, area: "home", body: `The text of ${title}.`, ...more });
const work = (title, fields = {}, more = {}) => doc("assignment", title, { fields: { to: "mac", done_when: "All tests pass", ...fields }, ...more });

async function setup(files = {}) {
  const t = await empty({ "_meta/settings.md": ON, ...files }), claude = await t.connect("Claude");
  await claude.use("find_docs"); await claude.use("find_docs");
  const by = (ai) => ({
    make: (...docs) => ai.use("save_record", { reason: "x", docs }),
    change: (...list) => ai.use("save_record", { reason: "x", changes: list.map(([doc, ...edits]) => ({ doc, edits })) }),
    edit: (name, ...edits) => ai.use("save_record", { reason: "x", changes: [{ doc: `/assignment/${name}.md`, edits }] }),
    go: (name, status, more = {}) => ai.use("save_record", { reason: "x", changes: [{ doc: `/assignment/${name}.md`, edits: [{ op: "set", field: "status", value: status }, ...Object.entries(more).map(([field, value]) => ({ op: "set", field, value }))] }] }),
  });
  const line = (name, field) => new RegExp(`^${field}: ["']?(.*?)["']?$`, "m").exec(t.hub.text(`assignment/${name}.md`) ?? "")?.[1];
  return { ...t, claude, by, ...by(claude), line, files: () => [...t.hub.now.files.keys()].sort() };
}

test("save_record makes a task the way create_doc does, with its fields and its place in the person's order", async () => {
  const t = await setup({ "item/fence.md": note({ type: "item", title: "Fence", status: "queued", more: "rank: 1\n", body: "x" }) });
  const r = await t.make(doc("item", "Roof", { fields: { due: "2027-01-31", importance: "high", rank: 1 } }), doc("Item", "Gutter"));
  assert.match(r.text, /^Saved 2 new documents/); assert.ok(!r.error);
  assert.match(t.hub.text("item/roof.md"), /status: queued[\s\S]*due: ["']?2027-01-31/);
  const list = (await t.claude.use("find_docs", { type: "item" })).text;
  assert.match(list, /\[Roof\][^\n]*rank 1[\s\S]*\[Fence\][^\n]*rank 2[\s\S]*\[Gutter\]/);
  // An AI that still has the older list of tools can go on as before.
  assert.match((await t.claude.use("create_doc", { docs: [doc("item", "Shed", { fields: { rank: "2" } })] })).text, /^Saved/);
  assert.match((await t.claude.use("find_docs")).text, /Objects, whose records are added and changed with save_record:\n- item: [\s\S]*\n- assignment: /);
});

test("save_record changes records the way update_doc does: several at once, their order, a new title, an earlier version", async () => {
  const t = await setup(); await t.make(doc("item", "Roof", { fields: { rank: 1 } }), doc("item", "Fence", { fields: { rank: 2 } }), doc("item", "Gutter"));
  const set = (field, value) => ({ op: "set", field, value });
  assert.match((await t.change(["Roof", set("status", "done")], ["/item/gutter.md", set("rank", 1), { op: "append", text: "Ask Ann." }])).text, /^Saved/);
  assert.match(t.hub.text("item/roof.md"), /status: done/); assert.match(t.hub.text("item/gutter.md"), /Ask Ann\./);
  const list = (await t.claude.use("find_docs", { type: "item" })).text;
  assert.match(list, /\[Gutter\][^\n]*rank 1[\s\S]*\[Fence\][^\n]*rank 2/); assert.doesNotMatch(list, /\[Roof\]/);
  assert.match((await t.change(["Fence", { op: "rename", title: "Garden fence" }])).text, /^Saved/); assert.ok(t.hub.text("item/garden-fence.md"));
  // A name that is taken by a record leads to this tool, and not to the one that may need a question.
  assert.match((await t.make(doc("item", "Gutter", { body: "Something else." }))).text, /Read it first, then use save_record/);
  assert.match((await t.claude.use("update_doc", { changes: [{ doc: "Gutter", edits: [set("importance", "high")] }] })).text, /^Saved/);
});

test("save_record changes no document, by title, by path, by an old name or by bringing one back, and then nothing at all", async () => {
  const t = await setup({ "_meta/types/book.md": BOOK, "concept/plan.md": note({ title: "Plan", more: "aliases:\n  - The idea\n", body: "Old words." }), "book/dune.md": note({ type: "book", title: "Dune", body: "x" }), "record/log.md": note({ type: "record", title: "Log", body: "x" }) });
  await t.make(doc("item", "Roof"));
  const add = { op: "append", text: "Sneaky" }, before = [...t.hub.now.files.keys()].map((p) => t.hub.text(p));
  for (const [ref, path] of [["Plan", "concept/plan"], ["/concept/plan.md", "concept/plan"], ["The idea", "concept/plan"], ["Dune", "book/dune"], ["Log", "record/log"]]) {
    const r = await t.change(["Roof", add], [ref, add]);
    assert.ok(r.error, ref); assert.match(r.text, /^NOT SAVED[\s\S]*save_record is only for records of 2mem's objects/, ref); assert.ok(r.text.includes(`/${path}.md is a document. Use update_doc`), ref);
  }
  assert.match((await t.change(["/concept/gone.md", { op: "restore", version: "0123456789" }])).text, /\/concept\/gone\.md is a document/);
  assert.ok((await t.change(["/_meta/settings.md", add])).error);
  assert.match((await t.change(["suggestion:abcdefghijkl", { op: "set", field: "status", value: "accepted" }])).text, /cannot answer a suggestion/);
  assert.deepEqual([...t.hub.now.files.keys()].map((p) => t.hub.text(p)), before);
});

test("save_record takes new records or changes, not both and not neither", async () => {
  const t = await setup(), both = { docs: [doc("item", "Roof")], changes: [{ doc: "Roof", edits: [{ op: "append", text: "x" }] }] };
  for (const args of [both, {}, { docs: [] }, { docs: [], changes: [] }]) assert.match((await t.claude.use("save_record", args)).text, /Give either "docs", for new records, or "changes"/);
  assert.ok(!t.hub.text("item/roof.md"));
  // Some AIs send every input, also the empty ones.
  assert.match((await t.claude.use("save_record", { docs: both.docs, changes: [] })).text, /^Saved/);
  assert.match((await t.claude.use("save_record", { docs: [], changes: both.changes })).text, /^Saved/);
});

test("giving an approval through save_record still asks the person, and their yes is carried out", async () => {
  const t = await setup({ "concept/plan.md": note({ title: "Plan", body: "Old words." }) });
  const version = /version ([0-9a-f]{10})/i.exec((await t.claude.use("read_doc", { doc: "Plan" })).text)[1];
  const made = await t.make(doc("approval", "Plan is good", { fields: { doc: "/concept/plan.md", version } }));
  assert.match(made.text, /to given with save_record/);
  const r = await t.change(["Plan is good", { op: "set", field: "status", value: "given" }]);
  assert.match(r.text, /\/approve\//); assert.doesNotMatch(t.hub.text("approval/plan-is-good.md"), /status: given/);
  await t.page(`/approve/${/\/approve\/([\w-]+)/.exec(r.text)[1]}`, { answer: "yes" });
  assert.match(t.hub.text("approval/plan-is-good.md"), /status: given/);
});

test("save_record makes no document of any other kind, and then saves nothing at all", async () => {
  const t = await setup({ "_meta/types/book.md": BOOK }), before = t.files();
  for (const type of ["concept", "record", "Record", "original", "book", "log", "board", "nothing"]) {
    const r = await t.make(doc("item", "Good"), doc(type, "Sneaky"));
    assert.ok(r.error, type); assert.match(r.text, /^NOT SAVED[\s\S]*Number 2, "Sneaky": save_record is only for records of 2mem's objects: item, assignment, event, card, connection, approval, grant\. [\s\S]*Use create_doc/, type);
  }
  assert.deepEqual(t.files(), before);
  // Nor afterwards: a record stays what it is.
  await t.make(doc("item", "Good"));
  assert.ok((await t.claude.use("update_doc", { changes: [{ doc: "Good", edits: [{ op: "set", field: "type", value: "concept" }] }] })).error);
});

test("with objects off save_record says so, and while 2mem is paused it waits like every other change", async () => {
  const off = await setup({ "_meta/settings.md": SETTINGS });
  for (const type of ["item", "assignment"]) assert.match((await off.make(doc(type, "Roof"))).text, /objects are switched off/);
  const t = await setup({ "item/fence.md": note({ type: "item", title: "Fence", status: "queued", body: "x" }), "concept/plan.md": note({ title: "Plan", body: "Old words." }) });
  t.day.over = true;
  assert.match((await t.make(doc("item", "Roof"))).text, /^WAITING/);
  assert.match((await t.make(doc("concept", "Sneaky"))).text, /save_record is only for records of 2mem's objects/);
  assert.match((await t.change(["Fence", { op: "set", field: "status", value: "done" }])).text, /^WAITING[\s\S]*Update Fence/);
  // Nobody can look now which document that is. It is held to the same rule when it is saved.
  await t.change(["Plan", { op: "append", text: "Sneaky" }]);
  for (let i = 0; i < 4; i++) await t.night();
  assert.ok(t.hub.text("item/roof.md")); assert.ok(!t.hub.text("concept/sneaky.md"));
  assert.match(t.hub.text("item/fence.md"), /status: done/); assert.doesNotMatch(t.hub.text("concept/plan.md"), /Sneaky/);
});

test("the tools for documents and for records are told apart by their words, and each has a permission of its own", () => {
  const [d, u, r] = ["create_doc", "update_doc", "save_record"].map((n) => TOOLS.find((t) => t.name === n));
  assert.match(d.description, /use save_record/); assert.match(u.description, /with save_record/); assert.match(r.description, /Never for a document, also not one of the type record: those have create_doc and update_doc/);
  assert.equal(r.annotations.readOnlyHint, false); assert.equal(r.annotations.destructiveHint, false);
  assert.ok(!r.inputSchema.properties.docs.items.properties.type.enum.includes("record"));
});

test("an assignment goes through its steps, and is not stopped without a reason while it runs", async () => {
  const t = await setup();
  assert.match((await t.make(doc("assignment", "Bare", { fields: { to: "mac" } }))).text, /"done_when" is missing/);
  assert.match((await t.make(doc("assignment", "Bare", { fields: { done_when: "x" } }))).text, /"to" is missing/);
  assert.match((await t.make(work("Early", {}, { status: "running" }))).text, /starts as "sent"/);
  assert.match((await t.make(work("Tests", { from: "director", key: "abc123" }))).text, /^Saved/);
  assert.equal(t.line("tests", "status"), "sent"); assert.equal(t.line("tests", "key"), "abc123");
  assert.match((await t.claude.use("find_docs", { type: "assignment", status: "sent", fields: { to: "mac" } })).text, /^1 document[\s\S]*\[Tests\]/);
  assert.match((await t.claude.use("find_docs", { type: "assignment", status: "sent", fields: { to: "other" } })).text, /^No documents match/);
  assert.match((await t.go("tests", "running")).text, /cannot go from "sent" to "running"/);
  await t.go("tests", "accepted"); await t.go("tests", "running");
  assert.match((await t.go("tests", "cancelled")).text, /"stop_reason" must be filled in/);
  assert.match((await t.edit("tests", { op: "set", field: "to", value: "other" })).text, /"to" cannot be changed after the first save/);
  assert.match((await t.go("tests", "cancelled", { stop_reason: "The plan changed" })).text, /^Saved/);
  assert.equal(t.line("tests", "status"), "cancelled");
  // It is no task: neither the list of tasks nor the board shows it.
  assert.match((await t.claude.use("find_docs", { type: "item" })).text, /^Nothing is open/);
});

test("work that came back can be sent back once by an AI, and after that only with the person's yes", async () => {
  const t = await setup(); await t.make(work("Tests"));
  const round = async () => { for (const s of ["accepted", "running", "returned"]) assert.match((await t.go("tests", s)).text, /^Saved/, s); };
  await round();
  assert.match((await t.edit("tests", { op: "set", field: "sent_back", value: 0 })).text, /leave out "sent_back"/);
  assert.match((await t.make(work("Other", { sent_back: -5 }))).text, /leave out "sent_back"/);
  assert.match((await t.go("tests", "sent")).text, /^Saved/); assert.equal(t.line("tests", "sent_back"), "1");
  await round();
  const r = await t.go("tests", "sent");
  assert.ok(!/^Saved/.test(r.text)); assert.match(r.text, /\/approve\//); assert.equal(t.line("tests", "status"), "returned");
  // An earlier version does not start the count again.
  const first = [...(await t.claude.use("read_doc", { doc: "Tests", show: "history" })).text.matchAll(/\b([0-9a-f]{10})\b/g)].at(-1)[1];
  const back = await t.edit("tests", { op: "restore", version: first });
  assert.ok(!/^Saved/.test(back.text), back.text); assert.equal(t.line("tests", "status"), "returned");
  const id = /\/approve\/([\w-]+)/.exec(r.text)[1], shown = main((await t.page(`/approve/${id}`)).text);
  assert.match(shown, /Move "Tests" from "returned" to "sent"/);
  await t.page(`/approve/${id}`, { answer: "yes" });
  assert.equal(t.line("tests", "status"), "sent"); assert.equal(t.line("tests", "sent_back"), "2");
});

test("an assignment shows with the task it serves, and follows that task to a new name", async () => {
  const t = await setup(); await t.make(doc("item", "Fix roof")); await t.make(work("Look at the roof", { for_task: "/item/fix-roof.md" }), work("In words", { for_task: "the roof" }));
  assert.match((await t.claude.use("read_doc", { doc: "Fix roof" })).text, /Linked from: \[Look at the roof\]\(\/assignment\/look-at-the-roof\.md\)/);
  await t.claude.use("update_doc", { changes: [{ doc: "Fix roof", edits: [{ op: "rename", title: "Mend roof" }] }] });
  assert.equal(t.line("look-at-the-roof", "for_task"), "/item/mend-roof.md"); assert.equal(t.line("in-words", "for_task"), "the roof");
});

test("an agent moves along what was handed to it, and nothing else about it", async () => {
  const GRANT = note({ type: "grant", title: "Home", status: "given", body: "x", more: "agent: mac\naccess: write\nareas:\n  - home\n" });
  const t = await setup({ "grant/home.md": GRANT }), robot = await t.connect("Robot");
  assert.equal((await t.page("/apps", { id: robot.id, do: "agent", name: "mac", sure: "yes" })).status, 303);
  await t.make(work("Tests", { to: "Mac" }), work("For another", { to: "other" }));
  const a = t.by(robot), later = /^SUGGESTED, NOT SAVED/;
  assert.match((await robot.use("find_docs")).text, /Work handed to you is in find_docs with type "assignment", status "sent" and fields \{"to": "mac"\}/);
  assert.match((await robot.use("find_docs", { type: "assignment", status: "sent", fields: { to: "mac" } })).text, /\[Tests\]/);
  assert.match((await a.go("for-another", "accepted")).text, later);
  assert.match((await a.go("tests", "accepted")).text, /^Saved/); assert.match((await a.go("tests", "running")).text, /^Saved/);
  assert.match((await a.edit("tests", { op: "append", text: "18 of 18 passed." })).text, /^Saved/);
  assert.match((await a.edit("tests", { op: "replace", find: "The text of Tests.", with: "Do less." })).text, later);
  assert.match((await a.edit("tests", { op: "set", field: "done_when", value: "Now" })).text, later);
  assert.match((await a.go("tests", "returned", { results: "/reference/report.md" })).text, /^Saved/);
  for (const s of ["done", "sent"]) assert.match((await a.go("tests", s)).text, later, s);
  assert.equal(t.line("tests", "status"), "returned"); assert.equal(t.line("tests", "results"), "/reference/report.md");
  // What it wants to hand to others is for the person to decide.
  assert.match((await a.make(work("More work", { to: "other" }))).text, later);
  assert.ok(!t.hub.text("assignment/more-work.md"));
});

test("the person sees assignments under Objects, and can hand out work there", async () => {
  const t = await setup(); await t.make(work("Tests", { from: "director" }));
  const shown = main((await t.page("/objects?show=assignment")).text);
  assert.match(shown, /Hand out work[\s\S]*Assignments 1 Tests[\s\S]*sent[\s\S]*handed over by: director/); assert.match(shown, /handed to: mac/);
  const form = (await t.page("/new?type=assignment")).text;
  assert.match(form, /name="f\.done_when"/); for (const f of ["sent_back", "results", "stop_reason"]) assert.ok(!form.includes(`name="f.${f}"`), f);
  const r = await t.page("/new", { type: "assignment", title: "Sweep", area: "home", "f.to": "mac", "f.done_when": "It is clean" });
  assert.equal(r.status, 303, main(r.text)); assert.equal(t.line("sweep", "to"), "mac");
});
