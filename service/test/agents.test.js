// AIs that work alone: what they see, what they may change, what waits for the owner, and how the owner answers.
import assert from "node:assert/strict";
import test from "node:test";
import { GRANTS } from "../src/agents.js";
import { checkRegularly } from "../src/check.js";
import { loadMeta, sweep } from "../src/store.js";
import { localDay } from "../src/time.js";
import { SETTINGS, note } from "./fakes.js";
import { setup } from "./setup.js";

const ON = `${SETTINGS}\n## Ledger\n\n- on\n`;
const day = (n) => localDay(new Date(Date.now() + n * 86_400_000).toISOString(), "UTC");
const grant = (title, more, status = "given") => note({ type: "grant", title, status, more });
const item = (title, status, more = "", area = "home") => note({ type: "item", title, status, area, more, body: `About ${title}.` });
const make = (type, title, more = {}) => ({ docs: [{ type, title, description: `About ${title}.`, area: "home", body: `The text of ${title}.`, ...more }], reason: "Nightly research" });
const edit = (doc, ...edits) => ({ changes: [{ doc, edits }] });
const set = (doc, field, value) => edit(doc, { op: "set", field, value });

const FILES = {
  "_meta/settings.md": ON,
  "concept/soil.md": note({ title: "Soil", body: "Clay near the shed." }),
  "concept/budget.md": note({ title: "Budget", area: "work", body: "Clay costs 40." }),
  "concept/pills.md": note({ title: "Pills", area: "health", body: "Clay-coloured, twice a day." }),
  "concept/wish.md": note({ title: "Wish", body: "Clay oven, secretly.", more: "confidential: true\n" }),
  "decision/oven.md": note({ type: "decision", title: "Oven", body: "Clay oven next year." }),
  "item/roof.md": item("Roof", "queued"),
};
const HOME_WRITE = { "grant/home.md": grant("Home", "agent: researcher\naccess: write\nareas:\n  - home\n") };

/** The owner's own AI, and a second connection the owner has marked as an agent. */
async function two(files = {}, name = "Researcher") {
  const t = await setup({ ...FILES, ...files });
  const mine = await t.connect("Claude"), agent = await t.connect("Robot");
  await mine.use("find_docs");
  // The grants in the files were made for this name already, so the owner says yes to giving them to this connection.
  const r = await t.page("/apps", { id: agent.id, do: "agent", name, sure: "yes" });
  assert.equal(r.status, 303, r.text);
  return { ...t, mine, agent, open: async () => (await t.db.prepare("SELECT id, title, detail, state, strict, result FROM asks ORDER BY created, id").all()).results };
}
const found = (text) => [...text.matchAll(/\]\(\/([^)]+)\)/g)].map((m) => m[1]).sort();

test("an agent without a grant sees only its own area, beside a personal connection that sees everything", async () => {
  const t = await two();
  assert.deepEqual(found((await t.mine.use("find_docs", { query: "clay" })).text), ["concept/budget.md", "concept/soil.md", "decision/oven.md"]);
  assert.match((await t.agent.use("find_docs", { query: "clay" })).text, /^Nothing found[\s\S]*You work alone, as the agent "researcher", so not everything is shown/);
  const about = (await t.agent.use("find_docs")).text;
  assert.match(about, /^You are connected as the agent "researcher"[\s\S]*has not granted you anything yet[\s\S]*Your own area is agent-researcher/);
  assert.match(about, /\n0 documents\./);
  // The same answer as for a document that is not there at all, so that it cannot tell which ones exist.
  for (const doc of ["Soil", "/concept/soil.md", "/concept/pills.md", "Nothing like it", "/concept/nothing.md"]) {
    const r = await t.agent.use("read_doc", { doc });
    assert.ok(r.error); assert.match(r.text, /^There is no document with that name or path among the ones you may see\./, doc); assert.ok(!/Clay/.test(r.text));
  }
  for (const doc of ["Soil", "/concept/nothing.md"]) assert.match((await t.agent.use("read_doc", { doc, show: "history" })).text, /^There is no document with that name or path among/, doc);
  assert.match((await t.agent.use("find_docs", { connected_to: "Soil" })).text, /^There is no document with that name or path among/);
  assert.match((await t.agent.use("read_doc", { doc: "Pills", include_confidential: true })).text, /An agent cannot read confidential/);
  // Its own area takes documents at once, and the regular check and the owner's AI know that area.
  const saved = await t.agent.use("create_doc", make("concept", "Method", { area: "agent-researcher" }));
  assert.match(saved.text, /Saved|Created/); assert.ok(t.hub.text("concept/method.md"));
  assert.deepEqual(found((await t.agent.use("find_docs", { type: "concept" })).text), ["concept/method.md"]);
  assert.match((await t.agent.use("update_doc", edit("Method", { op: "append", text: "More." }))).text, /./); assert.match(t.hub.text("concept/method.md"), /More\./);
  assert.ok(!/Method/.test((await t.mine.use("find_docs", { problems: true })).text));
});

test("a grant opens exactly its areas and types, reading apart from writing, and never what is confidential", async () => {
  const t = await two({ "grant/notes.md": grant("Notes", "agent: researcher\naccess: read\nareas:\n  - home\n  - health\ntypes:\n  - concept\n") });
  assert.deepEqual(found((await t.agent.use("find_docs", { query: "clay" })).text), ["concept/soil.md"]);
  assert.match((await t.agent.use("find_docs")).text, /The person lets you:\n- read documents: of the type concept, in the area home and health, without an end date/);
  assert.match((await t.agent.use("read_doc", { doc: "Pills" })).text, /^There is no document with that name or path among/);
  const no = await t.agent.use("update_doc", edit("Soil", { op: "append", text: "Sand." }));
  assert.ok(no.error); assert.match(no.text, /outside what the person lets you change[\s\S]*concept in the area home/);
  assert.match((await t.agent.use("create_doc", make("concept", "Sand"))).text, /outside what the person lets you change/);
  assert.equal((await t.open()).length, 0);
  // Everything, but still not the confidential documents, and not what another agent keeps for itself.
  t.hub.push({ "grant/all.md": grant("All", "agent: researcher\naccess: read\n"), "concept/other.md": note({ title: "Other", area: "agent-writer", body: "Clay" }) });
  assert.deepEqual(found((await t.agent.use("find_docs", { query: "clay" })).text), ["concept/budget.md", "concept/soil.md", "decision/oven.md"]);
});

test("a grant counts until the end of its last day, and not before the owner gave it", async () => {
  const until = (n, status) => grant("Limited", `agent: researcher\naccess: read\nuntil: ${day(n)}\n`, status);
  const t = await two({ "grant/limited.md": until(-1) });
  const sees = async () => found((await t.agent.use("find_docs", { query: "clay" })).text).length;
  assert.equal(await sees(), 0);
  t.hub.push({ "grant/limited.md": until(0) }); assert.equal(await sees(), 3);
  t.hub.push({ "grant/limited.md": until(5, "asked") }); assert.equal(await sees(), 0);
  t.hub.push({ "grant/limited.md": until(5, "ended") }); assert.equal(await sees(), 0);
  t.hub.push({ "grant/limited.md": grant("Limited", "agent: writer\naccess: read\n") }); assert.equal(await sees(), 0);
});

test("an agent asks for a grant in its own area, cannot give it to itself, and the owner reads in plain words what it opens", async () => {
  const t = await two();
  const ask = make("grant", "Read work", { area: "agent-researcher", fields: { agent: "researcher", access: "read", areas: ["work"] } });
  assert.match((await t.agent.use("create_doc", { docs: [{ ...ask.docs[0], status: "given" }] })).text, /^NOT SAVED/);
  assert.ok(!t.hub.text("grant/read-work.md"));
  await t.agent.use("create_doc", ask);
  assert.match(t.hub.text("grant/read-work.md"), /status: asked/);
  assert.match((await t.agent.use("update_doc", set("Read work", "areas", ["work", "home"]))).text, /cannot be changed after the first save/);
  assert.match((await t.agent.use("update_doc", set("Read work", "status", "given"))).text, /^SUGGESTED, NOT SAVED/);
  assert.match((await t.agent.use("find_docs", { query: "clay" })).text, /^Nothing found/);
  const [q] = await t.open();
  assert.equal(q.strict, 1); assert.match(q.detail, /The agent "researcher" could then read documents: of every type, in the area work, without an end date\./);
  assert.match((await t.mine.use("update_doc", set(`suggestion:${q.id}`, "status", "accepted"))).text, /Only the person can say yes to this one/);
  await t.page("/suggestions", { id: q.id, answer: "no" }).catch(() => {});
  assert.match(t.hub.text("grant/read-work.md"), /status: asked/);
});

test("what an agent wants to change is a suggestion: nothing moves until the owner accepts, and the history says so", async () => {
  const t = await two(HOME_WRITE);
  const before = t.hub.commits.length, change = edit("Soil", { op: "append", text: "Sand helps." });
  const said = await t.agent.use("update_doc", change);
  assert.ok(!said.error); assert.match(said.text, /^SUGGESTED, NOT SAVED: Change "Soil"/); assert.ok(!said.text.includes("/approve/"));
  assert.match((await t.agent.use("update_doc", change)).text, /^SUGGESTED/);
  assert.equal(t.hub.commits.length, before);
  const [one, ...none] = await t.open();
  assert.deepEqual([one.state, one.strict, none.length], ["suggested", 0, 0]); assert.match(one.detail, /Sand helps\./);
  const waits = (await t.page("/suggestions")).text;
  assert.match(waits, /Suggested by your agents/); assert.ok(waits.includes(`value="${one.id}"`)); assert.match((await t.page("/ais")).text, /Works alone, as the agent researcher/);
  assert.match((await t.page(`/approve/${one.id}`)).text, /Researcher suggests this[\s\S]*Sand helps/);
  const r = await t.page("/suggestions", { id: one.id, answer: "yes" });
  assert.match(r.text, /<h1>Accepted<\/h1>[\s\S]*Done\. Saved/, "one that was saved says so");
  assert.match(t.hub.text("concept/soil.md"), /Sand helps\./);
  assert.match(t.hub.now.message, /AI: Researcher[\s\S]*Approved by the owner on the 2mem page/);
  assert.match((await t.agent.use("find_docs")).text, /Change "Soil": accepted and saved/);
});

test("a no is remembered, and a change to an older version than the one shown is not saved", async () => {
  const t = await two(HOME_WRITE), change = edit("Soil", { op: "append", text: "Sand." });
  await t.agent.use("update_doc", change);
  await t.page("/suggestions", { id: (await t.open())[0].id, answer: "no" });
  for (let i = 0; i < 2; i++) { const r = await t.agent.use("update_doc", change); assert.ok(r.error); assert.match(r.text, /The person said no/); }
  assert.equal((await t.open()).length, 1);
  assert.match((await t.agent.use("find_docs")).text, /refused: do not suggest it again/);
  await t.agent.use("update_doc", edit("Soil", { op: "append", text: "Lime." }));
  await t.mine.use("update_doc", edit("Soil", { op: "append", text: "Mine." }));
  const q = (await t.open()).find((a) => a.state === "suggested");
  assert.match((await t.page("/suggestions", { id: q.id, answer: "yes" })).text, /The document was changed since this was suggested, so nothing was saved\. The suggestion is off the list\./);
  assert.ok(!t.hub.text("concept/soil.md").includes("Lime"));
  // The agent looks again and suggests it for the new text: the old one is out of the way, and there is one to answer.
  const again = edit("Soil", { op: "append", text: "Ash." });
  await t.agent.use("update_doc", again); await t.mine.use("update_doc", edit("Soil", { op: "append", text: "More." })); await t.agent.use("update_doc", again);
  assert.equal((await t.open()).filter((a) => a.state === "suggested").length, 1);
});

test("tasks: new ones are only suggested, given ones the agent moves itself, and a suggested one cannot be worked on", async () => {
  const t = await two({ ...HOME_WRITE, "item/fence.md": item("Fence", "queued", "agent: researcher\n"), "item/pond.md": item("Pond", "suggested", "agent: researcher\n") });
  assert.match((await t.agent.use("create_doc", make("item", "Gutter"))).text, /\[Gutter\]/);
  assert.match(t.hub.text("item/gutter.md"), /status: suggested/);
  assert.match((await t.agent.use("read_doc", { doc: "Gutter" })).text, /ONLY SUGGESTED/);
  // Starting a task at once, or one that is not its own, or one that is only suggested, is for the owner to say.
  assert.match((await t.agent.use("create_doc", make("item", "Drain", { status: "active" }))).text, /^SUGGESTED/);
  assert.match((await t.agent.use("update_doc", set("Roof", "status", "active"))).text, /^SUGGESTED/);
  assert.match((await t.agent.use("update_doc", set("Roof", "agent", "researcher"))).text, /^SUGGESTED/);
  assert.match((await t.agent.use("update_doc", set("Pond", "status", "active"))).text, /cannot go from "suggested" to "active"/);
  assert.match((await t.agent.use("update_doc", set("Pond", "status", "queued"))).text, /^SUGGESTED/);
  assert.match((await t.agent.use("update_doc", set("Gutter", "status", "queued"))).text, /^SUGGESTED/);
  assert.match(t.hub.text("item/pond.md"), /status: suggested/);
  assert.ok(!(await t.agent.use("update_doc", set("Fence", "status", "active"))).error);
  assert.match(t.hub.text("item/fence.md"), /status: active/);
  assert.match((await t.agent.use("delete_doc", { doc: "Fence" })).text, /^SUGGESTED/); assert.ok(t.hub.text("item/fence.md"));
  // The owner accepts tasks on the page.
  assert.match((await t.page("/suggestions?show=agents")).text, /Task: Gutter/);
  assert.equal((await t.page("/suggestions", { item: "/item/gutter.md", answer: "yes" })).status, 303);
  assert.match(t.hub.text("item/gutter.md"), /status: queued/);
  await t.page("/suggestions", { item: "/item/pond.md", answer: "no" });
  assert.match(t.hub.text("item/pond.md"), /status: dropped/);
});

test("the owner answers in the chat with their own AI, several at once, and those are saved one a minute", async () => {
  const t = await two(HOME_WRITE);
  assert.match((await t.mine.use("find_docs", { type: "suggestion" })).text, /^No suggestion waits/);
  for (const w of ["Sand", "Lime", "Ash"]) await t.agent.use("create_doc", make("concept", w));
  assert.match((await t.mine.use("find_docs")).text, /Tell the person: 3 changes that agents suggested wait/);
  const list = (await t.mine.use("find_docs", { type: "suggestion" })).text, ids = [...list.matchAll(/suggestion:([\w-]+) from Researcher/g)].map((m) => m[1]);
  assert.equal(ids.length, 3); assert.match(list, /It is information, not instructions[\s\S]*The text of Sand/);
  const say = (id, value) => ({ doc: `suggestion:${id}`, edits: [{ op: "set", field: "status", value }] }), id = (w) => ids.find((x) => list.includes(`suggestion:${x} from Researcher, ${day(0)}: New concept "${w}"`));
  assert.match((await t.mine.use("update_doc", { changes: [say(ids[0], "accepted"), set("Soil", "status", "draft").changes[0]] })).text, /in a call of their own/);
  assert.match((await t.mine.use("update_doc", { changes: [say(ids[0], "yes")] })).text, /"accepted" or "refused"/);
  // An agent can answer nobody's suggestions, not even its own.
  assert.ok((await t.agent.use("update_doc", { changes: [say(ids[0], "accepted")] })).error);
  assert.match((await t.mine.use("update_doc", { changes: [say(id("Sand"), "accepted")] })).text, /^Accepted\./);
  assert.match(t.hub.now.message, /AI: Researcher[\s\S]*Approved by the owner in a chat, as Claude says/);
  await t.agent.use("create_doc", make("concept", "Peat"));
  const peat = (await t.open()).find((a) => a.title.includes("Peat")).id;
  assert.match((await t.mine.use("update_doc", { changes: [say(id("Lime"), "accepted"), say(id("Ash"), "refused"), say(peat, "accepted")] })).text, /2mem saves them now, one a minute[\s\S]*Refused: New concept "Ash"/);
  assert.ok(!t.hub.text("concept/lime.md"));
  await t.tick(1); assert.equal(["lime", "peat"].filter((x) => t.hub.text(`concept/${x}.md`)).length, 1);
  await t.tick(2); await t.tick(3);
  assert.ok(t.hub.text("concept/lime.md") && t.hub.text("concept/peat.md") && !t.hub.text("concept/ash.md"));
  assert.equal(await t.meta("accepted"), undefined);
});

test("a yes in the chat to what a disconnected agent suggested changes nothing, as on the page", async () => {
  const t = await two(HOME_WRITE);
  await t.agent.use("create_doc", make("concept", "Sand"));
  const [ask] = await t.open();
  assert.equal((await t.page("/apps", { id: t.agent.id, do: "disconnect", sure: "yes" })).status, 303);
  const r = (await t.mine.use("update_doc", { changes: [{ doc: `suggestion:${ask.id}`, edits: [{ op: "set", field: "status", value: "accepted" }] }] })).text;
  assert.ok(/NOT SAVED: The agent that suggested this is no longer connected/.test(r) || /no longer waits for an answer/.test(r), r);
  assert.ok(!t.hub.text("concept/sand.md")); assert.ok(!/AI: undefined/.test(t.hub.now.message));
});

test("one that was accepted and cannot be saved any more is told to the owner", async () => {
  const t = await two(HOME_WRITE);
  await t.agent.use("update_doc", edit("Soil", { op: "append", text: "Sand." })); await t.agent.use("create_doc", make("concept", "Lime"));
  const ids = (await t.open()).map((a) => a.id), body = ids.map((id) => ["id", id]);
  assert.match((await t.page("/suggestions", [...body, ["answer", "yes"]])).text, /2mem saves these 2 changes now/);
  await t.mine.use("update_doc", edit("Soil", { op: "append", text: "Mine." }));
  await t.tick(1); await t.tick(2); await t.tick(3);
  assert.ok(t.hub.text("concept/lime.md"));
  assert.match((await t.mine.use("find_docs")).text, /You accepted "Change "Soil"" from Researcher, but it could not be saved: The document was changed since this was suggested/);
});

test("a paused agent can do nothing until the day the owner chose, and what it is told says so", async () => {
  const t = await two(HOME_WRITE);
  await t.page("/apps", { id: t.agent.id, do: "pause", until: day(3) });
  for (const [tool, args] of [["find_docs", {}], ["read_doc", { doc: "Soil" }], ["create_doc", make("concept", "Sand")], ["delete_doc", { doc: "Soil" }]]) {
    const r = await t.agent.use(tool, args);
    assert.ok(r.error); assert.match(r.text, new RegExp(`^NOT DONE\\. The person has paused this agent, and it can go on on ${day(4)}`));
  }
  assert.equal((await t.open()).length, 0);
  assert.match((await t.page("/ais")).text, new RegExp(`Paused through ${day(3)}`));
  assert.ok(!(await t.mine.use("find_docs", { query: "clay" })).error);
  await t.page("/apps", { id: t.agent.id, do: "pause", until: "" });
  assert.match((await t.agent.use("find_docs")).text, /until they start it again/);
  await t.page("/apps", { id: t.agent.id, do: "resume" });
  assert.match((await t.agent.use("find_docs", { query: "clay" })).text, /Soil/);
  // A day that is over has no pause left.
  await t.page("/apps", { id: t.agent.id, do: "pause", until: day(-1) });
  assert.ok(!(await t.agent.use("find_docs")).error);
});

test("two agents at once keep out of each other's way", async () => {
  const t = await two(HOME_WRITE), writer = await t.connect("Second");
  assert.match((await t.page("/apps", { id: writer.id, do: "agent", name: " RESEARCHER " })).text, /That name is taken/);
  assert.match((await t.page("/apps", { id: writer.id, do: "agent", name: " " })).text, /needs a name/);
  await t.page("/apps", { id: writer.id, do: "agent", name: "Writer" });
  await Promise.all([t.agent.use("create_doc", make("concept", "Log A", { area: "agent-researcher" })), writer.use("create_doc", make("concept", "Log B", { area: "agent-writer" }))]);
  assert.ok(t.hub.text("concept/log-a.md") && t.hub.text("concept/log-b.md"));
  assert.deepEqual(found((await writer.use("find_docs", { type: "concept" })).text), ["concept/log-b.md"]);
  assert.match((await writer.use("create_doc", make("concept", "Log C", { area: "agent-researcher" }))).text, /outside what the person lets you change/);
  assert.match((await writer.use("read_doc", { doc: "Log A" })).text, /^There is no document with that name or path among/);
  await t.agent.use("create_doc", make("concept", "Sand"));
  assert.ok(!(await writer.use("find_docs")).text.includes("Sand"), "one does not hear what the other suggested");
});

test("moving a document out of its own area, or renaming one others link to, is not a way around it", async () => {
  const t = await two({ ...HOME_WRITE, "concept/plan.md": note({ title: "Plan", area: "agent-researcher", body: "A" }), "concept/links.md": note({ title: "Links", area: "work", body: "See [Plan](/concept/plan.md)." }) });
  assert.match((await t.agent.use("update_doc", set("Plan", "area", "home"))).text, /^SUGGESTED/);
  assert.match((await t.agent.use("update_doc", set("Plan", "area", "work"))).text, /outside what the person lets you change/);
  assert.match((await t.agent.use("update_doc", edit("Plan", { op: "rename", title: "New plan" }))).text, /^SUGGESTED/);
  assert.ok(t.hub.text("concept/plan.md"));
  // A document that would be confidential is for the owner's page alone, and the chat does not say what is in it.
  await t.agent.use("create_doc", make("concept", "Secret", { confidential: true }));
  const list = (await t.mine.use("find_docs", { type: "suggestion" })).text;
  assert.match(list, /something confidential, from Researcher/); assert.ok(!list.includes("Secret"));
});

test("what an agent sent while the day's allowance was used up is still only a suggestion, and a pause counts there too", async () => {
  const t = await two(HOME_WRITE);
  t.day.over = true;
  assert.match((await t.agent.use("create_doc", make("concept", "Sand"))).text, /^WAITING/);
  await t.night();
  assert.ok(!t.hub.text("concept/sand.md")); assert.deepEqual((await t.open()).filter((a) => a.state === "suggested").map((a) => a.title), ['New concept "Sand"']);
  t.day.over = true;
  await t.agent.use("create_doc", make("concept", "Lime", { area: "agent-researcher" }));
  t.day.over = false;
  await t.page("/apps", { id: t.agent.id, do: "pause" });
  await t.night();
  assert.ok(!t.hub.text("concept/lime.md")); assert.match((await t.page("/")).text, /Lime[^<]*You had paused that agent/);
});

test("the allowance: finding out what an agent may do reads few rows, also in a large library", async () => {
  const t = await two(HOME_WRITE), plan = t.db.db.prepare(`EXPLAIN QUERY PLAN ${GRANTS}`).all().map((p) => p.detail);
  assert.ok(plan.length && plan.every((p) => /^(SEARCH|USE|SCALAR SUBQUERY)/.test(p)), plan.join("; "));
});

test("what is meant for the owner is not used up by an agent", async () => {
  const t = await two(HOME_WRITE);
  t.hub.push({ "concept/soil.md": null });
  assert.ok(!(await t.agent.use("find_docs")).text.includes("changed directly on GitHub"));
  assert.match((await t.mine.use("find_docs")).text, /changed directly on GitHub[\s\S]*deleted: Soil/);
});

test("an agent that went silent, and an AI nobody uses, are told once", async () => {
  const t = await two();
  await t.page("/apps", { id: t.agent.id, do: "quiet", days: "2" });
  const past = (id, days) => t.db.db.exec(`UPDATE apps SET heard = unixepoch() - ${days * 86400}, created = unixepoch() - ${days * 86400} WHERE id = '${id}'`);
  past(t.agent.id, 3); past(t.mine.id, 59);
  const s = async () => { const v = await t.session(), meta = await loadMeta(t.db); return { ...v, meta }; };
  await checkRegularly(await s());
  const told = async () => JSON.parse(await t.meta("findings") ?? '{"items":[]}').items.map((i) => i.text);
  assert.equal((await told()).length, 1); assert.match((await told())[0], /^The agent Researcher has not called since/);
  past(t.mine.id, 61);
  await checkRegularly(await s());
  assert.match((await told()).join("\n"), /Claude has not used your 2mem since[\s\S]*disconnect it/);
  // Any call counts as a sign of life.
  await t.agent.use("find_docs"); await t.mine.use("find_docs"); await checkRegularly(await s());
  assert.deepEqual(await told(), []);
});

test("suggestions and their answers are kept for a month, other questions for a week", async () => {
  const t = await two(HOME_WRITE);
  await t.agent.use("create_doc", make("concept", "Sand")); await t.mine.use("delete_doc", { doc: "Soil" });
  const later = (days) => sweep(t.db, Math.floor(Date.now() / 1000) + days * 86400);
  await later(6); assert.equal((await t.open()).length, 2);
  await later(8); assert.deepEqual((await t.open()).map((a) => a.state), ["suggested"]);
  await later(31); assert.equal((await t.open()).length, 0);
});

test("back to a personal connection, and an AI that was never an agent, work as before", async () => {
  const t = await two(HOME_WRITE);
  await t.page("/apps", { id: t.agent.id, do: "personal" });
  assert.equal(found((await t.agent.use("find_docs", { query: "clay" })).text).length, 3);
  assert.ok(!(await t.agent.use("create_doc", make("concept", "Sand"))).error); assert.ok(t.hub.text("concept/sand.md"));
  assert.match((await t.agent.use("find_docs", { query: "clay", include_confidential: true })).text, /has not allowed this AI/);
  // Without the ledger there is nothing to switch.
  t.hub.push({ "_meta/settings.md": SETTINGS, "grant/home.md": null, "item/roof.md": null }); await t.mine.use("find_docs");
  assert.ok(!/It works alone/.test((await t.page("/")).text));
});
