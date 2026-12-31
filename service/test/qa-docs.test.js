// Findings of the QA round on what the guides promise. Each test fails without its fix.
import assert from "node:assert/strict";
import test from "node:test";
import { compare } from "../src/check.js";
import { message, notYours } from "../src/pages.js";
import { note } from "./fakes.js";
import { setup } from "./setup.js";

const AREAS = "## Areas\n\n- home: house\n- health (confidential): body\n";
const BROKEN = "---\ntype: record\ntitle: Test results\ndescription: Blood\nstatus: stable\narea health\n---\nHigh sugar.\n";

test("files 2mem cannot use: the owner's page lists them, an AI hears only how many, once", async () => {
  const t = await setup({ "_meta/settings.md": AREAS, "README.md": "# Mine\n", "record/roof.md": note({ type: "record", title: "Roof", body: "Tiles." }) });
  const ai = await t.connect("Claude");
  const quiet = await ai.use("find_docs", { problems: true });
  assert.doesNotMatch(quiet.text, /cannot be used/, "a README is not a file somebody misses");
  assert.doesNotMatch((await t.page("/")).text, /2mem does not use|cannot read the lines at the top/);

  t.hub.push({ "Trip to #Rome.md": "Pasta.\n", "old notes/car.md": "Oil.\n", ".obsidian/x.md": "No.\n", "record/test-results.md": BROKEN, "reference/bike.md": "Chain.\n" });
  const first = (await ai.use("find_docs", { query: "roof" })).text;
  assert.match(first, /4 files in the documents repository cannot be used/);
  const list = (await ai.use("find_docs", { problems: true })).text;
  assert.match(list, /Tell the person: 4 files in the documents repository cannot be used/);
  for (const said of [first, list]) assert.doesNotMatch(said, /Rome|car\.md|test-results|Test results|sugar|bike/i, "no name reaches an AI");
  assert.doesNotMatch((await ai.use("find_docs", { query: "roof" })).text, /cannot be used/, "said once");

  const page = (await t.page("/")).text;
  assert.match(page, /cannot read the lines at the top of these documents[\s\S]*record\/test-results\.md[\s\S]*reference\/bike\.md[\s\S]*has no header/);
  assert.match(page, /2 files 2mem does not use[\s\S]*Trip%20to%20%23Rome\.md"[\s\S]*old%20notes\/car\.md/);
  assert.doesNotMatch(page, /\.obsidian|README\.md<\/a>/);

  t.hub.push({ "Trip to #Rome.md": null, "old notes/car.md": null, "reference/bike.md": null, "record/test-results.md": BROKEN.replace("area health", "area: health") });
  await ai.use("find_docs", { query: "roof" });
  assert.doesNotMatch((await t.page("/")).text, /cannot be used|2mem does not use|cannot read the lines at the top/, "put right, so it is not mentioned any more");
});

test("files that were there before 2mem looked for them are found at the regular check", async () => {
  const t = await setup({ "_meta/settings.md": AREAS, "loose.md": "Loose.\n", "record/test-results.md": BROKEN });
  await (await t.connect("Claude")).use("find_docs", { query: "roof" });
  // As after an update from a version that did not look: everything is read, and nothing is written down about these.
  await t.db.prepare("DELETE FROM meta WHERE k IN ('unread', 'findings', 'seen')").run();
  await compare(await t.session());
  const page = (await t.page("/")).text;
  assert.match(page, /2 files in the documents repository cannot be used/);
  assert.match(page, /cannot read the lines at the top of this document[\s\S]*record\/test-results\.md[\s\S]*1 file 2mem does not use[\s\S]*loose\.md/);
});

test("an agent hears nothing about files 2mem cannot use", async () => {
  const t = await setup({ "_meta/settings.md": AREAS, "loose.md": "Loose.\n" });
  const agent = await t.connect("Robot");
  await t.page("/apps", { id: agent.id, do: "agent", name: "Researcher", sure: "yes" });
  for (const input of [{ problems: true }, { query: "loose" }]) assert.doesNotMatch((await agent.use("find_docs", input)).text, /cannot be used|loose\.md/);
});

test("a heading that is in the settings twice is refused, and says which", async () => {
  const t = await setup({ "_meta/settings.md": `${AREAS}\n## Ledger\n\n- off\n` });
  const version = /name="version" value="([^"]*)"/.exec((await t.page("/settings")).text)[1];
  const twice = await t.page("/settings", { version, text: `${AREAS}\n## Ledger\n\n- off\n\n## Objects\n\n- on\n` });
  assert.match(twice.text, /The heading (?:"|&#34;|&quot;)## Objects(?:"|&#34;|&quot;) is there twice\. Keep one/);
  assert.doesNotMatch(t.hub.text("_meta/settings.md"), /- on/);
  assert.match((await t.page("/settings", { version, text: `${AREAS}\n## Ledger\n\n- on\n` })).text, /Your settings are saved/);
});

test("a new grant or approval says that the person still has to be asked, and following that gives the link", async () => {
  const t = await setup({ "_meta/settings.md": `${AREAS}\n## Ledger\n\n- on\n`, "record/roof.md": note({ type: "record", title: "Roof", body: "Tiles." }) });
  const ai = await t.connect("Claude");
  const made = (await ai.use("create_doc", { docs: [{ type: "grant", title: "Robot at home", description: "Reads home.", area: "home", body: "For the robot.", fields: { agent: "robot", access: "read", areas: ["home"] } }] })).text;
  assert.match(made, /This grant does not count yet: the person has not been asked\. Now set the status of \/grant\/robot-at-home\.md to given/);
  const asked = (await ai.use("update_doc", { changes: [{ doc: "/grant/robot-at-home.md", edits: [{ op: "set", field: "status", value: "given" }] }] })).text;
  assert.match(asked, /https:\/\/my\.example\.com\/approve\//);
  assert.doesNotMatch((await ai.use("create_doc", { docs: [{ type: "record", title: "Gutter", description: "Clean.", area: "home", body: "Leaves." }] })).text, /does not count yet/);
});

test("somebody else's 2mem: the page says what to do, and not whose it is", async () => {
  const team = await message("This is not your 2mem", notYours(true)).text(), alone = await message("This is not your 2mem", notYours(false)).text();
  assert.match(team, /somebody else's 2mem[\s\S]*Nothing was connected[\s\S]*Claude Team[\s\S]*press Connect in your AI again/);
  assert.match(alone, /Sign out of GitHub, sign in with that account, and open this page again/);
  assert.doesNotMatch(alone, /Claude Team/);
});
