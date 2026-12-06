// Pure window-geometry helpers (no Electron imports).

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface DisplayInfo {
  id: number;
  bounds: Rect;
  workArea: Rect;
  scaleFactor: number;
}

export const MAIN_WINDOW = {
  default: { width: 960, height: 660 },
  min: { width: 760, height: 520 },
} as const;

export const PANEL = {
  default: { width: 300, height: 190 },
  min: { width: 280, height: 120 },
  max: { width: 480, height: 760 },
  collapsed: { width: 200, height: 52 },
  /** Distance from the work area's right edge. */
  marginRight: 24,
  /** Distance from the work area's top edge — keeps the panel well above the browser composer. */
  marginTop: 72,
} as const;

/** Stable key for "this arrangement of monitors": order-independent, includes scale. */
export function displayConfigKey(displays: readonly Pick<DisplayInfo, "bounds" | "scaleFactor">[]): string {
  return displays
    .map((d) => `${d.bounds.width}x${d.bounds.height}@${d.bounds.x},${d.bounds.y}*${d.scaleFactor}`)
    .sort()
    .join("|");
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

export function clampSize(size: Size, min: Size, max: Size): Size {
  return { width: clamp(size.width, min.width, max.width), height: clamp(size.height, min.height, max.height) };
}

function intersectionArea(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

function centerDistanceSq(a: Rect, b: Rect): number {
  const dx = a.x + a.width / 2 - (b.x + b.width / 2);
  const dy = a.y + a.height / 2 - (b.y + b.height / 2);
  return dx * dx + dy * dy;
}

/** The work area that best matches the window: most overlap, otherwise the nearest one. */
export function pickWorkArea(bounds: Rect, workAreas: readonly Rect[]): Rect {
  if (workAreas.length === 0) throw new Error("No work areas");
  let best = workAreas[0]!;
  let bestArea = -1;
  for (const wa of workAreas) {
    const area = intersectionArea(bounds, wa);
    if (area > bestArea) {
      best = wa;
      bestArea = area;
    }
  }
  if (bestArea > 0) return best;
  let nearest = workAreas[0]!;
  let nearestDist = Infinity;
  for (const wa of workAreas) {
    const d = centerDistanceSq(bounds, wa);
    if (d < nearestDist) {
      nearest = wa;
      nearestDist = d;
    }
  }
  return nearest;
}

/**
 * Move (and if necessary shrink) a window so it is fully inside one work area.
 * Used at startup and after a monitor is removed or its resolution/scale changes.
 * `minSize` is respected unless the work area itself is smaller.
 */
export function clampBoundsToWorkAreas(bounds: Rect, workAreas: readonly Rect[], minSize?: Size): Rect {
  const wa = pickWorkArea(bounds, workAreas);
  const width = Math.min(Math.max(bounds.width, minSize?.width ?? 1), wa.width);
  const height = Math.min(Math.max(bounds.height, minSize?.height ?? 1), wa.height);
  const x = clamp(bounds.x, wa.x, wa.x + wa.width - width);
  const y = clamp(bounds.y, wa.y, wa.y + wa.height - height);
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
}

/** Default floating-panel position: top-right of the (primary) work area, well above the bottom. */
export function defaultPanelBounds(workArea: Rect, size: Size = PANEL.default): Rect {
  const width = Math.min(size.width, workArea.width);
  const height = Math.min(size.height, Math.max(PANEL.min.height, workArea.height - PANEL.marginTop * 2));
  const x = workArea.x + workArea.width - width - PANEL.marginRight;
  const y = workArea.y + PANEL.marginTop;
  return clampBoundsToWorkAreas({ x, y, width, height }, [workArea]);
}

/** Centered default for the main window. */
export function defaultMainBounds(workArea: Rect): Rect {
  const width = Math.min(MAIN_WINDOW.default.width, workArea.width);
  const height = Math.min(MAIN_WINDOW.default.height, workArea.height);
  return {
    x: Math.round(workArea.x + (workArea.width - width) / 2),
    y: Math.round(workArea.y + (workArea.height - height) / 2),
    width,
    height,
  };
}

/**
 * Collapsing keeps the panel's top-right corner fixed, so the launcher stays where the panel was.
 */
export function collapsedBounds(expanded: Rect, size: Size = PANEL.collapsed): Rect {
  return { x: expanded.x + expanded.width - size.width, y: expanded.y, width: size.width, height: size.height };
}

/** Inverse of collapsedBounds: expand from a (possibly moved) launcher, keeping its top-right corner. */
export function expandedFromCollapsed(collapsed: Rect, expandedSize: Size): Rect {
  return {
    x: collapsed.x + collapsed.width - expandedSize.width,
    y: collapsed.y,
    width: expandedSize.width,
    height: expandedSize.height,
  };
}
