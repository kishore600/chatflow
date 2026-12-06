// Persistence for the desktop pairing.
//
// The device key is a NON-extractable HMAC CryptoKey kept in IndexedDB in the extension's own
// origin (structured clone supports CryptoKey). Content scripts run in the web page's origin and
// cannot open it, and even code that can open it can only ask for HMACs, never read the bytes.
// chrome.storage.local keeps only non-secret link info.
import { KEYS } from "./keys";

/** Non-secret facts about the pairing. */
export interface LinkRecord {
  deviceId: string;
  desktopName: string;
  pairedAt: number;
}

export interface LinkState {
  record: LinkRecord;
  key: CryptoKey;
}

/** Where the CryptoKey lives. IndexedDB in production, in memory in tests. */
export interface KeyStore {
  get(): Promise<CryptoKey | null>;
  put(key: CryptoKey): Promise<void>;
  clear(): Promise<void>;
}

export interface LinkStore {
  load(): Promise<LinkState | null>;
  save(record: LinkRecord, key: CryptoKey): Promise<void>;
  clear(): Promise<void>;
}

const DB_NAME = "chatflow-link";
const STORE = "keys";
const KEY_ID = "deviceKey";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("indexedDB open failed"));
  });
}

async function withStore<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error ?? new Error("indexedDB transaction failed"));
      tx.onabort = () => reject(tx.error ?? new Error("indexedDB transaction aborted"));
    });
  } finally {
    db.close();
  }
}

export const indexedDbKeyStore: KeyStore = {
  async get() {
    if (typeof indexedDB === "undefined") return null;
    const v = await withStore<unknown>("readonly", (s) => s.get(KEY_ID));
    return typeof v === "object" && v !== null ? (v as CryptoKey) : null;
  },
  async put(key) {
    await withStore("readwrite", (s) => s.put(key, KEY_ID));
  },
  async clear() {
    if (typeof indexedDB === "undefined") return;
    await withStore("readwrite", (s) => s.delete(KEY_ID));
  },
};

export function memoryKeyStore(initial: CryptoKey | null = null): KeyStore & { value: CryptoKey | null } {
  const s = {
    value: initial,
    get: async () => s.value,
    put: async (k: CryptoKey) => void (s.value = k),
    clear: async () => void (s.value = null),
  };
  return s;
}

export function createLinkStore(keys: KeyStore): LinkStore {
  return {
    async load() {
      const v = (await chrome.storage.local.get(KEYS.desktopLink))[KEYS.desktopLink] as Record<string, unknown> | undefined;
      if (!v) return null;
      // Migration: the old bearer-token record. Delete it; the user re-pairs.
      if ("deviceToken" in v || typeof v.deviceId !== "string") {
        await chrome.storage.local.remove(KEYS.desktopLink);
        await keys.clear().catch(() => undefined);
        return null;
      }
      const key = await keys.get().catch(() => null);
      if (!key) {
        // A record without its key can never authenticate.
        await chrome.storage.local.remove(KEYS.desktopLink);
        return null;
      }
      return {
        record: {
          deviceId: v.deviceId,
          desktopName: typeof v.desktopName === "string" ? v.desktopName : "Desktop",
          pairedAt: typeof v.pairedAt === "number" ? v.pairedAt : 0,
        },
        key,
      };
    },
    async save(record, key) {
      await keys.put(key);
      await chrome.storage.local.set({ [KEYS.desktopLink]: record });
    },
    async clear() {
      await chrome.storage.local.remove(KEYS.desktopLink);
      await keys.clear().catch(() => undefined);
    },
  };
}

export const chromeLinkStore: LinkStore = createLinkStore(indexedDbKeyStore);
