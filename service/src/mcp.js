// The connection an AI uses (MCP over HTTP). Two generations are in use: the older one opens with
// "initialize", the newer one (2026-07-28) describes itself in every request. Both work here.
import pkg from "../package.json" with { type: "json" };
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
    const raw = await request.text();
    if (raw.length > MAX_BODY) throw new RpcError(-32600, "The request is too large", { status: 413 });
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

async function answer(method, params, modern, open, { wait, times }) {
  const cache = modern ? { ttlMs: 3_600_000, cacheScope: "public" } : {};
  switch (method) {
    case "initialize":
      return { protocolVersion: LEGACY.includes(params.protocolVersion) ? params.protocolVersion : LEGACY[0], capabilities: { tools: {} }, serverInfo: SERVER, instructions: INSTRUCTIONS };
    case "server/discover":
      return { supportedVersions: [MODERN, ...LEGACY], capabilities: { tools: {} }, instructions: INSTRUCTIONS, ...cache };
    case "ping": return {};
    case "tools/list": return { tools: TOOLS, ...cache };
    case "tools/call": {
      const tool = RENAMED[params.name] ?? params.name;
      if (!TOOLS.some((t) => t.name === tool)) throw new RpcError(-32602, `Unknown tool: ${String(params.name).slice(0, 60)}`);
      let s, out;
      try {
        s = await open();
        if (!s) return { content: [{ type: "text", text: "2mem is not ready for this AI. The person can connect it again from their AI's settings." }], isError: true };
        if (modern && typeof params.requestState === "string") {
          out = await afterLink(s, params.requestState, params.inputResponses?.approve?.action, times);
          if (!out) s = (await open()) ?? s;
        }
        out ??= await callTool(s, tool, params.arguments ?? {});
        if (out.ask && modern && params._meta?.[CAN]?.elicitation?.url) {
          const message = `${out.ask.title}. Your 2mem page shows the details and asks for your yes.`;
          return { resultType: "input_required", inputRequests: { approve: { method: "elicitation/create", params: { mode: "url", url: out.ask.url, message } } }, requestState: out.ask.id };
        }
      } catch (e) {
        console.error("tool failed", tool, e?.stack ?? e);
        out = usedUp(e) ? await whilePaused(wait, s, tool, params.arguments)
          : { text: "NOT CONFIRMED. Something went wrong in 2mem and this did not finish. Try the same call once more. If it fails again, tell the person that it did not work.", error: true };
      }
      return { content: [{ type: "text", text: out.text }], ...(out.error ? { isError: true } : {}) };
    }
    default: throw new RpcError(-32601, "Method not found", { status: modern ? 404 : 200 });
  }
}
