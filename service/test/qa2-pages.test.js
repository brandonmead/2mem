// Found while testing the owner's pages of 2.0.0: what the settings are taken to mean is said, a no counts everywhere, and
// each page says what is true now.
import assert from "node:assert/strict";
import test from "node:test";
import pkg from "../package.json" with { type: "json" };
import { accept } from "../src/agents.js";
import { noTools, parseSettings } from "../src/note.js";
import { misunderstood, understood } from "../src/settings.js";
import { STARTER } from "../src/starter.js";
import { UPKEEP, setMeta, setWorking } from "../src/store.js";
import { timeOfDay } from "../src/time.js";
import { SETTINGS, note } from "./fakes.js";
import { setup } from "./setup.js";

const ON = `${SETTINGS}\n## Ledger\n\n- on\n`;
const FILES = { "_meta/settings.md": ON, "concept/soil.md": note({ title: "Soil", body: "Clay near the shed." }), "concept/pills.md": note({ title: "Pills", area: "health", body: "Twice a day." }) };
const GRANT = { "grant/home.md": note({ type: "grant", title: "Home", status: "given", more: "agent: researcher\naccess: write\nareas:\n  - home\n" }) };
const plain = (t) => t.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n));
const main = (r) => plain(/<main[^>]*>([\s\S]*)<\/main>/.exec(r.text)[1]);
const make = (title) => ({ docs: [{ type: "concept", title, description: `About ${title}.`, area: "home", body: `The text of ${title}.` }], reason: "Research" });

/** The usual settings text of 1.2.5, which many people have. */
const USUAL_125 = `# Settings

## Areas

Every document belongs to one of these areas of your life. Change the list to fit you, here or by asking
your AI. Add "(confidential)" to keep a whole area out of ordinary answers.

- family: people, events and plans
- home: house, garden, car and things we own
- work: job, projects and clients
- interests: hobbies, learning, travel and ideas
- health (confidential): medical matters
- money (confidential): accounts, insurance and taxes

## Regular check

2mem compares all your documents on GitHub with its own copy, and tells you only when something is wrong.
The line below says how often. It can be daily, weekly, monthly or off.

- daily
`;
const USUAL = STARTER["_meta/settings.md"];

const versionOn = (r) => /name="version" value="([^"]*)"/.exec(r.text)[1];
/** Save a settings text on the page, as the owner does. */
const saveText = async (t, text, more = {}) => t.page("/settings", { version: versionOn(await t.page("/settings")), text, ...more });
/** The page the owner sees after a button, with what it says at the top. */
async function after(t, r) {
  assert.equal(r.status, 303, r.text);
  const home = await t.ask(r.to, { headers: { Cookie: `__Host-2mem=me; ${r.cookie.split(";")[0]}` } }), text = await home.text();
  assert.match(home.headers.get("set-cookie") ?? "", /^__Host-2mem-said=;/, "it is said once");
  return plain(/role="status"><p class="said">([\s\S]*?)<\/p>/.exec(text)[1]);
}
async function withAgent(files = {}) {
  const t = await setup({ ...FILES, ...files }), mine = await t.connect("Claude"), agent = await t.connect("Robot");
  await mine.use("find_docs");
  await t.page("/apps", { id: agent.id, do: "agent", name: "Researcher", sure: "yes" });
  return { ...t, mine, agent, open: async () => (await t.db.prepare("SELECT id, title, state, result FROM asks ORDER BY created, id").all()).results };
}
const all = (ids, answer) => [...ids.map((id) => ["id", id]), ["answer", answer]];

test("the usual settings of 2.0.0 and of 1.2.5 are saved without complaint, unchanged and with one honest change", async () => {
  for (const usual of [USUAL, USUAL_125]) {
    assert.deepEqual(misunderstood(usual), []);
    const t = await setup({ "_meta/settings.md": usual });
    assert.match(main(await t.page("/settings?text")), /What counts now\.<\/strong> Confidential areas: health, money\. Open areas: family, home, work, interests\. Regular check: daily\. Objects: off\. Upkeep: weekly\./);
    const same = main(await saveText(t, usual));
    assert.match(same, /(?:Nothing changed|Your settings are saved)\.\s+Confidential areas: health, money\./);
    const changed = main(await saveText(t, usual.replace("- work: job", "- therapy (confidential): my talks\n- work: job").replace("- daily", "- weekly")));
    assert.match(changed, /Your settings are saved\.\s+Confidential areas: therapy, health, money\. [^\n]*Regular check: weekly\./);
    const text = t.hub.text("_meta/settings.md");
    assert.match(text, /under "Your settings" on your 2mem page/, "the old sentence about asking your AI is replaced");
    assert.ok(!/by asking\s+your AI/.test(text));
  }
});

test("an area that was meant to be confidential is refused with the line to write, and the text is kept", async () => {
  const t = await setup(FILES), was = t.hub.text("_meta/settings.md");
  for (const [line, right] of [["- therapy (confidental): my talks", "- therapy (confidential): my talks"], ["- therapy: conf", "- therapy (confidential)"], ["therapy (confidential): my talks", "- therapy (confidential): my talks"], ["therapy: my talks", "- therapy: my talks"]]) {
    const r = await saveText(t, ON.replace("- work: job", `- work: job\n${line}`)), shown = main(r);
    assert.match(shown, /<form method="post" action="\/settings"><div role="alert" tabindex="-1"><h2 class="bad">Not saved yet/, "right above the editor");
    assert.ok(shown.includes(`"${right}"`), `${line}: ${shown.slice(shown.indexOf("Not saved"), shown.indexOf("Not saved") + 400)}`);
    assert.ok(shown.includes(`${line}\n- health`), "their own text is still in the editor");
    assert.match(shown, /What counts now\.<\/strong> Confidential area: health\./);
    assert.equal(t.hub.text("_meta/settings.md"), was);
  }
  for (const [text, name] of [["- therapy: confidential", "therapy"], ["• therapy (confidential): my talks", "therapy"], ["– therapy (confidential)", "therapy"], ["* therapy (confidential)", "therapy"]]) {
    assert.deepEqual(parseSettings(ON.replace("- work: job", text)).areas.find((a) => a.name === name)?.confidential, true, text);
  }
  for (const honest of ["- travel: conferences and trips", "- coaching: confidence", "Note: keep this short", "See https://example.com/x"]) assert.deepEqual(misunderstood(ON.replace("- work: job", `- work: job\n${honest}`)), [], honest);
});

test("settings that contradict each other or miss a heading by a letter are refused, but never when they are only read", async () => {
  const t = await setup(FILES);
  for (const [text, says] of [
    [`${SETTINGS}\n## Ledger\n\n- off\n- on\n`, /Under "## Objects" there is "- off" and "- on"\. Keep one\./],
    [`${SETTINGS}\n## Regular check\n\n- daily\n- weekly\n`, /"- daily" and "- weekly"\. Keep one/],
    [`${SETTINGS}\n## Upkeep\n\n- weekly\n- off\n`, /"- weekly" and "- off"\. Keep one/],
    [`${SETTINGS}\n## Legder\n\n- on\n`, /Do you mean "## Objects"\?/],
    [`${SETTINGS}\n## Object\n\n- on\n`, /Do you mean "## Objects"\?/],
    [`${SETTINGS}\n##Ledger\n\n- on\n`, /Write it like this: "## Objects"/],
    [`${SETTINGS}\n## Upkeep\n\nmonthly\n`, /Write it like this: "- monthly"/],
    [`${SETTINGS}\n## Agents\n\ncalls an hour: 10\n`, /Write it like this: "- calls an hour: 10"/]]) assert.match(main(await saveText(t, text)), says, text);
  // By hand on GitHub: nobody is locked out, and what is clear counts.
  t.hub.push({ "_meta/settings.md": `${SETTINGS}\n## Legder\n\n- on\n` });
  const claude = await t.connect("Claude");
  assert.match((await claude.use("read_doc", { doc: "Soil" })).text, /Clay near the shed/);
  assert.match(main(await t.page("/settings?text")), /Confidential area: health\. Open areas: home, work\./);
});

test("a confidential area that got another name without the word is said to be open", async () => {
  const t = await setup(FILES);
  await t.page("/settings"); await (await t.connect("Claude")).use("find_docs");
  const r = main(await saveText(t, ON.replace("- health (confidential): medical", "- body: medical")));
  assert.match(r, /No longer an area: health\. Documents still in it stay confidential/);
  assert.match(r, /New, and open: body\. Your AIs can read what is saved there\. If it should be confidential, write "- body \(confidential\)"\./);
});

test("after an update the same settings are taken once more, so what the page says is what counts", async () => {
  const text = `${SETTINGS}- therapy: confidential\n`, t = await setup({ "_meta/settings.md": text, "concept/talk.md": note({ title: "Talk", area: "therapy", body: "A secret talk." }) });
  const claude = await t.connect("Claude");
  await claude.use("find_docs");
  // As the version before understood it.
  const before = async () => t.db.batch([setMeta(t.db, "areas", [{ name: "home", confidential: false }, { name: "work", confidential: false }, { name: "health", confidential: true }, { name: "therapy", confidential: false }]), setMeta(t.db, "settings_by", "1.2.5")]);
  await before();
  assert.match((await claude.use("find_docs", { query: "secret talk" })).text, /concept\/talk\.md/);
  await t.tick(17);
  assert.ok(!/concept\/talk\.md/.test((await claude.use("find_docs", { query: "secret talk" })).text), "the work in the background took them again");
  assert.equal(await t.meta("settings_by"), pkg.version);
  await before();
  assert.match((await t.page("/settings")).text, /name="who therapy"[^>]*><option value="open">[^<]*<\/option><option value="closed" selected>/);
  assert.match(main(await t.page("/settings?text")), /Confidential areas: health, therapy\./);
  assert.ok(!/concept\/talk\.md/.test((await claude.use("find_docs", { query: "secret talk" })).text));
});

test("a no takes back what was accepted and is not saved yet, and says what was saved already", async () => {
  const t = await withAgent(GRANT);
  for (const w of ["Sand", "Lime", "Ash"]) await t.agent.use("create_doc", make(w));
  const ids = (await t.open()).map((a) => a.id);
  await t.page("/suggestions", all(ids, "yes"));
  await t.tick(1);
  const saved = (await t.open()).filter((a) => a.state === "done").length;
  assert.equal(saved, 1);
  // One was tried before and is still written down as such: that goes away with the no.
  const left = (await t.open()).find((a) => a.state === "accepted").id;
  await setWorking(t.db, left, { from: "suggested", since: 1, at: 1, tries: 1 }, "accepted").run();
  const said = await after(t, await t.page("/suggestions", all(ids, "no")));
  assert.match(said, /^You said no to 2\. Nothing was changed there\.\s+1 was saved already\. To undo it, ask your AI to bring back the earlier version\.$/);
  for (let m = 2; m < 6; m++) await t.tick(m);
  assert.equal(["sand", "lime", "ash"].filter((n) => t.hub.text(`concept/${n}.md`)).length, 1);
  assert.equal(await t.meta("working"), undefined);
  assert.match(await after(t, await t.page("/suggestions", all(ids, "no"))), /^You said no to 2 earlier\.\s+1 was saved already/);
  // What is being saved at this moment is not taken back, and that is said.
  await t.agent.use("create_doc", make("Peat"));
  const peat = (await t.open()).find((a) => a.state === "suggested").id;
  await t.db.prepare("UPDATE asks SET state = 'working' WHERE id = ?").bind(peat).run();
  assert.match(await after(t, await t.page("/suggestions", all([peat], "no"))), /^1 is being saved at this moment, so the no came too late for it\.$/);
});

test("a no in a chat and a no under Tidying up take back an accepted one too", async () => {
  const t = await withAgent(GRANT);
  await t.agent.use("create_doc", make("Sand"));
  const [{ id }] = await t.open();
  await accept(t.db, [id]);
  assert.match((await t.mine.use("update_doc", { changes: [{ doc: `suggestion:${id}`, edits: [{ op: "set", field: "status", value: "refused" }] }] })).text, /Refused: .*Sand/);
  await t.db.prepare("INSERT INTO asks (id, app, kind, print, title, detail, args, shas, state, result, created, strict) VALUES ('tidytidytidy', ?, 'update_doc', 'link a b', 'Link A', '', '{}', '{}', 'accepted', '', unixepoch(), 0)").bind(UPKEEP).run();
  assert.match(await after(t, await t.page("/suggestions", all(["tidytidytidy"], "no"))), /^You said no to 1\./);
  await t.tick(1); await t.tick(2);
  assert.deepEqual((await t.open()).map((a) => a.state), ["declined", "declined"]);
  assert.ok(!t.hub.text("concept/sand.md"));
  assert.match(await t.meta("upkeep_no"), /link a b/, "2mem does not suggest it again");
});

test("a yes counts what was accepted and refused earlier apart", async () => {
  const t = await withAgent(GRANT);
  for (const w of ["Sand", "Lime", "Ash", "Peat"]) await t.agent.use("create_doc", make(w));
  const ids = (await t.open()).map((a) => a.id);
  await after(t, await t.page("/suggestions", all(ids.slice(0, 1), "no")));
  await t.page("/suggestions", all(ids.slice(1, 3), "yes"));
  assert.match(main(await t.page("/suggestions", all(ids, "yes"))), /2mem saves this change now[\s\S]*3 of them were answered already \(2 with yes and 1 with no\), so nothing more happens there/);
  assert.match(main(await t.page("/suggestions", all(ids, "yes"))), /all of these were answered already, such as in a chat or in another tab \(3 with yes and 1 with no\)/);
  assert.match(main(await t.page("/suggestions", all(ids.slice(0, 1), "yes"))), /You said no to this earlier\. Nothing was changed\./);
});

test("when GitHub does not answer during step 2, trying again repeats that step", async () => {
  const t = await setup(FILES);
  t.hub.down = true;
  assert.match((await t.page("/setup/repo")).text, /href="\/setup\/repo">Try again/);
  t.hub.down = false;
  const choose = main(await t.page("/?choose"));
  assert.match(choose, /href="\/setup\/repo">I have chosen it: look again/);
  assert.match(choose, /href="\/">Back to your 2mem page/);
  await t.db.prepare("DELETE FROM meta WHERE k = 'repo'").run();
  const first = main(await t.page("/"));
  assert.match(first, /I have chosen it: look again/);
  assert.ok(!first.includes("Back to your 2mem page"), "there is no such page yet");
});

test("an agent can be renamed, and a connection gets its own name back", async () => {
  const t = await withAgent(GRANT), name = async () => (await t.db.prepare("SELECT name, agent FROM apps WHERE id = ?").bind(t.agent.id).first());
  await t.agent.use("create_doc", { docs: [{ type: "concept", title: "Method", description: "x", body: "x", area: "agent-researcher" }] });
  assert.match(main(await t.page("/ais")), /value="Researcher"><\/label> <button class="plain" name="do" value="agent" aria-label="Rename: Researcher">Rename/);
  const r = main(await t.page("/apps", { id: t.agent.id, do: "agent", name: "Helper" }));
  assert.match(r, /The grant of researcher stays with the name researcher[\s\S]*The working document of researcher stays in the area agent-researcher, which helper does not see\./);
  const back = main(await t.page("/apps", { id: t.agent.id, do: "agent", name: "Researcher" }));
  assert.match(back, /With the name, Helper may:<\/p><ul><li>read documents, and save or suggest changes to them: of every type, in the area home, without an end date/);
  assert.match(back, /It can also read and change the document in that area/);
  assert.match(await after(t, await t.page("/apps", { id: t.agent.id, do: "personal" })), /^Robot is a personal connection again/);
  assert.deepEqual({ ...await name() }, { name: "Robot", agent: "" });
  // Its own name can be somebody else's by now.
  await t.page("/apps", { id: t.agent.id, do: "agent", name: "Sorter" });
  await t.db.prepare("UPDATE apps SET name = 'Robot' WHERE id = ?").bind(t.mine.id).run();
  await t.page("/apps", { id: t.agent.id, do: "personal" });
  assert.equal((await name()).name, "Robot (2)");
  await t.page("/apps", { id: t.agent.id, do: "agent", name: "Sorter" });
  await t.page("/apps", { id: t.agent.id, do: "disconnect", sure: "yes" });
  assert.equal(await t.meta(`own_name ${t.agent.id}`), undefined);
});

test("a second connection with the same name gets a number", async () => {
  const t = await setup(FILES);
  await t.connect("Claude"); await t.connect("Claude"); await t.connect("Claude");
  assert.deepEqual((await t.db.prepare("SELECT name FROM apps ORDER BY name").all()).results.map((a) => a.name), ["Claude", "Claude (2)", "Claude (3)"]);
});

test("the answer about confidential documents says how it is now, and the page shows at its top who has them open", async () => {
  const t = await setup(FILES), claude = await t.connect("Claude");
  await t.page("/apps", { id: claude.id, do: "confidential-on" });
  const id = /\/approve\/([\w-]+)/.exec((await claude.use("read_doc", { doc: "Pills", include_confidential: true })).text)[1];
  assert.match(main(await t.page(`/approve/${id}`, { answer: "yes" })), /<h1>Open to Claude until \d+:\d\d [AP]M UTC<\/h1>[\s\S]*Close them now/);
  assert.match(main(await t.page(`/approve/${id}`)), /Open to Claude until/);
  const home = main(await t.page("/"));
  assert.ok(home.indexOf("Your confidential documents are open to Claude until") < home.indexOf("connected AI"));
  // From there it leads back there, and from the page with the AIs back to that one.
  assert.equal((await t.page("/apps", { id: claude.id, do: "confidential-on", to: "/" })).to, "/");
  assert.equal((await t.page("/apps", { id: claude.id, do: "confidential-on" })).to, "/ais");
  assert.equal((await t.page("/apps", { id: claude.id, do: "confidential-on", to: "https://elsewhere.example" })).to, "/ais");
  assert.match(await after(t, await t.page("/apps", { id: claude.id, do: "close" })), /^Closed again: Claude/);
  assert.match(main(await t.page(`/approve/${id}`)), /<h1>Closed again<\/h1>[\s\S]*closed to Claude again/);
  assert.ok(!main(await t.page("/")).includes("are open to Claude"));
  assert.equal(timeOfDay(Date.UTC(2026, 11, 21, 20, 32), "America/New_York"), "3:32 PM");
});

test("waiting questions are shown oldest first, until when they can be answered, and how many more there are", async () => {
  const t = await setup(FILES), claude = await t.connect("Claude"), at = Math.floor(Date.now() / 1000) - 3600;
  await t.db.batch(Array.from({ length: 23 }, (_, i) => t.db.prepare("INSERT INTO asks (id, app, kind, print, title, detail, args, shas, state, result, created, strict) VALUES (?, ?, 'delete_doc', ?, ?, '', '{}', '{}', 'waiting', '', ?, 0)").bind(`question${String(i).padStart(4, "0")}`, claude.id, `p${i}`, `Delete number ${i}.`, at + i)));
  const home = main(await t.page("/"));
  assert.ok(home.indexOf("Delete number 0.") < home.indexOf("Delete number 1."));
  assert.ok(!home.includes("Delete number 20."));
  assert.match(home, /And 3 more, shown when these are answered\./);
  assert.match(home, /You can answer until \d{4}-\d\d-\d\d \d\d:\d\d UTC\./);
});

test("reasons for the owner name no tools", async () => {
  const t = await setup(FILES), claude = await t.connect("Claude");
  const id = /\/approve\/([\w-]+)/.exec((await claude.use("delete_doc", { doc: "Soil", reason: "tidy" })).text)[1];
  t.hub.push({ "concept/soil.md": null });
  const r = main(await t.page(`/approve/${id}`, { answer: "yes" }));
  assert.match(r, /The document is not there any more, so nothing was saved\./);
  assert.ok(!/_docs?\b/.test(r));
  assert.equal(noTools("Saved /a/b.md. Now set the status of /a/b.md to given with update_doc. That is all."), "Saved /a/b.md. That is all.");
  assert.equal(noTools("Nothing about tools.\n- one\n- two"), "Nothing about tools.\n- one\n- two");
});

test("grants on the agent's card can be ended there, and repeated buttons say which one they are", async () => {
  const t = await withAgent(GRANT), home = main(await t.page("/ais"));
  assert.match(home, /You let it:<\/p><ul><li>read documents, and save or suggest changes to them: of every type, in the area home[^<]*<form method="post" action="\/grants"><input type="hidden" name="path" value="grant\/home\.md"><button class="plain" aria-label="End it: researcher may read documents/);
  assert.match(home, /<h3>Claude<\/h3>/);
  // Both connected in the same second, so either can come first.
  for (const name of ["Claude", "Researcher"]) assert.ok(home.includes(`aria-label="Disconnect: ${name}"`), name);
  assert.match(await after(t, await t.page("/grants", { path: "grant/home.md" })), /^The grant is ended/);
  assert.match(main(await t.page("/ais")), /It sees nothing yet/);
});

test("pressing Enter in a list of boxes is not a yes, and the buttons go off once one is pressed", async () => {
  const script = /<script[^>]*>([\s\S]*?)<\/script>/.exec((await (await setup(FILES)).page("/")).text)[1], heard = {};
  new Function("document", "fetch", "addEventListener", script)({ querySelectorAll: () => [], querySelector: () => null }, null, (name, work) => { heard[name] = work; });
  const stopped = (key, type) => { let stop = false; heard.keydown({ key, target: { type }, preventDefault: () => { stop = true; } }); return stop; };
  assert.deepEqual([stopped("Enter", "checkbox"), stopped(" ", "checkbox"), stopped("Enter", "text")], [true, false, false]);
  const button = {}, press = async (defaultPrevented) => { heard.submit({ defaultPrevented, target: { querySelectorAll: () => [button] } }); await new Promise((done) => setTimeout(done, 5)); return !!button.disabled; };
  assert.deepEqual([await press(true), await press(false)], [false, true]);
});

test("the page says when many new apps asked to connect, and where originals belong", async () => {
  const t = await setup({ ...FILES, "original/scan.md": "x\n" }), claude = await t.connect("Claude");
  for (let i = 0; i < 6; i++) await claude.use("find_docs");
  const quiet = main(await t.page("/"));
  assert.ok(!quiet.includes("Many new apps asked to connect"));
  assert.match(quiet, /original\/scan\.md<\/a><br><span class="soft">Originals belong in the folder <strong>_originals<\/strong>/);
  await t.db.batch(Array.from({ length: 60 }, (_, i) => t.db.prepare("INSERT INTO kv (k, v) VALUES (?, ?)").bind(`client:x${i}`, JSON.stringify({ registrationDate: Math.floor(Date.now() / 1000) }))));
  assert.match(main(await t.page("/")), /Many new apps asked to connect in the last hour, so new ones have to wait\. If that was not you, nothing is wrong/);
});

test("the settings page tells to change the line under a heading that is there already", async () => {
  const r = main(await (await setup(FILES)).page("/settings?text"));
  assert.match(r, /change the line under <strong>## Objects<\/strong> to <strong>- on<\/strong>/);
  assert.match(r, /Add the heading, on a line of its own, only if it is not there/);
  assert.match(understood(USUAL), /Objects: off/);
});
