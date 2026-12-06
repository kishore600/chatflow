// Minimal in-memory `chrome` for unit tests: storage.local (with onChanged), runtime ids,
// tabs.query/sendMessage hooks and windows constants. Only what the extension uses.
import { vi } from "vitest";
import type { WebSocketLike } from "../background/desktop-link";

type Changes = Record<string, chrome.storage.StorageChange>;

export interface ChromeFake {
  store: Record<string, unknown>;
  tabsQuery: ReturnType<typeof vi.fn>;
  tabsSendMessage: ReturnType<typeof vi.fn>;
  tabsUpdate: ReturnType<typeof vi.fn>;
  tabsCreate: ReturnType<typeof vi.fn>;
}

export function installChromeFake(initial: Record<string, unknown> = {}): ChromeFake {
  const store: Record<string, unknown> = structuredClone(initial);
  const changeListeners = new Set<(c: Changes, area: string) => void>();
  const emit = (changes: Changes) => changeListeners.forEach((l) => l(changes, "local"));

  const fake: ChromeFake = {
    store,
    tabsQuery: vi.fn(async () => []),
    tabsSendMessage: vi.fn(async () => undefined),
    tabsUpdate: vi.fn(async () => ({})),
    tabsCreate: vi.fn(async () => ({})),
  };

  const chromeStub = {
    runtime: {
      id: "test-extension-id",
      getURL: (p: string) => `chrome-extension://test-extension-id/${p}`,
      getManifest: () => ({ version: "0.1.0" }),
    },
    storage: {
      local: {
        async get(keys?: string | string[] | null) {
          const list = keys == null ? Object.keys(store) : Array.isArray(keys) ? keys : [keys];
          const out: Record<string, unknown> = {};
          for (const k of list) if (k in store) out[k] = structuredClone(store[k]);
          return out;
        },
        async set(items: Record<string, unknown>) {
          const changes: Changes = {};
          for (const [k, v] of Object.entries(items)) {
            changes[k] = { oldValue: store[k], newValue: structuredClone(v) };
            store[k] = structuredClone(v);
          }
          emit(changes);
        },
        async remove(keys: string | string[]) {
          const changes: Changes = {};
          for (const k of Array.isArray(keys) ? keys : [keys]) {
            if (k in store) changes[k] = { oldValue: store[k] };
            delete store[k];
          }
          emit(changes);
        },
      },
      onChanged: {
        addListener: (l: (c: Changes, area: string) => void) => changeListeners.add(l),
        removeListener: (l: (c: Changes, area: string) => void) => changeListeners.delete(l),
      },
    },
    tabs: { query: fake.tabsQuery, sendMessage: fake.tabsSendMessage, update: fake.tabsUpdate, create: fake.tabsCreate },
    windows: { WINDOW_ID_NONE: -1 },
  };
  vi.stubGlobal("chrome", chromeStub);
  return fake;
}

/** Controllable WebSocket double. Tests call open()/fail()/serverSend()/serverClose(). */
export class FakeSocket implements WebSocketLike {
  static instances: FakeSocket[] = [];
  /** Ports that refuse connections. */
  static refused = new Set<number>();
  /** Plays the desktop: called for every frame the client sends (see test/fake-desktop.ts). */
  static responder: ((sock: FakeSocket, msg: Record<string, unknown>) => void) | null = null;
  readyState = 0;
  sent: Record<string, unknown>[] = [];
  closedWith: number | undefined;
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: unknown) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  readonly port: number;

  constructor(readonly url: string) {
    this.port = Number(new URL(url.replace("ws:", "http:")).port);
    FakeSocket.instances.push(this);
    queueMicrotask(() => {
      if (FakeSocket.refused.has(this.port)) {
        this.readyState = 3;
        this.onerror?.({});
        this.onclose?.({});
      } else {
        this.readyState = 1;
        this.onopen?.({});
      }
    });
  }
  send(data: string) {
    const msg = JSON.parse(data) as Record<string, unknown>;
    this.sent.push(msg);
    FakeSocket.responder?.(this, msg);
  }
  close(code?: number) {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.closedWith = code;
    queueMicrotask(() => this.onclose?.({}));
  }
  serverSend(msg: object) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
  serverClose() {
    this.readyState = 3;
    this.onclose?.({});
  }
  sentOfType(type: string) {
    return this.sent.filter((m) => m.type === type);
  }
  static reset() {
    FakeSocket.instances = [];
    FakeSocket.refused = new Set();
    FakeSocket.responder = null;
  }
  static last() {
    return FakeSocket.instances[FakeSocket.instances.length - 1]!;
  }
}
