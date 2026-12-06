// Bundles the Electron main process (ESM) and the sandboxed preload (CJS) with esbuild.
// Usage: node build-main.mjs [--watch]
import { build, context } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = dirname(fileURLToPath(import.meta.url));
const watch = process.argv.includes("--watch");

const common = {
  bundle: true,
  platform: "node",
  target: "node24",
  sourcemap: true,
  logLevel: "info",
  // Optional native addons of `ws` stay external; ws falls back to pure JS without them.
  external: ["electron", "bufferutil", "utf-8-validate"],
  define: { "process.env.NODE_ENV": JSON.stringify(process.env.NODE_ENV ?? "production") },
};

/** @type {import("esbuild").BuildOptions[]} */
const targets = [
  {
    ...common,
    entryPoints: [join(root, "src/main/main.ts")],
    outfile: join(root, "dist/main/main.js"),
    format: "esm",
    // Bundled CommonJS dependencies (ws, electron-updater) call require() for Node built-ins.
    banner: {
      js: [
        'import { createRequire as __cfCreateRequire } from "node:module";',
        "const require = __cfCreateRequire(import.meta.url);",
      ].join("\n"),
    },
  },
  {
    ...common,
    entryPoints: [join(root, "src/preload/preload.ts")],
    outfile: join(root, "dist/preload/preload.cjs"),
    format: "cjs",
    // Sandboxed preloads can only require("electron") and a few Node polyfills.
    platform: "browser",
    target: "chrome140",
  },
];

if (watch) {
  for (const t of targets) await (await context(t)).watch();
} else {
  await Promise.all(targets.map((t) => build(t)));
}
