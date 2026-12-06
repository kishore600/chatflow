/**
 * Pure helpers that turn a keydown event into an Electron accelerator string
 * (https://www.electronjs.org/docs/latest/api/accelerator) and back into display text.
 */

export type DesktopOs = "darwin" | "win32" | "linux";

/** The subset of KeyboardEvent we read, so tests can pass plain objects. */
export interface KeyLike {
  key: string;
  code?: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

export type AcceleratorResult =
  | { kind: "ok"; accelerator: string }
  /** Only modifiers are down so far; keep listening. */
  | { kind: "pending" }
  /** Escape with no modifiers: the user is cancelling. */
  | { kind: "cancel" }
  | { kind: "invalid"; reason: string };

const MODIFIER_KEYS = new Set(["Alt", "AltGraph", "Control", "Shift", "Meta", "OS", "Super", "Hyper", "Fn"]);

const NAMED_CODES: Record<string, string> = {
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  Space: "Space",
  Enter: "Return",
  NumpadEnter: "Return",
  Escape: "Escape",
  Tab: "Tab",
  Backspace: "Backspace",
  Delete: "Delete",
  Insert: "Insert",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Backslash: "\\",
  Backquote: "`",
};

const NAMED_KEYS: Record<string, string> = {
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  " ": "Space",
  Enter: "Return",
  Escape: "Escape",
  Tab: "Tab",
  Backspace: "Backspace",
  Delete: "Delete",
  Insert: "Insert",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
};

/** Physical key (`code`) wins so Option+letter on macOS doesn't yield dead/special characters. */
function mainKey(e: KeyLike): string | null {
  const code = e.code ?? "";
  let m: RegExpMatchArray | null;
  if ((m = /^Key([A-Z])$/.exec(code))) return m[1] ?? null;
  if ((m = /^Digit([0-9])$/.exec(code))) return m[1] ?? null;
  if ((m = /^Numpad([0-9])$/.exec(code))) return `num${m[1]}`;
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code;
  const named = NAMED_CODES[code];
  if (named) return named;
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(e.key)) return e.key;
  const namedKey = NAMED_KEYS[e.key];
  if (namedKey) return namedKey;
  if (e.key.length === 1) {
    if (/[a-z]/i.test(e.key)) return e.key.toUpperCase();
    if (/[0-9]/.test(e.key)) return e.key;
    if ("-=[];',./\\`".includes(e.key)) return e.key;
  }
  return null;
}

export function eventToAccelerator(e: KeyLike, os: DesktopOs): AcceleratorResult {
  if (MODIFIER_KEYS.has(e.key)) return { kind: "pending" };

  const mods: string[] = [];
  if (os === "darwin") {
    if (e.metaKey) mods.push("CommandOrControl");
    if (e.ctrlKey) mods.push("Control");
  } else {
    if (e.ctrlKey) mods.push("CommandOrControl");
    if (e.metaKey) mods.push("Super");
  }
  if (e.altKey) mods.push("Alt");
  if (e.shiftKey) mods.push("Shift");

  const hasPrimaryModifier = e.altKey || e.ctrlKey || e.metaKey;
  if (e.key === "Escape" && mods.length === 0) return { kind: "cancel" };

  const key = mainKey(e);
  if (!key) return { kind: "invalid", reason: "That key can't be used in a shortcut." };

  const isFunctionKey = /^F\d+$/.test(key);
  if (!hasPrimaryModifier && !isFunctionKey) {
    return { kind: "invalid", reason: "Include Ctrl, Alt or Command so it doesn't clash with typing." };
  }
  return { kind: "ok", accelerator: [...mods, key].join("+") };
}

/** Human-readable form of an accelerator for the current OS. */
export function formatAccelerator(accelerator: string, os: DesktopOs): string {
  return accelerator
    .split("+")
    .map((part) => {
      switch (part) {
        case "CommandOrControl":
        case "CmdOrCtrl":
          return os === "darwin" ? "Cmd" : "Ctrl";
        case "Command":
        case "Cmd":
          return "Cmd";
        case "Control":
        case "Ctrl":
          return "Ctrl";
        case "Alt":
          return os === "darwin" ? "Option" : "Alt";
        case "Super":
          return os === "win32" ? "Win" : "Super";
        default:
          return part;
      }
    })
    .join(" + ");
}
