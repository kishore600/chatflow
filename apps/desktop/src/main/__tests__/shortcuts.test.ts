// @vitest-environment node
import { DEFAULT_SHORTCUTS, type ShortcutAction } from "../../shared/bridge";
import {
  ShortcutManager,
  acceleratorIdentity,
  findConflict,
  planShortcuts,
  validateAccelerator,
  type ShortcutRegistrar,
} from "../shortcuts";

describe("validateAccelerator", () => {
  it.each([
    ["Alt+Shift+L", "Alt+Shift+L"],
    ["alt+shift+l", "Alt+Shift+L"],
    ["Shift+Option+Up", "Alt+Shift+Up"],
    ["CmdOrCtrl+Shift+Space", "CommandOrControl+Shift+Space"],
    ["Ctrl+F12", "Control+F12"],
    ["Ctrl+Plus", "Control+Plus"],
    ["Alt+/", "Alt+/"],
    ["Meta+esc", "Super+Escape"],
    ["Alt+Enter", "Alt+Return"],
  ])("accepts %s as %s", (input, canonical) => {
    expect(validateAccelerator(input, "darwin")).toEqual({ ok: true, accelerator: canonical });
  });

  it.each([
    ["", "empty"],
    ["L", "need"],
    ["Shift+L", "need"],
    ["Alt+Shift", "needs a key"],
    ["Alt+L+K", "one key"],
    ["Alt+Alt+L", "repeated"],
    ["L+Alt", "before the key"],
    ["Ctrl++", "Plus"],
    ["Alt+Banana", "Unknown key"],
    ["Alt+é", "Unknown key"],
    ["Alt+" + "x".repeat(80), "too long"],
  ])("rejects %j", (input, message) => {
    const r = validateAccelerator(input, "darwin");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain(message);
  });

  it("rejects Command outside macOS", () => {
    expect(validateAccelerator("Cmd+Shift+L", "win32").ok).toBe(false);
    expect(validateAccelerator("Cmd+Shift+L", "darwin").ok).toBe(true);
  });
});

describe("duplicate detection", () => {
  it("treats CommandOrControl as Command on macOS and Control elsewhere", () => {
    expect(acceleratorIdentity("CommandOrControl+K", "darwin")).toBe(acceleratorIdentity("Command+K", "darwin"));
    expect(acceleratorIdentity("CommandOrControl+K", "win32")).toBe(acceleratorIdentity("Control+K", "win32"));
    expect(acceleratorIdentity("CommandOrControl+K", "win32")).not.toBe(acceleratorIdentity("Alt+K", "win32"));
  });

  it("defaults have no conflicts or errors", () => {
    for (const p of ["darwin", "win32", "linux"] as const) {
      expect(planShortcuts(DEFAULT_SHORTCUTS, p).every((x) => !x.error)).toBe(true);
    }
  });

  it("flags later duplicates (even with different spelling) and invalid entries", () => {
    const plan = planShortcuts(
      { ...DEFAULT_SHORTCUTS, "jump-to-latest": "shift+alt+l", "bookmark-current": "nope" },
      "win32",
    );
    const byAction = Object.fromEntries(plan.map((p) => [p.action, p]));
    expect(byAction["toggle-reading-lock"]!.error).toBeUndefined();
    expect(byAction["jump-to-latest"]!.error).toMatch(/Already used by "Toggle Reading Lock"/);
    expect(byAction["bookmark-current"]!.error).toBeDefined();
  });

  it("findConflict names the other action", () => {
    expect(findConflict(DEFAULT_SHORTCUTS, "jump-to-latest", "Alt+Shift+L", "darwin")).toBe("toggle-reading-lock");
    expect(findConflict(DEFAULT_SHORTCUTS, "toggle-reading-lock", "Alt+Shift+L", "darwin")).toBeNull();
  });
});

describe("ShortcutManager", () => {
  function fakeRegistrar(taken: string[] = [], throws: string[] = []) {
    const registered = new Map<string, () => void>();
    const registrar: ShortcutRegistrar = {
      register(accel, cb) {
        if (throws.includes(accel)) throw new Error("conversion failed");
        if (taken.includes(accel) || registered.has(accel)) return false;
        registered.set(accel, cb);
        return true;
      },
      unregister(accel) {
        registered.delete(accel);
      },
    };
    return { registrar, registered };
  }

  it("registers every action and dispatches callbacks", () => {
    const { registrar, registered } = fakeRegistrar();
    const fired: ShortcutAction[] = [];
    const m = new ShortcutManager(registrar, "darwin", (a) => fired.push(a));
    const bindings = m.apply(DEFAULT_SHORTCUTS);
    expect(bindings.every((b) => b.registered)).toBe(true);
    expect(registered.size).toBe(7);
    registered.get("Alt+Shift+J")!();
    expect(fired).toEqual(["jump-to-latest"]);
  });

  it("reports OS-level failures, invalid accelerators and disabled actions", () => {
    const { registrar, registered } = fakeRegistrar(["Alt+Shift+N"], ["Alt+Shift+B"]);
    const m = new ShortcutManager(registrar, "darwin", () => {});
    const bindings = m.apply({ ...DEFAULT_SHORTCUTS, "jump-to-latest": "", "next-question": "Down" });
    const get = (a: ShortcutAction) => bindings.find((b) => b.action === a)!;
    expect(get("toggle-navigator")).toMatchObject({ registered: false, error: expect.stringContaining("Unavailable") });
    expect(get("bookmark-current")).toMatchObject({ registered: false, error: "conversion failed" });
    expect(get("jump-to-latest")).toEqual({ action: "jump-to-latest", accelerator: "", registered: false });
    expect(get("next-question").registered).toBe(false);
    expect(get("toggle-reading-lock").registered).toBe(true);
    expect(registered.size).toBe(3);
  });

  it("re-applies cleanly and unregisters on quit", () => {
    const { registrar, registered } = fakeRegistrar();
    const m = new ShortcutManager(registrar, "win32", () => {});
    m.apply(DEFAULT_SHORTCUTS);
    m.apply({ ...DEFAULT_SHORTCUTS, "toggle-panel": "Ctrl+Alt+P" });
    expect(registered.has("Alt+Shift+Space")).toBe(false);
    expect(registered.has("Control+Alt+P")).toBe(true);
    m.unregisterAll();
    expect(registered.size).toBe(0);
  });
});
