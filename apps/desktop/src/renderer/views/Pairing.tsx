import { useEffect, useRef, useState } from "react";
import { useBridge, useDesktop, useNow, useRunner } from "../hooks";
import { formatCountdown, formatPairingCode, formatRelativeTime } from "../lib/format";
import { Button, ConfirmButton, Notice, StatusDot } from "../components/ui";

export interface PairingFlow {
  /** True after a pairing we started completed (connection came up or a device was added). */
  success: boolean;
  dismiss: () => void;
  /** The user started a pairing (clears any previous success). */
  begin: () => void;
  /** The user cancelled. */
  end: () => void;
}

/**
 * Tracks pairing success. Lives in a stable parent so the success card survives the
 * layout changes that happen once a device exists.
 */
export function usePairingFlow(): PairingFlow {
  const state = useDesktop();
  const [success, setSuccess] = useState(false);
  const started = useRef(false);
  const prev = useRef({ connected: state.connected, devices: state.devices.length });

  useEffect(() => {
    if (state.pairing) started.current = true;
    const p = prev.current;
    const flipped = !p.connected && state.connected;
    const added = state.devices.length > p.devices;
    if (started.current && (flipped || added) && state.connected) {
      setSuccess(true);
      started.current = false;
    }
    prev.current = { connected: state.connected, devices: state.devices.length };
  }, [state.pairing, state.connected, state.devices.length]);

  return {
    success,
    dismiss: () => setSuccess(false),
    begin: () => {
      setSuccess(false);
      started.current = true;
    },
    end: () => {
      started.current = false;
    },
  };
}

/** Pairing flow: start, show code + countdown, cancel, success. */
export function Pairing({ flow, compact = false }: { flow: PairingFlow; compact?: boolean }) {
  const bridge = useBridge();
  const state = useDesktop();
  const { error, run } = useRunner();
  const pairing = state.pairing;
  const now = useNow(1000, pairing !== null);

  const start = async () => {
    flow.begin();
    await run(() => bridge.startPairing());
  };
  const cancel = async () => {
    flow.end();
    await run(() => bridge.cancelPairing());
  };

  const notice = state.pairingNotice;

  if (flow.success && !pairing) {
    return (
      <div className="card card-success" role="status">
        <h3>Extension paired</h3>
        {notice?.kind === "paired" && <p>Paired with {notice.clientName}.</p>}
        <p className="muted">ChatFlow is connected to your Chrome extension. You can now open a supported AI site.</p>
        <Button onClick={flow.dismiss}>Done</Button>
      </div>
    );
  }

  if (pairing) {
    const remaining = pairing.expiresAt - now;
    const expired = remaining <= 0;
    return (
      <div className="card pairing" aria-label="Pairing">
        <h3>Enter this code in the extension</h3>
        <div className="pair-code" aria-label={`Pairing code ${formatPairingCode(pairing.code).split("").join(" ")}`}>
          {formatPairingCode(pairing.code)}
        </div>
        <p className={expired ? "danger-text" : "muted"} role="timer" aria-live="off">
          {expired ? "This code has expired." : `Expires in ${formatCountdown(remaining)}`}
        </p>
        <ol className="steps small">
          <li>Open the ChatFlow extension popup in Chrome.</li>
          <li>Choose <strong>Connect desktop</strong>.</li>
          <li>Enter the code above.</li>
        </ol>
        <Notice
          message={notice?.kind === "code-mismatch" ? "Code didn't match. Check the code above and enter it again in the extension." : null}
        />
        <div className="row">
          {expired && (
            <Button variant="primary" onClick={start}>
              New code
            </Button>
          )}
          <Button onClick={cancel}>Cancel</Button>
        </div>
        <Notice message={error} />
      </div>
    );
  }

  const paired = state.devices.length > 0;
  return (
    <div className={paired || compact ? "row" : "card card-hero"}>
      {!paired && !compact && (
        <>
          <h3>Pair the Chrome extension</h3>
          <p className="muted">ChatFlow needs the ChatFlow Chrome extension to control your AI chat tab. Pairing takes about 30 seconds.</p>
        </>
      )}
      <Button variant={paired ? "default" : "primary"} onClick={start}>
        {paired ? "Pair another browser" : "Pair extension"}
      </Button>
      <Notice
        message={notice?.kind === "too-many-attempts" ? "Too many attempts with that code, so it was cancelled. Start a new code to try again." : null}
      />
      <Notice message={error} />
    </div>
  );
}

export function PairedDevices() {
  const bridge = useBridge();
  const state = useDesktop();
  const { error, run } = useRunner();
  const now = useNow(30_000, state.devices.length > 0);
  if (state.devices.length === 0) return null;
  return (
    <section aria-labelledby="devices-h">
      <h3 id="devices-h">Paired devices</h3>
      <ul className="list">
        {state.devices.map((d) => (
          <li key={d.id} className="list-row">
            <StatusDot tone={d.connected ? "ok" : "off"} label={d.connected ? "Connected" : "Offline"} />
            <div className="grow">
              <div>{d.name}</div>
              <div className="muted small">
                {d.connected ? "Connected now" : `Last seen ${formatRelativeTime(d.lastSeenAt, now)}`}
              </div>
            </div>
            <ConfirmButton
              label="Unpair"
              ariaLabel={`Unpair ${d.name}`}
              confirmLabel="Unpair"
              prompt={`Unpair ${d.name}?`}
              onConfirm={() => void run(() => bridge.unpairDevice(d.id))}
            />
          </li>
        ))}
      </ul>
      <Notice message={error} />
    </section>
  );
}
