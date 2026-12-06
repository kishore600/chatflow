import { defineConfig } from "@playwright/test";

// Full product end-to-end: the built Electron desktop app + Chromium with the built extension,
// paired through the real UI over the real loopback WebSocket. Run `pnpm build` first
// (or `pnpm test:desktop-e2e`, which builds). Uses the default ports 47615–47617, so quit any
// running ChatFlow desktop app first.
export default defineConfig({
  testDir: ".",
  testMatch: "*.spec.ts",
  reporter: "list",
  workers: 1,
  timeout: 60_000,
});
