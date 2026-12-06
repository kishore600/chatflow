import { PLATFORM_NAMES } from "@chatflow/shared-types";
import { useBridge, useDesktop, useRunner } from "../hooks";
import { adapterLabel, adapterTone, connectionSummary, modeIndicator, serverSummary } from "../lib/status";
import { Button, Notice, StatusDot } from "../components/ui";
import { Pairing, PairedDevices, usePairingFlow } from "./Pairing";
import type { MainSection } from "../../shared/bridge";

export function Overview({ go }: { go: (s: MainSection) => void }) {
  const bridge = useBridge();
  const state = useDesktop();
  const { error, send, run } = useRunner();
  const flow = usePairingFlow();
  const conn = connectionSummary(state);
  const server = serverSummary(state.server);
  const tab = state.connected ? state.activeTab : null;
  const hasTab = tab !== null && tab.platform !== null;
  const canAct = state.connected && hasTab;

  return (
    <div className="stack">
      {state.devices.length === 0 && !flow.success && <Pairing flow={flow} />}

      <div className="grid-2">
        <section className="card" aria-labelledby="ov-conn">
          <h3 id="ov-conn">Chrome extension</h3>
          <div className="status-line">
            <StatusDot tone={conn.tone} label={conn.label} />
            <strong>{conn.label}</strong>
          </div>
          <p className="muted small">{conn.detail}</p>
          <div className="status-line">
            <StatusDot tone={server.tone} label={server.tone === "ok" ? "Running" : "Problem"} />
            <span className="small">{server.text}</span>
          </div>
        </section>

        <section className="card" aria-labelledby="ov-tab">
          <h3 id="ov-tab">Active tab</h3>
          {hasTab && tab && tab.platform ? (
            <>
              <div className="status-line">
                <strong>{PLATFORM_NAMES[tab.platform]}</strong>
                <span className={`badge badge-${adapterTone(tab.adapterStatus)}`}>{adapterLabel(tab.adapterStatus)}</span>
              </div>
              <p className="muted small">Mode: {modeIndicator(tab)}</p>
              {tab.conversationTitle && <p className="small truncate">{tab.conversationTitle}</p>}
            </>
          ) : (
            <p className="muted small">
              {state.connected ? "No supported tab is active in Chrome." : "Not available until the extension is connected."}
            </p>
          )}
          <Button variant="ghost" onClick={() => go("active-tab")}>
            Open Active Tab
          </Button>
        </section>
      </div>

      <section aria-labelledby="ov-actions">
        <h3 id="ov-actions">Quick actions</h3>
        <div className="row wrap">
          <Button icon="arrow-down" disabled={!canAct} onClick={() => void send({ type: "JUMP_TO_LATEST" })}>
            Jump to latest
          </Button>
          <Button icon="list" disabled={!canAct} onClick={() => void send({ type: "TOGGLE_NAVIGATOR" })}>
            Toggle in-page navigator
          </Button>
          <Button icon="bookmark" disabled={!canAct} onClick={() => void send({ type: "BOOKMARK_CURRENT" })}>
            Bookmark current
          </Button>
          <Button icon="panel" onClick={() => void run(() => bridge.panel.toggle())}>
            Show/hide floating panel
          </Button>
        </div>
        <Notice message={error} />
      </section>

      <section aria-labelledby="ov-pair">
        <h3 id="ov-pair">Pairing</h3>
        {(state.devices.length > 0 || flow.success) && <Pairing flow={flow} />}
        <PairedDevices />
      </section>
    </div>
  );
}
