import { describe, expect, it } from "vitest";
import {
  DesktopCommandSchema,
  formatPairingCode as realFormat,
  normalizePairingCode as realNormalize,
} from "@chatflow/messaging";
import { asActiveTabStatus, NO_TAB_STATUS, parseContentCommand, parseContentResponse, parseLinkBroadcast } from "./messages";
import { parseWorkerMessage } from "./worker-messages";
import { formatPairingCode, isValidPairingCode, normalizePairingCode } from "./pairing";
import { normalizeSettings } from "./settings";
import { installChromeFake } from "../test/chrome-fake";
import { isFromExtensionPage, withTitlePolicy } from "./messages";

const samples: unknown[] = [
  { type: "GET_STATUS" },
  { type: "GET_STATUS", extra: 1 },
  { type: "SET_READING_MODE", mode: "lock" },
  { type: "SET_READING_MODE", mode: "bogus" },
  { type: "SET_READING_MODE" },
  { type: "TOGGLE_READING_LOCK" },
  { type: "JUMP_TO_LATEST" },
  { type: "TOGGLE_NAVIGATOR" },
  { type: "PREVIOUS_QUESTION" },
  { type: "NEXT_QUESTION" },
  { type: "JUMP_TO_MESSAGE", messageKey: "k" },
  { type: "JUMP_TO_MESSAGE", messageKey: "k".repeat(201) },
  { type: "JUMP_TO_MESSAGE", messageKey: 5 },
  { type: "GET_CONVERSATION_INDEX" },
  { type: "BOOKMARK_CURRENT" },
  { type: "LIST_BOOKMARKS" },
  { type: "JUMP_TO_BOOKMARK", bookmarkId: "b1" },
  { type: "JUMP_TO_BOOKMARK", bookmarkId: "" },
  { type: "UPDATE_BOOKMARK", bookmarkId: "b", note: "n", title: "t" },
  { type: "UPDATE_BOOKMARK", bookmarkId: "b" },
  { type: "UPDATE_BOOKMARK", bookmarkId: "b", note: 4 },
  { type: "DELETE_BOOKMARK", bookmarkId: "b" },
  { type: "FOCUS_COMPOSER" },
  { type: "SUBMIT_MESSAGE" },
  { type: "TYPE_TEXT", text: "hi" },
  {},
  null,
  "GET_STATUS",
  [],
];

describe("content command validation", () => {
  it.each(samples.map((s, i) => [i, s]))("agrees with DesktopCommandSchema (sample %i)", (_i, sample) => {
    const expected = DesktopCommandSchema.safeParse(sample);
    const actual = parseContentCommand(sample);
    expect(actual).toEqual(expected.success ? expected.data : null);
  });

  it("rejects anything that could type or submit", () => {
    expect(parseContentCommand({ type: "SUBMIT" })).toBeNull();
    expect(parseContentCommand({ type: "FOCUS_COMPOSER", text: "hello" })).toBeNull();
  });
});

describe("worker message validation", () => {
  const status = { ...NO_TAB_STATUS };
  it("accepts well-formed messages", () => {
    expect(parseWorkerMessage({ kind: "content-report", reason: "load", status, readingKey: null })?.kind).toBe("content-report");
    expect(parseWorkerMessage({ kind: "link-pair", code: "ABCD-2345-EFGH" })).toEqual({ kind: "link-pair", code: "ABCD-2345-EFGH" });
    expect(parseWorkerMessage({ kind: "link-status" })).toEqual({ kind: "link-status" });
    expect(parseWorkerMessage({ kind: "open-bookmark", bookmarkId: "x" })).toEqual({ kind: "open-bookmark", bookmarkId: "x" });
  });
  it("rejects malformed messages", () => {
    expect(parseWorkerMessage({ kind: "content-report", reason: "nope", status, readingKey: null })).toBeNull();
    expect(parseWorkerMessage({ kind: "content-report", reason: "load", status: { ...status, extra: 1 }, readingKey: null })).toBeNull();
    expect(parseWorkerMessage({ kind: "content-report", reason: "load", status, readingKey: 4 })).toBeNull();
    expect(parseWorkerMessage({ kind: "link-pair", code: "x".repeat(41) })).toBeNull();
    expect(parseWorkerMessage({ kind: "link-pair" })).toBeNull();
    expect(parseWorkerMessage({ kind: "open-bookmark", bookmarkId: "" })).toBeNull();
    expect(parseWorkerMessage({ kind: "unknown" })).toBeNull();
    expect(parseWorkerMessage(null)).toBeNull();
  });
});

describe("responses, broadcasts, guards", () => {
  it("parses content responses", () => {
    expect(parseContentResponse({ ok: true, payload: 1 })).toEqual({ ok: true, payload: 1 });
    expect(parseContentResponse({ ok: false, error: { code: "not-found", message: "x" } })).toMatchObject({ ok: false });
    expect(parseContentResponse({ ok: false })).toBeNull();
    expect(parseContentResponse(undefined)).toBeNull();
  });
  it("parses link broadcasts", () => {
    expect(parseLinkBroadcast({ kind: "link-state", link: { state: "connected", desktopName: "PC" } })).toEqual({
      state: "connected",
      desktopName: "PC",
      error: undefined,
    });
    expect(parseLinkBroadcast({ kind: "link-state", link: { state: "weird" } })).toBeNull();
    expect(parseLinkBroadcast({ kind: "other" })).toBeNull();
  });
  it("guards UI status payloads", () => {
    expect(asActiveTabStatus(NO_TAB_STATUS)).not.toBeNull();
    expect(asActiveTabStatus({ ...NO_TAB_STATUS, platform: "bing" })).toBeNull();
    expect(asActiveTabStatus("x")).toBeNull();
  });
  it("distinguishes extension pages from content scripts by sender url", () => {
    installChromeFake();
    expect(isFromExtensionPage({ url: "chrome-extension://test-extension-id/options.html" })).toBe(true);
    expect(isFromExtensionPage({ url: "https://chatgpt.com/c/1", tab: { id: 1 } as chrome.tabs.Tab })).toBe(false);
    expect(isFromExtensionPage({})).toBe(false);
  });
});

describe("pairing code helpers (re-exported from @chatflow/messaging, zod-free)", () => {
  it("is the same implementation as the messaging package", () => {
    expect(normalizePairingCode).toBe(realNormalize);
    expect(formatPairingCode).toBe(realFormat);
  });
  it.each(["abcd-2345-efgh", "  abcd 2345 efgh ", "ABCD2345EFGH", "abcd-2345-efgh "])("accepts %j", (input) => {
    const code = normalizePairingCode(input);
    expect(code).toBe("ABCD2345EFGH");
    expect(isValidPairingCode(code)).toBe(true);
    expect(formatPairingCode(code)).toBe("ABCD-2345-EFGH");
  });
  it.each(["", "ABCD-2345", "ABCD-2345-EFGH-J", "ABCD-2345-EF!H"])("rejects %j", (input) => {
    expect(isValidPairingCode(normalizePairingCode(input))).toBe(false);
  });
  it("maps look-alike characters like the desktop does", () => {
    expect(normalizePairingCode("o1il-uuuu-0000")).toBe("0111VVVV0000");
  });
});

describe("conversation title policy", () => {
  const withTitle = { ...NO_TAB_STATUS, conversationTitle: "Plans" };
  it("nulls the title unless sharing is on", () => {
    expect(withTitlePolicy(withTitle, false).conversationTitle).toBeNull();
    expect(withTitlePolicy(withTitle, true).conversationTitle).toBe("Plans");
    expect(withTitle.conversationTitle).toBe("Plans"); // input untouched
  });
});

describe("shareTitlesWithDesktop setting", () => {
  it("defaults to false and ignores non-boolean values", () => {
    expect(normalizeSettings(undefined).shareTitlesWithDesktop).toBe(false);
    expect(normalizeSettings({ shareTitlesWithDesktop: "yes" as unknown as boolean }).shareTitlesWithDesktop).toBe(false);
    expect(normalizeSettings({ shareTitlesWithDesktop: true }).shareTitlesWithDesktop).toBe(true);
  });
});
