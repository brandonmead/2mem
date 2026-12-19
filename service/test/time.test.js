// Kept in universal time, shown in the owner's own time.
import assert from "node:assert/strict";
import test from "node:test";
import { dayStart, localDay, localTime, zoneName } from "../src/time.js";
import { callTool } from "../src/tools.js";
import { note, service } from "./fakes.js";

const NY = "America/New_York";

test("a moment is shown as the owner's clock shows it", () => {
  assert.equal(localDay("2026-12-17T02:20:04Z", NY), "2026-12-16");
  assert.equal(localTime("2026-12-17T02:20:04Z", NY), "2026-12-16 21:20");
  assert.equal(localTime("2026-12-17T05:00:00Z", NY), "2026-12-17 00:00");
  assert.equal(localTime("2026-12-17T05:00:00Z", null), "2026-12-17 05:00 UTC");
  assert.equal(localDay("2026-12-17T02:20:04Z", undefined), "2026-12-17");
  assert.equal(localDay("2026-12-17", NY), "2026-12-17"); // kept without its time
});

test("a day begins at the owner's midnight, also when the clocks change", () => {
  assert.equal(dayStart("2026-12-16", NY), "2026-12-16T05:00:00Z");
  assert.equal(dayStart("2026-03-08", NY), "2026-03-08T05:00:00Z");
  assert.equal(dayStart("2026-03-09", NY), "2026-03-09T04:00:00Z");
  assert.equal(dayStart("2026-11-01", NY), "2026-11-01T04:00:00Z");
  assert.equal(dayStart("2026-04-05", "Pacific/Auckland"), "2026-04-04T11:00:00Z");
  assert.equal(dayStart("2026-12-16", "Asia/Kolkata"), "2026-12-15T18:30:00Z");
  assert.equal(dayStart("2026-12-16", undefined), "2026-12-16T00:00:00Z");
});

test("only a real time zone is accepted", () => {
  assert.equal(zoneName(NY), NY);
  for (const bad of ["", null, undefined, "Nowhere/Town", "<b>", {}]) assert.equal(zoneName(bad), null);
});

test("an AI sees the owner's dates, in lists, in the history and when it filters", async () => {
  const sv = await service({ "concept/tea.md": note({ title: "Tea", body: "Green." }) });
  const call = async (name, args, zone = NY) => { const s = await sv.session(); s.meta.zone = zone; return (await callTool(s, name, args)).text; };
  await call("find_docs", {});
  sv.db.db.exec("UPDATE documents SET updated = '2026-12-17T02:20:04Z'");
  assert.match(await call("find_docs", { type: "concept" }), /changed 2026-12-16\)/);
  assert.match(await call("find_docs", { type: "concept" }, null), /changed 2026-12-17\)/);
  assert.match(await call("find_docs", { changed_since: "2026-12-16" }), /Tea/);
  assert.match(await call("find_docs", { changed_since: "2026-12-17" }), /No documents match/);
  assert.match(await call("read_doc", { doc: "Tea", show: "history" }), /the person's own time \(America\/New_York\)[\s\S]*- [0-9a-f]{10} {2}\d{4}-\d\d-\d\d \d\d:\d\d {2}\S/);
});
