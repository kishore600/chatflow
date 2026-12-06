import { describe, expect, it } from "vitest";
import { eventToAccelerator, formatAccelerator, type KeyLike } from "./accelerator";

const ev = (over: Partial<KeyLike> & { key: string }): KeyLike => ({ altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...over });
const ok = (accelerator: string) => ({ kind: "ok", accelerator });

describe("eventToAccelerator", () => {
  it("builds Alt+Shift+L from the physical key, not the produced character", () => {
    // On macOS Option+Shift+L produces a symbol in `key`; `code` is authoritative.
    expect(eventToAccelerator(ev({ key: "Ò", code: "KeyL", altKey: true, shiftKey: true }), "darwin")).toEqual(ok("Alt+Shift+L"));
    expect(eventToAccelerator(ev({ key: "L", code: "KeyL", altKey: true, shiftKey: true }), "win32")).toEqual(ok("Alt+Shift+L"));
  });

  it("maps Ctrl to CommandOrControl on Windows/Linux and Cmd on macOS", () => {
    expect(eventToAccelerator(ev({ key: "k", code: "KeyK", ctrlKey: true, shiftKey: true }), "win32")).toEqual(ok("CommandOrControl+Shift+K"));
    expect(eventToAccelerator(ev({ key: "k", code: "KeyK", ctrlKey: true, shiftKey: true }), "linux")).toEqual(ok("CommandOrControl+Shift+K"));
    expect(eventToAccelerator(ev({ key: "k", code: "KeyK", metaKey: true, shiftKey: true }), "darwin")).toEqual(ok("CommandOrControl+Shift+K"));
  });

  it("keeps the other primary modifier distinct", () => {
    expect(eventToAccelerator(ev({ key: "k", code: "KeyK", ctrlKey: true }), "darwin")).toEqual(ok("Control+K"));
    expect(eventToAccelerator(ev({ key: "k", code: "KeyK", metaKey: true }), "win32")).toEqual(ok("Super+K"));
    expect(eventToAccelerator(ev({ key: "k", code: "KeyK", metaKey: true, ctrlKey: true }), "darwin")).toEqual(ok("CommandOrControl+Control+K"));
  });

  it("uses a stable modifier order regardless of input", () => {
    expect(eventToAccelerator(ev({ key: "J", code: "KeyJ", shiftKey: true, altKey: true, ctrlKey: true }), "win32")).toEqual(ok("CommandOrControl+Alt+Shift+J"));
  });

  it("names arrow, space and navigation keys the Electron way", () => {
    expect(eventToAccelerator(ev({ key: "ArrowUp", code: "ArrowUp", altKey: true, shiftKey: true }), "win32")).toEqual(ok("Alt+Shift+Up"));
    expect(eventToAccelerator(ev({ key: "ArrowDown", altKey: true, shiftKey: true }), "win32")).toEqual(ok("Alt+Shift+Down"));
    expect(eventToAccelerator(ev({ key: " ", code: "Space", altKey: true, shiftKey: true }), "win32")).toEqual(ok("Alt+Shift+Space"));
    expect(eventToAccelerator(ev({ key: "Enter", code: "Enter", ctrlKey: true }), "win32")).toEqual(ok("CommandOrControl+Return"));
    expect(eventToAccelerator(ev({ key: "PageDown", code: "PageDown", altKey: true }), "win32")).toEqual(ok("Alt+PageDown"));
  });

  it("handles digits, numpad and punctuation", () => {
    expect(eventToAccelerator(ev({ key: "!", code: "Digit1", altKey: true, shiftKey: true }), "win32")).toEqual(ok("Alt+Shift+1"));
    expect(eventToAccelerator(ev({ key: "5", code: "Numpad5", altKey: true }), "win32")).toEqual(ok("Alt+num5"));
    expect(eventToAccelerator(ev({ key: "=", code: "Equal", ctrlKey: true }), "win32")).toEqual(ok("CommandOrControl+="));
    expect(eventToAccelerator(ev({ key: "`", code: "Backquote", altKey: true }), "win32")).toEqual(ok("Alt+`"));
  });

  it("falls back to event.key when code is missing", () => {
    expect(eventToAccelerator(ev({ key: "b", altKey: true, shiftKey: true }), "win32")).toEqual(ok("Alt+Shift+B"));
  });

  it("allows function keys, with or without modifiers", () => {
    expect(eventToAccelerator(ev({ key: "F5", code: "F5" }), "win32")).toEqual(ok("F5"));
    expect(eventToAccelerator(ev({ key: "F12", code: "F12", altKey: true }), "win32")).toEqual(ok("Alt+F12"));
  });

  it("reports pending while only modifiers are held", () => {
    for (const key of ["Shift", "Alt", "Control", "Meta"]) {
      expect(eventToAccelerator(ev({ key, altKey: true }), "win32")).toEqual({ kind: "pending" });
    }
  });

  it("cancels on bare Escape but accepts a modified Escape", () => {
    expect(eventToAccelerator(ev({ key: "Escape", code: "Escape" }), "win32")).toEqual({ kind: "cancel" });
    expect(eventToAccelerator(ev({ key: "Escape", code: "Escape", ctrlKey: true }), "win32")).toEqual(ok("CommandOrControl+Escape"));
  });

  it("rejects combos without Ctrl/Alt/Cmd", () => {
    expect(eventToAccelerator(ev({ key: "a", code: "KeyA" }), "win32").kind).toBe("invalid");
    expect(eventToAccelerator(ev({ key: "A", code: "KeyA", shiftKey: true }), "win32").kind).toBe("invalid");
  });

  it("prefers the physical key over dead keys and rejects unnamed keys", () => {
    expect(eventToAccelerator(ev({ key: "Dead", code: "KeyE", altKey: true }), "darwin")).toEqual(ok("Alt+E"));
    expect(eventToAccelerator(ev({ key: "ContextMenu", code: "ContextMenu", altKey: true }), "win32").kind).toBe("invalid");
  });
});

describe("formatAccelerator", () => {
  it("uses platform names", () => {
    expect(formatAccelerator("Alt+Shift+L", "darwin")).toBe("Option + Shift + L");
    expect(formatAccelerator("Alt+Shift+L", "win32")).toBe("Alt + Shift + L");
    expect(formatAccelerator("CommandOrControl+Shift+K", "darwin")).toBe("Cmd + Shift + K");
    expect(formatAccelerator("CommandOrControl+Shift+K", "linux")).toBe("Ctrl + Shift + K");
    expect(formatAccelerator("Super+K", "win32")).toBe("Win + K");
  });
});
