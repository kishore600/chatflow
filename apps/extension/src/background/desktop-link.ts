// Client side of the desktop <-> extension protocol (packages/messaging, see the header of
// protocol.ts). Lives in the MV3 service worker. State survives worker suspension: the
// non-secret link record is in chrome.storage.local and the device key is a non-extractable
// CryptoKey in IndexedDB (storage/desktop-link.ts). A chrome.alarms tick re-opens the
// connection if the worker was suspended.
//
// Mutual proof, no secret on the wire. Each socket runs one handshake state machine:
//   pairing: PAIR_INIT -> [challenge: verify serverProof] -> PAIR_CONFIRM -> [confirm]
//            -> PAIR_ACCEPTED (derive + store key) -> auth handshake on the SAME socket
//   auth:    HELLO -> [challenge: verify serverProof] -> AUTH -> [proof] -> WELCOME
// If a serverProof does not verify, the socket is closed WITHOUT sending anything more and
// the port counts as "not ChatFlow" (the next port is tried; the pairing is never deleted).
import {
  DEFAULT_PORTS,
  LIMITS,
  PROTOCOL_VERSION,
  authClientProof,
  authServerProof,
  byteLength,
  deriveDeviceKeyBytes,
  generateId,
  generateNonce,
  importHmacKey,
  isValidPairingCode,
  normalizePairingCode,
  pairClientProof,
  pairServerProof,
  pairingCodeKey,
  parseServerMessage,
  timingSafeEqualHex,
  type ClientMessage,
  type DesktopCommand,
  type DistributiveOmit,
  type ExtensionEvent,
  type ServerMessage,
} from "@chatflow/messaging";
import type { LinkRecord, LinkStore } from "../storage/desktop-link";
import { fail, type ContentResponse, type LinkStatus, type PairResult } from "../shared/messages";

export const BACKOFF_START_MS = 1_000;
export const BACKOFF_MAX_MS = 30_000;
const OPEN_TIMEOUT_MS = 3_000;
const COMMAND_TIMEOUT_MS = LIMITS.requestTimeoutMs - 500;
const CLIENT_NAME = "ChatFlow for Chrome";

export interface WebSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}

export interface LinkDeps {
  createSocket(url: string): WebSocketLike;
  store: LinkStore;
  extensionVersion: string;
  handleCommand(cmd: DesktopCommand): Promise<ContentResponse>;
  /** Called after WELCOME: send initial STATUS and the bookmark count. */
  onConnected?(): void;
  onStatusChange?(s: LinkStatus): void;
  now?(): number;
}

type Frame = DistributiveOmit<ClientMessage, "v" | "id">;

/** How a pairing attempt on one socket ended. `next`: try another port. */
type PairOutcome = { ok: true; desktopName: string } | { ok: false; reason: string; next: boolean };
/**
 * How an auth handshake ended. "fake": the peer did not prove it holds the key (or went silent
 * before doing so): not ChatFlow, try the next port. "refused": a verified desktop turned us down
 * for a reason that keeps the pairing. "unpaired": the pairing was cleared.
 */
type AuthOutcome = "authenticated" | "fake" | "refused" | "unpaired" | "closed";

type Handshake =
  | {
      kind: "pair";
      phase: "challenge" | "confirm";
      initId: string;
      confirmId: string | null;
      clientNonce: string;
      serverNonce: string | null;
      codeKey: CryptoKey;
      timer: ReturnType<typeof setTimeout>;
      resolve(o: PairOutcome): void;
    }
  | {
      kind: "auth";
      phase: "challenge" | "proof";
      helloId: string;
      authId: string | null;
      clientNonce: string;
      timer: ReturnType<typeof setTimeout>;
      resolve(o: AuthOutcome): void;
    };

export class DesktopLink {
  private record: LinkRecord | null = null;
  private key: CryptoKey | null = null;
  private status: LinkStatus = { state: "unpaired" };
  private ws: WebSocketLike | null = null;
  private generation = 0;
  /** Bumped when a scan must stop (pairing started, unpaired). */
  private epoch = 0;
  private authenticated = false;
  private hs: Handshake | null = null;
  private rx: Promise<void> = Promise.resolve();
  private pairing = false;
  private connecting = false;
  private backoff = BACKOFF_START_MS;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private lastRx = 0;
  /** After a refusal that keeps the pairing, only the alarm retries (fast retries are pointless). */
  private slowRetryOnly = false;

  constructor(private readonly deps: LinkDeps) {}

  getStatus(): LinkStatus {
    return { ...this.status };
  }

  isConnected(): boolean {
    return this.authenticated;
  }

  async init(): Promise<void> {
    const stored = await this.deps.store.load();
    if (!stored) return this.setStatus({ state: "unpaired" });
    this.record = stored.record;
    this.key = stored.key;
    this.setStatus({ state: "connecting", desktopName: stored.record.desktopName });
    void this.connect();
  }

  /** Re-read storage (e.g. "Delete all data" removed the link from another context). */
  async syncFromStorage(): Promise<void> {
    const stored = await this.deps.store.load();
    if (!stored && this.record) this.dropLocal();
    else if (stored && !this.record && !this.pairing) await this.init();
  }

  /** Alarm tick: reconnect when paired but not connected. */
  ensureConnected(): void {
    if (!this.record || this.authenticated || this.connecting || this.pairing) return;
    if (this.ws && this.ws.readyState <= 1) return; // CONNECTING or OPEN
    this.clearReconnect();
    this.slowRetryOnly = false;
    void this.connect();
  }

  /** User pressed Unpair/forget (or the desktop revoked us): delete the key and close. */
  async unpair(): Promise<void> {
    this.dropLocal();
    await this.deps.store.clear();
  }

  async pair(rawCode: string): Promise<PairResult> {
    const code = normalizePairingCode(rawCode);
    if (!isValidPairingCode(code)) return { ok: false, reason: "invalid-code" };
    if (this.pairing) return { ok: false, reason: "busy" };
    this.pairing = true;
    const epoch = ++this.epoch;
    let succeeded = false;
    try {
      this.clearReconnect();
      this.closeSocket();
      const codeKey = await pairingCodeKey(code);
      let reached = false;
      let sawMismatch = false;
      let lastReason = "unreachable";
      for (const port of DEFAULT_PORTS) {
        const ws = await this.openSocket(port);
        if (epoch !== this.epoch) {
          ws?.close(1000);
          return { ok: false, reason: "closed" };
        }
        if (!ws) continue;
        reached = true;
        this.adopt(ws);
        const outcome = await this.startPairing(codeKey);
        if (outcome.ok) {
          succeeded = true;
          return outcome;
        }
        if (!outcome.next) return { ok: false, reason: outcome.reason };
        if (outcome.reason === "code-mismatch") sawMismatch = true;
        lastReason = outcome.reason;
        if (epoch !== this.epoch) return { ok: false, reason: "closed" };
      }
      return { ok: false, reason: sawMismatch ? "code-mismatch" : reached ? lastReason : "unreachable" };
    } finally {
      this.pairing = false;
      // Restore normal operation if we were already paired.
      if (!succeeded && epoch === this.epoch && this.record) void this.connect();
    }
  }

  sendEvent(event: ExtensionEvent): boolean {
    if (!this.authenticated) return false;
    return this.send({ type: "EVENT", event });
  }

  // ---- connection ----------------------------------------------------------

  private async connect(): Promise<void> {
    if (!this.record || !this.key || this.connecting || this.pairing || this.ws) return;
    this.connecting = true;
    const epoch = this.epoch;
    const record = this.record;
    try {
      this.setStatus({ state: "connecting", desktopName: record.desktopName });
      let sawFake = false;
      for (const port of DEFAULT_PORTS) {
        const ws = await this.openSocket(port);
        if (!this.record || epoch !== this.epoch || this.pairing) {
          ws?.close(1000);
          return;
        }
        if (!ws) continue;
        this.adopt(ws);
        const outcome = await this.authenticate();
        if (outcome === "fake") {
          sawFake = true;
          continue; // not ChatFlow: next port
        }
        this.afterAuth(outcome);
        return;
      }
      if (!this.record || epoch !== this.epoch) return;
      this.setStatus({
        state: "error",
        desktopName: record.desktopName,
        error: sawFake ? "Couldn't verify the desktop app. If you unpaired or reset it, open ChatFlow options, click Forget this desktop, and pair again." : "Can't reach the desktop app",
      });
      this.scheduleReconnect();
    } finally {
      this.connecting = false;
    }
  }

  private openSocket(port: number): Promise<WebSocketLike | null> {
    return new Promise((resolve) => {
      let ws: WebSocketLike;
      try {
        ws = this.deps.createSocket(`ws://127.0.0.1:${port}`);
      } catch {
        resolve(null);
        return;
      }
      let settled = false;
      const done = (result: WebSocketLike | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (!result) {
          ws.onopen = ws.onerror = ws.onclose = ws.onmessage = null;
          try {
            ws.close();
          } catch {
            /* already closed */
          }
        }
        resolve(result);
      };
      const timer = setTimeout(() => done(null), OPEN_TIMEOUT_MS);
      ws.onopen = () => done(ws);
      ws.onerror = () => done(null);
      ws.onclose = () => done(null);
    });
  }

  /** Take ownership of an open socket and wire its handlers. */
  private adopt(ws: WebSocketLike) {
    const gen = ++this.generation;
    this.ws = ws;
    this.authenticated = false;
    this.lastRx = Date.now();
    ws.onmessage = (ev) => gen === this.generation && this.onFrame(gen, ev.data);
    ws.onerror = () => undefined; // close follows
    ws.onclose = () => gen === this.generation && this.onClosed();
  }

  // ---- handshakes ----------------------------------------------------------

  private armTimer(): ReturnType<typeof setTimeout> {
    return setTimeout(() => {
      const hs = this.hs;
      if (!hs) return;
      // Silence before the peer proved itself means "not ChatFlow"; after, a stalled desktop.
      this.abort({ ok: false, reason: "timeout", next: true }, hs.kind === "auth" && hs.phase === "proof" ? "closed" : "fake");
    }, LIMITS.authTimeoutMs);
  }

  /** End the current handshake with the outcome for its kind. */
  private settle(pair: PairOutcome, auth: AuthOutcome) {
    const hs = this.hs;
    if (!hs) return;
    this.hs = null;
    clearTimeout(hs.timer);
    if (hs.kind === "pair") hs.resolve(pair);
    else hs.resolve(auth);
  }

  /** Settle the handshake with a specific outcome, then drop the socket. */
  private abort(pair: PairOutcome, auth: AuthOutcome, code = 1000) {
    this.settle(pair, auth);
    this.closeSocket(code);
  }

  private startPairing(codeKey: CryptoKey): Promise<PairOutcome> {
    return new Promise((resolve) => {
      const initId = generateId();
      const clientNonce = generateNonce();
      this.hs = { kind: "pair", phase: "challenge", initId, confirmId: null, clientNonce, serverNonce: null, codeKey, timer: this.armTimer(), resolve };
      const sent = this.sendRaw({
        v: PROTOCOL_VERSION,
        type: "PAIR_INIT",
        id: initId,
        clientNonce,
        clientName: CLIENT_NAME,
        extensionVersion: this.deps.extensionVersion,
      });
      if (!sent) {
        this.abort({ ok: false, reason: "closed", next: true }, "closed");
      }
    });
  }

  private authenticate(): Promise<AuthOutcome> {
    return new Promise((resolve) => {
      const helloId = generateId();
      const clientNonce = generateNonce();
      this.hs = { kind: "auth", phase: "challenge", helloId, authId: null, clientNonce, timer: this.armTimer(), resolve };
      const sent = this.record
        ? this.sendRaw({
            v: PROTOCOL_VERSION,
            type: "HELLO",
            id: helloId,
            deviceId: this.record.deviceId,
            clientNonce,
            protocolVersions: [PROTOCOL_VERSION],
            extensionVersion: this.deps.extensionVersion,
          })
        : false;
      if (!sent) {
        this.abort({ ok: false, reason: "closed", next: true }, "closed");
      }
    });
  }

  /** Outcome of an auth handshake nobody is awaiting (the one right after pairing). */
  private afterAuth(outcome: AuthOutcome) {
    if (outcome === "authenticated" || outcome === "unpaired" || outcome === "refused") return;
    if (!this.record) return;
    if (outcome === "fake") {
      this.setStatus({ state: "error", desktopName: this.record.desktopName, error: "Couldn't verify the desktop app. If you unpaired or reset it, open ChatFlow options, click Forget this desktop, and pair again." });
    } else if (this.status.state !== "error") {
      this.setStatus({ state: "connecting", desktopName: this.record.desktopName });
    }
    this.scheduleReconnect();
  }

  private onFrame(gen: number, data: unknown) {
    const msg = parseServerMessage(data);
    if (!msg) {
      this.protocolViolation();
      return;
    }
    this.lastRx = Date.now();
    // Frames are handled strictly in order even though the proofs are asynchronous.
    this.rx = this.rx.then(() => (gen === this.generation ? this.process(gen, msg) : undefined)).catch(() => {
      if (gen === this.generation) this.protocolViolation();
    });
  }

  private protocolViolation() {
    const wasHandshake = this.hs !== null;
    this.closeSocket(1008);
    if (!wasHandshake) this.onClosed();
  }

  private async process(gen: number, msg: ServerMessage): Promise<void> {
    const hs = this.hs;
    switch (msg.type) {
      case "PAIR_CHALLENGE": {
        if (hs?.kind !== "pair" || hs.phase !== "challenge" || msg.replyTo !== hs.initId) return;
        const expected = await pairServerProof(hs.codeKey, hs.clientNonce, msg.serverNonce);
        if (gen !== this.generation || this.hs !== hs) return;
        if (!timingSafeEqualHex(expected, msg.serverProof)) {
          // Not the desktop that shows this code. Say nothing more to it.
          this.abort({ ok: false, reason: "code-mismatch", next: true }, "fake");
          return;
        }
        const clientProof = await pairClientProof(hs.codeKey, hs.clientNonce, msg.serverNonce);
        if (gen !== this.generation || this.hs !== hs) return;
        hs.phase = "confirm";
        hs.serverNonce = msg.serverNonce;
        hs.confirmId = generateId();
        clearTimeout(hs.timer);
        hs.timer = this.armTimer();
        this.sendRaw({ v: PROTOCOL_VERSION, type: "PAIR_CONFIRM", id: hs.confirmId, replyTo: msg.id, clientProof });
        return;
      }
      case "PAIR_ACCEPTED": {
        if (hs?.kind !== "pair" || hs.phase !== "confirm" || msg.replyTo !== hs.confirmId || hs.serverNonce === null) return;
        const raw = await deriveDeviceKeyBytes(hs.codeKey, hs.clientNonce, hs.serverNonce);
        let key: CryptoKey;
        try {
          key = await importHmacKey(raw, false); // non-extractable
        } finally {
          raw.fill(0);
        }
        if (gen !== this.generation || this.hs !== hs) return;
        const record: LinkRecord = { deviceId: msg.deviceId, desktopName: msg.desktopName, pairedAt: (this.deps.now ?? Date.now)() };
        // Set before saving: the storage change event must find us already paired.
        this.record = record;
        this.key = key;
        try {
          await this.deps.store.save(record, key);
        } catch {
          this.record = null;
          this.key = null;
          this.abort({ ok: false, reason: "storage", next: false }, "closed");
          return;
        }
        if (gen !== this.generation || this.hs !== hs) return;
        this.settle({ ok: true, desktopName: msg.desktopName }, "closed");
        this.setStatus({ state: "connecting", desktopName: msg.desktopName });
        // Same socket: straight into the HELLO exchange.
        void this.authenticate().then((o) => this.afterAuth(o));
        return;
      }
      case "PAIR_REJECTED": {
        if (hs?.kind !== "pair" || (msg.replyTo !== hs.initId && msg.replyTo !== hs.confirmId)) return;
        this.abort({ ok: false, reason: msg.reason, next: false }, "closed");
        return;
      }
      case "AUTH_CHALLENGE": {
        if (hs?.kind !== "auth" || hs.phase !== "challenge" || msg.replyTo !== hs.helloId || !this.record || !this.key) return;
        const { deviceId } = this.record;
        const key = this.key;
        const expected = await authServerProof(key, deviceId, hs.clientNonce, msg.serverNonce);
        if (gen !== this.generation || this.hs !== hs) return;
        if (!timingSafeEqualHex(expected, msg.serverProof)) {
          // A fake server: close without answering, keep the pairing.
          this.abort({ ok: false, reason: "closed", next: true }, "fake");
          return;
        }
        const clientProof = await authClientProof(key, deviceId, hs.clientNonce, msg.serverNonce);
        if (gen !== this.generation || this.hs !== hs) return;
        hs.phase = "proof";
        hs.authId = generateId();
        clearTimeout(hs.timer);
        hs.timer = this.armTimer();
        this.sendRaw({ v: PROTOCOL_VERSION, type: "AUTH", id: hs.authId, replyTo: msg.id, clientProof });
        return;
      }
      case "WELCOME":
        if (hs?.kind !== "auth" || hs.phase !== "proof" || msg.replyTo !== hs.authId) return;
        this.authenticated = true;
        this.backoff = BACKOFF_START_MS;
        this.slowRetryOnly = false;
        this.settle({ ok: false, reason: "closed", next: true }, "authenticated");
        this.setStatus({ state: "connected", desktopName: this.record?.desktopName });
        this.startHeartbeat();
        this.deps.onConnected?.();
        return;
      case "AUTH_FAILED": {
        if (hs?.kind !== "auth") return;
        if (hs.phase === "challenge") {
          // Unverified peer: it may not claim our pairing is void.
          this.abort({ ok: false, reason: "closed", next: true }, "fake");
          return;
        }
        if (msg.replyTo !== hs.authId) return;
        if (msg.reason === "unknown-device" || msg.reason === "bad-proof") {
          this.settle({ ok: false, reason: "closed", next: true }, "unpaired");
          await this.unpair();
        } else {
          this.slowRetryOnly = true;
          this.setStatus({
            state: "error",
            desktopName: this.record?.desktopName,
            error: "The desktop app uses a different protocol version. Update ChatFlow.",
          });
          this.abort({ ok: false, reason: "closed", next: true }, "refused");
        }
        return;
      }
      case "REVOKED":
        if (this.authenticated) await this.unpair();
        return;
      case "PONG":
        return;
      case "COMMAND":
        if (!this.authenticated) return;
        void this.runCommand(msg.id, msg.command);
        return;
      default:
        return;
    }
  }

  private async runCommand(id: string, command: DesktopCommand) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<ContentResponse>((resolve) => {
      timer = setTimeout(() => resolve(fail("timeout", "The page did not answer in time")), COMMAND_TIMEOUT_MS);
    });
    let outcome: ContentResponse;
    try {
      outcome = await Promise.race([this.deps.handleCommand(command), timeout]);
    } catch {
      outcome = fail("internal", "Command failed");
    } finally {
      clearTimeout(timer);
    }
    const frame: Frame = outcome.ok
      ? { type: "RESULT", replyTo: id, ok: true, payload: outcome.payload }
      : { type: "RESULT", replyTo: id, ok: false, error: outcome.error };
    if (!this.send(frame)) {
      this.send({ type: "RESULT", replyTo: id, ok: false, error: { code: "internal", message: "Result too large" } });
    }
  }

  // ---- sending -------------------------------------------------------------

  private send(frame: Frame): boolean {
    return this.sendRaw({ v: PROTOCOL_VERSION, id: generateId(), ...frame } as ClientMessage);
  }

  private sendRaw(msg: ClientMessage): boolean {
    const ws = this.ws;
    if (!ws || ws.readyState !== 1) return false;
    const text = JSON.stringify(msg);
    if (byteLength(text) > LIMITS.maxMessageBytes) return false;
    try {
      ws.send(text);
      return true;
    } catch {
      return false;
    }
  }

  // ---- lifecycle helpers ---------------------------------------------------

  private startHeartbeat() {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (Date.now() - this.lastRx > LIMITS.idleTimeoutMs) {
        this.closeSocket();
        this.onClosed();
        return;
      }
      this.send({ type: "PING" });
    }, LIMITS.heartbeatMs);
  }

  private stopHeartbeat() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
  }

  private closeSocket(code = 1000) {
    const ws = this.ws;
    this.ws = null;
    this.authenticated = false;
    this.generation++; // ignore the stale socket's events
    this.stopHeartbeat();
    // Whoever is waiting on a handshake must not wait for events from a socket we ignore now.
    this.settle({ ok: false, reason: "closed", next: true }, this.hs?.kind === "auth" && this.hs.phase === "proof" ? "closed" : "fake");
    if (ws) {
      try {
        ws.close(code);
      } catch {
        /* already closed */
      }
    }
  }

  private onClosed() {
    const wasAuthenticated = this.authenticated;
    this.ws = null;
    this.authenticated = false;
    this.stopHeartbeat();
    if (this.hs) {
      // The code awaiting this handshake decides what happens next (next port, backoff).
      this.settle({ ok: false, reason: "closed", next: true }, this.hs.kind === "auth" && this.hs.phase === "proof" ? "closed" : "fake");
      return;
    }
    if (!this.record) return;
    if (this.status.state !== "error" || wasAuthenticated) {
      this.setStatus({ state: "connecting", desktopName: this.record.desktopName });
    }
    this.scheduleReconnect();
  }

  private scheduleReconnect() {
    if (this.reconnectTimer || !this.record || this.slowRetryOnly) return;
    const delay = this.backoff;
    this.backoff = Math.min(this.backoff * 2, BACKOFF_MAX_MS);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, delay);
  }

  private clearReconnect() {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  /** Forget locally without touching storage. */
  private dropLocal() {
    this.epoch++; // stop any scan in progress
    this.clearReconnect();
    this.record = null;
    this.key = null;
    this.closeSocket();
    this.backoff = BACKOFF_START_MS;
    this.slowRetryOnly = false;
    this.setStatus({ state: "unpaired" });
  }

  private setStatus(next: LinkStatus) {
    const prev = this.status;
    this.status = next;
    if (prev.state !== next.state || prev.desktopName !== next.desktopName || prev.error !== next.error) {
      this.deps.onStatusChange?.({ ...next });
    }
  }
}
