# 2mem in a team

2mem is one person's memory. In a team, everybody sets up their own, with their own GitHub and Cloudflare account, and nobody can
see another person's documents. There is no shared memory for a team yet.

## Claude Team and Enterprise

In these accounts an owner or admin adds connectors, for everybody at once.

1. Each person [sets up their own 2mem](setup.md) and sends the admin their address. It ends in `workers.dev/mcp`. The address is not a secret: only
   its owner can sign in.
2. The admin opens **Organization settings**, then **Connectors**, and adds one connector for each person, with their name in
   it, such as "2mem Sam".
3. Each person presses **Connect** on their own one, and says yes on their own 2mem page. The button can be hidden: open the
   connector, and look under the **Tool permissions** tab. Until then the connector is in the list, but does nothing.

Everybody sees all the names in the list, but can only connect their own.

## One address for everybody, with a Cloudflare portal

**We have not tested this yet.** For a larger team, the list above gets long. Cloudflare has something called
[MCP server portals](https://developers.cloudflare.com/cloudflare-one/access-controls/ai-controls/mcp-portals/): the admin adds one address in
Claude, people sign in to the portal with their work account, and the portal passes them on to their own 2mem. It needs a web
address (a domain) on the company's own Cloudflare account.

**Know this before you choose it:**

- **The admin could reach people's documents.** Every question and answer passes through the company's Cloudflare account, and
  Cloudflare writes down the requests. To add a 2mem to the portal, its owner has to approve a connection that the portal then keeps.
  Tell everybody this first, and do not use it for private documents.
- Leave **Require user auth** on, so each person uses their own sign-in.
- Give each person access to their own 2mem only, with a policy for each one.
- Never press **Let it ask me** for the portal's connection, so confidential documents stay closed to it.

Without a portal, nothing passes through the company's Cloudflare account. If privacy matters more than a short list, stay with one
connector for each person.
