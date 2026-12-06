import { describe, expect, it } from "vitest";
import type { DetectedMessage } from "@chatflow/shared-types";
import { QuestionMemory } from "./question-memory";

const q = (key: string, label = key, keyConfidence: DetectedMessage["keyConfidence"] = "provider-id"): DetectedMessage => ({
  key,
  keyConfidence,
  role: "user",
  ordinal: 0,
  label,
});
const keys = (list: DetectedMessage[]) => list.map((m) => m.key).join(",");

describe("QuestionMemory", () => {
  it("keeps questions that scrolled out of the page", () => {
    const m = new QuestionMemory();
    expect(keys(m.merge([q("a"), q("b"), q("c"), q("d")]))).toBe("a,b,c,d");
    // Jumped to the top: the provider unmounted c and d.
    expect(keys(m.merge([q("a"), q("b")]))).toBe("a,b,c,d");
    // Scrolled back down: only c, d mounted.
    expect(keys(m.merge([q("c"), q("d")]))).toBe("a,b,c,d");
  });

  it("learns earlier questions as the user scrolls up, and new ones at the end", () => {
    const m = new QuestionMemory();
    m.merge([q("e"), q("f")]); // a long chat opens at the bottom
    expect(keys(m.merge([q("c"), q("d"), q("e")]))).toBe("c,d,e,f");
    expect(keys(m.merge([q("a"), q("b"), q("c")]))).toBe("a,b,c,d,e,f");
    expect(keys(m.merge([q("f"), q("g")]))).toBe("a,b,c,d,e,f,g");
  });

  it("drops a question that disappeared from the middle of the mounted window (edit/regenerate)", () => {
    const m = new QuestionMemory();
    m.merge([q("a"), q("b"), q("c")]);
    expect(keys(m.merge([q("a"), q("b2"), q("c")]))).toBe("a,b2,c");
  });

  it("refreshes labels and keeps the list when nothing is mounted", () => {
    const m = new QuestionMemory();
    m.merge([q("a", "old"), q("b")]);
    expect(m.merge([q("a", "new")])[0]!.label).toBe("new");
    expect(keys(m.merge([]))).toBe("a,b");
  });

  it("does not remember questions without provider ids", () => {
    const m = new QuestionMemory();
    m.merge([q("a"), q("b")]);
    expect(keys(m.merge([q("user-0-abc", "x", "derived")]))).toBe("user-0-abc");
    expect(keys(m.merge([q("c")]))).toBe("c");
  });

  it("reset forgets everything", () => {
    const m = new QuestionMemory();
    m.merge([q("a")]);
    m.reset();
    expect(keys(m.merge([q("z")]))).toBe("z");
  });
});
