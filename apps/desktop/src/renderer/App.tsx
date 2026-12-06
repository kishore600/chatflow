import { useCallback, useEffect, useState } from "react";
import type { ChatFlowBridge, MainSection } from "../shared/bridge";
import { BridgeContext, StateContext, useDesktop, useDesktopState, useTheme } from "./hooks";
import { Icon, type IconName } from "./components/Icons";
import { Overview } from "./views/Overview";
import { ActiveTab } from "./views/ActiveTab";
import { Navigator } from "./views/Navigator";
import { Bookmarks } from "./views/Bookmarks";
import { Settings } from "./views/Settings";
import { Help } from "./views/Help";
import { Onboarding } from "./views/Onboarding";
import { connectionSummary } from "./lib/status";
import { StatusDot } from "./components/ui";

export const SECTIONS: Array<{ id: MainSection; label: string; icon: IconName }> = [
  { id: "overview", label: "Overview", icon: "home" },
  { id: "active-tab", label: "Active Tab", icon: "tab" },
  { id: "navigator", label: "Navigator", icon: "list" },
  { id: "bookmarks", label: "Bookmarks", icon: "bookmark" },
  { id: "settings", label: "Settings", icon: "settings" },
  { id: "help", label: "Help & Diagnostics", icon: "help" },
];

export function sectionFromHash(hash: string): MainSection {
  const id = hash.replace(/^#\/?/, "");
  return SECTIONS.find((s) => s.id === id)?.id ?? "overview";
}

function useSection(): [MainSection, (s: MainSection) => void] {
  const [section, setSection] = useState<MainSection>(() => sectionFromHash(window.location.hash));
  useEffect(() => {
    const onHash = () => setSection(sectionFromHash(window.location.hash));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const go = useCallback((s: MainSection) => {
    window.location.hash = s;
    setSection(s);
  }, []);
  return [section, go];
}

function Shell() {
  const state = useDesktop();
  const [section, go] = useSection();
  const conn = connectionSummary(state);
  const current = SECTIONS.find((s) => s.id === section) ?? SECTIONS[0]!;

  return (
    <div className="shell">
      <nav className="sidebar" aria-label="Sections">
        <div className="brand">ChatFlow</div>
        <ul>
          {SECTIONS.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                className={s.id === section ? "nav-item nav-on" : "nav-item"}
                aria-current={s.id === section ? "page" : undefined}
                onClick={() => go(s.id)}
              >
                <Icon name={s.icon} />
                {s.label}
              </button>
            </li>
          ))}
        </ul>
        <div className="sidebar-foot small">
          <StatusDot tone={conn.tone} label={conn.label} /> {conn.label}
          <div className="muted">v{state.appVersion}</div>
        </div>
      </nav>
      <main className="content" id="main">
        <h2 className="page-title">{current.label}</h2>
        {section === "overview" && <Overview go={go} />}
        {section === "active-tab" && <ActiveTab go={go} />}
        {section === "navigator" && <Navigator go={go} />}
        {section === "bookmarks" && <Bookmarks />}
        {section === "settings" && <Settings />}
        {section === "help" && <Help />}
      </main>
    </div>
  );
}

function Gate() {
  const state = useDesktop();
  return state.settings.onboardingComplete ? <Shell /> : <Onboarding />;
}

export function App({ bridge }: { bridge: ChatFlowBridge }) {
  const state = useDesktopState(bridge);
  useTheme(state?.settings.theme);
  return (
    <BridgeContext.Provider value={bridge}>
      {state ? (
        <StateContext.Provider value={state}>
          <Gate />
        </StateContext.Provider>
      ) : (
        <p className="muted loading" role="status">Loading…</p>
      )}
    </BridgeContext.Provider>
  );
}
