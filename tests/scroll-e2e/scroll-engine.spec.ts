import { expect, test } from "@playwright/test";
import { openChat, type ScrollerKind } from "./fixture";

/* eslint-disable @typescript-eslint/no-explicit-any */
declare const engine: any;
declare const events: Array<{ type: string }>;
declare const container: HTMLElement;
declare const frameSamples: number[];
declare function anchorOffset(): number;
declare function latestBottomGap(): number;
declare function insertAbove(key: string, words: number): void;
declare function streamInto(key: string, words: number): void;
declare function watchFrames(fn: () => number): void;
declare function enableComposer(): void;
declare function nextFrames(n: number): Promise<void>;

for (const kind of ["nested", "document"] as ScrollerKind[]) {
  test.describe(`${kind} scroller`, () => {
    test.beforeEach(async ({ page }) => {
      await openChat(page, kind);
    });

    test("Reading Lock holds the block through streaming above and below, with no painted drift", async ({ page }) => {
      const result = await page.evaluate(async () => {
        container.scrollTop = 2400;
        await nextFrames(2);
        engine.setMode("lock");
        const start = anchorOffset();
        watchFrames(() => anchorOffset());
        for (let i = 0; i < 40; i++) {
          insertAbove(`m${i % 5}`, 5 + (i % 9)); // content above the anchor
          streamInto("m29", 12); // streaming below
          await nextFrames(1);
        }
        await nextFrames(2);
        return { start, end: anchorOffset(), samples: frameSamples, restored: events.filter((e) => e.type === "anchor-restored").length };
      });
      expect(result.restored).toBeGreaterThan(30);
      expect(Math.abs(result.end - result.start)).toBeLessThanOrEqual(4);
      expect(result.samples.length).toBeGreaterThanOrEqual(30);
      for (const s of result.samples) expect(Math.abs(s - result.start)).toBeLessThanOrEqual(4);
    });

    test("user wheel scroll during streaming wins, then re-anchors after idle", async ({ page }) => {
      await page.evaluate(async () => {
        container.scrollTop = 2400;
        await nextFrames(2);
        engine.setMode("lock");
        events.length = 0;
      });
      await page.mouse.move(400, 400);
      const stream = page.evaluate(async () => {
        for (let i = 0; i < 30; i++) {
          insertAbove("m0", 3);
          await nextFrames(1);
        }
      });
      await page.mouse.wheel(0, -600);
      await stream;
      const during = await page.evaluate(() => ({
        types: events.map((e) => e.type),
        anchors: events.filter((e) => e.type === "anchor-captured").map((e: any) => e.anchor.messageKey),
      }));
      const original = await page.evaluate(() => engine.getAnchor());
      const started = during.types.indexOf("user-scroll-started");
      expect(started).toBeGreaterThanOrEqual(0);
      // Once the user takes over, the engine never fights them.
      const ended = during.types.indexOf("user-scroll-ended");
      const activeWindow = during.types.slice(started, ended < 0 ? undefined : ended);
      expect(activeWindow).not.toContain("anchor-restored");
      await page.waitForTimeout(700);
      const after = await page.evaluate(async () => {
        const types = events.map((e) => e.type);
        const start = anchorOffset();
        insertAbove("m1", 30);
        await nextFrames(3);
        return { types, start, end: anchorOffset(), top: container.scrollTop };
      });
      expect(after.types).toContain("user-scroll-ended");
      expect(after.types[after.types.indexOf("user-scroll-ended") + 1]).toBe("anchor-captured");
      // Wheel moved up by ~600px, so the re-captured anchor is an earlier message than m4.
      expect(Number(original.messageKey.slice(1))).toBeLessThan(4);
      expect(Math.abs(after.end - after.start)).toBeLessThanOrEqual(4);
    });

    test("Follow Latest keeps the streaming answer's bottom in view and pauses on scroll-up", async ({ page }) => {
      const gaps = await page.evaluate(async () => {
        engine.setMode("follow");
        await nextFrames(1);
        watchFrames(() => latestBottomGap());
        for (let i = 0; i < 30; i++) {
          streamInto("m29", 10);
          await nextFrames(1);
        }
        return frameSamples.slice();
      });
      expect(gaps.length).toBeGreaterThanOrEqual(25);
      for (const g of gaps) expect(Math.abs(g)).toBeLessThanOrEqual(1);

      await page.mouse.move(400, 400);
      await page.mouse.wheel(0, -500);
      await page.waitForTimeout(100);
      const paused = await page.evaluate(async () => {
        const top = container.scrollTop;
        for (let i = 0; i < 10; i++) {
          streamInto("m29", 10);
          await nextFrames(1);
        }
        return { types: events.map((e) => e.type), before: top, after: container.scrollTop };
      });
      expect(paused.types).toContain("follow-paused");
      expect(paused.after).toBe(paused.before);
    });

    test("Follow Latest keeps the streaming bottom above the composer overlay (getBottomInset)", async ({ page }) => {
      const gaps = await page.evaluate(async () => {
        enableComposer();
        await nextFrames(1);
        engine.setMode("follow");
        await nextFrames(1);
        watchFrames(() => latestBottomGap());
        for (let i = 0; i < 20; i++) {
          streamInto("m29", 10);
          await nextFrames(1);
        }
        const streamed = frameSamples.slice();
        container.scrollTop = 0;
        await nextFrames(2);
        engine.jumpToLatest();
        return { streamed, afterJump: latestBottomGap() };
      });
      expect(gaps.streamed.length).toBeGreaterThanOrEqual(15);
      for (const g of gaps.streamed) expect(Math.abs(g - 90)).toBeLessThanOrEqual(1);
      expect(Math.abs(gaps.afterJump - 90)).toBeLessThanOrEqual(1);
    });

    test("scrollToMessage comfortable lands below the sticky header", async ({ page }) => {
      const offset = await page.evaluate(() => {
        engine.scrollToMessage("m12", "comfortable");
        const el = document.querySelector('[data-msg="m12"]')!;
        const top = container === document.scrollingElement ? 0 : container.getBoundingClientRect().top;
        return el.getBoundingClientRect().top - top;
      });
      expect(offset).toBeCloseTo(48 + 700 * 0.15, 0);
    });
  });
}
