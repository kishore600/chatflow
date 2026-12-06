// Tiny DOM helpers and shared pieces for the popup, options and onboarding pages.
import { PAIRING_CODE_LENGTH, formatPairingCode, isValidPairingCode, normalizePairingCode } from "../shared/pairing";
import type { UserSettings } from "@chatflow/shared-types";
import { parseLinkBroadcast, type LinkStatus, type PairResult } from "../shared/messages";

type Child = Node | string | null | undefined | false;
type Props = Record<string, unknown> | null;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props?: Props, ...children: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") e.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k in e && !k.startsWith("aria-")) (e as unknown as Record<string, unknown>)[k] = v;
    else e.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children) if (c) e.append(c);
  return e;
}

export async function sendRuntime<T>(msg: object): Promise<T | null> {
  try {
    return ((await chrome.runtime.sendMessage(msg)) as T | undefined) ?? null;
  } catch {
    return null;
  }
}

export function applyTheme(theme: UserSettings["theme"]) {
  if (theme === "system") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.dataset.theme = theme;
}

/** Live link status: calls `cb` now (after asking the worker) and on every change. */
export function watchLink(cb: (s: LinkStatus) => void): void {
  void sendRuntime<LinkStatus>({ kind: "link-status" }).then((s) => cb(s ?? { state: "error", error: "Extension is restarting" }));
  chrome.runtime.onMessage.addListener((raw, sender) => {
    if (sender.id !== chrome.runtime.id) return;
    const s = parseLinkBroadcast(raw);
    if (s) cb(s);
  });
}

export function describeLink(s: LinkStatus): string {
  switch (s.state) {
    case "connected":
      return `Connected to ${s.desktopName ?? "desktop app"}`;
    case "connecting":
      return `Connecting to ${s.desktopName ?? "desktop app"}…`;
    case "error":
      return s.error ?? "Desktop connection error";
    default:
      return "Not connected";
  }
}

export const PAIR_MESSAGES: Record<string, string> = {
  "invalid-code": "That doesn't look like a pairing code. It has 12 letters and numbers, like XXXX-XXXX-XXXX.",
  "code-mismatch": "That code didn't match. Check the code in the ChatFlow desktop app (or click Pair there again).",
  rejected: "The desktop app didn't accept the pairing. Click Pair there again for a new code.",
  "too-many-attempts": "Too many wrong attempts. Start pairing again in the desktop app.",
  storage: "Couldn't save the pairing in this browser. Try again.",
  unreachable: "Can't reach the desktop app. Make sure it is running.",
  timeout: "The desktop app didn't answer in time.",
  closed: "The connection closed. Try again.",
  busy: "Pairing is already in progress.",
};

/** Code entry (XXXX-XXXX-XXXX, normalized as typed) with an accessible result message. */
export function createPairForm(onResult?: (r: PairResult) => void): HTMLFormElement {
  const input = h("input", {
    id: `pair-code-${Math.random().toString(36).slice(2, 8)}`,
    type: "text",
    inputMode: "text",
    autocomplete: "off",
    spellcheck: false,
    maxLength: 18, // 12 characters plus dashes or spaces
    placeholder: "XXXX-XXXX-XXXX",
    "aria-label": "Pairing code from the desktop app",
    className: "code",
  });
  const message = h("p", { className: "hint", role: "status", "aria-live": "polite" });
  const submit = h("button", { type: "submit", className: "primary" }, "Connect");

  input.addEventListener("input", () => {
    input.value = formatPairingCode(normalizePairingCode(input.value).slice(0, PAIRING_CODE_LENGTH));
  });
  const form = h("form", { className: "pair" }, h("div", { className: "row" }, input, submit), message);
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const code = normalizePairingCode(input.value);
    if (!isValidPairingCode(code)) {
      message.textContent = PAIR_MESSAGES["invalid-code"]!;
      return;
    }
    submit.disabled = true;
    message.textContent = "Connecting…";
    const r = (await sendRuntime<PairResult>({ kind: "link-pair", code: input.value })) ?? { ok: false as const, reason: "closed" };
    submit.disabled = false;
    message.textContent = r.ok ? `Connected to ${r.desktopName}.` : (PAIR_MESSAGES[r.reason] ?? "Pairing failed.");
    if (r.ok) input.value = "";
    onResult?.(r);
  });
  return form;
}
