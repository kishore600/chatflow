import { useEffect, useState, type KeyboardEvent } from "react";
import { SHORTCUT_LABELS, type DesktopSettings, type ShortcutBinding, type Theme } from "../../shared/bridge";
import { useBridge, useDesktop, useRunner } from "../hooks";
import { eventToAccelerator, formatAccelerator } from "../lib/accelerator";
import { Button, ConfirmButton, Notice, Segmented, StatusDot, Switch } from "../components/ui";

const THEMES: Array<{ value: Theme; label: string }> = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

function ShortcutRow({ binding, os }: { binding: ShortcutBinding; os: "darwin" | "win32" | "linux" }) {
  const bridge = useBridge();
  const { run } = useRunner();
  const [recording, setRecording] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const [result, setResult] = useState<ShortcutBinding | null>(null);
  // A fresh binding from a state push supersedes the optimistic result.
  useEffect(() => setResult(null), [binding]);
  const shown = result ?? binding;
  const label = SHORTCUT_LABELS[binding.action];

  const onKeyDown = async (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!recording) return;
    if (e.key === "Tab") return; // let focus move on
    e.preventDefault();
    e.stopPropagation();
    const r = eventToAccelerator(e.nativeEvent, os);
    if (r.kind === "pending") {
      setHint("Now press a key to go with it.");
    } else if (r.kind === "cancel") {
      setRecording(false);
      setHint(null);
    } else if (r.kind === "invalid") {
      setHint(r.reason);
    } else {
      setRecording(false);
      setHint(null);
      const b = await run(() => bridge.setShortcut(binding.action, r.accelerator));
      if (b) setResult(b);
    }
  };

  return (
    <tr>
      <th scope="row" className="plain">{label}</th>
      <td>
        <kbd>{formatAccelerator(shown.accelerator, os)}</kbd>
      </td>
      <td>
        {shown.registered ? (
          <span className="status-line small">
            <StatusDot tone="ok" label="Registered" /> Registered
          </span>
        ) : (
          <span className="status-line small" role="alert">
            <StatusDot tone="error" label="Conflict" /> {shown.error ?? "Another app is using this shortcut."}
          </span>
        )}
        {recording && hint && <div className="small muted" role="status">{hint}</div>}
      </td>
      <td className="end">
        <button
          type="button"
          className={`btn ${recording ? "btn-primary" : "btn-default"}`}
          aria-label={recording ? `Press the new shortcut for ${label}` : `Record new shortcut for ${label}`}
          onClick={() => {
            setRecording((r) => !r);
            setHint(null);
          }}
          onBlur={() => {
            setRecording(false);
            setHint(null);
          }}
          onKeyDown={(e) => void onKeyDown(e)}
        >
          {recording ? "Press keys… (Esc cancels)" : "Record"}
        </button>
      </td>
    </tr>
  );
}

export function Settings() {
  const bridge = useBridge();
  const state = useDesktop();
  const { error, run } = useRunner();
  const [message, setMessage] = useState<string | null>(null);
  const s = state.settings;
  const update = (patch: Partial<Omit<DesktopSettings, "shortcuts">>) => void run(() => bridge.updateSettings(patch));

  return (
    <div className="stack">
      <section aria-labelledby="st-panel">
        <h3 id="st-panel">Floating panel</h3>
        <Switch label="Show floating panel" checked={s.panelVisible} onChange={(v) => update({ panelVisible: v })} />
        <Switch label="Keep panel above other windows" checked={s.panelAlwaysOnTop} onChange={(v) => update({ panelAlwaysOnTop: v })} />
      </section>

      <section aria-labelledby="st-startup">
        <h3 id="st-startup">Startup</h3>
        <Switch label="Launch ChatFlow at login" checked={s.launchAtLogin} onChange={(v) => update({ launchAtLogin: v })} />
        <Switch label="Start minimized" description="Open without showing this window." checked={s.startMinimized} onChange={(v) => update({ startMinimized: v })} />
      </section>

      <section aria-labelledby="st-theme">
        <h3 id="st-theme">Theme</h3>
        <Segmented label="Theme" value={s.theme} options={THEMES} onChange={(theme) => update({ theme })} />
      </section>

      <section aria-labelledby="st-keys">
        <h3 id="st-keys">Keyboard shortcuts</h3>
        <p className="muted small">Global shortcuts work while another app is focused. Choose Record, then press the combination.</p>
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Action</th>
              <th scope="col">Shortcut</th>
              <th scope="col">Status</th>
              <th scope="col"><span className="sr-only">Change</span></th>
            </tr>
          </thead>
          <tbody>
            {state.shortcuts.map((b) => (
              <ShortcutRow key={b.action} binding={b} os={state.platform} />
            ))}
          </tbody>
        </table>
        <div className="row spaced">
          <Button
            onClick={() => void run(() => bridge.resetShortcuts())}
          >
            Reset to defaults
          </Button>
        </div>
      </section>

      <section aria-labelledby="st-data">
        <h3 id="st-data">Data</h3>
        <p className="muted small">
          ChatFlow keeps its settings on this computer. Bookmarks are stored only by the Chrome extension; this app shows them
          while you have the Bookmarks page open and keeps no copy.
        </p>
        <div className="row wrap">
          <Button
            onClick={async () => {
              const r = await run(() => bridge.exportData());
              if (r) setMessage(r.saved ? `Exported${r.path ? ` to ${r.path}` : ""}.` : "Export cancelled.");
            }}
          >
            Export data
          </Button>
          <ConfirmButton
            label="Delete all data…"
            confirmLabel="Yes, delete everything"
            prompt="This deletes ChatFlow's data on this computer and unpairs the Chrome extension. It can't be undone."
            onConfirm={async () => {
              const r = await run(() => bridge.deleteAllData());
              if (r?.deleted) setMessage("All ChatFlow data was deleted and the extension was unpaired.");
            }}
          />
        </div>
        <Notice tone="success" message={message} onDismiss={() => setMessage(null)} />
        <Notice message={error} />
      </section>
    </div>
  );
}
