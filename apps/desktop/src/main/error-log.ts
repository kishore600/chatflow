// Main-process error recording: a size-rotated log file plus an in-DB ring of recent errors
// for diagnostics. Messages are our own error text and stack traces — never conversation text
// (the main process never handles conversation bodies). No Electron imports.
import { appendFileSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

export const LOG_ROTATE_BYTES = 1024 * 1024;
const MAX_ENTRY = 2_000;

export function describeError(err: unknown): string {
  if (err instanceof Error) {
    const stack = err.stack ?? `${err.name}: ${err.message}`;
    return stack.slice(0, MAX_ENTRY);
  }
  if (typeof err === "string") return err.slice(0, MAX_ENTRY);
  return `Non-error value thrown (${typeof err})`;
}

export class ErrorLog {
  readonly file: string;

  constructor(
    readonly dir: string,
    private sink?: (summary: string) => void,
    private readonly rotateBytes = LOG_ROTATE_BYTES,
  ) {
    this.file = join(dir, "main.log");
  }

  setSink(sink: (summary: string) => void): void {
    this.sink = sink;
  }

  /** Log an error. Never throws. */
  record(source: string, err: unknown): void {
    const detail = describeError(err);
    const firstLine = detail.split("\n", 1)[0] ?? "";
    this.write(`${new Date().toISOString()} [${source}] ${detail}`);
    try {
      this.sink?.(`[${source}] ${firstLine}`.slice(0, 300));
    } catch {
      // The DB may be closed during shutdown.
    }
  }

  info(message: string): void {
    this.write(`${new Date().toISOString()} [info] ${message.slice(0, MAX_ENTRY)}`);
  }

  private write(line: string): void {
    try {
      mkdirSync(this.dir, { recursive: true });
      try {
        if (statSync(this.file).size > this.rotateBytes) renameSync(this.file, `${this.file}.1`);
      } catch {
        // No file yet.
      }
      appendFileSync(this.file, `${line}\n`, { encoding: "utf8", mode: 0o600 });
    } catch {
      // Logging must never crash the app.
    }
  }

  clear(): void {
    for (const f of [this.file, `${this.file}.1`]) rmSync(f, { force: true });
  }
}
