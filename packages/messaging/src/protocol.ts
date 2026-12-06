/**
 * ChatFlow desktop ⇄ extension protocol, version 1 (SPEC §8.3–8.4).
 *
 * Transport: WebSocket on 127.0.0.1 only. The desktop is the server; the extension's
 * service worker is the client. Every frame is JSON, at most LIMITS.maxMessageBytes,
 * and is validated with the strict schemas below before anything acts on it.
 *
 * Authentication is mutual and no secret ever crosses the socket. Any local process could
 * listen on the ChatFlow ports, so the extension never sends anything derived from a secret
 * until the desktop has proven it holds that secret first. Helpers live in pairing.ts.
 *
 *   1. Pairing. The user clicks "Pair" in the desktop app, which shows a 12-character one-time
 *      code (valid LIMITS.pairingCodeTtlMs). The user types it into the extension.
 *        C → PAIR_INIT{clientNonce}
 *        S → PAIR_CHALLENGE{serverNonce, serverProof = HMAC(code, pair/server|cN|sN)}
 *            (with no pairing window open, the server answers with a random decoy proof, so
 *            an outsider can't tell whether pairing is open)
 *        C checks serverProof; on mismatch it closes and tells the user the code didn't match.
 *        C → PAIR_CONFIRM{clientProof = HMAC(code, pair/client|cN|sN)}
 *        S → PAIR_ACCEPTED{deviceId} or PAIR_REJECTED
 *      Both sides derive deviceKey = HMAC(code, device-key|cN|sN). The desktop keeps it
 *      encrypted with the OS keychain (Electron safeStorage); the extension keeps it as a
 *      non-extractable CryptoKey in IndexedDB. Each PAIR_INIT counts toward
 *      LIMITS.maxPairingAttempts, which bounds offline guessing from collected proofs.
 *   2. Reconnect.
 *        C → HELLO{deviceId, clientNonce}
 *        S → AUTH_CHALLENGE{serverNonce, serverProof = HMAC(deviceKey, auth/server|id|cN|sN)}
 *        C checks serverProof; on mismatch it closes without answering.
 *        C → AUTH{clientProof = HMAC(deviceKey, auth/client|id|cN|sN)}
 *        S → WELCOME{sessionId, sessionExpiresAt} or AUTH_FAILED
 *   3. Authenticated traffic: server → COMMAND (client answers with RESULT, same id);
 *      client → EVENT (fire-and-forget); client → PING, server → PONG every LIMITS.heartbeatMs
 *      (this also keeps the MV3 service worker alive while connected).
 *   4. Revocation: desktop "Unpair" → server sends REVOKED and closes; client deletes its key.
 *
 * Socket rules: after PAIR_ACCEPTED the same socket stays open and the client runs the HELLO
 * exchange on it. After PAIR_REJECTED or AUTH_FAILED the server closes with
 * CLOSE_CODES.authFailed, so every retry is a new connection. The server checks the Host header
 * and that the Origin is chrome-extension://<an allowed id> at the HTTP upgrade, before any frame.
 *
 * Privacy: conversation text reaches the desktop only for features the user invokes there
 * (opening the navigator, listing bookmarks). Events carry counts and keys, never text; the
 * conversation title in STATUS is sent only when the user enables it in the extension.
 *
 * Anything else — an unknown type, a frame out of handshake order, a bad schema, an oversized
 * frame, or exceeding the rate limit — closes the socket with a policy code.
 * The protocol has no file paths, shell commands or code-execution messages by design.
 */
import { z } from "zod";

export const PROTOCOL_VERSION = 1 as const;

/** The desktop listens on the first free port; the extension tries them in order. */
export const DEFAULT_PORTS = [47615, 47616, 47617] as const;

export const LIMITS = {
  maxMessageBytes: 64 * 1024,
  maxMessagesPerSecond: 40,
  /** Close sockets that haven't finished the handshake within this time. */
  authTimeoutMs: 10_000,
  /** Close authenticated sockets with no traffic (heartbeats count). */
  idleTimeoutMs: 75_000,
  heartbeatMs: 20_000,
  pairingCodeTtlMs: 5 * 60_000,
  /** Wrong codes before the current pairing code is invalidated. */
  maxPairingAttempts: 5,
  sessionTtlMs: 12 * 60 * 60_000,
  requestTimeoutMs: 5_000,
  /** Authenticated sockets. A new one replaces the oldest. */
  maxConcurrentSockets: 4,
  /** Sockets still in the handshake. A new one evicts the oldest, so idle ones can't lock out the extension. */
  maxPendingSockets: 8,
} as const;

/** WebSocket close codes (4000–4999 are application-defined). */
export const CLOSE_CODES = {
  normal: 1000,
  policy: 1008,
  tooBig: 1009,
  authTimeout: 4001,
  authFailed: 4002,
  revoked: 4003,
  sessionExpired: 4004,
  rateLimited: 4005,
  idle: 4006,
  replaced: 4007,
} as const;

// ---- shared value schemas -----------------------------------------------------

const id = z.string().min(1).max(64);
const shortText = (max: number) => z.string().max(max);
export const PlatformIdSchema = z.enum(["chatgpt", "claude", "gemini", "notebooklm"]);
export const ReadingModeSchema = z.enum(["lock", "follow", "manual"]);
export const AdapterStatusSchema = z.enum(["ready", "degraded", "unsupported"]);
export const BookmarkKindSchema = z.enum(["question", "answer", "anchor"]);

/** Status of the active supported tab. No conversation text except an optional title. */
export const ActiveTabStatusSchema = z.strictObject({
  /** null when the active tab is not a supported site (or no tab is active). */
  platform: PlatformIdSchema.nullable(),
  adapterStatus: AdapterStatusSchema,
  adapterVersion: shortText(32).optional(),
  attached: z.boolean(),
  mode: ReadingModeSchema,
  followPaused: z.boolean(),
  questionCount: z.number().int().min(0).max(100_000),
  conversationKey: shortText(200).nullable(),
  conversationTitle: shortText(200).nullable(),
  navigatorVisible: z.boolean(),
  issues: z.array(shortText(200)).max(20),
});
export type ActiveTabStatus = z.infer<typeof ActiveTabStatusSchema>;

export const QuestionEntrySchema = z.strictObject({
  key: shortText(200),
  ordinal: z.number().int().min(0),
  label: shortText(160),
});

/** Sent only when the user opens the desktop navigator (a user-requested feature). */
export const ConversationIndexSchema = z.strictObject({
  platform: PlatformIdSchema,
  conversationKey: shortText(200),
  title: shortText(200).nullable(),
  questions: z.array(QuestionEntrySchema).max(5_000),
  activeKey: shortText(200).nullable(),
});
export type ConversationIndex = z.infer<typeof ConversationIndexSchema>;

export const BookmarkSchema = z.strictObject({
  id,
  kind: BookmarkKindSchema,
  platform: PlatformIdSchema,
  conversationKey: shortText(200),
  messageKey: shortText(200),
  conversationPath: shortText(500).optional(),
  conversationTitle: shortText(200).optional(),
  title: shortText(200).optional(),
  label: shortText(300).optional(),
  note: shortText(2_000).optional(),
  createdAt: z.number(),
  updatedAt: z.number().optional(),
  anchor: z
    .strictObject({
      blockIndex: z.number().int().min(0).optional(),
      textFingerprint: shortText(64).optional(),
      viewportOffset: z.number(),
      messageOrdinal: z.number().int().min(0).optional(),
    })
    .optional(),
});

// ---- commands (desktop → extension) ---------------------------------------------

export const DesktopCommandSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("GET_STATUS") }),
  z.strictObject({ type: z.literal("SET_READING_MODE"), mode: ReadingModeSchema }),
  z.strictObject({ type: z.literal("TOGGLE_READING_LOCK") }),
  z.strictObject({ type: z.literal("JUMP_TO_LATEST") }),
  z.strictObject({ type: z.literal("TOGGLE_NAVIGATOR") }),
  z.strictObject({ type: z.literal("PREVIOUS_QUESTION") }),
  z.strictObject({ type: z.literal("NEXT_QUESTION") }),
  z.strictObject({ type: z.literal("JUMP_TO_MESSAGE"), messageKey: shortText(200) }),
  z.strictObject({ type: z.literal("GET_CONVERSATION_INDEX") }),
  z.strictObject({ type: z.literal("BOOKMARK_CURRENT") }),
  z.strictObject({ type: z.literal("LIST_BOOKMARKS") }),
  z.strictObject({ type: z.literal("JUMP_TO_BOOKMARK"), bookmarkId: id }),
  z.strictObject({
    type: z.literal("UPDATE_BOOKMARK"),
    bookmarkId: id,
    note: shortText(2_000).optional(),
    title: shortText(200).optional(),
  }),
  z.strictObject({ type: z.literal("DELETE_BOOKMARK"), bookmarkId: id }),
  /** Focuses the provider's own composer. Never types or submits. */
  z.strictObject({ type: z.literal("FOCUS_COMPOSER") }),
]);
export type DesktopCommand = z.infer<typeof DesktopCommandSchema>;

/** What each command's successful RESULT payload contains. */
export interface CommandResultMap {
  GET_STATUS: ActiveTabStatus;
  SET_READING_MODE: ActiveTabStatus;
  TOGGLE_READING_LOCK: ActiveTabStatus;
  JUMP_TO_LATEST: ActiveTabStatus;
  TOGGLE_NAVIGATOR: ActiveTabStatus;
  PREVIOUS_QUESTION: ActiveTabStatus;
  NEXT_QUESTION: ActiveTabStatus;
  JUMP_TO_MESSAGE: ActiveTabStatus;
  GET_CONVERSATION_INDEX: ConversationIndex | null;
  BOOKMARK_CURRENT: z.infer<typeof BookmarkSchema> | null;
  LIST_BOOKMARKS: z.infer<typeof BookmarkSchema>[];
  JUMP_TO_BOOKMARK: ActiveTabStatus;
  UPDATE_BOOKMARK: z.infer<typeof BookmarkSchema> | null;
  DELETE_BOOKMARK: { deleted: boolean };
  FOCUS_COMPOSER: { focused: boolean };
}

export const CommandErrorCodeSchema = z.enum([
  "no-supported-tab",
  "not-attached",
  "not-found",
  "unsupported",
  "timeout",
  "internal",
]);
export type CommandErrorCode = z.infer<typeof CommandErrorCodeSchema>;

// ---- events (extension → desktop) -----------------------------------------------

export const ExtensionEventSchema = z.discriminatedUnion("type", [
  /** Sent on connect and whenever the active tab, mode, or adapter status changes. */
  z.strictObject({ type: z.literal("STATUS"), status: ActiveTabStatusSchema }),
  /** Questions were added/removed. Carries a count, never text. */
  z.strictObject({
    type: z.literal("CONVERSATION_UPDATED"),
    platform: PlatformIdSchema,
    conversationKey: shortText(200),
    questionCount: z.number().int().min(0),
  }),
  z.strictObject({ type: z.literal("READING_ANCHOR_UPDATED"), messageKey: shortText(200).nullable() }),
  /** Bookmarks changed. A count only; the desktop asks with LIST_BOOKMARKS when it shows them. */
  z.strictObject({ type: z.literal("BOOKMARKS_CHANGED"), count: z.number().int().min(0).max(100_000) }),
]);
export type ExtensionEvent = z.infer<typeof ExtensionEventSchema>;

// ---- frames -----------------------------------------------------------------------

// Plain union: RESULT has two shapes (ok true/false), which a discriminated union disallows.
const nonce = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const proof = z.string().regex(/^[0-9a-f]{64}$/);

export const ClientMessageSchema = z.union([
  z.strictObject({
    v: z.literal(1),
    type: z.literal("PAIR_INIT"),
    id,
    clientNonce: nonce,
    clientName: shortText(80),
    extensionVersion: shortText(32),
  }),
  z.strictObject({ v: z.literal(1), type: z.literal("PAIR_CONFIRM"), id, replyTo: id, clientProof: proof }),
  z.strictObject({
    v: z.literal(1),
    type: z.literal("HELLO"),
    id,
    deviceId: id,
    clientNonce: nonce,
    protocolVersions: z.array(z.number().int()).min(1).max(8),
    extensionVersion: shortText(32),
  }),
  z.strictObject({ v: z.literal(1), type: z.literal("AUTH"), id, replyTo: id, clientProof: proof }),
  z.strictObject({ v: z.literal(1), type: z.literal("PING"), id }),
  z.strictObject({ v: z.literal(1), type: z.literal("EVENT"), id, event: ExtensionEventSchema }),
  z.strictObject({
    v: z.literal(1),
    type: z.literal("RESULT"),
    id,
    replyTo: id,
    ok: z.literal(true),
    // Validated per command by the receiver with parseCommandResult().
    payload: z.unknown(),
  }),
  z.strictObject({
    v: z.literal(1),
    type: z.literal("RESULT"),
    id,
    replyTo: id,
    ok: z.literal(false),
    error: z.strictObject({ code: CommandErrorCodeSchema, message: shortText(300) }),
  }),
]);
export type ClientMessage = z.infer<typeof ClientMessageSchema>;

export const ServerMessageSchema = z.discriminatedUnion("type", [
  z.strictObject({
    v: z.literal(1),
    type: z.literal("PAIR_CHALLENGE"),
    id,
    replyTo: id,
    serverNonce: nonce,
    serverProof: proof,
  }),
  z.strictObject({
    v: z.literal(1),
    type: z.literal("PAIR_ACCEPTED"),
    id,
    replyTo: id,
    deviceId: id,
    desktopName: shortText(80),
  }),
  z.strictObject({
    v: z.literal(1),
    type: z.literal("PAIR_REJECTED"),
    id,
    replyTo: id,
    /** One reason for a wrong, expired or absent code, so a prober learns nothing. */
    reason: z.enum(["rejected", "too-many-attempts"]),
  }),
  z.strictObject({
    v: z.literal(1),
    type: z.literal("AUTH_CHALLENGE"),
    id,
    replyTo: id,
    serverNonce: nonce,
    serverProof: proof,
  }),
  z.strictObject({
    v: z.literal(1),
    type: z.literal("WELCOME"),
    id,
    replyTo: id,
    sessionId: id,
    sessionExpiresAt: z.number(),
    protocolVersion: z.literal(1),
    desktopVersion: shortText(32),
  }),
  z.strictObject({
    v: z.literal(1),
    type: z.literal("AUTH_FAILED"),
    id,
    replyTo: id,
    reason: z.enum(["unknown-device", "bad-proof", "unsupported-version"]),
  }),
  z.strictObject({ v: z.literal(1), type: z.literal("PONG"), id, replyTo: id }),
  z.strictObject({ v: z.literal(1), type: z.literal("COMMAND"), id, command: DesktopCommandSchema }),
  z.strictObject({ v: z.literal(1), type: z.literal("REVOKED"), id }),
]);
export type ServerMessage = z.infer<typeof ServerMessageSchema>;

/** Distributive Omit so discriminated unions survive. */
export type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

function parseFrame<T>(schema: z.ZodType<T>, raw: unknown): T | null {
  let text: string;
  if (typeof raw === "string") text = raw;
  else if (raw instanceof ArrayBuffer) text = new TextDecoder().decode(raw);
  else if (ArrayBuffer.isView(raw)) text = new TextDecoder().decode(raw);
  else return null;
  if (byteLength(text) > LIMITS.maxMessageBytes) return null;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  const result = schema.safeParse(json);
  return result.success ? result.data : null;
}

export function byteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

/** Desktop side: parse a frame received from the extension. null = reject. */
export const parseClientMessage = (raw: unknown) => parseFrame(ClientMessageSchema, raw);
/** Extension side: parse a frame received from the desktop. null = reject. */
export const parseServerMessage = (raw: unknown) => parseFrame(ServerMessageSchema, raw);

const RESULT_SCHEMAS: { [K in keyof CommandResultMap]: z.ZodType<CommandResultMap[K]> } = {
  GET_STATUS: ActiveTabStatusSchema,
  SET_READING_MODE: ActiveTabStatusSchema,
  TOGGLE_READING_LOCK: ActiveTabStatusSchema,
  JUMP_TO_LATEST: ActiveTabStatusSchema,
  TOGGLE_NAVIGATOR: ActiveTabStatusSchema,
  PREVIOUS_QUESTION: ActiveTabStatusSchema,
  NEXT_QUESTION: ActiveTabStatusSchema,
  JUMP_TO_MESSAGE: ActiveTabStatusSchema,
  GET_CONVERSATION_INDEX: ConversationIndexSchema.nullable(),
  BOOKMARK_CURRENT: BookmarkSchema.nullable(),
  LIST_BOOKMARKS: z.array(BookmarkSchema).max(5_000),
  JUMP_TO_BOOKMARK: ActiveTabStatusSchema,
  UPDATE_BOOKMARK: BookmarkSchema.nullable(),
  DELETE_BOOKMARK: z.strictObject({ deleted: z.boolean() }),
  FOCUS_COMPOSER: z.strictObject({ focused: z.boolean() }),
};

export type ParsedResult<T> = { ok: true; value: T } | { ok: false };

/**
 * Desktop side: validate a RESULT payload for the command that was sent.
 * `ok: false` means the payload was invalid; a valid `null` payload is `{ ok: true, value: null }`.
 */
export function parseCommandResult<K extends keyof CommandResultMap>(
  type: K,
  payload: unknown,
): ParsedResult<CommandResultMap[K]> {
  const r = RESULT_SCHEMAS[type].safeParse(payload);
  return r.success ? { ok: true, value: r.data } : { ok: false };
}

/** Desktop side: validate a command before sending (e.g. one that came over IPC from a renderer). */
export function parseDesktopCommand(value: unknown): DesktopCommand | null {
  const r = DesktopCommandSchema.safeParse(value);
  return r.success ? r.data : null;
}
