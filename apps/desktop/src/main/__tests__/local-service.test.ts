// @vitest-environment node
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createServer as createHttpServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CLOSE_CODES,
  LIMITS,
  bytesToHex,
  generateNonce,
  type ExtensionEvent,
  type ServerMessage,
} from "@chatflow/messaging";
import { LocalService, type Limits, type PairingResult } from "../service/local-service";
import { Storage, type KeyProtector } from "../storage";
import {
  EXT_A,
  EXT_B,
  EXT_C,
  VALID_STATUS,
  auth,
  clientAuth,
  clientPair,
  connect,
  delay,
  expectType,
  freePort,
  hello,
  nextId,
  originFor,
  pairConfirm,
  pairInit,
  ping,
  type DeviceCredentials,
  type TestClient,
} from "./helpers";

/** Stands in for Electron safeStorage: reversible, and the stored bytes differ from the plaintext. */
const XOR_PROTECTOR: KeyProtector = {
  kind: "os-keychain",
  encrypt: (plain) => new TextEncoder().encode(plain).map((b) => b ^ 0x5a),
  decrypt: (blob) => new TextDecoder().decode(blob.map((b) => b ^ 0x5a)),
};

let storage: Storage;
let service: LocalService;
let port: number;
let events: { deviceId: string; event: ExtensionEvent }[];
let pairingResults: PairingResult[];
let clock: number | null;
const clients: TestClient[] = [];

async function startService(limits: Partial<Limits> = {}, opts: { ports?: number[]; extraExtensionIds?: string[] } = {}) {
  service = new LocalService({
    store: storage,
    ports: opts.ports ?? [0],
    desktopName: "Test Desktop",
    desktopVersion: "0.1.0",
    ...(opts.extraExtensionIds ? { extraExtensionIds: opts.extraExtensionIds } : {}),
    limits,
    now: () => clock ?? Date.now(),
    hooks: {
      onEvent: (deviceId, event) => events.push({ deviceId, event }),
      onPairingResult: (r) => pairingResults.push(r),
    },
  });
  port = await service.start();
}

async function client(opts?: Parameters<typeof connect>[1]) {
  const c = await connect(port, opts);
  clients.push(c);
  return c;
}

/** Records every raw frame the server sends to this client. */
function recordFrames(c: TestClient): string[] {
  const frames: string[] = [];
  c.ws.on("message", (data) => frames.push(String(data)));
  return frames;
}

/** Pair a new device and return its credentials (socket closed afterwards). */
async function pairDevice(ext = EXT_A): Promise<DeviceCredentials> {
  const { code } = service.startPairing();
  const c = await client({ origin: originFor(ext) });
  const r = await clientPair(c, code);
  if (!r.ok) throw new Error(`pairing failed: ${r.reason}`);
  c.close();
  await c.closed;
  return r.creds;
}

async function authed(creds: DeviceCredentials, ext = EXT_A): Promise<TestClient> {
  const c = await client({ origin: originFor(ext) });
  const reply = await clientAuth(c, creds);
  if (!("type" in reply)) throw new Error("server proof mismatch");
  expectType(reply, "WELCOME");
  return c;
}

/** Shape of a server frame without its random values, for "looks the same" comparisons. */
function shape(msg: ServerMessage | undefined): string {
  if (!msg) return "none";
  return `${msg.type}:${Object.keys(msg).sort().join(",")}${"reason" in msg ? `:${msg.reason}` : ""}`;
}

/** Run one pairing attempt with a wrong code the way a prober would: answer the challenge regardless. */
async function probePairing(): Promise<string[]> {
  const c = await client();
  const init = pairInit();
  c.send(init);
  const challenge = expectType(await c.next(), "PAIR_CHALLENGE");
  c.send(pairConfirm(challenge.id, "0".repeat(64)));
  const reply = await c.next();
  const { code } = await c.closed;
  return [shape(challenge), shape(reply), `close:${code}`];
}

beforeEach(() => {
  storage = new Storage(":memory:", { keyProtector: XOR_PROTECTOR });
  events = [];
  pairingResults = [];
  clock = null;
});

afterEach(async () => {
  for (const c of clients.splice(0)) c.ws.terminate();
  await service?.stop();
  storage.close();
});

describe("server binding", () => {
  it("binds 127.0.0.1 on the first free port of the list", async () => {
    const busy = await freePort();
    const blocker = createHttpServer();
    await new Promise<void>((r) => blocker.listen(busy, "127.0.0.1", () => r()));
    const free = await freePort();
    try {
      await startService({}, { ports: [busy, free] });
      expect(port).toBe(free);
    } finally {
      blocker.close();
    }
  });

  it("rejects plain HTTP requests with 426", async () => {
    await startService();
    const status = await new Promise<number>((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port, path: "/" }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.on("error", reject);
      req.end();
    });
    expect(status).toBe(426);
  });
});

describe("origin pinning and Host check", () => {
  it("accepts only the pinned extension id", async () => {
    await startService();
    await expect(client({ origin: null })).rejects.toThrow("HTTP 403");
    await expect(client({ origin: "https://evil.example" })).rejects.toThrow("HTTP 403");
    await expect(client({ origin: "chrome-extension://short" })).rejects.toThrow("HTTP 403");
    await expect(client({ origin: originFor(EXT_C) })).rejects.toThrow("HTTP 403");
    await expect(client({ origin: originFor(EXT_B) })).rejects.toThrow("HTTP 403");
    await expect(client({ origin: `${originFor(EXT_A)}/` })).rejects.toThrow("HTTP 403");
    const ok = await client({ origin: originFor(EXT_A) });
    expect(ok.ws.readyState).toBe(ok.ws.OPEN);
  });

  it("accepts extra ids only when configured (development builds)", async () => {
    await startService({}, { extraExtensionIds: [EXT_B] });
    const ok = await client({ origin: originFor(EXT_B) });
    expect(ok.ws.readyState).toBe(ok.ws.OPEN);
    await expect(client({ origin: originFor(EXT_C) })).rejects.toThrow("HTTP 403");
  });

  it("rejects a foreign Host header (DNS rebinding) and accepts localhost", async () => {
    await startService();
    await expect(client({ host: `evil.example:${port}` })).rejects.toThrow("HTTP 403");
    await expect(client({ host: `127.0.0.1:${port + 1}` })).rejects.toThrow("HTTP 403");
    const ok = await client({ host: `localhost:${port}` });
    expect(ok.ws.readyState).toBe(ok.ws.OPEN);
  });
});

describe("socket caps", () => {
  it("a new pending socket evicts the oldest pending one", async () => {
    await startService();
    const pending: TestClient[] = [];
    for (let i = 0; i < LIMITS.maxPendingSockets; i++) pending.push(await client());
    const newest = await client();
    expect((await pending[0]!.closed).code).toBe(CLOSE_CODES.authTimeout);
    await delay(50);
    for (const c of pending.slice(1)) expect(c.ws.readyState).toBe(c.ws.OPEN);
    // The newest one can still complete a handshake.
    const { code } = service.startPairing();
    expect((await clientPair(newest, code)).ok).toBe(true);
  });

  it("pending sockets don't count against authenticated ones, and vice versa", async () => {
    await startService();
    const creds = await pairDevice();
    const c = await authed(creds);
    for (let i = 0; i < LIMITS.maxPendingSockets + 2; i++) await client();
    await delay(50);
    expect(c.ws.readyState).toBe(c.ws.OPEN);
    expect(service.connectedDeviceIds()).toEqual([creds.deviceId]);
  });

  it("caps authenticated sockets by replacing the oldest", async () => {
    await startService({ maxConcurrentSockets: 2 });
    const devices = [await pairDevice(), await pairDevice(), await pairDevice()];
    const first = await authed(devices[0]!);
    const second = await authed(devices[1]!);
    const third = await authed(devices[2]!);
    expect((await first.closed).code).toBe(CLOSE_CODES.replaced);
    expect(second.ws.readyState).toBe(second.ws.OPEN);
    expect(third.ws.readyState).toBe(third.ws.OPEN);
    expect(service.connectedDeviceIds().sort()).toEqual([devices[1]!.deviceId, devices[2]!.deviceId].sort());
  });
});

describe("pairing", () => {
  beforeEach(() => startService());

  it("pairs, stores the derived key encrypted, keeps the socket for HELLO, and reconnects later", async () => {
    const { code } = service.startPairing();
    expect(code).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    const c = await client();
    // Users type lower case without dashes.
    const r = await clientPair(c, code.replace(/-/g, "").toLowerCase());
    if (!r.ok) throw new Error(r.reason);
    expect(r.accepted.desktopName).toBe("Test Desktop");
    expect(service.pairingInfo).toBeNull(); // one-time code
    expect(pairingResults).toEqual([{ ok: true, deviceId: r.creds.deviceId, clientName: "Chrome on test" }]);

    const [device] = storage.listDevices();
    expect(device).toEqual({
      id: r.creds.deviceId,
      name: "Chrome on test",
      extensionId: EXT_A,
      pairedAt: expect.any(Number),
      lastSeenAt: null,
      revoked: false,
    });
    // Both sides derived the same key; at rest it's encrypted (not the plain hex).
    expect(bytesToHex(storage.getDeviceKey(device!.id)!)).toBe(bytesToHex(r.creds.keyBytes));
    const raw = storage.db.prepare("SELECT key_blob, key_protection FROM devices").get() as { key_blob: Uint8Array; key_protection: string };
    expect(raw.key_protection).toBe("os-keychain");
    expect(Buffer.from(raw.key_blob).toString("utf8")).not.toContain(bytesToHex(r.creds.keyBytes));

    // The same socket runs HELLO straight away.
    expectType(await clientAuth(c, r.creds) as ServerMessage, "WELCOME");
    expect(service.connectedDeviceIds()).toEqual([r.creds.deviceId]);
    c.close();
    await c.closed;

    // Reconnect on a new socket.
    const again = await authed(r.creds);
    again.send(ping());
    expectType(await again.next(), "PONG");
    expect(storage.listDevices()[0]!.lastSeenAt).not.toBeNull();
  });

  it("never sends key material: PAIR_ACCEPTED and WELCOME carry only ids and metadata", async () => {
    const { code } = service.startPairing();
    const c = await client();
    const frames = recordFrames(c);
    const r = await clientPair(c, code);
    if (!r.ok) throw new Error(r.reason);
    expectType(await clientAuth(c, r.creds) as ServerMessage, "WELCOME");
    const parsed = frames.map((f) => JSON.parse(f) as Record<string, unknown>);
    expect(parsed.map((f) => f.type)).toEqual(["PAIR_CHALLENGE", "PAIR_ACCEPTED", "AUTH_CHALLENGE", "WELCOME"]);
    expect(Object.keys(parsed[1]!).sort()).toEqual(["deviceId", "desktopName", "id", "replyTo", "type", "v"].sort());
    expect(Object.keys(parsed[3]!).sort()).toEqual(
      ["desktopVersion", "id", "protocolVersion", "replyTo", "sessionExpiresAt", "sessionId", "type", "v"].sort(),
    );
    const all = frames.join("\n");
    const keyHex = bytesToHex(r.creds.keyBytes);
    const keyB64 = Buffer.from(r.creds.keyBytes).toString("base64");
    for (const secret of [code.replace(/-/g, ""), code, keyHex, keyB64, keyB64.replace(/=+$/, "")]) {
      expect(all).not.toContain(secret);
    }
    expect(all).not.toMatch(/token|key/i);
  });

  it("a wrong code looks exactly like no pairing window to the peer", async () => {
    const noWindow = await probePairing();
    service.startPairing();
    const wrongCode = await probePairing();
    clock = Date.now() + LIMITS.pairingCodeTtlMs + 1;
    const expired = await probePairing();
    clock = null;
    expect(noWindow).toEqual(["PAIR_CHALLENGE:id,replyTo,serverNonce,serverProof,type,v", "PAIR_REJECTED:id,reason,replyTo,type,v:rejected", `close:${CLOSE_CODES.authFailed}`]);
    expect(wrongCode).toEqual(noWindow);
    expect(expired).toEqual(noWindow);
    expect(storage.listDevices()).toHaveLength(0);
  });

  it("the real client refuses to answer when the desktop can't prove the code", async () => {
    // No window open: the decoy proof doesn't verify, so the client never sends PAIR_CONFIRM.
    const c = await client();
    const r = await clientPair(c, "ABCDEFGHJKMN");
    expect(r).toEqual({ ok: false, reason: "server-proof-mismatch" });
    expect(pairingResults).toEqual([]); // probes with no code shown are never reported
  });

  it("tells the UI when a typed code didn't match, and keeps the code usable", async () => {
    const { code } = service.startPairing();
    const c = await client();
    expect(await clientPair(c, "ZZZZZZZZZZZZ")).toEqual({ ok: false, reason: "server-proof-mismatch" });
    await c.closed;
    await delay(20);
    expect(pairingResults).toEqual([{ ok: false, reason: "mismatch" }]);
    expect(service.pairingInfo).not.toBeNull();
    const ok = await clientPair(await client(), code);
    expect(ok.ok).toBe(true);
  });

  it("rejects a confirm whose code was consumed by another socket meanwhile", async () => {
    const { code } = service.startPairing();
    const slow = await client();
    const init = pairInit();
    slow.send(init);
    const challenge = expectType(await slow.next(), "PAIR_CHALLENGE");
    expect((await clientPair(await client(), code)).ok).toBe(true);
    slow.send(pairConfirm(challenge.id, "0".repeat(64)));
    expect(expectType(await slow.next(), "PAIR_REJECTED").reason).toBe("rejected");
    expect(storage.listDevices()).toHaveLength(1);
  });

  it("invalidates the code after LIMITS.maxPairingAttempts failed attempts", async () => {
    const { code } = service.startPairing();
    for (let i = 1; i <= LIMITS.maxPairingAttempts; i++) {
      const c = await client();
      expect((await clientPair(c, "ZZZZZZZZZZZZ")).ok).toBe(false);
      await c.closed;
      await delay(10);
    }
    expect(pairingResults.at(-1)).toEqual({ ok: false, reason: "too-many-attempts" });
    expect(pairingResults.filter((r) => !r.ok && r.reason === "mismatch")).toHaveLength(LIMITS.maxPairingAttempts - 1);
    expect(service.pairingInfo).toBeNull();
    // Even the right code no longer works: the desktop answers with a decoy.
    expect(await clientPair(await client(), code)).toEqual({ ok: false, reason: "server-proof-mismatch" });
  });

  it("answers too-many-attempts when more PAIR_INITs arrive than the limit allows", async () => {
    service.startPairing();
    const open: TestClient[] = [];
    for (let i = 0; i < LIMITS.maxPairingAttempts; i++) {
      const c = await client();
      c.send(pairInit());
      expectType(await c.next(), "PAIR_CHALLENGE");
      open.push(c);
    }
    const extra = await client();
    extra.send(pairInit());
    expect(expectType(await extra.next(), "PAIR_REJECTED").reason).toBe("too-many-attempts");
    expect((await extra.closed).code).toBe(CLOSE_CODES.authFailed);
    expect(service.pairingInfo).toBeNull();
    expect(pairingResults).toEqual([{ ok: false, reason: "too-many-attempts" }]);
    // Afterwards it's a decoy again.
    expect(await probePairing()).toEqual([
      "PAIR_CHALLENGE:id,replyTo,serverNonce,serverProof,type,v",
      "PAIR_REJECTED:id,reason,replyTo,type,v:rejected",
      `close:${CLOSE_CODES.authFailed}`,
    ]);
  });
});

describe("authentication", () => {
  it("authenticates a paired device with a fresh session", async () => {
    await startService();
    const creds = await pairDevice();
    const c = await client();
    const welcome = expectType((await clientAuth(c, creds)) as ServerMessage, "WELCOME");
    expect(welcome.protocolVersion).toBe(1);
    expect(welcome.sessionExpiresAt).toBeGreaterThan(Date.now());
    expect(service.connectedDeviceIds()).toEqual([creds.deviceId]);
  });

  it("answers an unknown device with a decoy challenge, then AUTH_FAILED unknown-device", async () => {
    await startService();
    const c = await client();
    const h = hello("no-such-device");
    c.send(h);
    const challenge = expectType(await c.next(), "AUTH_CHALLENGE");
    expect(challenge.serverProof).toMatch(/^[0-9a-f]{64}$/);
    c.send(auth(challenge.id, "0".repeat(64)));
    expect(expectType(await c.next(), "AUTH_FAILED").reason).toBe("unknown-device");
    expect((await c.closed).code).toBe(CLOSE_CODES.authFailed);
  });

  it("the real client stops at the challenge when the device is unknown (no key to verify against)", async () => {
    await startService();
    const creds = await pairDevice();
    service.unpair(creds.deviceId);
    expect(storage.getDeviceKey(creds.deviceId)).toBeNull(); // key erased on revoke
    const c = await client();
    expect(await clientAuth(c, creds)).toEqual({ serverProofMismatch: true });
  });

  it("rejects a bad AUTH proof", async () => {
    await startService();
    const creds = await pairDevice();
    const c = await client();
    const h = hello(creds.deviceId);
    c.send(h);
    const challenge = expectType(await c.next(), "AUTH_CHALLENGE");
    c.send(auth(challenge.id, "f".repeat(64)));
    expect(expectType(await c.next(), "AUTH_FAILED").reason).toBe("bad-proof");
    expect((await c.closed).code).toBe(CLOSE_CODES.authFailed);
    expect(service.connectedDeviceIds()).toEqual([]);
  });

  it("treats a device presented by a different extension id as unknown", async () => {
    await startService({}, { extraExtensionIds: [EXT_B] });
    const creds = await pairDevice(EXT_A);
    const c = await client({ origin: originFor(EXT_B) });
    expect(await clientAuth(c, creds)).toEqual({ serverProofMismatch: true });
  });

  it("rejects unsupported protocol versions", async () => {
    await startService();
    const creds = await pairDevice();
    const c = await client();
    c.send({ ...hello(creds.deviceId), protocolVersions: [2] });
    expect(expectType(await c.next(), "AUTH_FAILED").reason).toBe("unsupported-version");
    expect((await c.closed).code).toBe(CLOSE_CODES.authFailed);
  });

  it("keeps one connection per device: a new login replaces the old socket", async () => {
    await startService();
    const creds = await pairDevice();
    const first = await authed(creds);
    const second = await authed(creds);
    expect((await first.closed).code).toBe(CLOSE_CODES.replaced);
    expect(service.connectedDeviceIds()).toHaveLength(1);
    const outcome = service.sendCommand({ type: "GET_STATUS" });
    const cmd = expectType(await second.next(), "COMMAND");
    second.send({ v: 1, type: "RESULT", id: nextId(), replyTo: cmd.id, ok: true, payload: VALID_STATUS });
    expect((await outcome).ok).toBe(true);
  });

  it("unpair sends REVOKED, closes, and erases the key", async () => {
    await startService();
    const creds = await pairDevice();
    const c = await authed(creds);
    service.unpair(creds.deviceId);
    expectType(await c.next(), "REVOKED");
    expect((await c.closed).code).toBe(CLOSE_CODES.revoked);
    expect(storage.listDevices()[0]!.revoked).toBe(true);
    expect(storage.getDeviceKey(creds.deviceId)).toBeNull();
    expect(service.connectedDeviceIds()).toEqual([]);
  });
});

describe("handshake order", () => {
  beforeEach(() => startService());

  const outOfOrder: Array<[string, (c: TestClient) => Promise<void>]> = [
    ["PING before authenticating", async (c) => c.send(ping())],
    ["PAIR_CONFIRM before PAIR_INIT", async (c) => c.send(pairConfirm("x", "0".repeat(64)))],
    ["AUTH before HELLO", async (c) => c.send(auth("x", "0".repeat(64)))],
    [
      "HELLO while a pairing challenge is pending",
      async (c) => {
        c.send(pairInit());
        await c.next();
        c.send(hello("dev"));
      },
    ],
    [
      "a second PAIR_INIT",
      async (c) => {
        c.send(pairInit());
        await c.next();
        c.send(pairInit());
      },
    ],
    [
      "PAIR_INIT while an auth challenge is pending",
      async (c) => {
        c.send(hello("dev"));
        await c.next();
        c.send(pairInit());
      },
    ],
    [
      "an EVENT while an auth challenge is pending",
      async (c) => {
        c.send(hello("dev", generateNonce()));
        await c.next();
        c.send({ v: 1, type: "EVENT", id: nextId(), event: { type: "BOOKMARKS_CHANGED", count: 1 } });
      },
    ],
  ];

  it.each(outOfOrder)("closes with policy on %s", async (_name, run) => {
    const c = await client();
    await run(c);
    expect((await c.closed).code).toBe(CLOSE_CODES.policy);
  });

  it("closes with policy when an authenticated socket repeats HELLO", async () => {
    const creds = await pairDevice();
    const c = await authed(creds);
    c.send(hello(creds.deviceId));
    expect((await c.closed).code).toBe(CLOSE_CODES.policy);
  });

  it("closes with policy when a just-paired socket sends PAIR_INIT again", async () => {
    const { code } = service.startPairing();
    const c = await client();
    expect((await clientPair(c, code)).ok).toBe(true);
    c.send(pairInit());
    expect((await c.closed).code).toBe(CLOSE_CODES.policy);
  });
});

describe("frame policy", () => {
  it("closes on an oversized frame", async () => {
    await startService();
    const c = await client();
    c.send("x".repeat(LIMITS.maxMessageBytes + 1));
    expect((await c.closed).code).toBe(CLOSE_CODES.tooBig);
  });

  it("closes on invalid JSON, unknown types and extra fields", async () => {
    await startService();
    for (const frame of ["not json", { v: 1, type: "EXEC", id: "1", cmd: "rm -rf /" }, { ...ping(), extra: true }]) {
      const c = await client();
      c.send(frame);
      expect((await c.closed).code).toBe(CLOSE_CODES.policy);
    }
  });

  it("closes on binary frames", async () => {
    await startService();
    const c = await client();
    c.ws.send(Buffer.from(JSON.stringify(ping())), { binary: true });
    expect((await c.closed).code).toBe(CLOSE_CODES.policy);
  });

  it("rate-limits", async () => {
    await startService();
    const c = await authed(await pairDevice());
    for (let i = 0; i < LIMITS.maxMessagesPerSecond * 2; i++) c.send(ping());
    expect((await c.closed).code).toBe(CLOSE_CODES.rateLimited);
  });
});

describe("timeouts", () => {
  it("closes sockets that never authenticate", async () => {
    await startService({ authTimeoutMs: 80 });
    const c = await client();
    expect((await c.closed).code).toBe(CLOSE_CODES.authTimeout);
  });

  it("closes idle authenticated sockets; heartbeats keep them open", async () => {
    await startService({ idleTimeoutMs: 150 });
    const c = await authed(await pairDevice());
    for (let i = 0; i < 4; i++) {
      await delay(70);
      c.send(ping());
      expectType(await c.next(), "PONG");
    }
    expect(c.ws.readyState).toBe(c.ws.OPEN);
    expect((await c.closed).code).toBe(CLOSE_CODES.idle);
  });

  it("expires sessions", async () => {
    await startService({ sessionTtlMs: 100 });
    const c = await authed(await pairDevice());
    expect((await c.closed).code).toBe(CLOSE_CODES.sessionExpired);
  });
});

describe("commands and events", () => {
  async function setup(limits: Partial<Limits> = {}) {
    await startService(limits);
    const creds = await pairDevice();
    return { c: await authed(creds), deviceId: creds.deviceId };
  }

  it("returns not-connected when no extension is connected", async () => {
    await startService();
    expect(await service.sendCommand({ type: "JUMP_TO_LATEST" })).toEqual({
      ok: false,
      error: { code: "not-connected", message: expect.any(String) },
    });
  });

  it("round-trips a command and validates the RESULT payload", async () => {
    const { c } = await setup();
    const outcome = service.sendCommand({ type: "SET_READING_MODE", mode: "lock" });
    const cmd = expectType(await c.next(), "COMMAND");
    expect(cmd.command).toEqual({ type: "SET_READING_MODE", mode: "lock" });
    c.send({ v: 1, type: "RESULT", id: nextId(), replyTo: cmd.id, ok: true, payload: VALID_STATUS });
    expect(await outcome).toEqual({ ok: true, payload: VALID_STATUS });
  });

  it("rejects an invalid RESULT payload but accepts a legitimate null", async () => {
    const { c } = await setup();
    const bad = service.sendCommand({ type: "GET_STATUS" });
    const cmd1 = expectType(await c.next(), "COMMAND");
    c.send({ v: 1, type: "RESULT", id: nextId(), replyTo: cmd1.id, ok: true, payload: { platform: "evil" } });
    expect(await bad).toMatchObject({ ok: false, error: { code: "internal" } });

    const nullStatus = service.sendCommand({ type: "GET_STATUS" });
    const cmd2 = expectType(await c.next(), "COMMAND");
    c.send({ v: 1, type: "RESULT", id: nextId(), replyTo: cmd2.id, ok: true, payload: null });
    expect(await nullStatus).toMatchObject({ ok: false, error: { code: "internal" } });

    for (const type of ["GET_CONVERSATION_INDEX", "BOOKMARK_CURRENT", "UPDATE_BOOKMARK"] as const) {
      const outcome = service.sendCommand(type === "UPDATE_BOOKMARK" ? { type, bookmarkId: "b1" } : { type });
      const cmd = expectType(await c.next(), "COMMAND");
      c.send({ v: 1, type: "RESULT", id: nextId(), replyTo: cmd.id, ok: true, payload: null });
      expect(await outcome).toEqual({ ok: true, payload: null });
    }
  });

  it("passes extension errors through", async () => {
    const { c } = await setup();
    const outcome = service.sendCommand({ type: "NEXT_QUESTION" });
    const cmd = expectType(await c.next(), "COMMAND");
    c.send({ v: 1, type: "RESULT", id: nextId(), replyTo: cmd.id, ok: false, error: { code: "no-supported-tab", message: "No tab" } });
    expect(await outcome).toEqual({ ok: false, error: { code: "no-supported-tab", message: "No tab" } });
  });

  it("times out commands without a RESULT and ignores late replies", async () => {
    const { c } = await setup({ requestTimeoutMs: 80 });
    const outcome = service.sendCommand({ type: "JUMP_TO_LATEST" });
    const cmd = expectType(await c.next(), "COMMAND");
    expect(await outcome).toMatchObject({ ok: false, error: { code: "timeout" } });
    c.send({ v: 1, type: "RESULT", id: nextId(), replyTo: cmd.id, ok: true, payload: VALID_STATUS });
    c.send(ping());
    expectType(await c.next(), "PONG");
  });

  it("resolves pending commands as not-connected when the socket drops", async () => {
    const { c } = await setup();
    const outcome = service.sendCommand({ type: "JUMP_TO_LATEST" });
    await c.next();
    c.ws.terminate();
    expect(await outcome).toMatchObject({ ok: false, error: { code: "not-connected" } });
  });

  it("refuses to send an invalid command", async () => {
    await setup();
    const outcome = await service.sendCommand({ type: "RUN_SHELL" } as never);
    expect(outcome).toMatchObject({ ok: false, error: { code: "internal" } });
  });

  it("delivers validated events to the hook", async () => {
    const { c, deviceId } = await setup();
    c.send({ v: 1, type: "EVENT", id: nextId(), event: { type: "STATUS", status: VALID_STATUS } });
    c.send({ v: 1, type: "EVENT", id: nextId(), event: { type: "BOOKMARKS_CHANGED", count: 2 } });
    c.send(ping());
    await c.next();
    expect(events).toEqual([
      { deviceId, event: { type: "STATUS", status: VALID_STATUS } },
      { deviceId, event: { type: "BOOKMARKS_CHANGED", count: 2 } },
    ]);
  });

  it("rejects a BOOKMARKS_CHANGED that still carries the bookmark list", async () => {
    const { c } = await setup();
    c.send({ v: 1, type: "EVENT", id: nextId(), event: { type: "BOOKMARKS_CHANGED", count: 1, bookmarks: [] } });
    expect((await c.closed).code).toBe(CLOSE_CODES.policy);
  });
});

describe("bookmarks are not persisted", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "chatflow-bm-"));
    storage.close();
    storage = new Storage(join(dir, "chatflow.db"), { keyProtector: XOR_PROTECTOR });
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("LIST_BOOKMARKS results and BOOKMARKS_CHANGED events leave nothing in the database", async () => {
    await startService();
    const c = await authed(await pairDevice());
    const secret = "Very private bookmark label";
    const outcome = service.sendCommand({ type: "LIST_BOOKMARKS" });
    const cmd = expectType(await c.next(), "COMMAND");
    const bookmark = { id: "b1", kind: "question", platform: "chatgpt", conversationKey: "c1", messageKey: "m1", label: secret, createdAt: 1 };
    c.send({ v: 1, type: "RESULT", id: nextId(), replyTo: cmd.id, ok: true, payload: [bookmark] });
    expect(await outcome).toEqual({ ok: true, payload: [bookmark] });
    c.send({ v: 1, type: "EVENT", id: nextId(), event: { type: "BOOKMARKS_CHANGED", count: 1 } });
    c.send(ping());
    await c.next();

    const tables = (storage.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name);
    expect(tables.some((t) => /bookmark/i.test(t))).toBe(false);
    expect(storage.db.prepare("SELECT key FROM kv").all()).toEqual([]);
    storage.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    for (const f of readdirSync(dir)) expect(readFileSync(join(dir, f)).toString("latin1")).not.toContain(secret);
  });
});
