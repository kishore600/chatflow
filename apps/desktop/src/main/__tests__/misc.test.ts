// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_PORTS } from "@chatflow/messaging";
import { DEFAULT_DESKTOP_SETTINGS, type DesktopState } from "../../shared/bridge";
import { devOverrides, parseExtensionIds, parsePorts, parseRendererUrl } from "../env";
import { ErrorLog } from "../error-log";
import { buildDiagnostics, buildExport } from "../data-export";
import { isAllowedExternalUrl, isTrustedRendererUrl } from "../renderer-urls";
import { SettingsPatchSchema, applySettingsPatch, mergeSettings } from "../settings";
import { StateHub } from "../state-hub";

describe("env", () => {
  it("parses CHATFLOW_PORTS", () => {
    expect(parsePorts(undefined)).toEqual([...DEFAULT_PORTS]);
    expect(parsePorts("5000, 5001,abc,70000")).toEqual([5000, 5001]);
    expect(parsePorts("junk")).toEqual([...DEFAULT_PORTS]);
  });

  it("only accepts loopback dev renderer URLs", () => {
    expect(parseRendererUrl("http://localhost:5173/")).toBe("http://localhost:5173");
    expect(parseRendererUrl("http://127.0.0.1:5173")).toBe("http://127.0.0.1:5173");
    expect(parseRendererUrl("https://evil.example")).toBeNull();
    expect(parseRendererUrl("file:///etc/passwd")).toBeNull();
  });

  it("parses extra extension ids, keeping only well-formed ones", () => {
    expect(parseExtensionIds(undefined)).toEqual([]);
    expect(parseExtensionIds(` ${"b".repeat(32)}, nope ,${"z".repeat(32)}`)).toEqual(["b".repeat(32)]);
  });

  it("ignores trust-widening overrides in packaged builds", () => {
    const env = {
      CHATFLOW_RENDERER_URL: "http://localhost:5173",
      CHATFLOW_EXTRA_EXTENSION_IDS: "b".repeat(32),
      CHATFLOW_E2E_CONFIRM: "1",
    };
    expect(devOverrides(env, true)).toEqual({ rendererOrigin: null, extraExtensionIds: [], skipDeleteConfirm: false });
    expect(devOverrides(env, false)).toEqual({
      rendererOrigin: "http://localhost:5173",
      extraExtensionIds: ["b".repeat(32)],
      skipDeleteConfirm: true,
    });
    expect(devOverrides({ CHATFLOW_E2E_CONFIRM: "yes" }, false).skipDeleteConfirm).toBe(false);
  });
});

describe("isAllowedExternalUrl", () => {
  it("allows https links to the supported AI sites only", () => {
    for (const url of [
      "https://chatgpt.com/c/123",
      "https://chat.openai.com/",
      "https://claude.ai/chat/x",
      "https://gemini.google.com/app",
      "https://notebooklm.google.com/notebook/1",
    ]) {
      expect(isAllowedExternalUrl(url)).toBe(true);
    }
    for (const url of [
      "http://chatgpt.com/",
      "https://evil.example/",
      "https://chatgpt.com.evil.example/",
      "https://evil.chatgpt.com/",
      "https://google.com/",
      "https://chatgpt.com:8443/",
      "https://user:pw@claude.ai/",
      "file:///etc/passwd",
      "javascript:alert(1)",
      "smb://host/share",
      "not a url",
    ]) {
      expect(isAllowedExternalUrl(url)).toBe(false);
    }
  });
});

describe("settings", () => {
  it("merges partial/corrupt stored settings over defaults", () => {
    expect(mergeSettings(null)).toEqual(DEFAULT_DESKTOP_SETTINGS);
    const merged = mergeSettings({ theme: "dark", panelVisible: "yes", bogus: 1, shortcuts: { "toggle-panel": "Alt+P", x: "y" } });
    expect(merged.theme).toBe("dark");
    expect(merged.panelVisible).toBe(true);
    expect(merged).not.toHaveProperty("bogus");
    expect(merged.shortcuts["toggle-panel"]).toBe("Alt+P");
    expect(merged.shortcuts).not.toHaveProperty("x");
  });

  it("validates patches strictly", () => {
    expect(SettingsPatchSchema.safeParse({ theme: "dark" }).success).toBe(true);
    expect(SettingsPatchSchema.safeParse({ theme: "neon" }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ shortcuts: {} }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse(JSON.parse('{"__proto__":{"x":1},"launchAtLogin":true}')).success).toBe(false);
    const next = applySettingsPatch(DEFAULT_DESKTOP_SETTINGS, { launchAtLogin: true });
    expect(next.launchAtLogin).toBe(true);
    expect(DEFAULT_DESKTOP_SETTINGS.launchAtLogin).toBe(false);
  });
});

function baseState(): DesktopState {
  return {
    appVersion: "0.1.0",
    platform: "darwin",
    server: { state: "listening", port: 47615 },
    pairing: null,
    pairingNotice: null,
    devices: [{ id: "d1", name: "Chrome", extensionId: "a".repeat(32), pairedAt: 1, lastSeenAt: 2, connected: true }],
    connected: true,
    activeTab: {
      platform: "chatgpt",
      adapterStatus: "ready",
      attached: true,
      mode: "lock",
      followPaused: false,
      questionCount: 3,
      conversationKey: "secret-key",
      conversationTitle: "My private conversation",
      navigatorVisible: false,
      issues: [],
    },
    bookmarkCount: 1,
    bookmarksRevision: 3,
    shortcuts: [],
    settings: DEFAULT_DESKTOP_SETTINGS,
  };
}

describe("StateHub", () => {
  it("coalesces updates into one push", async () => {
    const hub = new StateHub(baseState(), 5);
    const pushes: DesktopState[] = [];
    hub.subscribe((s) => pushes.push(s));
    hub.update({ connected: false });
    hub.update((s) => ({ devices: s.devices.map((d) => ({ ...d, connected: false })) }));
    await new Promise((r) => setTimeout(r, 20));
    expect(pushes).toHaveLength(1);
    expect(pushes[0]!.connected).toBe(false);
    expect(pushes[0]!.devices[0]!.connected).toBe(false);
    hub.dispose();
  });
});

describe("diagnostics and export", () => {
  it("diagnostics contain no conversation text", () => {
    const d = buildDiagnostics(baseState(), {
      electronVersion: "45",
      chromeVersion: "140",
      os: "darwin 25",
      dataDirectory: "/tmp/x",
      keyProtection: "plain",
      recentErrors: ["[main] boom"],
    });
    const text = JSON.stringify(d);
    expect(text).not.toContain("My private conversation");
    expect(text).not.toContain("secret");
    expect(d.activeTab).toEqual({ platform: "chatgpt", adapterStatus: "ready", attached: true, mode: "lock", issues: [] });
    expect(d.pairedDeviceCount).toBe(1);
    expect(d.keyProtection).toBe("plain");
  });

  it("export holds device metadata only, and no bookmarks", () => {
    const out = buildExport({
      appVersion: "0.1.0",
      settings: DEFAULT_DESKTOP_SETTINGS,
      devices: [{ id: "d1", name: "Chrome", extensionId: "a".repeat(32), pairedAt: 1, lastSeenAt: null, revoked: false }],
      now: 5,
    });
    expect(out).not.toHaveProperty("bookmarks");
    expect(out.formatVersion).toBe(2);
    expect(out.devices[0]).toEqual({ id: "d1", name: "Chrome", extensionId: "a".repeat(32), pairedAt: 1, lastSeenAt: null, revoked: false });
    expect(out.exportedAt).toBe(new Date(5).toISOString());
  });
});

describe("isTrustedRendererUrl", () => {
  const root = "file:///Applications/ChatFlow.app/Contents/Resources/app.asar/dist/renderer";
  it("accepts our pages and rejects everything else", () => {
    expect(isTrustedRendererUrl(`${root}/index.html`, { rendererRootUrl: root, devOrigin: null })).toBe(true);
    expect(isTrustedRendererUrl(`${root}/panel.html#x`, { rendererRootUrl: root, devOrigin: null })).toBe(true);
    expect(isTrustedRendererUrl(`${root}/../evil.html`, { rendererRootUrl: root, devOrigin: null })).toBe(false);
    expect(isTrustedRendererUrl("file:///tmp/evil.html", { rendererRootUrl: root, devOrigin: null })).toBe(false);
    expect(isTrustedRendererUrl("https://chatgpt.com/", { rendererRootUrl: root, devOrigin: null })).toBe(false);
    expect(isTrustedRendererUrl(undefined, { rendererRootUrl: root, devOrigin: null })).toBe(false);
    expect(isTrustedRendererUrl("http://localhost:5173/panel.html", { rendererRootUrl: root, devOrigin: "http://localhost:5173" })).toBe(true);
    expect(isTrustedRendererUrl("http://localhost:5174/panel.html", { rendererRootUrl: root, devOrigin: "http://localhost:5173" })).toBe(false);
  });
});

describe("ErrorLog", () => {
  it("writes, rotates and feeds the ring", () => {
    const dir = mkdtempSync(join(tmpdir(), "chatflow-log-"));
    try {
      const ring: string[] = [];
      const log = new ErrorLog(dir, (s) => ring.push(s), 200);
      log.record("main", new Error("first"));
      expect(ring[0]).toBe("[main] Error: first");
      for (let i = 0; i < 5; i++) log.record("main", new Error(`e${i}`));
      expect(existsSync(`${log.file}.1`)).toBe(true);
      expect(readFileSync(log.file, "utf8")).toContain("e4");
      log.clear();
      expect(existsSync(log.file)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
