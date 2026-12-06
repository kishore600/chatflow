// Pairing-code and token helpers. Uses Web Crypto, available in Node ≥ 20, Electron and MV3.

/** Crockford base32 without ambiguous letters (no I, L, O, U). */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

function randomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  globalThis.crypto.getRandomValues(out);
  return out;
}

export const PAIRING_CODE_LENGTH = 12;

/** 12 characters = 60 bits. Display as XXXX-XXXX-XXXX. */
export function generatePairingCode(): string {
  // 256 is a multiple of 32, so `b % 32` is uniform.
  return Array.from(randomBytes(PAIRING_CODE_LENGTH), (b) => ALPHABET[b % 32]).join("");
}

export function formatPairingCode(code: string): string {
  return code.length === PAIRING_CODE_LENGTH ? (code.match(/.{1,4}/g) ?? [code]).join("-") : code;
}

/** True when a normalized code has the right length and alphabet. */
export function isValidPairingCode(code: string): boolean {
  return code.length === PAIRING_CODE_LENGTH && [...code].every((c) => ALPHABET.includes(c));
}

/** Accepts what a person might type: lower case, spaces, dashes, O for 0, I/L for 1. */
export function normalizePairingCode(input: string): string {
  return input
    .toUpperCase()
    .replace(/[\s-]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1")
    .replace(/U/g, "V");
}

/** 32 random bytes, base64url. */
export function generateToken(): string {
  return base64url(randomBytes(32));
}

/** 32 random bytes, base64url (43 chars). Used once per handshake. */
export function generateNonce(): string {
  return base64url(randomBytes(32));
}

export function generateId(): string {
  return base64url(randomBytes(12));
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Constant-time string comparison for equal-length hex digests. */
export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function base64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Origin of an extension WebSocket handshake → extension id, or null if not an extension. */
export function extensionIdFromOrigin(origin: string | undefined): string | null {
  const m = /^chrome-extension:\/\/([a-p]{32})$/.exec(origin ?? "");
  return m ? m[1]! : null;
}

// ---- handshake crypto (see protocol.ts header) ----------------------------------------
//
// Pairing proves both sides know the one-time code; the desktop proves it first, so a fake
// server on the ChatFlow ports learns nothing derived from the code. Both sides then derive the
// same 32-byte device key. Later connections prove knowledge of that key both ways; no secret
// ever crosses the socket.

const enc = new TextEncoder();
const subtle = () => globalThis.crypto.subtle;

export const HANDSHAKE_LABELS = {
  pairServer: "chatflow/v1/pair/server",
  pairClient: "chatflow/v1/pair/client",
  deviceKey: "chatflow/v1/device-key",
  authServer: "chatflow/v1/auth/server",
  authClient: "chatflow/v1/auth/client",
} as const;

function toHex(bytes: ArrayBuffer | Uint8Array): string {
  return Array.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

export function hexToBytes(hex: string): Uint8Array {
  if (!/^(?:[0-9a-f]{2})*$/i.test(hex)) throw new Error("invalid hex");
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  return toHex(bytes);
}

/** Import raw bytes as an HMAC-SHA256 key. Non-extractable unless asked. */
export function importHmacKey(raw: Uint8Array, extractable = false): Promise<CryptoKey> {
  return subtle().importKey("raw", raw as BufferSource, { name: "HMAC", hash: "SHA-256" }, extractable, ["sign"]);
}

/** HMAC key for a pairing code (normalized). */
export function pairingCodeKey(code: string): Promise<CryptoKey> {
  return importHmacKey(enc.encode(normalizePairingCode(code)));
}

async function hmac(key: CryptoKey, parts: string[]): Promise<Uint8Array> {
  return new Uint8Array(await subtle().sign("HMAC", key, enc.encode(parts.join("|"))));
}

export async function hmacHex(key: CryptoKey, parts: string[]): Promise<string> {
  return toHex(await hmac(key, parts));
}

/** Desktop → extension during pairing: proves the desktop shows this code. */
export const pairServerProof = (codeKey: CryptoKey, clientNonce: string, serverNonce: string) =>
  hmacHex(codeKey, [HANDSHAKE_LABELS.pairServer, clientNonce, serverNonce]);

/** Extension → desktop during pairing: proves the user typed this code. */
export const pairClientProof = (codeKey: CryptoKey, clientNonce: string, serverNonce: string) =>
  hmacHex(codeKey, [HANDSHAKE_LABELS.pairClient, clientNonce, serverNonce]);

/** The shared 32-byte device key both sides derive after a successful pairing. */
export const deriveDeviceKeyBytes = (codeKey: CryptoKey, clientNonce: string, serverNonce: string) =>
  hmac(codeKey, [HANDSHAKE_LABELS.deviceKey, clientNonce, serverNonce]);

/** Desktop → extension on reconnect: proves the desktop holds this device's key. */
export const authServerProof = (deviceKey: CryptoKey, deviceId: string, clientNonce: string, serverNonce: string) =>
  hmacHex(deviceKey, [HANDSHAKE_LABELS.authServer, deviceId, clientNonce, serverNonce]);

/** Extension → desktop on reconnect: proves the extension holds this device's key. */
export const authClientProof = (deviceKey: CryptoKey, deviceId: string, clientNonce: string, serverNonce: string) =>
  hmacHex(deviceKey, [HANDSHAKE_LABELS.authClient, deviceId, clientNonce, serverNonce]);

/** A believable but useless proof, for answering when no pairing window is open. */
export function decoyProof(): string {
  return toHex(randomBytes(32));
}

// ---- extension identity ---------------------------------------------------------------

/**
 * Chrome extension id from the manifest `key` (base64 DER SubjectPublicKeyInfo):
 * first 16 bytes of SHA-256(DER), each hex digit 0–f mapped to a–p.
 */
export async function extensionIdFromManifestKey(keyBase64: string): Promise<string> {
  const der = Uint8Array.from(atob(keyBase64), (c) => c.charCodeAt(0));
  const digest = toHex(await subtle().digest("SHA-256", der)).slice(0, 32);
  return [...digest].map((h) => String.fromCharCode(97 + parseInt(h, 16))).join("");
}
