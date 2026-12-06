// Desktop-owned persistent data in SQLite (node:sqlite, built into Electron's Node 24).
// No Electron imports. Never stores conversation text: bookmarks live in the extension and the
// desktop only asks for them (LIST_BOOKMARKS) while the Bookmarks view is open.
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { DesktopSettings, KeyProtection } from "../shared/bridge";
import { mergeSettings } from "./settings";
import type { Rect } from "./window-bounds";

export interface StoredDevice {
  id: string;
  name: string;
  extensionId: string;
  pairedAt: number;
  lastSeenAt: number | null;
  revoked: boolean;
}

/** The subset of storage the local service needs (lets tests use an in-memory fake). */
export interface DeviceStore {
  /** Device metadata only; keys are never part of a listing. */
  listDevices(): StoredDevice[];
  /** Stores the device with its 32-byte shared key (encrypted at rest when the OS allows). */
  addDevice(device: StoredDevice, key: Uint8Array): void;
  /** The device's key, or null when the device is unknown, revoked, or its key can't be decrypted. */
  getDeviceKey(id: string): Uint8Array | null;
  touchDevice(id: string, at: number): void;
  /** Marks the device revoked and erases its key. */
  revokeDevice(id: string): void;
}

/**
 * Encrypts device keys at rest. In the app this wraps Electron safeStorage (OS keychain / DPAPI /
 * libsecret); tests inject a fake. `plain` stores the key as-is and is reported in diagnostics.
 */
export interface KeyProtector {
  readonly kind: KeyProtection;
  encrypt(plain: string): Uint8Array;
  decrypt(blob: Uint8Array): string;
}

export const PLAIN_KEY_PROTECTOR: KeyProtector = {
  kind: "plain",
  encrypt: (plain) => new TextEncoder().encode(plain),
  decrypt: (blob) => new TextDecoder().decode(blob),
};

/** Each entry migrates from user_version = index to index + 1. Append only; never edit. */
export const MIGRATIONS: readonly string[] = [
  `CREATE TABLE kv (
     key TEXT PRIMARY KEY,
     value TEXT NOT NULL
   );
   CREATE TABLE devices (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     extension_id TEXT NOT NULL,
     token_hash TEXT NOT NULL UNIQUE,
     paired_at INTEGER NOT NULL,
     last_seen_at INTEGER,
     revoked INTEGER NOT NULL DEFAULT 0
   );
   CREATE TABLE window_state (
     display_key TEXT NOT NULL,
     window TEXT NOT NULL,
     bounds TEXT NOT NULL,
     updated_at INTEGER NOT NULL,
     PRIMARY KEY (display_key, window)
   );
   CREATE TABLE error_log (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     at INTEGER NOT NULL,
     message TEXT NOT NULL
   );`,
  // v2: bearer tokens → per-device HMAC keys (old devices must re-pair); no bookmark mirror.
  `DROP TABLE devices;
   CREATE TABLE devices (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     extension_id TEXT NOT NULL,
     key_blob BLOB,
     key_protection TEXT NOT NULL CHECK (key_protection IN ('os-keychain', 'plain')),
     paired_at INTEGER NOT NULL,
     last_seen_at INTEGER,
     revoked INTEGER NOT NULL DEFAULT 0
   );
   DELETE FROM kv WHERE key = 'bookmarkMirror';`,
];

export const ERROR_RING_SIZE = 50;
const MAX_ERROR_LENGTH = 1_000;

const RectSchema = z.strictObject({
  x: z.number().int(),
  y: z.number().int(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});
const DEVICE_KEY_BYTES = 32;
const KEY_HEX = /^[0-9a-f]{64}$/;

interface DeviceRow {
  id: string;
  name: string;
  extension_id: string;
  paired_at: number;
  last_seen_at: number | null;
  revoked: number;
}

export interface StorageOptions {
  /** For tests: a different migration list. */
  migrations?: readonly string[];
  /** How device keys are protected at rest. Default: plain (tests). */
  keyProtector?: KeyProtector;
}

export class Storage implements DeviceStore {
  readonly db: DatabaseSync;
  private readonly protector: KeyProtector;

  constructor(
    readonly file: string,
    options: StorageOptions = {},
  ) {
    this.protector = options.keyProtector ?? PLAIN_KEY_PROTECTOR;
    this.db = new DatabaseSync(file);
    // secure_delete overwrites freed pages, so erased device keys don't linger in the file.
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 2000; PRAGMA secure_delete = ON;");
    this.migrate(options.migrations ?? MIGRATIONS);
  }

  get schemaVersion(): number {
    const row = this.db.prepare("PRAGMA user_version").get() as { user_version: number };
    return row.user_version;
  }

  private migrate(migrations: readonly string[]): void {
    const current = this.schemaVersion;
    if (current > migrations.length) {
      throw new Error(`Database schema ${current} is newer than this app supports (${migrations.length})`);
    }
    for (let v = current; v < migrations.length; v++) {
      this.transaction(() => {
        this.db.exec(migrations[v]!);
        // PRAGMA can't take bound parameters; v is an integer we control.
        this.db.exec(`PRAGMA user_version = ${v + 1}`);
      });
    }
  }

  transaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  close(): void {
    if (this.db.isOpen) this.db.close();
  }

  // ---- key/value -----------------------------------------------------------------

  private getKv(key: string): unknown {
    const row = this.db.prepare("SELECT value FROM kv WHERE key = ?").get(key) as { value: string } | undefined;
    if (!row) return undefined;
    try {
      return JSON.parse(row.value);
    } catch {
      return undefined;
    }
  }

  private setKv(key: string, value: unknown): void {
    this.db
      .prepare("INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(key, JSON.stringify(value));
  }

  // ---- settings ------------------------------------------------------------------

  getSettings(): DesktopSettings {
    return mergeSettings(this.getKv("settings"));
  }

  saveSettings(settings: DesktopSettings): void {
    this.setKv("settings", settings);
  }

  // ---- devices -----------------------------------------------------------------------

  /** How newly stored device keys are protected ("plain" means the OS offered no keychain). */
  get keyProtection(): KeyProtection {
    return this.protector.kind;
  }

  listDevices(): StoredDevice[] {
    const rows = this.db
      .prepare("SELECT id, name, extension_id, paired_at, last_seen_at, revoked FROM devices ORDER BY paired_at")
      .all() as unknown as DeviceRow[];
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      extensionId: r.extension_id,
      pairedAt: r.paired_at,
      lastSeenAt: r.last_seen_at,
      revoked: r.revoked !== 0,
    }));
  }

  addDevice(d: StoredDevice, key: Uint8Array): void {
    if (key.byteLength !== DEVICE_KEY_BYTES) throw new Error("Device key must be 32 bytes");
    const blob = this.protector.encrypt(Buffer.from(key).toString("hex"));
    this.db
      .prepare(
        `INSERT INTO devices (id, name, extension_id, key_blob, key_protection, paired_at, last_seen_at, revoked)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(d.id, d.name, d.extensionId, blob, this.protector.kind, d.pairedAt, d.lastSeenAt, d.revoked ? 1 : 0);
  }

  getDeviceKey(id: string): Uint8Array | null {
    const row = this.db
      .prepare("SELECT key_blob, key_protection, revoked FROM devices WHERE id = ?")
      .get(id) as { key_blob: Uint8Array | null; key_protection: KeyProtection; revoked: number } | undefined;
    if (!row || row.revoked !== 0 || !row.key_blob) return null;
    // A key written under the OS keychain can't be read back without it (and vice versa).
    if (row.key_protection !== this.protector.kind) return null;
    let hex: string;
    try {
      hex = this.protector.decrypt(row.key_blob);
    } catch {
      return null;
    }
    return KEY_HEX.test(hex) ? new Uint8Array(Buffer.from(hex, "hex")) : null;
  }

  touchDevice(id: string, at: number): void {
    this.db.prepare("UPDATE devices SET last_seen_at = ? WHERE id = ?").run(at, id);
  }

  revokeDevice(id: string): void {
    this.db.prepare("UPDATE devices SET revoked = 1, key_blob = NULL WHERE id = ?").run(id);
  }

  // ---- window state ----------------------------------------------------------------

  getWindowBounds(displayKey: string, window: string): Rect | null {
    const row = this.db
      .prepare("SELECT bounds FROM window_state WHERE display_key = ? AND window = ?")
      .get(displayKey, window) as { bounds: string } | undefined;
    if (!row) return null;
    try {
      const parsed = RectSchema.safeParse(JSON.parse(row.bounds));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  saveWindowBounds(displayKey: string, window: string, bounds: Rect, at = Date.now()): void {
    const rect = RectSchema.parse({
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.round(bounds.width),
      height: Math.round(bounds.height),
    });
    this.db
      .prepare(
        `INSERT INTO window_state (display_key, window, bounds, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(display_key, window) DO UPDATE SET bounds = excluded.bounds, updated_at = excluded.updated_at`,
      )
      .run(displayKey, window, JSON.stringify(rect), at);
  }

  // ---- error ring ------------------------------------------------------------------

  addError(message: string, at = Date.now()): void {
    this.db.prepare("INSERT INTO error_log (at, message) VALUES (?, ?)").run(at, message.slice(0, MAX_ERROR_LENGTH));
    this.db
      .prepare("DELETE FROM error_log WHERE id NOT IN (SELECT id FROM error_log ORDER BY id DESC LIMIT ?)")
      .run(ERROR_RING_SIZE);
  }

  /** Newest first. */
  recentErrors(limit = 20): string[] {
    const rows = this.db.prepare("SELECT message FROM error_log ORDER BY id DESC LIMIT ?").all(limit) as unknown as {
      message: string;
    }[];
    return rows.map((r) => r.message);
  }

  // ---- wipe ------------------------------------------------------------------------

  /** Deletes every row (schema stays) and compacts the file so nothing lingers on disk. */
  deleteAll(): void {
    this.transaction(() => {
      this.db.exec("DELETE FROM kv; DELETE FROM devices; DELETE FROM window_state; DELETE FROM error_log;");
    });
    this.db.exec("PRAGMA wal_checkpoint(TRUNCATE); VACUUM;");
  }
}
