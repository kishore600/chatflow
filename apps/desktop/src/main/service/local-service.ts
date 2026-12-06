// Loopback WebSocket service the extension connects to (SPEC §8.3, protocol in @chatflow/messaging).
// Server side of the handshake documented at the top of packages/messaging/src/protocol.ts.
// No Electron imports: unit-tested with real `ws` clients.
//
// Per-socket state machine (any other frame closes the socket with CLOSE_CODES.policy):
//
//   new ──PAIR_INIT──▶ pair-challenged ──PAIR_CONFIRM ok──▶ paired ──HELLO──▶ auth-challenged
//    │                       └──PAIR_CONFIRM bad──▶ PAIR_REJECTED + close(authFailed)
//    └──HELLO──▶ auth-challenged ──AUTH ok──▶ authenticated (PING / EVENT / RESULT)
//                       └──AUTH bad / unknown device──▶ AUTH_FAILED + close(authFailed)
//
// Without an open pairing window (none, expired or invalidated) PAIR_INIT still gets a
// PAIR_CHALLENGE, with a decoy proof, and the PAIR_CONFIRM is rejected: a prober sees the same
// frames either way. An unknown device likewise gets a decoy AUTH_CHALLENGE. The server always
// proves itself first, and nothing secret is ever sent.
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer, type RawData, type WebSocket } from "ws";
import {
  CLOSE_CODES,
  LIMITS,
  PROTOCOL_VERSION,
  authClientProof,
  authServerProof,
  decoyProof,
  deriveDeviceKeyBytes,
  extensionIdFromOrigin,
  formatPairingCode,
  generateId,
  generateNonce,
  generatePairingCode,
  importHmacKey,
  isAllowedExtensionId,
  pairClientProof,
  pairServerProof,
  pairingCodeKey,
  parseClientMessage,
  parseCommandResult,
  parseDesktopCommand,
  timingSafeEqualHex,
  type ClientMessage,
  type DesktopCommand,
  type DistributiveOmit,
  type ExtensionEvent,
  type ServerMessage,
} from "@chatflow/messaging";
import type { CommandOutcome } from "../../shared/bridge";
import type { DeviceStore, StoredDevice } from "../storage";
import { TokenBucket } from "./token-bucket";

export type Limits = { -readonly [K in keyof typeof LIMITS]: number };

/** What the UI may learn about a pairing attempt against the code it is showing. */
export type PairingResult =
  | { ok: true; deviceId: string; clientName: string }
  /** mismatch: the client gave up after our proof, or its proof was wrong. */
  | { ok: false; reason: "mismatch" | "too-many-attempts" };

export interface LocalServiceHooks {
  onPairingChanged?(pairing: { code: string; expiresAt: number } | null): void;
  /** An attempt against the currently shown code finished (never fired for probes with no code shown). */
  onPairingResult?(result: PairingResult): void;
  /** A device was paired, revoked or seen. */
  onDevicesChanged?(): void;
  /** The set of authenticated connections changed. */
  onConnectionChanged?(): void;
  onEvent?(deviceId: string, event: ExtensionEvent): void;
  onError?(message: string): void;
}

export interface LocalServiceOptions {
  store: DeviceStore;
  /** Tried in order; the first free one wins. 0 = ephemeral (tests). */
  ports: readonly number[];
  desktopName: string;
  desktopVersion: string;
  /** Extension ids accepted besides the pinned ALLOWED_EXTENSION_IDS (development builds only). */
  extraExtensionIds?: readonly string[];
  hooks?: LocalServiceHooks;
  /** Overrides for tests (short timeouts). */
  limits?: Partial<Limits>;
  now?: () => number;
}

interface PairingSession {
  code: string;
  expiresAt: number;
  /** PAIR_INITs answered with a real challenge for this code. */
  attempts: number;
  timer: ReturnType<typeof setTimeout>;
}

type Phase =
  | { kind: "new" }
  | {
      kind: "pair-challenged";
      /** null = decoy: no pairing window was open, PAIR_CONFIRM will be rejected. */
      session: PairingSession | null;
      codeKey: CryptoKey | null;
      clientNonce: string;
      serverNonce: string;
      expectedClientProof: string;
      clientName: string;
    }
  /** PAIR_ACCEPTED sent; the client runs HELLO on the same socket. */
  | { kind: "paired" }
  | {
      kind: "auth-challenged";
      deviceId: string;
      /** null = unknown device (decoy challenge). */
      device: StoredDevice | null;
      expectedClientProof: string;
    }
  | { kind: "authenticated"; deviceId: string };

interface Connection {
  ws: WebSocket;
  extensionId: string;
  phase: Phase;
  sessionExpiresAt: number;
  /** When the socket authenticated (picks the oldest one to replace). */
  authenticatedAt: number;
  bucket: TokenBucket;
  authTimer: ReturnType<typeof setTimeout> | null;
  idleTimer: ReturnType<typeof setTimeout> | null;
  sessionTimer: ReturnType<typeof setTimeout> | null;
  queue: Promise<void>;
  closing: boolean;
  /** Last time this connection sent STATUS or authenticated; picks the command target. */
  lastActiveAt: number;
}

interface Pending {
  conn: Connection;
  type: DesktopCommand["type"];
  resolve: (outcome: CommandOutcome) => void;
  timer: ReturnType<typeof setTimeout>;
}

const LOOPBACK = "127.0.0.1";
/** Node timers overflow above 2^31-1 ms. */
const MAX_TIMER_MS = 2_147_483_647;

const deviceIdOf = (conn: Connection): string | null => (conn.phase.kind === "authenticated" ? conn.phase.deviceId : null);

/** Spend about the same HMAC work as a real proof, then return a decoy, so timing doesn't tell them apart. */
async function decoyAfterWork(clientNonce: string, serverNonce: string): Promise<string> {
  const throwaway = await importHmacKey(globalThis.crypto.getRandomValues(new Uint8Array(32)));
  await authServerProof(throwaway, "decoy", clientNonce, serverNonce);
  return decoyProof();
}

export class LocalService {
  readonly limits: Limits;
  private readonly now: () => number;
  private readonly extraExtensionIds: readonly string[];
  private http: Server | null = null;
  private wss: WebSocketServer | null = null;
  private conns = new Set<Connection>();
  private pending = new Map<string, Pending>();
  private pairing: PairingSession | null = null;
  private _port: number | null = null;

  constructor(private readonly opts: LocalServiceOptions) {
    this.limits = { ...LIMITS, ...opts.limits };
    this.now = opts.now ?? Date.now;
    this.extraExtensionIds = opts.extraExtensionIds ?? [];
  }

  get port(): number | null {
    return this._port;
  }

  // ---- lifecycle -------------------------------------------------------------------

  /** Bind 127.0.0.1 on the first free port. Rejects if none are free. */
  async start(): Promise<number> {
    let lastError: unknown = new Error("No ports configured");
    for (const port of this.opts.ports) {
      try {
        const bound = await this.listen(port);
        this._port = bound;
        return bound;
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError;
  }

  private listen(port: number): Promise<number> {
    return new Promise((resolve, reject) => {
      const http = createServer((_req, res) => {
        // Plain HTTP is never served.
        res.writeHead(426, { "Content-Type": "text/plain", Connection: "close" });
        res.end();
      });
      http.headersTimeout = 5_000;
      http.requestTimeout = 5_000;
      const onError = (err: Error) => {
        http.removeAllListeners();
        http.close();
        reject(err);
      };
      http.once("error", onError);
      http.listen({ port, host: LOOPBACK, exclusive: true }, () => {
        http.off("error", onError);
        const actual = (http.address() as AddressInfo).port;
        this.http = http;
        this.wss = new WebSocketServer({
          server: http,
          maxPayload: LIMITS.maxMessageBytes,
          perMessageDeflate: false,
          clientTracking: false,
          verifyClient: (info, cb) => {
            if (this.isAcceptableUpgrade(info.origin, info.req, actual)) cb(true);
            else cb(false, 403, "Forbidden");
          },
        });
        this.wss.on("connection", (ws, req) => this.onConnection(ws, req));
        this.wss.on("error", (err) => this.reportError(`WebSocket server error: ${err.message}`));
        http.on("error", (err) => this.reportError(`HTTP server error: ${err.message}`));
        resolve(actual);
      });
    });
  }

  async stop(): Promise<void> {
    this.cancelPairing();
    for (const conn of [...this.conns]) this.close(conn, CLOSE_CODES.normal, "Desktop shutting down");
    for (const conn of [...this.conns]) conn.ws.terminate();
    const wss = this.wss;
    const http = this.http;
    this.wss = null;
    this.http = null;
    this._port = null;
    await new Promise<void>((r) => (wss ? wss.close(() => r()) : r()));
    await new Promise<void>((r) => (http ? http.close(() => r()) : r()));
  }

  // ---- upgrade checks and socket caps ------------------------------------------------

  private allowedExtensionId(origin: string | undefined): string | null {
    const id = extensionIdFromOrigin(origin);
    return isAllowedExtensionId(id, this.extraExtensionIds) ? id : null;
  }

  private isAcceptableUpgrade(origin: string | undefined, req: IncomingMessage, port: number): boolean {
    // DNS-rebinding defence: a browser page on evil.example resolving to 127.0.0.1 still sends Host: evil.example.
    const host = req.headers.host;
    if (host !== `${LOOPBACK}:${port}` && host !== `localhost:${port}`) return false;
    // Only our own extension (pinned id from the manifest key).
    return this.allowedExtensionId(origin) !== null;
  }

  private liveConnections(pred: (c: Connection) => boolean): Connection[] {
    return [...this.conns].filter((c) => !c.closing && pred(c));
  }

  private onConnection(ws: WebSocket, req: IncomingMessage): void {
    const extensionId = this.allowedExtensionId(req.headers.origin);
    if (!extensionId) {
      ws.close(CLOSE_CODES.policy, "Origin rejected");
      return;
    }
    // Sockets still in the handshake have their own cap; a new one evicts the oldest so idle
    // sockets can't lock the extension out.
    const pendingConns = this.liveConnections((c) => c.phase.kind !== "authenticated");
    for (let i = 0; i <= pendingConns.length - this.limits.maxPendingSockets; i++) {
      this.close(pendingConns[i]!, CLOSE_CODES.authTimeout, "Too many pending connections");
    }
    const conn: Connection = {
      ws,
      extensionId,
      phase: { kind: "new" },
      sessionExpiresAt: 0,
      authenticatedAt: 0,
      bucket: new TokenBucket(this.limits.maxMessagesPerSecond, this.limits.maxMessagesPerSecond, this.now),
      authTimer: null,
      idleTimer: null,
      sessionTimer: null,
      queue: Promise.resolve(),
      closing: false,
      lastActiveAt: 0,
    };
    this.conns.add(conn);
    this.armAuthTimer(conn);
    ws.on("message", (data, isBinary) => this.onMessage(conn, data, isBinary));
    ws.on("close", () => this.onClose(conn));
    ws.on("error", () => {
      // ws closes the socket itself (e.g. 1009 for an oversized frame); nothing else to do.
    });
  }

  private armAuthTimer(conn: Connection): void {
    if (conn.authTimer) clearTimeout(conn.authTimer);
    conn.authTimer = setTimeout(() => this.close(conn, CLOSE_CODES.authTimeout, "Authentication timeout"), this.limits.authTimeoutMs);
  }

  private armIdleTimer(conn: Connection): void {
    if (conn.idleTimer) clearTimeout(conn.idleTimer);
    conn.idleTimer = setTimeout(() => this.close(conn, CLOSE_CODES.idle, "Idle timeout"), this.limits.idleTimeoutMs);
  }

  private clearTimers(conn: Connection): void {
    for (const t of [conn.authTimer, conn.idleTimer, conn.sessionTimer]) if (t) clearTimeout(t);
    conn.authTimer = conn.idleTimer = conn.sessionTimer = null;
  }

  private close(conn: Connection, code: number, reason: string): void {
    if (conn.closing) return;
    // A client that drops after our real pairing challenge most likely found our proof wrong
    // (the user typed a different code).
    this.notePairingAbandoned(conn);
    conn.closing = true;
    this.clearTimers(conn);
    try {
      conn.ws.close(code, reason);
    } catch {
      conn.ws.terminate();
    }
    // Don't wait 30 s for a misbehaving peer to complete the close handshake.
    setTimeout(() => conn.ws.terminate(), 2_000).unref();
  }

  private onClose(conn: Connection): void {
    if (!conn.closing) this.notePairingAbandoned(conn);
    conn.closing = true;
    this.clearTimers(conn);
    this.conns.delete(conn);
    for (const [id, p] of this.pending) {
      if (p.conn !== conn) continue;
      clearTimeout(p.timer);
      this.pending.delete(id);
      p.resolve({ ok: false, error: { code: "not-connected", message: "The extension disconnected" } });
    }
    if (conn.phase.kind === "authenticated") this.opts.hooks?.onConnectionChanged?.();
  }

  // ---- inbound frames --------------------------------------------------------------

  private onMessage(conn: Connection, data: RawData, isBinary: boolean): void {
    if (conn.closing) return;
    if (!conn.bucket.take()) return this.close(conn, CLOSE_CODES.rateLimited, "Rate limit exceeded");
    if (isBinary) return this.close(conn, CLOSE_CODES.policy, "Binary frames are not accepted");
    const msg = parseClientMessage(Array.isArray(data) ? Buffer.concat(data) : data);
    if (!msg) return this.close(conn, CLOSE_CODES.policy, "Invalid message");
    if (conn.phase.kind === "authenticated") {
      if (this.now() >= conn.sessionExpiresAt) return this.close(conn, CLOSE_CODES.sessionExpired, "Session expired");
      this.armIdleTimer(conn);
    }
    // Handlers await HMACs; keep per-connection order.
    conn.queue = conn.queue
      .then(() => (conn.closing ? undefined : this.handle(conn, msg)))
      .catch((err: unknown) => {
        this.reportError(`Message handling failed: ${err instanceof Error ? err.message : "unknown error"}`);
        this.close(conn, CLOSE_CODES.policy, "Internal error");
      });
  }

  private async handle(conn: Connection, msg: ClientMessage): Promise<void> {
    const phase = conn.phase;
    switch (phase.kind) {
      case "new":
        if (msg.type === "PAIR_INIT") return this.handlePairInit(conn, msg);
        if (msg.type === "HELLO") return this.handleHello(conn, msg);
        break;
      case "pair-challenged":
        if (msg.type === "PAIR_CONFIRM") return this.handlePairConfirm(conn, phase, msg);
        break;
      case "paired":
        if (msg.type === "HELLO") return this.handleHello(conn, msg);
        break;
      case "auth-challenged":
        if (msg.type === "AUTH") return this.handleAuth(conn, phase, msg);
        break;
      case "authenticated":
        switch (msg.type) {
          case "PING":
            return this.send(conn, { type: "PONG", id: generateId(), replyTo: msg.id });
          case "EVENT":
            if (msg.event.type === "STATUS") conn.lastActiveAt = this.now();
            this.opts.hooks?.onEvent?.(phase.deviceId, msg.event);
            return;
          case "RESULT":
            return this.handleResult(conn, msg);
        }
        break;
    }
    return this.close(conn, CLOSE_CODES.policy, "Unexpected message");
  }

  // ---- pairing ---------------------------------------------------------------------

  /** The pairing session if a window is open and the code hasn't expired. */
  private openSession(): PairingSession | null {
    const s = this.pairing;
    if (!s) return null;
    if (this.now() >= s.expiresAt) {
      this.setPairing(null);
      return null;
    }
    return s;
  }

  private async handlePairInit(conn: Connection, msg: Extract<ClientMessage, { type: "PAIR_INIT" }>): Promise<void> {
    const session = this.openSession();
    if (session) {
      if (session.attempts >= this.limits.maxPairingAttempts) {
        // Only reachable while a code is shown, so this reveals nothing to a prober with no code.
        this.setPairing(null);
        this.opts.hooks?.onPairingResult?.({ ok: false, reason: "too-many-attempts" });
        return this.rejectPairing(conn, msg.id, "too-many-attempts");
      }
      // Count before any await so parallel sockets can't collect more proofs than allowed.
      session.attempts += 1;
    }
    const serverNonce = generateNonce();
    let codeKey: CryptoKey | null = null;
    let serverProof: string;
    let expectedClientProof: string;
    if (session) {
      codeKey = await pairingCodeKey(session.code);
      serverProof = await pairServerProof(codeKey, msg.clientNonce, serverNonce);
      expectedClientProof = await pairClientProof(codeKey, msg.clientNonce, serverNonce);
    } else {
      serverProof = await decoyAfterWork(msg.clientNonce, serverNonce);
      expectedClientProof = decoyProof();
    }
    if (conn.closing) return;
    conn.phase = {
      kind: "pair-challenged",
      session,
      codeKey,
      clientNonce: msg.clientNonce,
      serverNonce,
      expectedClientProof,
      clientName: msg.clientName.trim().slice(0, 80) || "Chrome extension",
    };
    this.send(conn, { type: "PAIR_CHALLENGE", id: generateId(), replyTo: msg.id, serverNonce, serverProof });
  }

  private async handlePairConfirm(
    conn: Connection,
    phase: Extract<Phase, { kind: "pair-challenged" }>,
    msg: Extract<ClientMessage, { type: "PAIR_CONFIRM" }>,
  ): Promise<void> {
    const proofOk = timingSafeEqualHex(msg.clientProof, phase.expectedClientProof);
    const session = phase.session;
    // The code must still be the one shown: not consumed by another socket, cancelled, replaced or expired.
    const stillOpen = session !== null && this.pairing === session && this.now() < session.expiresAt;
    if (!proofOk || !stillOpen || !phase.codeKey) {
      if (session && stillOpen) this.notePairingFailed(session);
      conn.phase = { kind: "new" }; // already reported; don't report again on close
      return this.rejectPairing(conn, msg.id, "rejected");
    }
    // One-time code: consume it before any await so a concurrent confirm can't reuse it.
    this.setPairing(null);
    conn.phase = { kind: "paired" };
    const keyBytes = await deriveDeviceKeyBytes(phase.codeKey, phase.clientNonce, phase.serverNonce);
    const device: StoredDevice = {
      id: generateId(),
      name: phase.clientName,
      extensionId: conn.extensionId,
      pairedAt: this.now(),
      lastSeenAt: null,
      revoked: false,
    };
    try {
      this.opts.store.addDevice(device, keyBytes);
    } finally {
      keyBytes.fill(0);
    }
    this.opts.hooks?.onDevicesChanged?.();
    this.opts.hooks?.onPairingResult?.({ ok: true, deviceId: device.id, clientName: device.name });
    if (conn.closing) return;
    // No key material: both sides derived the key on their own.
    this.send(conn, {
      type: "PAIR_ACCEPTED",
      id: generateId(),
      replyTo: msg.id,
      deviceId: device.id,
      desktopName: this.opts.desktopName.slice(0, 80),
    });
    // The client runs HELLO on this socket next; give it a fresh handshake window.
    this.armAuthTimer(conn);
  }

  private rejectPairing(conn: Connection, replyTo: string, reason: "rejected" | "too-many-attempts"): void {
    this.send(conn, { type: "PAIR_REJECTED", id: generateId(), replyTo, reason });
    this.close(conn, CLOSE_CODES.authFailed, "Pairing rejected");
  }

  /** A real challenge went out and the attempt ended without success. */
  private notePairingFailed(session: PairingSession): void {
    if (this.pairing !== session) return;
    if (session.attempts >= this.limits.maxPairingAttempts) {
      this.setPairing(null);
      this.opts.hooks?.onPairingResult?.({ ok: false, reason: "too-many-attempts" });
    } else {
      this.opts.hooks?.onPairingResult?.({ ok: false, reason: "mismatch" });
    }
  }

  private notePairingAbandoned(conn: Connection): void {
    if (conn.phase.kind === "pair-challenged" && conn.phase.session) {
      const session = conn.phase.session;
      conn.phase = { kind: "new" };
      this.notePairingFailed(session);
    }
  }

  // ---- authentication ----------------------------------------------------------------

  private async handleHello(conn: Connection, msg: Extract<ClientMessage, { type: "HELLO" }>): Promise<void> {
    if (!msg.protocolVersions.includes(PROTOCOL_VERSION)) {
      this.send(conn, { type: "AUTH_FAILED", id: generateId(), replyTo: msg.id, reason: "unsupported-version" });
      return this.close(conn, CLOSE_CODES.authFailed, "Authentication failed");
    }
    const found = this.opts.store.listDevices().find((d) => d.id === msg.deviceId && !d.revoked) ?? null;
    // A device is bound to the extension id that paired it.
    const device = found && found.extensionId === conn.extensionId ? found : null;
    const keyBytes = device ? this.opts.store.getDeviceKey(device.id) : null;
    const serverNonce = generateNonce();
    let serverProof: string;
    let expectedClientProof: string;
    if (device && keyBytes) {
      const key = await importHmacKey(keyBytes);
      keyBytes.fill(0);
      serverProof = await authServerProof(key, msg.deviceId, msg.clientNonce, serverNonce);
      expectedClientProof = await authClientProof(key, msg.deviceId, msg.clientNonce, serverNonce);
    } else {
      serverProof = await decoyAfterWork(msg.clientNonce, serverNonce);
      expectedClientProof = decoyProof();
    }
    if (conn.closing) return;
    conn.phase = {
      kind: "auth-challenged",
      deviceId: msg.deviceId,
      device: device && keyBytes ? device : null,
      expectedClientProof,
    };
    this.send(conn, { type: "AUTH_CHALLENGE", id: generateId(), replyTo: msg.id, serverNonce, serverProof });
  }

  private handleAuth(
    conn: Connection,
    phase: Extract<Phase, { kind: "auth-challenged" }>,
    msg: Extract<ClientMessage, { type: "AUTH" }>,
  ): void {
    const proofOk = timingSafeEqualHex(msg.clientProof, phase.expectedClientProof);
    const device = phase.device;
    // Revoked between HELLO and AUTH counts as unknown.
    const current = device ? this.opts.store.listDevices().find((d) => d.id === device.id && !d.revoked) : undefined;
    if (!device || !current || !proofOk) {
      this.send(conn, {
        type: "AUTH_FAILED",
        id: generateId(),
        replyTo: msg.id,
        reason: !device || !current ? "unknown-device" : "bad-proof",
      });
      return this.close(conn, CLOSE_CODES.authFailed, "Authentication failed");
    }

    const previous = this.connectionFor(device.id);
    if (previous && previous !== conn) this.close(previous, CLOSE_CODES.replaced, "Replaced by a newer connection");
    // Authenticated sockets are capped too; the oldest makes way.
    const authed = this.liveConnections((c) => c !== conn && c.phase.kind === "authenticated").sort(
      (a, b) => a.authenticatedAt - b.authenticatedAt,
    );
    for (let i = 0; i <= authed.length - this.limits.maxConcurrentSockets; i++) {
      this.close(authed[i]!, CLOSE_CODES.replaced, "Replaced by a newer connection");
    }

    const now = this.now();
    conn.phase = { kind: "authenticated", deviceId: device.id };
    conn.authenticatedAt = now;
    conn.lastActiveAt = now;
    conn.sessionExpiresAt = now + this.limits.sessionTtlMs;
    if (conn.authTimer) clearTimeout(conn.authTimer);
    conn.authTimer = null;
    conn.sessionTimer = setTimeout(
      () => this.close(conn, CLOSE_CODES.sessionExpired, "Session expired"),
      Math.min(this.limits.sessionTtlMs, MAX_TIMER_MS),
    );
    this.armIdleTimer(conn);
    this.opts.store.touchDevice(device.id, now);
    this.send(conn, {
      type: "WELCOME",
      id: generateId(),
      replyTo: msg.id,
      sessionId: generateId(),
      sessionExpiresAt: conn.sessionExpiresAt,
      protocolVersion: PROTOCOL_VERSION,
      desktopVersion: this.opts.desktopVersion.slice(0, 32),
    });
    this.opts.hooks?.onDevicesChanged?.();
    this.opts.hooks?.onConnectionChanged?.();
  }

  // ---- commands ----------------------------------------------------------------------

  private handleResult(conn: Connection, msg: Extract<ClientMessage, { type: "RESULT" }>): void {
    const p = this.pending.get(msg.replyTo);
    // Late (after timeout) or not ours: ignore.
    if (!p || p.conn !== conn) return;
    clearTimeout(p.timer);
    this.pending.delete(msg.replyTo);
    if (!msg.ok) {
      p.resolve({ ok: false, error: { code: msg.error.code, message: msg.error.message } });
      return;
    }
    const parsed = parseCommandResult(p.type, msg.payload);
    if (!parsed.ok) {
      p.resolve({ ok: false, error: { code: "internal", message: "The extension sent an invalid result" } });
      return;
    }
    p.resolve({ ok: true, payload: parsed.value });
  }

  private send(conn: Connection, msg: DistributiveOmit<ServerMessage, "v">): void {
    if (conn.ws.readyState !== conn.ws.OPEN) return;
    conn.ws.send(JSON.stringify({ v: PROTOCOL_VERSION, ...msg }));
  }

  // ---- public API --------------------------------------------------------------------

  /** Begin pairing: a fresh one-time code (replaces any previous one). */
  startPairing(): { code: string; expiresAt: number } {
    const code = generatePairingCode();
    const expiresAt = this.now() + this.limits.pairingCodeTtlMs;
    this.setPairing({ code, expiresAt, attempts: 0, timer: setTimeout(() => this.setPairing(null), this.limits.pairingCodeTtlMs) });
    return { code: formatPairingCode(code), expiresAt };
  }

  cancelPairing(): void {
    if (this.pairing) this.setPairing(null);
  }

  get pairingInfo(): { code: string; expiresAt: number } | null {
    return this.pairing ? { code: formatPairingCode(this.pairing.code), expiresAt: this.pairing.expiresAt } : null;
  }

  private setPairing(next: PairingSession | null): void {
    if (this.pairing) clearTimeout(this.pairing.timer);
    this.pairing = next;
    this.opts.hooks?.onPairingChanged?.(this.pairingInfo);
  }

  /** Revoke a device: REVOKED + close its connection, and mark it revoked (key erased) in storage. */
  unpair(deviceId: string): void {
    this.opts.store.revokeDevice(deviceId);
    const conn = this.connectionFor(deviceId);
    if (conn) {
      this.send(conn, { type: "REVOKED", id: generateId() });
      this.close(conn, CLOSE_CODES.revoked, "Device revoked");
    }
    this.opts.hooks?.onDevicesChanged?.();
  }

  unpairAll(): void {
    for (const d of this.opts.store.listDevices()) if (!d.revoked) this.unpair(d.id);
    // Also drop unauthenticated sockets (e.g. mid-pairing).
    for (const conn of [...this.conns]) if (conn.phase.kind !== "authenticated") this.close(conn, CLOSE_CODES.normal, "Data deleted");
  }

  connectedDeviceIds(): string[] {
    return this.liveConnections((c) => c.phase.kind === "authenticated").map((c) => deviceIdOf(c)!);
  }

  private connectionFor(deviceId: string): Connection | undefined {
    return this.liveConnections((c) => deviceIdOf(c) === deviceId)[0];
  }

  /** The authenticated connection that most recently reported status. */
  private target(): Connection | undefined {
    let best: Connection | undefined;
    for (const c of this.liveConnections((x) => x.phase.kind === "authenticated")) {
      if (!best || c.lastActiveAt >= best.lastActiveAt) best = c;
    }
    return best;
  }

  /** Send a command to the extension and await its validated RESULT. Never rejects. */
  sendCommand(command: DesktopCommand): Promise<CommandOutcome> {
    const cmd = parseDesktopCommand(command);
    if (!cmd) return Promise.resolve({ ok: false, error: { code: "internal", message: "Invalid command" } });
    const conn = this.target();
    if (!conn) {
      return Promise.resolve({ ok: false, error: { code: "not-connected", message: "The Chrome extension is not connected" } });
    }
    const id = generateId();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ ok: false, error: { code: "timeout", message: "The extension did not respond in time" } });
      }, this.limits.requestTimeoutMs);
      this.pending.set(id, { conn, type: cmd.type, resolve, timer });
      this.send(conn, { type: "COMMAND", id, command: cmd });
    });
  }

  private reportError(message: string): void {
    this.opts.hooks?.onError?.(message);
  }
}
