// A fake ChatFlow desktop that runs the REAL handshake helpers from @chatflow/messaging, so the
// client is tested against the actual proofs rather than canned frames.
import {
  authClientProof,
  authServerProof,
  decoyProof,
  deriveDeviceKeyBytes,
  generateId,
  generateNonce,
  importHmacKey,
  pairClientProof,
  pairServerProof,
  pairingCodeKey,
  timingSafeEqualHex,
} from "@chatflow/messaging";
import type { FakeSocket } from "./chrome-fake";

export interface FakeDesktopOptions {
  /** The code the desktop shows. null: pairing window closed (answers with decoy proofs). */
  code?: string | null;
  deviceId?: string;
  desktopName?: string;
  /** Key of an already paired device. */
  deviceKey?: CryptoKey | null;
  /** Ports where this desktop answers; others answer with a fake (wrong proofs). */
  realPorts?: number[];
  /** Always send a wrong serverProof (an impostor). */
  impostor?: boolean;
  /** Reply to AUTH with this instead of WELCOME. */
  authFailed?: "unknown-device" | "bad-proof" | "unsupported-version";
  /** Reply to HELLO with AUTH_FAILED right away (an unverified peer). */
  failAtHello?: "unknown-device" | "bad-proof";
  /** Reply to PAIR_CONFIRM with PAIR_REJECTED. */
  rejectPairing?: "rejected" | "too-many-attempts";
  /** Never answer. */
  silent?: boolean;
}

export class FakeDesktop {
  deviceKey: CryptoKey | null;
  deviceId: string;
  welcomed = 0;
  private pairState = new Map<FakeSocket, { cN: string; sN: string }>();
  private authState = new Map<FakeSocket, { cN: string; sN: string; deviceId: string }>();

  constructor(readonly opts: FakeDesktopOptions = {}) {
    this.deviceKey = opts.deviceKey ?? null;
    this.deviceId = opts.deviceId ?? "dev9";
  }

  /** Install as FakeSocket.responder. */
  readonly respond = (sock: FakeSocket, msg: Record<string, unknown>): void => {
    if (this.opts.silent) return;
    void this.handle(sock, msg);
  };

  private reply(sock: FakeSocket, frame: object) {
    sock.serverSend({ v: 1, id: generateId(), ...frame });
  }

  private isReal(sock: FakeSocket) {
    return !this.opts.impostor && (this.opts.realPorts ?? [sock.port]).includes(sock.port);
  }

  private async handle(sock: FakeSocket, msg: Record<string, unknown>) {
    switch (msg.type) {
      case "PAIR_INIT": {
        const cN = msg.clientNonce as string;
        const sN = generateNonce();
        this.pairState.set(sock, { cN, sN });
        const code = this.opts.code;
        const serverProof = code && this.isReal(sock) ? await pairServerProof(await pairingCodeKey(code), cN, sN) : decoyProof();
        this.reply(sock, { type: "PAIR_CHALLENGE", replyTo: msg.id, serverNonce: sN, serverProof });
        return;
      }
      case "PAIR_CONFIRM": {
        const st = this.pairState.get(sock);
        const code = this.opts.code;
        if (!st || !code) return;
        const codeKey = await pairingCodeKey(code);
        const ok = timingSafeEqualHex(await pairClientProof(codeKey, st.cN, st.sN), msg.clientProof as string);
        if (!ok || this.opts.rejectPairing) {
          this.reply(sock, { type: "PAIR_REJECTED", replyTo: msg.id, reason: this.opts.rejectPairing ?? "rejected" });
          return;
        }
        this.deviceKey = await importHmacKey(await deriveDeviceKeyBytes(codeKey, st.cN, st.sN), false);
        this.reply(sock, { type: "PAIR_ACCEPTED", replyTo: msg.id, deviceId: this.deviceId, desktopName: this.opts.desktopName ?? "Studio Mac" });
        return;
      }
      case "HELLO": {
        if (this.opts.failAtHello) {
          this.reply(sock, { type: "AUTH_FAILED", replyTo: msg.id, reason: this.opts.failAtHello });
          return;
        }
        const sN = generateNonce();
        const deviceId = msg.deviceId as string;
        this.authState.set(sock, { cN: msg.clientNonce as string, sN, deviceId });
        const serverProof =
          this.deviceKey && this.isReal(sock) ? await authServerProof(this.deviceKey, deviceId, msg.clientNonce as string, sN) : decoyProof();
        this.reply(sock, { type: "AUTH_CHALLENGE", replyTo: msg.id, serverNonce: sN, serverProof });
        return;
      }
      case "AUTH": {
        const st = this.authState.get(sock);
        if (!st || !this.deviceKey) return;
        const ok = timingSafeEqualHex(await authClientProof(this.deviceKey, st.deviceId, st.cN, st.sN), msg.clientProof as string);
        if (!ok || this.opts.authFailed) {
          this.reply(sock, { type: "AUTH_FAILED", replyTo: msg.id, reason: this.opts.authFailed ?? "bad-proof" });
          return;
        }
        this.welcomed++;
        this.reply(sock, { type: "WELCOME", replyTo: msg.id, sessionId: "sess", sessionExpiresAt: Date.now() + 1e6, protocolVersion: 1, desktopVersion: "0.1.0" });
        return;
      }
      default:
        return;
    }
  }
}

/** A random 32-byte key, imported twice (client and desktop copies), both non-extractable. */
export async function sharedDeviceKey(): Promise<{ client: CryptoKey; desktop: CryptoKey }> {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  return { client: await importHmacKey(raw.slice(), false), desktop: await importHmacKey(raw.slice(), false) };
}
