// Zips apps/extension/dist into release/ for distribution. Uses the OS zip tool (zip on
// macOS/Linux, PowerShell on Windows).
//
//   node scripts/zip-extension.mjs          → ChatFlow-extension-<v>.zip (Load unpacked; keeps the
//                                             manifest `key`, so the id stays ommmehbihjnmmpinlplaelmjcnlhpiod)
//   node scripts/zip-extension.mjs --store  → ChatFlow-extension-<v>-store.zip (Chrome Web Store
//                                             upload; the store refuses a manifest `key` and assigns
//                                             its own id)
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const store = process.argv.includes("--store");
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "apps/extension/dist");
if (!existsSync(join(dist, "manifest.json"))) throw new Error("Build the extension first: pnpm build:extension");
const manifest = JSON.parse(readFileSync(join(dist, "manifest.json"), "utf8"));
const outDir = join(root, "release");
mkdirSync(outDir, { recursive: true });
const out = join(outDir, `ChatFlow-extension-${manifest.version}${store ? "-store" : ""}.zip`);
rmSync(out, { force: true });

let src = dist;
let tmp = null;
if (store) {
  tmp = mkdtempSync(join(tmpdir(), "chatflow-store-"));
  src = join(tmp, "ext");
  cpSync(dist, src, { recursive: true });
  delete manifest.key;
  writeFileSync(join(src, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
}

try {
  if (process.platform === "win32") {
    execFileSync("powershell", ["-NoProfile", "-Command", `Compress-Archive -Path '${src}\\*' -DestinationPath '${out}'`], { stdio: "inherit" });
  } else {
    execFileSync("zip", ["-r", "-X", "-q", out, "."], { cwd: src, stdio: "inherit" });
  }
} finally {
  if (tmp) rmSync(tmp, { recursive: true, force: true });
}
console.log(`extension zip → ${out}`);
