import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { DesktopCommand } from "@chatflow/messaging";
import type { ChatFlowBridge, CommandOutcome, DesktopState, Theme } from "../shared/bridge";
import { describeException, describeFailure } from "./lib/errors";

export const BridgeContext = createContext<ChatFlowBridge | null>(null);
export const StateContext = createContext<DesktopState | null>(null);

export function useBridge(): ChatFlowBridge {
  const bridge = useContext(BridgeContext);
  if (!bridge) throw new Error("BridgeContext missing");
  return bridge;
}

export function useDesktop(): DesktopState {
  const state = useContext(StateContext);
  if (!state) throw new Error("StateContext missing");
  return state;
}

/** Loads the initial state, then follows pushes from main. null until the first state arrives. */
export function useDesktopState(bridge: ChatFlowBridge): DesktopState | null {
  const [state, setState] = useState<DesktopState | null>(null);
  useEffect(() => {
    let alive = true;
    const off = bridge.onState((s) => {
      if (alive) setState(s);
    });
    void bridge.getState().then((s) => {
      if (alive) setState((prev) => prev ?? s);
    });
    return () => {
      alive = false;
      off();
    };
  }, [bridge]);
  return state;
}

/** Applies the theme to <html>. "system" leaves the choice to prefers-color-scheme in CSS. */
export function applyTheme(theme: Theme, root: HTMLElement = document.documentElement): void {
  root.dataset.theme = theme;
}

export function useTheme(theme: Theme | undefined): void {
  useEffect(() => {
    applyTheme(theme ?? "system");
  }, [theme]);
}

export function useNow(intervalMs: number, active = true): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs, active]);
  return now;
}

export interface Runner {
  /** Latest failure message, cleared by the next success. */
  error: string | null;
  clearError: () => void;
  /** Sends a command; resolves with the outcome (never rejects). */
  send: (command: DesktopCommand) => Promise<CommandOutcome>;
  /** Runs any bridge promise, surfacing a thrown error inline. */
  run: <T>(fn: () => Promise<T>) => Promise<T | undefined>;
}

/** Wraps bridge calls so {ok:false} and exceptions become a non-blocking inline message. */
export function useRunner(): Runner {
  const bridge = useBridge();
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const safeSet = useCallback((m: string | null) => {
    if (mounted.current) setError(m);
  }, []);

  const send = useCallback(
    async (command: DesktopCommand): Promise<CommandOutcome> => {
      try {
        const outcome = await bridge.sendCommand(command);
        safeSet(outcome.ok ? null : describeFailure(outcome));
        return outcome;
      } catch (err) {
        const message = describeException(err);
        safeSet(message);
        return { ok: false, error: { code: "internal", message } };
      }
    },
    [bridge, safeSet],
  );

  const run = useCallback(
    async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
      try {
        const r = await fn();
        safeSet(null);
        return r;
      } catch (err) {
        safeSet(describeException(err));
        return undefined;
      }
    },
    [safeSet],
  );

  return { error, clearError: () => safeSet(null), send, run };
}
