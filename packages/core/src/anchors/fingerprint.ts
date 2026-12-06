/**
 * Short, non-reversible block fingerprints (spec §7.1 "Reading anchor model").
 *
 * Format: `<fnv1a-32 hex>:<prefix length>`. The prefix length lets a block that has
 * grown since capture (streaming) still match: validation re-hashes only the first
 * `prefix length` normalized characters of the candidate. No text is ever stored.
 */

export const FINGERPRINT_PREFIX_CHARS = 200;

export function normalizeText(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

export function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Returns undefined for blocks with no readable text (images, empty nodes). */
export function fingerprintText(text: string): string | undefined {
  const prefix = normalizeText(text).slice(0, FINGERPRINT_PREFIX_CHARS);
  if (prefix.length === 0) return undefined;
  return `${fnv1a32(prefix).toString(16).padStart(8, "0")}:${prefix.length}`;
}

export function fingerprintElement(el: Element): string | undefined {
  return fingerprintText(el.textContent ?? "");
}

/** True if the element's text (possibly grown since capture) still matches the fingerprint. */
export function matchesFingerprint(el: Element, fingerprint: string): boolean {
  const sep = fingerprint.lastIndexOf(":");
  if (sep <= 0) return fingerprintElement(el) === fingerprint;
  const length = Number(fingerprint.slice(sep + 1));
  if (!Number.isFinite(length) || length <= 0) return false;
  const prefix = normalizeText(el.textContent ?? "").slice(0, length);
  if (prefix.length !== length) return false;
  return `${fnv1a32(prefix).toString(16).padStart(8, "0")}:${length}` === fingerprint;
}
