// @vitest-environment node
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { DEFAULT_DESKTOP_SETTINGS } from "../../shared/bridge";
import { ERROR_RING_SIZE, MIGRATIONS, Storage, type KeyProtector, type StoredDevice } from "../storage";

let dir: string;
let file: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "chatflow-storage-"));
  file = join(dir, "chatflow.db");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const device = (id: string, overrides: Partial<StoredDevice> = {}): StoredDevice => ({
  id,
  name: "Chrome",
  extensionId: "a".repeat(32),
  pairedAt: 1,
  lastSeenAt: null,
  revoked: false,
  ...overrides,
});

const KEY = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
const KEY_HEX = Buffer.from(KEY).toString("hex");

/** Fake safeStorage: XOR, so the stored bytes differ from the plaintext. */
const xorProtector: KeyProtector = {
  kind: "os-keychain",
  encrypt: (plain) => new TextEncoder().encode(plain).map((b) => b ^ 0x5a),
  decrypt: (blob) => new TextDecoder().decode(blob.map((b) => b ^ 0x5a)),
};

describe("Storage migrations", () => {
  it("creates the schema on a fresh file, uses WAL, and reopens idempotently", () => {
    const s = new Storage(file);
    expect(s.schemaVersion).toBe(MIGRATIONS.length);
    const mode = s.db.prepare("PRAGMA journal_mode").get() as { journal_mode: string };
    expect(mode.journal_mode).toBe("wal");
    s.addDevice(device("d1"), KEY);
    s.close();
    const again = new Storage(file);
    expect(again.schemaVersion).toBe(MIGRATIONS.length);
    expect(again.listDevices()).toHaveLength(1);
    again.close();
  });

  it("applies only new migrations to an existing database", () => {
    const v2 = new Storage(file, { migrations: MIGRATIONS.slice(0, 2) });
    v2.addDevice(device("d1"), KEY);
    v2.close();
    const v3 = new Storage(file, {
      migrations: [...MIGRATIONS.slice(0, 2), "ALTER TABLE devices ADD COLUMN note TEXT"],
    });
    expect(v3.schemaVersion).toBe(3);
    expect(v3.listDevices()).toHaveLength(1);
    v3.close();
  });

  it("v2 drops token-based devices (they must re-pair) and the bookmark mirror", () => {
    const v1 = new Storage(file, { migrations: MIGRATIONS.slice(0, 1) });
    v1.db
      .prepare("INSERT INTO devices (id, name, extension_id, token_hash, paired_at, revoked) VALUES (?, ?, ?, ?, ?, 0)")
      .run("old", "Chrome", "a".repeat(32), "f".repeat(64), 1);
    v1.db.prepare("INSERT INTO kv (key, value) VALUES ('bookmarkMirror', ?)").run('[{"label":"secret"}]');
    v1.db.prepare("INSERT INTO kv (key, value) VALUES ('settings', '{}')").run();
    v1.close();
    const s = new Storage(file);
    expect(s.schemaVersion).toBe(MIGRATIONS.length);
    expect(s.listDevices()).toEqual([]);
    expect(s.db.prepare("SELECT key FROM kv").all()).toEqual([{ key: "settings" }]);
    const cols = (s.db.prepare("PRAGMA table_info(devices)").all() as { name: string }[]).map((c) => c.name);
    expect(cols).not.toContain("token_hash");
    expect(cols).toContain("key_blob");
    s.close();
  });

  it("rolls back a failing migration", () => {
    expect(() => new Storage(file, { migrations: [...MIGRATIONS, "CREATE TABLE ok (x); NOT VALID SQL"] })).toThrow();
    const raw = new DatabaseSync(file);
    expect((raw.prepare("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(MIGRATIONS.length);
    expect(raw.prepare("SELECT name FROM sqlite_master WHERE name = 'ok'").get()).toBeUndefined();
    raw.close();
  });

  it("refuses a database from a newer app version", () => {
    const raw = new DatabaseSync(file);
    raw.exec(`PRAGMA user_version = ${MIGRATIONS.length + 5}`);
    raw.close();
    expect(() => new Storage(file)).toThrow(/newer/);
  });
});

describe("Storage data", () => {
  let s: Storage;
  beforeEach(() => {
    s = new Storage(file);
  });
  afterEach(() => s.close());

  it("merges stored settings with defaults", () => {
    expect(s.getSettings()).toEqual(DEFAULT_DESKTOP_SETTINGS);
    s.saveSettings({ ...DEFAULT_DESKTOP_SETTINGS, theme: "dark", shortcuts: { ...DEFAULT_DESKTOP_SETTINGS.shortcuts, "jump-to-latest": "Alt+Shift+K" } });
    expect(s.getSettings().theme).toBe("dark");
    expect(s.getSettings().shortcuts["jump-to-latest"]).toBe("Alt+Shift+K");
    expect(s.getSettings().shortcuts["toggle-panel"]).toBe(DEFAULT_DESKTOP_SETTINGS.shortcuts["toggle-panel"]);
  });

  it("stores devices and revocation; revoking erases the key", () => {
    s.addDevice(device("d1"), KEY);
    s.touchDevice("d1", 42);
    expect(Buffer.from(s.getDeviceKey("d1")!).toString("hex")).toBe(KEY_HEX);
    s.revokeDevice("d1");
    expect(s.listDevices()).toEqual([device("d1", { lastSeenAt: 42, revoked: true })]);
    expect(s.getDeviceKey("d1")).toBeNull();
    expect(s.db.prepare("SELECT key_blob FROM devices").get()).toEqual({ key_blob: null });
    expect(s.getDeviceKey("missing")).toBeNull();
  });

  it("without a keychain stores keys plain and says so", () => {
    expect(s.keyProtection).toBe("plain");
    s.addDevice(device("d1"), KEY);
    const row = s.db.prepare("SELECT key_protection FROM devices").get();
    expect(row).toEqual({ key_protection: "plain" });
    expect(() => s.addDevice(device("d2"), new Uint8Array(16))).toThrow(/32 bytes/);
  });

  it("listing devices never includes key material", () => {
    s.addDevice(device("d1"), KEY);
    expect(JSON.stringify(s.listDevices())).not.toContain(KEY_HEX);
  });


  it("stores window bounds per display configuration", () => {
    s.saveWindowBounds("cfgA", "panel", { x: 10.4, y: 20, width: 300, height: 400 });
    s.saveWindowBounds("cfgB", "panel", { x: 1, y: 2, width: 300, height: 400 });
    expect(s.getWindowBounds("cfgA", "panel")).toEqual({ x: 10, y: 20, width: 300, height: 400 });
    expect(s.getWindowBounds("cfgB", "panel")?.x).toBe(1);
    expect(s.getWindowBounds("cfgC", "panel")).toBeNull();
  });

  it("keeps a bounded ring of recent errors, newest first", () => {
    for (let i = 0; i < ERROR_RING_SIZE + 10; i++) s.addError(`e${i}`);
    expect(s.db.prepare("SELECT COUNT(*) AS n FROM error_log").get()).toEqual({ n: ERROR_RING_SIZE });
    expect(s.recentErrors(2)).toEqual([`e${ERROR_RING_SIZE + 9}`, `e${ERROR_RING_SIZE + 8}`]);
    s.addError("x".repeat(5_000));
    expect(s.recentErrors(1)[0]!.length).toBe(1_000);
  });

  it("deleteAll wipes every table but keeps the schema", () => {
    s.saveSettings({ ...DEFAULT_DESKTOP_SETTINGS, onboardingComplete: true });
    s.addDevice(device("d1"), KEY);
    s.saveWindowBounds("k", "panel", { x: 0, y: 0, width: 300, height: 300 });
    s.addError("boom");
    s.deleteAll();
    expect(s.getSettings()).toEqual(DEFAULT_DESKTOP_SETTINGS);
    expect(s.listDevices()).toEqual([]);
    expect(s.getDeviceKey("d1")).toBeNull();
    expect(s.getWindowBounds("k", "panel")).toBeNull();
    expect(s.recentErrors()).toEqual([]);
    expect(s.schemaVersion).toBe(MIGRATIONS.length);
    s.addDevice(device("d2"), KEY);
    expect(s.listDevices()).toHaveLength(1);
  });
});

describe("Storage with an OS keychain", () => {
  it("encrypts device keys at rest and refuses keys it can't decrypt", () => {
    const s = new Storage(file, { keyProtector: xorProtector });
    expect(s.keyProtection).toBe("os-keychain");
    s.addDevice(device("d1"), KEY);
    const row = s.db.prepare("SELECT key_blob, key_protection FROM devices").get() as { key_blob: Uint8Array; key_protection: string };
    expect(row.key_protection).toBe("os-keychain");
    expect(Buffer.from(row.key_blob).toString("latin1")).not.toContain(KEY_HEX);
    expect(Buffer.from(s.getDeviceKey("d1")!).toString("hex")).toBe(KEY_HEX);
    s.close();

    // Keychain gone (e.g. a different OS user): the device must re-pair rather than fail open.
    const plain = new Storage(file);
    expect(plain.getDeviceKey("d1")).toBeNull();
    plain.close();
    const broken = new Storage(file, {
      keyProtector: { ...xorProtector, decrypt: () => { throw new Error("keychain locked"); } },
    });
    expect(broken.getDeviceKey("d1")).toBeNull();
    broken.close();
  });
});
