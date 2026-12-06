export const KEYS = {
  settings: "settings",
  bookmarks: "bookmarks",
  history: "history",
  desktopLink: "desktopLink",
  pendingJump: "pendingJump",
  followUps: "followUps",
} as const;

/** Read-modify-write on chrome.storage has no transactions; serialize within one context. */
let chain: Promise<unknown> = Promise.resolve();
export function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.catch(() => undefined);
  return run;
}

export function excerpt(text: string | null | undefined, max = 120): string {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

/** 12 random bytes, base64url (same shape as @chatflow/messaging generateId, without importing zod). */
export function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
