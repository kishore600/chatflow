import { describe, expect, it } from "vitest";
import type { PlatformAdapter } from "@chatflow/adapter-contracts";
import { ADAPTER_FACTORIES, listAdapterInfo, selectAdapter, type AdapterFactory } from "./registry";
import { isSupportedPageUrl } from "./origins";

const fake = (id: PlatformAdapter["id"], host: string): AdapterFactory => () =>
  ({ id, version: "t", matches: (u: URL) => u.hostname === host }) as unknown as PlatformAdapter;

describe("selectAdapter", () => {
  const factories = [fake("chatgpt", "chatgpt.com"), fake("claude", "claude.ai")];

  it("picks the first adapter whose matches() is true", () => {
    expect(selectAdapter("https://claude.ai/chat/1", document, window, factories)?.id).toBe("claude");
    expect(selectAdapter("https://chatgpt.com/c/1", document, window, factories)?.id).toBe("chatgpt");
  });

  it("returns null for unsupported or invalid URLs", () => {
    expect(selectAdapter("https://example.com/", document, window, factories)).toBeNull();
    expect(selectAdapter("not a url", document, window, factories)).toBeNull();
  });
});

describe("real adapters", () => {
  const cases: [string, string][] = [
    ["https://chatgpt.com/c/abc", "chatgpt"],
    ["https://chat.openai.com/c/abc", "chatgpt"],
    ["https://claude.ai/chat/abc", "claude"],
    ["https://gemini.google.com/app/abc", "gemini"],
    ["https://notebooklm.google.com/notebook/abc", "notebooklm"],
  ];
  it.each(cases)("%s -> %s", (url, id) => {
    expect(selectAdapter(url)?.id).toBe(id);
  });

  it("matches exactly one adapter per manifest host, none elsewhere", () => {
    for (const [url] of cases) {
      const hits = ADAPTER_FACTORIES.filter((f) => f(document, window).matches(new URL(url)));
      expect(hits).toHaveLength(1);
    }
    expect(selectAdapter("https://evil.example/chatgpt.com/")).toBeNull();
  });

  it("lists id and version for every platform", () => {
    expect(listAdapterInfo().map((a) => a.id).sort()).toEqual(["chatgpt", "claude", "gemini", "notebooklm"]);
  });
});

describe("isSupportedPageUrl", () => {
  it("accepts the content script's sites, any path or query", () => {
    for (const u of [
      "https://claude.ai/chat/b9d0?artifact=fc9b",
      "https://chatgpt.com/",
      "https://chat.openai.com/c/1",
      "https://gemini.google.com/app/1",
      "https://notebooklm.google.com/notebook/1",
    ])
      expect(isSupportedPageUrl(u)).toBe(true);
  });
  it("rejects other sites, lookalikes, other schemes and missing urls", () => {
    for (const u of [
      "https://claude.ai.evil.example/chat/1",
      "http://claude.ai/chat/1",
      "https://www.google.com/",
      "chrome://extensions/",
      "not a url",
      undefined,
    ])
      expect(isSupportedPageUrl(u)).toBe(false);
  });
});
