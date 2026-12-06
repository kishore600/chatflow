import { test, expect, chromium } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ALLOWED_EXTENSION_IDS,
  CLOSE_CODES,
  generateNonce,
  parseServerMessage,
  type ServerMessage,
} from "../../packages/messaging/src/index";

// Smoke test of the PACKAGED app produced by `pnpm package:mac` / `package:win`.
// The packaged binary has its Electron fuses flipped (no --inspect, no RUN_AS_NODE), so
// Playwright can't attach to it. Instead we start it as a user would and talk to its loopback
// service the way the extension does. Skipped when no packaged build for this OS/arch exists.
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const release = resolve(root, "apps/desktop/release");
const appBundles =
  process.platform === "darwin"
    ? [join(release, `mac-${process.arch}/ChatFlow.app`), join(release, "mac/ChatFlow.app")]
    : process.platform === "win32"
      ? [join(release, "win-unpacked")]
      : [join(release, "linux-unpacked")];
const bundle = appBundles.find((p) => existsSync(p));
const executable = bundle
  ? process.platform === "darwin"
    ? join(bundle, "Contents/MacOS/ChatFlow")
    : process.platform === "win32"
      ? join(bundle, "ChatFlow.exe")
      : join(bundle, "chatflow")
  : undefined;

// ws is a desktop devDependency; Node's built-in WebSocket can't set an Origin header.
const requireFromDesktop = createRequire(resolve(root, "apps/desktop/package.json"));
interface Ws {
  send(data: string): void;
  close(): void;
  once(event: string, cb: (...args: never[]) => void): void;
  off(event: string, cb: (...args: never[]) => void): void;
}
const WebSocket = requireFromDesktop("ws") as new (url: string, opts: { origin: string }) => Ws;

/** The subset of @electron/fuses this test uses (it's resolved from electron-builder's install). */
interface FusesModule {
  getCurrentFuseWire(path: string): Promise<Record<number, number>>;
  FuseV1Options: Record<string, number>;
}
/** Fuse wire bytes ('0' / '1'), as in @electron/fuses' FuseState (not exported from its index). */
const S = { DISABLE: 48, ENABLE: 49 } as const;

const PORT = 47695;
const CDP_PORT = 47696;
const EXTENSION_ORIGIN = `chrome-extension://${ALLOWED_EXTENSION_IDS[0]}`;

test.skip(!executable, "no packaged build for this platform; run pnpm package:mac or package:win");

let child: ChildProcess | undefined;
let userData = "";

test.beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), "chatflow-pkg-"));
  // Chromium's own debugging switch still works (the fuses only block Node's --inspect); the
  // test uses it to look at the windows. The mock keychain keeps test runs out of the real macOS
  // keychain (otherwise macOS shows a keychain prompt that outlives the test's app).
  child = spawn(executable!, [`--remote-debugging-port=${CDP_PORT}`, "--use-mock-keychain"], {
    env: {
      ...process.env,
      CHATFLOW_USER_DATA_DIR: userData,
      CHATFLOW_PORTS: String(PORT),
      CHATFLOW_DISABLE_UPDATES: "1",
      // Ignored by packaged builds; the test below proves it.
      CHATFLOW_EXTRA_EXTENSION_IDS: "abcdefghijklmnopabcdefghijklmnop",
      CHATFLOW_RENDERER_URL: "http://127.0.0.1:9/",
    },
    stdio: "ignore",
  });
  await expect.poll(() => canConnect(EXTENSION_ORIGIN), { timeout: 20_000, intervals: [250] }).toBe(true);
});

test.afterAll(async () => {
  if (child && child.exitCode === null && child.signalCode === null) {
    child.kill();
    await new Promise((r) => child!.once("exit", r));
  }
  rmSync(userData, { recursive: true, force: true });
});

function open(origin: string): Promise<Ws> {
  return new Promise((resolveWs, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}`, { origin });
    ws.once("open", () => resolveWs(ws));
    ws.once("error", reject);
    ws.once("unexpected-response", (_req: unknown, res: { statusCode?: number }) => reject(new Error(`HTTP ${res.statusCode}`)));
  });
}

async function canConnect(origin: string): Promise<boolean> {
  try {
    (await open(origin)).close();
    return true;
  } catch {
    return false;
  }
}

function next(ws: Ws): Promise<ServerMessage | { closed: number }> {
  return new Promise((r) => {
    const onMsg = (data: unknown) => {
      ws.off("close", onClose);
      r(parseServerMessage(String(data)) ?? { closed: -1 });
    };
    const onClose = (code: number) => {
      ws.off("message", onMsg);
      r({ closed: code });
    };
    ws.once("message", onMsg);
    ws.once("close", onClose);
  });
}

test("packaged app starts, keeps its fuses, and its loopback service enforces the handshake", async () => {
  // Fuses: no RUN_AS_NODE, no NODE_OPTIONS, no --inspect, asar-only with integrity checks.
  const pnpmDir = resolve(root, "node_modules/.pnpm");
  const fusesDir = readdirSync(pnpmDir).find((d) => d.startsWith("@electron+fuses@"));
  test.skip(!fusesDir, "@electron/fuses not installed");
  const fuses = createRequire(join(pnpmDir, fusesDir!, "node_modules/@electron/fuses/package.json"))(
    "@electron/fuses",
  ) as FusesModule;
  const wire = await fuses.getCurrentFuseWire(executable!);
  const F = fuses.FuseV1Options;
  expect(wire[F.RunAsNode!]).toBe(S.DISABLE);
  expect(wire[F.EnableNodeOptionsEnvironmentVariable!]).toBe(S.DISABLE);
  expect(wire[F.EnableNodeCliInspectArguments!]).toBe(S.DISABLE);
  expect(wire[F.EnableEmbeddedAsarIntegrityValidation!]).toBe(S.ENABLE);
  expect(wire[F.OnlyLoadAppFromAsar!]).toBe(S.ENABLE);

  // It's running from the asar with our user-data dir.
  expect(child!.exitCode).toBeNull();
  expect(child!.signalCode).toBeNull();
  expect(readdirSync(userData).length).toBeGreaterThan(0);

  // Only the pinned extension id may connect; a web page or another extension is refused at upgrade
  // (the extra id from the env is ignored in packaged builds).
  await expect(open("https://evil.example")).rejects.toThrow();
  await expect(open("chrome-extension://abcdefghijklmnopabcdefghijklmnop")).rejects.toThrow();

  // With no pairing window open the desktop still answers with a challenge (a decoy), and rejects
  // the confirm with the single generic reason, then closes.
  const ws = await open(EXTENSION_ORIGIN);
  ws.send(
    JSON.stringify({ v: 1, type: "PAIR_INIT", id: "p1", clientNonce: generateNonce(), clientName: "smoke", extensionVersion: "0.1.0" }),
  );
  const challenge = await next(ws);
  expect("type" in challenge && challenge.type).toBe("PAIR_CHALLENGE");
  ws.send(JSON.stringify({ v: 1, type: "PAIR_CONFIRM", id: "p2", replyTo: "p1", clientProof: "0".repeat(64) }));
  const reject = await next(ws);
  expect(reject).toMatchObject({ type: "PAIR_REJECTED", reason: "rejected" });
  expect(await next(ws)).toEqual({ closed: CLOSE_CODES.authFailed });

  // An unauthenticated command-shaped frame closes the socket.
  const ws2 = await open(EXTENSION_ORIGIN);
  ws2.send(JSON.stringify({ v: 1, type: "PING", id: "x" }));
  const r = await next(ws2);
  expect("closed" in r && r.closed).toBe(CLOSE_CODES.policy);
});

test("packaged windows render from the asar (no file:// or integrity problems)", async () => {
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`);
  try {
    const pages = () => browser.contexts().flatMap((c) => c.pages());
    await expect.poll(() => pages().filter((p) => /app\.asar.*(index|panel)\.html/.test(p.url())).length, { timeout: 15_000 }).toBe(2);
    const main = pages().find((p) => p.url().includes("index.html"))!;
    const panel = pages().find((p) => p.url().includes("panel.html"))!;
    await expect(main.getByText("Welcome to ChatFlow")).toBeVisible();
    // The panel window stays hidden until onboarding is done, but its UI is mounted (unpaired here).
    await expect(panel.getByText("Not connected").first()).toBeAttached();
    const state = await main.evaluate(() => window.chatflow.getState());
    expect(state.appVersion).toBe("0.1.0");
    expect(state.server.state).toBe("listening");
    // The renderer is sandboxed: no Node.
    expect(await main.evaluate(() => typeof (window as unknown as { require?: unknown }).require)).toBe("undefined");
  } finally {
    await browser.close();
  }
});
