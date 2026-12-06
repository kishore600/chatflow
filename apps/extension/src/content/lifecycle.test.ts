import { afterEach, describe, expect, it } from "vitest";
import { extensionContextAlive, isContextInvalidated } from "./lifecycle";

const g = globalThis as unknown as { chrome?: unknown };
const saved = g.chrome;
afterEach(() => {
  g.chrome = saved;
});

describe("extension context", () => {
  it("is alive while chrome.runtime.id exists", () => {
    g.chrome = { runtime: { id: "ommmehbihjnmmpinlplaelmjcnlhpiod" } };
    expect(extensionContextAlive()).toBe(true);
  });
  it("is gone once the extension was reloaded (runtime.id disappears) or chrome is missing", () => {
    g.chrome = { runtime: {} };
    expect(extensionContextAlive()).toBe(false);
    g.chrome = undefined;
    expect(extensionContextAlive()).toBe(false);
  });
  it("recognises Chrome's invalidation error, and nothing else", () => {
    expect(isContextInvalidated(new Error("Extension context invalidated."))).toBe(true);
    expect(isContextInvalidated("Uncaught Error: Extension context invalidated.")).toBe(true);
    expect(isContextInvalidated(new Error("Could not establish connection"))).toBe(false);
    expect(isContextInvalidated(undefined)).toBe(false);
  });
});
