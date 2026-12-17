import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

// The tests start with an empty database every time.
export default defineConfig(({ mode }) => ({ plugins: [cloudflare({ persistState: mode !== "test" })] }));
