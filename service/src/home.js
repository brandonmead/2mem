// The owner's first page after the setup, and what used to be on it: the suggestions and the connected AIs. The first page is
// for what needs the owner now. What can wait has a page of its own, with a number in the menu.
import { event, suggestionTabs, task } from "./manage.js";
import { MAY, aiSteps, alerts, connectMore, connectedAIs, documentsPart, html, links, page, suggestedBy, tidyUp, unusedGrants, updatePart, useCard } from "./pages.js";
import { localDay, localTime } from "./time.js";

const often = { daily: "Every day", weekly: "Every week", monthly: "Every month", off: "Switched off" };
const n = (count, one, many = `${one}s`) => html`<strong>${count}</strong><span>${count === 1 ? one : many}</span>`;
const DAY = 86400, SOON = 3 * DAY;

/** How things stand, each one leading to where it can be changed. */
const glance = (d) => html`<div class="tiles">
<a href="/objects">${d.open === null ? html`<strong>Off</strong><span>Objects and log</span>` : n(d.open, "open task")}</a>
<a href="/suggestions">${n(d.nav.count, "suggestion")}</a>
<a href="/ais">${n(d.apps.length, "connected AI")}</a>
${d.use && html`<a href="/settings#monitoring"><strong>${Math.max(...d.use.parts.map((p) => p.share))}%</strong><span>of today's allowance used</span></a>`}
<a href="/settings#checks"><strong>${d.checked?.checked ? localTime(new Date(d.checked.checked * 1000).toISOString(), d.zone).slice(0, 10) : often[d.every]}</strong><span>${d.checked?.checked ? "last full check" : "full check"}</span></a>
<a href="/settings#version"><strong>${d.version}</strong><span>${d.newer ? `version ${d.newer} is out` : "the newest version"}</span></a></div>`;

/** The tasks that cannot wait, with the same buttons as in the ledger. */
const now = (d) => html`<section><h2>Your tasks now <span class="soft">${d.pressing.total}</span></h2>${d.pressing.rows.map((t) => task({ ...d, show: "home" }, t))}
${d.pressing.total === 0 && html`<p class="soft">Nothing is late, due in the next 7 days, or being worked on.</p>`}
<p><a href="/objects">${d.pressing.total > d.pressing.rows.length ? `And ${d.pressing.total - d.pressing.rows.length} more: all your tasks` : "All your tasks"}</a></p></section>`;

/** Events that are late, or so close that their notice has begun. */
const comingUp = (d) => d.soon?.total > 0 && html`<section><h2>Coming up <span class="soft">${d.soon.total}</span></h2>${d.soon.rows.map((x) => event({ ...d, show: "home" }, x))}
<p><a href="/objects?show=event">${d.soon.total > d.soon.rows.length ? `And ${d.soon.total - d.soon.rows.length} more: all your events` : "All your events"}</a></p></section>`;

/** Most suggestions can wait for weeks. One that is about to end cannot. */
const ending = (d, at = Date.now() / 1000) => d.waiting.changes > 0 &&d.waiting.ends < at + SOON && html`<section><p><strong>A suggestion from one of your agents ends on ${localDay(new Date(d.waiting.ends * 1000).toISOString(), d.zone)}.</strong> After that it is gone. <a href="/suggestions?show=agents">Look at it</a>.</p></section>`;

/** The one thing an agent wants the owner to know. It is the agent's text, and the page says so. */
const announcement = (a, d) => a && (a.again ? html`<section><p class="soft">Comes back ${a.again}, from ${a.by}: ${a.text}</p></section>`
  : html`<section><h2>${a.by} <span class="soft">${a.when}</span></h2><p><strong>${a.text}</strong></p>
${a.step && html`<p>First step: ${a.step}</p>`}${a.docs.length > 0 && html`<p>${links(d, a.docs)}</p>`}
<form method="post" action="/announcement"><input type="hidden" name="id" value="${a.id}"><button name="answer" value="seen">Seen</button> <button name="answer" value="done" class="plain">Done</button> <button name="answer" value="later" class="plain">In 3 hours</button> <button name="answer" value="tomorrow" class="plain">Tomorrow</button></form>
<p class="soft">An AI wrote this. ${a.until ? `It is shown until ${a.until}, or until you answer.` : "Your AIs repeat it until you answer."}</p></section>`);

export function mainPage(d, more) {
  const urgent = alerts(d), ends = ending(d), trouble = d.unread?.headers.length > 0 || d.aside?.length > 0, documents = documentsPart(d, html`<p><a class="button plain" href="/new">Write a document yourself</a></p>`);
  const calm = !urgent.trim() && !ends && !trouble && !(d.stray > 0) && !d.newer && !d.use?.saving && d.apps.length > 0 && !d.pressing?.total && !d.soon?.total && (!d.announcement || !!d.announcement.again);
  return page("Your 2mem", html`${urgent}${announcement(d.announcement, d)}${ends}
${calm && html`<section><p><strong>Nothing needs you right now.</strong></p></section>`}
${d.apps.length === 0 && html`<section><h2>No AI is connected</h2><p>Nothing can reach your documents now. To connect an AI again:</p>${aiSteps(d.origin)}</section>`}
${trouble && documents}
${d.newer && html`<section><h2>Version ${d.newer} is out</h2>${updatePart(d)}</section>`}
${d.use?.saving && html`<section>${useCard(d.use)}</section>`}
${comingUp(d)}
${d.pressing && now(d)}
${glance(d)}
${!trouble && documents}
<form method="post" action="/sign-out"><button class="plain">Sign out</button></form>`, { ...more, nav: d.nav });
}

/** What 2mem and the agents suggest. The possible links have the same tabs, on a page of their own. */
export const suggestionsPage = (d, more) => page("Suggestions", html`${suggestionTabs(d.waiting, d.show)}
${d.show === "tidy" ? (d.ideas.length ? tidyUp(d) : html`<section><p><strong>Nothing to tidy up.</strong> ${d.looks ? `2mem looks ${d.often}, and changes nothing without your yes.` : html`2mem does not look for it, because you switched that off in your <a href="/settings#checks">settings</a>.`} <a href="https://2mem.org/upkeep/" target="_blank" rel="noopener">What it looks for</a>.</p></section>`)
    : d.suggested.length + d.items.length ? suggestedBy(d) : html`<section><p><strong>Nothing waits here.</strong> When an AI that works without you wants to change something, it waits here for your yes. <a href="https://2mem.org/agents/" target="_blank" rel="noopener">More about agents</a>.</p></section>`}`, { ...more, nav: d.nav });

export const aisPage = (d, more) => page("Your AIs", html`
${d.apps.length > 0 ? connectedAIs(d, html`<details><summary>What they may do</summary>${MAY}</details>`) : html`<section><h2>No AI is connected</h2><p>Nothing can reach your documents now.</p></section>`}
${!d.ledger && d.apps.length > 0 && html`<p class="soft">Does one of them work without you, such as every night? Switch on <a href="/objects">objects</a> first. Then you can say so here, and choose what it may see.</p>`}
${d.unused.length > 0 && unusedGrants(d)}
${connectMore(d.origin)}`, { ...more, nav: d.nav });
