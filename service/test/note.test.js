import assert from "node:assert/strict";
import test from "node:test";
import * as N from "../src/note.js";
import { parseYaml, setField, writeField } from "../src/yaml.js";

const AREAS = [{ name: "home" }, { name: "health", confidential: true }];
const NOTE = `---
type: concept
title: Garden plan
description: What grows where, and why.
id: nabc1234567
status: draft
area: home
# a comment the owner wrote
tags: [garden, spring]
relates_to:
  - {path: /reference/tools.md, note: "what the plan needs: spades"}
---

Intro line.

## Beds

- tomatoes
- beans

### Soil

Loam.

## Water

Twice a week.
`;
const ctx = { version: "0123456789abcdef", older: async () => NOTE };
const edit = (edits, text = NOTE) => N.applyEdits(text, edits, ctx);
const refused = (p, re) => assert.rejects(p, (e) => e instanceof N.Refusal && re.test(e.message));

test("header: every accepted form is read", () => {
  const f = parseYaml([
    "a: plain words: not here".replace(": not", " not"), 'b: "x: \\"y\\" # no comment"', "c: 'it''s'", "d: [one, \"two, three\", four]",
    "e:", "  - {path: /concept/x.md, note: \"why, though\"}", "  - path: /concept/y.md", "    note: block form",
    "f: |-", "  line one", "  line two", "g:", "h: true", "i: 2026-01-02 # when", "j:", "- flat", "- list", "k: {by: someone, at: \"10:00\"}",
    "l: https://example.com/a#b", "m: don't, really",
  ].join("\n"));
  assert.deepEqual(f, {
    a: "plain words not here", b: 'x: "y" # no comment', c: "it's", d: ["one", "two, three", "four"],
    e: [{ path: "/concept/x.md", note: "why, though" }, { path: "/concept/y.md", note: "block form" }],
    f: "line one\nline two", g: null, h: true, i: "2026-01-02", j: ["flat", "list"], k: { by: "someone", at: "10:00" },
    l: "https://example.com/a#b", m: "don't, really",
  });
});

test("header: what cannot be read is named, never guessed", () => {
  for (const bad of ["just words", "a: [1, 2", 'a: "open', "a: 1\na: 2", "a: *ref", "a: x\n  stray: y"]) {
    assert.throws(() => parseYaml(bad), /header line|appears twice|starts with/, bad);
  }
});

test("header: what is written can be read back", () => {
  for (const v of ["plain", "with: colon", "# hash", "yes", "2026", "a, b", 'say "hi"', "line\nbreak", "[x]", "ends:", " pad ", "café", "-dash", "", "…"]) {
    assert.equal(parseYaml(writeField("k", v)).k, v, JSON.stringify(v));
    assert.deepEqual(parseYaml(writeField("k", [v])).k, [v], JSON.stringify([v]));
    assert.deepEqual(parseYaml(writeField("k", [{ path: "/a.md", note: v }])).k, [{ path: "/a.md", note: v }]);
  }
});

test("header: changing one field leaves the others alone", () => {
  const h = N.split(NOTE).header;
  const out = setField(h, "tags", ["garden"]);
  assert.equal(out, h.replace("tags: [garden, spring]", "tags: [garden]"));
  assert.ok(!setField(h, "relates_to", null).includes("/reference/tools.md"));
  assert.ok(setField(h, "aliases", ["x"]).endsWith("\naliases: [x]"));
});

test("sections join back to the exact body, and ignore headings inside code", () => {
  const body = "\npre\n\n# One\ntext\n```sh\n# not a heading\n```\n## Two ##\n\n# Three\nend";
  const s = N.sections(body);
  assert.equal(s.map((x) => x.text).join(""), body);
  assert.deepEqual(s.map((x) => x.heading), ["", "One", "Two", "Three"]);
  for (const b of ["", "\n", "x", "# A", "```\nopen fence\n# no"]) assert.equal(N.sections(b).map((x) => x.text).join(""), b);
});

test("replace needs exactly one match", async () => {
  const { text, shown } = await edit([{ op: "replace", find: "Twice a week.", with: "Once a week." }]);
  assert.equal(text, NOTE.replace("Twice", "Once"));
  assert.match(shown[0], /- Twice a week\.\n\+ Once a week\./);
  await refused(edit([{ op: "replace", find: "missing words", with: "x" }]), /not found/);
  await refused(edit([{ op: "replace", find: "a", with: "x" }]), /more than once/);
  await refused(edit([{ op: "replace", find: "title: Garden plan", with: "x" }]), /header/);
  await refused(edit([{ op: "replace", find: "", with: "x" }]), /empty/);
});

test("overlapping matches count as more than one", async () => {
  await refused(edit([{ op: "replace", find: "aa", with: "b" }], "---\ntitle: x\n---\naaa"), /more than once/);
});

test("sending the same edit again is safe and says so", async () => {
  const e = [{ op: "replace", find: "Twice a week.", with: "Once a week." }, { op: "append", text: "- peas", section: "Beds" }];
  const first = await edit(e);
  const again = await N.applyEdits(first.text, e, ctx);
  assert.equal(again.text, first.text);
  assert.equal(again.already, true);
  assert.equal(first.already, false);
});

test("append goes to the end of the document or of a section with its smaller headings", async () => {
  assert.ok((await edit([{ op: "append", text: "Last words." }])).text.endsWith("Twice a week.\n\nLast words.\n"));
  const { text } = await edit([{ op: "append", text: "More soil.", section: "## beds" }]);
  assert.match(text, /Loam\.\n\nMore soil\.\n\n## Water/);
  await refused(edit([{ op: "append", text: "x", section: "Nope" }]), /Sections: Beds; Soil; Water/);
});

test("a list item joins the list above it", async () => {
  const { text } = await edit([{ op: "append", text: "- peas", section: "L" }], "---\ntitle: x\n---\n## L\n\n- beans\n\n## M\n");
  assert.ok(text.includes("- beans\n- peas\n\n## M\n"));
});

test("all edits in a save work or none do", async () => {
  await refused(edit([{ op: "replace", find: "Loam.", with: "Clay." }, { op: "replace", find: "zzz", with: "" }]), /Edit 2/);
});

test("fields, tags and links change without touching the body", async () => {
  const { text } = await edit([
    { op: "set", field: "status", value: "stable" }, { op: "add", field: "tags", value: "food" }, { op: "remove", field: "tags", value: "spring" },
    { op: "add", field: "relates_to", value: { path: "/concept/compost.md", note: "feeds the beds" } },
  ]);
  const n = N.parse("concept/garden-plan.md", text);
  assert.equal(n.fields.status, "stable");
  assert.deepEqual(n.fields.tags, ["garden", "food"]);
  assert.deepEqual(N.relatesOf(n.fields).map((r) => r.path), ["reference/tools.md", "concept/compost.md"]);
  assert.equal(n.body, N.split(NOTE).body);
  assert.ok(n.header.includes("# a comment the owner wrote"));
  await refused(edit([{ op: "set", field: "id", value: "x" }]), /cannot be changed/);
  await refused(edit([{ op: "set", field: "type", value: "record" }]), /Create a new document/);
});

test("a rewrite from an old copy is refused", async () => {
  await refused(edit([{ op: "rewrite", text: "New." }]), /needs "version"/);
  await refused(edit([{ op: "rewrite", text: "New.", version: "ffffffffff" }]), /has changed/);
  await refused(edit([{ op: "rewrite", text: "New.", version: "0" }]), /has changed/);
  const { text } = await edit([{ op: "rewrite", text: "New.", version: "0123456789" }]);
  assert.equal(N.split(text).body, "\nNew.\n");
  assert.equal(N.split(text).header, N.split(NOTE).header);
});

test("too much new text in one save is refused", async () => {
  await refused(edit([{ op: "append", text: "x".repeat(N.MAX_NEW_TEXT + 1) }]), /at most 40000/);
});

test("large cuts are recognised, small ones are not", () => {
  const big = NOTE + "word ".repeat(400);
  assert.equal(N.isLargeCut(big, NOTE), true);
  assert.equal(N.isLargeCut(NOTE, NOTE.replace("Intro line.", "")), false);
  assert.equal(N.isLargeCut(big, big.slice(0, -300)), false);
});

test("a good document has no problems, and each rule names its own", () => {
  const good = N.parse("concept/garden-plan.md", NOTE);
  assert.deepEqual(N.problems(good, AREAS), []);
  const codes = (path, text) => N.problems(N.parse(path, text), AREAS).map((p) => p.code);
  assert.deepEqual(codes("record/garden-plan.md", NOTE), ["type"]);
  assert.deepEqual(codes("concept/x.md", "no header"), ["header"]);
  assert.deepEqual(codes("concept/x.md", NOTE.replace("status: draft", "status: done").replace("area: home", "area: boat")), ["status", "area"]);
  assert.deepEqual(codes("concept/x.md", NOTE.replace("tags: [garden, spring]", "tag: [Garden]")), ["field:tag"]);
  assert.deepEqual(codes("concept/x.md", NOTE.replace("[garden, spring]", "[Garden Beds]")), ["tag:Garden Beds"]);
  assert.deepEqual(codes("concept/x.md", NOTE.replace(', note: "what the plan needs: spades"', "")), ["relates:/reference/tools.md"]);
  assert.deepEqual(codes("concept/x.md", NOTE + "[up](../../x.md)"), ["link:outside"]);
  assert.deepEqual(codes("_originals/x.md", NOTE.replace("type: concept", "type: original").replace("area: home\n", "")), ["missing:creator", "missing:rights"]);
});

test("links resolve from any folder, and skip code, comments and the web", () => {
  const body = "[a](/concept/a.md) [b](b.md#part) [c](../record/c%20d.md) <!-- [x](/no.md) -->\n```\n[y](/no.md)\n```\n[w](https://example.com/z.md)";
  assert.deepEqual(N.bodyLinks("concept/me.md", body), ["concept/a.md", "concept/b.md", "record/c d.md"]);
});

test("file names, settings and tags", () => {
  assert.equal(N.slug("Café & Mom's Plan (2026)"), "cafe-moms-plan-2026");
  assert.equal(N.slug("日本"), "日本");
  assert.match(N.newId(), /^n[0-9a-z]{10}$/);
  assert.equal(N.isNotePath("concept/sub/x.md"), true);
  for (const p of ["_meta/settings.md", "README.md", "concept/x.txt", "other/x.md", "conceptx/a.md"]) assert.equal(N.isNotePath(p), false, p);
  assert.deepEqual(N.parseSettings("# S\n\n## Areas\n\n- home: the house\n- health (confidential): care\n\n## Other\n- nope: x\n").areas,
    [{ name: "home", confidential: false, about: "the house" }, { name: "health", confidential: true, about: "care" }]);
  const have = ["recipes", "home-network", "plan-2025", "insurance"];
  assert.equal(N.similarTag("recipe", have), "recipes");
  assert.equal(N.similarTag("network-home", have), "home-network");
  assert.equal(N.similarTag("homenetwork", have), "home-network");
  assert.equal(N.similarTag("insurence", have), "insurance");
  assert.equal(N.similarTag("plan-2026", have), null);
  assert.equal(N.similarTag("recipes", have), null);
  assert.equal(N.similarTag("garden", have), null);
});

test("a composed document passes the rules", () => {
  const text = N.compose({ type: "concept", title: "Yes", description: "A note: with a colon.", id: N.newId(), status: "draft", area: "home", tags: ["a"], body: "Hello" });
  const n = N.parse("concept/yes.md", text);
  assert.deepEqual(N.problems(n, AREAS), []);
  assert.equal(n.fields.title, "Yes");
  assert.equal(n.body, "\nHello\n");
});
