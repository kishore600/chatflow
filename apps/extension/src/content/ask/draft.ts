// Ask in place: putting a quote into the site's own chat box as a draft.
//
// ChatFlow never sends. It only places text in the composer and focuses it; the user presses Send
// (spec 7.4: focus the provider's composer, let the user type, never submit).

/** Longest quote ChatFlow drafts; longer selections are cut at a word boundary. */
export const QUOTE_MAX = 300;

/** Collapse runs of spaces, keep line breaks (lists, code), trim, and cap the length. */
export function trimQuote(text: string, max = QUOTE_MAX): string {
  const lines = text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.replace(/[ \t\u00a0]+/g, " ").trim())
    .filter((l, i, all) => l !== "" || (i > 0 && all[i - 1] !== ""));
  let t = lines.join("\n").trim();
  if (t.length > max) {
    const cut = t.slice(0, max - 1);
    const space = cut.search(/\s\S*$/);
    t = `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
  }
  return t;
}

/** "> quoted line" per line, a blank line, then an optional starter ("Explain this more simply: "). */
export function formatQuoteDraft(quote: string, starter = ""): string {
  const q = trimQuote(quote);
  const quoted = q
    .split("\n")
    .filter((l) => l.trim() !== "")
    .map((l) => `> ${l}`)
    .join("\n");
  return `${quoted}\n\n${starter}`;
}

const normalize = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

function composerText(el: HTMLElement): string {
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) return el.value;
  return el.innerText ?? el.textContent ?? "";
}

/** A short, distinctive piece of the draft to look for after inserting it. */
function probeOf(draft: string): string {
  const first = draft.split("\n").find((l) => l.replace(/^>\s*/, "").trim() !== "") ?? draft;
  return normalize(first.replace(/^>\s*/, "")).slice(0, 24);
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const NBSP = "\u00a0";

/** Delete the non-breaking space pasted after the draft, if it is still the last character. */
async function dropTrailingGuard(el: HTMLElement): Promise<void> {
  // textContent, not innerText: Chrome's innerText reports a non-breaking space as a plain one.
  if (!/\u00a0[ \t\r\n]*$/.test(el.textContent ?? "")) return;
  const sel = el.ownerDocument.getSelection();
  // Only when the caret is still in the composer: the delete acts at the caret, like Backspace.
  if (!sel || sel.rangeCount === 0 || !el.contains(sel.anchorNode)) return;
  try {
    el.ownerDocument.execCommand("delete", false);
  } catch {
    /* not supported: a stray space at the end is harmless */
  }
  await wait(20);
}

function caretToEnd(el: HTMLElement) {
  const sel = el.ownerDocument.getSelection();
  if (!sel) return;
  const range = el.ownerDocument.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  sel.removeAllRanges();
  sel.addRange(range);
}

function setTextareaValue(el: HTMLTextAreaElement | HTMLInputElement, value: string) {
  // Frameworks (React, Angular) watch the native setter; assigning .value directly is not seen.
  const proto =
    el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) setter.call(el, value);
  else el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.setSelectionRange(value.length, value.length);
}

/**
 * Append `draft` to the composer and leave the caret after it. Returns true when the text is
 * verifiably in the composer. Tries, in order: a native value write (textarea), a synthetic paste
 * (ProseMirror, Quill and most rich editors handle paste themselves), then insertText.
 * Never presses Enter, clicks Send or submits a form.
 */
export async function insertDraft(composer: HTMLElement, draft: string): Promise<boolean> {
  const probe = probeOf(draft);
  const has = () => normalize(composerText(composer)).includes(probe);
  composer.focus({ preventScroll: true });

  if (composer instanceof HTMLTextAreaElement || composer instanceof HTMLInputElement) {
    const before = composer.value.trimEnd();
    setTextareaValue(composer, before ? `${before}\n\n${draft}` : draft);
    return has();
  }

  const before = normalize(composerText(composer));
  const text = before ? `\n\n${draft}` : draft;
  // Some editors trim the end of pasted text (Gemini drops trailing line breaks and spaces), which
  // would leave the caret at the end of the quote line and run the user's words into it. A
  // non-breaking space at the very end survives the trim and is deleted again right after, leaving
  // the caret on its own line after the quote.
  const guard = /\s$/.test(text);
  caretToEnd(composer);
  try {
    const data = new DataTransfer();
    data.setData("text/plain", guard ? `${text}${NBSP}` : text);
    composer.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  } catch {
    /* ClipboardEvent construction unsupported: fall through */
  }
  await wait(40);
  if (has()) {
    if (guard) await dropTrailingGuard(composer);
    return true;
  }
  // The editor took the paste its own way (or the user is already editing): never insert twice.
  if (normalize(composerText(composer)) !== before) return false;

  caretToEnd(composer);
  try {
    composer.ownerDocument.execCommand("insertText", false, text);
  } catch {
    /* not supported */
  }
  await wait(40);
  return has();
}
