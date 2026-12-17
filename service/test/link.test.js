// Approving from inside the chat: the app shows a link, the yes is given on the owner's own page.
import assert from "node:assert/strict";
import test from "node:test";
import { handleMcp } from "../src/mcp.js";
import { answerAsk } from "../src/save.js";
import { note, service } from "./fakes.js";

const V = "2026-07-28";
const FILES = { "concept/shed.md": note({ title: "Shed", body: "Blue." }), "concept/gift.md": note({ title: "Gift", more: "confidential: true\n", body: "A kite." }) };

async function setup() {
  const sv = await service(FILES);
  const open = async () => {
    const app = await sv.db.prepare("SELECT * FROM apps WHERE id = 'a1'").first();
    return sv.session({ open: app.open_until > Date.now() / 1000 });
  };
  const call = async (name, args, { can = { url: {} }, more = {}, wait = 0, over } = {}) => {
    const body = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args, ...more,
      _meta: { "io.modelcontextprotocol/protocolVersion": V, "io.modelcontextprotocol/clientCapabilities": can ? { elicitation: can } : {} } } };
    const request = new Request("https://my.example.com/mcp", { method: "POST", body: JSON.stringify(body), headers: { "MCP-Protocol-Version": V, "Mcp-Method": "tools/call", "Mcp-Name": name } });
    return (await (await handleMcp(request, over ?? open, { wait, step: 5 })).json()).result;
  };
  const back = (state, action = "accept") => ({ requestState: state, inputResponses: { approve: { action } } });
  const say = async (id, yes) => answerAsk(await sv.session(), id, yes);
  return { sv, call, back, say };
}
const said = (r) => r.content[0].text;

test("the link goes to the owner's page, and the result comes back after their yes", async () => {
  const { sv, call, back, say } = await setup();
  const ask = await call("delete_note", { note: "Shed" });
  assert.equal(ask.resultType, "input_required");
  const { method, params } = ask.inputRequests.approve;
  assert.equal(method, "elicitation/create");
  assert.equal(params.mode, "url");
  assert.equal(params.url, `https://my.example.com/approve/${ask.requestState}`);
  assert.match(params.message, /Delete "Shed"/);

  // The app saying "accept" is not a yes.
  const early = await call("delete_note", { note: "Shed" }, { more: back(ask.requestState) });
  assert.equal(early.resultType, "complete"); assert.equal(early.isError, true);
  assert.match(said(early), /Nothing has changed yet/);
  assert.ok(sv.hub.text("concept/shed.md"));

  const waiting = call("delete_note", { note: "Shed" }, { more: back(ask.requestState), wait: 2000 });
  await say(ask.requestState, true);
  assert.match(said(await waiting), /said yes and it is done[\s\S]*Deleted "Shed"/);
  assert.equal(sv.hub.text("concept/shed.md"), undefined);
});

test("no, and not opening the page, both change nothing", async () => {
  const { sv, call, back, say } = await setup();
  const { requestState } = await call("delete_note", { note: "Shed" });
  for (const action of ["decline", "cancel", null]) assert.match(said(await call("delete_note", { note: "Shed" }, { more: back(requestState, action) })), /did not open/);
  await say(requestState, false);
  assert.match(said(await call("delete_note", { note: "Shed" }, { more: back(requestState) })), /said no/);
  assert.ok(sv.hub.text("concept/shed.md"));
});

test("opening confidential notes continues the same call", async () => {
  const { call, back, say } = await setup();
  const args = { note: "Gift", include_confidential: true };
  const { requestState } = await call("read_note", args);
  await say(requestState, true);
  assert.match(said(await call("read_note", args, { more: back(requestState) })), /A kite/);
});

test("an app that shows no links gets the link as text, and a made-up state gives nothing away", async () => {
  const { sv, call, back } = await setup();
  for (const can of [null, {}, { form: {} }]) {
    const r = await call("delete_note", { note: "Shed" }, { can });
    assert.equal(r.resultType, "complete"); assert.match(said(r), /\/approve\//);
  }
  assert.equal((await call("delete_note", { note: "Shed" }, { more: back("made-up") })).resultType, "input_required");
  // Another AI cannot pick up this one's question.
  const { requestState } = await call("delete_note", { note: "Shed" });
  const other = () => sv.session({ app: { id: "b2", name: "Other", confidential: false } });
  const r = await call("find_notes", { query: "blue" }, { more: back(requestState), over: other });
  assert.match(said(r), /Shed/); assert.ok(!said(r).includes("approve"));
  assert.ok(sv.hub.text("concept/shed.md"));
});
