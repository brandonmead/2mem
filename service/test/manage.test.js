// The pages behind the menu: settings with switches, the ledger, the log, possible links side by side, and new documents.
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { typeFile, valuesOf, withSettings } from "../src/forms.js";
import { parseSettings } from "../src/note.js";
import { STARTER } from "../src/starter.js";
import { SETTINGS, note } from "./fakes.js";
import { setup as empty } from "./setup.js";

/** A 2mem that has read all its documents, with one AI. */
async function setup(files) {
  const t = await empty(files), claude = await t.connect("Claude");
  for (let i = 0; i <= Object.keys(files).length / 20 + 1; i++) await claude.use("find_docs", {});
  return { ...t, claude };
}

const ON = `${SETTINGS}\n## Ledger\n\n- on\n`, PATH = "_meta/settings.md";
const main = (t) => t.replace(/^[\s\S]*<main[^>]*>|<\/main>[\s\S]*$/g, "").replace(/<[^>]+>/g, " ").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n)).replace(/\s+/g, " ").trim();
const plain = (t) => t.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n));
const versionIn = (t) => /name="version" value="([^"]*)"/.exec(t)[1];
const hiddenIn = (t) => [...t.matchAll(/<input type="hidden" name="([^"]*)" value="([^"]*)">/g)].map(([, k, v]) => [plain(k), plain(v)]);
/** Everything a browser would send from the settings form, with some of it changed. */
function filled(text, change = {}) {
  const form = /<form method="post" action="\/settings" data-watch>[\s\S]*?<\/form>/.exec(text)[0], out = [];
  for (const [tag] of form.matchAll(/<input[^>]*>|<select[\s\S]*?<\/select>/g)) {
    const name = plain(/ name="([^"]*)"/.exec(tag)?.[1] ?? "");
    if (!name || (/type="(?:checkbox|radio)"/.test(tag) && !/ checked/.test(tag))) continue;
    out.push([name, plain(tag.startsWith("<select") ? (/<option value="([^"]*)" selected/.exec(tag) ?? /<option value="([^"]*)"/.exec(tag))[1] : / value="([^"]*)"/.exec(tag)?.[1] ?? "")]);
  }
  for (const [k, v] of Object.entries(change)) { const at = out.find(([n]) => n === k); if (at && !Array.isArray(v)) at[1] = v; else out.push(...[v].flat().map((x) => [k, x])); }
  return out;
}

test("a changed setting changes its own line, and nothing else in the text", () => {
  const text = "# Mine\n\nMy own words.\n\n## Areas\n\nAbout the areas.\n\n- home: house\n- **Work**: job\n- health (confidential): medical\n\nMore words.\n\n## Regular check\n\nHow often.\n\n- daily\n\n## My notes\n\n- keep me\n";
  assert.equal(withSettings(text, {}), text);
  assert.equal(withSettings(text, { every: "weekly" }), text.replace("- daily", "- weekly"));
  assert.equal(withSettings(text, { areas: { home: { about: "house", confidential: true } } }), text.replace("- home: house", "- home (confidential): house"));
  assert.equal(withSettings(text, { add: [{ name: "Garden & Shed", about: "plants", confidential: false }] }), text.replace("medical\n", "medical\n- garden-shed: plants\n"));
  assert.equal(withSettings(text, { remove: ["work"] }), text.replace("- **Work**: job\n", ""));
  assert.equal(withSettings(text, { ledger: "on" }), `${text.trimEnd()}\n\n## Objects\n\n- on\n`);
  const all = withSettings(text, { ledger: "on", upkeep: "monthly", learn: false, exact: false, priorities: { record: "lower", "area work": "excluded" }, limits: { calls: 60, active: 3, suggestions: 20 } });
  const p = parseSettings(all);
  assert.deepEqual([p.ledger, p.upkeep, p.priorities, p.limits], ["on", { every: "monthly", learn: false, exact: false }, { record: "lower", "area work": "excluded" }, { calls: 60 }], "a limit that is the usual one is not written down");
  assert.ok(all.includes("- keep me") && all.includes("My own words."));
  assert.deepEqual(parseSettings(withSettings(all, { priorities: { record: "" } })).priorities, { "area work": "excluded" });
});

test("a change that cannot be written safely is refused, and an area never opens by itself", () => {
  const text = "## Areas\n\n- home: house\n- Confidential clients: papers\n";
  assert.ok(valuesOf(text).areas.find((a) => a.fixed), "a line that closes two names is left to the text");
  assert.equal(withSettings(text, { every: "daily" }), text);
  assert.throws(() => withSettings(text, { add: [{ name: "confidential papers", about: "", confidential: false }] }), /Nothing was saved/);
  assert.throws(() => withSettings(text, { add: [{ name: "home", about: "", confidential: true }] }), /in your list already/);
  for (const odd of ["- home : house", "* home", "- home: house\r\n- health [Confidential]: x", "- health, confidential\n- home"]) {
    const t = `## Areas\n\n${odd}\n`, was = valuesOf(t), now = valuesOf(withSettings(t, { ledger: "on", areas: Object.fromEntries(was.areas.map((a) => [a.name, { about: a.about, confidential: a.confidential }])) }));
    assert.deepEqual(now.areas, was.areas, odd);
  }
});

test("the settings page: saving it unchanged changes nothing, and each switch does what it says", async () => {
  const t = await setup({ [PATH]: ON }), before = t.hub.text(PATH);
  let page = await t.page("/settings");
  assert.match(main(page.text), /Home Objects Suggestions Log AIs Settings Help Settings/);
  assert.equal((await t.page("/settings", filled(page.text))).status, 303);
  assert.equal(t.hub.text(PATH), before);
  const change = { every: "weekly", upkeep: "off", "first record": "lower", "limit calls": "50", new: "garden", "new-about": "plants", "new-who": "closed" };
  assert.equal((await t.page("/settings", filled(page.text, change))).status, 303);
  const p = parseSettings(t.hub.text(PATH));
  assert.deepEqual([p.every, p.upkeep.every, p.priorities.record, p.limits.calls, p.areas.find((a) => a.name === "garden")], ["weekly", "off", "lower", 50, { name: "garden", about: "plants", confidential: true }]);
  // The page that was open before the change can no longer be saved, so that it does not undo the change.
  const late = await t.page("/settings", filled(page.text, { every: "off" }));
  assert.match(main(late.text), /changed somewhere else/);
  assert.equal(parseSettings(t.hub.text(PATH)).every, "weekly");
  page = await t.page("/settings");
  assert.match(page.text, /<option value="weekly" selected>/);
});

test("opening a confidential area from the form is asked once more", async () => {
  const t = await setup({ [PATH]: ON }), page = await t.page("/settings");
  const closed = parseSettings(ON).areas.find((a) => a.confidential).name;
  const ask = await t.page("/settings", filled(page.text, { [`who ${closed}`]: "open" }));
  assert.match(main(ask.text), new RegExp(`No longer confidential: ${closed}`));
  assert.equal(t.hub.text(PATH), ON);
  const fields = hiddenIn(ask.text);
  const back = await t.page("/settings", [...fields, ["edit", "yes"]]);
  assert.match(main(back.text), /Nothing has changed yet\. What you filled in is still here/);
  assert.deepEqual(filled(back.text).find(([k]) => k === `who ${closed}`), [`who ${closed}`, "open"]);
  assert.equal(t.hub.text(PATH), ON);
  assert.equal((await t.page("/settings", [...fields, ["sure", "yes"]])).status, 303);
  assert.equal(parseSettings(t.hub.text(PATH)).areas.find((a) => a.name === closed).confidential, false);
});

test("the settings form: a refusal keeps what was filled in, and old lines do not stand in the way", async () => {
  const long = "word ".repeat(100).trim(), text = `# S\n\n## Areas\n\n- home: ${long}\n- work: job\n- health (confidential): medical\n- work (confidential): secret job\n\n## Regular check\n\nOff means that nobody looks.\n\n- daily\n\n## Search priority\n\n- area work: higher\n- gone-type: lower\n- item: higher\n`;
  const t = await setup({ [PATH]: text }), page = await t.page("/settings");
  assert.equal(valuesOf(text).areas.find((a) => a.name === "work").confidential, true, "listed twice: the closed one counts");
  // A new area without a usable name: the rest is still there.
  const no = await t.page("/settings", filled(page.text, { new: "!!!", "new-about": "plants", every: "weekly", "limit calls": "77", "about work": "my new job" }));
  assert.match(main(no.text), /has no name that 2mem can use/);
  const kept = Object.fromEntries(filled(no.text));
  assert.deepEqual([kept.every, kept["limit calls"], kept["about work"]], ["weekly", "77", "my new job"]);
  assert.equal(t.hub.text(PATH), text);
  // Taking an area away takes its place in searches away too, and so does a type that is no more.
  assert.equal((await t.page("/settings", [...filled(page.text, { every: "weekly" }), ["gone", "work"]])).status, 303);
  const now = t.hub.text(PATH);
  assert.ok(!/work|gone-type/.test(now), now);
  assert.ok(now.includes(`- home: ${long}\n`), "a long description is not cut");
  assert.match(now, /Off means that nobody looks\.\n\n- weekly\n/);
  assert.match(now, /- item: higher/);
  assert.equal((await t.page("/settings", filled((await t.page("/settings")).text))).status, 303);
  assert.equal(t.hub.text(PATH), now);
  // A heading that is there twice is told before anything is filled in.
  t.hub.push({ [PATH]: `${now}\n## Areas\n\n- home: x\n` });
  assert.match(main((await t.page("/settings")).text), /Twice in your settings: the heading "## Areas"/);
});

test("a task: an old page changes nothing, only what was changed is sent, and a finished one can come back", async () => {
  const item = (title, status, more = "") => note({ type: "item", title, status, more, body: "x" });
  const t = await setup({ [PATH]: ON, "item/home/roof.md": item("Roof", "queued", "due: 2027-01-05\nimportance: high\n"), "item/rent.md": item("Rent", "done", "due: 2026-01-31\n"), "item/old.md": item("Old idea", "dropped") });
  const roof = "item/home/roof.md", ledger = main((await t.page("/objects")).text);
  assert.match(ledger, /All finished and dropped tasks 2/);
  assert.match(main((await t.page("/objects", { path: roof, from: "active", status: "waiting" })).text), /Nothing was changed, because "Roof" is on your list to do by now/);
  // Someone else moved the day while the page was open. Only the importance was changed on it.
  t.hub.push({ [roof]: t.hub.text(roof).replace("2027-01-05", "2027-02-06") }); await t.claude.use("find_docs", {});
  await t.page("/objects", { path: roof, from: "queued", edit: "yes", "was due": "2027-01-05", due: "2027-01-05", "was importance": "high", importance: "low", "was next_move": "", next_move: "" });
  assert.match(t.hub.text(roof), /due: ['"]?2027-02-06[\s\S]*importance: low/);
  assert.equal((await t.page("/objects", { path: roof, from: "queued", status: "active" })).status, 303, "also in a folder of its own");
  assert.match(t.hub.text(roof), /status: active/);

  assert.match(main((await t.page("/new", { type: "item", title: "roof", area: "home" })).text), /"Roof" is on your list already/);
  assert.equal((await t.page("/new", { type: "item", to: "/objects", title: "Rent", area: "home", "f.due": "2027-01-31" })).status, 303);
  assert.match(t.hub.text("item/rent.md"), /status: queued[\s\S]*due: ['"]?2027-01-31/);
  assert.match(main((await t.page("/new", { type: "item", title: "Old idea", area: "home", body: "Something else." })).text), /You finished "Old idea" before/);
  const past = await t.page("/objects?show=past");
  assert.match(main(past.text), /Finished and dropped tasks 1 Old idea[\s\S]*Dropped\.[\s\S]*Open again/);
  assert.equal((await t.page("/objects", { path: "item/old.md", from: "dropped", status: "queued", to: "/objects?show=past" })).to, "/objects?show=past");
  assert.match(main((await t.page("/objects", { path: "concept/x.md", status: "done" })).text), /did not understand which task/);
});

test("a grant that waits says all that it opens, and counts after a yes for exactly that version", async () => {
  const grant = note({ type: "grant", title: "Small grant", status: "asked", description: "Only the garden", more: "agent: sorter\naccess: write\n", body: "x" });
  const t = await setup({ [PATH]: ON, "grant/sub/small.md": grant }), path = "grant/sub/small.md", list = async () => (await t.page("/objects?show=grant")).text;
  const shown = await list();
  assert.match(main(shown), /The agent "sorter" could then read documents, and save or suggest changes to them: of every type, in every area that is not confidential, without an end date\. Waits for your yes/);
  assert.ok(!main(shown).includes("Only the garden"));
  const sha = /name="sha" value="([^"]*)"/.exec(shown)[1];
  t.hub.push({ [path]: grant.replace("title: Small", "title: Other") }); await t.claude.use("find_docs", {});
  assert.match(main((await t.page("/grants", { path, sha, do: "give" })).text), /changed or answered since you opened the page/);
  assert.match(t.hub.text(path), /status: asked/);
  assert.equal((await t.page("/grants", { path, sha: /name="sha" value="([^"]*)"/.exec(await list())[1], do: "give", to: "/objects?show=grant" })).status, 303);
  assert.match(t.hub.text(path), /status: given/);
  assert.equal((await t.page("/grants", { path, to: "/objects?show=grant" })).status, 303);
  assert.match(t.hub.text(path), /status: ended/);
  assert.match(main((await t.page("/grants", { path: "grant/none.md" })).text), /cannot find this grant/);
});

test("a grant counts for the agent from the yes until the end, also in a folder of its own", async () => {
  const t = await setup({ [PATH]: ON, "concept/a.md": note({ title: "Alpha", body: "Zebra." }), "grant/old/all.md": note({ type: "grant", title: "All", status: "given", more: "agent: sorter\naccess: read\n", body: "x" }) });
  const robot = await t.connect("Robot"), sees = async () => (await robot.use("find_docs", { query: "zebra" })).text;
  assert.equal((await t.page("/apps", { id: robot.id, do: "agent", name: "sorter", sure: "yes" })).status, 303);
  assert.match(await sees(), /\/concept\/a\.md/);
  assert.equal((await t.page("/grants", { path: "grant/old/all.md", to: "/objects?show=grant" })).status, 303);
  assert.doesNotMatch(await sees(), /\/concept\/a\.md/);
});

test("the title of something confidential does not reach the log that AIs can read", async () => {
  const t = await setup({ [PATH]: ON, "item/pills.md": note({ type: "item", title: "Buy the secret pills", area: "health", status: "queued", body: "x" }) });
  await t.page("/objects", { path: "item/pills.md", from: "queued", status: "done" });
  await t.page("/new", { type: "item", title: "Buy the secret pills", area: "health" });
  assert.match(t.hub.text("item/pills.md"), /status: queued/);
  const { results } = await t.db.prepare("SELECT title, closed FROM events WHERE instr(title, 'secret pills')").all();
  assert.ok(results.length === 2 && results.every((e) => e.closed === 1), JSON.stringify(results));
  assert.ok(!(await t.claude.use("find_docs", { type: "event" })).text.includes("secret pills"));
});

test("a type for a folder that has files asks once more, and a name keeps its letters or is refused", async () => {
  const t = await setup({ [PATH]: ON, "recipe/soup.md": note({ type: "recipe", title: "Soup", body: "x" }) }), form = { name: "Recipe", about: "how to cook" };
  const ask = await t.page("/types", form);
  assert.match(main(ask.text), /The folder \/recipe\/ has 1 file already[\s\S]*Make it anyway/);
  assert.ok(!t.hub.text("_meta/types/recipe.md"));
  assert.match(main((await t.page("/types", { ...form, sure: "yes", asked: "other" })).text), /has 1 file already/, "a yes is for one folder");
  assert.equal((await t.page("/types", { ...form, sure: "yes", asked: "recipe" })).status, 303);
  const type = (name, field = "", steps = "") => typeFile({ name, about: "x", fields: [{ name: field, kind: "text" }], steps });
  assert.equal(type("Café Straße").name, "cafe-strasse");
  for (const [args, what] of [[["Рецепт"], /name of the type "Рецепт"/], [["a", "日付"], /field "日付"/], [["a", "", "new, готово"], /step "готово"/], [["3d model"], /has to begin with a letter/], [["a", "2nd date"], /field "2nd date" has to begin/]]) assert.throws(() => type(...args), what);
  assert.match(type("a", "true", "true, null").text, /name: "true"[\s\S]*states: \["true", "null"\]/);
});

test("a link the owner chose is made, also in a confidential document; one that cannot be made is offered again", async () => {
  const t = await setup({ [PATH]: ON, "concept/soil.md": note({ title: "Soil", body: "x" }), "concept/plan.md": note({ title: "Plan", body: "x", more: "locked: true\n" }), "concept/ill.md": note({ title: "Ill", area: "health", body: "x" }), "concept/open.md": note({ title: "Open", body: "x" }) });
  await t.db.prepare("DELETE FROM possible").run();
  const add = (src, dst) => t.db.prepare("INSERT INTO possible (src, dst, why) VALUES (?, ?, 'resembles')").bind(`concept/${src}.md`, `concept/${dst}.md`).run();
  await add("plan", "soil"); await add("ill", "soil"); await add("open", "ill"); await add("open", "plan");
  const shown = main((await t.page("/links")).text);
  assert.match(shown, /Suggestions 3 [\s\S]*Links \( 3 \)[\s\S]*Ill About Ill\. is close to concept, home Soil/);
  assert.doesNotMatch(shown, /is close to concept, health Ill/, "an open document would tell the name of the confidential one");
  for (const l of ["concept/plan.md > concept/soil.md", "concept/ill.md > concept/soil.md", "concept/open.md > concept/ill.md", "concept/open.md > concept/plan.md"]) await t.page("/links", { "one-yes": l });
  t.hub.push({ "concept/open.md": null });
  await t.night(12);
  assert.match(t.hub.text("concept/plan.md"), /relates_to:[\s\S]*soil\.md/);
  assert.match(t.hub.text("concept/ill.md"), /relates_to:[\s\S]*soil\.md/);
  const left = (await t.db.prepare("SELECT src, dst, open FROM possible WHERE open = 1").all()).results.map((r) => `${r.src} ${r.dst}`);
  assert.ok(!left.includes("concept/plan.md concept/soil.md") && !left.includes("concept/ill.md concept/soil.md"), left.join());
});

test("a link is not made when what it leads to became confidential, and an old version does not tell its name either", async () => {
  const S = "concept/open.md", D = "concept/secret-illness.md", docs = { [PATH]: ON, [S]: note({ title: "Open", body: "x" }), [D]: note({ title: "Secret illness", body: "x" }), "concept/soil.md": note({ title: "Soil", body: "x" }) };
  const pair = async (t, dst = D) => { await t.db.prepare("DELETE FROM possible").run(); await t.db.prepare("INSERT INTO possible (src, dst, why) VALUES (?, ?, 'resembles')").bind(S, dst).run(); await t.page("/links", { "one-yes": `${S} > ${dst}` }); };
  const shut = { "its own line": { [D]: note({ title: "Secret illness", body: "x", more: "confidential: true\n" }) }, "its area": { [D]: note({ title: "Secret illness", area: "health", body: "x" }) }, "the settings": { [PATH]: ON.replace("- home:", "- home (confidential):"), [S]: note({ title: "Open", area: "work", body: "x" }) } };
  for (const [how, files] of Object.entries(shut)) {
    const t = await setup(docs); await pair(t);
    t.hub.push(files); await t.night(6);
    assert.doesNotMatch(t.hub.text(S), /relates_to/, how);
    assert.match((await t.db.prepare("SELECT result FROM asks").first()).result, /confidential now/, how);
    for (const args of [{}, { type: "event" }, { query: "secret illness" }]) assert.doesNotMatch((await t.claude.use("find_docs", args)).text, /Link to|secret-illness/, how);
  }
  // Renamed in between: the link goes to its new name.
  const r = await setup(docs); await pair(r);
  await r.claude.use("update_doc", { reason: "x", changes: [{ doc: `/${D}`, edits: [{ op: "rename", title: "Better name" }] }] });
  await r.night(6);
  assert.match(r.hub.text(S), /relates_to:[\s\S]*better-name\.md/);
  // Made in time, and confidential after that.
  r.hub.push({ "concept/better-name.md": note({ title: "Better name", body: "x", more: "confidential: true\n" }) }); await r.claude.use("find_docs", {});
  const version = /- ([0-9a-f]{10}) /.exec((await r.claude.use("read_doc", { doc: `/${S}`, show: "history" })).text)[1], old = (await r.claude.use("read_doc", { doc: `/${S}`, version })).text;
  assert.match(old, /title: Open[\s\S]*are left out/); assert.doesNotMatch(old, /better-name/);
  // Cut off three times: a possible link again, and it says so.
  const c = await setup(docs); await pair(c, "concept/soil.md");
  const { id } = await c.db.prepare("SELECT id FROM asks").first(), now = Math.floor(Date.now() / 1000);
  await c.db.prepare("UPDATE asks SET state = 'working'").run();
  await c.db.prepare("INSERT OR REPLACE INTO meta (k, v) VALUES ('working', ?)").bind(JSON.stringify({ [id]: { from: "suggested", since: now - 4000, at: now - 1000, tries: 3 } })).run();
  await c.night(4);
  assert.match(main((await c.page("/links")).text), /Suggestions 1 /);
  assert.match(await c.meta("findings"), /among the possible links again/);
});

test("a yes and a button count for what is on GitHub now, not for what 2mem read a minute ago", async () => {
  const g = (access, areas) => note({ type: "grant", title: "G", status: "asked", more: `agent: sorter\naccess: ${access}\nareas: [${areas}]\n`, body: "x" }), item = (status, more = "") => note({ type: "item", title: "Roof", status, more, body: "x" });
  const t = await setup({ [PATH]: ON, "grant/g.md": g("read", "home"), "item/roof.md": item("queued", "importance: urgent\nnext_move: me\n") }), sha = /name="sha" value="([^"]*)"/.exec((await t.page("/objects?show=grant")).text)[1];
  // An importance 2mem does not know stays when something else is changed.
  const p = (await t.page("/objects")).text, form = /<form method="post" action="\/objects" class="fields">[\s\S]*?<\/form>/.exec(p)[0];
  assert.match(form, /<option value="urgent" selected/);
  await t.page("/objects", [...hiddenIn(form), ["due", ""], ["importance", "urgent"], ["next_move", "Bob"], ["edit", "yes"]]);
  assert.match(t.hub.text("item/roof.md"), /importance: urgent[\s\S]*next_move: Bob/);
  t.hub.push({ "grant/g.md": g("write", "home, work"), "item/roof.md": item("done") });
  assert.match(main((await t.page("/grants", { path: "grant/g.md", sha, do: "give" })).text), /was changed since you opened the page/);
  assert.match(t.hub.text("grant/g.md"), /status: asked/);
  t.hub.push({ "item/roof.md": item("dropped") });
  assert.match(main((await t.page("/objects", { path: "item/roof.md", from: "done", status: "active" })).text), /"Roof" is dropped by now/);
  assert.match(t.hub.text("item/roof.md"), /status: dropped/);
});

test("the settings form: other areas, lines and words of the owner stay what they are", async () => {
  // "Confidential clients" is another area than "clients", which is open.
  for (const list of ["- clients: open stuff\n- Confidential clients: secret", "- Confidential clients: secret\n- clients: open stuff"]) {
    const text = `# Settings\n\n## Areas\n\n- home: x\n${list}\n\n## Search priority\n\n- area confidential clients: lower\n`, t = await setup({ [PATH]: text });
    assert.deepEqual(valuesOf(text).areas.map((a) => [a.name, a.confidential, !!a.fixed]).sort(), [["clients", false, false], ["confidential clients", true, true], ["home", false, false]].map(([n, ...x]) => [n.replace(" ", "-"), ...x]).sort());
    await t.page("/settings", filled((await t.page("/settings")).text, { every: "weekly", "about clients": "new words" }));
    assert.equal(t.hub.text(PATH), `${text.replace("open stuff", "new words")}\n## Regular check\n\n- weekly\n`);
  }
  // Characters nobody sees, a long line that goes on below, and an area that is taken off with what belongs to it.
  const mine = `${ON}\nMy family: \u{1F468}\u200D\u{1F469}\u200D\u{1F467}\n`.replace(/(- health[^\n]*\n)/, "$1  and what the doctors said\n");
  assert.equal(withSettings(mine, {}), mine);
  assert.match(withSettings(mine, { add: [{ name: "garden", about: "", confidential: false }] }), /what the doctors said\n(?:- [^\n]*\n)*- garden\n[\s\S]*\u{1F468}\u200D/u);
  assert.doesNotMatch(withSettings(mine, { remove: ["health"] }), /doctors/);
  assert.throws(() => withSettings(ON, { add: [{ name: "garden", about: "a", confidential: false }, { name: "Garden", about: "b", confidential: true }] }), /"garden" twice/);

  // A type that was added a moment ago, or whose file has a mistake, keeps its place. One that is really gone goes, and that is said.
  const t = await setup({ [PATH]: ON });
  t.hub.push({ [PATH]: `${ON}\n## Search priority\n\n- recipe: higher\n- broken: lower\n- nothing: lower\n`, "_meta/types/recipe.md": "---\ntype: recipe\ndescription: how to cook\n---\n", "_meta/types/broken.md": "---\ntype: broken\nfields: [\n---\n" });
  const page = await t.page("/settings"), r = await t.page("/settings", filled(page.text, { every: "weekly" }));
  assert.equal(r.status, 303);
  assert.match(t.hub.text(PATH), /- recipe: higher\n- broken: lower\n/); assert.doesNotMatch(t.hub.text(PATH), /nothing: lower/);
  assert.match(Buffer.from(/__Host-2mem-said=([^;]*)/.exec(r.cookie)[1], "base64").toString(), /Taken out of "Search priority"[\s\S]*"nothing: lower"/);

  // What was filled in comes back, also a name that cannot be used, and the place in searches of an area that stays after all.
  const one = await setup({ [PATH]: "# Settings\n\n## Areas\n\n- home: house\n\n## Search priority\n\n- area home: higher\n" });
  const no = await one.page("/settings", [...filled((await one.page("/settings")).text), ["gone", "home"]]);
  assert.match(no.text, /role="alert"/);
  await one.page("/settings", filled(no.text).filter(([k]) => k !== "gone"));
  assert.match(one.hub.text(PATH), /area home: higher/);
  const odd = await one.page("/settings", filled((await one.page("/settings")).text, { new: "!!!", "new-about": "plants", "new-who": "closed" }));
  assert.deepEqual(filled(odd.text).filter(([k]) => k.startsWith("new")).slice(0, 3), [["new", "!!!"], ["new-about", "plants"], ["new-who", "closed"]]);
});

test("a task with the title of another one: which one comes back, and with what", async () => {
  const item = (title, status, more = "") => note({ type: "item", title, status, more, body: "x" }), t = await setup({ [PATH]: ON, "item/report.md": item("Report", "done", "agent: old-bot\n"), "item/a/rent.md": item("Rent", "queued"), "item/b/rent.md": item("Rent", "done"), "item/paint.md": item("Paint", "someday"), "item/sing.md": item("Sing", "suggested") });
  const robot = await t.connect("Robot"); await t.page("/apps", { id: robot.id, do: "agent", name: "sorter" });
  const add = async (title, more) => main((await t.page("/new", { type: "item", title, area: "home", ...more })).text);
  assert.match((await t.page("/new?type=item")).text, /<select name="f\.agent"><option value=""/);
  await add("Report", { "f.agent": "sorter" });
  assert.match(t.hub.text("item/report.md"), /status: queued[\s\S]*agent: sorter|agent: sorter[\s\S]*status: queued/);
  assert.match(await add("Rent"), /"Rent" is on your list already/); assert.match(t.hub.text("item/b/rent.md"), /status: done/);
  assert.match(await add("Paint"), /with the status "someday"/); assert.match(await add("Sing"), /An AI suggested "Sing" already/);
  // An AI opened it again on GitHub since, with a day of its own: that stays.
  const mine = item("Report", "active", "due: 2027-03-03\nnext_move: Bob\n"), again = await setup({ [PATH]: ON, "item/report.md": item("Report", "done") });
  again.hub.push({ "item/report.md": mine });
  assert.match(main((await again.page("/new", { type: "item", title: "Report", area: "home" })).text), /was changed a moment ago|is on your list already/);
  assert.equal(again.hub.text("item/report.md"), mine);
  // The same status in other letters is no change.
  again.hub.push({ "item/report.md": item("Report", "Queued") }); await again.claude.use("find_docs", {});
  assert.equal((await again.page("/objects", { path: "item/report.md", from: "queued", status: "active" })).status, 303);
  assert.match(again.hub.text("item/report.md"), /status: active/);
});

test("an old version names no confidential document in any way, and one that cannot be judged stays closed", async () => {
  const S = "concept/open.md", D = "concept/secret-illness.md", secret = { [D]: note({ title: "Secret illness", body: "x", more: "confidential: true\n" }) };
  const old = async (more, now = {}) => {
    const t = await setup({ [PATH]: ON, "concept/soil.md": note({ title: "Soil", body: "x" }), [D]: note({ title: "Secret illness", body: "x" }), [S]: note({ title: "Open", body: "First words.", more }) }), version = t.hub.now.oid;
    t.hub.push({ ...secret, [S]: note({ title: "Open", body: "Later words." }), ...now }); await t.night(2);
    return t.claude.use("read_doc", { doc: `/${S}`, version });
  };
  for (const more of [`relates_to: /${D}\n`, `relates_to: [/${D}, /concept/soil.md]\n`, `relates_to:\n  - {path: /${D}, note: n}\n  - {path: /concept/soil.md, note: n}\n`, `superseded_by: [/${D}]\n`, `derived_from: /${D}\n`, `# see /${D}\n`]) {
    const { text } = await old(more);
    assert.match(text, /title: Open[\s\S]*First words/, more); assert.doesNotMatch(text, /secret-illness/, more);
    if (more.includes("soil")) assert.match(text, /concept\/soil\.md[\s\S]*are left out/, more);
  }
  const odd = await old("confidential: true\nwhat is this\n");
  assert.match(odd.text, /is confidential/); assert.doesNotMatch(odd.text, /First words/);
});

test("a link leads to the document the owner chose, and is only offered again when it really is", async () => {
  const S = "concept/open.md", D = "concept/secret-illness.md", docs = { [PATH]: ON, [S]: note({ title: "Open", body: "x" }), [D]: note({ title: "Secret illness", body: "x" }), "concept/soil.md": note({ title: "Soil", body: "x" }) };
  const chosen = async (files = docs) => { const t = await setup(files); await t.db.prepare("INSERT INTO possible (src, dst, why) VALUES (?, ?, 'resembles')").bind(S, D).run(); return t; };
  const up = (t, doc, ...edits) => t.claude.use("update_doc", { reason: "x", changes: [{ doc: `/${doc}`, edits }] }), result = async (t) => (await t.db.prepare("SELECT result FROM asks").first()).result;
  // Another document has its old name by now.
  const t = await chosen(); await t.page("/links", { "one-yes": `${S} > ${D}` });
  await up(t, D, { op: "rename", title: "Better name" }, { op: "set", field: "aliases", value: [] });
  await up(t, "concept/soil.md", { op: "rename", title: "Secret illness" });
  assert.ok(t.hub.text(D)); await t.night(6);
  assert.match(t.hub.text(S), /better-name\.md/); assert.doesNotMatch(t.hub.text(S), /secret-illness/);
  // It was deleted, or became confidential: then it is not on the page, and nothing says it is.
  for (const [now, why] of [[null, /not there any more/], [note({ title: "Secret illness", body: "x", more: "confidential: true\n" }), /confidential now/]]) {
    const g = await chosen(); await g.page("/links", { "one-yes": `${S} > ${D}` }); g.hub.push({ [D]: now }); await g.night(6);
    assert.match(await result(g), why); assert.doesNotMatch(await result(g), /possible links again/); assert.match(main((await g.page("/links")).text), /All \( 0 \)/);
  }
  // Links 2mem makes itself: not one the owner declined, and one that cannot be made is offered.
  const itself = { ...docs, [PATH]: `${ON}\n## Upkeep\n\n- link exact titles: on\n` }, words = { op: "append", text: "I think Secret illness matters here a lot, and more." };
  const no = await chosen(itself); await no.page("/links", { "one-no": `${S} > ${D}` }); await up(no, S, words); await no.night(9);
  assert.equal(await no.db.prepare("SELECT 1 FROM asks").first(), null); assert.doesNotMatch(no.hub.text(S), /relates_to/);
  const shut = await setup(itself); await up(shut, S, words);
  for (let i = 0; i < 9 && !(await shut.meta("linking")); i++) await shut.tick(i);
  shut.hub.push({ [S]: shut.hub.text(S).replace("status: stable", "status: stable\nlocked: true") }); await shut.night(6);
  assert.doesNotMatch(shut.hub.text(S), /relates_to/); assert.match(main((await shut.page("/links")).text), /All \( 1 \)/);
});

test("an area keeps characters the form cannot show, and can be taken off and added again at once", () => {
  const family = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}", text = ON.replace(/- home:[^\n]*/, `- home: our ${family} home`), about = valuesOf(text).areas.find((a) => a.name === "home").about;
  assert.match(withSettings(text, { areas: { home: { about, confidential: true } } }), new RegExp(`- home \\(confidential\\): our ${family} home`, "u"));
  assert.match(withSettings(ON, { remove: ["home"], add: [{ name: "home", about: "my house", confidential: false }] }), /- home: my house/);
});

test("when GitHub's answer gets lost, the page says that it is not known, and saving once more is fine", async () => {
  const t = await setup({ [PATH]: ON }), p = await t.page("/settings"), real = globalThis.fetch;
  let r, gone = false;
  globalThis.fetch = async (url, init) => { if (gone) throw new TypeError("down"); if (String(init?.body ?? "").includes("createCommitOnBranch")) { gone = true; await real(url, init); throw new TypeError("lost"); } return real(url, init); };
  try { r = await t.page("/settings", filled(p.text, { every: "weekly" })); } finally { globalThis.fetch = real; }
  assert.match(main(r.text), /Not known yet[\s\S]*checking whether it was saved/);
  const once = await t.page("/settings", filled(r.text));
  assert.equal(once.status, 303); assert.match(t.hub.text(PATH), /- weekly/);
});

test("when the day's allowance ends in the middle, nobody has to believe that a change was made", async () => {
  const t = await setup({ [PATH]: ON }); t.day.over = true;
  for (const path of ["/objects", "/new", "/settings", "/types", "/grants", "/links"]) {
    const r = await t.page(path, { title: "x" });
    assert.equal(r.status, 503); assert.match(main(r.text), /do not count on it that this was done/, path);
  }
});

test("what was called the ledger before 2.0.2 still works: the address, the heading in the settings, and an open page", async () => {
  for (const name of ["Ledger", "Objects", "objects"]) for (const [says, is] of [["on", "on"], ["off", "off"]]) {
    const text = `${SETTINGS}\n## ${name}\n\n- ${says}\n`;
    assert.equal(parseSettings(text).ledger, is, name);
    assert.equal(withSettings(text, { ledger: is === "on" ? "off" : "on" }), text.replace(new RegExp(`- ${says}\n$`), `- ${is === "on" ? "off" : "on"}\n`), "its own line changes, and no second heading comes");
  }
  const t = await setup({ [PATH]: ON, "item/roof.md": note({ type: "item", title: "Roof", status: "queued", body: "x" }) });
  assert.equal((await t.page("/ledger")).to, "/objects");
  assert.equal((await t.page("/ledger?show=grant")).to, "/objects?show=grant");
  assert.equal((await t.page("/ledger", { path: "item/roof.md", from: "queued", status: "active" })).to, "/objects");
  assert.match(t.hub.text("item/roof.md"), /status: active/);
  const version = /name="version" value="([^"]*)"/.exec((await t.page("/settings?text")).text)[1];
  assert.match((await t.page("/settings", { version, text: `${ON}\n## Regular check\n\n- weekly\n` })).text, /Your settings are saved/);
  assert.match(t.hub.text(PATH), /\n## Objects\n\n- on\n/); assert.doesNotMatch(t.hub.text(PATH), /Ledger/);
  assert.match(main((await t.page("/objects")).text), /Being worked on 1/);
});

test("one button switches on objects and the log, also without a settings file", async () => {
  for (const files of [{}, { [PATH]: SETTINGS }, { [PATH]: STARTER[PATH] }]) {
    const t = await setup(files);
    assert.match(main((await t.page("/objects")).text), /switched off/);
    assert.match(main((await t.page("/log")).text), /switched off/);
    const r = await t.page("/settings", { ledger: "on", to: "/objects" });
    assert.deepEqual([r.status, r.headers?.get?.("location") ?? "/objects"], [303, "/objects"]);
    assert.match(main((await t.page("/objects")).text), /Add a task/);
    assert.match(main((await t.page("/log")).text), /You changed the settings/);
  }
});

test("a task from the form goes over the board, and the log says so", async () => {
  const t = await setup({ [PATH]: ON }), area = parseSettings(ON).areas.find((a) => !a.confidential).name;
  assert.equal((await t.page("/new", { type: "item", to: "/objects", title: "Call the plumber", "f.due": "2020-01-02", "f.importance": "high", area })).status, 303);
  const path = "item/call-the-plumber.md";
  assert.match(t.hub.text(path), /status: queued[\s\S]*due: ['"]?2020-01-02/);
  assert.match(main((await t.page("/objects")).text), /To do 1 Call the plumber High importance\. Late, was due 2020-01-02/);
  await t.page("/objects", { path, status: "active" });
  assert.match(main((await t.page("/objects")).text), /Being worked on 1 Call the plumber/);
  await t.page("/objects", { path, edit: "yes", "was due": "2020-01-02", due: "", "was importance": "high", importance: "", "was next_move": "", next_move: "Ann" });
  assert.doesNotMatch(t.hub.text(path), /due:|importance:/);
  assert.match(t.hub.text(path), /next_move: Ann/);
  await t.page("/objects", { path, status: "done" });
  assert.match(main((await t.page("/objects")).text), /Done in the last 7 days 1 Call the plumber/);
  assert.match(main((await t.page("/objects", { path, status: "suggested" })).text), /so nothing was changed/, "not a step of the owner's");
  const log = main((await t.page("/log")).text);
  assert.match(log, /You set the task Call the plumber to done[\s\S]*You set the task Call the plumber to being worked on[\s\S]*You wrote Call the plumber/);
  assert.match(main((await t.page("/log?q=nothing-like-it")).text), /Nothing like that/);
});

test("a refused new document keeps what was typed", async () => {
  const t = await setup({ [PATH]: ON, "item/roof.md": note({ type: "item", title: "Roof", status: "queued", area: "home", body: "Tiles." }) });
  const r = await t.page("/new", { type: "item", title: "Roof", area: "home", body: "My long text" });
  assert.equal(r.status, 200);
  assert.match(r.text, /role="alert"[\s\S]*value="Roof"[\s\S]*My long text/);
  assert.match(t.hub.text("item/roof.md"), /Tiles\./);
});

test("a connection, a role and a grant can be made here; a grant counts at once", async () => {
  const t = await setup({ [PATH]: ON }), a = await t.connect("Robot");
  await t.page("/apps", { id: a.id, do: "agent", name: "sorter" });
  assert.equal((await t.page("/new", { type: "connection", title: "Mail", area: "home", "f.kind": "mcp" })).status, 303);
  assert.equal((await t.page("/new", { type: "card", title: "Researcher", area: "home", "f.name": "researcher", body: "Look things up." })).status, 303);
  const asked = { type: "grant", title: "Sorter reads home", "f.agent": "sorter", "f.access": "read" };
  // A choice that was left out never counts as "all of them".
  for (const [more, says] of [[{}, /Choose the areas/], [{ which: "some" }, /Choose the areas/], [{ which: "all" }, /Choose the types/], [{ which: "all", kinds: "all", in: "home" }, /every area, and also marked some/], [{ which: "all", kinds: "all", of: "item" }, /every type, and also marked some/], [{ which: "some", kinds: "all", in: "health" }, /confidential now/], [{ which: "all", kinds: "all", "f.until": "2020-01-01" }, /in the past/]]) {
    assert.match(main((await t.page("/new", { ...asked, ...more })).text), says);
  }
  assert.ok(!t.hub.text("grant/sorter-reads-home.md"), "nothing was saved");
  assert.equal((await t.page("/new", { ...asked, which: "some", kinds: "all", in: "home" })).status, 303);
  assert.match(t.hub.text("grant/sorter-reads-home.md"), /areas:\s*(?:\[home\]|\n\s*- home|home)/);
  assert.equal((await t.page("/new", [["type", "grant"], ["f.agent", "sorter"], ["f.access", "write"], ["which", "all"], ["kinds", "some"], ["of", "record"], ["of", "item"]])).status, 303);
  assert.match(main((await t.page("/objects?show=grant")).text), /sorter may read and change all that is not confidential/);
  assert.match(t.hub.text("grant/sorter-reads-home.md"), /status: given/);
  assert.match(main((await t.page("/objects?show=grant")).text), /Sorter reads home The agent "sorter" may read documents: of every type, in the area home, without an end date\. given End it/);
  assert.match(main((await t.page("/objects?show=connection")).text), /Mail[\s\S]*kind: mcp/);
  assert.equal((await t.page("/grants", { path: "grant/sorter-reads-home.md", to: "/objects?show=grant" })).status, 303);
  assert.match(t.hub.text("grant/sorter-reads-home.md"), /status: ended/);
});

test("a type of the owner's own from the form can be used at once", async () => {
  const t = await setup({ [PATH]: ON });
  const made = await t.page("/types", [["name", "Recipe"], ["about", 'how do I cook "this": quickly'], ["field", "Cooking time"], ["kind", "number"], ["need", "yes"], ["field", ""], ["kind", "text"], ["need", "no"], ["steps", "To try, tried"]]);
  assert.equal(made.status, 303);
  assert.match(t.hub.text("_meta/types/recipe.md"), /type: recipe[\s\S]*"cooking_time", kind: number, required: true[\s\S]*states: \["to-try", "tried"\]/);
  assert.match(main((await t.page("/settings")).text), /recipe : how do I cook "this": quickly/);
  assert.equal((await t.db.prepare("SELECT count(*) AS n FROM documents WHERE path LIKE '\\_meta%' ESCAPE '\\'").first()).n, 0, "its definition is not a document");
  assert.equal((await t.page("/new", { type: "recipe", title: "Soup", area: "home", "f.cooking_time": "20", body: "Boil." })).status, 303);
  assert.match(t.hub.text("recipe/soup.md"), /status: to-try/);
  assert.match(main((await t.page("/types", { name: "Recipe", about: "again" })).text), /is there already/);
  assert.match(main((await t.page("/types", { name: "Record", about: "again" })).text), /is a type 2mem has already/);
  assert.throws(() => typeFile({ name: "item", about: "x", fields: [], steps: "" }), /keeps for its own objects/);
});

test("possible links: both documents side by side, one or many answered, and the page keeps its place", async () => {
  const docs = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`concept/n${i + 10}.md`, note({ title: `Number ${i + 10}`, body: `This goes on from <b>Soil</b> work ${i}.` })]));
  const t = await setup({ [PATH]: ON, "concept/soil.md": note({ title: "Soil", body: "Clay." }), ...docs });
  await t.db.prepare("DELETE FROM possible").run();
  await t.db.batch(Object.keys(docs).map((p, i) => t.db.prepare("INSERT INTO possible (src, dst, why) VALUES (?, 'concept/soil.md', ?)").bind(p, i < 28 ? "mentions" : "resembles")));
  const page = (await t.page("/links")).text, text = main(page);
  assert.match(text, /All \( 30 \) Named in the text \( 28 \) About something close \( 2 \)/);
  assert.equal((page.match(/<article/g) ?? []).length, 25);
  assert.match(text, /Number 10[\s\S]*mentions[\s\S]*Soil[\s\S]*Link Ignore/);
  assert.match(page, /goes on from &#60;b&#62;<mark>Soil<\/mark>&#60;/, "the words around the name are shown, and stay text");
  assert.match(page, /<span class="count" data-left>30<\/span>/);
  assert.equal((main((await t.page("/links?page=2")).text).match(/Link Ignore/g) ?? []).length, 5);
  const here = await t.page("/links", { "one-no": "concept/n10.md > concept/soil.md", here: "yes" });
  assert.deepEqual(JSON.parse(here.text), { done: true, text: "Ignored." });
  assert.equal((await t.page("/links", [["link", "concept/n11.md > concept/soil.md"], ["link", "concept/n12.md > concept/soil.md"], ["answer", "yes"]])).status, 303);
  await t.page("/links", { "one-yes": "concept/n13.md > concept/soil.md" });
  assert.match(main((await t.page("/links")).text), /All \( 26 \)/);
  assert.equal((await t.db.prepare("SELECT count(*) AS n FROM asks WHERE state = 'accepted'").first()).n, 3);
  assert.match(main((await t.page("/links", { answer: "yes" })).text), /did not choose anything/);
  assert.match(main((await t.page("/links?why=resembles&page=9")).text), /is close to/);
});

test("the menu is on every page after the setup, and not during it", async () => {
  const t = await setup({ [PATH]: ON });
  for (const p of ["/", "/objects", "/log", "/links", "/settings", "/settings?text", "/help", "/new", "/new?type=item", "/types"]) {
    const r = await t.page(p);
    assert.equal(r.status === 200 && /class="menu"/.test(r.text), true, p);
  }
  assert.match((await t.page("/")).text, /href="\/objects"><strong>0<\/strong><span>open tasks/);
  await t.db.prepare("DELETE FROM meta WHERE k = 'welcomed'").run();
  assert.doesNotMatch((await t.page("/")).text, /class="menu"/);
});

test("every page of 2mem.org that the program names is a guide with that heading", { skip: !existsSync(new URL("../../guide", import.meta.url)) }, () => {
  const at = (p) => new URL(`../${p}`, import.meta.url), files = { "set-up": "setup", "everyday-use": "use" };
  for (const f of readdirSync(at("src"))) for (const [all, page, , heading] of readFileSync(at(`src/${f}`), "utf8").matchAll(/https:\/\/2mem\.org\/([a-z-]+)\/(#([a-z0-9-]+))?/g)) {
    const guide = at(`../guide/${files[page] ?? page}.md`);
    assert.ok(existsSync(guide), `${f}: ${all}`);
    const headings = [...readFileSync(guide, "utf8").matchAll(/^#+ (.*)$/gm)].map((m) => m[1].toLowerCase().replace(/[^a-z0-9 -]/g, "").replace(/ /g, "-"));
    if (heading) assert.ok(headings.includes(heading), `${f}: ${all}`);
  }
});
