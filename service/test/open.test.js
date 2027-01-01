// A document that is named to the owner is a link that opens it: in what an AI hears, under suggestions, and in the log.
import assert from "node:assert/strict";
import test from "node:test";
import { webAddress } from "../src/note.js";
import { SETTINGS, note } from "./fakes.js";
import { setup } from "./setup.js";

const WEB = "https://github.com/owner/notes/blob/main", HINT = /When you name a document to the person, always make it a link they can open/;
const FILES = {
  "_meta/settings.md": `${SETTINGS}\n## Ledger\n\n- on\n`, "concept/soil.md": note({ title: "Soil", body: "Clay near the shed." }), "concept/sand.md": note({ title: "Sand", body: "Dry." }),
  "grant/edit.md": note({ type: "grant", title: "Edit", status: "given", more: "agent: helper\naccess: write\nareas:\n  - home\n" }),
};
const link = (path, title) => `<a href="${WEB}/${path}" target="_blank" rel="noopener">${title}</a>`;
async function two() {
  const t = await setup(FILES), mine = await t.connect("Claude"), agent = await t.connect("Helper");
  await mine.use("find_docs");
  assert.equal((await t.page("/apps", { id: agent.id, do: "agent", name: "Helper", sure: "yes" })).status, 303);
  return { ...t, mine, agent };
}

test("the address of a document survives every file name, also inside a link written in a chat", () => {
  assert.equal(webAddress(WEB, "concept/a (b) #1?.md"), `${WEB}/concept/a%20%28b%29%20%231%3F.md`);
});

test("an answer that names a document says how to link to it, and one that names none does not", async () => {
  const t = await two();
  for (const [name, args] of [["find_docs", { query: "clay" }], ["read_doc", { doc: "Soil" }], ["create_doc", { reason: "x", docs: [{ type: "concept", title: "Loam", description: "Good soil.", area: "home", body: "Dark." }] }]]) {
    const { text } = await t.mine.use(name, args);
    assert.match(text, HINT, name); assert.ok(text.includes(`leading to ${WEB} followed by its path`), name);
  }
  assert.doesNotMatch((await t.mine.use("find_docs", { query: "zebra crossing" })).text, HINT);
});

test("a suggestion links to the documents it is about: on the page, where it is answered, and in the chat", async () => {
  const t = await two();
  const r = await t.agent.use("update_doc", { reason: "x", changes: [{ doc: "Soil", edits: [{ op: "append", text: "Wet." }] }] });
  assert.match(r.text, /^SUGGESTED, NOT SAVED/);
  const page = (await t.page("/suggestions?show=agents")).text;
  assert.ok(page.includes(`Document: ${link("concept/soil.md", "Soil")}`), page.slice(-3000));
  const [, ask] = /href="(\/approve\/[^"]+)"/.exec(page);
  assert.ok((await t.page(ask)).text.includes(`As it is now: ${link("concept/soil.md", "Soil")}`));
  assert.ok((await t.mine.use("find_docs", { type: "suggestion" })).text.includes(`Give the person this link with it: [Soil](${WEB}/concept/soil.md)`));
  // Confidential by now: the owner's own page still has the link, and a chat hears neither the name nor the address.
  await t.db.prepare("UPDATE documents SET confidential = 1 WHERE path = 'concept/soil.md'").run();
  assert.doesNotMatch((await t.mine.use("find_docs", { type: "suggestion" })).text, /soil/i);
  assert.ok((await t.page("/suggestions?show=agents")).text.includes(link("concept/soil.md", "Soil")));
});

test("what 2mem would tidy links to its documents on the page and in the chat, and an agent gets no link to what it may not see", async () => {
  const t = await setup({ ...FILES, "item/rake.md": note({ type: "item", title: "Rake", status: "suggested", body: "x" }), "concept/office.md": note({ title: "Office", area: "work", body: "x" }), "grant/brief.md": note({ type: "grant", title: "Brief", status: "given", more: "agent: helper\naccess: read\ntypes:\n  - suggestion\n" }) });
  const mine = await t.connect("Claude"), agent = await t.connect("Helper"); await mine.use("find_docs");
  const now = Math.floor(Date.now() / 1000), idea = (id, kind, strict) => t.db.prepare("INSERT INTO asks (id, app, kind, print, title, detail, args, shas, state, result, created, strict) VALUES (?1, 'upkeep', ?5, ?1, 'Compare two', 'They say the same.', '{}', ?2, 'suggested', '', ?3, ?4)").bind(id, JSON.stringify({ "concept/soil.md": "a", "concept/office.md": "b", "concept/gone.md": "c" }), now, strict, kind).run();
  await idea("idea-number-one", "advice", 0); await idea("idea-number-two", "join", 1);
  const both = `Documents: ${link("concept/office.md", "Office")}, ${link("concept/soil.md", "Soil")}`, turned = `Documents: ${link("concept/soil.md", "Soil")}, ${link("concept/office.md", "Office")}`;
  const page = (await t.page("/suggestions?show=tidy")).text; assert.equal(page.split(both).length + page.split(turned).length - 2, 2, "the small and the large one"); assert.ok(!page.includes("gone.md"));
  await t.db.prepare("INSERT INTO meta (k, v) VALUES ('tidy', ?)").bind(String(now)).run();
  const news = (await mine.use("find_docs", { query: "zebra crossing" })).text;
  assert.match(news, /for tidying up/); assert.ok(news.includes(`[Soil](${WEB}/concept/soil.md)`) && news.includes(`[Office](${WEB}/concept/office.md)`), news);
  assert.ok((await t.page("/suggestions?show=agents")).text.includes(link("item/rake.md", "Open it")));
  assert.equal((await t.page("/apps", { id: agent.id, do: "agent", name: "Helper", sure: "yes" })).status, 303);
  const brief = (await agent.use("find_docs", { type: "suggestion" })).text;
  assert.match(brief, /Compare two/); assert.ok(brief.includes(`this link with it: [Soil](${WEB}/concept/soil.md)`)); assert.ok(!brief.includes("Office"));
});

test("the log links a name that one document has, and leaves alone a name that two have or none", async () => {
  const t = await two();
  await t.mine.use("update_doc", { reason: "x", changes: [{ doc: "Soil", edits: [{ op: "append", text: "Wet." }] }, { doc: "Sand", edits: [{ op: "append", text: "Hot." }] }] });
  await t.db.prepare("INSERT INTO events (id, who, what, title, why, closed) VALUES (?, 'X', 'saved', 'Linked \"Soil\" to \"Sand\" and \"Gone <b>\"', '', 0)").bind(Date.now() + 1000).run();
  const log = async () => (await t.page("/log")).text;
  assert.match(await log(), new RegExp(`Linked (?:"|&#34;)${link("concept/soil.md", "Soil")}(?:"|&#34;) to (?:"|&#34;)${link("concept/sand.md", "Sand")}(?:"|&#34;) and &#34;Gone &#60;b&#62;&#34;`));
  // A save is written down with its path. One that is gone stays as it was written.
  await t.mine.use("update_doc", { reason: "x", changes: [{ doc: "Sand", edits: [{ op: "append", text: "Fine." }] }] });
  assert.match(await log(), new RegExp(`Update (?:"|&#34;)${link("concept/sand.md", "Sand")}`));
  await t.db.prepare("INSERT INTO events (id, who, what, title, why, closed) VALUES (?, 'X', 'saved', 'Delete concept/old.md', '', 0)").bind(Date.now() + 2000).run();
  assert.match(await log(), /Delete concept\/old\.md/);
  await t.db.prepare("UPDATE documents SET title = 'Soil' WHERE path = 'concept/sand.md'").run();
  assert.match(await log(), /Linked &#34;Soil&#34; to &#34;Sand&#34;/);
  // What an agent suggested is there by its name, and not by the name of a tool.
  await t.agent.use("update_doc", { reason: "x", changes: [{ doc: "/concept/soil.md", edits: [{ op: "append", text: "Deep." }] }] });
  assert.match((await log()).replace(/<[^>]+>/g, ""), /Suggested by HelperChange (?:"|&#34;)Soil/); assert.doesNotMatch(await log(), /update_doc/);
});
