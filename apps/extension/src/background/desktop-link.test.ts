import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClientMessageSchema, LIMITS } from "@chatflow/messaging";
import { BACKOFF_MAX_MS, DesktopLink } from "./desktop-link";
import { createLinkStore, memoryKeyStore, type LinkRecord } from "../storage/desktop-link";
import { fail, type ContentResponse, type DesktopCommand, type LinkStatus } from "../shared/messages";
import { FakeSocket, installChromeFake, type ChromeFake } from "../test/chrome-fake";
import { FakeDesktop, sharedDeviceKey, type FakeDesktopOptions } from "../test/fake-desktop";

const CODE = "ABCD-2345-EFGH";
const RECORD: LinkRecord = { deviceId: "dev1", desktopName: "Work PC", pairedAt: 1_700_000_000_000 };

let chromeFake: ChromeFake;

/** Seeds a paired state (record in chrome.storage, key in the key store) plus a matching desktop. */
async function paired(opts: FakeDesktopOptions = {}) {
  const { client, desktop } = await sharedDeviceKey();
  const keys = memoryKeyStore(client);
  chromeFake.store.desktopLink = { ...RECORD };
  const desk = new FakeDesktop({ deviceId: RECORD.deviceId, deviceKey: desktop, ...opts });
  FakeSocket.responder = desk.respond;
  return { keys, desk, clientKey: client };
}

function setup(keys = memoryKeyStore(), handle: (c: DesktopCommand) => Promise<ContentResponse> = async () => ({ ok: true, payload: null })) {
  const store = createLinkStore(keys);
  const statuses: LinkStatus[] = [];
  const onConnected = vi.fn();
  const handleCommand = vi.fn(handle);
  const link = new DesktopLink({
    createSocket: (url) => new FakeSocket(url),
    store,
    extensionVersion: "0.1.0",
    handleCommand,
    onConnected,
    onStatusChange: (s) => statuses.push(s),
    now: () => 1_800_000_000_000,
  });
  return { link, store, keys, statuses, onConnected, handleCommand };
}

const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
/** Handshake proofs use real Web Crypto (resolved by the event loop), so wait on a condition. */
async function until(pred: () => boolean, label = "condition") {
  for (let i = 0; i < 400 && !pred(); i++) {
    await new Promise((r) => setImmediate(r));
    await vi.advanceTimersByTimeAsync(0);
  }
  if (!pred()) throw new Error(`timed out waiting for ${label}`);
}
const last = () => FakeSocket.last();
const lastSent = (type: string) => last().sentOfType(type).at(-1)!;

async function connectPaired(opts: FakeDesktopOptions = {}) {
  const { keys, desk, clientKey } = await paired(opts);
  const ctx = setup(keys);
  await ctx.link.init();
  await until(() => ctx.link.isConnected(), "connected");
  return { ...ctx, desk, clientKey };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  FakeSocket.reset();
  chromeFake = installChromeFake();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("pairing", () => {
  it("runs the real handshake, stores a non-extractable key, then does HELLO on the same socket", async () => {
    const desk = new FakeDesktop({ code: CODE });
    FakeSocket.responder = desk.respond;
    const { link, store, keys, onConnected } = setup();
    await link.init();
    const p = link.pair("abcd 2345 efgh");
    const result = await p;
    expect(result).toEqual({ ok: true, desktopName: "Studio Mac" });

    const sock = last();
    expect(FakeSocket.instances).toHaveLength(1); // HELLO went over the pairing socket
    expect(sock.url).toBe("ws://127.0.0.1:47615");
    expect(sock.sent.map((m) => m.type)).toEqual(["PAIR_INIT", "PAIR_CONFIRM", "HELLO"]);
    for (const m of sock.sent) expect(ClientMessageSchema.safeParse(m).success).toBe(true);
    expect(sock.sent[0]).toMatchObject({ v: 1, clientName: "ChatFlow for Chrome", extensionVersion: "0.1.0" });
    // Nothing secret on the wire: no code, no token, no key.
    expect(JSON.stringify(sock.sent)).not.toMatch(/ABCD|2345|EFGH|deviceToken|code"/);

    await until(() => link.isConnected(), "welcome");
    expect(sock.sent.map((m) => m.type)).toEqual(["PAIR_INIT", "PAIR_CONFIRM", "HELLO", "AUTH"]);
    expect(link.getStatus()).toEqual({ state: "connected", desktopName: "Studio Mac" });
    expect(onConnected).toHaveBeenCalledOnce();
    expect(desk.welcomed).toBe(1);

    // Only non-secret link info in chrome.storage.local.
    expect(chromeFake.store.desktopLink).toEqual({ deviceId: "dev9", desktopName: "Studio Mac", pairedAt: 1_800_000_000_000 });
    expect(JSON.stringify(chromeFake.store)).not.toMatch(/token|key/i);
    // The key is a non-extractable HMAC CryptoKey that agrees with the desktop's.
    const key = keys.value!;
    expect(key.extractable).toBe(false);
    expect(key.algorithm).toMatchObject({ name: "HMAC" });
    await expect(crypto.subtle.exportKey("raw", key)).rejects.toThrow();
    const data = new TextEncoder().encode("same input");
    const a = new Uint8Array(await crypto.subtle.sign("HMAC", key, data));
    const b = new Uint8Array(await crypto.subtle.sign("HMAC", desk.deviceKey!, data));
    expect(a).toEqual(b);
    expect((await store.load())?.record.deviceId).toBe("dev9");
  });

  it("zeroes the raw key bytes after importing them as non-extractable", async () => {
    const imported: { raw: Uint8Array; extractable: boolean }[] = [];
    const orig = crypto.subtle.importKey.bind(crypto.subtle);
    vi.spyOn(crypto.subtle, "importKey").mockImplementation(((format: string, data: BufferSource, ...rest: unknown[]) => {
      if (format === "raw" && (data as Uint8Array).byteLength === 32) imported.push({ raw: data as Uint8Array, extractable: rest[1] as boolean });
      return (orig as (...a: unknown[]) => Promise<CryptoKey>)(format, data, ...rest);
    }) as typeof crypto.subtle.importKey);
    FakeSocket.responder = new FakeDesktop({ code: CODE }).respond;
    const { link } = setup();
    expect(await link.pair(CODE)).toMatchObject({ ok: true });
    // The desktop double imports its own copy first; the client's import is the last one.
    const mine = imported.at(-1)!;
    expect(mine.extractable).toBe(false);
    expect([...mine.raw].every((b) => b === 0)).toBe(true);
  });

  it("tries the next default port when one refuses", async () => {
    FakeSocket.refused.add(47615);
    FakeSocket.responder = new FakeDesktop({ code: CODE }).respond;
    const { link } = setup();
    expect(await link.pair(CODE)).toMatchObject({ ok: true });
    expect(last().port).toBe(47616);
  });

  it("with a wrong proof, sends nothing after PAIR_INIT, closes, and stores nothing", async () => {
    // The desktop shows a different code, so its serverProof doesn't verify.
    FakeSocket.responder = new FakeDesktop({ code: "ZZZZ-9999-ZZZZ" }).respond;
    const { link, keys } = setup();
    const result = await link.pair(CODE);
    expect(result).toEqual({ ok: false, reason: "code-mismatch" });
    expect(FakeSocket.instances).toHaveLength(3); // every port answered, none was believable
    for (const sock of FakeSocket.instances) {
      expect(sock.sent.map((m) => m.type)).toEqual(["PAIR_INIT"]);
      expect(sock.readyState).toBe(3);
    }
    expect(keys.value).toBeNull();
    expect(chromeFake.store.desktopLink).toBeUndefined();
    expect(link.getStatus().state).toBe("unpaired");
  });

  it("treats an impostor on one port as not ChatFlow and pairs with the real desktop on the next", async () => {
    FakeSocket.responder = new FakeDesktop({ code: CODE, realPorts: [47616] }).respond;
    const { link } = setup();
    expect(await link.pair(CODE)).toMatchObject({ ok: true });
    expect(FakeSocket.instances[0]!.sent.map((m) => m.type)).toEqual(["PAIR_INIT"]);
    expect(last().port).toBe(47616);
  });

  it("with the pairing window closed (decoy proof) never sends a proof", async () => {
    FakeSocket.responder = new FakeDesktop({ code: null }).respond;
    const { link } = setup();
    expect(await link.pair(CODE)).toEqual({ ok: false, reason: "code-mismatch" });
    for (const sock of FakeSocket.instances) expect(sock.sentOfType("PAIR_CONFIRM")).toHaveLength(0);
  });

  it.each(["rejected", "too-many-attempts"] as const)("reports PAIR_REJECTED %s and stores nothing", async (reason) => {
    FakeSocket.responder = new FakeDesktop({ code: CODE, rejectPairing: reason }).respond;
    const { link, keys } = setup();
    expect(await link.pair(CODE)).toEqual({ ok: false, reason });
    expect(keys.value).toBeNull();
    expect(chromeFake.store.desktopLink).toBeUndefined();
    expect(link.getStatus().state).toBe("unpaired");
  });

  it("fails fast on malformed codes and unreachable desktops, and times out on silent servers", async () => {
    const { link } = setup();
    expect(await link.pair("12")).toEqual({ ok: false, reason: "invalid-code" });
    expect(await link.pair("ABCD-2345")).toEqual({ ok: false, reason: "invalid-code" }); // the old 8-character form
    FakeSocket.refused = new Set([47615, 47616, 47617]);
    const p = link.pair(CODE);
    await tick();
    expect(await p).toEqual({ ok: false, reason: "unreachable" });
    FakeSocket.reset();
    FakeSocket.responder = new FakeDesktop({ silent: true }).respond;
    const q = link.pair(CODE);
    await tick(3 * (LIMITS.authTimeoutMs + 10));
    expect(await q).toEqual({ ok: false, reason: "timeout" });
  });

  it("refuses a second pairing while one is running", async () => {
    FakeSocket.responder = new FakeDesktop({ code: CODE }).respond;
    const { link } = setup();
    const first = link.pair(CODE);
    expect(await link.pair(CODE)).toEqual({ ok: false, reason: "busy" });
    expect((await first).ok).toBe(true);
  });

  it("ignores a PAIR_ACCEPTED for a different request id", async () => {
    const { link, keys } = setup();
    const p = link.pair(CODE);
    await until(() => FakeSocket.instances.length > 0 && FakeSocket.last().sent.length > 0, "PAIR_INIT");
    last().serverSend({ v: 1, type: "PAIR_ACCEPTED", id: "s0", replyTo: "other", deviceId: "d", desktopName: "x" });
    await tick();
    expect(keys.value).toBeNull();
    await tick(3 * (LIMITS.authTimeoutMs + 10));
    expect((await p).ok).toBe(false);
  });
});

describe("authenticated session", () => {
  it("connects from stored state: HELLO, verified challenge, AUTH, WELCOME", async () => {
    const { keys, desk } = await paired();
    const { link, onConnected, statuses } = setup(keys);
    await link.init();
    expect(link.getStatus()).toEqual({ state: "connecting", desktopName: "Work PC" });
    await until(() => link.isConnected(), "connected");
    const sock = last();
    expect(sock.sent.map((m) => m.type)).toEqual(["HELLO", "AUTH"]);
    expect(sock.sent[0]).toMatchObject({ deviceId: "dev1", protocolVersions: [1], extensionVersion: "0.1.0" });
    expect(JSON.stringify(sock.sent)).not.toMatch(/token/i);
    expect(desk.welcomed).toBe(1);
    expect(onConnected).toHaveBeenCalledOnce();
    expect(statuses.map((s) => s.state)).toEqual(["connecting", "connected"]);
  });

  it("sends PING every heartbeat interval while connected", async () => {
    await connectPaired();
    const sock = last();
    sock.serverSend({ v: 1, type: "PONG", id: "p", replyTo: "x" });
    await tick(LIMITS.heartbeatMs);
    expect(sock.sentOfType("PING")).toHaveLength(1);
    sock.serverSend({ v: 1, type: "PONG", id: "p", replyTo: "x" });
    await tick(LIMITS.heartbeatMs);
    expect(sock.sentOfType("PING")).toHaveLength(2);
  });

  it("drops a socket that stops answering and reconnects", async () => {
    await connectPaired();
    const first = last();
    await tick(LIMITS.idleTimeoutMs + LIMITS.heartbeatMs);
    expect(first.readyState).toBe(3);
    await tick(1_000);
    expect(last()).not.toBe(first);
  });

  it("only forwards events while authenticated", async () => {
    const { keys } = await paired();
    const { link } = setup(keys);
    expect(link.sendEvent({ type: "READING_ANCHOR_UPDATED", messageKey: null })).toBe(false);
    await link.init();
    expect(link.sendEvent({ type: "READING_ANCHOR_UPDATED", messageKey: null })).toBe(false); // handshake still running
    await until(() => link.isConnected(), "connected");
    expect(link.sendEvent({ type: "READING_ANCHOR_UPDATED", messageKey: "m" })).toBe(true);
    expect(lastSent("EVENT").event).toEqual({ type: "READING_ANCHOR_UPDATED", messageKey: "m" });
  });

  it("sends BOOKMARKS_CHANGED with a count only", async () => {
    const { link } = await connectPaired();
    expect(link.sendEvent({ type: "BOOKMARKS_CHANGED", count: 3 })).toBe(true);
    const frame = lastSent("EVENT");
    expect(frame.event).toEqual({ type: "BOOKMARKS_CHANGED", count: 3 });
    expect(ClientMessageSchema.safeParse(frame).success).toBe(true);
  });

  it("closes on a malformed frame", async () => {
    await connectPaired();
    const sock = last();
    sock.onmessage?.({ data: "{not json" });
    expect(sock.closedWith).toBe(1008);
  });
});

describe("fake servers", () => {
  it("a wrong AUTH_CHALLENGE proof gets no AUTH, and the pairing is kept", async () => {
    const { keys } = await paired({ impostor: true });
    const { link } = setup(keys);
    await link.init();
    await until(() => link.getStatus().state === "error", "error status");
    expect(FakeSocket.instances).toHaveLength(3); // each port was tried
    for (const sock of FakeSocket.instances) {
      expect(sock.sent.map((m) => m.type)).toEqual(["HELLO"]); // never AUTH
      expect(sock.readyState).toBe(3);
    }
    expect(link.getStatus()).toEqual({ state: "error", desktopName: "Work PC", error: "Couldn't verify the desktop app. If you unpaired or reset it, open ChatFlow options, click Forget this desktop, and pair again." });
    expect(link.isConnected()).toBe(false);
    // Pairing untouched: record and key are still there, and it retries with backoff.
    expect(chromeFake.store.desktopLink).toEqual(RECORD);
    expect(keys.value).not.toBeNull();
    const n = FakeSocket.instances.length;
    await tick(1_000);
    await until(() => FakeSocket.instances.length === n + 3, "retry round");
  });

  it("skips an impostor port and authenticates with the real desktop on the next", async () => {
    const { keys, desk } = await paired({ realPorts: [47617] });
    const { link } = setup(keys);
    await link.init();
    await until(() => link.isConnected(), "connected");
    expect(last().port).toBe(47617);
    expect(FakeSocket.instances[0]!.sent.map((m) => m.type)).toEqual(["HELLO"]);
    expect(FakeSocket.instances[1]!.sent.map((m) => m.type)).toEqual(["HELLO"]);
    expect(desk.welcomed).toBe(1);
  });

  it("a peer that answers HELLO with AUTH_FAILED unknown-device cannot make us forget the pairing", async () => {
    const { keys } = await paired({ failAtHello: "unknown-device" });
    const { link } = setup(keys);
    await link.init();
    await until(() => link.getStatus().state === "error", "error status");
    expect(chromeFake.store.desktopLink).toEqual(RECORD);
    expect(keys.value).not.toBeNull();
    for (const sock of FakeSocket.instances) expect(sock.sentOfType("AUTH")).toHaveLength(0);
  });

  it("a silent server is given authTimeoutMs, then counts as not ChatFlow", async () => {
    const { keys } = await paired({ silent: true });
    const { link } = setup(keys);
    await link.init();
    await tick(LIMITS.authTimeoutMs + 10);
    expect(FakeSocket.instances).toHaveLength(2);
    await tick(2 * (LIMITS.authTimeoutMs + 10));
    expect(link.getStatus().state).toBe("error");
    expect(chromeFake.store.desktopLink).toEqual(RECORD);
  });

  it("only honours REVOKED on an authenticated connection", async () => {
    const { keys } = await paired({ silent: true });
    const { link } = setup(keys);
    await link.init();
    await tick();
    last().serverSend({ v: 1, type: "REVOKED", id: "r" });
    await tick();
    expect(chromeFake.store.desktopLink).toEqual(RECORD);
    expect(keys.value).not.toBeNull();
  });
});

describe("credential loss", () => {
  it.each(["unknown-device", "bad-proof"] as const)("AUTH_FAILED %s (from a verified desktop) deletes the key and link and goes unpaired", async (reason) => {
    const { keys } = await paired({ authFailed: reason });
    const { link } = setup(keys);
    await link.init();
    await until(() => link.getStatus().state === "unpaired", "unpaired");
    await tick();
    expect(chromeFake.store.desktopLink).toBeUndefined();
    expect(keys.value).toBeNull();
    const before = FakeSocket.instances.length;
    await tick(60_000);
    expect(FakeSocket.instances.length).toBe(before);
  });

  it("REVOKED deletes the key and link and goes unpaired", async () => {
    const { link, keys } = await connectPaired();
    last().serverSend({ v: 1, type: "REVOKED", id: "r" });
    await until(() => link.getStatus().state === "unpaired", "unpaired");
    await tick();
    expect(chromeFake.store.desktopLink).toBeUndefined();
    expect(keys.value).toBeNull();
  });

  it("AUTH_FAILED unsupported-version keeps the pairing, shows an error and only retries on the alarm", async () => {
    const { keys } = await paired({ authFailed: "unsupported-version" });
    const { link } = setup(keys);
    await link.init();
    await until(() => link.getStatus().state === "error", "error");
    expect(link.getStatus().error).toMatch(/protocol version/);
    expect(chromeFake.store.desktopLink).toEqual(RECORD);
    expect(keys.value).not.toBeNull();
    const count = FakeSocket.instances.length;
    await tick(120_000);
    expect(FakeSocket.instances.length).toBe(count);
    link.ensureConnected();
    await until(() => FakeSocket.instances.length > count, "retry");
  });

  it("unpair() forgets locally, closes the socket and clears the link and the key", async () => {
    const { link, keys } = await connectPaired();
    const sock = last();
    await link.unpair();
    expect(chromeFake.store.desktopLink).toBeUndefined();
    expect(keys.value).toBeNull();
    expect(sock.readyState).toBe(3);
    expect(link.getStatus().state).toBe("unpaired");
  });

  it("syncFromStorage notices the link was deleted elsewhere (delete all data)", async () => {
    const { link } = await connectPaired();
    delete chromeFake.store.desktopLink;
    await link.syncFromStorage();
    expect(link.getStatus().state).toBe("unpaired");
    expect(link.isConnected()).toBe(false);
  });

  it("deletes a legacy bearer-token record instead of using it; the user re-pairs", async () => {
    chromeFake.store.desktopLink = { deviceId: "old", deviceToken: "t".repeat(43), desktopName: "Old", port: 47615 };
    const { link, keys } = setup(memoryKeyStore());
    await link.init();
    expect(link.getStatus().state).toBe("unpaired");
    expect(chromeFake.store.desktopLink).toBeUndefined();
    expect(keys.value).toBeNull();
    expect(FakeSocket.instances).toHaveLength(0);
  });
});

describe("reconnect", () => {
  it("backs off 1s, 2s, 4s … capped at 30s, and resets after WELCOME", async () => {
    FakeSocket.refused = new Set([47615, 47616, 47617]);
    const { keys } = await paired();
    const { link } = setup(keys);
    await link.init();
    await tick();
    let rounds = FakeSocket.instances.length / 3;
    expect(rounds).toBe(1);
    expect(link.getStatus().state).toBe("error");

    const delays = [1000, 2000, 4000, 8000, 16000, BACKOFF_MAX_MS, BACKOFF_MAX_MS];
    for (const d of delays) {
      await tick(d - 1);
      expect(FakeSocket.instances.length / 3).toBe(rounds);
      await tick(1);
      rounds += 1;
      expect(FakeSocket.instances.length / 3).toBe(rounds);
    }

    FakeSocket.refused.clear();
    await tick(BACKOFF_MAX_MS);
    await until(() => link.isConnected(), "connected");
    last().serverClose();
    const n = FakeSocket.instances.length;
    await tick(999);
    expect(FakeSocket.instances.length).toBe(n);
    await tick(1);
    expect(FakeSocket.instances.length).toBe(n + 1);
    await until(() => link.isConnected(), "reconnected");
  });

  it("ensureConnected (alarm) reconnects a paired but disconnected link and is a no-op when connected", async () => {
    const { link } = await connectPaired();
    const n = FakeSocket.instances.length;
    link.ensureConnected();
    await tick();
    expect(FakeSocket.instances.length).toBe(n);
    last().serverClose();
    link.ensureConnected();
    await until(() => FakeSocket.instances.length === n + 1, "new socket");
  });

  it("does nothing when unpaired", async () => {
    const { link } = setup();
    await link.init();
    link.ensureConnected();
    await tick(60_000);
    expect(FakeSocket.instances).toHaveLength(0);
  });
});

describe("commands", () => {
  const command = (sock: FakeSocket, id: string, cmd: object) => sock.serverSend({ v: 1, type: "COMMAND", id, command: cmd });

  it("answers every COMMAND with a RESULT carrying the same id", async () => {
    const { keys } = await paired();
    const ctx = setup(keys, async (c) => (c.type === "FOCUS_COMPOSER" ? { ok: true, payload: { focused: true } } : fail("not-found", "nope")));
    await ctx.link.init();
    await until(() => ctx.link.isConnected(), "connected");
    command(last(), "c1", { type: "FOCUS_COMPOSER" });
    command(last(), "c2", { type: "JUMP_TO_MESSAGE", messageKey: "zz" });
    await tick();
    const results = last().sentOfType("RESULT");
    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({ replyTo: "c1", ok: true, payload: { focused: true } });
    expect(results[1]).toMatchObject({ replyTo: "c2", ok: false, error: { code: "not-found", message: "nope" } });
  });

  it("returns a timeout error when the handler hangs and internal when it throws", async () => {
    let n = 0;
    const { keys } = await paired();
    const ctx = setup(keys, () => (++n === 1 ? new Promise(() => undefined) : Promise.reject(new Error("boom"))));
    await ctx.link.init();
    await until(() => ctx.link.isConnected(), "connected");
    command(last(), "c1", { type: "GET_STATUS" });
    await tick(LIMITS.requestTimeoutMs);
    command(last(), "c2", { type: "GET_STATUS" });
    await tick();
    const [a, b] = last().sentOfType("RESULT");
    expect(a).toMatchObject({ replyTo: "c1", ok: false, error: { code: "timeout" } });
    expect(b).toMatchObject({ replyTo: "c2", ok: false, error: { code: "internal" } });
  });

  it("ignores commands before authentication and rejects unknown command types by closing", async () => {
    const { keys } = await paired({ silent: true });
    const ctx = setup(keys);
    await ctx.link.init();
    await tick();
    command(last(), "early", { type: "GET_STATUS" });
    await tick();
    expect(ctx.handleCommand).not.toHaveBeenCalled();
    await ctx.link.unpair();
    FakeSocket.reset();
    const { keys: keys2 } = await paired();
    const ctx2 = setup(keys2);
    await ctx2.link.init();
    await until(() => ctx2.link.isConnected(), "connected");
    command(last(), "bad", { type: "RUN_SHELL", cmd: "ls" });
    expect(ctx.handleCommand).not.toHaveBeenCalled();
    expect(ctx2.handleCommand).not.toHaveBeenCalled();
    expect(last().closedWith === 1008 || last().readyState === 3).toBe(true);
  });
});
