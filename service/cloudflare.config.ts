import { bindings, defineConfig, triggers } from "cf/config";
import * as entrypoint from "./src/index.js" with { type: "cf-worker" };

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
      // Only the tests talk to a stand-in for GitHub.
      GITHUB_API: mode === "test" && bindings.text("http://127.0.0.1:8799"),
      GITHUB_WEB: mode === "test" && bindings.text("http://127.0.0.1:8799"),
    },
    triggers: [triggers.scheduled({ schedule: "* * * * *" })],
    previewUrls: false,
    observability: { enabled: true, redactQueryString: true },
  },
}));
