// Bundles the MV3 extension with esbuild.
// Content scripts must be classic scripts, so content/popup are IIFE bundles;
// the service worker is declared "type": "module" and is built as ESM.
import { build, context } from "esbuild";
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const outdir = join(root, "dist");
const watch = process.argv.includes("--watch");

rmSync(outdir, { recursive: true, force: true });
mkdirSync(outdir, { recursive: true });

const common = {
  bundle: true,
  target: "chrome116",
  sourcemap: watch ? "inline" : false,
  minify: !watch,
  logLevel: "info",
  legalComments: "none",
  // Build stamp, so a running copy can be told apart from an older one after a reload.
  define: { __CHATFLOW_BUILD__: JSON.stringify(new Date().toISOString().slice(0, 19).replace("T", " ")) },
};

const configs = [
  { ...common, entryPoints: { content: join(root, "src/content/index.ts") }, format: "iife", outdir },
  { ...common, entryPoints: { popup: join(root, "src/popup/popup.ts") }, format: "iife", outdir },
  { ...common, entryPoints: { options: join(root, "src/options/options.ts") }, format: "iife", outdir },
  { ...common, entryPoints: { onboarding: join(root, "src/onboarding/onboarding.ts") }, format: "iife", outdir },
  { ...common, entryPoints: { background: join(root, "src/background/index.ts") }, format: "esm", outdir },
];

cpSync(join(root, "manifest/manifest.json"), join(outdir, "manifest.json"));
cpSync(join(root, "src/popup/popup.html"), join(outdir, "popup.html"));
cpSync(join(root, "src/options/options.html"), join(outdir, "options.html"));
cpSync(join(root, "src/onboarding/onboarding.html"), join(outdir, "onboarding.html"));
cpSync(join(root, "src/ui/ui.css"), join(outdir, "ui.css"));
cpSync(join(root, "icons"), join(outdir, "icons"), { recursive: true });

if (watch) {
  for (const c of configs) await (await context(c)).watch();
  console.log("watching…");
} else {
  await Promise.all(configs.map((c) => build(c)));
  console.log(`built → ${outdir}`);
}
