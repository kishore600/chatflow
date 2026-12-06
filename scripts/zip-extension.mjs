// Zips apps/extension/dist into release/ChatFlow-extension-<version>.zip for the Chrome Web Store
// or for "Load unpacked" distribution. Uses the OS zip tool (zip on macOS/Linux, PowerShell on Windows).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "apps/extension/dist");
if (!existsSync(join(dist, "manifest.json"))) throw new Error("Build the extension first: pnpm build:extension");
const { version } = JSON.parse(readFileSync(join(dist, "manifest.json"), "utf8"));
const outDir = join(root, "release");
mkdirSync(outDir, { recursive: true });
const out = join(outDir, `ChatFlow-extension-${version}.zip`);
rmSync(out, { force: true });

if (process.platform === "win32") {
  execFileSync("powershell", ["-NoProfile", "-Command", `Compress-Archive -Path '${dist}\\*' -DestinationPath '${out}'`], { stdio: "inherit" });
} else {
  execFileSync("zip", ["-r", "-X", "-q", out, "."], { cwd: dist, stdio: "inherit" });
}
console.log(`extension zip → ${out}`);
