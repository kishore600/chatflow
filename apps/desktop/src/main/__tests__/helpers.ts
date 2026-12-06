// Test helpers for the local service: real ws clients against a real server.
import { createServer } from "node:net";
import WebSocket from "ws";
import {
  ALLOWED_EXTENSION_IDS,
  authClientProof,
  authServerProof,
  deriveDeviceKeyBytes,
  generateNonce,
  importHmacKey,
  pairClientProof,
  pairServerProof,
  pairingCodeKey,
  parseServerMessage,
  timingSafeEqualHex,
  type ServerMessage,
} from "@chatflow/messaging";

/** The pinned extension id (manifest key). */
export const EXT_A = ALLOWED_EXTENSION_IDS[0]!;
/** Allowed only when passed as an extra id (development builds). */
export const EXT_B = "b".repeat(32);
/** Never allowed. */
export const EXT_C = "c".repeat(32);
export const originFor = (id: string) => `chrome-extension://${id}`;

export async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address() as { port: number };
      srv.close(() => resolve(port));
    });
  });
}

export interface CloseInfo {
  code: number;
  reason: string;
}

export class TestClient {
  private queue: ServerMessage[] = [];
  private waiters: ((m: ServerMessage) => void)[] = [];
  readonly closed: Promise<CloseInfo>;
  /** Frames that failed to parse as ServerMessage (should never happen). */
  invalid = 0;

  constructor(readonly ws: WebSocket) {
    this.closed = new Promise((resolve) => ws.on("close", (code, reason) => resolve({ code, reason: reason.toString() })));
    ws.on("message", (data) => {
      const msg = parseServerMessage(data as Buffer);
      if (!msg) {
        this.invalid++;
        return;
      }
      const w = this.waiters.shift();
      if (w) w(msg);
      else this.queue.push(msg);
    });
  }

  next(timeoutMs = 2_000): Promise<ServerMessage> {
    const queued = this.queue.shift();
    if (queued) return Promise.resolve(queued);
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("Timed out waiting for a message")), timeoutMs);
      this.waiters.push((m) => {
        clearTimeout(t);
        resolve(m);
      });
    });
  }

  send(frame: unknown): void {
    this.ws.send(typeof frame === "string" ? frame : JSON.stringify(frame));
  }

  close(): void {
    this.ws.close();
  }
}

export interface ConnectOptions {
  origin?: string | null;
  host?: string;
}

/** Resolves once open; rejects with the HTTP status on a refused handshake. */
export function connect(port: number, opts: ConnectOptions = {}): Promise<TestClient> {
  const origin = opts.origin === undefined ? originFor(EXT_A) : opts.origin;
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, {
    ...(origin ? { origin } : {}),
    ...(opts.host ? { headers: { Host: opts.host } } : {}),
  });
  const client = new TestClient(ws);
  return new Promise((resolve, reject) => {
    ws.once("open", () => resolve(client));
    ws.once("unexpected-response", (_req, res) => {
      reject(new Error(`HTTP ${res.statusCode}`));
      ws.terminate();
    });
    ws.once("error", (err) => reject(err));
  });
}

let seq = 0;
export const nextId = () => `t${++seq}`;

export const pairInit = (clientNonce = generateNonce()) => ({
  v: 1,
  type: "PAIR_INIT",
  id: nextId(),
  clientNonce,
  clientName: "Chrome on test",
  extensionVersion: "0.1.0",
});

export const pairConfirm = (replyTo: string, clientProof: string) => ({
  v: 1,
  type: "PAIR_CONFIRM",
  id: nextId(),
  replyTo,
  clientProof,
});

export const hello = (deviceId: string, clientNonce = generateNonce()) => ({
  v: 1,
  type: "HELLO",
  id: nextId(),
  deviceId,
  clientNonce,
  protocolVersions: [1],
  extensionVersion: "0.1.0",
});

export const auth = (replyTo: string, clientProof: string) => ({ v: 1, type: "AUTH", id: nextId(), replyTo, clientProof });

export const ping = () => ({ v: 1, type: "PING", id: nextId() });

export const VALID_STATUS = {
  platform: "chatgpt",
  adapterStatus: "ready",
  attached: true,
  mode: "lock",
  followPaused: false,
  questionCount: 3,
  conversationKey: "c1",
  conversationTitle: null,
  navigatorVisible: false,
  issues: [],
} as const;

export function expectType<T extends ServerMessage["type"]>(msg: ServerMessage, type: T): Extract<ServerMessage, { type: T }> {
  if (msg.type !== type) throw new Error(`Expected ${type}, got ${msg.type}`);
  return msg as Extract<ServerMessage, { type: T }>;
}

export const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** What the extension keeps after pairing: the device id and a non-extractable key. */
export interface DeviceCredentials {
  deviceId: string;
  key: CryptoKey;
  /** Raw bytes, only so tests can compare with what the desktop stored. */
  keyBytes: Uint8Array;
}

/**
 * The extension's side of pairing: PAIR_INIT, check the server's proof first, then PAIR_CONFIRM.
 * Mirrors what the real client must do, including refusing to answer a wrong server proof.
 */
export async function clientPair(
  c: TestClient,
  code: string,
): Promise<{ ok: true; creds: DeviceCredentials; accepted: Extract<ServerMessage, { type: "PAIR_ACCEPTED" }> } | { ok: false; reason: string }> {
  const init = pairInit();
  c.send(init);
  const first = await c.next();
  if (first.type === "PAIR_REJECTED") return { ok: false, reason: first.reason };
  const challenge = expectType(first, "PAIR_CHALLENGE");
  const codeKey = await pairingCodeKey(code);
  const expected = await pairServerProof(codeKey, init.clientNonce, challenge.serverNonce);
  if (!timingSafeEqualHex(expected, challenge.serverProof)) {
    c.close();
    return { ok: false, reason: "server-proof-mismatch" };
  }
  c.send(pairConfirm(challenge.id, await pairClientProof(codeKey, init.clientNonce, challenge.serverNonce)));
  const reply = await c.next();
  if (reply.type === "PAIR_REJECTED") return { ok: false, reason: reply.reason };
  const accepted = expectType(reply, "PAIR_ACCEPTED");
  const keyBytes = await deriveDeviceKeyBytes(codeKey, init.clientNonce, challenge.serverNonce);
  return { ok: true, accepted, creds: { deviceId: accepted.deviceId, key: await importHmacKey(keyBytes), keyBytes } };
}

/** The extension's side of reconnecting: HELLO, verify the server proof, then AUTH. */
export async function clientAuth(
  c: TestClient,
  creds: DeviceCredentials,
): Promise<ServerMessage | { serverProofMismatch: true }> {
  const h = hello(creds.deviceId);
  c.send(h);
  const challenge = expectType(await c.next(), "AUTH_CHALLENGE");
  const expected = await authServerProof(creds.key, creds.deviceId, h.clientNonce, challenge.serverNonce);
  if (!timingSafeEqualHex(expected, challenge.serverProof)) {
    c.close();
    return { serverProofMismatch: true };
  }
  c.send(auth(challenge.id, await authClientProof(creds.key, creds.deviceId, h.clientNonce, challenge.serverNonce)));
  return c.next();
}
