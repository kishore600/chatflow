import { describe, expect, it } from "vitest";
import type { Bookmark } from "@chatflow/shared-types";
import { filterByText, formatCountdown, formatPairingCode, formatRelativeTime, groupBookmarks } from "./format";

describe("format", () => {
  it("formats pairing codes", () => {
    expect(formatPairingCode("abcd2345wxyz")).toBe("ABCD-2345-WXYZ");
    expect(formatPairingCode("ABCD-2345-WXYZ")).toBe("ABCD-2345-WXYZ");
    expect(formatPairingCode("abcd2345")).toBe("ABCD2345");
    expect(formatPairingCode("abc")).toBe("ABC");
  });
  it("formats countdowns without going negative", () => {
    expect(formatCountdown(299_001)).toBe("5:00");
    expect(formatCountdown(61_000)).toBe("1:01");
    expect(formatCountdown(9_000)).toBe("0:09");
    expect(formatCountdown(-5)).toBe("0:00");
  });
  it("formats relative time", () => {
    const now = 1_000_000_000;
    expect(formatRelativeTime(null, now)).toBe("never");
    expect(formatRelativeTime(now - 5_000, now)).toBe("just now");
    expect(formatRelativeTime(now - 5 * 60_000, now)).toBe("5 min ago");
    expect(formatRelativeTime(now - 3 * 3_600_000, now)).toBe("3 h ago");
  });
  it("filters case-insensitively", () => {
    expect(filterByText(["Alpha", "beta"], " ALP ", (s) => [s])).toEqual(["Alpha"]);
    expect(filterByText(["a", "b"], "", (s) => [s])).toEqual(["a", "b"]);
  });
  it("groups bookmarks by conversation, newest first", () => {
    const mk = (id: string, platform: Bookmark["platform"], conversationKey: string, createdAt: number): Bookmark => ({ id, kind: "question", platform, conversationKey, messageKey: id, createdAt });
    const groups = groupBookmarks([mk("1", "chatgpt", "a", 1), mk("2", "claude", "b", 5), mk("3", "chatgpt", "a", 3)]);
    expect(groups.map((g) => g.id)).toEqual(["claude:b", "chatgpt:a"]);
    expect(groups[1]!.bookmarks.map((b) => b.id)).toEqual(["3", "1"]);
  });
});
