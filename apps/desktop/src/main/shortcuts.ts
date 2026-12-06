// Global-shortcut validation, conflict detection and registration bookkeeping.
// No Electron imports: the registrar (Electron's globalShortcut) is injected.
import type { DesktopCommand } from "@chatflow/messaging";
import { SHORTCUT_LABELS, type ShortcutAction, type ShortcutBinding } from "../shared/bridge";
import { SHORTCUT_ACTIONS } from "./settings";

type Modifier = "CommandOrControl" | "Command" | "Control" | "Alt" | "AltGr" | "Shift" | "Super";
const MODIFIER_ORDER: Modifier[] = ["CommandOrControl", "Command", "Control", "Alt", "AltGr", "Shift", "Super"];

const MODIFIERS: Record<string, Modifier> = {
  commandorcontrol: "CommandOrControl",
  cmdorctrl: "CommandOrControl",
  command: "Command",
  cmd: "Command",
  control: "Control",
  ctrl: "Control",
  alt: "Alt",
  option: "Alt",
  altgr: "AltGr",
  shift: "Shift",
  super: "Super",
  meta: "Super",
};

const NAMED_KEYS: Record<string, string> = {};
for (const k of [
  "Plus", "Space", "Tab", "Capslock", "Numlock", "Scrolllock", "Backspace", "Delete", "Insert", "Return",
  "Up", "Down", "Left", "Right", "Home", "End", "PageUp", "PageDown", "Escape",
  "VolumeUp", "VolumeDown", "VolumeMute", "MediaNextTrack", "MediaPreviousTrack", "MediaStop", "MediaPlayPause",
  "PrintScreen", "numdec", "numadd", "numsub", "nummult", "numdiv",
]) {
  NAMED_KEYS[k.toLowerCase()] = k;
}
NAMED_KEYS["enter"] = "Return";
NAMED_KEYS["esc"] = "Escape";
for (let i = 0; i <= 9; i++) NAMED_KEYS[`num${i}`] = `num${i}`;
for (let i = 1; i <= 24; i++) NAMED_KEYS[`f${i}`] = `F${i}`;

const PUNCTUATION = new Set(Array.from(")!@#$%^&*(:;<=>,_-.?/~`{]|[}\"'\\"));

export type AcceleratorCheck = { ok: true; accelerator: string } | { ok: false; error: string };

export type Platform = "darwin" | "win32" | "linux";

function normalizeKey(part: string): string | null {
  if (part.length === 1) {
    if (/^[a-z0-9]$/i.test(part)) return part.toUpperCase();
    if (PUNCTUATION.has(part)) return part;
    return null;
  }
  return NAMED_KEYS[part.toLowerCase()] ?? null;
}

/**
 * Validate an Electron accelerator and return its canonical spelling.
 * Global shortcuts must include a non-Shift modifier so they never swallow ordinary typing (SPEC §13).
 */
export function validateAccelerator(input: string, platform: Platform): AcceleratorCheck {
  const text = input.trim();
  if (text.length === 0) return { ok: false, error: "Shortcut is empty" };
  if (text.length > 64) return { ok: false, error: "Shortcut is too long" };
  const parts = text.split("+").map((p) => p.trim());
  if (parts.some((p) => p.length === 0)) return { ok: false, error: 'Use "Plus" for the + key' };

  const mods = new Set<Modifier>();
  let key: string | null = null;
  for (const part of parts) {
    const mod = MODIFIERS[part.toLowerCase()];
    if (mod) {
      if (key !== null) return { ok: false, error: "Modifiers must come before the key" };
      if (mods.has(mod)) return { ok: false, error: `${mod} is repeated` };
      if (mod === "Command" && platform !== "darwin") return { ok: false, error: "Command is only available on macOS" };
      mods.add(mod);
      continue;
    }
    if (key !== null) return { ok: false, error: "A shortcut can only have one key" };
    key = normalizeKey(part);
    if (key === null) return { ok: false, error: `Unknown key "${part.slice(0, 20)}"` };
  }
  if (key === null) return { ok: false, error: "Shortcut needs a key, not just modifiers" };
  if (![...mods].some((m) => m !== "Shift")) {
    return { ok: false, error: "Global shortcuts need Ctrl, Alt/Option, Cmd or Super" };
  }
  const ordered = MODIFIER_ORDER.filter((m) => mods.has(m));
  return { ok: true, accelerator: [...ordered, key].join("+") };
}

/** Identity used to detect two accelerators that would fire on the same key press. */
export function acceleratorIdentity(canonical: string, platform: Platform): string {
  const parts = canonical.split("+");
  const key = parts.pop()!;
  const mods = new Set(
    parts.map((m) => (m === "CommandOrControl" ? (platform === "darwin" ? "Command" : "Control") : m)),
  );
  return [...MODIFIER_ORDER.filter((m) => mods.has(m)), key].join("+");
}

/** Action → command sent to the extension. toggle-panel is handled locally. */
export const SHORTCUT_COMMANDS: Record<Exclude<ShortcutAction, "toggle-panel">, DesktopCommand> = {
  "toggle-reading-lock": { type: "TOGGLE_READING_LOCK" },
  "toggle-navigator": { type: "TOGGLE_NAVIGATOR" },
  "jump-to-latest": { type: "JUMP_TO_LATEST" },
  "previous-question": { type: "PREVIOUS_QUESTION" },
  "next-question": { type: "NEXT_QUESTION" },
  "bookmark-current": { type: "BOOKMARK_CURRENT" },
};

/**
 * Pre-registration analysis: syntax errors and duplicates among our own actions.
 * An empty accelerator means "disabled". The first action (in SHORTCUT_ACTIONS order) keeps a
 * duplicated accelerator; later ones report the conflict.
 */
export function planShortcuts(
  shortcuts: Record<ShortcutAction, string>,
  platform: Platform,
): { action: ShortcutAction; accelerator: string; error?: string; disabled?: boolean }[] {
  const owners = new Map<string, ShortcutAction>();
  return SHORTCUT_ACTIONS.map((action) => {
    const raw = shortcuts[action] ?? "";
    if (raw.trim() === "") return { action, accelerator: "", disabled: true };
    const check = validateAccelerator(raw, platform);
    if (!check.ok) return { action, accelerator: raw, error: check.error };
    const identity = acceleratorIdentity(check.accelerator, platform);
    const owner = owners.get(identity);
    if (owner) {
      return { action, accelerator: check.accelerator, error: `Already used by "${SHORTCUT_LABELS[owner]}"` };
    }
    owners.set(identity, action);
    return { action, accelerator: check.accelerator };
  });
}

/** Find which of our other actions already uses `accelerator` (canonical), if any. */
export function findConflict(
  shortcuts: Record<ShortcutAction, string>,
  action: ShortcutAction,
  accelerator: string,
  platform: Platform,
): ShortcutAction | null {
  const target = acceleratorIdentity(accelerator, platform);
  for (const other of SHORTCUT_ACTIONS) {
    if (other === action) continue;
    const check = validateAccelerator(shortcuts[other] ?? "", platform);
    if (check.ok && acceleratorIdentity(check.accelerator, platform) === target) return other;
  }
  return null;
}

/** Electron's globalShortcut, or a fake in tests. */
export interface ShortcutRegistrar {
  register(accelerator: string, callback: () => void): boolean;
  unregister(accelerator: string): void;
}

export class ShortcutManager {
  private registered: string[] = [];
  private current: ShortcutBinding[] = [];

  constructor(
    private readonly registrar: ShortcutRegistrar,
    private readonly platform: Platform,
    private readonly onAction: (action: ShortcutAction) => void,
  ) {}

  /** Unregister everything we own, then register `shortcuts`. Returns one binding per action. */
  apply(shortcuts: Record<ShortcutAction, string>): ShortcutBinding[] {
    this.unregisterAll();
    this.current = planShortcuts(shortcuts, this.platform).map((plan): ShortcutBinding => {
      if (plan.disabled) return { action: plan.action, accelerator: "", registered: false };
      if (plan.error) return { action: plan.action, accelerator: plan.accelerator, registered: false, error: plan.error };
      let ok = false;
      let error: string | undefined;
      try {
        ok = this.registrar.register(plan.accelerator, () => this.onAction(plan.action));
      } catch (err) {
        error = err instanceof Error ? err.message.slice(0, 200) : "Registration failed";
      }
      if (ok) {
        this.registered.push(plan.accelerator);
        return { action: plan.action, accelerator: plan.accelerator, registered: true };
      }
      return {
        action: plan.action,
        accelerator: plan.accelerator,
        registered: false,
        error: error ?? "Unavailable — the system or another app is using this shortcut",
      };
    });
    return this.bindings();
  }

  bindings(): ShortcutBinding[] {
    return this.current.map((b) => ({ ...b }));
  }

  unregisterAll(): void {
    for (const accel of this.registered) {
      try {
        this.registrar.unregister(accel);
      } catch {
        // Already gone.
      }
    }
    this.registered = [];
  }
}
