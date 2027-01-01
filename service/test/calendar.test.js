// Events: what comes up on a day, once or again and again. First only the days, then the whole way through a 2mem.
import assert from "node:assert/strict";
import test from "node:test";
import { YEAR, exceptionsOf, firstDay, later, nextDate, readRepeat, series, workOut } from "../src/repeat.js";
import { loadMeta } from "../src/store.js";
import { localDay } from "../src/time.js";
import { FakeD1, SETTINGS, note } from "./fakes.js";
import { setup as empty } from "./setup.js";

/* The days */

const next = (words, date, n = 3) => {
  const { rule, wrong } = readRepeat(words, date), out = [];
  assert.ok(rule, wrong);
  for (let i = 0, d = date; i < n; i++) out.push(d = nextDate(rule, d));
  return out.join(" ");
};
const words = (t, date) => readRepeat(t, date).words;

test("the same date comes back in every month and year, also when the month is too short for it", () => {
  assert.equal(next("every year on May 1", "2027-05-01"), "2028-05-01 2029-05-01 2030-05-01");
  assert.equal(next("every year", "2028-02-29", 4), "2029-02-28 2030-02-28 2031-02-28 2032-02-29");
  assert.equal(next("every month", "2027-01-31", 4), "2027-02-28 2027-03-31 2027-04-30 2027-05-31");
  assert.equal(next("every month on day 30", "2027-01-30"), "2027-02-28 2027-03-30 2027-04-30");
  assert.equal(next("quarterly", "2027-02-15"), "2027-05-15 2027-08-15 2027-11-15");
  assert.equal(next("every month on the 1st and 15th", "2027-01-15"), "2027-02-01 2027-02-15 2027-03-01");
  assert.equal(next("every 2 years on May 1", "2027-05-01"), "2029-05-01 2031-05-01 2033-05-01");
  assert.equal(next("every year on January 15, April 15, June 15 and September 15", "2027-06-15"), "2027-09-15 2028-01-15 2028-04-15");
});

test("so many days, and days of the week", () => {
  assert.equal(next("every 10 days", "2027-02-25"), "2027-03-07 2027-03-17 2027-03-27");
  assert.equal(next("every Monday and Thursday", "2027-01-04"), "2027-01-07 2027-01-11 2027-01-14");
  assert.equal(next("every other week on Friday", "2027-01-08"), "2027-01-22 2027-02-05 2027-02-19");
  assert.equal(next("every 2 weeks on Tuesday and Thursday", "2027-01-05", 4), "2027-01-07 2027-01-19 2027-01-21 2027-02-02");
  assert.equal(next("every weekday", "2027-01-01"), "2027-01-04 2027-01-05 2027-01-06");
  assert.equal(next("every month on the second Tuesday", "2027-01-12"), "2027-02-09 2027-03-09 2027-04-13");
  assert.equal(next("the last Friday of every month", "2027-01-29"), "2027-02-26 2027-03-26 2027-04-30");
  assert.equal(next("every year on the fourth Thursday of November", "2027-11-25"), "2028-11-23 2029-11-22 2030-11-28");
  assert.equal(firstDay(readRepeat("every month on the second Tuesday").rule, "2027-01-13"), "2027-02-09");
});

test("what was written is kept in one way, that says the same again", () => {
  for (const [t, date, to] of [["yearly", "2027-05-01", "every year on May 1"], ["Every Mon, Wed & Fri", "", "every week on Monday, Wednesday and Friday"], ["every 2 weeks", "2027-01-08", "every 2 weeks on Friday, counted from 2027-01-08"], ["every month on the last day", "", "every month on the last day"],
    ["every month on 15 and the last day", "", "every month on day 15 and the last day"], ["30 days after it is done", "", "30 days after it was done"], ["1 year after last_done", "", "1 year after it was done"], ["every quarter on the 15th", "2027-02-15", "every 3 months on day 15, counted from 2027-02-15"]]) {
    assert.equal(words(t, date), to, t); assert.equal(words(to, date), to, to);
  }
  for (const t of ["biweekly", "every fifth Monday", "every 2nd Tuesday", "every February 30", "every 0 days", "every 4000 days", "every month on day 32", "every month on day 0", "every year on Smarch 1", "whenever", "every", "every m", "every year on May", "every day on Monday", "every week, counted from 2027-02-30"]) assert.match(readRepeat(t, "2027-01-05").wrong ?? t, /Write it like one of these/, t);
  assert.match(readRepeat("every month").wrong, /does not say on which day of the month/);
});

test("a date that was moved counts as the one it was, and does not shift those after it", () => {
  // An extension from May 1 to May 15, and a meeting a day early.
  assert.equal(next("every year on May 1", "2027-05-15", 1), "2028-05-01");
  assert.equal(next("every year on May 1", "2027-04-28", 1), "2028-05-01");
  assert.equal(next("every 3 months on day 15, counted from 2027-02-15", "2027-06-20", 1), "2027-08-15");
  assert.equal(next("every week on Tuesday", "2027-01-06", 1), "2027-01-12"); assert.equal(next("every week on Tuesday", "2027-01-11", 1), "2027-01-19");
  assert.deepEqual([later("2027-01-31", 1, "month"), later("2028-02-29", 1, "year"), later("2027-12-31", 1)], ["2027-02-28", "2029-02-28", "2028-01-01"]);
});

test("a filing that was missed is never left out, and a meeting that is over is", () => {
  const old = { status: "planned", kind: "compliance", date: "2027-01-01", repeats: "every month on day 1" }, done = (kind) => workOut({ f: { ...old, kind, status: "done" }, old: { ...old, kind }, today: "2027-04-10" });
  assert.match(done("compliance").said[0], /The next date is 2027-02-01\. That day is over too, so it is late/);
  assert.match(done("other").said[0], /The next date is 2027-05-01\. Left out, because those days are over: 2027-02-01, 2027-03-01 and 2027-04-01/);
  // A meeting was on its day, and what was filed was filed today.
  assert.equal(done("meeting").set.last_done, "2027-01-01"); assert.equal(done("compliance").set.last_done, "2027-04-10");
});

const TUESDAYS = "every month on the second Tuesday";
test("every date of a series, with single ones moved or left out", () => {
  const all = (t, date, not, until) => series(readRepeat(t, date).rule, date, exceptionsOf(not), until).map((x) => x.date + (x.base === x.date ? "" : ` for ${x.base}`)).join(", ");
  assert.equal(all(TUESDAYS, "2027-01-12", ["2027-03-09 to 2027-03-11", "2027-04-13 skipped"], "2027-06-30"), "2027-01-12, 2027-02-09, 2027-03-11 for 2027-03-09, 2027-05-11, 2027-06-08");
  assert.equal(all("every 10 days", "2027-01-12", ["2027-02-01 skipped"], "2027-02-28"), "2027-01-12, 2027-01-22, 2027-02-11, 2027-02-21");
  assert.equal(all("30 days after it was done", "2027-01-12", [], "2027-12-31"), "2027-01-12");
  // One that is moved into the period, and one that is moved out of it.
  assert.equal(all(TUESDAYS, "2027-01-12", ["2027-02-09 to 2027-02-05"], "2027-02-06"), "2027-01-12"); assert.equal(all(TUESDAYS, "2027-01-12", ["2027-02-09 to 2027-02-12"], "2027-02-10"), "2027-01-12");
});

test("single later dates: only ones that are in the series, and they go when their day has come", () => {
  const old = { status: "planned", kind: "meeting", date: "2027-01-12", repeats: TUESDAYS }, save = (f, was = old, today = "2027-01-02") => workOut({ f, old: was, today });
  assert.deepEqual(save({ ...old, exceptions: ["2027-04-13 skip", "2027-03-09 moved to 2027-03-11"] }).set.exceptions, ["2027-03-09 to 2027-03-11", "2027-04-13 skipped"]);
  for (const [x, why] of [["2027-03-10 skipped", /not one of its dates\. The next ones are 2027-02-09, /], ["2027-01-12 skipped", /is its next date/], ["2027-03-09 to 2027-04-20", /not between the dates before and after it/], ["2027-03-09 to 2027-02-01", /not between/], ["2029-01-09 skipped", /more than a year ahead/], ["March skipped", /written like/], ["2027-03-09 to 2027-02-30", /written like/]]) assert.match(save({ ...old, exceptions: [x] }).wrong[0] ?? x, why, x);
  assert.match(save({ ...old, repeats: "30 days after it was done", exceptions: ["2027-03-09 skipped"] }).wrong[0], /only with an event that "repeats" by the calendar/);
  const two = { ...old, exceptions: ["2027-02-09 to 2027-02-11", "2027-03-09 skipped"] }, first = save({ ...two, status: "done" }, two, "2027-01-12").set;
  assert.equal(first.date, "2027-02-11");
  const moved = { ...two, date: "2027-02-11", last_done: "2027-01-12" }, second = save({ ...moved, status: "done" }, moved, "2027-02-11").set;
  assert.deepEqual([second.date, second.exceptions], ["2027-04-13", null]);
  // The moved one is moved once more, when it is the next one. And another rule has other dates.
  assert.deepEqual(save({ ...moved, date: "2027-02-12" }, moved, "2027-02-01").set.exceptions, ["2027-02-09 to 2027-02-12", "2027-03-09 skipped"]);
  const other = save({ ...two, repeats: "every month on day 12" }, two); assert.equal(other.set.exceptions, null); assert.match(other.said.join(), /no longer counts: 2027-02-09 to 2027-02-11, 2027-03-09 skipped/);
});

/* The whole way */

const day = (n) => localDay(new Date(Date.now() + n * 86_400_000).toISOString(), "UTC");
const ON = `${SETTINGS}\n## Objects\n\n- on\n`;
const main = (t) => t.replace(/^[\s\S]*<main[^>]*>|<\/main>[\s\S]*$/g, "").replace(/<[^>]+>/g, " ").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n)).replace(/\s+/g, " ").trim();
const doc = (title, fields = {}, more = {}) => ({ type: "event", title, description: `About ${title}`, area: "home", body: `The text of ${title}.`, fields: { kind: "other", ...fields }, ...more });
const ev = (title, more, extra = {}) => note({ type: "event", title, status: "planned", more, body: "x", ...extra });
const grant = (title, more) => note({ type: "grant", title, status: "given", more });

async function setup(files = {}) {
  const t = await empty({ "_meta/settings.md": ON, ...files }), claude = await t.connect("Claude");
  await claude.use("find_docs"); await claude.use("find_docs");
  const make = (...docs) => claude.use("save_record", { reason: "x", docs });
  const set = (name, fields, ai = claude) => ai.use("save_record", { reason: "x", changes: [{ doc: name, edits: Object.entries(fields).map(([field, value]) => ({ op: "set", field, value })) }] });
  const has = (slug, field, folder = "event") => new RegExp(`^${field}: ["']?(.*?)["']?$`, "m").exec(t.hub.text(`${folder}/${slug}.md`) ?? "")?.[1];
  const list = async (args = {}, ai = claude) => (await ai.use("find_docs", { type: "event", ...args })).text;
  const order = (text) => [...text.matchAll(/^- \[([^\]]+)\]/gm)].map((m) => m[1]);
  return { ...t, claude, make, set, has, list, order };
}

test("one record for a yearly duty: it is listed, done, and comes back with its next date", async () => {
  const t = await setup(), due = day(20), year = Number(due.slice(0, 4));
  const made = await t.make(doc("Annual report", { kind: "compliance", date: due, repeats: "every year", organization: "Garden club", authority: "State office", notice_days: 60 }));
  assert.ok(!made.error, made.text); assert.match(t.has("annual-report", "repeats"), /^every year on [A-Z][a-z]+ \d+$/);
  assert.match(await t.list(), new RegExp(`^1 event ahead, soonest first[\\s\\S]*Coming up now:\\n- \\[Annual report\\][^\\n]*${due}, in 20 days; compliance; every year on [^;]+; for Garden club; to State office`));
  const done = await t.set("Annual report", { status: "done" });
  assert.ok(!done.error, done.text); assert.match(done.text, new RegExp(`Done for ${due}\\. The next date is ${year + 1}-`));
  assert.deepEqual([t.has("annual-report", "status"), t.has("annual-report", "last_done"), t.has("annual-report", "date").slice(0, 4)], ["planned", day(0), String(year + 1)]);
  assert.match(await t.list(), /Later:\n- \[Annual report\][\s\S]*last done/);
  // A second AI that hears the same does not finish next year's.
  const again = await t.set("/event/annual-report.md", { status: "done", last_done: day(0) });
  assert.ok(again.error, again.text); assert.match(again.text, /was done on [\d-]+ already, and [\d-]+ is the next one/);
  assert.equal(t.has("annual-report", "date").slice(0, 4), String(year + 1));
});

test("the calendar: what is late first, then by its notice, and only one kind when asked", async () => {
  const t = await setup({
    "event/tax.md": ev("Tax", `kind: compliance\ndate: ${day(25)}\n`), "event/party.md": ev("Party", `kind: other\ndate: ${day(25)}\n`), "event/board.md": ev("Board", `kind: meeting\ndate: ${day(3)}\n`),
    "event/permit.md": ev("Permit", `kind: compliance\ndate: ${day(-4)}\n`), "event/fees.md": ev("Fees", `kind: compliance\ndate: ${day(40)}\n`), "event/old.md": ev("Old", `kind: other\ndate: ${day(-400)}\nlast_done: ${day(-400)}\n`, { status: "done" }),
    "event/secret.md": ev("Secret", `kind: other\ndate: ${day(1)}\n`, { area: "health" }),
  });
  const all = await t.list();
  assert.deepEqual(t.order(all), ["Permit", "Board", "Party", "Tax", "Fees"]);
  assert.match(all, /Late:\n- \[Permit\][^\n]*4 days ago[\s\S]*Coming up now:\n- \[Board\][\s\S]*Later:\n- \[Party\]/);
  assert.deepEqual(t.order(await t.list({ fields: { kind: "compliance" } })), ["Permit", "Tax", "Fees"]);
  assert.deepEqual(t.order(await t.list({ status: "done" })), ["Old"]); assert.deepEqual(t.order(await t.list({ limit: 2, page: 2 })), ["Party", "Tax"]);
  assert.match(await t.list({ area: "work" }), /No event is planned that matches/);
  // An app that still has the old words finds its way to the log.
  assert.match(await t.list({ status: "refused" }), /under type "log" now/); assert.match((await t.claude.use("find_docs", { type: "log" })).text, /What happened, newest first|Nothing/);
  // On the owner's page: the late one and those whose notice has begun, with the confidential one, which is theirs.
  const home = main((await t.page("/")).text);
  for (const n of ["Permit", "Board", "Tax", "Secret"]) assert.ok(home.includes(n), n);
  for (const n of ["Party", "Fees", "Nothing needs you right now"]) assert.ok(!home.includes(n), n);
});

test("what cannot be right is refused with what to write, and nothing is saved", async () => {
  const t = await setup();
  for (const [fields, why] of [[{}, /"date" is missing/], [{ date: day(1), repeats: "biweekly" }, /does not understand "biweekly"[\s\S]*every month on the second Tuesday/], [{ date: day(1), repeats: "every week", after: "Board", days_after: 2 }, /"repeats" or "after", not both/],
    [{ after: "Board" }, /needs "days_after"/], [{ days_after: 3, date: day(1) }, /needs "after"/], [{ after: "Nothing like it", days_after: 3 }, /no event or task there/], [{ after: "Dinner", days_after: 3 }, /names this event itself/],
    [{ date: `${day(1)} 09:00` }, /date/], [{ date: day(1), after_done: day(0) }, /leave out "after_done"/], [{ date: day(1), last_done: day(2) }, /still to come/], [{ date: day(1), notice_days: 2.5 }, /whole number/], [{ date: day(1), kind: "party" }, /kind/]]) {
    const r = await t.make(doc("Dinner", fields));
    assert.ok(r.error, JSON.stringify(fields)); assert.match(r.text, why);
  }
  assert.ok(!t.hub.text("event/dinner.md"));
  await t.make(doc("Dinner", { date: day(1) }));
  assert.match((await t.set("Dinner", { status: "skipped" })).text, /only an event that repeats can be "skipped"/);
  assert.match((await t.set("Dinner", { status: "done" })).text, /^Saved/); assert.deepEqual([t.has("dinner", "status"), t.has("dinner", "last_done")], ["done", day(0)]);
  assert.match((await t.set("Dinner", { status: "planned" })).text, /^Saved/); assert.equal(t.has("dinner", "last_done"), undefined);
});

test("a date that does not fit is kept and said, a first date is found, and another date can be set", async () => {
  const t = await setup(), r = await t.make(doc("Trash day", { repeats: "every week on Monday" }), doc("Filter", { repeats: "30 days after it was done", date: day(2) }));
  assert.match(r.text, /"Trash day": The first date is/); assert.equal(new Date(t.has("trash-day", "date")).getUTCDay(), 1);
  const tuesday = later(t.has("trash-day", "date"), 1);
  assert.match((await t.make(doc("Glass", { repeats: "every week on Monday", date: tuesday }))).text, /is a Tuesday and does not fit "every week on Monday"/); assert.equal(t.has("glass", "date"), tuesday);
  assert.match((await t.set("Filter", { status: "done", last_done: day(-3) })).text, new RegExp(`The next date is ${day(27)}`)); assert.equal(t.has("filter", "last_done"), day(-3));
  await t.set("Filter", { date: day(40) }); assert.equal(t.has("filter", "date"), day(40));
  assert.match((await t.set("Filter", { status: "done", date: day(50) })).text, /leave out "date"/);
  const before = t.has("trash-day", "date");
  assert.match((await t.set("Trash day", { status: "skipped" })).text, /Skipped for/); assert.deepEqual([t.has("trash-day", "date"), t.has("trash-day", "last_done"), t.has("trash-day", "status")], [later(before, 7), undefined, "planned"]);
  await t.set("Trash day", { status: "cancelled" }); assert.equal(t.has("trash-day", "status"), "cancelled");
  // Something else in it can be changed without any of this.
  assert.match((await t.set("Trash day", { description: "Only glass." })).text, /^Saved/); assert.match((await t.set("Glass", { organization: "City" })).text, /^Saved/); assert.equal(t.has("glass", "date"), tuesday);
});

test("so many days after another event: it gets its date each time that one is done, and waits in between", async () => {
  const t = await setup();
  const r = await t.make(doc("Board meeting", { kind: "meeting", date: day(0), repeats: "every month on the second Tuesday" }), doc("Send minutes", { after: "Board meeting", days_after: 5 }));
  assert.match(r.text, /gets its date when "Board meeting" is done: 5 days after that/); assert.equal(t.has("send-minutes", "after"), "/event/board-meeting.md"); assert.equal(t.has("send-minutes", "date"), undefined);
  assert.match(await t.list(), /Without a date yet:\n- \[Send minutes\][^\n]*5 days after "Board meeting" is done/);
  await t.tick(1); await t.tick(2); assert.equal(t.has("send-minutes", "date"), undefined);
  assert.match((await t.set("Send minutes", { status: "done" })).text, /waits until "Board meeting" is done/);
  assert.match((await t.set("Board meeting", { status: "done" })).text, /2mem gives "Send minutes" the date now/);
  await t.tick(3); await t.tick(4); await t.tick(5);
  assert.deepEqual([t.has("send-minutes", "date"), t.has("send-minutes", "after_done")], [day(5), day(0)]);
  assert.equal(await t.meta("following"), undefined);
  // Done: then it waits for the next meeting, and does not come back by itself.
  assert.match((await t.set("Send minutes", { status: "done" })).text, /gets its next date when "Board meeting" is done again/);
  await t.tick(6); await t.tick(7);
  assert.deepEqual([t.has("send-minutes", "status"), t.has("send-minutes", "date"), t.has("send-minutes", "last_done")], ["planned", undefined, day(0)]);
  assert.match((await t.claude.use("find_docs", { type: "log" })).text, /2mem, saved: Gave "Send minutes" the date/);
  // It follows that one to a new name.
  await t.claude.use("save_record", { changes: [{ doc: "Board meeting", edits: [{ op: "rename", title: "Council" }] }] });
  assert.equal(t.has("send-minutes", "after"), "/event/council.md");
  assert.match((await t.claude.use("find_docs", { connected_to: "Council" })).text, /Send minutes/);
});

test("what comes after something confidential gets its date, and no list says after what", async () => {
  const t = await setup({ "event/surgery.md": ev("Surgery", `kind: other\ndate: ${day(0)}\n`, { area: "health" }), "event/call.md": ev("Call Ann", "kind: other\nafter: /event/surgery.md\ndays_after: 4\n") });
  await t.page("/objects", { path: "event/surgery.md", status: "done", from: "planned", on: day(0) });
  for (let m = 1; m < 5; m++) await t.tick(m);
  assert.equal(t.has("call", "date"), day(4));
  const list = await t.list(), log = (await t.claude.use("find_docs", { type: "log" })).text;
  assert.match(list, /\[Call Ann\][^\n]*4 days after another one is done/); assert.ok(!/surgery/i.test(list), list); assert.ok(!/surgery/i.test(log), log);
  // Written down as closed as well, so that it stays hidden whatever the other one is called later.
  assert.equal((await t.db.prepare("SELECT closed FROM events WHERE title LIKE 'Gave %'").first()).closed, 1);
  // Only the day is written down: that finishes nothing.
  await t.make(doc("Filter", { repeats: "every 30 days", date: day(9) }));
  assert.match((await t.set("Filter", { last_done: day(-1) })).text, /set the status to done/); assert.equal(t.has("filter", "date"), day(9));
});

test("so many days after a task, also when that is finished on the page or on GitHub, and only once for each time", async () => {
  const t = await setup({ "item/roof.md": note({ type: "item", title: "Roof", status: "queued", body: "x" }), "item/fence.md": note({ type: "item", title: "Fence", status: "queued", body: "x" }) });
  await t.make(doc("Inspect roof", { after: "/item/roof.md", days_after: 10 }), doc("Inspect fence", { after: "Fence", days_after: 0 }));
  await t.page("/objects", { path: "item/roof.md", status: "done", from: "queued" });
  await t.tick(1); await t.tick(2); await t.tick(3);
  assert.equal(t.has("inspect-roof", "date"), day(10)); assert.equal(t.has("inspect-fence", "date"), undefined);
  t.hub.push({ "item/fence.md": note({ type: "item", title: "Fence", status: "done", body: "x" }) });
  for (let m = 4; m < 9; m++) await t.tick(m);
  assert.equal(t.has("inspect-fence", "date"), day(0));
  // Finished, it stays finished, until the task is opened and finished on another day.
  await t.set("Inspect roof", { status: "done" }); await t.tick(9); await t.tick(17);
  assert.deepEqual([t.has("inspect-roof", "status"), t.has("inspect-roof", "date")], ["done", day(10)]);
});

test("an event added when the other one is done already takes that day, or waits when it is over", async () => {
  const t = await setup({ "event/audit.md": ev("Audit", `kind: other\ndate: ${day(300)}\nrepeats: every 300 days\nlast_done: ${day(-10)}\n`) });
  const r = await t.make(doc("Answer audit", { after: "Audit", days_after: 30 }), doc("Thank auditor", { after: "Audit", days_after: 2 }));
  assert.match(r.text, new RegExp(`so the date is ${day(20)}`)); assert.match(r.text, /2 days after that is over already/);
  await t.tick(1); await t.tick(2);
  assert.deepEqual([t.has("answer-audit", "date"), t.has("thank-auditor", "date"), t.has("thank-auditor", "after_done")], [day(20), undefined, day(-10)]);
  // The one before it goes away: nothing breaks, and the owner can find out.
  const asked = await t.claude.use("delete_doc", { doc: "Audit" }); await t.page(`/approve/${/\/approve\/([\w-]+)/.exec(asked.text)[1]}`, { answer: "yes" });
  await t.tick(3); assert.match((await t.claude.use("find_docs", { problems: true })).text, /Answer audit/);
  assert.match((await t.set("Answer audit", { status: "done" })).text, /^Saved/); assert.equal(t.has("answer-audit", "status"), "done");
});

test("on the owner's page: add one, see what is next, finish it, skip it, move it", async () => {
  const t = await setup({ "item/roof.md": note({ type: "item", title: "Roof", status: "queued", body: "x" }) });
  const form = (await t.page("/new?type=event")).text;
  assert.match(form, /Every 2 weeks, on the same day of the week/); assert.match(form, /<option value="\/item\/roof\.md">Roof \(task\)/); assert.doesNotMatch(form, /name="f\.(?:last_done|after_done)"/);
  const wrong = await t.page("/new", { type: "event", title: "Permit", area: "home", "f.kind": "compliance", "f.repeats": "sometimes", "f.date": day(2) });
  assert.match(main(wrong.text), /does not understand "sometimes"/);
  const r = await t.page("/new", { type: "event", title: "Permit", area: "home", "f.kind": "compliance", often: "every 3 months", "f.repeats": "", "f.date": day(2), "f.after": "", "f.days_after": "" });
  assert.equal(r.status, 303, main(r.text)); assert.match(t.has("permit", "repeats"), /^every 3 months on .*, counted from/);
  const shown = (await t.page("/objects?show=event")).text;
  assert.match(main(shown), /Coming up now 1 Permit/); assert.match(main((await t.page("/")).text), /Coming up 1 Permit/);
  const press = (more) => t.page("/objects", { path: "event/permit.md", from: "planned", on: t.has("permit", "date"), to: "/objects?show=event", ...more });
  const old = t.has("permit", "date");
  assert.equal((await press({ status: "done" })).status, 303); assert.ok(t.has("permit", "date") > day(80)); assert.equal(t.has("permit", "last_done"), day(0));
  // The same button on a page that was open all the time.
  const stale = await press({ status: "done", on: old });
  assert.match(main(stale.text), /was changed since you opened the page/);
  const now = t.has("permit", "date"); await press({ status: "skipped" }); assert.ok(t.has("permit", "date") > now);
  await press({ edit: "yes", date: day(90) }); assert.equal(t.has("permit", "date"), day(90));
  await press({ status: "cancelled" }); assert.equal(t.has("permit", "status"), "cancelled");
  assert.match(main((await t.page("/objects?show=event&kind=over")).text), /Finished 1 Permit Cancelled|Finished 1 Permit/);
  for (const kind of ["compliance", "meeting", "other"]) assert.match(main((await t.page(`/objects?show=event&kind=${kind}`)).text), /There is nothing here yet/);
  assert.match(main((await t.page("/log")).text), /You set the event Permit to done/);
});

test("an agent suggests what it wants to do with an event, and the yes of the owner gives the next date", async () => {
  const t = await setup({ "grant/home.md": grant("Home", "agent: robot\naccess: write\nareas:\n  - home\n"), "event/tax.md": ev("Tax", `kind: compliance\ndate: ${day(3)}\nrepeats: every 10 days\n`), "event/pills.md": ev("Pills", `kind: other\ndate: ${day(1)}\n`, { area: "health" }) });
  const robot = await t.connect("Robot"); await t.page("/apps", { id: robot.id, do: "agent", name: "Robot", sure: "yes" });
  assert.deepEqual(t.order(await t.list({}, robot)), ["Tax"]);
  const r = await t.set("Tax", { status: "done" }, robot);
  assert.match(r.text, /^SUGGESTED, NOT SAVED/); assert.equal(t.has("tax", "date"), day(3));
  const waiting = (await t.page("/suggestions")).text; assert.match(main((await t.page(/\/approve\/[\w-]+/.exec(waiting)[0])).text), new RegExp(`The next date is ${day(13)}`));
  await t.page("/suggestions", { id: /name="id" value="([\w-]+)"/.exec(waiting)[1], answer: "yes" });
  for (let m = 1; m < 4; m++) await t.tick(m);
  assert.deepEqual([t.has("tax", "date"), t.has("tax", "last_done"), t.has("tax", "status")], [day(13), day(0), "planned"]);
  // One it may not see is not there for it, also as the one before.
  const after = await robot.use("save_record", { docs: [doc("Refill", { after: "Pills", days_after: 1 })] });
  assert.match(after.text, /no event or task there/);
  assert.match((await robot.use("find_docs", { type: "log" })).text, /only when the person grants it the type log by name/);
});

test("a grant from before 2.0.6 that names event opens the log, as it did, and a new one opens the events", async () => {
  const t = await setup({ "grant/old.md": grant("Old", "agent: robot\naccess: read\ntypes:\n  - event\n"), "event/tax.md": ev("Tax", `kind: compliance\ndate: ${day(3)}\n`), "concept/x.md": note({ title: "X" }) });
  const robot = await t.connect("Robot"); await t.page("/apps", { id: robot.id, do: "agent", name: "Robot", sure: "yes" });
  assert.deepEqual(t.order(await t.list({}, robot)), ["Tax"]); assert.match((await robot.use("find_docs", { type: "log" })).text, /only when/);
  // As it is in a 2mem that was updated.
  t.db.db.exec("UPDATE documents SET id = 'g1' WHERE path = 'grant/old.md'; UPDATE meta SET v = '11' WHERE k = 'schema'"); await loadMeta(t.db);
  assert.equal(await t.meta("log_grants"), '["g1"]');
  assert.match((await robot.use("find_docs", { type: "log" })).text, /What happened, newest first/); assert.deepEqual(t.order(await t.list({}, robot)), []);
  assert.match(main((await t.page("/objects?show=grant")).text), /of the type log/);
  const db = new FakeD1(); await loadMeta(db); db.db.exec("UPDATE meta SET v = '11' WHERE k = 'schema'"); assert.equal((await loadMeta(db)).log_grants, "[]");
});

const dated = (text) => [...text.matchAll(/^- ([\d-]+), \w+day: \[([^\]]+)\]/gm)].map((m) => `${m[1]} ${m[2]}`);
test("every date in a period, for planning: all of a series, or only its next one, as each event says", async () => {
  const t = await setup({ "event/secret.md": ev("Secret", `kind: other\ndate: ${day(5)}\n`, { area: "health" }) });
  const r = await t.make(doc("Board", { kind: "meeting", date: day(3), repeats: "every 30 days" }), doc("Filter", { date: day(4), repeats: "every 20 days" }), doc("Pool", { date: day(6), repeats: "every 40 days", show: "year" }), doc("Call", { kind: "meeting", date: day(7), repeats: "every 30 days", show: "next" }),
    doc("Teeth", { date: day(8), repeats: "90 days after it was done", show: "year" }), doc("Minutes", { after: "Board", days_after: 5 }), doc("Trip", { date: day(50) }));
  assert.match(r.text, /"Teeth": It shows only its next date/);
  const text = await t.list({ from: day(0), until: day(70) });
  assert.deepEqual(dated(text), [`${day(3)} Board`, `${day(4)} Filter`, `${day(6)} Pool`, `${day(7)} Call`, `${day(8)} Teeth`, `${day(33)} Board`, `${day(46)} Pool`, `${day(50)} Trip`, `${day(63)} Board`]);
  assert.match(text, /^9 dates from/); assert.match(text, /one date at a time, and have more dates in this period: \[Filter\]\(\/event\/filter\.md\), every 20 days; \[Call\]\(\/event\/call\.md\), every 30 days\./); assert.match(text, /no date yet: \[Minutes\]\(\/event\/minutes\.md\), 5 days after "Board" is done/); assert.match(text, /look in the person's own calendar too/); assert.ok(!/secret/i.test(text));
  // A later period has nothing of what shows one at a time, and says so.
  const later40 = await t.list({ from: day(40), until: day(70) }); assert.deepEqual(dated(later40), [`${day(46)} Pool`, `${day(50)} Trip`, `${day(63)} Board`]); assert.match(later40, /\[Filter\]\(\/event\/filter\.md\), every 20 days/);
  assert.deepEqual(dated(await t.list({ until: day(70), fields: { kind: "meeting" } })), [`${day(3)} Board`, `${day(7)} Call`, `${day(33)} Board`, `${day(63)} Board`]);
  assert.deepEqual(dated(await t.list({ until: day(70), limit: 2, page: 2 })), [`${day(6)} Pool`, `${day(7)} Call`]);
  assert.equal(dated(await t.list({ from: day(0), limit: 50, fields: { kind: "meeting" } })).filter((x) => x.endsWith("Board")).length, 13);
  assert.match(await t.list({ from: day(9), until: day(20) }), /Nothing is planned in 2mem from/);
  for (const [a, why] of [[{ until: day(YEAR + 1) }, /a year from today/], [{ from: day(9), until: day(8) }, /is before/], [{ from: "soon" }, /a day that exists/], [{ from: day(0), query: "board" }, /go only with type event/]]) assert.match(await t.list(a), why);
  assert.match((await t.claude.use("find_docs", { type: "item", from: day(0) })).text, /need type event/);
  // The usual list names the other dates only where every one is shown.
  const list = await t.list(); assert.match(list, new RegExp(`\\[Board\\][^\\n]*\\n[^\\n]*\\n  Also on: ${day(33)}, ${day(63)}`)); assert.doesNotMatch(list, /\[Filter\][^\n]*\n[^\n]*\n  Also on/);
});

test("one later date is moved or left out by an AI and on the page, and each event says how it shows", async () => {
  const t = await setup(); await t.make(doc("Board", { kind: "meeting", date: day(3), repeats: "every 30 days" }));
  assert.match((await t.set("Board", { exceptions: [`${day(33)} to ${day(35)}`] })).text, /^Saved/); assert.equal(t.has("board", "date"), day(3));
  assert.match(await t.list({ until: day(70) }), new RegExp(`- ${day(35)}, \\w+: \\[Board\\][^\\n]*moved from ${day(33)}`));
  assert.match((await t.set("Board", { exceptions: [`${day(34)} skipped`] })).text, /is not one of its dates/);
  const press = (more) => t.page("/objects", { path: "event/board.md", from: "planned", on: day(3), to: "/objects?show=event", ...more });
  assert.equal((await press({ edit: "skip", one: day(63) })).status, 303);
  assert.deepEqual(dated(await t.list({ until: day(100) })), [`${day(3)} Board`, `${day(35)} Board`, `${day(93)} Board`]);
  assert.match(main((await press({ edit: "move", one: day(93), other: "" })).text), /Choose the new day first/); assert.match(main((await press({ edit: "move", one: day(93), other: day(200) })).text), /not between the dates/);
  const page = (await t.page("/objects?show=event")).text; assert.match(main(page), /Also on 11 more days within a year/); assert.match(page, new RegExp(`<option value="${day(63)}">${day(63)} \\(skipped\\)`));
  assert.match(main((await t.page("/objects?show=event&kind=dates")).text), new RegExp(`Board instead of ${day(33)}`));
  // Back to its own day.
  await press({ edit: "move", one: day(63), other: day(63) }); assert.ok(dated(await t.list({ until: day(70) })).includes(`${day(63)} Board`));
  await press({ edit: "show", show: "next" }); assert.equal(t.has("board", "show"), "next"); assert.deepEqual(dated(await t.list({ until: day(70) })), [`${day(3)} Board`]);
  assert.match(main((await t.page("/objects?show=event&kind=dates")).text), /One date at a time [\s\S]*Board every 30 days/);
  // Another date was changed on GitHub, and 2mem did not hear of it yet: that one is not lost.
  const path = "event/board.md", was = t.hub.text(path); t.hub.push({ [path]: was.replace(day(35), day(36)) }); assert.notEqual(t.hub.text(path), was);
  assert.match(main((await press({ edit: "skip", one: day(93) })).text), /were changed a moment ago/); assert.ok(t.hub.text(path).includes(day(36)) && !t.hub.text(path).includes(day(93)));
  assert.match((await t.set("Board", { status: "done" })).text, new RegExp(`The next date is ${day(36)}`));
});

test("while objects are off there are no events, and nothing on the page speaks of them", async () => {
  const t = await setup({ "_meta/settings.md": SETTINGS, "event/tax.md": ev("Tax", `kind: compliance\ndate: ${day(3)}\n`) });
  assert.match(await t.list(), /objects are switched off[\s\S]*use type log/); assert.match((await t.make(doc("Dinner", { date: day(1) }))).text, /objects are switched off/);
  assert.ok(!main((await t.page("/")).text).includes("Tax"));
});

test("the same call sent twice because the answer got lost finishes an event once", async () => {
  const t = await setup(); await t.make(doc("Water plants", { date: day(0), repeats: "every 3 days" }));
  const args = { reason: "x", changes: [{ doc: "Water plants", edits: [{ op: "set", field: "status", value: "done" }] }] };
  await t.claude.use("save_record", args); const r = await t.claude.use("save_record", args);
  assert.equal(t.has("water-plants", "date"), day(3), r.text);
});
