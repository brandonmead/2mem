// This code is the same for everyone, so it must never point at one person's notes or computer.
// Every address it names has to be on the short list below. Adding one is a decision to review.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

const HOSTS = new Set([
  "api.github.com", "github.com", "raw.githubusercontent.com", // the owner's notes, and new versions of 2mem
  "deploy.workers.cloudflare.com", "dash.cloudflare.com", "developers.cloudflare.com", // setting up
  "claude.ai", "claude.com", "gemini.google.com", "chatgpt.com", "grok.com", // adding 2mem to an AI
  "support.claude.com", "support.google.com", "help.openai.com", "docs.grok.com", // their own pages about permissions
  "2mem.org", "secondmemory.org", // the project's own pages
  "registry.npmjs.org", "opencollective.com", // written by npm into package-lock.json
  "json.schemastore.org", "www.w3.org", "www.apache.org", "localhost", "127.0.0.1",
]);
// On github.com only these owners may be named. brandonmead/2mem is this project itself; any other
// repository of the same owner is refused. OWNER stands for the reader's own account.
const GITHUB = /^(?:brandonmead\/2mem|OWNER|owner|settings|apps|login|signup|new|notifications|sponsors|actions|cloudflare|organizations)(?:[/?#.]|$)/;
const EXAMPLE = /(?:^|\.)(?:example\.(?:com|org)|example|test|invalid|localhost)$/;

export function findings(path, text) {
  const out = [];
  const lock = path.endsWith("package-lock.json");
  for (const m of text.matchAll(/https?:\/\/([^\s/"'`<>()\\\]$?#]+)(\/[^\s"'`<>()\\\]]*)?/g)) {
    const host = m[1].toLowerCase().replace(/:\d+$/, "").replace(/[.,;:]+$/, "");
    if (lock || EXAMPLE.test(host)) continue;
    if (!HOSTS.has(host)) out.push(`address ${m[0]}`);
    else if (host === "github.com" && m[2]?.length > 1 && !/^\/[$:]/.test(m[2]) && !GITHUB.test(m[2].slice(1))) out.push(`repository ${m[0]}`);
  }
  if (/(?<![\w.~-])\/(?:Users|home)\/[^\s/]|[A-Za-z]:\\{1,2}Users\b/.test(text)) out.push("a path into someone's home folder");
  if (!lock) {
    for (const m of text.matchAll(/(?<![\w.%+-])[\w.%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})\b/g)) {
      if (!EXAMPLE.test(m[1].toLowerCase()) && m[1] !== "users.noreply.github.com") out.push(`email address ${m[0]}`);
    }
  }
  return out;
}

test("nothing in the code points at anyone's documents, computer or inbox", () => {
  const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: ROOT, encoding: "utf8" }).split("\0").filter(Boolean);
  assert.ok(files.length > 5);
  const bad = [];
  for (const path of new Set(files)) {
    let info;
    try { info = lstatSync(join(ROOT, path)); } catch { continue; } // deleted but not committed yet
    if (info.isSymbolicLink()) { bad.push(`${path}: is a link to another place`); continue; }
    if (path === ".gitmodules") bad.push(`${path}: pulls in another repository`);
    if (path === "service/test/boundary.test.js") continue;
    const bytes = readFileSync(join(ROOT, path));
    if (!bytes.includes(0)) bad.push(...findings(path, bytes.toString("utf8")).map((f) => `${path}: ${f}`));
  }
  assert.deepEqual(bad, []);
});

test("the boundary check catches what it should", () => {
  for (const s of ["https://github.com/someone/notes", "https://github.com/brandonmead/2mem-other", "see https://n8n.someone.net/mcp", "/Users/sam/notes", "C:\\Users\\sam", "sam@gmail.com"]) {
    assert.equal(findings("x.md", s).length, 1, s);
  }
  for (const s of ["https://github.com/brandonmead/2mem/issues", "https://github.com/OWNER/notes", "https://my.example.com/mcp", "sam@example.com", "https://github.com/settings/apps"]) {
    assert.deepEqual(findings("x.md", s), [], s);
  }
});
