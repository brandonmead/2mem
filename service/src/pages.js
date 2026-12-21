// The pages the owner sees. Everything put into a page is escaped unless it was made here.
import { localDay, localTime } from "./time.js";

class Html extends String {}
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const put = (v) => (Array.isArray(v) ? v.map(put).join("") : v instanceof Html ? v.toString() : v === null || v === undefined || v === false ? "" : esc(v));
export const html = (parts, ...values) => new Html(parts.reduce((out, p, i) => out + put(values[i - 1]) + p));

const STYLE = `:root{color-scheme:light dark;--ink:#1d2430;--soft:#5b6575;--line:#d9dee6;--back:#f6f7f9;--card:#fff;--go:#1a5fb4;--bad:#b3261e}
@media(prefers-color-scheme:dark){:root{--ink:#e8ebf0;--soft:#a3adbd;--line:#343c49;--back:#14181f;--card:#1d232c;--go:#7db1f2;--bad:#f2a19b}}
*{box-sizing:border-box}body{margin:0;background:var(--back);color:var(--ink);font:17px/1.55 system-ui,sans-serif}
main{max-width:42rem;margin:0 auto;padding:1.5rem 1rem 4rem}h1{font-size:1.6rem;line-height:1.25;margin:.5rem 0 1rem}h2{font-size:1.15rem;margin:0 0 .5rem}
section{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:1.1rem 1.2rem;margin:1rem 0}
p{margin:.5rem 0}.soft{color:var(--soft);font-size:.93rem}.bad{color:var(--bad)}a{color:var(--go)}ol,ul{padding-left:1.3rem;margin:.5rem 0}li{margin:.35rem 0}
button,.button{display:inline-block;font:inherit;font-weight:600;padding:.6rem 1.1rem;border-radius:8px;border:1px solid var(--go);background:var(--go);color:var(--card);cursor:pointer;text-decoration:none;margin:.3rem .4rem .3rem 0}
.plain{background:transparent;color:var(--go)}button:focus-visible,a:focus-visible,summary:focus-visible{outline:3px solid var(--go);outline-offset:2px}
form{display:inline}input{font:inherit;padding:.5rem .7rem;border:1px solid var(--line);border-radius:8px;background:var(--back);color:var(--ink);max-width:100%;margin:.3rem .4rem .3rem 0}code,pre{font:.92rem/1.5 ui-monospace,Menlo,Consolas,monospace}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:var(--back);border:1px solid var(--line);border-radius:8px;padding:.8rem;max-height:24rem;overflow:auto}
.address{display:block;overflow-wrap:anywhere;background:var(--back);border:1px solid var(--line);border-radius:8px;padding:.6rem .8rem;margin:.5rem 0;white-space:pre-wrap}
details{margin:.5rem 0}summary{cursor:pointer;font-weight:600}hr{border:0;border-top:1px solid var(--line);margin:1rem 0}progress{width:100%}`;

// The only script: copy buttons, reading the notes in steps while the page is open, saying which time zone
// the owner is in, moving on during setup when the owner comes back from their AI, and closing the page after
// an answer. Browsers let a page close itself only when nothing else was open in that tab, so the answer is sent
// without opening another page.
// When Cloudflare stops 2mem for using too much computing time, asking again quickly keeps it stopped, also for the
// owner's AIs. So the reading takes its time, waits longer after every failure, and then leaves it to the background.
const SCRIPT = `const ask=async()=>{const r=await fetch("/progress",{method:"POST",body:new URLSearchParams({zone:Intl.DateTimeFormat().resolvedOptions().timeZone||""})});return r.status===401?{out:1}:r.ok?r.json():{busy:1}};
for(const b of document.querySelectorAll("[data-copy]"))b.onclick=async()=>{await navigator.clipboard.writeText(b.dataset.copy);const t=b.textContent;b.textContent="Copied";setTimeout(()=>b.textContent=t,1500)};
const p=document.querySelector("progress");if(p)(async()=>{const t=document.getElementById("count");const wait=s=>new Promise(f=>setTimeout(f,s*1000));for(let bad=0;;){let r;try{r=await ask()}catch{r={error:"2mem cannot be reached. Is this computer online?"}}
if(r.out){t.textContent="Your sign-in has ended. Reload this page to sign in again.";return}
if(r.busy||r.error){const why=(r.error||"2mem does not answer. Most likely Cloudflare paused it, because it used more computing time than the free plan allows.")+" Nothing is lost. ";
if(++bad>4){t.textContent=why+"2mem goes on by itself in the background. Close this page, and look again in an hour.";return}
const m=2**(bad-1);t.textContent=why+"Trying again in "+m+(m>1?" minutes.":" minute.");await wait(60*m);continue}bad=0;p.max=r.total||1;p.value=r.total?r.done:1;t.textContent=r.left?r.done+" of "+r.total+" documents read. This goes on by itself, also when you close this page.":(r.total?"All "+r.total+" documents are ready."+(r.learning?" Search by meaning is still learning "+r.learning+", by itself.":""):r.step==="ai"?"Your documents repository is connected, and still empty. Next: connect your AI, as described above.":"Ready for your first document.");if(!r.left)return;await wait(5)}})();
const g=document.querySelector("[data-step]");if(g){const look=async()=>{if(document.hidden)return;try{const r=await ask();if(r.step&&r.step!==g.dataset.step)location.replace("/")}catch{}};addEventListener("focus",look);document.addEventListener("visibilitychange",look)}
const f=document.querySelector("[data-answer]");if(f)f.onsubmit=async(e)=>{e.preventDefault();for(const b of f.querySelectorAll("button"))b.disabled=true;try{await fetch(f.action,{method:"POST",body:new URLSearchParams({answer:e.submitter.value})})}catch{}location.replace(f.action)};
const c=document.querySelector("[data-close]");if(c&&history.length<2){const b=document.createElement("button"),n=document.createElement("span");b.textContent="Close this page";b.onclick=()=>close();n.className="soft";c.replaceChildren(b,n);
let s=+c.dataset.close;const tick=()=>{n.textContent="It closes by itself in "+s+" seconds, and you are back where you were.";if(!s--)return close();setTimeout(tick,1000)};if(s)tick()}`;

export function page(title, body, { status = 200, headers = new Headers(), formTo = [] } = {}) {
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
  headers = new Headers(headers);
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  // Not "no-referrer": browsers would then hide where a form came from, and the check for that would fail.
  headers.set("Referrer-Policy", "strict-origin");
  headers.set("Content-Security-Policy", `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; form-action ${["'self'", ...formTo].join(" ")}; frame-ancestors 'none'; base-uri 'none'`);
  headers.set("X-Frame-Options", "DENY");
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)} · 2mem</title><style nonce="${nonce}">${STYLE}</style></head><body><main><h1>${esc(title)}</h1>${body}</main><script nonce="${nonce}">${SCRIPT}</script></body></html>`, { status, headers });
}

export const message = (title, text, options = {}) => page(title, html`<section><p>${text}</p>${options.again && html`<p><a class="button" href="${options.again}">Try again</a></p>`}<p><a href="/">Back to your 2mem page</a></p></section>`, options);

export const connectPage = ({ github, manifest, state }, options) => page("Set up your 2mem", html`
<section><p><strong>This is your own 2mem page. Bookmark it now.</strong> The whole setup happens here, and later you change your settings here. If you lose your place, open your bookmark: it remembers where you stopped.</p></section>
<section><h2>Step 1 of 4: connect it to your GitHub</h2>
<p><strong>First check whose GitHub account is signed in.</strong> <a href="${github}/settings/profile" target="_blank" rel="noopener">Open your GitHub profile</a>. It must be your own account, the one with your documents, because this 2mem will belong to it. Is it someone else's? Sign out there, and sign in to your own.</p>
<p>Then press the button. GitHub will show a form that is already filled in. Press its green button. The name is only for you, so any name will do. If GitHub says it is taken, add your own name to it.</p>
<p class="soft">This creates a private connection that belongs to you. It can only reach the documents repository you choose in step 2. GitHub may ask for your password again, or send a code to the email address of that GitHub account.</p>
<form method="post" action="${github}/settings/apps/new?state=${state}"><input type="hidden" name="manifest" value="${JSON.stringify(manifest)}"><button>Connect my GitHub</button></form></section>`, { ...options, formTo: [github] });

export const choosePage = ({ github, install, bare, problem }) => page("Set up your 2mem", html`
<section><h2>Step 2 of 4: choose where your documents live</h2>
${problem && html`<p class="bad"><strong>${problem}</strong></p>`}
<p>Your documents are kept in a private repository, which is a folder on GitHub that only you can open.</p>
<p><strong>You have two repositories, and this step is about your documents.</strong> The other one, usually named <strong>2mem</strong>, is the program that Cloudflare made. Do not choose that one here.</p>
<ol><li><strong>If you have not made one yet:</strong> press this button. It opens GitHub in a new tab, with the name and "Private" already filled in. You may change the name, but do not call it 2mem. If GitHub asks for a hash algorithm, choose <strong>SHA-1</strong>. Press <strong>Create repository</strong>. GitHub then stays on an almost empty page: close that tab, and you are back here.<br>
<a class="button plain" target="_blank" rel="noopener" href="${github}/new?name=my-docs&visibility=private&description=The%20documents%20my%20AI%20remembers">Create my documents repository</a></li>
<li><strong>Then</strong> press this button. GitHub starts with <strong>All repositories</strong> chosen. <strong>Change it to Only select repositories</strong>, open <strong>Select repositories</strong>, pick your documents repository and nothing else, and press the green button. 2mem refuses access to more than one. GitHub then brings you back here.<br>
<a class="button" href="${install}">Choose my documents repository</a></li></ol>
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

const aiSteps = (origin) => {
  const address = `${origin}/mcp`;
  const claude = `https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=2mem&connectorUrl=${encodeURIComponent(address)}`;
  return html`<p>This is your 2mem address. It is safe to paste into an AI: nobody can use it without your yes.</p>
<code class="address">${address}</code><button class="plain" data-copy="${address}">Copy address</button>
<details open><summary>Claude</summary><ol><li><a href="${claude}" target="_blank" rel="noopener">Open Claude with the form filled in</a>. Press <strong>Add</strong>.</li><li>Press <strong>Connect</strong>. A page from your own 2mem asks for your yes.<br><strong>No Connect button?</strong> Open <a href="https://claude.ai/customize/connectors" target="_blank" rel="noopener">your connectors</a>, choose your 2mem, and look under the <strong>Tool permissions</strong> tab.</li><li>It then works in Claude on your phone too.</li></ol><p class="soft"><strong>A Team or Enterprise account?</strong> An owner or admin adds it once, under <strong>Organization settings</strong>, <strong>Connectors</strong>. Give it your name, such as "2mem Sam", because everyone in the account sees it in their list. Only you can connect to it: open it in <a href="https://claude.ai/customize/connectors" target="_blank" rel="noopener">your own connectors</a>, press <strong>Connect</strong>, which can be under the <strong>Tool permissions</strong> tab, and say yes on the page from your own 2mem.</p></details>
<details><summary>Gemini</summary><ol><li>On a computer, open <a href="https://gemini.google.com" target="_blank" rel="noopener">Gemini</a>, then <strong>Settings</strong> and <strong>Connected Apps</strong>.</li><li>Add a custom app and paste the address above.</li><li>Say yes on the page from your own 2mem.</li></ol><p class="soft">Google says people may read some Gemini chats to improve it, so keep confidential matters out of Gemini.</p></details>
<details><summary>ChatGPT</summary><p class="soft">Built to OpenAI's instructions, not tried out yet.</p><ol><li>On a computer, open <a href="https://chatgpt.com/plugins" target="_blank" rel="noopener">Plugins in ChatGPT</a>, press <strong>+</strong> and choose <strong>Add custom MCP server</strong>.</li><li>Name it 2mem, paste the address above, and choose <strong>OAuth</strong>.</li><li>Press <strong>Create as a plugin</strong> and install it. Say yes on the page from your own 2mem.</li></ol></details>
<details><summary>Grok</summary><p class="soft">Built to Grok's instructions, not tried out yet.</p><ol><li>Open <a href="https://grok.com/connectors" target="_blank" rel="noopener">Connectors in Grok</a>, choose <strong>New Connector</strong>, then <strong>Custom</strong>.</li><li>Paste the address above.</li><li>Say yes on the page from your own 2mem.</li></ol></details>
<details><summary>Another AI</summary><p>Look in its settings for a custom connector, app or MCP server, and paste the address.</p></details>
<p><strong>Another account of the same AI,</strong> such as one for work? Add 2mem there the same way, with the same address. Your 2mem asks whether it is the same account or another one, and keeps them apart.</p>
<p class="soft">What an AI reads becomes part of that conversation, under that company's own privacy rules.</p>`;
};

const say = (text) => html`<code class="address">${text}</code><button class="plain" data-copy="${text}">Copy</button>`;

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
<p><a class="button" href="/">Check now</a> <form method="post" action="/done"><button class="plain">Skip this</button></form></p>
<details><summary>The document does not arrive</summary><ul><li>In the chat, open the list of tools or connectors, often behind a <strong>+</strong>, and switch 2mem on. Then send the sentence again.</li>
<li>Your AI says it will remember, but nothing arrives here? Then it used its own memory. Tell it: "Use the 2mem tool."</li></ul></details></section>`;

const MAY = html`<ul><li><strong>Without asking you here:</strong> find, read, create and update documents. Your AI's own app may still ask you first.</li>
<li><strong>Only after your yes on this page:</strong> delete a document, remove a large part of one, change or unlock a locked document, change your settings, and open confidential documents.</li></ul>
<p><strong>Confidential or locked?</strong> Confidential decides who sees a document. Locked decides whether it can be changed. A document can be both. Just tell your AI "lock this document" or "make this document confidential".</p>
<p>Your AI's app has its own switches too, so you can be stricter, or be asked less often. <a href="https://2mem.org/permissions/" target="_blank" rel="noopener">See how to change them in Claude, Gemini, ChatGPT and Grok</a>.</p>
<p><strong>Is your AI also connected to GitHub itself?</strong> Then <a href="https://2mem.org/permissions/#if-your-ai-is-also-connected-to-github" target="_blank" rel="noopener">leave your documents out of that connection</a>. It would go around every check here.</p>`;

/** Where each setting lives, because people look for them in the wrong place. */
const WHERE = html`<ul><li><strong>Confidential documents, for each AI:</strong> on this page, under <strong>Connected AIs</strong>, press <strong>Let it ask me</strong> or <strong>Never let it ask</strong>. Sign in with GitHub to see it.</li>
<li><strong>Lock or unlock a document:</strong> ask your AI, for example "lock my budget document". Unlocking, or changing a locked document, waits for your yes on this page, under <strong>Waiting for your answer</strong>.</li>
<li><strong>Your areas, and which are confidential:</strong> ask your AI to change your settings. That waits for your yes here too.</li>
<li><strong>Disconnect an AI:</strong> on this page, under <strong>Connected AIs</strong>.</li>
<li><strong>Whether your AI's app asks before using 2mem:</strong> in that app's own settings. <a href="https://2mem.org/permissions/" target="_blank" rel="noopener">How, for each AI</a>.</li>
<li><strong>Your AI does not look in 2mem by itself?</strong> Add a short text to its own instructions. <a href="https://2mem.org/instructions/" target="_blank" rel="noopener">The text, and where it goes</a>.</li>
<li><strong>Update 2mem:</strong> on this page, under <strong>Version</strong>.</li></ul>`;

/** The address to give another AI, or the same AI in another account. Easy to find, because the page's own address is the one people know. */
const connectMore = (origin) => html`<section><h2>Connect another AI or another account</h2><p>Use this address, ending in <strong>/mcp</strong>:</p>
<code class="address">${origin}/mcp</code><button class="plain" data-copy="${origin}/mcp">Copy address</button>
<details><summary>How, step by step</summary>${aiSteps(origin)}</details></section>`;

/** Every connected AI with its switches. Also shown before "Finish" is pressed: an AI can already read and save by then. */
const connectedAIs = (d, more) => html`<section><h2>Connected AIs</h2>${d.apps.map((a) => html`<p><strong>${a.name}</strong> <span class="soft">at ${a.host}, since ${localDay(new Date(a.created * 1000).toISOString(), d.zone)}</span></p>
<p>Confidential documents: <strong>${a.open ? "open now, for up to an hour" : a.confidential ? "closed, and it may ask you to open them" : "closed"}</strong></p>
<form method="post" action="/apps"><input type="hidden" name="id" value="${a.id}">${a.open && html`<button class="plain" name="do" value="close">Close them now</button>`}<button class="plain" name="do" value="${a.confidential ? "confidential-off" : "confidential-on"}">${a.confidential ? "Never let it ask" : "Let it ask me"}</button></form>
<form method="post" action="/apps"><input type="hidden" name="id" value="${a.id}"><button class="plain" name="do" value="disconnect">Disconnect</button></form><hr>`)}
<p class="soft"><strong>Before you let an AI ask for confidential documents:</strong> what it reads is kept by that AI's company, under its own privacy rules. Google, for example, says people may read some Gemini chats.</p>${more}</section>`;

const lockUp = (d) => html`<p><strong>Already on for both? Then there is nothing to do.</strong> 2mem cannot see this setting, so it shows this to everyone.</p>
<p>Anyone who can sign in to your GitHub or Cloudflare account can read your documents. With two-step sign-in, a stolen password is not enough: they would also need your phone or your fingerprint.</p>
<ol><li><a href="${d.github}/settings/security" target="_blank" rel="noopener">Turn it on for GitHub</a>, under <strong>Two-factor authentication</strong>.</li>
<li><a href="https://dash.cloudflare.com/profile/authentication" target="_blank" rel="noopener">Turn it on for Cloudflare</a>, under <strong>Authentication</strong>. If you sign in there with GitHub, Cloudflare sends a code to your email first.</li>
<li>Each one gives you backup codes. Keep them somewhere safe, away from your phone. They let you in if you lose it.</li></ol>`;

const itWorks = (d) => html`<section data-step="won"><p>Your first document has arrived: <a href="${d.github}/${d.repo.full}/blob/${d.repo.branch}/${d.first.path}" target="_blank" rel="noopener">${d.first.title}</a>. It is a file in your own private repository.</p>
<p>Now the best part. Open <strong>another</strong> new chat and ask:</p>${say("Look in my 2mem. When did I set it up?")}
<p>That chat never heard about it, and it still knows.</p></section>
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

export const homePage = (d) => page(TITLES[d.step] ?? "Manage your 2mem", html`
${d.isPublic && html`<section><h2 class="bad">Your documents repository is public</h2><p>Anyone can read <strong>${d.repo.full}</strong>. 2mem has stopped saving. Make it private: on GitHub, open Settings and find "Change repository visibility". Then press:</p><form method="post" action="/check"><button>Check again</button></form></section>`}
${d.findings.length > 0 && html`<section><h2 class="bad">2mem found something</h2><ul>${d.findings.map((f) => html`<li>${f.text}</li>`)}</ul>
<form method="post" action="/seen">${d.findings.map((f) => html`<input type="hidden" name="key" value="${f.key}">`)}<button>I have seen this</button></form><p class="soft">Until you press this, your AIs keep reminding you. <a href="https://2mem.org/help/#when-2mem-found-something" target="_blank" rel="noopener">What to do about it</a>.</p></section>`}
${d.asks.length > 0 && html`<section><h2>Waiting for your answer</h2><ul>${d.asks.map((a) => html`<li><a href="/approve/${a.id}">${a.title}</a></li>`)}</ul></section>`}
${d.unsaved?.length > 0 && html`<section><h2 class="bad">Could not be saved</h2><p>Your AIs sent these while 2mem was paused, and a check refused them afterwards. Open one to see why, and to copy its text.</p><ul>${d.unsaved.map((u) => html`<li><a href="/waiting/${u.id}">${u.title}</a></li>`)}</ul></section>`}
${d.step === "ai" && html`<section data-step="ai">${aiSteps(d.origin)}<p><strong>Connected?</strong> Come back to <a href="/">this page</a> for the last step: a quick test. It is your own 2mem page, so bookmark it.</p>
<p><strong>Does it still say step 3?</strong> Then your AI is not connected yet. Adding 2mem and connecting it are two things: press <strong>Connect</strong> for 2mem in your AI's settings, and then <strong>Yes, connect it</strong> on the page from your own 2mem. In Claude, the button can be under the <strong>Tool permissions</strong> tab of the connector.</p></section>`}
${d.step === "try" && tryIt(d)}${d.step === "won" && itWorks(d)}
${d.step === "home" && html`${connectedAIs(d, html`<details><summary>What they may do</summary>${MAY}</details><details><summary>Where to change things</summary>${WHERE}</details>`)}${connectMore(d.origin)}`}
<section><h2>Your documents</h2><p>They live in <a href="${d.github}/${d.repo.full}" target="_blank" rel="noopener">${d.repo.full}</a>${d.isPublic ? "." : ", which is private."}</p><progress value="0" max="1"></progress><p id="count" class="soft">Looking for new documents.</p>
${d.stray > 0 && html`<p><strong>${d.stray === 1 ? "1 document uses an area" : `${d.stray} documents use an area`} that is no longer in your settings.</strong> Ask your AI: "Move my documents that are in an old area."</p>`}
${d.aside?.length > 0 && html`<p class="bad"><strong>2mem could not read ${d.aside.length === 1 ? "this document" : "these documents"},</strong> probably because of the length. Nothing is lost, but your AI cannot use it. Split it into smaller documents on GitHub:</p><ul>${d.aside.map((path) => html`<li><a href="${d.github}/${d.repo.full}/blob/${d.repo.branch}/${path}" target="_blank" rel="noopener">${path}</a></li>`)}</ul>`}
${d.links?.total > 0 && html`<details><summary>Possible links (${d.links.total})</summary><p>2mem found these, and nobody has made the link yet. To make some, ask your AI: "Go through the possible links in my 2mem, and add the ones that belong." The others can go:</p>${d.links.rows.map((l) => html`<form method="post" action="/no-link"><p>${l.a} ${l.why} ${l.b} <input type="hidden" name="src" value="${l.src}"><input type="hidden" name="dst" value="${l.dst}"><button class="plain">Not needed</button></p></form>`)}${d.links.total > d.links.rows.length && html`<p class="soft">The first ${d.links.rows.length} are shown.</p>`}</details>`}
<details><summary>Help and troubleshooting</summary><p><strong>If a search misses a document:</strong> let 2mem read all your documents again. It is safe at any time, and nothing is lost.</p><form method="post" action="/rebuild"><button class="plain">Read all documents again</button></form>
<p><strong>If 2mem cannot reach your documents,</strong> or you gave the repository another name: <a href="/?choose">choose your documents repository again</a>.</p>
<p><strong>For anything else:</strong> see the <a href="https://2mem.org/help/" target="_blank" rel="noopener">help page</a>, or <a href="${d.github}/${d.project}/issues" target="_blank" rel="noopener">ask a question or share an idea</a>. That last page is public, so leave out anything private.</p></details></section>
<section><h2>Version ${d.version}</h2>${d.step === "home" && html`<details><summary>Keep your accounts safe</summary>${lockUp(d)}</details>`}${d.newer ? html`<p>Version <strong>${d.newer}</strong> is out. <a href="${d.github}/${d.project}/releases" target="_blank" rel="noopener">See what changed</a>.</p><ol><li>${d.login ? html`<a href="${d.github}/${d.login}?tab=repositories&amp;q=2mem" target="_blank" rel="noopener">Open your repositories on GitHub</a>` : "Open your repositories on GitHub"}, and choose your copy of the program, usually called <strong>2mem</strong>. Not the one with your documents.</li><li>Open <strong>Actions</strong>, choose <strong>Update 2mem</strong>, and press <strong>Run workflow</strong>.</li><li>Wait a few minutes. Your documents are not touched.</li></ol><p class="soft"><a href="https://2mem.org/update/" target="_blank" rel="noopener">The same, step by step</a>.</p>` : html`<p class="soft">You have the newest version.</p>`}
${d.step === "home" && html`<details><summary>The regular check</summary><p>${d.every === "off" ? "Switched off. After an update 2mem still checks once." : `2mem compares all your documents ${d.every}, and tells you only when something is wrong.`}${d.checked?.checked && ` Last time, ${localTime(new Date(d.checked.checked * 1000).toISOString(), d.zone)}: ${d.checked.text}`}</p><p class="soft">To change how often, ask your AI: "Set the regular check in my 2mem settings to weekly." <a href="https://2mem.org/regular-check/" target="_blank" rel="noopener">More about it</a>.</p></details>`}
${d.upgrade && html`<details><summary>The last update</summary><p>${d.upgrade.news ?? "2mem is checking whether everything is still in place. This takes a few minutes."}</p><p class="soft">${d.upgrade.head && html`The last save before it was <code>${d.upgrade.head.slice(0, 10)}</code>. `}The update began on ${localTime(new Date(d.upgrade.at * 1000).toISOString(), d.zone)}. <a href="https://2mem.org/help/#going-back-to-the-version-before" target="_blank" rel="noopener">How to go back to the version before</a>.</p></details>`}
<form method="post" action="/sign-out"><button class="plain">Sign out</button></form></section>`);

export const welcomePage = () => page("2mem", html`<section><p>This is someone's private memory for their AI. If it is yours, sign in.</p><p><a class="button" href="/sign-in?to=/">Sign in with GitHub</a></p></section>`);

export const askPage = (a, app) => page(a.title, html`
<section><p class="soft">${app ? app.name : "An AI that is no longer connected"} asks for this. Nothing has changed yet.</p><pre>${a.detail}</pre>
<form method="post" action="/approve/${a.id}" data-answer="${a.id}"><button name="answer" value="yes">Yes, do it</button><button class="plain" name="answer" value="no">No</button></form></section>`);

export const unsavedPage = (u, zone) => page(u.title, html`
<section><p class="soft">Sent by ${u.app ?? "an AI that is no longer connected"} on ${localTime(u.at, zone)}, while 2mem was paused.${u.reason && ` Its reason: ${u.reason}`}</p>
<p><strong>Not saved, because:</strong></p><pre>${u.why}</pre>
<p>Still needed? Copy the text, give it to your AI, and tell it what to change.</p><button class="plain" data-copy="${u.text}">Copy the text</button><pre>${u.text}</pre>
<form method="post" action="/waiting/${u.id}"><button class="plain">Throw it away</button></form><p><a href="/">Back to your 2mem page</a></p></section>`);

const DONE = { done: "Done", declined: "Not changed", failed: "Not changed", gone: "No longer open", working: "One moment" };
// A change that went wrong stays on the screen. Everything else closes by itself.
export const answeredPage = (r) => page(DONE[r.state] ?? "2mem", html`<section><pre>${r.text || "This is being handled. Look again in a moment."}</pre>
<p data-close="${r.state === "done" || r.state === "declined" ? 8 : 0}">You can close this page and go back to your AI.</p></section>`);

const answerForm = (handle) => (inside) => html`<form method="post"><input type="hidden" name="handle" value="${handle}">${inside}</form>`;
const askAgain = (c, known, form) => html`<p><strong>${c.clientName} is connected already.</strong> Is this the same account as before, for example after signing out or on another computer?</p>
${form(known.map((a) => html`<button name="decision" value="same:${a.id}">Yes, the same: ${a.name}</button>`))}
<p>Or is it another account, such as one for work? Give it a name of its own:</p>
${form(html`<input name="label" aria-label="Name for this account" value="${c.clientName} ${known.length + 1}" maxlength="60"><button class="plain" name="decision" value="another">It is another account</button>`)}<hr>`;

export const consentPage = (c, handle, headers, redirect, known = []) => page(`Let ${c.clientName} use your documents?`, html`
<section><p>${c.clientDomain ? html`This app is published by <strong>${c.clientDomain}</strong>.` : html`This app chose its own name, so check the next line.`}</p>
<p>It will be reached at <strong>${c.redirectHost}</strong>.</p>
${c.redirectIsLoopback && html`<p class="bad"><strong>That is an app on this computer.</strong> Continue only if you started this yourself a moment ago.</p>`}
<p>It will be able to search, read, create and change your documents. Deleting, large cuts, locked documents and settings always need your yes. Confidential documents stay closed.</p>
${known.length > 0 && askAgain(c, known, answerForm(handle))}
${answerForm(handle)(html`${!known.length && html`<button name="decision" value="approve">Yes, connect it</button>`}<button class="plain" name="decision" value="deny">${known.length ? "Do not connect it" : "No"}</button>`)}</section>`, { headers, formTo: [redirect] });
