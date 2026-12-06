import { ActiveTabStatusSchema } from "@chatflow/messaging";
import type { ActiveTabStatus } from "@chatflow/messaging";
import type { ContentReason } from "./messages";

const REASONS = new Set<ContentReason>(["load", "focus", "visible", "change"]);


export type WorkerMessage =
  | { kind: "content-report"; reason: ContentReason; status: ActiveTabStatus; readingKey: string | null }
  | { kind: "link-status" }
  | { kind: "link-pair"; code: string }
  | { kind: "link-unpair" }
  | { kind: "open-bookmark"; bookmarkId: string };

export function parseWorkerMessage(raw: unknown): WorkerMessage | null {
  if (typeof raw !== "object" || raw === null) return null;
  const v = raw as Record<string, unknown>;
  switch (v.kind) {
    case "content-report": {
      if (!REASONS.has(v.reason as ContentReason)) return null;
      const status = ActiveTabStatusSchema.safeParse(v.status);
      if (!status.success) return null;
      if (v.readingKey !== null && (typeof v.readingKey !== "string" || v.readingKey.length > 200)) return null;
      return { kind: "content-report", reason: v.reason as ContentReason, status: status.data, readingKey: v.readingKey };
    }
    case "link-status":
      return { kind: "link-status" };
    case "link-unpair":
      return { kind: "link-unpair" };
    case "link-pair":
      return typeof v.code === "string" && v.code.length <= 40 ? { kind: "link-pair", code: v.code } : null;
    case "open-bookmark":
      return typeof v.bookmarkId === "string" && v.bookmarkId.length > 0 && v.bookmarkId.length <= 64
        ? { kind: "open-bookmark", bookmarkId: v.bookmarkId }
        : null;
    default:
      return null;
  }
}

/** Kinds only extension pages (popup/options/onboarding) may send. */
export const UI_ONLY_KINDS = new Set<WorkerMessage["kind"]>(["link-status", "link-pair", "link-unpair", "open-bookmark"]);

