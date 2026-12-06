import { useCallback, useEffect, useState } from "react";
import { PLATFORM_NAMES, type PlatformId } from "@chatflow/shared-types";
import type { Diagnostics } from "../../shared/bridge";
import { useBridge } from "../hooks";
import { describeException } from "../lib/errors";
import { Button, Notice } from "../components/ui";

const MATRIX: readonly PlatformId[] = ["chatgpt", "claude", "gemini", "notebooklm"];
const SUPPORT_STATUS = "Supported (adapter tested on synthetic pages)";

export function ExtensionInstall() {
  return (
    <ol className="steps">
      <li>
        In Chrome, open <code>chrome://extensions</code>.
      </li>
      <li>
        Turn on <strong>Developer mode</strong> (top right).
      </li>
      <li>
        Choose <strong>Load unpacked</strong> and select the ChatFlow extension folder that came with this app.
      </li>
      <li>Pin the ChatFlow extension so its popup is easy to reach.</li>
    </ol>
  );
}

export function PrivacySummary() {
  return (
    <ul className="bullets">
      <li>Everything stays on your computer. The app talks to the extension over a local connection on 127.0.0.1 only.</li>
      <li>ChatFlow never asks for AI API keys or passwords, and never sends messages for you.</li>
      <li>Diagnostics contain no conversation text.</li>
    </ul>
  );
}

export function Help() {
  const bridge = useBridge();
  const [diag, setDiag] = useState<Diagnostics | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setDiag(await bridge.getDiagnostics());
      setError(null);
    } catch (err) {
      setError(describeException(err));
    }
  }, [bridge]);
  useEffect(() => {
    void load();
  }, [load]);

  const copy = async () => {
    if (!diag) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(diag, null, 2));
      setCopied("Diagnostics copied.");
    } catch {
      setCopied("Couldn't copy. Select the text below and copy it manually.");
    }
  };

  return (
    <div className="stack">
      <section aria-labelledby="h-how">
        <h3 id="h-how">How ChatFlow works</h3>
        <dl className="kv kv-wide">
          <dt>Reading Lock</dt>
          <dd>Holds your place while new answers stream in, so the page doesn't jump away from what you're reading.</dd>
          <dt>Follow Latest</dt>
          <dd>Keeps the newest message in view. Scroll away and it pauses; Jump to latest resumes it.</dd>
          <dt>Navigator</dt>
          <dd>Lists your questions in order so you can jump back to any of them, here or in the page.</dd>
          <dt>Shortcuts</dt>
          <dd>Global shortcuts (see Settings) work from any app. You can change them there.</dd>
        </dl>
      </section>

      <section aria-labelledby="h-priv">
        <h3 id="h-priv">Privacy</h3>
        <PrivacySummary />
      </section>

      <section aria-labelledby="h-plat">
        <h3 id="h-plat">Supported sites</h3>
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Site</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {MATRIX.map((platform) => (
              <tr key={platform}>
                <th scope="row" className="plain">{PLATFORM_NAMES[platform]}</th>
                <td>{SUPPORT_STATUS}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted small">
          Each site's adapter is tested against synthetic copies of its pages. The sites change their markup often, so
          selectors on the live sites still need manual checking; if a site stops working, Diagnostics shows the adapter as
          degraded.
        </p>
        <p className="muted small">Google Chrome on Windows and macOS. Other browsers and native AI apps aren't supported.</p>
      </section>

      <section aria-labelledby="h-ext">
        <h3 id="h-ext">Install the Chrome extension</h3>
        <ExtensionInstall />
      </section>

      <section aria-labelledby="h-diag">
        <h3 id="h-diag">Diagnostics</h3>
        <div className="row">
          <Button variant="primary" disabled={!diag} onClick={() => void copy()}>
            Copy diagnostics
          </Button>
          <Button icon="refresh" onClick={() => void load()}>
            Refresh
          </Button>
        </div>
        <Notice tone="info" message={copied} onDismiss={() => setCopied(null)} />
        <Notice message={error} />
        {diag && (
          <>
            <dl className="kv">
              <dt>App version</dt>
              <dd>{diag.appVersion}</dd>
              <dt>Electron / Chrome</dt>
              <dd>
                {diag.electronVersion} / {diag.chromeVersion}
              </dd>
              <dt>OS</dt>
              <dd>{diag.os}</dd>
              <dt>Local service</dt>
              <dd>
                {diag.serverState.state}
                {diag.serverState.port ? ` on port ${diag.serverState.port}` : ""}
                {diag.serverState.error ? ` (${diag.serverState.error})` : ""}
              </dd>
              <dt>Paired devices</dt>
              <dd>
                {diag.pairedDeviceCount} ({diag.connected ? "connected" : "not connected"})
              </dd>
              <dt>Active tab</dt>
              <dd>
                {diag.activeTab
                  ? `${diag.activeTab.platform ? PLATFORM_NAMES[diag.activeTab.platform] : "none"}, adapter ${diag.activeTab.adapterStatus}${diag.activeTab.adapterVersion ? ` v${diag.activeTab.adapterVersion}` : ""}, ${diag.activeTab.attached ? "attached" : "not attached"}, mode ${diag.activeTab.mode}`
                  : "none"}
              </dd>
              {diag.activeTab && diag.activeTab.issues.length > 0 && (
                <>
                  <dt>Adapter issues</dt>
                  <dd>{diag.activeTab.issues.join("; ")}</dd>
                </>
              )}
              <dt>Shortcuts</dt>
              <dd>
                {diag.shortcuts.filter((s) => s.registered).length} of {diag.shortcuts.length} registered
                {diag.shortcuts.filter((s) => !s.registered).map((s) => ` · ${s.action}: ${s.error ?? "not registered"}`)}
              </dd>
              <dt>Data folder</dt>
              <dd className="mono">{diag.dataDirectory}</dd>
              <dt>Device keys</dt>
              <dd>{diag.keyProtection === "os-keychain" ? "Encrypted with the system keychain" : "Stored unencrypted (no system keychain available)"}</dd>
            </dl>
            {diag.recentErrors.length > 0 && (
              <>
                <h4>Recent errors</h4>
                <pre className="pre">{diag.recentErrors.join("\n")}</pre>
              </>
            )}
          </>
        )}
      </section>
    </div>
  );
}
