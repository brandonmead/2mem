// Findings of the second QA round on reading and writing people's documents. Each test fails without its fix.
import assert from "node:assert/strict";
import test from "node:test";
import { fileEvents, happened } from "../src/events.js";
import { mentions } from "../src/map.js";
import * as N from "../src/note.js";
import { joinDocs, splitDoc } from "../src/reshape.js";
import { dayStart, localTime } from "../src/time.js";
import { callTool } from "../src/tools.js";
import { upkeep, upkeepIsDue } from "../src/upkeep.js";
import { parseYaml, setField, writeField } from "../src/yaml.js";
import { note, service } from "./fakes.js";

const start = async (files) => {
  const sv = await service(files), call = async (name, args = {}) => callTool(await sv.session(), name, args);
  for (let i = 0; i < 3; i++) await call("find_docs");
  const update = async (doc, ...edits) => (await call("update_doc", { changes: [{ doc, edits }] })).text;
  /** What 2mem does by itself after the owner's yes. */
  const reshape = async (f, args, open = true) => {
    const s = () => sv.session({ app: { id: "upkeep", name: "2mem" }, open });
    const { shas } = await f(await s(), args).then(() => assert.fail("it asks first"), (e) => { if (!e.shas) throw e; return e; });
    return f(await s(), args, shas);
  };
  return { sv, call, update, reshape, text: (p) => sv.hub.text(p) };
};
const body = (text) => N.split(text).body;

test("an empty id line is filled in, and the document can be read afterwards", async () => {
  for (const line of ["id:", "id: ", "ID:", 'id: ""', "id: # later"]) {
    const t = await start({ "concept/a.md": `---\ntype: concept\ntitle: A\ndescription: About A.\n${line}\nstatus: draft\narea: home\n---\n\nHello.\n` });
    assert.match(await t.update("A", { op: "append", text: "More." }), /^Saved/, line);
    const { header, fields, headerError } = N.parse("concept/a.md", t.text("concept/a.md"));
    assert.equal(headerError, null, line);
    assert.match(fields.id, /^n[0-9a-z]{10}$/);
    assert.equal(header.match(/^id:/gim).length, 1);
    assert.match(header, /^type: concept\ntitle: A\ndescription: About A\.\nid: n\w+\nstatus: draft\narea: home$/);
  }
});

test("a # after any white space comes back as it was written, and only a space or a tab starts a remark", () => {
  for (const space of [" ", "\t", "\u00a0", "\u202f", "\u2003", "\u3000"]) {
    const v = `Invoice${space}#4711 from Miller`;
    for (const [k, value] of [["description", v], ["aliases", [v, "x"]], ["relates_to", [{ path: "/concept/x.md", note: v }]]]) {
      const text = writeField(k, value);
      assert.deepEqual(parseYaml(text)[k], value, JSON.stringify(text));
      assert.ok(text.includes(JSON.stringify(v)), "in quotes, so that every other program reads it the same");
    }
  }
  // As versions before this one wrote it, without quotes.
  assert.equal(parseYaml("a: Invoice\u00a0#4711, paid").a, "Invoice\u00a0#4711, paid");
  assert.deepEqual(parseYaml("a: [no\u00a0#12, b] # both").a, ["no\u00a0#12", "b"]);
  assert.equal(parseYaml("a: x # why").a, "x");
  assert.equal(parseYaml("a: x\t# why").a, "x");
  assert.equal(parseYaml("a: C#").a, "C#");
  // After the end of a list or a quote nothing else can come, so there it is a remark, as in every version before.
  assert.deepEqual(parseYaml("a: [x, y]\u00a0# why").a, ["x", "y"]);
  assert.equal(parseYaml('a: "x"\u00a0# why').a, "x");
});

test("two single quotes inside single quotes are an apostrophe, wherever they are", () => {
  for (const [text, want] of [
    ["a: 'Anna''s order #12'", "Anna's order #12"], ["a: 'It''s Anna''s # one' # a remark", "It's Anna's # one"],
    ["a: ['Anna''s, Tom''s', 'x']", ["Anna's, Tom's", "x"]], ["a:\n- 'Anna''s #1'", ["Anna's #1"]],
    ["a: {path: /x.md, note: 'Anna''s, too'}", { path: "/x.md", note: "Anna's, too" }], ["a:\n  - path: /x.md\n    note: 'Anna''s #1'", [{ path: "/x.md", note: "Anna's #1" }]],
    ["a: '' # empty", ""], ["a: ['', 'b']", ["", "b"]], ["a: '''tis #1' # x", "'tis #1"], ["a: 'x''' # y", "x'"], ["a: don't # x", "don't"],
  ]) assert.deepEqual(parseYaml(text).a, want, text);
  assert.throws(() => parseYaml("a: ['Anna''s, b]"), /never closed/);
  // One too many was read before, and a document must not become unreadable, and so confidential, with an update.
  for (const text of ["a: ['Anna'', b]", "a:\n  - 'Anna'' # x\n  - b"]) assert.deepEqual(parseYaml(text).a, ["Anna'", "b"], text);
  assert.equal(parseYaml(setField("a: 'Anna''s #1'\nb: 1", "b", "2")).a, "Anna's #1");
});

const THREE = { "concept/leaves.md": note({ title: "Leaves", body: "Leaves make mould." }), "concept/compost.md": note({ title: "Compost", body: "Compost needs air." }),
  "concept/mulch.md": note({ title: "Mulch", body: "Mulch keeps water. See [Compost](/concept/compost.md)." }), "record/walk.md": note({ type: "record", title: "Walk", body: "Saw [Compost](/concept/compost.md)." }) };
const JOIN = { into: "concept/leaves.md", docs: ["concept/compost.md", "concept/mulch.md"] };

test("a join is undone in one save, in any order, and says which links stay as they are", async () => {
  for (const order of [[0, 1, 2], [2, 1, 0], [1, 0, 2]]) {
    const t = await start(THREE), told = await t.reshape(joinDocs, JOIN);
    assert.match(told, /Links in these documents lead to it now: Walk\./);
    assert.match(told, /To undo this, ask your AI to restore version \w{10} of \/concept\/leaves\.md and of \/concept\/compost\.md, \/concept\/mulch\.md, all in one save\. The links in the other documents still lead to \/concept\/leaves\.md after that\./);
    const version = /version (\w{10})/.exec(told)[1], paths = [JOIN.into, ...JOIN.docs];
    const r = await t.call("update_doc", { changes: order.map((i) => ({ doc: `/${paths[i]}`, edits: [{ op: "restore", version }] })) });
    assert.match(r.text, /^Saved/);
    for (const p of paths) assert.equal(t.text(p), THREE[p]);
    assert.match(t.text("record/walk.md"), /\[Compost\]\(\/concept\/leaves\.md\)/);
  }
});

test("a document that comes back from a join takes its other names back too, and names given since then stay", async () => {
  const files = { ...THREE, "concept/compost.md": note({ title: "Compost", body: "Compost needs air.", more: "aliases: [Humus]\n" }) };
  const t = await start(files), told = await t.reshape(joinDocs, JOIN), version = /version (\w{10})/.exec(told)[1];
  assert.match(await t.update("/concept/leaves.md", { op: "add", field: "aliases", value: "Leaf litter" }), /^Saved/);
  const r = await t.call("update_doc", { changes: [JOIN.into, ...JOIN.docs].map((p) => ({ doc: `/${p}`, edits: [{ op: "restore", version }] })) });
  assert.match(r.text, /^Saved/);
  assert.equal(t.text("concept/compost.md"), files["concept/compost.md"]);
  assert.match(t.text("concept/leaves.md"), /Leaf litter/);
  assert.doesNotMatch(t.text("concept/leaves.md"), /Humus|Compost|Mulch/);
});

test("a join names ten documents whose links it changed at most, and none that is hidden", async () => {
  const many = Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`record/walk-${i + 10}.md`, note({ type: "record", title: `Walk ${i + 10}`, body: "Saw [Compost](/concept/compost.md)." })]));
  const t = await start({ ...THREE, "record/walk.md": note({ type: "record", title: "Walk", body: "Nothing." }), ...many });
  assert.match(await t.reshape(joinDocs, JOIN), /lead to it now: Walk 10, Walk 11, .*Walk 19 and 3 more\./);
  const none = await start({ ...THREE, "record/walk.md": note({ type: "record", title: "Walk", body: "Nothing." }) });
  assert.doesNotMatch(await none.reshape(joinDocs, JOIN), /lead to it now|other documents/);
  const closed = await start({ ...THREE, "record/clinic.md": note({ type: "record", title: "Clinic", area: "health", body: "Saw [Compost](/concept/compost.md)." }) });
  const told = await closed.reshape(joinDocs, JOIN, false);
  assert.match(told, /lead to it now: Walk and 1 more\./);
  assert.doesNotMatch(told, /clinic/i);
  assert.match(closed.text("record/clinic.md"), /\(\/concept\/leaves\.md\)/);
});

test("a name can move from one document to another in one save, and a name that is in use is still refused", async () => {
  const t = await start({ "concept/a.md": note({ title: "A", more: "aliases: [Shed]\n" }), "concept/b.md": note({ title: "B" }), "concept/c.md": note({ title: "C" }) });
  const add = { op: "add", field: "aliases", value: "Shed" }, both = (first) => t.call("update_doc", { changes: [{ doc: "/concept/b.md", edits: [add] }, { doc: "/concept/a.md", edits: [first] }] });
  assert.match((await both({ op: "append", text: "More." })).text, /The name "Shed" is already used by "A" in this save/);
  assert.match(await t.update("/concept/b.md", add), /The name "Shed" is already used by "A" \(\/concept\/a\.md\)/);
  assert.match((await both({ op: "remove", field: "aliases", value: "Shed" })).text, /^Saved/);
  assert.match(await t.update("/concept/c.md", add), /already used by "B" \(\/concept\/b\.md\)/);
});

test("tags as Obsidian writes them, and other problems a document had already, stop no join and no split", async () => {
  const long = ["Roof", "Walls", "Pipes"].map((h) => `## ${h}\n\n${`About ${h}, a lot of words. `.repeat(100)}\n`).join("\n");
  for (const [more, tags] of [["tags: garden\n", ["garden"]], ["tags: [Garden]\n", ["Garden"]], ['tags:\n  - "#garden"\n', ["#garden"]], ["tags: [home/roof]\n", ["home/roof"]], ["tags:\n", []]]) {
    const a = await start({ ...THREE, "concept/compost.md": note({ title: "Compost", body: "Compost needs air.", more }) });
    assert.match(await a.reshape(joinDocs, JOIN), /^Done/, more);
    assert.deepEqual(N.tagsOf(N.parse("x", a.text(JOIN.into)).fields), tags);
    const b = await start({ "concept/house.md": note({ title: "House", body: long, more }) });
    assert.match(await b.reshape(splitDoc, { doc: "concept/house.md" }), /^Done/, more);
    assert.deepEqual(N.tagsOf(N.parse("x", b.text("concept/house-roof.md")).fields), tags);
  }
  const old = await start({ "concept/house.md": note({ title: "House", body: long, area: "garage" }) });
  assert.match(await old.reshape(splitDoc, { doc: "concept/house.md" }), /^Done/, "an area that is not listed any more");
});

test("upkeep does not suggest what would be refused", async () => {
  const long = ["Roof", "Walls", "Pipes"].map((h) => `## ${h}\n\n${`A long line about ${h}.\n`.repeat(700)}`).join("\n");
  const files = { ...Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`record/day-${i}.md`, note({ type: "record", title: `Day ${i}`, body: `Number ${i}.` })])), "concept/house.md": note({ title: "House", body: long }) };
  const ideas = async (more) => {
    const { sv } = await start({ ...files, ...more });
    for (let i = 0; upkeepIsDue((await sv.session()).meta); i++) { assert.ok(i < 50); await upkeep(await sv.session({ app: null })); }
    return (await sv.db.prepare("SELECT title FROM asks WHERE kind = 'split'").all()).results.map((r) => r.title);
  };
  assert.deepEqual(await ideas({}), ['Split "House" into 4 documents']);
  assert.deepEqual(await ideas({ "concept/house-roof.md": note({ title: "House: Roof", body: "There already." }) }), []);
});

test("words with vowel signs are looked for whole, in the index as it is", async () => {
  const words = { Hindi: ["बगीचा", "बगीचा में पानी देना", "किताब और चाय, बग नहीं"], Tamil: ["தோட்டம்", "தோட்டம் நீர்", "புத்தகம் படி தட ம"], Thai: ["น้ำ", "รด น้ำ ต้นไม้", "อ่าน หนังสือ น า"],
    Hebrew: ["שָׁלוֹם", "שָׁלוֹם לך", "בַּיִת שלי"], Arabic: ["كِتَاب", "كِتَاب جديد", "بيت كبير"], accents: ["Größe", "die Größe école", "die Grüße"], decomposed: ["e\u0301cole", "une école", "une colle"], unusual: ["x\u0302y", "the x\u0302y axis", "x or y"] };
  for (const [name, [word, has, not]] of Object.entries(words)) {
    const t = await start({ "concept/one.md": note({ title: "One", body: has }), "concept/two.md": note({ title: "Two", body: not }) });
    const { text } = await t.call("find_docs", { query: word });
    assert.deepEqual([...text.matchAll(/^\d+\. \[(\w+)\]/gm)].map((m) => m[1]), ["One"], name);
  }
  const t = await start({ "concept/one.md": note({ title: "One", body: "I love tea." }) });
  assert.match((await t.call("find_docs", { query: "❤️ tea" })).text, /\[One\][\s\S]*has the word/, "a sign that only changes how an emoji looks is no word");
});

test("the name of a document is not seen inside a longer word with vowel signs", async () => {
  const t = await start({ "concept/a.md": note({ title: "पुस्तक" }), "concept/b.md": note({ title: "Garden" }) }), s = await t.sv.session();
  const found = async (text) => (await mentions(s, text, new Set())).map((m) => m.path);
  assert.deepEqual(await found("मेरी पुस्तक यहाँ है"), ["concept/a.md"]);
  assert.deepEqual(await found("मेरी पुस्तकें यहाँ हैं"), []);
  assert.deepEqual(await found("पुस्तकें और पुस्तक"), ["concept/a.md"], "the name comes after the longer word");
  assert.deepEqual(await found("My ❤️Garden"), ["concept/b.md"]);
});

test("a day whose midnight does not exist begins at its first moment", () => {
  for (const [zone, day, at] of [["America/Santiago", "2026-09-06", "2026-09-06T04:00:00Z"], ["America/Havana", "2026-03-08", "2026-03-08T05:00:00Z"], ["Atlantic/Azores", "2026-03-29", "2026-03-29T01:00:00Z"],
    ["Asia/Beirut", "2026-03-29", "2026-03-28T22:00:00Z"], ["America/Santiago", "2026-04-05", "2026-04-05T04:00:00Z"], ["America/Santiago", "2026-09-07", "2026-09-07T03:00:00Z"]]) {
    assert.equal(dayStart(day, zone), at, `${zone} ${day}`);
    assert.equal(localTime(at, zone).slice(0, 10), day);
  }
});

test("the files of what happened go on after a day whose midnight does not exist", async () => {
  for (const [zone, day] of [["America/Santiago", "2025-09-07"], ["Pacific/Apia", "2011-12-31"]]) {
    const sv = await service(), from = Date.parse(dayStart(day, zone)), all = [-20, -3, -0.5, 0.5, 1.5, 30];
    for (const h of all) await happened(sv.db, { who: "Claude", what: "saved", title: `Event ${h}` }, from + h * 3_600_000);
    let runs = 0;
    for (; runs < 20; runs++) { const s = await sv.session(); s.meta.zone = zone; if (!await fileEvents(s)) break; }
    assert.ok(runs < 10, `${zone}: it comes to an end`);
    for (const h of all) {
      const own = localTime(new Date(from + h * 3_600_000).toISOString(), zone).slice(0, 10);
      const homes = [...sv.hub.now.files].filter(([, t]) => t.split("\n").some((l) => l.endsWith(`: Event ${h}`))).map(([p]) => p);
      assert.deepEqual(homes, [`_meta/events/${own}.md`], `${zone} ${h}`);
    }
  }
});

test("what is added keeps the spaces its first line begins with, and a row joins the table above it", async () => {
  const add = async (was, text) => body((await N.applyEdits(note({ title: "A", body: was }), [{ op: "append", text }], { version: "0123456789" })).text).trim();
  assert.equal(await add("- Market\n  - apples", "  - pears\n  - plums"), "- Market\n  - apples\n  - pears\n  - plums");
  assert.equal(await add("- Market", "\n\n  - apples\n\n"), "- Market\n  - apples");
  assert.equal(await add("Run this:", "    one\n    two"), "Run this:\n\n    one\n    two");
  assert.equal(await add("Text", " \n\t\nMore "), "Text\n\nMore");
  const table = "| a | b |\n|---|---|\n| 1 | 2 |";
  assert.equal(await add(table, "| 3 | 4 |\n| 5 | 6 |"), `${table}\n| 3 | 4 |\n| 5 | 6 |`);
  assert.equal(await add("| a | b |\n| :-- | --: |", "| 3 | 4 |"), "| a | b |\n| :-- | --: |\n| 3 | 4 |");
  assert.equal(await add(table, "| c | d |\n|---|---|\n| 3 | 4 |"), `${table}\n\n| c | d |\n|---|---|\n| 3 | 4 |`, "another table stays another table");
  assert.equal(await add(`${table}\n\nText`, "| 3 | 4 |"), `${table}\n\nText\n\n| 3 | 4 |`);
  assert.equal(await add("| not a table |", "| 3 | 4 |"), "| not a table |\n\n| 3 | 4 |");
  assert.equal(await add(table, "Text"), `${table}\n\nText`);
  await assert.rejects(add("Text", " \n\t"), /"text" is empty/);
  // The same again is still not added twice, in a section too.
  const twice = await N.applyEdits(note({ title: "A", body: "## Log\n\n- x\n  - y\n\n## End\n\nz" }), [{ op: "append", section: "Log", text: "  - y" }], { version: "0123456789" });
  assert.ok(twice.already);
});

test("a link in inline code is an example, not a link", async () => {
  const links = (text) => N.bodyLinks("concept/a.md", text);
  assert.deepEqual(links("Write `[Tea](/concept/tea.md)` or ``[Tea](/concept/tea.md)``."), []);
  assert.deepEqual(links("[`tea`](/concept/tea.md) and `code` and [Milk](milk.md#cold)"), ["concept/tea.md", "concept/milk.md"]);
  // A backtick that is alone in its paragraph, list item, heading or row begins no code. Two of them in one paragraph do, as on GitHub.
  for (const text of ["One ` alone and [Tea](/concept/tea.md)\n\nand another ` here", "- one ` x\n- [Tea](/concept/tea.md)\n- another ` y", "# A ` b\n[Tea](/concept/tea.md) `", "| a ` | b |\n| [Tea](/concept/tea.md) | ` |"]) assert.deepEqual(links(text), ["concept/tea.md"], text);
  assert.deepEqual(links("One ` and [Tea](/concept/tea.md)\nand another ` here"), []);
  assert.deepEqual(links("<!-- [A](/a.md) -->\n```\n[B](/b.md)\n```\n~~~\n[C](/c.md)\n~~~\n[D](/d.md)"), ["d.md"]);
  const t = await start({ "concept/tea.md": note({ title: "Tea" }), "concept/a.md": note({ title: "A", body: "Write `[Tea](/concept/tea.md)` for a link, not `[x](../../../y.md)`." }) });
  assert.match(await t.update("Tea", { op: "rename", title: "Green tea" }), /No other document you can see needed a link changed/);
  assert.match(t.text("concept/a.md"), /`\[Tea\]\(\/concept\/tea\.md\)`/);
  assert.doesNotMatch((await t.call("find_docs", { problems: true })).text, /\[A\]/);
});
