import { defineConfig } from "@playwright/test";

// Loads the built extension (apps/extension/dist) into Chromium. Run `pnpm build` first.
export default defineConfig({
  testDir: ".",
  testMatch: "*.spec.ts",
  reporter: "list",
  workers: 1,
});
