// Settings schemas and merging. No Electron imports (unit-tested in plain Node).
import { z } from "zod";
import {
  DEFAULT_DESKTOP_SETTINGS,
  DEFAULT_SHORTCUTS,
  type DesktopSettings,
  type ShortcutAction,
} from "../shared/bridge";

export const SHORTCUT_ACTIONS = Object.keys(DEFAULT_SHORTCUTS) as ShortcutAction[];

export const ThemeSchema = z.enum(["system", "light", "dark"]);
export const ShortcutActionSchema = z.enum(SHORTCUT_ACTIONS as [ShortcutAction, ...ShortcutAction[]]);
export const MainSectionSchema = z.enum(["overview", "active-tab", "navigator", "bookmarks", "settings", "help"]);

/** What a renderer may send to updateSettings(). Shortcuts go through setShortcut(). */
export const SettingsPatchSchema = z
  .strictObject({
    panelVisible: z.boolean(),
    panelAlwaysOnTop: z.boolean(),
    panelCollapsed: z.boolean(),
    launchAtLogin: z.boolean(),
    startMinimized: z.boolean(),
    theme: ThemeSchema,
    onboardingComplete: z.boolean(),
  })
  .partial();
export type SettingsPatch = z.infer<typeof SettingsPatchSchema>;

/** Accelerator strings are short; validated properly by validateAccelerator(). */
export const AcceleratorInputSchema = z.string().max(64);

export function defaultSettings(): DesktopSettings {
  return { ...DEFAULT_DESKTOP_SETTINGS, shortcuts: { ...DEFAULT_SHORTCUTS } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Merge stored (possibly old, partial or corrupt) settings over the defaults, field by field.
 * Unknown keys are dropped; invalid values fall back to the default.
 */
export function mergeSettings(stored: unknown): DesktopSettings {
  const out = defaultSettings();
  if (!isRecord(stored)) return out;
  const shape = SettingsPatchSchema.shape;
  for (const key of Object.keys(shape) as (keyof typeof shape)[]) {
    const parsed = shape[key].safeParse(stored[key]);
    if (parsed.success && parsed.data !== undefined) (out as unknown as Record<string, unknown>)[key] = parsed.data;
  }
  if (isRecord(stored.shortcuts)) {
    for (const action of SHORTCUT_ACTIONS) {
      const value = stored.shortcuts[action];
      if (typeof value === "string" && value.length <= 64) out.shortcuts[action] = value;
    }
  }
  return out;
}

export function applySettingsPatch(current: DesktopSettings, patch: SettingsPatch): DesktopSettings {
  const next: DesktopSettings = { ...current, shortcuts: { ...current.shortcuts } };
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) (next as unknown as Record<string, unknown>)[key] = value;
  }
  return next;
}
