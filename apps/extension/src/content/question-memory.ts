import type { DetectedMessage } from "@chatflow/shared-types";

/**
 * Keeps the full, ordered question list of one conversation while the provider virtualizes its
 * transcript (signed-in chatgpt.com unmounts turns far from the viewport, 2026-12-06), so the
 * navigator doesn't shrink to whatever happens to be on the page.
 *
 * Only questions with provider ids are remembered: derived/positional keys shift when the mounted
 * window moves, so remembering them would duplicate questions. Any mounted question without a
 * provider id switches memory off and returns the page's list as is.
 */
export class QuestionMemory {
  private known: DetectedMessage[] = [];

  reset(): void {
    this.known = [];
  }

  /** Merge the currently mounted questions (in page order) and return the remembered list. */
  merge(mounted: readonly DetectedMessage[]): DetectedMessage[] {
    if (mounted.length === 0) return [...this.known];
    if (mounted.some((m) => m.keyConfidence !== "provider-id")) {
      this.known = [];
      return [...mounted];
    }
    const next = [...this.known];
    const indexOf = (key: string) => next.findIndex((q) => q.key === key);

    // Insert unseen questions next to their mounted neighbours; refresh labels of seen ones.
    let anchor = -1;
    for (const m of mounted) {
      const at = indexOf(m.key);
      if (at >= 0) {
        next[at] = m;
        anchor = at;
      } else {
        next.splice(anchor + 1, 0, m);
        anchor += 1;
      }
    }

    // The provider only unmounts questions far from the viewport, so the mounted window is
    // contiguous: a remembered question between the first and last mounted ones that is not on the
    // page was deleted or replaced (edit / regenerate). Drop it.
    const mountedKeys = new Set(mounted.map((m) => m.key));
    const first = indexOf(mounted[0]!.key);
    const last = indexOf(mounted[mounted.length - 1]!.key);
    this.known = next.filter((q, i) => i < first || i > last || mountedKeys.has(q.key));
    return [...this.known];
  }
}
