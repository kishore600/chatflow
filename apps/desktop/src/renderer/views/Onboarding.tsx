import { useEffect, useRef, useState, type ReactNode } from "react";
import { PLATFORM_NAMES } from "@chatflow/shared-types";
import { useBridge, useDesktop, useRunner } from "../hooks";
import { adapterLabel, adapterTone, connectionSummary } from "../lib/status";
import { Button, Notice } from "../components/ui";
import { Pairing, usePairingFlow, type PairingFlow } from "./Pairing";
import { ExtensionInstall } from "./Help";

interface Step {
  id: string;
  title: string;
}

export const ONBOARDING_STEPS: Step[] = [
  { id: "welcome", title: "Welcome to ChatFlow" },
  { id: "no-keys", title: "No API keys needed" },
  { id: "extension", title: "Install the Chrome extension" },
  { id: "pair", title: "Pair with this app" },
  { id: "open-site", title: "Open a supported AI site" },
  { id: "detect", title: "Confirm what ChatFlow sees" },
  { id: "lock", title: "Reading Lock" },
  { id: "navigate", title: "Jump between questions" },
  { id: "privacy", title: "Your data and permissions" },
];

function StepBody({ id, flow }: { id: string; flow: PairingFlow }): ReactNode {
  const state = useDesktop();
  switch (id) {
    case "welcome":
      return (
        <>
          <p>ChatFlow keeps your place in AI chat pages, so long answers stop pushing you away from what you were reading.</p>
          <p className="muted">This short setup takes about two minutes. You can skip the pairing step and finish it later.</p>
        </>
      );
    case "no-keys":
      return (
        <>
          <p>ChatFlow works with the chat sites you already use, in Chrome. It does not need an API key or your AI account password, and will never ask for either.</p>
          <p className="muted">It never sends messages for you.</p>
        </>
      );
    case "extension":
      return (
        <>
          <p>ChatFlow controls the browser through its own Chrome extension. If it isn't installed yet:</p>
          <ExtensionInstall />
        </>
      );
    case "pair": {
      const conn = connectionSummary(state);
      return (
        <>
          <p>Pairing links the extension to this app. The connection stays on this computer.</p>
          {state.connected && !flow.success ? (
            <p role="status"><strong>{conn.label}.</strong> The extension is paired and online.</p>
          ) : (
            <Pairing flow={flow} />
          )}
        </>
      );
    }
    case "open-site":
      return (
        <>
          <p>In Chrome, open a conversation on a supported site:</p>
          <ul className="bullets">
            <li>{PLATFORM_NAMES.chatgpt}</li>
            <li>{PLATFORM_NAMES.claude}</li>
            <li>{PLATFORM_NAMES.gemini}</li>
            <li>{PLATFORM_NAMES.notebooklm}</li>
          </ul>
          <p className="muted">Sign in to the site yourself as usual. ChatFlow only reads where you are on the page.</p>
        </>
      );
    case "detect": {
      const tab = state.connected ? state.activeTab : null;
      return (
        <div className="card" aria-live="polite">
          {!state.connected ? (
            <p className="muted">The extension isn't connected yet. You can go back to pair it, or continue and do this later.</p>
          ) : tab && tab.platform ? (
            <>
              <div className="status-line">
                <strong>{PLATFORM_NAMES[tab.platform]} detected</strong>
                <span className={`badge badge-${adapterTone(tab.adapterStatus)}`}>{adapterLabel(tab.adapterStatus)}</span>
              </div>
              {tab.conversationTitle && <p className="small truncate">{tab.conversationTitle}</p>}
              {tab.issues.map((i) => (
                <p key={i} className="small muted">{i}</p>
              ))}
            </>
          ) : (
            <p className="muted">No supported tab is active in Chrome. Switch to your AI chat tab and this updates automatically.</p>
          )}
        </div>
      );
    }
    case "lock":
      return (
        <>
          <div className="demo" aria-hidden="true">
            <div className="demo-line" />
            <div className="demo-line demo-anchor" />
            <div className="demo-line" />
            <div className="demo-line demo-new" />
          </div>
          <p><strong>Reading Lock</strong> holds the message you're reading in place while a new answer streams in below it.</p>
          <p className="muted"><strong>Follow Latest</strong> does the opposite and stays at the newest text. <strong>Manual</strong> leaves scrolling alone. Switch any time from the floating panel.</p>
        </>
      );
    case "navigate":
      return (
        <>
          <p>ChatFlow lists your questions in order. Open the navigator from the panel or with <kbd>Alt + Shift + N</kbd> and click one to jump straight to it.</p>
          <p className="muted"><kbd>Alt + Shift + Up</kbd> and <kbd>Alt + Shift + Down</kbd> step through questions. You can change shortcuts in Settings.</p>
        </>
      );
    case "privacy":
      return (
        <ul className="bullets">
          <li>Settings and pairing details are stored on this computer only.</li>
          <li>Bookmarks live in the Chrome extension. This app shows a read-only copy.</li>
          <li>The extension only runs on the supported sites above. Conversation text is not sent anywhere, and diagnostics never include it.</li>
          <li>You can export or delete everything from Settings at any time.</li>
        </ul>
      );
    default:
      return null;
  }
}

export function Onboarding() {
  const bridge = useBridge();
  const state = useDesktop();
  const { error, run } = useRunner();
  const flow = usePairingFlow();
  const [index, setIndex] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  const step = ONBOARDING_STEPS[index] as Step;
  const last = index === ONBOARDING_STEPS.length - 1;

  useEffect(() => {
    if (moved.current) heading.current?.focus();
  }, [index]);

  const go = (delta: number) => {
    if (step.id === "pair" && state.pairing) void bridge.cancelPairing();
    moved.current = true;
    setIndex((i) => Math.min(ONBOARDING_STEPS.length - 1, Math.max(0, i + delta)));
  };

  const nextLabel = last ? "Finish" : step.id === "pair" && !state.connected ? "Skip for now" : "Next";

  return (
    <div className="onboarding">
      <div className="onboard-card">
        <p className="muted small" aria-live="polite">
          Step {index + 1} of {ONBOARDING_STEPS.length}
        </p>
        <ol className="dots" aria-label="Setup progress">
          {ONBOARDING_STEPS.map((s, i) => (
            <li
              key={s.id}
              className={i === index ? "dot-step dot-step-current" : i < index ? "dot-step dot-step-done" : "dot-step"}
              aria-current={i === index ? "step" : undefined}
              aria-label={`${s.title}${i < index ? " (done)" : ""}`}
            />
          ))}
        </ol>
        <h1 ref={heading} tabIndex={-1}>{step.title}</h1>
        <div className="onboard-body">
          <StepBody id={step.id} flow={flow} />
        </div>
        <Notice message={error} />
        <div className="onboard-nav">
          <Button disabled={index === 0} onClick={() => go(-1)}>
            Back
          </Button>
          <Button
            variant="primary"
            onClick={() => (last ? void run(() => bridge.updateSettings({ onboardingComplete: true })) : go(1))}
          >
            {nextLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
