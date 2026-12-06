// Builds release/ChatFlow-tester-kit-<v>.zip for sending to testers without the Chrome Web Store:
//   ChatFlow-extension/      the unpacked extension (keeps the manifest key, so it pairs with the
//                            desktop app and keeps the same id across updates)
//   HOW-TO-INSTALL.html      install, try, report, update, remove (docs/testers/HOW-TO-INSTALL.html)
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "apps/extension/dist");
if (!existsSync(join(dist, "manifest.json"))) throw new Error("Build the extension first: pnpm build:extension");
const { version } = JSON.parse(readFileSync(join(dist, "manifest.json"), "utf8"));
const name = `ChatFlow-tester-kit-${version}`;
const outDir = join(root, "release");
mkdirSync(outDir, { recursive: true });
const out = join(outDir, `${name}.zip`);
rmSync(out, { force: true });

const tmp = mkdtempSync(join(tmpdir(), "chatflow-kit-"));
try {
  const kit = join(tmp, name);
  cpSync(dist, join(kit, "ChatFlow-extension"), { recursive: true });
  cpSync(join(root, "docs/testers/HOW-TO-INSTALL.html"), join(kit, "HOW-TO-INSTALL.html"));
  if (process.platform === "win32") {
    execFileSync("powershell", ["-NoProfile", "-Command", `Compress-Archive -Path '${kit}' -DestinationPath '${out}'`], { stdio: "inherit" });
  } else {
    execFileSync("zip", ["-r", "-X", "-q", out, name], { cwd: tmp, stdio: "inherit" });
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
console.log(`tester kit → ${out}`);
