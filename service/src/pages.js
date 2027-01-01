// The pages the owner sees. Everything put into a page is escaped unless it was made here.
import { LIMITS } from "./agents.js";
import { PRIORITIES, noTools, webAddress } from "./note.js";
import { localDay, localTime, timeOfDay } from "./time.js";

class Html extends String {}
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const put = (v) => (Array.isArray(v) ? v.map(put).join("") : v instanceof Html ? v.toString() : v === null || v === undefined || v === false ? "" : esc(v));
export const html = (parts, ...values) => new Html(parts.reduce((out, p, i) => out + put(values[i - 1]) + p));

const STYLE = `:root{color-scheme:light dark;--ink:#1d2430;--soft:#5b6575;--line:#d9dee6;--back:#f6f7f9;--card:#fff;--go:#1a5fb4;--bad:#b3261e}
@media(prefers-color-scheme:dark){:root{--ink:#e8ebf0;--soft:#a3adbd;--line:#343c49;--back:#14181f;--card:#1d232c;--go:#7db1f2;--bad:#f2a19b}}
*{box-sizing:border-box}body{margin:0;background:var(--back);color:var(--ink);font:17px/1.55 system-ui,sans-serif}
main{max-width:42rem;margin:0 auto;padding:1.5rem 1rem 4rem;overflow-wrap:anywhere}h1{font-size:1.6rem;line-height:1.25;margin:.5rem 0 1rem}h2{font-size:1.15rem;margin:0 0 .5rem}
section{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:1.1rem 1.2rem;margin:1rem 0}
p{margin:.5rem 0}.soft{color:var(--soft);font-size:.93rem}.bad{color:var(--bad)}a{color:var(--go)}ol,ul{padding-left:1.3rem;margin:.5rem 0}li{margin:.35rem 0}
button,.button{display:inline-block;font:inherit;font-weight:600;padding:.6rem 1.1rem;border-radius:8px;border:1px solid var(--go);background:var(--go);color:var(--card);cursor:pointer;text-decoration:none;margin:.3rem .4rem .3rem 0}
.plain{background:transparent;color:var(--go)}button:disabled{opacity:.5;cursor:not-allowed}button:focus-visible,a:focus-visible,summary:focus-visible{outline:3px solid var(--go);outline-offset:2px}
form{display:inline}textarea{display:block;width:100%;font:.92rem/1.5 ui-monospace,Menlo,Consolas,monospace;padding:.6rem .8rem;border:1px solid var(--line);border-radius:8px;background:var(--back);color:var(--ink);margin:.6rem 0}input{font:inherit;padding:.5rem .7rem;border:1px solid var(--line);border-radius:8px;background:var(--back);color:var(--ink);max-width:100%;margin:.3rem .4rem .3rem 0}code,pre{font:.92rem/1.5 ui-monospace,Menlo,Consolas,monospace}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:var(--back);border:1px solid var(--line);border-radius:8px;padding:.8rem;max-height:24rem;overflow:auto}pre.all{max-height:none}
.address{display:block;overflow-wrap:anywhere;background:var(--back);border:1px solid var(--line);border-radius:8px;padding:.6rem .8rem;margin:.5rem 0;white-space:pre-wrap}
details{margin:.5rem 0}summary{cursor:pointer;font-weight:600}hr{border:0;border-top:1px solid var(--line);margin:1rem 0}progress{width:100%}
h3{font-size:1.05rem;margin:1rem 0 0}.said{white-space:pre-line}.done{border-color:var(--go)}[role=alert]{border:1px solid var(--bad);border-radius:8px;padding:.6rem .8rem;margin:.8rem 0}
select{font:inherit;padding:.5rem .6rem;border:1px solid var(--line);border-radius:8px;background:var(--back);color:var(--ink);max-width:100%;margin:.3rem .4rem .3rem 0}input:focus-visible,select:focus-visible,textarea:focus-visible{outline:3px solid var(--go);outline-offset:1px}input[type=checkbox],input[type=radio]{width:1.15rem;height:1.15rem;margin:0 .4rem 0 0;vertical-align:-.15rem;accent-color:var(--go)}[hidden]{display:none!important}
main.wide{max-width:58rem}.menu{display:flex;flex-wrap:wrap;gap:.2rem;border-bottom:1px solid var(--line);padding-bottom:.6rem;margin-bottom:1.2rem}.menu a,.tabs a{padding:.45rem .8rem;border-radius:8px;text-decoration:none;font-weight:600}.menu a[aria-current],.tabs a[aria-current]{background:var(--go);color:var(--card)}.tabs{display:flex;flex-wrap:wrap;gap:.3rem;margin:1rem 0}.tabs a{border:1px solid var(--line);font-size:.93rem;padding:.35rem .7rem}
.count{background:var(--line);color:var(--ink);border-radius:99px;padding:.05rem .5rem;font-size:.8rem;margin-left:.2rem}.tiles{display:grid;grid-template-columns:repeat(3,1fr);gap:.7rem;margin:1rem 0}.tiles a{display:block;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:.8rem 1rem;text-decoration:none;color:var(--ink)}.tiles a:hover{border-color:var(--go)}.tiles span{display:block;color:var(--soft);font-size:.88rem}.tiles strong{font-size:1.1rem}
.fields{display:flex;flex-wrap:wrap;gap:.4rem 1rem;align-items:end}.fields label{display:block;font-size:.93rem}.fields input,.fields select{display:block;margin:.2rem 0;height:2.7rem;box-sizing:border-box}.fields .long{flex:1 1 16rem}.fields .long input{width:100%}.column{display:block}.column label{display:block;margin:.9rem 0;font-weight:600}.column label input,.column label select{display:block;margin:.3rem 0;font-weight:400}.column label .soft{display:block;font-weight:400}.column input:not([type=number]):not([type=date]){width:100%}.prose{font:inherit;font-weight:400}
fieldset{border:1px solid var(--line);border-radius:8px;margin:1rem 0;padding:.6rem .9rem}legend{font-weight:600;padding:0 .3rem}.row{display:flex;flex-wrap:wrap;gap:.3rem .6rem;align-items:center;border-bottom:1px solid var(--line);padding-bottom:.4rem}fieldset .row{border:0;padding:0}.row strong{flex:0 0 8rem}.row input:not([type=checkbox]){flex:1 1 12rem;width:auto!important;margin:.2rem 0}.choices label{margin-right:1.5rem}.column .choices{margin:.4rem 0}.column .choices label{display:inline-block;margin:.2rem 1.5rem .2rem 0;font-weight:400}.column .choices input{display:inline;width:auto!important;margin:0 .2rem 0 0}.column .choices.under{padding-left:1.6rem}.save{position:sticky;bottom:0;background:var(--back);border-top:1px solid var(--line);padding:.6rem 0;margin:0}
.board{display:grid;grid-template-columns:repeat(auto-fit,minmax(15rem,1fr));gap:1rem;align-items:start}.board section{margin:0}.task{border-top:1px solid var(--line);padding:.7rem 0}.task h3{margin:0}.task button{padding:.35rem .8rem}.place{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:.2rem 1rem}.place div{flex:1 1 14rem}.place p{margin:.2rem 0}.place input{width:4.5rem}.due{white-space:nowrap}.log{list-style:none;padding:0}.log li{border-top:1px solid var(--line);padding:.5rem 0;margin:0}
.bulk{position:sticky;top:0;z-index:1;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:.3rem 1rem;background:var(--back);border-bottom:1px solid var(--line);padding:.5rem 1.1rem;margin:0}.pair{display:grid;grid-template-columns:auto 1fr auto 1fr;gap:.4rem 1rem;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:1rem;margin:1rem 0}.pair:has(input:checked){border-color:var(--go);box-shadow:0 0 0 1px var(--go)}.pair .pick{padding:.2rem .3rem .2rem 0}.doc{background:var(--back);border:1px solid var(--line);border-radius:8px;padding:.7rem .9rem;min-width:0}.doc h3{margin:.1rem 0}.kind{color:var(--soft);font-size:.85rem;margin:0}.why{align-self:center;text-align:center;color:var(--soft);max-width:6rem}.piece{grid-column:2/-1;color:var(--soft);font-size:.93rem}mark{background:#ffe08a;color:#1d2430;border-radius:3px;padding:0 .15rem}.act{grid-column:2/-1;margin:0}.answered{color:var(--soft);padding:.6rem 1rem}
@media(max-width:44rem){.tiles{grid-template-columns:1fr 1fr}.pair{grid-template-columns:auto 1fr}.pair .doc,.pair .why{grid-column:2}.why{max-width:none;text-align:left}.row strong{flex-basis:100%}}`;

// The only script: copy buttons, reading the notes in steps while the page is open, saying which time zone
// the owner is in, moving on during setup when the owner comes back from their AI, buttons that go off once one is
// pressed, Enter in a box to mark, which would press the first button, going to the message about what was not saved, and
// closing the page after an answer. Browsers let a page close itself only when nothing else was open in that tab, so the answer is sent
// without opening another page.
// When Cloudflare stops 2mem for using too much computing time, asking again quickly keeps it stopped, also for the
// owner's AIs. So the reading takes its time, waits longer after every failure, and then leaves it to the background.
const SCRIPT = `const ask=async()=>{const r=await fetch("/progress",{method:"POST",body:new URLSearchParams({zone:Intl.DateTimeFormat().resolvedOptions().timeZone||""})});return r.status===401?{out:1}:r.ok?r.json():{busy:1}};
for(const b of document.querySelectorAll("[data-copy]"))b.onclick=async()=>{const t=b.textContent;let m="Copied";try{await navigator.clipboard.writeText(b.dataset.copy)}catch{m="Could not copy. Select the text and copy it by hand."}b.textContent=m;setTimeout(()=>b.textContent=t,m==="Copied"?1500:5000)};
const p=document.querySelector("progress");if(p)(async()=>{const t=document.getElementById("count");const wait=s=>new Promise(f=>setTimeout(f,s*1000));for(let bad=0;;){let r;try{r=await ask()}catch{r={error:"2mem cannot be reached. Is this computer online?"}}
if(r.out){t.textContent="Your sign-in has ended. Reload this page to sign in again.";return}
if(r.busy||r.error){const why=(r.error||"2mem does not answer. Most likely Cloudflare paused it, because it used more computing time than the free plan allows.")+" Nothing is lost. ";
if(++bad>4){t.textContent=why+"2mem goes on by itself in the background. Close this page, and look again in an hour.";return}
const m=2**(bad-1);t.textContent=why+"Trying again in "+m+(m>1?" minutes.":" minute.");await wait(60*m);continue}bad=0;p.max=r.total||1;p.value=r.total?r.done:1;t.textContent=r.left?r.done+" of "+r.total+" documents read. This goes on by itself, also when you close this page.":(r.total?"All "+r.total+" documents are ready."+(r.learning?" Search by meaning is still learning "+r.learning+", by itself.":""):r.step==="ai"?"Your documents repository is connected, and still empty. Next: connect your AI, as described above.":"Ready for your first document.");if(!r.left)return;await wait(5)}})();
const g=document.querySelector("[data-step]");if(g){const look=async()=>{if(document.hidden)return;try{const r=await ask();if(r.step&&r.step!==g.dataset.step)location.replace("/")}catch{}};addEventListener("focus",look);document.addEventListener("visibilitychange",look)}
document.querySelector("[role=alert]")?.focus();
addEventListener("submit",(e)=>e.defaultPrevented||setTimeout(()=>{for(const b of e.target.querySelectorAll("button"))b.disabled=true}));addEventListener("pageshow",()=>{for(const b of document.querySelectorAll("button:disabled"))b.disabled=false});
addEventListener("keydown",(e)=>e.key==="Enter"&&e.target.type==="checkbox"&&e.preventDefault());
const pairs=document.querySelector(".pairs");if(pairs){const all=pairs.querySelector("[data-all]"),boxes=()=>[...pairs.querySelectorAll("[name=link]")],tally=()=>{const l=boxes(),n=l.filter(b=>b.checked).length;all.checked=n>0&&n===l.length;all.indeterminate=n>0&&n<l.length;for(const t of pairs.querySelectorAll("[data-tally]"))t.textContent=n?" ("+n+")":""};
all.onchange=()=>{for(const b of boxes())b.checked=all.checked;tally()};pairs.addEventListener("change",(e)=>e.target.name==="link"&&tally());addEventListener("pageshow",tally);
pairs.addEventListener("click",async(e)=>{const b=e.target.closest("[data-here]");if(!b)return;e.preventDefault();const card=b.closest("article"),both=card.querySelectorAll("button");for(const x of both)x.disabled=true;let r;try{const a=await fetch("/links",{method:"POST",body:new URLSearchParams({[b.name]:b.value,here:"yes"})});r=a.status===401?{text:"Your sign-in has ended. Reload this page to sign in again."}:a.ok?await a.json():0}catch{}
if(r&&r.done){const n=document.createElement("p");n.className="answered";n.setAttribute("role","status");n.textContent=r.text;for(const l of document.querySelectorAll("[data-left]"))if(!l.dataset.left||l.dataset.left===card.dataset.why)l.textContent=l.textContent-1;card.replaceWith(n);if(boxes().length)tally();else location.reload();return}for(const x of both)x.disabled=false;let w=card.querySelector(".bad");if(!w){w=document.createElement("p");w.className="bad act";w.setAttribute("role","status");card.append(w)}w.textContent=r?r.text:"That did not work. Nothing was changed. Try again in a minute."})}
for(const e of document.querySelectorAll("[data-every]")){const f=e.closest("form"),a=e.querySelector("input"),l=[...f.querySelectorAll("[name=id],[name=item]")],t=()=>{const n=l.filter(b=>b.checked).length;a.checked=n===l.length;a.indeterminate=n>0&&n<l.length};e.hidden=false;a.onchange=()=>{for(const b of l)b.checked=a.checked};f.addEventListener("change",(x)=>x.target!==a&&t());addEventListener("pageshow",t)}
for(const b of document.querySelectorAll("[data-more]")){b.hidden=false;b.onclick=()=>{const l=b.previousElementSibling,n=l.cloneNode(true);for(const i of n.querySelectorAll("input"))i.value="";for(const i of n.querySelectorAll("select"))i.selectedIndex=0;l.after(n);n.querySelector("input").focus()}}
const w=document.querySelector("[data-watch]");if(w){const u=w.querySelector("[data-unsaved]");let left=!u.hidden;w.addEventListener("input",()=>{left=true;u.hidden=false});w.addEventListener("submit",()=>{left=false});addEventListener("beforeunload",(e)=>left&&e.preventDefault())}
const f=document.querySelector("[data-answer]");if(f)f.onsubmit=async(e)=>{e.preventDefault();for(const b of f.querySelectorAll("button"))b.disabled=true;try{await fetch(f.action,{method:"POST",body:new URLSearchParams({answer:e.submitter.value})})}catch{}location.replace(f.action)};
const c=document.querySelector("[data-close]");if(c&&history.length<2){const b=document.createElement("button"),n=document.createElement("span");b.textContent="Close this page";b.onclick=()=>close();n.className="soft";n.textContent="You can close this page and go back to your AI.";c.replaceChildren(b,n);
let s=+c.dataset.close;const tick=()=>{n.textContent="It closes by itself in "+s+" seconds, and you are back where you were.";if(!s--)return close();setTimeout(tick,1000)};if(s)tick()}`;

/** The way to everything, at the top of every page of the owner's once the setup is done. `count`: how many suggestions wait, possible links included. */
const menu = ({ here, count }) => html`<nav class="menu" aria-label="2mem">${[["/", "Home"], ["/objects", "Objects"], ["/suggestions", "Suggestions"], ["/log", "Log"], ["/ais", "AIs"], ["/settings", "Settings"], ["/help", "Help"]].map(([to, name]) => html`<a href="${to}"${to === here && html` aria-current="page"`}>${name}${to === "/suggestions" && count > 0 && html`<span class="count" data-left>${count}</span>`}</a>`)}</nav>`;

export function page(title, body, { status = 200, headers = new Headers(), formTo = [], nav, said } = {}) {
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
  headers = new Headers(headers);
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  // Not "no-referrer": browsers would then hide where a form came from, and the check for that would fail.
  headers.set("Referrer-Policy", "strict-origin");
  headers.set("Content-Security-Policy", `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; form-action ${["'self'", ...formTo].join(" ")}; frame-ancestors 'none'; base-uri 'none'`);
  headers.set("X-Frame-Options", "DENY");
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)} · 2mem</title><style nonce="${nonce}">${STYLE}</style></head><body><main${put(nav && html` class="wide"`)}>${put(nav && menu(nav))}<h1>${esc(title)}</h1>${put(said && html`<section class="done" role="status"><p class="said">${said}</p></section>`)}${body}</main><script nonce="${nonce}">${SCRIPT}</script></body></html>`, { status, headers });
}

export const message = (title, text, options = {}) => page(title, html`<section><p class="said">${text}</p>${options.again && html`<p><a class="button" href="${options.again}">Try again</a></p>`}<p>${options.back ? html`<a href="${options.back[0]}">${options.back[1]}</a>` : html`<a href="/">Back to your 2mem page</a>`}</p></section>`, options);

/** For a button that is on the page more than once: a screen reader says which one it is. */
const named = (button, name) => html`aria-label="${button}: ${name}"`;

/** For someone who is signed in to GitHub with another account than the owner's. It does not say whose this 2mem is. */
export const notYours = (connecting) => html`${connecting && html`<strong>This connector leads to somebody else's 2mem.</strong> Nothing was connected. In a Claude Team, everybody sees everybody's connectors. Connect the one with the address of your own 2mem, and switch this one off for yourself.</p><p>`}Is it yours after all? Then you are signed in to GitHub with another account than the one that set up this 2mem. Sign out of GitHub, sign in with that account, and ${connecting ? "press Connect in your AI again" : "open this page again"}.</p><p class="soft">No longer have that account? Then delete this service in Cloudflare and set it up again. Your documents stay on GitHub.`;

export const connectPage = ({ github, manifest, state }, options) => page("Set up your 2mem", html`
<section><p><strong>This is your own 2mem page. Bookmark it now.</strong> The whole setup happens here, and later you change your settings here. If you lose your place, open your bookmark: it remembers where you stopped.</p></section>
<section><h2>Step 1 of 4: connect it to your GitHub</h2>
<p><strong>First check whose GitHub account is signed in.</strong> <a href="${github}/settings/profile" target="_blank" rel="noopener">Open your GitHub profile</a>. It must be your own account, the one with your documents, because this 2mem will belong to it. Is it someone else's? Sign out there, and sign in to your own.</p>
<p>Then press the button. GitHub will show a form that is already filled in. Press its green button. The name is only for you, so any name will do. If GitHub says it is taken, add your own name to it.</p>
<p class="soft">This creates a private connection that belongs to you. It can only reach the documents repository you choose in step 2. GitHub may ask for your password again, or send a code to the email address of that GitHub account.</p>
<form method="post" action="${github}/settings/apps/new?state=${state}"><input type="hidden" name="manifest" value="${JSON.stringify(manifest)}"><button>Connect my GitHub</button></form></section>`, { ...options, formTo: [github] });

export const choosePage = ({ github, install, bare, problem, back }) => page("Set up your 2mem", html`
<section><h2>Step 2 of 4: choose where your documents live</h2>
${problem && html`<p class="bad"><strong>${problem}</strong></p>`}
<p>Your documents are kept in a private repository, which is a folder on GitHub that only you can open.</p>
<p><strong>You have two repositories, and this step is about your documents.</strong> The other one, usually named <strong>2mem</strong>, is the program that Cloudflare made. Do not choose that one here.</p>
<ol><li><strong>If you have not made one yet:</strong> press this button. It opens GitHub in a new tab, with the name and "Private" already filled in. You may change the name, but do not call it 2mem. If GitHub asks for a hash algorithm, choose <strong>SHA-1</strong>. Press <strong>Create repository</strong>. GitHub then stays on an almost empty page: close that tab, and you are back here.<br>
<a class="button plain" target="_blank" rel="noopener" href="${github}/new?name=my-docs&visibility=private&description=The%20documents%20my%20AI%20remembers">Create my documents repository</a></li>
<li><strong>Then</strong> press this button. GitHub starts with <strong>All repositories</strong> chosen. <strong>Change it to Only select repositories</strong>, open <strong>Select repositories</strong>, pick your documents repository and nothing else, and press the green button. 2mem refuses access to more than one. GitHub then brings you back here.<br>
<a class="button" href="${install}">Choose my documents repository</a></li></ol>
<p><strong>Chosen it, and still on this page?</strong> <a class="button plain" href="/setup/repo">I have chosen it: look again</a>${back && html` <a class="button plain" href="/">Back to your 2mem page</a>`}</p>
<p class="soft">Only this connection needs your documents. Cloudflare has a connection to GitHub too, and that one needs only the program.</p>
</section>
<section><h2>What 2mem adds there</h2>${bare ? html`<p><strong>Nothing.</strong> Your repository stays as it is until your AI saves the first document. Documents in the areas health and money are still kept confidential.</p>
<form method="post" action="/setup/files"><button class="plain" name="files" value="add">Add the two files after all</button></form>` : html`<p>Two small files, unless you already have them. A README explains the folders. A settings file lists areas of life, such as home and work, and marks health and money as confidential. Neither says anything about you, and you can change or delete them later.</p>
<form method="post" action="/setup/files"><button class="plain" name="files" value="skip">Do not add these files</button></form>`}</section>`);

export const confirmPage = ({ repo, count, bare }) => page("Is this the right repository?", html`
<section><p><strong>${repo}</strong> already has ${count} file${count === 1 ? "" : "s"} in it, and 2mem has not used it before.</p>
<p><strong>Is this the program that Cloudflare made, usually named 2mem?</strong> Then choose another one: your documents need a repository of their own.</p>
<p>2mem would ${!bare && "add a settings file and then "}read and save documents there. It leaves the other files alone.</p>
<form method="post" action="/setup/use"><button>Yes, use this repository</button></form> <a class="button plain" href="/?choose">Choose another one</a></section>`);

/** A document of the owner, as a link that opens it. They should never have to look for one that a page names. */
export const file = (d, path) => webAddress(`${d.github}/${d.repo.full}/blob/${d.repo.branch}`, path);
export const open = (d, path, title) => html`<a href="${file(d, path)}" target="_blank" rel="noopener">${title}</a>`;
const MOST_LINKS = 12;
export const links = (d, docs) => html`${docs.slice(0, MOST_LINKS).map((x, i) => html`${i > 0 && ", "}${open(d, x.path, x.title)}`)}${docs.length > MOST_LINKS && ` and ${docs.length - MOST_LINKS} more`}`;

/** A file name as part of an address. People give their own files names with a # or a ?. */
const inAddress = (path) => path.split("/").map(encodeURIComponent).join("/");

export const aiSteps = (origin) => {
  const address = `${origin}/mcp`;
  const claude = `https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=2mem&connectorUrl=${encodeURIComponent(address)}`;
  return html`<p>This is your 2mem address. It is safe to paste into an AI: nobody can use it without your yes.</p>
<code class="address">${address}</code><button class="plain" data-copy="${address}" aria-label="Copy the 2mem address">Copy address</button>
<details open><summary>Claude</summary><ol><li><a href="${claude}" target="_blank" rel="noopener">Open Claude with the form filled in</a>. Press <strong>Add</strong>.</li><li>Press <strong>Connect</strong>. A page from your own 2mem asks for your yes.<br><strong>No Connect button?</strong> Open <a href="https://claude.ai/customize/connectors" target="_blank" rel="noopener">your connectors</a>, choose your 2mem, and look under the <strong>Tool permissions</strong> tab.</li><li>It then works in Claude on your phone too.</li></ol><p class="soft"><strong>A Team or Enterprise account?</strong> An owner or admin adds it once, under <strong>Organization settings</strong>, <strong>Connectors</strong>. Give it your name, such as "2mem Sam", because everyone in the account sees it in their list. Only you can connect to it: open it in <a href="https://claude.ai/customize/connectors" target="_blank" rel="noopener">your own connectors</a>, press <strong>Connect</strong>, which can be under the <strong>Tool permissions</strong> tab, and say yes on the page from your own 2mem.</p></details>
<details><summary>Gemini</summary><ol><li>On a computer, open <a href="https://gemini.google.com" target="_blank" rel="noopener">Gemini</a>, then <strong>Settings</strong> and <strong>Connected Apps</strong>.</li><li>Add a custom app and paste the address above.</li><li>Say yes on the page from your own 2mem.</li></ol><p class="soft">Google says people may read some Gemini chats to improve it, so keep confidential matters out of Gemini.</p></details>
<details><summary>ChatGPT</summary><p class="soft">Built to OpenAI's instructions, not tried out yet.</p><ol><li>On a computer, open <a href="https://chatgpt.com/plugins" target="_blank" rel="noopener">Plugins in ChatGPT</a>, press <strong>+</strong> and choose <strong>Add custom MCP server</strong>.</li><li>Name it 2mem, paste the address above, and choose <strong>OAuth</strong>.</li><li>Press <strong>Create as a plugin</strong> and install it. Say yes on the page from your own 2mem.</li></ol></details>
<details><summary>Grok</summary><p class="soft">Built to Grok's instructions, not tried out yet.</p><ol><li>Open <a href="https://grok.com/connectors" target="_blank" rel="noopener">Connectors in Grok</a>, choose <strong>New Connector</strong>, then <strong>Custom</strong>.</li><li>Paste the address above.</li><li>Say yes on the page from your own 2mem.</li></ol></details>
<details><summary>Another AI</summary><p>Look in its settings for a custom connector, app or MCP server, and paste the address.</p></details>
<p><strong>Another account of the same AI,</strong> such as one for work? Add 2mem there the same way, with the same address. Your 2mem asks whether it is the same account or another one, and keeps them apart.</p>
<p class="soft">What an AI reads becomes part of that conversation, under that company's own privacy rules.</p>`;
};

const say = (text) => html`<code class="address">${text}</code><button class="plain" data-copy="${text}" aria-label="Copy: ${text.slice(0, 40)}">Copy</button>`;

/** For the person's own instructions in their AI, which it reads in every chat. The same text as in guide/instructions.md. */
export const REMINDER = `My long-term memory is 2mem, a connector you can use.
- At the start of a topic, search 2mem before answering from your own memory. If they disagree, 2mem is right.
- When I decide something, or we finish something worth keeping, save it to 2mem. If you are not sure, ask me.
- Add to a document that already exists instead of making a similar one.
- Keep what I decided apart from what you only suggested.
- Do not give me a file to download, or keep it only in your own memory, when it belongs in 2mem.
- If 2mem cannot be reached or a save fails, tell me.
- Do not use 2mem in incognito or temporary chats unless I ask.`;

/** The last step: one real note, from the AI to the repository. */
const tryIt = (d) => html`<section data-step="try"><p><strong>${d.apps.map((a) => a.name).join(" and ")}</strong> can now reach your 2mem. Check that it works:</p>
<ol><li>Open a new chat in your AI and send this:<br>${say("Save this to my 2mem: today I set up my 2mem.")}</li>
<li>If it asks whether it may use 2mem, allow it. You can always allow finding, reading, creating and updating. Deleting asks you again here, whatever you choose there.</li>
<li>Come back to this page. It tells you when the document has arrived.</li></ol>
<p><a class="button" href="/">Check now</a> <form method="post" action="/done"><button class="plain" name="skip" value="yes">Skip this</button></form></p>
<details><summary>The document does not arrive</summary><ul><li>In the chat, open the list of tools or connectors, often behind a <strong>+</strong>, and switch 2mem on. Then send the sentence again.</li>
<li>Your AI says it will remember, but nothing arrives here? Then it used its own memory. Tell it: "Use the 2mem tool."</li></ul></details></section>`;

export const MAY = html`<ul><li><strong>Without asking you here:</strong> find, read, create and update documents. Your AI's own app may still ask you first.</li>
<li><strong>Only after your yes on this page:</strong> delete a document, remove a large part of one, change or unlock a locked document, and open confidential documents.</li>
<li><strong>Never:</strong> change <a href="/settings">your settings</a> or your own document types. Only you can.</li></ul>
<p><strong>Confidential or locked?</strong> Confidential decides who sees a document. Locked decides whether it can be changed. A document can be both. Just tell your AI "lock this document" or "make this document confidential".</p>
<p>Your AI's app has its own switches too, so you can be stricter, or be asked less often. <a href="https://2mem.org/permissions/" target="_blank" rel="noopener">See how to change them in Claude, Gemini, ChatGPT and Grok</a>.</p>
<p><strong>Is your AI also connected to GitHub itself?</strong> Then <a href="https://2mem.org/permissions/#if-your-ai-is-also-connected-to-github" target="_blank" rel="noopener">leave your documents out of that connection</a>. It would go around every check here.</p>`;

/** Where each setting lives, because people look for them in the wrong place. */
const WHERE = html`<ul><li><strong>Confidential documents, for each AI:</strong> under <a href="/ais">AIs</a>, press <strong>Let it ask me</strong> or <strong>Never let it ask</strong>.</li>
<li><strong>Lock or unlock a document:</strong> ask your AI, for example "lock my budget document". Unlocking, or changing a locked document, waits for your yes on your 2mem page, under <strong>Waiting for your answer</strong>.</li>
<li><strong>Your areas, which of them are confidential, how often 2mem checks itself, and what comes first in searches:</strong> under <a href="/settings">Settings</a>. An AI can read them, but not change them.</li>
<li><strong>Tasks, assignments, approvals, connections, roles and grants:</strong> under <a href="/objects">Objects</a>. What happened, and who did it, is under <a href="/log">Log</a>. Both are switched on in one go.</li>
<li><strong>Your own document types,</strong> such as a recipe or a client, with their own fields: <a href="/types">make one here</a>.</li>
<li><strong>What 2mem or an agent suggests,</strong> such as links between documents and what could be tidied up: under <a href="/suggestions">Suggestions</a>.</li>
<li><strong>Connect or disconnect an AI, or say that it works alone:</strong> under <a href="/ais">AIs</a>.</li>
<li><strong>Whether your AI's app asks before using 2mem:</strong> in that app's own settings. <a href="https://2mem.org/permissions/" target="_blank" rel="noopener">How, for each AI</a>.</li>
<li><strong>Your AI does not look in 2mem by itself?</strong> Add a short text to its own instructions. <a href="https://2mem.org/instructions/" target="_blank" rel="noopener">The text, and where it goes</a>.</li>
<li><strong>Update 2mem:</strong> when a new version is out, <a href="/">your 2mem page</a> says so, with the steps. Which one you have is in <a href="/settings#version">Settings, under Version</a>.</li></ul>`;

/** The address to give another AI, or the same AI in another account. Easy to find, because the page's own address is the one people know. */
export const connectMore = (origin) => html`<section><h2>Connect another AI or another account</h2><p>Use this address, ending in <strong>/mcp</strong>:</p>
<code class="address">${origin}/mcp</code><button class="plain" data-copy="${origin}/mcp" aria-label="Copy the 2mem address, to connect another AI">Copy address</button>
<details><summary>How, step by step</summary>${aiSteps(origin)}</details></section>`;

const dayOf = (at, d) => localDay(new Date(at * 1000).toISOString(), d.zone);

/** An AI that works alone: what it may see, and the switches that only an agent has. */
const agentCard = (a, d) => { const id = html`<input type="hidden" name="id" value="${a.id}">`; return html`<p><strong>Works alone, as the agent ${a.agent}.</strong>${a.name !== a.agent && html` <span class="soft">Known to 2mem as ${a.agent}.</span>`} What it wants to change waits for your yes, apart from its own working documents and the tasks you gave it. It never sees confidential documents.</p>
${a.pausedNow && html`<p class="bad"><strong>Paused ${a.noEnd ? "until you start it again" : `through ${dayOf(a.paused - 1, d)}`}.</strong> It cannot read or change anything.</p>`}
${a.grants.length ? html`<p>You let it:</p>${grantList(a.grants)}` : html`<p>It sees nothing yet, apart from its own working documents. To change that, make a <a href="/objects?show=grant">grant</a>, or ask your AI: "Make a grant for the agent ${a.agent}, so that it can read my documents about work."</p>`}
${a.pausedNow ? html`<form method="post" action="/apps">${id}<button class="plain" name="do" value="resume" ${named("Start it again", a.name)}>Start it again</button></form>`
    : html`<form method="post" action="/apps">${id}<button class="plain" name="do" value="pause" ${named("Pause it", a.name)}>Pause it</button> <label class="soft">through <input type="date" name="until" min="${localDay(new Date().toISOString(), d.zone)}"> (the last day it is paused. No date: until you start it again)</label></form>`}
<details><summary>More</summary><form method="post" action="/apps">${id}<label>Tell me when it is silent for <input type="number" name="days" min="0" max="365" value="${a.quiet}"> days</label> <button class="plain" name="do" value="quiet" ${named("Save", `silence of ${a.name}`)}>Save</button> <span class="soft">0 means never.</span></form>
<form method="post" action="/apps">${id}<p><label>Its name <input name="name" maxlength="40" required value="${a.name}"></label> <button class="plain" name="do" value="agent" ${named("Rename", a.name)}>Rename</button><br><span class="soft">Grants belong to the name, so they do not come along.</span></p></form>
<form method="post" action="/apps">${id}<p>Is it an AI you talk to yourself after all? Then it can see everything that is not confidential. <button class="plain" name="do" value="personal" ${named("It is mine, not an agent", a.name)}>It is mine, not an agent</button></p></form></details>`; };

/** What an agent may do, one line for each grant, with a button to end it. */
const grantList = (grants, whose) => html`<ul>${grants.map((g) => html`<li>${whose && `The agent ${g.agent} may `}${g.words}. <form method="post" action="/grants"><input type="hidden" name="path" value="${g.path}"><button class="plain" ${named("End it", `${g.agent} may ${g.words}`)}>End it</button></form></li>`)}</ul>`;

const becomeAgent = (a) => html`<details><summary>Does it work alone?</summary><p>An agent is an AI that works without you, such as one that runs every night. Once you say so here, it sees only what you grant it, and what it wants to change waits for your yes. <a href="https://2mem.org/agents/" target="_blank" rel="noopener">More about agents</a>.</p>
<form method="post" action="/apps"><input type="hidden" name="id" value="${a.id}"><label>Its name <input name="name" maxlength="40" required placeholder="researcher"></label> <button class="plain" name="do" value="agent" ${named("It works alone", a.name)}>It works alone</button></form></details>`;

/** Marks everything in one form. The script shows it; without the script it would do nothing. */
const everything = (rows) => rows > 1 && html`<p data-every hidden><label><input type="checkbox"> <strong>Choose all ${rows}</strong></label></p>`;

/** The documents a suggestion is about. One that it would make does not exist yet. */
const about = (d, a) => a.docs?.length > 0 && html`<br>${a.docs.length > 1 ? "Documents" : "Document"}: ${links(d, a.docs)}`;

/** What agents would like to change. What only the owner can allow is opened one by one, so that it is read first. */
export const suggestedBy =(d) => { const some = d.suggested.filter((a) => !a.strict), strict = d.suggested.filter((a) => a.strict); return html`<section><h2>Suggested by your agents</h2><p>Nothing of this has happened yet. A suggestion waits for up to 30 days.</p>
${strict.length > 0 && html`<p>Open these to answer them:</p><ul>${strict.map((a) => html`<li><a href="/approve/${a.id}">${a.title}</a> <span class="soft">${a.name}, ${dayOf(a.created, d)}${about(d, a)}</span></li>`)}</ul>`}
${some.length + d.items.length > 0 && html`<form method="post" action="/suggestions"><input type="hidden" name="show" value="agents">${everything(some.length + d.items.length)}${some.map((a) => html`<p><label><input type="checkbox" name="id" value="${a.id}"> ${a.title}</label> <span class="soft">${a.name}, ${dayOf(a.created, d)}. <a href="/approve/${a.id}">See the text</a>${about(d, a)}</span></p>`)}
${d.items.map((i) => html`<p><label><input type="checkbox" name="item" value="/${i.path}"> Task: ${i.title}</label> <span class="soft">${i.description} ${open(d, i.path, "Open it")}</span></p>`)}<button name="answer" value="yes">Accept what I marked</button><button class="plain" name="answer" value="no">Refuse what I marked</button></form>`}</section>`; };

/** Grants that name an agent no connection is now. The next connection that gets the name would have them. */
export const unusedGrants = (d) => html`<section><h2>Grants no agent uses</h2><p>No connected agent has these names now. An agent you give one of these names later gets what it says. End what you no longer want.</p>
${grantList(d.unused, true)}</section>`;

/** Before a connection gets a name that grants or working documents already belong to. */
export const agentNamePage = ({ app, agent, name, grants, docs, back }) => page(`Give ${app.name} the name ${agent}?`, html`<section><p>The name ${agent} had ${[grants.length && `${grants.length === 1 ? "1 grant" : `${grants.length} grants`}`, docs && `${docs === 1 ? "1 document" : `${docs} documents`} in its own area`].filter(Boolean).join(" and ")} before. Give them to ${app.name}?</p>
${grants.length > 0 && html`<p>With the name, ${app.name} may:</p><ul>${grants.map((g) => html`<li>${g.words}</li>`)}</ul>`}${docs > 0 && html`<p>It can also read and change the ${docs === 1 ? "document" : "documents"} in that area.</p>`}
<form method="post" action="/apps"><input type="hidden" name="id" value="${app.id}"><input type="hidden" name="do" value="agent"><input type="hidden" name="name" value="${name}"><button name="sure" value="yes">Yes, give them to ${app.name}</button></form> <a class="button plain" href="${back}">No, choose another name</a></section>`);

/** What upkeep found. Three kinds: what 2mem can do at once, what has to be read first, and what only an AI or the person can do. */
export const tidyUp = (d) => { const kind = (f) => d.ideas.filter(f), quick = kind((a) => !a.strict && a.kind !== "advice"), big = kind((a) => a.strict), talk = kind((a) => a.kind === "advice");
  const list = (some) => html`<input type="hidden" name="show" value="tidy">${everything(some.length)}${some.map((a) => html`<p><label><input type="checkbox" name="id" value="${a.id}"> ${a.title}</label><br><span class="soft">${a.detail}${about(d, a)}</span></p>`)}`;
  return html`<section><h2>Tidying up</h2><p>2mem looked through your documents and suggests this. Nothing has been changed. Leave what you do not want to decide now.</p>
${quick.length > 0 && html`<form method="post" action="/suggestions">${list(quick)}<button name="answer" value="yes">Do what I marked</button><button class="plain" name="answer" value="no">No, and do not ask again</button></form>`}
${big.length > 0 && html`<p>Open these to answer them:</p><ul>${big.map((a) => html`<li><a href="/approve/${a.id}">${a.title}</a><span class="soft">${about(d, a)}</span></li>`)}</ul>`}
${talk.length > 0 && html`<p>For these, tell your AI: "Go through the suggestions in my 2mem with me."</p><form method="post" action="/suggestions">${list(talk)}<button class="plain" name="answer" value="no">Take what I marked off the list</button></form>`}
<p class="soft">2mem looks ${d.often}. <a href="https://2mem.org/upkeep/" target="_blank" rel="noopener">What it looks for, and how to switch it off</a>.</p></section>`; };

/** Ends the hour in which an AI may read confidential documents. `to`: the page it is on, to come back to. */
const closeNow = (a, to = "") => html`<form method="post" action="/apps"><input type="hidden" name="id" value="${a.id}"><input type="hidden" name="to" value="${to}"><button class="plain" name="do" value="close" ${named("Close them now", a.name)}>Close them now</button></form>`;

/** Every connected AI with its switches. Also shown before "Finish" is pressed: an AI can already read and save by then. */
export const connectedAIs = (d, more) => html`<section><h2>Connected AIs</h2>${d.apps.map((a) => { const ask = a.confidential ? "Never let it ask" : "Let it ask me"; return html`<h3>${a.name}</h3><p class="soft">at ${a.host}, since ${dayOf(a.created, d)}${a.last > a.created + 86400 && html`, last used ${dayOf(a.last, d)}`}</p>
${a.agent ? agentCard(a, d) : html`<p>Confidential documents: <strong>${a.open ? `open until ${timeOfDay(a.open_until * 1000, d.zone)}` : a.confidential ? "closed, and it may ask you to open them" : "closed"}</strong></p>
${a.open && closeNow(a)}<form method="post" action="/apps"><input type="hidden" name="id" value="${a.id}"><button class="plain" name="do" value="${a.confidential ? "confidential-off" : "confidential-on"}" ${named(ask, a.name)}>${ask}</button></form>${d.ledger && becomeAgent(a)}`}
<form method="post" action="/apps"><input type="hidden" name="id" value="${a.id}"><button class="plain" name="do" value="disconnect" ${named("Disconnect", a.name)}>Disconnect</button></form><hr>`; })}
<p class="soft"><strong>Before you let an AI ask for confidential documents:</strong> what it reads is kept by that AI's company, under its own privacy rules. Google, for example, says people may read some Gemini chats.</p>${more}</section>`;

const lockUp = (d) => html`<p><strong>Already on for both? Then there is nothing to do.</strong> 2mem cannot see this setting, so it shows this to everyone.</p>
<p>Anyone who can sign in to your GitHub or Cloudflare account can read your documents. With two-step sign-in, a stolen password is not enough: they would also need your phone or your fingerprint.</p>
<ol><li><a href="${d.github}/settings/security" target="_blank" rel="noopener">Turn it on for GitHub</a>, under <strong>Two-factor authentication</strong>.</li>
<li><a href="https://dash.cloudflare.com/profile/authentication" target="_blank" rel="noopener">Turn it on for Cloudflare</a>, under <strong>Authentication</strong>. If you sign in there with GitHub, Cloudflare sends a code to your email first.</li>
<li>Each one gives you backup codes. Keep them somewhere safe, away from your phone. They let you in if you lose it.</li></ol>`;

const itWorks = (d) => html`<section data-step="won">${d.first?.path ? html`<p>Your first document has arrived: ${open(d, d.first.path, d.first.title)}. It is a file in your own private repository.</p>
<p>Now the best part. Open <strong>another</strong> new chat and ask:</p>${say("Look in my 2mem. When did I set it up?")}
<p>That chat never heard about it, and it still knows.</p>` : html`<p>You skipped the test, so no document has arrived yet. Your AI is connected. When you want to see it work, open a new chat in your AI and send this:</p>${say("Save this to my 2mem: today I set up my 2mem.")}
<p>Then open <strong>another</strong> new chat and ask it to look in your 2mem. It knows, though it never heard about it.</p>`}</section>
<section><h2>Now fill your 2mem</h2><p>It is still almost empty. The easiest start is to let your AI interview you. Send this in a new chat:</p>
${say("Search my 2mem first. Then ask me up to 10 short questions, one at a time, about what I keep having to explain to AIs: my work, my projects, my preferences, and recent decisions. At the end, suggest which documents to save, and wait for my yes.")}
<p><strong>Does an AI already know a lot about you, or are there good things in old conversations?</strong> <a href="https://2mem.org/first-day/" target="_blank" rel="noopener">Copy the prompts that bring those over</a>.</p></section>
<section><h2>Remind your AI to use it</h2><p>Paste this once into your AI's own instructions. It reads those in every new chat, so it looks in your 2mem without being asked.</p>
${say(REMINDER)}
<p><strong>In Claude:</strong> open <strong>Settings</strong>, then <strong>Your Claude</strong>, and paste it under <strong>Instructions</strong>, below anything that is already there. <a href="https://2mem.org/instructions/" target="_blank" rel="noopener">Where it goes in ChatGPT, Gemini, Grok and Claude Code</a>.</p></section>
<section><h2>What ${d.apps.length === 1 ? d.apps[0].name : "your AIs"} may do now</h2>${MAY}</section>
<section><h2>Recommended, if you have not done it yet: two-step sign-in</h2>${lockUp(d)}</section>
<section><h2>Check once: what Cloudflare can reach</h2><p>Cloudflare needs only the program, not your documents. Open <a href="${d.github}/settings/installations" target="_blank" rel="noopener">your GitHub apps</a>, press <strong>Configure</strong> next to <strong>Cloudflare Workers and Pages</strong>, and see that <strong>Only select repositories</strong> is chosen, with only your copy of the program, usually named <strong>2mem</strong>. Leave the other one, which you made in step 1 of this setup, as it is: that is how your 2mem reaches your documents.</p></section>
<section><h2>Where to change things</h2>${WHERE}</section>
${connectedAIs(d)}
${connectMore(d.origin)}
<section><h2>Finish the setup</h2><p>Your 2mem works. From now on, say "save this to my 2mem" when something is worth keeping.</p>
<p>The button below ends the setup. From then on, this same address opens your <strong>management page</strong>: your connected AIs, what waits for your yes, updates and help. Until you press it, you keep seeing this setup page.</p>
<p>We hope you enjoy 2mem! Here are <a href="https://2mem.org/first-day/" target="_blank" rel="noopener">ideas for your first day</a>, and we would love to <a href="${d.github}/${d.project}/issues" target="_blank" rel="noopener">hear what you think</a>. <span class="soft">That page is public, so leave out anything private.</span></p>
<form method="post" action="/done"><button>Finish and go to my management page</button><button class="plain" name="out" value="yes">Finish and sign out</button></form></section>`;

const TITLES = { ai: "Step 3 of 4: add it to your AI", try: "Step 4 of 4: try it", won: "Congratulations, your 2mem works!" };

/** What to do when something does not work. During the setup it is at the bottom of the page; afterwards it is a page of its own. */
const helpItems = (d) => html`<p><strong>If a search misses a document:</strong> let 2mem read all your documents again. Nothing is lost, but your AIs cannot save anything until the reading is done: about one minute for every 20 documents, and less while you keep your 2mem page open.</p><form method="post" action="/rebuild"><button class="plain">Read all documents again</button></form>
<p><strong>If 2mem cannot reach your documents,</strong> or you gave the repository another name: <a href="/?choose">choose your documents repository again</a>.</p>
<p><strong>For anything else:</strong> see the <a href="https://2mem.org/help/" target="_blank" rel="noopener">help page</a>, or <a href="${d.github}/${d.project}/issues" target="_blank" rel="noopener">ask a question or share an idea</a>. That last page is public, so leave out anything private.</p>`;
export const helpPage = (d) => page("Help", html`<section><h2>Where to find things</h2>${WHERE}</section>
<section><h2>When something does not work</h2>${helpItems(d)}</section>
<section><h2>What your AIs may do</h2>${MAY}</section>
<section><h2>Keep your accounts safe</h2>${lockUp(d)}</section>`, { nav: d.nav });

/** What needs the owner now, the most urgent first. Nothing here can wait for long, or something is wrong. */
export const alerts = (d) => html`${d.isPublic &&html`<section><h2 class="bad">Your documents repository is public</h2><p>Anyone can read <strong>${d.repo.full}</strong>. 2mem has stopped saving. Make it private: on GitHub, open Settings and find "Change repository visibility". Then press:</p><form method="post" action="/check"><button>Check again</button></form></section>`}
${d.apps.filter((a) => a.open).map((a) => html`<section><p><strong>Your confidential documents are open to ${a.name} until ${timeOfDay(a.open_until * 1000, d.zone)}.</strong></p>${closeNow(a, "/")}</section>`)}
${d.asks.length > 0 && html`<section><h2>Waiting for your answer</h2><ul>${d.asks.map((a) => html`<li><a href="/approve/${a.id}">${a.title}</a> <span class="soft">${a.name ?? "An AI that is no longer connected"}, ${dayOf(a.created, d)}. You can answer until ${localTime(new Date((a.created + 86400) * 1000).toISOString(), d.zone)}.</span></li>`)}</ul>${d.asks[0].total > d.asks.length && html`<p>And ${d.asks[0].total - d.asks.length} more, shown when these are answered.</p>`}</section>`}
${d.findings.length > 0 && html`<section><h2 class="bad">2mem found something</h2><ul>${d.findings.map((f) => html`<li>${f.text}</li>`)}</ul>
<form method="post" action="/seen">${d.findings.map((f) => html`<input type="hidden" name="key" value="${f.key}">`)}<button>I have seen this</button></form><p class="soft">Until you press this, your AIs keep reminding you. <a href="https://2mem.org/help/#when-2mem-found-something" target="_blank" rel="noopener">What to do about it</a>.</p></section>`}
${d.unsaved?.length > 0 && html`<section><h2 class="bad">Could not be saved</h2><p>Your AIs sent these while 2mem was paused, and a check refused them afterwards. Open one to see why, and to copy its text.</p><ul>${d.unsaved.map((u) => html`<li><a href="/waiting/${u.id}">${u.title}</a></li>`)}</ul></section>`}
${d.crowd && html`<section><p>Many new apps asked to connect in the last hour, so new ones have to wait. If that was not you, nothing is wrong: they cannot get in without your yes.</p></section>`}`;

/** The page during the setup. Afterwards it is the one in home.js. */
export const homePage = (d, options) => page(TITLES[d.step], html`
${alerts(d)}
${d.step === "ai" && html`<section data-step="ai">${aiSteps(d.origin)}<p><strong>Connected?</strong> Come back to <a href="/">this page</a> for the last step: a quick test. It is your own 2mem page, so bookmark it.</p>
<p><strong>Does it still say step 3?</strong> Then your AI is not connected yet. Adding 2mem and connecting it are two things: press <strong>Connect</strong> for 2mem in your AI's settings, and then <strong>Yes, connect it</strong> on the page from your own 2mem. In Claude, the button can be under the <strong>Tool permissions</strong> tab of the connector.</p></section>`}
${d.step === "try" && tryIt(d)}${d.step === "won" && itWorks(d)}
${documentsPart(d, html`<details><summary>Help and troubleshooting</summary>${helpItems(d)}</details>`)}
<section id="version">${versionPart(d)}
<form method="post" action="/sign-out"><button class="plain">Sign out</button></form></section>`, options);

/** Where the documents are, how far 2mem is with reading them, and what is wrong with some. `more`: what goes at the end. */
export const documentsPart = (d, more) => html`<section><h2>Your documents</h2><p>They live in <a href="${d.github}/${d.repo.full}" target="_blank" rel="noopener">${d.repo.full}</a>${d.isPublic ? "." : ", which is private."}</p><progress value="0" max="1" aria-label="How many of your documents are read"></progress><p id="count" class="soft" role="status" aria-live="polite">Looking for new documents.</p>
${d.stray > 0 && html`<p><strong>${d.stray === 1 ? "1 document uses an area" : `${d.stray} documents use an area`} that is no longer in your settings.</strong> Ask your AI: "Move my documents that are in an old area."</p>`}
${d.unread?.headers.length > 0 && html`<p class="bad"><strong>2mem cannot read the lines at the top of ${d.unread.headers.length === 1 ? "this document" : "these documents"}.</strong> There is a mistake in them, or they are missing. Until that is put right, 2mem treats ${d.unread.headers.length === 1 ? "it" : "them"} as confidential, so your AI does not find ${d.unread.headers.length === 1 ? "it" : "them"}. Open ${d.unread.headers.length === 1 ? "it" : "each one"} on GitHub and correct the lines between the two lines of ---:</p><ul>${d.unread.headers.map((x) => html`<li><a href="${d.github}/${d.repo.full}/blob/${d.repo.branch}/${inAddress(x.path)}" target="_blank" rel="noopener">${x.path}</a><br><span class="soft">${x.why}</span></li>`)}</ul>`}
${d.unread?.files.length > 0 && html`<details><summary>${d.unread.n === 1 ? "1 file" : `${d.unread.n} files`} 2mem does not use</summary><p>${d.unread.n === 1 ? "This text file is" : "These text files are"} in your documents repository, but not in the folder of a type, such as <strong>record</strong> or <strong>reference</strong>, so your AI cannot find ${d.unread.n === 1 ? "it" : "them"}. That is fine for a file that is not meant for your AI. <a href="https://2mem.org/everyday-use/#bringing-in-many-files-at-once" target="_blank" rel="noopener">How to bring files in</a>.</p><ul>${d.unread.files.map((path) => html`<li><a href="${d.github}/${d.repo.full}/blob/${d.repo.branch}/${inAddress(path)}" target="_blank" rel="noopener">${path}</a>${path.startsWith("original/") && html`<br><span class="soft">Originals belong in the folder <strong>_originals</strong>.</span>`}</li>`)}</ul>${d.unread.n > d.unread.files.length && html`<p>And ${d.unread.n - d.unread.files.length} more.</p>`}</details>`}
${d.aside?.length > 0 && html`<p class="bad"><strong>2mem could not read ${d.aside.length === 1 ? "this document" : "these documents"},</strong> probably because of the length. Nothing is lost, but your AI cannot use it. Split it into smaller documents on GitHub:</p><ul>${d.aside.map((path) => html`<li>${open(d, path, path)}</li>`)}</ul>`}
${more}</section>`;

/** How to get the version that is out. The page above it says which one that is. */
export const updatePart = (d) => html`<p><a href="${d.github}/${d.project}/releases" target="_blank" rel="noopener">See what changed</a>.</p><ol><li>${d.login ? html`<a href="${d.github}/${d.login}?tab=repositories&amp;q=2mem" target="_blank" rel="noopener">Open your repositories on GitHub</a>` : "Open your repositories on GitHub"}, and choose your copy of the program, usually called <strong>2mem</strong>. Not the one with your documents.</li><li>Open <strong>Actions</strong>, choose <strong>Update 2mem</strong>, and press <strong>Run workflow</strong>. Not there? <a href="https://2mem.org/update/#add-the-update-button" target="_blank" rel="noopener">Add the button once</a>. Is there a <strong>service</strong> folder at the top of your copy? Then you made it by hand: press <strong>Sync fork</strong> there instead, and do not add the button.</li><li>Wait a few minutes. Your documents are not touched.</li></ol><p class="soft"><a href="https://2mem.org/update/" target="_blank" rel="noopener">The same, step by step</a>.</p>`;
export const versionPart = (d) => html`<h2>Version ${d.version}</h2>${d.newer ? html`<p>Version <strong>${d.newer}</strong> is out.</p>${updatePart(d)}` : html`<p class="soft">You have the newest version.</p>`}
${d.upgrade && html`<details><summary>The last update</summary><p>${d.upgrade.news ?? "2mem is checking whether everything is still in place. This takes a few minutes."}</p><p class="soft">${d.upgrade.head && html`The last save before it was <code>${d.upgrade.head.slice(0, 10)}</code>. `}The update began on ${localTime(new Date(d.upgrade.at * 1000).toISOString(), d.zone)}. <a href="https://2mem.org/help/#going-back-to-the-version-before" target="_blank" rel="noopener">How to go back to the version before</a>.</p></details>`}`;

/** How to see more than the page shows. It happens in Cloudflare, so the page can only say how. */
export const MONITORING = (d) => html`<p>2mem watches itself: it counts today's allowance, compares your documents ${{ daily: "every day", weekly: "every week", monthly: "every month", off: "after an update" }[d.values.every]}, and tells you on your 2mem page and through your AI when something is wrong. There is nothing to switch on. <a href="/log">The log</a> shows what happened.</p>
<details><summary>Send measurements to a tool of your own, such as Grafana Cloud</summary><p>For people who already watch their systems in such a tool. It gets one line for each request: what kind, how long, and how it ended. Never a title, a text or a search. This is switched on in Cloudflare, not here:</p>
<ol><li>In your tool, look up its address for logs by <strong>OpenTelemetry</strong>, and the key it wants.</li>
<li>In <a href="https://dash.cloudflare.com/" target="_blank" rel="noopener">Cloudflare</a>, open <strong>Observability</strong>, then <strong>Destinations</strong>, and press <strong>Add destination</strong>. Give it a name, choose <strong>Logs</strong>, and fill in the address and the key.</li>
<li>Open <strong>Workers &amp; Pages</strong>, your 2mem, <strong>Settings</strong>, <strong>Build</strong>. Add a build variable <code>MEASUREMENTS_TO</code> with the name of your destination as its value.</li>
<li>Open the latest build there and press <strong>Retry</strong>.</li></ol><p><a href="https://2mem.org/measurements/" target="_blank" rel="noopener">More about it</a>.</p></details>`;

/** What 2mem used today of what Cloudflare gives for free. */
export const useCard = (u, open = u.saving) => html`<details${open && html` open`}><summary>Today's free allowance: ${Math.max(...u.parts.map((p) => p.share))}% used</summary>
${u.saving && html`<p><strong>2mem is saving what is left.</strong> Searching and saving go on. Learning new documents by meaning, possible links and the regular check wait for the new day.</p>`}
<ul>${u.parts.map((p) => html`<li>${p.share}% of the ${p.name}: ${p.used} of ${p.of}</li>`)}</ul>
${u.most.length > 0 && html`<p>What took the most: ${u.most.map((m) => `${m.name} ${m.share}% (${m.n} time${m.n === 1 ? "" : "s"})`).join(", ")}. ${u.usual}</p>`}
<p class="soft">The new day begins ${u.until}. This counts what your 2mem does. Other programs in the same Cloudflare account use the same allowance, and are not in it. <a href="https://2mem.org/allowance/" target="_blank" rel="noopener">More about it</a>.</p></details>`;

const own = (d) => d.types.filter((t) => !t.ledger);
/** The settings as the one text that they are, for what the form does not offer, and for who likes that better. */
export const settingsPage = (d) => page("The text of your settings", html`
<section><p>This is what is behind the <a href="/settings">settings page</a>, which is easier. Change the text below and press <strong>Save</strong>. Your AIs can read it, but only you can change it.</p>
<ul><li><strong>Areas:</strong> one on each line, with a few words about it. Add <strong>(confidential)</strong> after the name to keep the whole area out of ordinary answers.</li>
<li><strong>Regular check:</strong> a line with daily, weekly, monthly or off.</li>
<li><strong>Search priority:</strong> every type of document is normal. To move a whole type, write a line for it under <strong>## Search priority</strong>, such as <strong>- record: lower</strong>. It can be ${Object.keys(PRIORITIES).join(", ")}. For a whole area, write the word area first: <strong>- area work: excluded</strong>. What a document says itself comes first, then its area, then its type.</li>
<li><strong>Objects:</strong> to keep your tasks in 2mem, change the line under <strong>## Objects</strong> to <strong>- on</strong>. <a href="https://2mem.org/objects/" target="_blank" rel="noopener">What it does</a>. Off again: your tasks stay as they are.</li>
<li><strong>Agents:</strong> an AI that works alone may make ${LIMITS.calls} calls an hour, work on ${LIMITS.active} tasks at a time, and have ${LIMITS.suggestions} suggestions waiting. For other numbers, write under <strong>## Agents</strong> a line such as <strong>- calls an hour: ${LIMITS.calls}</strong>, <strong>- active items: ${LIMITS.active}</strong> or <strong>- open suggestions: ${LIMITS.suggestions}</strong>. <a href="https://2mem.org/agents/" target="_blank" rel="noopener">More about agents</a>.</li>
<li><strong>Upkeep:</strong> once a week 2mem looks for what could be tidied, and suggests it. For something else, write <strong>- monthly</strong> or <strong>- off</strong> under <strong>## Upkeep</strong>. <a href="https://2mem.org/upkeep/" target="_blank" rel="noopener">What it does</a>.</li></ul>
<p>Is the heading there already? Then change the line under it. Add the heading, on a line of its own, only if it is not there.</p>
${d.now && html`<p><strong>What counts now.</strong> ${d.now}</p>`}
<form method="post" action="/settings">${d.wrong && html`<div role="alert" tabindex="-1"><h2 class="bad">${d.title ?? "Not saved yet"}</h2><p class="said">${d.wrong}</p>${d.newer !== undefined && html`<p>This is the newer text from GitHub. Your own text is still in the editor below.</p><pre>${d.newer}</pre><p><strong>If you press Save now, your text replaces this newer text.</strong> To keep something of it, copy it into the editor first.</p>`}</div>`}<input type="hidden" name="version" value="${d.version}"><textarea name="text" rows="24" aria-label="Your settings" spellcheck="false">
${d.text}</textarea><button>Save</button></form> <a class="button plain" href="/settings">Back</a></section>
<section><h2>Your own document types</h2>${own(d).length ? html`<ul>${own(d).map((t) => html`<li><strong>${t.name}</strong>: ${t.about}${t.gone && html` <span class="soft">(You removed its definition, but there are still documents of this type, so the last one still counts.)</span>`}</li>`)}</ul>` : html`<p>You have none yet. A type of your own says which fields its documents have, such as a date or a price, and which steps they go through.</p>`}
<p>They are files in <a href="${d.github}/${d.repo.full}/tree/${d.repo.branch}/_meta" target="_blank" rel="noopener">_meta, in your documents on GitHub</a>. <a href="https://2mem.org/own-types/" target="_blank" rel="noopener">How to make one</a>.</p></section>`, { nav: d.nav });

/** A whole area is about to open for every connected AI, so this is asked once more. */
export const openAreasPage = (d) => page("Open this for every AI?", html`<section><p><strong>No longer confidential: ${d.opens.join(", ")}.</strong></p>
<p>Every connected AI would be able to find and read those documents, except the ones that are marked confidential themselves. Nothing has changed yet.</p>
<form method="post" action="/settings">${d.fields.map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}<button name="sure" value="yes">Yes, open ${d.opens.length === 1 ? "it" : "them"}</button> <button class="plain" name="edit" value="yes">No, go back</button></form></section>`);


/** Disconnecting ends the access at once, so it is asked once more. */
export const disconnectPage = (a, back) => page(`Disconnect ${a.name}?`, html`<section><p><strong>${a.name} loses access to your documents now.</strong> Whatever it was doing there stops.</p>
<p>Your documents are not touched. To connect it again later, add 2mem to that AI the same way as the first time. The steps and your address are under <strong>AIs</strong> on your 2mem page.</p>
<form method="post" action="/apps"><input type="hidden" name="id" value="${a.id}"><input type="hidden" name="do" value="disconnect"><button name="sure" value="yes">Yes, disconnect it</button></form> <a class="button plain" href="${back}">No, keep it</a></section>`);

export const welcomePage =() => page("2mem", html`<section><p>This is someone's private memory for their AI. If it is yours, sign in.</p><p><a class="button" href="/sign-in?to=/">Sign in with GitHub</a></p></section>`);

export const askPage = (a, app, d) => page(a.title, html`
<section><p class="soft">${app ? app.name : "An AI that is no longer connected"} ${a.state === "suggested" ? "suggests" : "asks for"} this. Nothing has changed yet.</p><pre class="all">${a.detail}</pre>${a.docs?.length > 0 && html`<p class="soft">As ${a.docs.length > 1 ? "they are" : "it is"} now: ${links(d, a.docs)}</p>`}
<form method="post" action="/approve/${a.id}" data-answer="${a.id}"><button name="answer" value="yes">Yes, do it</button><button class="plain" name="answer" value="no">No</button></form></section>`);

export const unsavedPage = (u, zone) => page(u.title, html`
<section><p class="soft">Sent by ${u.app ?? "an AI that is no longer connected"} on ${localTime(u.at, zone)}, while 2mem was paused.${u.reason && ` Its reason: ${u.reason}`}</p>
<p><strong>Not saved, because:</strong></p><pre>${u.why}</pre>
<p>Still needed? Copy the text, give it to your AI, and tell it what to change.</p><button class="plain" data-copy="${u.text}">Copy the text</button><pre>${u.text}</pre>
<form method="post" action="/waiting/${u.id}"><button class="plain">Throw it away</button></form><p><a href="/">Back to your 2mem page</a></p></section>`);

/** It can be the only copy, so this is asked once more. */
export const throwAwayPage = (u) => page("Throw it away?", html`<section><p><strong>${u.title}</strong></p><p>This text was never saved, and this can be the only copy. It cannot be brought back.</p>
<form method="post" action="/waiting/${u.id}"><button name="sure" value="yes">Yes, throw it away</button></form> <a class="button plain" href="/waiting/${u.id}">No, keep it</a></section>`);

const DONE = { done: "Done", accepted: "Accepted, not saved yet", declined: "Not changed", failed: "Not changed", gone: "No longer open", working: "One moment" };
// A change that went wrong stays on the screen. Everything else closes by itself, unless its text says how to undo it:
// a countdown would take that away. The words about going back to the AI come with the close button (added by the
// script), which only exists when nothing else was open in the tab. The link back is always there.
export const answeredPage = (r) => page(DONE[r.state] ?? "2mem", html`<section><pre>${noTools(r.text ?? "") || (r.text ? "Your AI knows more about it." : "This is being handled. Look again in a moment.")}</pre>
<p data-close="${(r.state === "done" || r.state === "declined") && !/restore/i.test(r.text ?? "") ? 8 : 0}"></p>
<p><a href="/">Back to your 2mem page</a></p></section>`);

/** After a yes to opening confidential documents: how it is now, also when the link is opened again later. `app` is the row of that AI, if it is still there. */
export const openedPage = (app, open, zone) => page(open ? `Open to ${app.name} until ${timeOfDay(app.open_until * 1000, zone)}` : "Closed again", html`<section>${open ? html`<p>${app.name} can read your confidential documents until then. After that they are closed again by themselves.</p>${closeNow(app)}`
  : html`<p>Your confidential documents are closed${app && ` to ${app.name}`} again.${app?.confidential && " When it needs them, it asks you once more."}</p>`}
<p data-close="0"></p><p><a href="/">Back to your 2mem page</a></p></section>`);

const answerForm = (handle) => (inside) => html`<form method="post"><input type="hidden" name="handle" value="${handle}">${inside}</form>`;
const ORDINAL = ["", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
const askAgain =(c, known, form) => html`<p><strong>${c.clientName} is connected already.</strong> Is this the same account as before, for example after signing out or on another computer?</p>
${form(known.map((a) => html`<button name="decision" value="same:${a.id}">Yes, the same: ${a.name}</button>`))}
<p>Or is it another account, such as one for work? Give it a name of its own:</p>
${form(html`<input name="label" aria-label="Name for this account" value="${c.clientName} (${ORDINAL[known.length] ?? `number ${known.length + 1}`} account)" maxlength="60" required><button class="plain" name="decision" value="another">It is another account</button>`)}<hr>`;

export const consentPage = (c, handle, headers, redirect, known = []) => page(`Let ${c.clientName} use your documents?`, html`
<section><p>${c.clientDomain ? html`This app is published by <strong>${c.clientDomain}</strong>.` : html`This app chose its own name, so check the next line.`}</p>
<p>It will be reached at <strong>${c.redirectHost}</strong>.</p>
${c.redirectIsLoopback && html`<p class="bad"><strong>That is an app on this computer.</strong> Continue only if you started this yourself a moment ago.</p>`}
<p>It will be able to search, read, create and change your documents. Deleting, large cuts and locked documents always need your yes. It can never change your settings. Confidential documents stay closed.</p>
${known.length > 0 && askAgain(c, known, answerForm(handle))}
${answerForm(handle)(html`${!known.length && html`<button name="decision" value="approve">Yes, connect it</button>`}<button class="plain" name="decision" value="deny">${known.length ? "Do not connect it" : "No"}</button>`)}</section>`, { headers, formTo: [redirect] });
