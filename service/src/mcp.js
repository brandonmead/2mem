// The connection an AI uses (MCP over HTTP). Two generations are in use: the older one opens with
// "initialize", the newer one (2026-07-28) describes itself in every request. Both work here.
import pkg from "../package.json" with { type: "json" };
import { doAgain } from "./check.js";
import { usedUp } from "./limit.js";
import { INSTRUCTIONS, TOOLS, afterLink, callTool } from "./tools.js";
import { whilePaused } from "./waiting.js";

const MODERN = "2026-07-28";
const LEGACY = ["2025-11-25", "2025-06-18", "2025-03-26"];
const MAX_BODY = 1_000_000;
const SERVER = { name: "2mem", title: "2mem", version: pkg.version };
const V = "io.modelcontextprotocol/protocolVersion", CAN = "io.modelcontextprotocol/clientCapabilities";
// What the tools were called before 1.1.1. An AI keeps its list for a while, and people have the old names in their
// saved instructions and scheduled tasks, so the old names keep working. They are not in the list.
const RENAMED = { __proto__: null, find_notes: "find_docs", read_note: "read_doc", create_note: "create_doc", create_notes: "create_doc", update_note: "update_doc", update_notes: "update_doc", delete_note: "delete_doc" };

class RpcError extends Error {
  constructor(code, message, { status = 200, data } = {}) { super(message); Object.assign(this, { code, status, data }); }
}

const respond = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const failure = (id, e) => respond({ jsonrpc: "2.0", id: id ?? null, error: { code: e.code, message: e.message, ...(e.data ? { data: e.data } : {}) } }, e.status);

/**
 * Answer one request. `open()` gives the session for this AI, or null when the owner disconnected it. `wait` is where its
 * changes are set aside when the database does not answer: { kv, app }.
 */
export async function handleMcp(request, open, { wait, times } = {}) {
  const origin = request.headers.get("origin");
  if (origin && !origin.startsWith("https://")) return failure(null, new RpcError(-32600, "Origin not allowed", { status: 403 }));
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });

  let id = null;
  try {
    // Counted in bytes, and refused before reading when the request says it is larger.
    const tooLarge = () => new RpcError(-32600, "The request is too large", { status: 413 });
    if (Number(request.headers.get("content-length")) > MAX_BODY) throw tooLarge();
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength > MAX_BODY) throw tooLarge();
    const raw = new TextDecoder().decode(bytes);
    let msg;
    try { msg = JSON.parse(raw); } catch { throw new RpcError(-32700, "Not valid JSON", { status: 400 }); }
    if (!msg || typeof msg !== "object" || Array.isArray(msg) || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
      throw new RpcError(-32600, "Not a single JSON-RPC request", { status: 400 });
    }
    if (msg.id === undefined) return new Response(null, { status: 202 });
    id = msg.id;
    const params = msg.params ?? {};
    const modern = checkVersion(request, msg, params);
    const result = await answer(msg.method, params, modern, open, { wait, times });
    if (modern) {
      result.resultType ??= "complete";
      result._meta = { "io.modelcontextprotocol/serverInfo": SERVER };
    }
    return respond({ jsonrpc: "2.0", id, result });
  } catch (e) {
    if (e instanceof RpcError) return failure(id, e);
    console.error("request failed", e?.stack ?? e);
    return failure(id, new RpcError(-32603, "Something went wrong in 2mem. Nothing was lost. Try again."));
  }
}

function checkVersion(request, msg, params) {
  const header = request.headers.get("mcp-protocol-version"), stated = params._meta?.[V];
  if (stated === undefined) {
    if (header === MODERN) throw new RpcError(-32020, "The request does not say which protocol version it uses", { status: 400 });
    if (header && !LEGACY.includes(header) && msg.method !== "initialize") throw unsupported(header);
    return false;
  }
  if (header !== stated) throw new RpcError(-32020, "MCP-Protocol-Version does not match the request", { status: 400 });
  if (stated !== MODERN) throw unsupported(stated);
  if (request.headers.get("mcp-method") !== msg.method) throw new RpcError(-32020, "Mcp-Method does not match the request", { status: 400 });
  if (msg.method === "tools/call" && plain(request.headers.get("mcp-name")) !== params.name) throw new RpcError(-32020, "Mcp-Name does not match the request", { status: 400 });
  return true;
}

const unsupported = (v) => new RpcError(-32022, "Unsupported protocol version", { status: 400, data: { supported: [MODERN, ...LEGACY], requested: String(v) } });

function plain(value) {
  const m = /^=\?base64\?(.*)\?=$/.exec(value ?? "");
  if (!m) return value;
  try { return new TextDecoder().decode(Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0))); } catch { return null; }
}

/**
 * Some apps send a list or an object as JSON text, a number as text, or an empty text in every field they do not use. It is
 * read as what it was meant to be. What cannot be, stays as it was sent, and gets the same answer as before.
 */
export function asMeant(v, schema) {
  if (schema?.type === "array" || schema?.type === "object") {
    if (typeof v === "string") {
      try { const read = JSON.parse(v); if (read && typeof read === "object" && Array.isArray(read) === (schema.type === "array")) v = read; } catch { /* it is not JSON */ }
    }
    if (schema.type === "array") return Array.isArray(v) ? v.map((x) => asMeant(x, schema.items)) : v;
    if (!v || typeof v !== "object" || Array.isArray(v)) return v;
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, asMeant(x, schema.properties?.[k])])
      .filter(([k, x]) => !(schema.properties?.[k]?.type && !schema.required?.includes(k) && (x === null || (x === "" && (schema.properties[k].type !== "string" || schema.properties[k].enum))))));
  }
  if (schema?.type === "boolean") return /^\s*(?:true|false)\s*$/i.test(typeof v === "string" ? v : "") ? /true/i.test(v) : v;
  if (/^(?:number|integer)$/.test(schema?.type)) return typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : v;
  return schema?.type === "string" && typeof v === "number" ? String(v) : v;
}

async function answer(method, params, modern, open, { wait, times }) {
  // How long an app may keep the list of tools, so that what an update brings is not missed for long. 2mem does not announce
  // that the list can change (listChanged): that promises a line which stays open, and it has none.
  const cache = modern ? { ttlMs: 300_000, cacheScope: "public" } : {};
  switch (method) {
    case "initialize":
      return { protocolVersion: LEGACY.includes(params.protocolVersion) ? params.protocolVersion : LEGACY[0], capabilities: { tools: {} }, serverInfo: SERVER, instructions: INSTRUCTIONS };
    case "server/discover":
      return { supportedVersions: [MODERN, ...LEGACY], capabilities: { tools: {} }, instructions: INSTRUCTIONS, ...cache };
    case "ping": return {};
    case "tools/list": return { tools: TOOLS, ...cache };
    case "tools/call": {
      const tool = RENAMED[params.name] ?? params.name;
      const known = TOOLS.find((t) => t.name === tool);
      if (!known) throw new RpcError(-32602, `Unknown tool: ${String(params.name).slice(0, 60)}`);
      const args = asMeant(params.arguments ?? {}, known.inputSchema);
      let s, out;
      try {
        s = await open();
        if (!s) return { content: [{ type: "text", text: "2mem is not ready for this AI. The person can connect it again from their AI's settings." }], isError: true };
        if (modern && typeof params.requestState === "string") {
          out = await afterLink(s, params.requestState, params.inputResponses?.approve?.action, times);
          if (!out) s = (await open()) ?? s;
        }
        out ??= await callTool(s, tool, args);
        if (out.ask && modern && params._meta?.[CAN]?.elicitation?.url) {
          const message = `${out.ask.title}. Your 2mem page shows the details and asks for your yes.`;
          return { resultType: "input_required", inputRequests: { approve: { method: "elicitation/create", params: { mode: "url", url: out.ask.url, message } } }, requestState: out.ask.id };
        }
      } catch (e) {
        console.error("tool failed", tool, e?.stack ?? e);
        const saved = s?.committed ?? s?.settled;
        out = usedUp(e) ? await whilePaused(wait, s, tool, args)
          // The change itself had arrived; only what comes after it went wrong.
          : saved ? { text: `Saved: "${saved}". Something else went wrong right after that, so this answer is short. Do not send it again.` } : { text: ["NOT CONFIRMED. Something went wrong in 2mem and this did not finish. Try the same call once more. If it fails again, tell the person that it did not work.", doAgain(s)].filter(Boolean).join("\n\n"), error: true };
      }
      return { content: [{ type: "text", text: out.text }], ...(out.error ? { isError: true } : {}) };
    }
    default: throw new RpcError(-32601, "Method not found", { status: modern ? 404 : 200 });
  }
}
