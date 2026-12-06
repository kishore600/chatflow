import { PLATFORM_NAMES } from "@chatflow/shared-types";
import type { ChatFlowBridge } from "../shared/bridge";
import { BridgeContext, StateContext, useBridge, useDesktop, useDesktopState, useRunner, useTheme } from "./hooks";
import { Icon } from "./components/Icons";
import { Button, IconButton, MODE_OPTIONS, Segmented, StatusDot } from "./components/ui";
import { modeIndicator, tabReadiness } from "./lib/status";

function Collapsed() {
  const bridge = useBridge();
  const state = useDesktop();
  const ready = tabReadiness(state);
  const tab = ready.kind === "ready" ? ready.tab : null;
  const modeIcon = tab?.mode === "follow" ? "follow" : tab?.mode === "manual" ? "hand" : "lock";
  const name = tab ? PLATFORM_NAMES[tab.platform] : "ChatFlow";
  const detail = tab ? modeIndicator(tab) : ready.kind === "not-connected" ? "Not connected" : "No supported tab";
  return (
    <div className="pill">
      <span className="pill-grip" aria-hidden="true" />
      <button
        type="button"
        className="pill-btn"
        aria-label={`Expand ChatFlow panel. ${name}: ${detail}`}
        onClick={() => void bridge.panel.setCollapsed(false)}
      >
        <StatusDot tone={state.connected ? (tab ? "ok" : "warn") : "off"} label={state.connected ? "Connected" : "Not connected"} />
        <span className="pill-text">
          <span className="truncate">{name}</span>
          <span className="muted small truncate">{detail}</span>
        </span>
        <Icon name={modeIcon} size={14} />
      </button>
    </div>
  );
}

function Expanded() {
  const bridge = useBridge();
  const state = useDesktop();
  const { error, send, run } = useRunner();
  const ready = tabReadiness(state);
  const tab = ready.kind === "ready" ? ready.tab : null;

  const status =
    ready.kind === "not-connected"
      ? "Not connected"
      : ready.kind === "no-tab"
        ? "No supported tab"
        : tab?.conversationTitle ?? "Conversation not detected";
  const hint =
    ready.kind === "not-connected"
      ? state.devices.length === 0
        ? "Pair the Chrome extension to get started."
        : "Open Chrome with the ChatFlow extension enabled."
      : ready.kind === "no-tab"
        ? "Open a conversation on a supported AI site."
        : null;

  return (
    <div className="panel">
      <header className="panel-head">
        <div className="panel-id">
          <StatusDot tone={state.connected ? "ok" : "off"} label={state.connected ? "Connected" : "Not connected"} />
          <strong className="truncate">{tab ? PLATFORM_NAMES[tab.platform] : "ChatFlow"}</strong>
        </div>
        <div className="panel-tools">
          <IconButton icon="window" label="Open main window" onClick={() => void run(() => bridge.openMainWindow())} />
          <IconButton icon="collapse" label="Collapse panel" onClick={() => void run(() => bridge.panel.setCollapsed(true))} />
          <IconButton icon="close" label="Hide panel" onClick={() => void run(() => bridge.panel.hide())} />
        </div>
      </header>

      <div className="panel-main">
        <div className="panel-title truncate" title={status}>{status}</div>
        {error && <div className="panel-error small" role="alert" title={error}>{error}</div>}

        {tab ? (
          <>
            <Segmented
              compact
              label="Reading mode"
              value={tab.mode}
              options={MODE_OPTIONS}
              onChange={(mode) => void send({ type: "SET_READING_MODE", mode })}
            />
            <div className="panel-actions">
              <Button
                icon="arrow-down"
                variant={tab.followPaused ? "primary" : "default"}
                onClick={() => void send({ type: "JUMP_TO_LATEST" })}
                aria-label="Jump to latest"
                title="Jump to latest"
              >
                Latest
              </Button>
              <IconButton icon="up" label="Previous question" className="btn-default" onClick={() => void send({ type: "PREVIOUS_QUESTION" })} />
              <IconButton icon="down" label="Next question" className="btn-default" onClick={() => void send({ type: "NEXT_QUESTION" })} />
              <IconButton
                icon="list"
                label="Toggle in-page navigator"
                className="btn-default"
                aria-pressed={tab.navigatorVisible}
                onClick={() => void send({ type: "TOGGLE_NAVIGATOR" })}
              />
              <IconButton icon="bookmark" label="Bookmark current" className="btn-default" onClick={() => void send({ type: "BOOKMARK_CURRENT" })} />
            </div>
          </>
        ) : (
          <div className="panel-hint">
            <span className="small muted">{hint}</span>
            {ready.kind === "not-connected" && (
              <Button variant="primary" onClick={() => void run(() => bridge.openMainWindow("overview"))}>
                Pair
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function Body() {
  const state = useDesktop();
  return state.settings.panelCollapsed ? <Collapsed /> : <Expanded />;
}

export function PanelApp({ bridge }: { bridge: ChatFlowBridge }) {
  const state = useDesktopState(bridge);
  useTheme(state?.settings.theme);
  return (
    <BridgeContext.Provider value={bridge}>
      {state && (
        <StateContext.Provider value={state}>
          <Body />
        </StateContext.Provider>
      )}
    </BridgeContext.Provider>
  );
}
