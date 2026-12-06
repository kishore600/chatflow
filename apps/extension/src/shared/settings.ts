import { DEFAULT_SETTINGS, type UserSettings } from "@chatflow/shared-types";

const KEY = "settings";

const clamp = (n: unknown, min: number, max: number, fallback: number) =>
  typeof n === "number" && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(v as T) ? (v as T) : fallback;
const bool = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);

/** Defensive normalization: storage is untrusted input too. */
export function normalizeSettings(stored: Partial<UserSettings> | undefined): UserSettings {
  const s = { ...DEFAULT_SETTINGS, ...(stored ?? {}) } as UserSettings;
  return {
    readingMode: pick(s.readingMode, ["lock", "follow", "manual"], DEFAULT_SETTINGS.readingMode),
    positionPreference: pick(s.positionPreference, ["top", "center", "comfortable"], DEFAULT_SETTINGS.positionPreference),
    anchorThresholdPx: clamp(s.anchorThresholdPx, 2, 24, DEFAULT_SETTINGS.anchorThresholdPx),
    userScrollIdleMs: clamp(s.userScrollIdleMs, 100, 5000, DEFAULT_SETTINGS.userScrollIdleMs),
    showInPageNavigator: bool(s.showInPageNavigator, DEFAULT_SETTINGS.showInPageNavigator),
    theme: pick(s.theme, ["system", "light", "dark"], DEFAULT_SETTINGS.theme),
    keepReadingHistory: bool(s.keepReadingHistory, DEFAULT_SETTINGS.keepReadingHistory),
    onboardingComplete: bool(s.onboardingComplete, DEFAULT_SETTINGS.onboardingComplete),
    shareTitlesWithDesktop: bool(s.shareTitlesWithDesktop, DEFAULT_SETTINGS.shareTitlesWithDesktop),
    askToolbar: bool(s.askToolbar, DEFAULT_SETTINGS.askToolbar),
    showContextStrip: bool(s.showContextStrip, DEFAULT_SETTINGS.showContextStrip),
    holdPlaceWhenAsking: bool(s.holdPlaceWhenAsking, DEFAULT_SETTINGS.holdPlaceWhenAsking),
  };
}

export async function loadSettings(): Promise<UserSettings> {
  try {
    const stored = (await chrome.storage.local.get(KEY))[KEY] as Partial<UserSettings> | undefined;
    return normalizeSettings(stored);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export async function saveSettings(patch: Partial<UserSettings>): Promise<UserSettings> {
  const next = normalizeSettings({ ...(await loadSettings()), ...patch });
  await chrome.storage.local.set({ [KEY]: next });
  return next;
}

export function onSettingsChanged(cb: (s: UserSettings) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area !== "local" || !changes[KEY]) return;
    cb(normalizeSettings(changes[KEY].newValue as Partial<UserSettings> | undefined));
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
