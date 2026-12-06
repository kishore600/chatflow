import { PLATFORM_NAMES } from "@chatflow/shared-types";
import { useDesktop, useRunner } from "../hooks";
import { adapterLabel, adapterTone, modeIndicator, tabReadiness } from "../lib/status";
import { Button, EmptyState, MODE_OPTIONS, Notice, Segmented } from "../components/ui";
import type { MainSection } from "../../shared/bridge";

export function NotAvailable({ kind, go }: { kind: "not-connected" | "no-tab"; go: (s: MainSection) => void }) {
  return kind === "not-connected" ? (
    <EmptyState
      title="Not connected"
      action={
        <Button variant="primary" onClick={() => go("overview")}>
          Go to pairing
        </Button>
      }
    >
      The Chrome extension isn't connected, so ChatFlow can't see your browser tab.
    </EmptyState>
  ) : (
    <EmptyState title="No supported tab">
      No supported tab is active in Chrome. Open a conversation on ChatGPT, Claude, Gemini or NotebookLM.
    </EmptyState>
  );
}

export function ActiveTab({ go }: { go: (s: MainSection) => void }) {
  const state = useDesktop();
  const { error, send } = useRunner();
  const ready = tabReadiness(state);
  if (ready.kind !== "ready") return <NotAvailable kind={ready.kind} go={go} />;
  const tab = ready.tab;
  const notAttached = !tab.attached;

  return (
    <div className="stack">
      <section className="card" aria-labelledby="at-h">
        <h3 id="at-h">{PLATFORM_NAMES[tab.platform]}</h3>
        <dl className="kv">
          <dt>Adapter</dt>
          <dd>
            <span className={`badge badge-${adapterTone(tab.adapterStatus)}`}>{adapterLabel(tab.adapterStatus)}</span>
            {tab.adapterVersion && <span className="muted small"> v{tab.adapterVersion}</span>}
          </dd>
          <dt>Conversation</dt>
          <dd className="truncate">{tab.conversationTitle ?? <span className="muted">Not detected</span>}</dd>
          <dt>Questions found</dt>
          <dd>{tab.questionCount}</dd>
          <dt>Reading mode</dt>
          <dd aria-live="polite">{modeIndicator(tab)}</dd>
        </dl>
        {notAttached && <p className="muted small">ChatFlow isn't attached to this page yet. Open a conversation or reload the tab.</p>}
        {tab.issues.length > 0 && (
          <ul className="issues small" aria-label="Adapter issues">
            {tab.issues.map((i) => (
              <li key={i}>{i}</li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="at-mode">
        <h3 id="at-mode">Reading mode</h3>
        <Segmented
          label="Reading mode"
          value={tab.mode}
          options={MODE_OPTIONS}
          onChange={(mode) => void send({ type: "SET_READING_MODE", mode })}
        />
      </section>

      <section aria-labelledby="at-actions">
        <h3 id="at-actions">Navigate</h3>
        <div className="row wrap">
          <Button
            icon="arrow-down"
            variant={tab.followPaused ? "primary" : "default"}
            onClick={() => void send({ type: "JUMP_TO_LATEST" })}
          >
            Jump to latest
          </Button>
          <Button icon="up" onClick={() => void send({ type: "PREVIOUS_QUESTION" })}>
            Previous question
          </Button>
          <Button icon="down" onClick={() => void send({ type: "NEXT_QUESTION" })}>
            Next question
          </Button>
          <Button icon="list" aria-pressed={tab.navigatorVisible} onClick={() => void send({ type: "TOGGLE_NAVIGATOR" })}>
            {tab.navigatorVisible ? "Hide in-page navigator" : "Show in-page navigator"}
          </Button>
          <Button icon="bookmark" onClick={() => void send({ type: "BOOKMARK_CURRENT" })}>
            Bookmark current
          </Button>
        </div>
        <div className="row wrap spaced">
          <Button icon="input" onClick={() => void send({ type: "FOCUS_COMPOSER" })}>
            Focus the site's message box
          </Button>
          <span className="muted small">Only moves the cursor into the site's own input. ChatFlow never types or sends messages.</span>
        </div>
        <Notice message={error} />
      </section>
    </div>
  );
}
