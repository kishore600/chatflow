// @vitest-environment node
import {
  PANEL,
  clampBoundsToWorkAreas,
  clampSize,
  collapsedBounds,
  defaultPanelBounds,
  displayConfigKey,
  expandedFromCollapsed,
  pickWorkArea,
} from "../window-bounds";

const primary = { x: 0, y: 25, width: 1440, height: 875 }; // macOS menu bar at top
const right = { x: 1440, y: 0, width: 1920, height: 1040 }; // Windows taskbar at bottom

describe("displayConfigKey", () => {
  it("is order-independent and changes with resolution or scale", () => {
    const a = { bounds: { x: 0, y: 0, width: 1440, height: 900 }, scaleFactor: 2 };
    const b = { bounds: { x: 1440, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 };
    expect(displayConfigKey([a, b])).toBe(displayConfigKey([b, a]));
    expect(displayConfigKey([a])).not.toBe(displayConfigKey([a, b]));
    expect(displayConfigKey([{ ...a, scaleFactor: 1 }])).not.toBe(displayConfigKey([a]));
  });
});

describe("clampBoundsToWorkAreas", () => {
  it("leaves a fully visible window alone", () => {
    const b = { x: 100, y: 100, width: 320, height: 380 };
    expect(clampBoundsToWorkAreas(b, [primary, right])).toEqual(b);
  });

  it("pulls a window that hangs off the edge back inside", () => {
    expect(clampBoundsToWorkAreas({ x: 1300, y: -50, width: 320, height: 380 }, [primary])).toEqual({
      x: 1440 - 320,
      y: 25,
      width: 320,
      height: 380,
    });
  });

  it("moves a window from a disconnected monitor onto the nearest remaining one", () => {
    const onRemoved = { x: 3500, y: 100, width: 320, height: 380 };
    const result = clampBoundsToWorkAreas(onRemoved, [primary]);
    expect(result).toEqual({ x: 1440 - 320, y: 100, width: 320, height: 380 });
  });

  it("chooses the work area with the most overlap when straddling monitors", () => {
    const straddle = { x: 1400, y: 100, width: 320, height: 380 };
    expect(pickWorkArea(straddle, [primary, right])).toEqual(right);
    expect(clampBoundsToWorkAreas(straddle, [primary, right]).x).toBe(1440);
  });

  it("shrinks a window bigger than the work area (resolution drop)", () => {
    const small = { x: 0, y: 0, width: 800, height: 600 };
    expect(clampBoundsToWorkAreas({ x: -10, y: -10, width: 960, height: 760 }, [small])).toEqual(small);
  });

  it("respects a minimum size when it fits", () => {
    expect(clampBoundsToWorkAreas({ x: 0, y: 100, width: 50, height: 50 }, [primary], PANEL.min)).toMatchObject(PANEL.min);
  });
});

describe("panel defaults and collapse", () => {
  it("defaults to the top-right of the work area, well above the bottom", () => {
    const b = defaultPanelBounds(primary);
    expect(b.x + b.width).toBe(primary.x + primary.width - PANEL.marginRight);
    expect(b.y).toBe(primary.y + PANEL.marginTop);
    expect(primary.y + primary.height - (b.y + b.height)).toBeGreaterThan(200);
  });

  it("fits a tiny work area", () => {
    const tiny = { x: 0, y: 0, width: 300, height: 200 };
    const b = defaultPanelBounds(tiny);
    expect(clampBoundsToWorkAreas(b, [tiny])).toEqual(b);
  });

  it("collapses around the top-right corner and expands back", () => {
    const expanded = { x: 1000, y: 100, width: 320, height: 380 };
    const c = collapsedBounds(expanded);
    expect(c).toEqual({ x: 1120, y: 100, width: PANEL.collapsed.width, height: PANEL.collapsed.height });
    expect(expandedFromCollapsed(c, expanded)).toEqual(expanded);
  });

  it("clampSize enforces min and max", () => {
    expect(clampSize({ width: 1000, height: 10 }, PANEL.min, PANEL.max)).toEqual({ width: 480, height: 120 });
  });
});
