import {
  parseClientMessage,
  parseServerMessage,
  parseCommandResult,
  LIMITS,
  normalizePairingCode,
  generatePairingCode,
  extensionIdFromOrigin,
  sha256Hex,
  timingSafeEqualHex,
  formatPairingCode,
  isValidPairingCode,
  generateNonce,
  pairingCodeKey,
  pairServerProof,
  pairClientProof,
  deriveDeviceKeyBytes,
  importHmacKey,
  authServerProof,
  authClientProof,
  extensionIdFromManifestKey,
  EXTENSION_MANIFEST_KEY,
  ALLOWED_EXTENSION_IDS,
  isAllowedExtensionId,
} from "./index";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const status = {
  platform: "chatgpt", adapterStatus: "ready", attached: true, mode: "lock", followPaused: false,
  questionCount: 3, conversationKey: "abc", conversationTitle: null, navigatorVisible: true, issues: [],
};

describe("protocol", () => {
  it("accepts a valid HELLO and rejects extra fields", () => {
    const hello = { v: 1, type: "HELLO", id: "1", deviceId: "dev1", clientNonce: generateNonce(), protocolVersions: [1], extensionVersion: "0.1.0" };
    expect(parseClientMessage(JSON.stringify(hello))).not.toBeNull();
    expect(parseClientMessage(JSON.stringify({ ...hello, path: "/etc/passwd" }))).toBeNull();
    // The old bearer-token HELLO is gone.
    expect(parseClientMessage(JSON.stringify({ ...hello, deviceToken: "x".repeat(43) }))).toBeNull();
  });
  it("validates the handshake frames", () => {
    const proof = "a".repeat(64);
    expect(parseClientMessage(JSON.stringify({ v: 1, type: "PAIR_INIT", id: "1", clientNonce: generateNonce(), clientName: "Chrome", extensionVersion: "0.1.0" }))).not.toBeNull();
    expect(parseClientMessage(JSON.stringify({ v: 1, type: "PAIR_INIT", id: "1", clientNonce: "short", clientName: "Chrome", extensionVersion: "0.1.0" }))).toBeNull();
    expect(parseClientMessage(JSON.stringify({ v: 1, type: "PAIR_CONFIRM", id: "2", replyTo: "x", clientProof: proof }))).not.toBeNull();
    expect(parseClientMessage(JSON.stringify({ v: 1, type: "PAIR_CONFIRM", id: "2", replyTo: "x", clientProof: "ZZ" }))).toBeNull();
    expect(parseClientMessage(JSON.stringify({ v: 1, type: "AUTH", id: "3", replyTo: "x", clientProof: proof }))).not.toBeNull();
    expect(parseServerMessage(JSON.stringify({ v: 1, type: "PAIR_CHALLENGE", id: "4", replyTo: "1", serverNonce: generateNonce(), serverProof: proof }))).not.toBeNull();
    expect(parseServerMessage(JSON.stringify({ v: 1, type: "AUTH_CHALLENGE", id: "5", replyTo: "1", serverNonce: generateNonce(), serverProof: proof }))).not.toBeNull();
    // PAIR_ACCEPTED carries no secret.
    expect(parseServerMessage(JSON.stringify({ v: 1, type: "PAIR_ACCEPTED", id: "6", replyTo: "2", deviceId: "d", desktopName: "Mac" }))).not.toBeNull();
    expect(parseServerMessage(JSON.stringify({ v: 1, type: "PAIR_ACCEPTED", id: "6", replyTo: "2", deviceId: "d", desktopName: "Mac", deviceToken: "x".repeat(43) }))).toBeNull();
    // A single rejection reason, so a prober can't tell whether pairing is open.
    expect(parseServerMessage(JSON.stringify({ v: 1, type: "PAIR_REJECTED", id: "7", replyTo: "2", reason: "not-pairing" }))).toBeNull();
    expect(parseServerMessage(JSON.stringify({ v: 1, type: "PAIR_REJECTED", id: "7", replyTo: "2", reason: "rejected" }))).not.toBeNull();
  });
  it("BOOKMARKS_CHANGED carries a count, not bookmark text", () => {
    expect(parseClientMessage(JSON.stringify({ v: 1, type: "EVENT", id: "9", event: { type: "BOOKMARKS_CHANGED", count: 3 } }))).not.toBeNull();
    expect(parseClientMessage(JSON.stringify({ v: 1, type: "EVENT", id: "9", event: { type: "BOOKMARKS_CHANGED", bookmarks: [] } }))).toBeNull();
  });
  it("rejects unknown types, bad JSON, wrong version and oversized frames", () => {
    expect(parseClientMessage(JSON.stringify({ v: 1, type: "EXEC", id: "1", cmd: "rm" }))).toBeNull();
    expect(parseClientMessage("{not json")).toBeNull();
    expect(parseClientMessage(JSON.stringify({ v: 2, type: "PING", id: "1" }))).toBeNull();
    const big = JSON.stringify({ v: 1, type: "PING", id: "1", pad: "x".repeat(LIMITS.maxMessageBytes) });
    expect(parseClientMessage(big)).toBeNull();
  });
  it("validates events and commands", () => {
    expect(parseClientMessage(JSON.stringify({ v: 1, type: "EVENT", id: "2", event: { type: "STATUS", status } }))).not.toBeNull();
    expect(parseServerMessage(JSON.stringify({ v: 1, type: "COMMAND", id: "3", command: { type: "SET_READING_MODE", mode: "follow" } }))).not.toBeNull();
    expect(parseServerMessage(JSON.stringify({ v: 1, type: "COMMAND", id: "3", command: { type: "SET_READING_MODE", mode: "turbo" } }))).toBeNull();
  });
  it("validates command results per command", () => {
    expect(parseCommandResult("GET_STATUS", status).ok).toBe(true);
    expect(parseCommandResult("GET_STATUS", { ...status, mode: "x" })).toEqual({ ok: false });
    expect(parseCommandResult("DELETE_BOOKMARK", { deleted: true })).toEqual({ ok: true, value: { deleted: true } });
    // A valid null is distinguishable from an invalid payload.
    expect(parseCommandResult("GET_CONVERSATION_INDEX", null)).toEqual({ ok: true, value: null });
    expect(parseCommandResult("GET_CONVERSATION_INDEX", 42)).toEqual({ ok: false });
  });
});

describe("pairing helpers", () => {
  it("generates 12-char codes from the unambiguous alphabet", () => {
    for (let i = 0; i < 50; i++) {
      const code = generatePairingCode();
      expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{12}$/);
      expect(isValidPairingCode(code)).toBe(true);
    }
    expect(formatPairingCode("ABCD2345WXYZ")).toBe("ABCD-2345-WXYZ");
    expect(isValidPairingCode("ABCD")).toBe(false);
  });
  it("normalizes typed codes", () => {
    expect(normalizePairingCode(" abcd-efgo ")).toBe("ABCDEFG0");
    expect(normalizePairingCode("il")).toBe("11");
  });
  it("extracts extension ids from origins", () => {
    expect(extensionIdFromOrigin("chrome-extension://abcdefghijklmnopabcdefghijklmnop")).toBe("abcdefghijklmnopabcdefghijklmnop");
    expect(extensionIdFromOrigin("https://evil.example")).toBeNull();
    expect(extensionIdFromOrigin(undefined)).toBeNull();
  });
  it("hashes and compares", async () => {
    const a = await sha256Hex("token");
    expect(a).toHaveLength(64);
    expect(timingSafeEqualHex(a, await sha256Hex("token"))).toBe(true);
    expect(timingSafeEqualHex(a, await sha256Hex("other"))).toBe(false);
  });
});

describe("handshake crypto", () => {
  it("pairing: both sides agree only with the same code, and proofs are direction-bound", async () => {
    const code = generatePairingCode();
    const cN = generateNonce();
    const sN = generateNonce();
    const desktop = await pairingCodeKey(code);
    const ext = await pairingCodeKey(formatPairingCode(code).toLowerCase());
    expect(await pairServerProof(ext, cN, sN)).toBe(await pairServerProof(desktop, cN, sN));
    expect(await pairClientProof(ext, cN, sN)).toBe(await pairClientProof(desktop, cN, sN));
    // A server proof can't be replayed as a client proof.
    expect(await pairServerProof(desktop, cN, sN)).not.toBe(await pairClientProof(desktop, cN, sN));
    // Wrong code or different nonces → different proofs.
    const wrong = await pairingCodeKey(generatePairingCode());
    expect(await pairServerProof(wrong, cN, sN)).not.toBe(await pairServerProof(desktop, cN, sN));
    expect(await pairServerProof(desktop, generateNonce(), sN)).not.toBe(await pairServerProof(desktop, cN, sN));
    // Same device key on both sides, 32 bytes.
    const kd = await deriveDeviceKeyBytes(desktop, cN, sN);
    const ke = await deriveDeviceKeyBytes(ext, cN, sN);
    expect(kd).toHaveLength(32);
    expect(Array.from(kd)).toEqual(Array.from(ke));
  });
  it("auth: proofs depend on the key, the device and both nonces", async () => {
    const raw = await deriveDeviceKeyBytes(await pairingCodeKey(generatePairingCode()), generateNonce(), generateNonce());
    const key = await importHmacKey(raw);
    const other = await importHmacKey(new Uint8Array(32));
    const cN = generateNonce();
    const sN = generateNonce();
    const p = await authServerProof(key, "dev1", cN, sN);
    expect(p).toMatch(/^[0-9a-f]{64}$/);
    expect(await authServerProof(await importHmacKey(raw), "dev1", cN, sN)).toBe(p);
    expect(await authServerProof(other, "dev1", cN, sN)).not.toBe(p);
    expect(await authServerProof(key, "dev2", cN, sN)).not.toBe(p);
    expect(await authClientProof(key, "dev1", cN, sN)).not.toBe(p);
    // The extension's key is non-extractable.
    await expect(globalThis.crypto.subtle.exportKey("raw", key)).rejects.toThrow();
  });
  it("pins the extension id to the manifest key", async () => {
    const manifest = JSON.parse(
      readFileSync(resolve(__dirname, "../../../apps/extension/manifest/manifest.json"), "utf8"),
    ) as { key: string };
    expect(manifest.key).toBe(EXTENSION_MANIFEST_KEY);
    const id = await extensionIdFromManifestKey(EXTENSION_MANIFEST_KEY);
    expect(ALLOWED_EXTENSION_IDS).toContain(id);
    expect(isAllowedExtensionId(id)).toBe(true);
    expect(isAllowedExtensionId("abcdefghijklmnopabcdefghijklmnop")).toBe(false);
    expect(isAllowedExtensionId(null)).toBe(false);
  });
});
