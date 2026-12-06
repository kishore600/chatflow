// Single source of truth for DesktopState. Changes are coalesced and pushed to listeners
// (the IPC layer forwards them to every renderer window). No Electron imports.
import type { DesktopState } from "../shared/bridge";

export type StateListener = (state: DesktopState) => void;

export class StateHub {
  private state: DesktopState;
  private listeners = new Set<StateListener>();
  private scheduled: ReturnType<typeof setTimeout> | null = null;

  constructor(
    initial: DesktopState,
    private readonly coalesceMs = 16,
  ) {
    this.state = initial;
  }

  get(): DesktopState {
    return this.state;
  }

  /** Shallow-merge a patch (or compute one from the current state) and schedule a push. */
  update(patch: Partial<DesktopState> | ((s: DesktopState) => Partial<DesktopState>)): void {
    const p = typeof patch === "function" ? patch(this.state) : patch;
    this.state = { ...this.state, ...p };
    this.schedule();
  }

  subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Push immediately (e.g. before quitting). */
  flush(): void {
    if (this.scheduled) clearTimeout(this.scheduled);
    this.scheduled = null;
    for (const l of this.listeners) l(this.state);
  }

  private schedule(): void {
    if (this.scheduled) return;
    this.scheduled = setTimeout(() => this.flush(), this.coalesceMs);
  }

  dispose(): void {
    if (this.scheduled) clearTimeout(this.scheduled);
    this.scheduled = null;
    this.listeners.clear();
  }
}
