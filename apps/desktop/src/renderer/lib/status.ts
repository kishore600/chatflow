import type { ActiveTabStatus } from "@chatflow/messaging";
import type { DesktopState } from "../../shared/bridge";

export interface ConnectionSummary {
  tone: "ok" | "warn" | "off" | "error";
  label: string;
  detail: string;
}

export function connectionSummary(state: DesktopState): ConnectionSummary {
  if (state.devices.length === 0) {
    return { tone: "off", label: "Not paired", detail: "Pair the Chrome extension to control your browser tab." };
  }
  if (state.connected) {
    return { tone: "ok", label: "Connected", detail: "The Chrome extension is connected." };
  }
  return { tone: "warn", label: "Paired, not connected", detail: "Open Chrome with the ChatFlow extension enabled." };
}

export function serverSummary(server: DesktopState["server"]): { tone: ConnectionSummary["tone"]; text: string } {
  if (server.state === "listening") return { tone: "ok", text: `Listening on 127.0.0.1:${server.port ?? "?"} (this computer only)` };
  if (server.state === "error") return { tone: "error", text: `Local service error: ${server.error ?? "unknown error"}` };
  return { tone: "off", text: "Local service stopped" };
}

export type TabReadiness =
  | { kind: "not-connected" }
  | { kind: "no-tab" }
  | { kind: "ready"; tab: ActiveTabStatus & { platform: NonNullable<ActiveTabStatus["platform"]> } };

export function tabReadiness(state: DesktopState): TabReadiness {
  if (!state.connected) return { kind: "not-connected" };
  const tab = state.activeTab;
  if (!tab || tab.platform === null) return { kind: "no-tab" };
  return { kind: "ready", tab: { ...tab, platform: tab.platform } };
}

export function adapterLabel(status: ActiveTabStatus["adapterStatus"]): string {
  return status === "ready" ? "Ready" : status === "degraded" ? "Limited" : "Not detected";
}

export function adapterTone(status: ActiveTabStatus["adapterStatus"]): ConnectionSummary["tone"] {
  return status === "ready" ? "ok" : status === "degraded" ? "warn" : "error";
}

/** Reading-mode indicator text; follows docs/UI-UX.md §3 (icon + text, never colour alone). */
export function modeIndicator(tab: ActiveTabStatus): string {
  if (tab.mode === "follow") return tab.followPaused ? "Follow paused" : "Following latest";
  if (tab.mode === "lock") return "Reading Lock";
  return "Manual";
}
