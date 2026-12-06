export {
  DEFAULT_READING_LINE_OFFSET,
  captureAnchor,
  findMessageAtReadingLine,
  getReadingLine,
  resolveAnchor,
} from "./anchor";
export type { AnchorContext, CapturedAnchor, ResolveHints, ResolveKind, ResolvedAnchor } from "./anchor";
export {
  FINGERPRINT_PREFIX_CHARS,
  fingerprintElement,
  fingerprintText,
  fnv1a32,
  matchesFingerprint,
  normalizeText,
} from "./fingerprint";
