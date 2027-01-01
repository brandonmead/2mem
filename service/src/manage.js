// The owner's pages behind the menu: the ledger, the log, possible links, the settings, and the form for a new document.
// Each one works without the script; that only spares a new page for every button.
import { LIMITS, grantSays, isLogGrant } from "./agents.js";
import { LATE, NOW, away, comesBack, datesOf, weekday } from "./calendar.js";
import { YEAR, exceptionsOf, later, showsAll } from "./repeat.js";
import { WHAT } from "./events.js";
import { COLUMNS } from "./ledger.js";
import { OFTEN, PRIORITIES, TYPES } from "./note.js";
import { MONITORING, file, html, open, page, useCard, versionPart } from "./pages.js";
import { localDay, localTime } from "./time.js";

const alert = (text, title = "Not saved yet") => text && html`<div role="alert" tabindex="-1"><h2 class="bad">${title}</h2><p class="said">${text}</p></div>`;
const options = (list, now) => list.map(([value, name]) => html`<option value="${value}"${value === now && html` selected`}>${name}</option>`);
const pick = (name, list, now, label) => html`<select name="${name}"${label && html` aria-label="${label}"`}>${options(list, now)}</select>`;
const day = (t, d) => (t ? localDay(t, d.zone) : "");
const s = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** Newer and older, or the next pages of a list. */
const turn = (d, base, more, words = ["Newer", "Older"]) => (d.at > 1 || more) && html`<p class="turn">${d.at > 1 && html`<a class="button plain" href="${base}page=${d.at - 1}">${words[0]}</a>`}${more && html`<a class="button plain" href="${base}page=${d.at + 1}">${words[1]}</a>`}</p>`;
const tabs = (label, list, now) => html`<nav class="tabs" aria-label="${label}">${list.map(([to, name, key]) => html`<a href="${to}"${key === now && html` aria-current="page"`}>${name}</a>`)}</nav>`;

/* Possible links */

/** Everything that waits as a suggestion, under one name in the menu. */
export const suggestionTabs = (n, now) => tabs("Kinds of suggestions", [["/suggestions?show=agents", `From your agents (${n.agents})`, "agents"], ["/suggestions?show=tidy", `Tidying up (${n.tidy})`, "tidy"], ["/links", html`Links (<span data-left>${n.links}</span>)`, "links"]], now);

const side = (d, x) => html`<div class="doc"><p class="kind">${x.type}${x.area && `, ${x.area}`}${!!x.confidential && ", confidential"}</p><h3>${open(d, x.path, x.title)}</h3><p>${x.description}</p>${x.updated && html`<p class="soft">Changed ${day(x.updated, d)}</p>`}</div>`;
/** The words around the name, with the name itself marked. */
function around(l) {
  const at = l.piece.toLowerCase().indexOf(l.b.title.toLowerCase());
  return at >= 0 && html`<p class="piece">"...${l.piece.slice(0, at)}<mark>${l.piece.slice(at, at + l.b.title.length)}</mark>${l.piece.slice(at + l.b.title.length)}..."</p>`;
}

export const linksPage = (d, more) => page("Suggestions", html`${suggestionTabs(d.waiting, "links")}
<p>2mem found documents that seem to belong together. <strong>Link</strong> them, so that your AI finds one through the other, or <strong>Ignore</strong> the suggestion, and it does not come back.${d.itself && html` When you save a new text with the exact title of another document in it, 2mem links the two without asking (<a href="/settings#checks">change that</a>). This list is for your older texts, and for what 2mem is less sure of.`}</p>
${tabs("Which links", [["/links", html`All (<span data-left>${d.count.total}</span>)`, ""], ["/links?why=mentions", html`Named in the text (<span data-left="mentions">${d.count.mentions}</span>)`, "mentions"], ["/links?why=resembles", html`About something close (<span data-left="resembles">${d.count.resembles}</span>)`, "resembles"]], d.why)}
${d.rows.length === 0 ? html`<section><p><strong>Nothing to decide here.</strong> When you save documents, 2mem looks for new ones by itself.</p></section>` : html`<form method="post" action="/links" class="pairs"><input type="hidden" name="why" value="${d.why}">
<p class="bulk"><label><input type="checkbox" data-all> <strong>Choose all <span data-left>${d.rows.length}</span> on this page</strong></label><span><button name="answer" value="yes">Link chosen<span data-tally></span></button><button class="plain" name="answer" value="no">Ignore chosen<span data-tally></span></button></span></p>
${d.rows.map((l) => { const value = `${l.a.path} > ${l.b.path}`, both = `${l.a.title} and ${l.b.title}`; return html`<article class="pair" data-why="${l.why}"><label class="pick"><input type="checkbox" name="link" value="${value}" aria-label="Choose: ${both}"></label>
${side(d, l.a)}<p class="why"><strong>${l.why === "mentions" ? "mentions" : "is close to"}</strong></p>${side(d, l.b)}
${around(l)}<p class="act"><button name="one-yes" value="${value}" data-here aria-label="Link ${both}">Link</button><button class="plain" name="one-no" value="${value}" data-here aria-label="Ignore ${both}">Ignore</button></p></article>`; })}
</form><p class="soft">Links are saved one a minute, and you do not have to wait. Ignored one by mistake? Tell your AI to link the two documents.</p>
${turn(d, `/links?${d.why && `why=${d.why}&`}`, d.at * d.size < (d.why ? d.count[d.why] : d.count.total), ["Back", "Next"])}`}`, { ...more, nav: d.nav });

/* Objects, called the ledger inside the program */

export const LEDGER_TABS = [["item", "Tasks"], ["event", "Events"], ["assignment", "Assignments"], ["approval", "Approvals"], ["connection", "Connections"], ["card", "Roles"], ["grant", "Grants"]];
const ABOUT = {
  event: html`<p>What comes up on a day, once or again and again: a yearly report, a renewal, a meeting. Each one is here once, with its next date. Press <strong>Done</strong>, and one that repeats gets its next date by itself.</p><p><strong>Or tell your AI:</strong> "The annual report is due every year on May 1. Show it 60 days before." Your AIs see what is coming up when you ask them. 2mem sends no messages of its own.</p>`,
  assignment: html`<p>One piece of work that was handed to one of your AIs, or to one session of it, and what came of it. Your own <a href="/objects">tasks</a> are what you have to get done, also when you let somebody else do it.</p><p><strong>To make one,</strong> tell your AI: "Hand this to the session on my Mac." The AI that gets it says how far it is. Work that came back can be sent back once. After that, 2mem asks you.</p>`,
  approval: html`<p>Your yes to exactly one version of a document. When the document changes, that yes no longer counts.</p><p><strong>To make one,</strong> tell your AI: "Ask me to approve this plan." You answer it on your <a href="/">2mem page</a>.</p>`,
  connection: html`<p>A service that an AI uses, such as your mail: whether it works, and where its key is kept. Never the key itself.</p>`,
  card: html`<p>The instructions for a role, such as a researcher, so that any of your AIs can take it on.</p>`,
  grant: html`<p>What an AI that works alone may see and change, and until when. It sees nothing without one.</p>`,
};
const off = (d, title, what) => page(title, html`<section><h2>This is switched off</h2>${what}
<form method="post" action="/settings"><input type="hidden" name="to" value="${d.here}"><button name="ledger" value="on">Switch on objects and the log</button></form>
<p class="soft">Nothing you have now changes, and you can switch them off again in your <a href="/settings">settings</a>. <a href="https://2mem.org/objects/" target="_blank" rel="noopener">What it does</a>.</p></section>`, { nav: d.nav });
export const ledgerOffPage = (d) => off(d, "Objects", html`<p>Objects are the things you and your AIs work with: your <strong>tasks</strong>, in one list that all your AIs share, the <strong>events</strong> that come up, such as deadlines and meetings, the assignments you or they hand to an AI, and your approvals, connections, roles and grants. The <strong>log</strong> then writes down what happened and who did it.</p>`);

/** What can be done with a task from where it is now: [state, button]. The same steps as in the type itself. */
const STEPS = { suggested: [["queued", "Accept"], ["dropped", "Drop"]], queued: [["active", "Start"], ["done", "Done"]], active: [["done", "Done"], ["waiting", "Waiting"]], waiting: [["active", "Go on"], ["done", "Done"]], done: [["active", "Open again"]], dropped: [["queued", "Open again"]] };
const REST = { queued: [["waiting", "Waiting"], ["dropped", "Drop"]], active: [["queued", "Not now"], ["dropped", "Drop"]], waiting: [["queued", "Not now"], ["dropped", "Drop"]] };
const IMPORTANCE = [["", "Normal"], ["high", "High"], ["low", "Low"]];
export const task = (d, t) => {
  const over = ["done", "dropped"].includes(t.status), late = t.due && !over && t.due < d.today, day = /^\d{4}-\d\d-\d\d$/.test(t.due ?? "") ? t.due : "", importance = t.importance === "normal" ? "" : t.importance ?? "";
  // What the page shows goes along, so that an old page cannot undo what happened since.
  const hidden = html`<input type="hidden" name="path" value="${t.path}"><input type="hidden" name="from" value="${t.status}">${["past", "home"].includes(d.show) && html`<input type="hidden" name="to" value="${d.show === "home" ? "/" : "/objects?show=past"}">`}`;
  const button = ([to, name], i) => html`<button${(i || over) && html` class="plain"`} name="status" value="${to}" aria-label="${name}: ${t.title}">${name}</button>`;
  return html`<article class="task"><h3>${open(d, t.path, t.title)}</h3>${t.description !== t.title && html`<p>${t.description}</p>`}
<p class="soft">${d.show === "past" && over && html`<strong>${t.status === "done" ? "Done" : "Dropped"}.</strong> `}${t.importance === "high" && html`<strong>High importance.</strong> `}${t.due && html`<span class="due${late && " bad"}">${late ? "Late, was due" : "Due"} ${t.due}.</span> `}${t.note && `${t.note} `}${t.next_move && `Next move: ${t.next_move}. `}${t.agent && `Agent: ${t.agent}. `}</p>
${STEPS[t.status] ? html`<form method="post" action="/objects">${hidden}${STEPS[t.status].map(button)}</form>` : html`<p class="soft">Its status is "${t.status}", which is not one of the steps. Ask your AI to put it right.</p>`}
${REST[t.status] && html`<details><summary>Change</summary><form method="post" action="/objects" class="fields">${hidden}${[["due", day], ["importance", importance], ["next_move", t.next_move]].map(([k, v]) => html`<input type="hidden" name="was ${k}" value="${v ?? ""}">`)}<label>Due <input type="date" name="due" value="${day}"></label><label>Importance ${pick("importance", IMPORTANCE.some(([k]) => k === importance) ? IMPORTANCE : [...IMPORTANCE, [importance, importance]], importance)}</label><label>Who has the next move <input name="next_move" maxlength="200" value="${t.next_move ?? ""}"></label><button name="edit" value="yes">Save</button></form><form method="post" action="/objects">${hidden}${(REST[t.status] ?? []).map((x) => button(x, 1))}</form></details>`}</article>`;
};
/** An event, with what can be done with it. What the page shows goes along, so that an old page cannot finish the next one as well. */
export const event = (d, x) => {
  const { f } = x, on = (f.date ?? "").slice(0, 10), planned = x.status === "planned", again = comesBack(x), late = planned && x.part === LATE;
  const hidden = html`<input type="hidden" name="path" value="${x.path}"><input type="hidden" name="from" value="${x.status}"><input type="hidden" name="on" value="${on}"><input type="hidden" name="to" value="${d.show === "home" ? "/" : "/objects?show=event"}">`;
  const button = (to, name, plain) => html`<button${plain && html` class="plain"`} name="status" value="${to}" aria-label="${name}: ${x.title}">${name}</button>`;
  // Every date after the next one, when the calendar says them. One of them can be moved or left out before its time comes.
  const all = planned && !!f.repeats && showsAll(f), ahead = planned && f.repeats ? datesOf(x, d.today, later(d.today, YEAR)).slice(1) : [], off = ahead.length ? exceptionsOf(f.exceptions).filter(([, to]) => !to) : [], was = (y) => (y.base !== y.date ? ` (instead of ${y.base})` : "");
  const series = ahead.length > 0 && html`<form method="post" action="/objects" class="fields">${hidden}<label>Show ${pick("show", [["next", "one date at a time"], ["year", "every date for a year ahead"]], all ? "year" : "next")}</label><button name="edit" value="show">Save</button></form>
<form method="post" action="/objects" class="fields">${hidden}<label>One of its later dates ${pick("one", [...ahead.slice(0, 60).map((y) => [y.base, `${weekday(y.date).slice(0, 3)} ${y.date}${was(y)}`]), ...off.map(([from]) => [from, `${from} (skipped)`])])}</label><label>is on <input type="date" name="other"></label><button name="edit" value="move">Move it</button><button class="plain" name="edit" value="skip">Skip it</button></form>`;
  return html`<article class="task"><h3>${open(d, x.path, x.title)}</h3>${x.description !== x.title && html`<p>${x.description}</p>`}
<p class="soft">${!planned && html`<strong>${x.status[0].toUpperCase()}${x.status.slice(1)}.</strong> `}${on ? html`<span class="due${late && " bad"}">${late ? "Late, was on" : ""} ${on}${planned && ` (${away(on, d.today)})`}.</span> ` : planned && "No date yet. "}${again && `Comes back ${again}. `}${f.organization && `For ${f.organization}. `}${f.authority && `Goes to ${f.authority}. `}${f.last_done && `Last done ${f.last_done.slice(0, 10)}.`}</p>${all && ahead.length > 0 && html`<details><summary>Also on ${ahead.length} more ${ahead.length === 1 ? "day" : "days"} within a year</summary><p class="soft">${ahead.slice(0, 60).map((y) => `${weekday(y.date).slice(0, 3)} ${y.date}${was(y)}`).join(", ")}${ahead.length > 60 && ` and ${ahead.length - 60} more`}</p></details>`}
${planned ? html`${(on || !f.after) && html`<form method="post" action="/objects">${hidden}${button("done", "Done")}${again && button("skipped", "Skip this one", true)}</form>`}
<details><summary>Change</summary><form method="post" action="/objects" class="fields">${hidden}<label>Date <input type="date" name="date" value="${on}"></label><button name="edit" value="yes">Save</button></form>${series}
${(on || !f.after) && html`<form method="post" action="/objects" class="fields">${hidden}<label>It was done on <input type="date" name="done_on" max="${d.today}" required></label>${button("done", "Done that day", true)}</form>`}<form method="post" action="/objects">${hidden}${button("cancelled", again ? "End it for good" : "Cancel it", true)}</form></details>` : html`<form method="post" action="/objects">${hidden}${button("planned", "Plan it again", true)}</form>`}</article>`;
};
const KINDS = [["", "All"], ["compliance", "Compliance"], ["meeting", "Meetings"], ["other", "Other"], ["dates", "Every date"], ["over", "Finished"]];
const monthOf = (day) => new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(Date.parse(day));
/** A year ahead, day by day: what is taken already. */
const everyDate = (d) => html`<section><p>Every date for a year ahead, so that you see what is taken already. An event that shows one date at a time is here with its next date only. You choose that under <strong>Change</strong>, at the event itself.</p>${d.cut && html`<p class="bad">There are more dates than fit here.</p>`}</section>
${[...Map.groupBy(d.rows, (x) => x.date.slice(0, 7))].map(([month, rows]) => html`<section><h2>${monthOf(`${month}-01`)} <span class="soft">${rows.length}</span></h2><ul>${rows.map((x) => html`<li><strong>${weekday(x.date).slice(0, 3)} ${Number(x.date.slice(8))}</strong> ${open(d, x.d.path, x.d.title)}${x.d.f.organization && html` <span class="soft">for ${x.d.f.organization}</span>`}${x.base !== x.date && html` <span class="soft">instead of ${x.base}</span>`}</li>`)}</ul></section>`)}
${!d.rows.length && html`<section><p class="soft">There is nothing here yet.</p></section>`}
${d.single.length > 0 && html`<section><h2>One date at a time</h2><p>These come back more often within the year:</p><ul>${d.single.map((x) => html`<li>${open(d, x.path, x.title)} <span class="soft">${x.f.repeats}</span></li>`)}</ul></section>`}
${d.waiting.length > 0 && html`<section><h2>No date yet</h2><ul>${d.waiting.map((x) => html`<li>${open(d, x.path, x.title)} <span class="soft">${comesBack(x)}</span></li>`)}</ul></section>`}`;
const PARTS = [[LATE, "Late"], [NOW, "Coming up now"], [2, "Later"], [3, "No date yet"]];
const events = (d) => html`<section>${ABOUT.event}<p><a class="button" href="/new?type=event">Add an event</a></p></section>
${tabs("Which events", KINDS.map(([k, name]) => [`/objects?show=event${k && `&kind=${k}`}`, name, k]), d.only)}
${d.only === "dates" ? everyDate(d) : d.only === "over" ? html`<section><h2>Finished <span class="soft">${d.total}</span></h2>${d.rows.map((x) => event(d, x))}</section>` : PARTS.map(([part, name]) => { const rows = d.rows.filter((x) => x.part === part); return rows.length > 0 && html`<section><h2>${name} <span class="soft">${rows.length}</span></h2>${rows.map((x) => event(d, x))}</section>`; })}
${d.total === 0 && html`<section><p class="soft">${d.only === "over" ? "Nothing is finished or cancelled." : "There is nothing here yet."}</p></section>`}${turn(d, `/objects?show=event&${d.only && `kind=${d.only}&`}`, d.at * d.size < d.total, ["Back", "Next"])}`;
const COLUMN = { suggested: "Suggested by an AI", queued: "To do", active: "Being worked on", waiting: "Waiting", done: "Done in the last 7 days" };

const areaPick = (d, now, name = "area") => pick(name, d.areas.map((a) => [a.name, a.confidential ? `${a.name} (confidential)` : a.name]), now);
const views = (now) => tabs("How to show your tasks", [["/objects", "Side by side", "item"], ["/objects?show=order", "In order", "order"]], now);
/** Every open task in the order in which an AI takes them. Only the owner changes that order; what is due soon is pointed out. */
const inOrder = (d) => html`${views("order")}
${d.raise.length > 0 && html`<section><h2>Due soon, but not near the top</h2><p>A date never changes your order. If one of these should come sooner, give it a better number.</p>${d.raise.map((t) => place(d, t))}</section>`}
<section><h2>Your open tasks in order <span class="soft">${d.total}</span></h2>
<p>Your AIs take them in this order. To move one, give it another number and press <strong>Move</strong>: the task that has that number, and those after it, move down by one. When a task is done or dropped, the ones after it move up. A task without a number is in your backlog.</p>
${d.rows.map((t, i) => html`${!t.place && (i ? d.rows[i - 1].place : d.at > 1) && html`<h3>Backlog: no number yet</h3>`}${place(d, t)}`)}
${d.total === 0 && html`<p class="soft">Nothing is open.</p>`}</section>${turn(d, "/objects?show=order&", d.at * d.size < d.total, ["Back", "Next"])}`;
const place = (d, t) => { const late = t.due && t.due < d.today; return html`<article class="task place"><div><h3>${open(d, t.path, t.title)}</h3>
<p class="soft">${COLUMN[t.status] ?? t.status}. ${t.importance === "high" && html`<strong>High importance.</strong> `}${t.due && html`<span class="due${late && " bad"}">${late ? "Late, was due" : "Due"} ${t.due}.</span>`}</p></div>
${t.status !== "suggested" && html`<form method="post" action="/objects"><input type="hidden" name="to" value="/objects?show=order"><input type="hidden" name="path" value="${t.path}"><label>Number <input type="number" name="place" min="1" step="1" value="${t.place ?? ""}"></label> <button class="plain" name="move" value="yes" aria-label="Move: ${t.title}">Move</button></form>`}</article>`; };
const tasks = (d) => html`${views("item")}<section><h2>Add a task</h2><form method="post" action="/new" class="fields"><input type="hidden" name="type" value="item"><input type="hidden" name="to" value="/objects"><label class="long">What has to be done <input name="title" maxlength="150" required></label><label>Due <input type="date" name="f.due"></label><label>Importance ${pick("f.importance", IMPORTANCE, "")}</label><label>Area ${areaPick(d, "")}</label><button>Add</button> <a href="/new?type=item">With more details</a></form></section>
<div class="board">${Object.keys(COLUMNS).map((k) => { const rows = d.board.get(k) ?? [], n = rows[0]?.n ?? 0; return (k !== "suggested" || n > 0) && html`<section><h2>${COLUMN[k]} <span class="soft">${n}</span></h2>${rows.map((t) => task(d, t))}${n === 0 && html`<p class="soft">Nothing here.</p>`}${n > rows.length && html`<p class="soft">And ${n - rows.length} more${["queued", "active", "waiting"].includes(k) ? html`: <a href="/objects?show=order">all of them in order</a>` : ". Ask your AI for them."}</p>`}</section>`; })}</div>
${d.past > 0 && html`<p><a href="/objects?show=past">All finished and dropped tasks</a> <span class="soft">${d.past}</span></p>`}
<section><h2>Or say it to your AI</h2><ul><li>"Add to my tasks: call the plumber, by Friday."</li><li>"What should I do now?"</li><li>"The roof is done."</li></ul></section>`;

const NAMES = { show: "which dates to show", repeats: "how it comes back, in words", after: "or: comes after this event or task", days_after: "that many days after it is done", notice_days: "days of notice", authority: "goes to", doc: "document", secret_kept_in: "key kept in", last_heard: "last heard from", expected_days: "days without a word that are normal", next_move: "next move", quiet_until: "quiet until", quiet_because: "quiet because", to: "handed to", from: "handed over by", for_task: "for the task", done_when: "done when", stop_reason: "stopped because", sent_back: "times sent back" };
const fieldName = (n) => NAMES[n] ?? n.replaceAll("_", " ");
const entry = (d, x) => html`<article class="task"><h3>${open(d, x.path, x.title)}</h3><p>${x.description}</p><p class="soft"><strong>${x.outdated ? "given, for an older version: this yes no longer counts" : x.status}</strong>${Object.entries(x.f).filter(([k]) => k !== "version").sort(([a], [b]) => (b === "to") - (a === "to")).map(([k, v]) => `; ${fieldName(k)}: ${String(v).split("\n").join(", ")}`)}</p></article>`;
/** What a grant opens is said from its fields. Its own words could say less than it does. */
const given = (d, x) => {
  const { text, over } = grantSays(x.f, x.status, d.today, d.areas, isLogGrant(d.s.meta, x.id)), button = (name, why) => html`<form method="post" action="/grants"><input type="hidden" name="to" value="/objects?show=grant"><input type="hidden" name="path" value="${x.path}"><input type="hidden" name="sha" value="${x.sha}">${why}</form>`;
  return html`<article class="task"><h3>${open(d, x.path, x.title)}</h3><p>${text}</p><p class="soft"><strong>${x.status === "asked" ? "Waits for your yes, and does not count yet" : x.status === "given" && over ? "Its last day is over, so it no longer counts" : x.status}</strong></p>
${x.status === "asked" && button("give", html`<button name="do" value="give" aria-label="Give it: ${x.title}">Give it</button>`)}${x.status === "given" && button("end", html`<button class="plain" aria-label="End it: ${x.title}">End it</button>`)}</article>`;
};
const NEW = { assignment: "Hand out work", connection: "Add a connection", card: "Add a role", grant: "Make a grant" };

export const ledgerPage = (d, more) => page("Objects", html`${alert(d.wrong, d.heading ?? "Not changed")}<p class="soft">The things you and your AIs work with, in one place: tasks, events, assignments, approvals, connections, roles and grants. Kinds you make yourself are under <a href="/settings#types">Document types</a>.</p>
${tabs("Kinds of objects", LEDGER_TABS.map(([k, name]) => [k === "item" ? "/objects" : `/objects?show=${k}`, name, k]), ["past", "order"].includes(d.show) ? "item" : d.show)}
${d.reading && html`<p role="status"><strong>2mem is still reading your documents</strong> (${d.reading.done} of ${d.reading.total}), so something can be missing here. Open this page again in a few minutes.</p>`}
${d.show === "item" ? tasks(d) : d.show === "event" ? events(d) : d.show === "order" ? inOrder(d) : d.show === "past" ? html`<p><a href="/objects">Back to your tasks</a></p><section><h2>Finished and dropped tasks <span class="soft">${d.total}</span></h2>${d.rows.map((x) => task(d, x))}${d.total === 0 && html`<p class="soft">There are none yet.</p>`}</section>${turn(d, "/objects?show=past&", d.at * d.size < d.total)}` : html`<section>${ABOUT[d.show]}${NEW[d.show] && html`<p><a class="button" href="/new?type=${d.show}">${NEW[d.show]}</a></p>`}</section>
<section><h2>${LEDGER_TABS.find(([k]) => k === d.show)[1]} <span class="soft">${d.total}</span></h2>${d.rows.map((x) => (d.show === "grant" ? given(d, x) : entry(d, x)))}${d.total === 0 && html`<p class="soft">There are none yet.</p>`}</section>${turn(d, `/objects?show=${d.show}&`, d.at * d.size < d.total)}`}`, { ...more, nav: d.nav });

/* The log */

const SAID = { saved: "Saved", suggested: "Suggested", asked: "Asked for your yes", accepted: "You said yes", declined: "You said no", refused: "Refused", failed: "Failed", limit: "Reached a limit", owner: "What you did here" };
export const logOffPage = (d) => off(d, "Log", html`<p>The log writes down what happens in your 2mem: who saved, suggested or asked for what, what was refused and why, and what you changed here. It is switched on together with objects.</p>
<p>Every save so far is in <a href="${d.github}/${d.repo.full}/commits/${d.repo.branch}" target="_blank" rel="noopener">the history of your documents on GitHub</a>.</p>`);
/** How the log names a document: its title between quotes, or its path. Each one that is there now leads to it. */
export const NAMED = /("[^"]+"|[^\s"(),;:]+\.md\b)/, bare = (x) => x.replace(/^["/]|"$/g, "");
const named = (d, text) => text.split(NAMED).map((x, i) => { const doc = i % 2 && d.docs.get(bare(x)); return doc ? html`"${open(d, doc.path, doc.title)}"` : x; });
export function logPage(d, more) {
  const days = Map.groupBy(d.rows, (e) => localDay(new Date(e.id).toISOString(), d.zone)), link = new URLSearchParams([["what", d.what], ["q", d.q]].filter(([, v]) => v)).toString();
  return page("Log", html`<p>What happened in your 2mem, newest first. 2mem writes this itself, and no AI can change it.</p>
<form method="get" action="/log" class="fields"><label>Show ${pick("what", [["", "Everything"], ...WHAT.map((w) => [w, SAID[w]])], d.what)}</label><label>With these words <input type="search" name="q" maxlength="100" value="${d.q}"></label><button class="plain">Show</button></form>
${!d.on && html`<section><p><strong>The log is switched off,</strong> so only what agents do is added. Switch it on in your <a href="/settings">settings</a>, together with objects.</p></section>`}
${d.rows.length === 0 && html`<section><p>${d.q || d.what ? "Nothing like that in the last 90 days." : "Nothing has happened yet since the log was switched on."}</p></section>`}
${[...days].map(([name, rows]) => html`<section><h2>${name === d.today ? "Today" : name}</h2><ul class="log">${rows.map((e) => html`<li><span class="soft">${localTime(new Date(e.id).toISOString(), d.zone).slice(11)}</span> ${e.what === "owner" ? html`<strong>You</strong> ` : html`<strong${["refused", "failed", "limit"].includes(e.what) && html` class="bad"`}>${SAID[e.what] ?? e.what}</strong> <span class="soft">by ${e.who}</span><br>`}${named(d, e.title)}${e.why && html`<br><span class="soft">${e.why}</span>`}${e.n > 1 && html` <span class="soft">(${e.n} times)</span>`}</li>`)}</ul></section>`)}
${turn(d, `/log?${link && `${link}&`}`, d.more)}
<p class="soft">This page goes back 90 days. Every day is also kept as <a href="${d.github}/${d.repo.full}/tree/${d.repo.branch}/_meta/events" target="_blank" rel="noopener">a file in your documents on GitHub</a>, once the first day is over.</p>`, { ...more, nav: d.nav });
}

/* A new document */

/** The usual ways to come back. What is left out, such as the day of the month, is taken from the date. */
const OFTEN_AGAIN = [["", "Once, or as written below"], ["every week", "Every week, on the same day of the week"], ["every 2 weeks", "Every 2 weeks, on the same day of the week"], ["every month", "Every month, on the same day of the month"], ["every 3 months", "Every 3 months, on the same day of the month"], ["every year", "Every year, on the same date"]];
const input = (f, v, d) => {
  const name = `f.${f.name}`, need = f.required && html` required`;
  if (d.type?.ledger && d.type.name === "event" && f.name === "after") return pick(name, [["", "None"], ...d.before.map((x) => [`/${x.path}`, `${x.title} (${x.type === "item" ? "task" : "event"})`])], v ?? "");
  if (d.type?.ledger && d.type.name === "event" && f.name === "show") return pick(name, [["", "As usual: every date for a meeting, one at a time for others"], ["next", "One date at a time"], ["year", "Every date for a year ahead"]], v ?? "");
  if (f.name === "agent" && d.agents?.length) return pick(name, [...(f.required ? [] : [["", "None"]]), ...d.agents.map((a) => [a, a])], v);
  if (f.values && f.kind !== "list") return pick(name, [...(f.required ? [] : [["", "Not filled in"]]), ...f.values.map((x) => [x, x])], v);
  if (f.kind === "yes_no") return pick(name, [["", "Not filled in"], ["true", "Yes"], ["false", "No"]], v);
  return html`<input name="${name}" value="${v ?? ""}"${f.kind === "date" ? html` type="date"` : f.kind === "number" && html` type="number" step="any"`}${need}>`;
};
/** Which kinds can be made here. A yes to a version is only given where the text is shown, so an approval is not among them. */
export const canMake = (d) => [...d.types.filter((t) => !t.gone && t.name !== "approval"), ...Object.entries(TYPES).filter(([t]) => t !== "original").map(([name, about]) => ({ name, about, fields: [] }))];
export const newPage = (d) => {
  const t = d.type, v = d.values ?? {}, title = { item: "New task", card: "New role", grant: "New grant" }[t?.name] ?? `New ${t?.name.replaceAll("-", " ")}`;
  if (!t) return page("New document", html`<section><p>What kind of document do you want to write?</p><ul>${canMake(d).map((x) => html`<li><a href="/new?type=${x.name}"><strong>${x.name === "item" ? "task" : x.name.replaceAll("-", " ")}</strong></a>: ${x.about}</li>`)}</ul><p>Is what you need not there? <a href="/types">Make a type of your own</a>.</p></section>`, { nav: d.nav });
  if (t.name === "grant") return grantPage(d, v);
  return page(title, html`<section>${alert(d.wrong, d.heading)}<p>${t.about[0].toUpperCase()}${t.about.slice(1)}.</p>
<form method="post" action="/new" class="column"><input type="hidden" name="type" value="${t.name}">
<label>Title <input name="title" maxlength="150" required value="${v.title}"></label>
<label>In one sentence, what is it? <input name="description" maxlength="300" value="${v.description}"></label>
<label>Area ${areaPick(d, v.area)}</label>
${t.fields.filter((f) => f.name !== "suggested_by" && !(t.ledger && ["rank", "sent_back", "results", "stop_reason", "last_done", "after_done", "exceptions"].includes(f.name))).map((f) => html`${t.ledger && t.name === "event" && f.name === "repeats" && html`<label>How often ${pick("often", OFTEN_AGAIN, v.often ?? "")}</label>`}<label>${fieldName(f.name)[0].toUpperCase()}${fieldName(f.name).slice(1)}${f.required && html` <span class="soft">(needed)</span>`} ${input(f, v[`f.${f.name}`], d)}${(f.about || f.kind === "list") && html`<span class="soft">${[f.about, f.kind === "list" && "more than one: put a comma between them"].filter(Boolean).join("; ")}</span>`}</label>`)}
<label>Text <textarea class="prose" name="body" rows="${t.name === "item" ? 4 : 12}">
${v.body}</textarea><span class="soft">To link to another document, write its title in double brackets, such as [[Garden plan]].</span></label>
<p><button>Save</button> <a class="button plain" href="${d.back}">Cancel</a></p></form></section>`, { nav: d.nav });
};

/** A grant is chosen, not typed: what it opens has to be plain before the button is pressed. Nothing is chosen beforehand but reading. */
const radio = (name, value, now, label) => html`<label><input type="radio" name="${name}" value="${value}" required${now === value && html` checked`}> ${label}</label>`;
const ticks = (name, list, now = []) => html`<p class="choices under">${list.map(([value, label]) => html`<label><input type="checkbox" name="${name}" value="${value}"${now.includes(value) && html` checked`}> ${label}</label>`)}</p>`;
const grantPage = (d, v) => page("New grant", html`<section>${alert(d.wrong, d.heading)}<p>A grant says what an agent, an AI that works without you, may see and change. It counts as soon as you press the button, and you can end it at any time.</p>
${!d.agents.length ? html`<p class="bad"><strong>None of your AIs works alone yet.</strong></p><p>Under <a href="/ais">AIs</a>, open <strong>Does it work alone?</strong> below the AI, give it a name, and come back here.</p><p><a class="button plain" href="${d.back}">Back</a></p>`
  : html`<form method="post" action="/new" class="column"><input type="hidden" name="type" value="grant">
<label>Which agent ${pick("f.agent", d.agents.map((a) => [a, a]), v["f.agent"])}</label>
<fieldset><legend>What may it do</legend><p class="choices">${radio("f.access", "read", v["f.access"] ?? "read", "Read documents")}${radio("f.access", "write", v["f.access"], "Read them, and save or suggest changes")}</p></fieldset>
<fieldset><legend>In which areas</legend><p class="choices">${radio("which", "some", v.which, "Only these:")}</p>${ticks("in", d.areas.filter((a) => !a.confidential).map((a) => [a.name, a.name]), v.in)}<p class="choices">${radio("which", "all", v.which, "Every area that is not confidential, also ones you add later")}</p><p class="soft">An agent never sees confidential documents.</p></fieldset>
<fieldset><legend>Which documents</legend><p class="choices">${radio("kinds", "all", v.kinds ?? "all", "Every type")}</p><p class="choices">${radio("kinds", "some", v.kinds, "Only these:")}</p>${ticks("of", [...canMake(d).map((t) => [t.name, { item: "task", card: "role" }[t.name] ?? t.name.replaceAll("-", " ")]), ["suggestion", "what waits for your answer"], ["log", "the log"], ["announcement", "announcements to you"]], v.of)}<p class="soft">With <strong>announcements to you</strong> it can put one thing at a time in front of you, here and in your chats, without asking first. That opens no document to it.</p></fieldset>
<label>Until, if it should end by itself <input type="date" name="f.until" min="${d.today}" value="${v["f.until"]}"></label>
<label>Name of this grant, if you want one <input name="title" maxlength="150" value="${v.title}"></label>
<p><button>Give this grant</button> <a class="button plain" href="${d.back}">Cancel</a></p></form>`}</section>`, { nav: d.nav });

/* A type of the owner's own */

const KIND = [["text", "Text"], ["date", "Date"], ["number", "Number"], ["yes_no", "Yes or no"], ["list", "List of words"]];
export const typePage = (d) => {
  const v = d.values ?? { fields: [] }, rows = [...v.fields, ...Array.from({ length: Math.max(1, 3 - v.fields.length) }, () => ({}))];
  return page("New document type", html`<section>${alert(d.wrong, d.heading)}${d.there && alert(html`The folder /${d.folder}/ has ${s(d.there, "file")} already. With this type, ${d.there === 1 ? "it becomes a document" : "they become documents"}, and every connected AI can find and read ${d.there === 1 ? "it" : "them"}, unless ${d.there === 1 ? "it is" : "they are"} marked confidential or in a confidential area. If you want that, press <strong>Make it anyway</strong> below. If not, choose another name.`)}<p>A type is a kind of document with fields of its own. A recipe, for example, has a cooking time, and a client has a phone number.</p>
<form method="post" action="/types" class="column"><label>Name <input name="name" maxlength="40" required placeholder="recipe" value="${v.name}"></label>
<label>What question does it answer? <input name="about" maxlength="200" required placeholder="how do I cook this dish" value="${v.about}"></label>
<fieldset><legend>Fields</legend>${rows.map((f) => html`<p class="row"><input name="field" maxlength="40" aria-label="Name of the field" placeholder="cooking time" value="${f.name}"> ${pick("kind", KIND, f.kind, "What it holds")} ${pick("need", [["no", "Can be left out"], ["yes", "Always needed"]], f.required ? "yes" : "no", "Is it needed")}</p>`)}<button type="button" class="plain" data-more hidden>Add another field</button></fieldset>
<label>Steps it goes through, if any <input name="steps" maxlength="300" placeholder="to try, tried, favorite" value="${v.steps}"><span class="soft">With a comma between them. The first one is where it starts.</span></label>
<p>${d.there ? html`<input type="hidden" name="asked" value="${d.folder}"><button name="sure" value="yes">Make it anyway</button>` : html`<button>Make this type</button>`} <a class="button plain" href="/settings#types">Cancel</a></p></form>
<p class="soft">To change it afterwards, or for rules about the steps, change its file on GitHub. <a href="https://2mem.org/own-types/" target="_blank" rel="noopener">How that works</a>.</p></section>`, { nav: d.nav });
};

/* The settings */

const own = (d) => d.types.filter((t) => !t.ledger);
const WHO = [["open", "Every AI can read it"], ["closed", "Confidential"]];
const areaRow = (a) => (a.fixed ? html`<p class="row"><strong>${a.name}</strong> <span>Confidential. ${a.about} <span class="soft">Change this one in <a href="/settings?text">the text of your settings</a>.</span></span></p>`
  : html`<p class="row area"><input type="hidden" name="area" value="${a.name}"><strong>${a.name}</strong><input name="about ${a.name}" maxlength="${Math.max(300, a.about.length)}" aria-label="What ${a.name} is about" value="${a.about}">${pick(`who ${a.name}`, WHO, a.confidential ? "closed" : "open", `Who can read ${a.name}`)}<label class="soft"><input type="checkbox" name="gone" value="${a.name}"${a.gone && html` checked`} aria-label="Take ${a.name} off the list"> Remove</label></p>`);
const HOW = [["", "Normal"], ["higher", "Higher"], ["lower", "Lower"], ["excluded", "Left out"]];
const priorityRow = (key, name, now, usual) => html`<label>${name} ${pick(`first ${key}`, usual && usual !== "normal" ? [["", `As the type says: ${usual}`], ["normal", "Normal"], ...HOW.slice(1)] : now === "normal" ? [["normal", "Normal"], ...HOW.slice(1)] : HOW, now ?? "")}</label>`;
const often = (names) => names.map((n) => [n, { daily: "Every day", weekly: "Every week", monthly: "Every month", off: "Never" }[n]]);
/** TYPES in words for a person, each with an example. */
export const USUAL = {
  concept: ["what something is, and why it matters", "how compound interest works"],
  procedure: ["how to do something, step by step", "how to winterize the camper"],
  reference: ["facts to look up, such as numbers, sizes and settings", "the paint colors in every room"],
  specification: ["what should be built, and how it should work", "what the new website has to do"],
  decision: ["what you chose, why, and what you did not choose", "why we picked the blue tiles"],
  profile: ["who or what someone or something is", "a client, a church, or a product"],
  analysis: ["what you found when you looked into something", "a comparison of three phone plans"],
  narrative: ["something you tell an audience", "a talk, a post, or a letter"],
  record: ["what happened, and when", "notes of Tuesday's meeting"],
  original: ["someone else's text, or a source, kept word for word", "a contract, or an article you were sent"],
};
const OF_LEDGER = { task: "what has to be done, by whom and by when", approval: "your yes to exactly one version of a document", connection: "a service your AIs use, whether it works, and where its key is kept", role: "instructions for a job an AI can take on, such as a researcher", grant: "what an AI that works alone may see and change" };
const NUMBERS = { calls: "Calls it may make in an hour", active: "Tasks it may work on at a time", suggestions: "Suggestions that may wait for you" };

export const settingsForm = (d, more) => { const v = d.values; return page("Settings", html`${d.wrong && alert(html`${d.wrong}${d.inText && html` What you filled in is still here. If you cannot find it on this page, look in <a href="/settings?text">the text of your settings</a>.`}`, d.heading)}
${d.twice.length > 0 && html`<section><p><strong>Twice in your settings:</strong> the heading ${d.twice.map((h, i) => `${i ? " and " : ""}"## ${h}"`)}. Nothing can be saved here until there is only one. Correct that in <a href="/settings?text">the text of your settings</a>.</p></section>`}
<nav class="tabs" aria-label="On this page"><a href="#objects">Objects and log</a><a href="#areas">Areas</a><a href="#checks">Checks</a><a href="#search">Search</a><a href="#agents">Agents</a><a href="#types">Document types</a><a href="#monitoring">Monitoring</a><a href="#version">Version</a></nav>
${d.bare && html`<section><p>You have no settings file yet, so these are the usual settings. They count once you press <strong>Save</strong>.</p></section>`}
<form method="post" action="/settings" data-watch><input type="hidden" name="version" value="${d.version}"><input type="hidden" name="form" value="yes">
<section id="objects"><h2>Objects and log</h2><p>Keep tasks, assignments, approvals, connections and roles in your 2mem, and write down what happens. ${v.ledger === "on" && html`<a href="/objects">Open your objects</a> or <a href="/log">the log</a>.`}</p>
<p class="choices"><label><input type="radio" name="ledger" value="on"${v.ledger === "on" && html` checked`}> On</label><label><input type="radio" name="ledger" value="off"${v.ledger !== "on" && html` checked`}> Off</label></p><p class="soft">When you switch them off, your tasks stay as they are.</p></section>
<section id="areas"><h2>Areas of your life</h2><p>Every document belongs to one of these. <strong>Confidential</strong> keeps a whole area out of ordinary answers: an AI has to ask you first.</p>
${v.areas.map(areaRow)}
<fieldset><legend>Add an area</legend>${[...v.add, {}].map((a) => html`<p class="row"><input name="new" maxlength="60" aria-label="Name of the new area" placeholder="garden" value="${a.name}"> <input name="new-about" maxlength="300" aria-label="What the new area is about" placeholder="plants, tools and plans" value="${a.about}"> ${pick("new-who", WHO, a.confidential ? "closed" : "open", "Who can read the new area")}</p>`)}<button type="button" class="plain" data-more hidden>Add another area</button></fieldset>
<p class="soft">Removing an area does not remove its documents. A confidential one stays closed until its documents have another area.</p></section>
<section id="checks"><h2>Checks and tidying up</h2>
<p class="column"><label>Compare all documents with GitHub ${pick("every", often(Object.keys(OFTEN)), v.every)}<span class="soft">You only hear about it when something is wrong. ${d.checked}</span></label>
<label>Look for what could be tidied up ${pick("upkeep", often(["weekly", "monthly", "off"]), v.upkeep)}<span class="soft">2mem suggests, and changes nothing without your yes.</span></label>
<label>Learn from searches that found the wrong thing ${pick("learn", [["on", "Yes"], ["off", "No"]], v.learn ? "on" : "off")}<span class="soft">Search words are kept for 30 days for this.</span></label>
<label>Link documents by itself when a text has the exact title of another one ${pick("exact", [["on", "Yes"], ["off", "No, suggest it to me"]], v.exact ? "on" : "off")}<span class="soft">Only for titles of two words or more. Documents that are just about something close are always a suggestion.</span></label></p></section>
<section id="search"><h2>What comes first in searches</h2><p>Everything is normal, unless you change it here. A document that has its own setting keeps that.</p>
<details${Object.keys(v.priorities).length > 0 && html` open`}><summary>Choose by area or by type</summary><h3>Areas</h3><p class="fields">${v.areas.map((a) => priorityRow(`area ${a.name}`, a.name, v.priorities[`area ${a.name}`]))}</p>
<h3>Types</h3><p class="fields">${[...Object.keys(TYPES).map((name) => ({ name })), ...d.types.filter((t) => !t.gone)].map((t) => priorityRow(t.name, t.name, v.priorities[t.name], t.priority))}</p></details></section>
<section id="agents"><h2>Agents</h2><p>An agent is an AI that works without you, such as one that runs every night. You choose which of your AIs is one under <a href="/ais">AIs</a>. These limits hold for each agent:</p>
<p class="column">${Object.entries(NUMBERS).map(([k, name]) => html`<label>${name} <input type="number" name="limit ${k}" min="1" max="99999" required value="${v.limits[k] ?? LIMITS[k]}"></label>`)}</p></section>
<p class="save"><button>Save</button> <span class="soft" data-unsaved${!d.unsaved && html` hidden`}>You have changes that are not saved yet.</span></p></form>
<section id="types"><h2>Document types</h2>${own(d).length ? html`<p>Your own types:</p><ul>${own(d).map((t) => html`<li><strong>${t.name}</strong>: ${t.about}${t.gone ? html` <span class="soft">(You removed its definition, but there are still documents of this type, so the last one still counts.)</span>` : html` <a href="/new?type=${t.name}">Write one</a>`}</li>`)}</ul>` : html`<p>You have no type of your own yet. One has fields of its own, such as a date or a price.</p>`}
<p><a class="button plain" href="/types">Make a document type</a></p>
<h3>The types 2mem comes with</h3><p>Your AI chooses one when it saves something, so you do not have to know them.</p><ul>${Object.entries(USUAL).map(([name, [what, example]]) => html`<li><strong>${name}</strong>: ${what}. <span class="soft">For example: ${example}.</span>${name !== "original" && html` <a href="/new?type=${name}" aria-label="Write one: ${name}">Write&nbsp;one</a>`}</li>`)}</ul>
<h3>The types of your objects</h3><p>${v.ledger === "on" ? html`You find them under <a href="/objects">Objects</a>.` : html`They are there once <a href="#objects">objects are switched on</a>.`}</p><ul>${Object.entries(OF_LEDGER).map(([name, what]) => html`<li><strong>${name}</strong>: ${what}.</li>`)}</ul></section>
<section id="monitoring"><h2>Monitoring</h2>${d.use && useCard(d.use, true)}${MONITORING(d)}</section>
<section id="version">${versionPart(d.program)}</section>
<p class="soft">All of this is also one text, <a href="/settings?text">which you can change yourself</a>.</p>`, { ...more, nav: d.nav }); };
