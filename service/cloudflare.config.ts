import { bindings, defineConfig, triggers } from "cf/config";
import * as entrypoint from "./src/index.js" with { type: "cf-worker" };

// Measurements for the owner's own monitoring tool. Off, unless the owner puts the name of a destination of their Cloudflare
// account in this build variable. It is not in a file, because an update replaces every file here.
const sendTo = process.env.MEASUREMENTS_TO?.trim();

// Cloudflare creates the database, and the storage for what has to wait, by itself the first time this is deployed.
export default defineConfig(({ mode }) => ({
  worker: {
    name: "2mem",
    entrypoint,
    compatibilityDate: "2026-12-01",
    // Needed to check who made an app that wants to connect.
    compatibilityFlags: ["global_fetch_strictly_public"],
    env: {
      DB: bindings.d1(),
      // Changes sent while the database's free daily allowance is used up. This one has an allowance of its own.
      WAITING: bindings.kv(),
      // Search by meaning, within the free daily allowance. The tests run without it.
      AI: mode !== "test" && bindings.ai(),
      MEASURE: !!sendTo && bindings.text("yes"),
      // Only the tests talk to a stand-in for GitHub.
      GITHUB_API: mode === "test" && bindings.text("http://127.0.0.1:8799"),
      GITHUB_WEB: mode === "test" && bindings.text("http://127.0.0.1:8799"),
    },
    triggers: [triggers.scheduled({ schedule: "* * * * *" })],
    previewUrls: false,
    observability: {
      enabled: true, redactQueryString: true,
      // Cloudflare's own line for each request holds its address, and a trace holds addresses and what the database was asked.
      // Neither may go out.
      ...(sendTo && { logs: { enabled: true, invocationLogs: false, destinations: [sendTo] }, traces: { enabled: false } }),
    },
  },
}));
