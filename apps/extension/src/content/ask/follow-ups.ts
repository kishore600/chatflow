// Ask in place: what ChatFlow remembers about a follow-up while it is asked and answered.
//
// A *pin* is the reader's place at the moment they asked (a reading anchor) plus the passage the
// question is about. Pins form a stack so "Back to your place" also works from a follow-up of a
// follow-up. A *link* ties a follow-up question to the passage it came from; links outlive pins
// and are what the navigator nests and the page markers show. Keys and hashes only, never text.
import type { ReadingAnchor, ReadingMode, StreamingState } from "@chatflow/shared-types";

export interface Passage {
  /** The assistant message the passage is in. */
  answerKey: string;
  blockIndex?: number;
  /** Short hash of the block text (core fingerprint), to re-find it after re-renders. */
  fingerprint?: string;
  /** The question that answer belongs to. */
  sourceQuestionKey: string | null;
}

/**
 * drafting: pinned, the question is still being written.
 * answering: sent (or a new question/streaming was seen); the answer may still be arriving.
 * answered: the answer finished streaming.
 * reading: the reader went to the follow-up; Back returns to the pin.
 */
export type PinState = "drafting" | "answering" | "answered" | "reading";

export interface Pin {
  id: number;
  anchor: ReadingAnchor;
  passage: Passage;
  previousMode: ReadingMode;
  /** Questions that existed when the pin was made; the first new one is the follow-up. */
  known: ReadonlySet<string>;
  state: PinState;
  followUpKey: string | null;
  /** True when the user explicitly asked (toolbar, shortcut); false when made by focusing the chat box. */
  explicit: boolean;
  sawStreaming: boolean;
  /** An earlier answer was still streaming when the pin was made: ignore it until it ends. */
  waitIdle: boolean;
  createdAt: number;
}

export interface FollowUpLink {
  followUpKey: string;
  sourceQuestionKey: string | null;
  answerKey: string;
  blockIndex?: number;
  fingerprint?: string;
  createdAt: number;
}

/** A drafting pin nobody sent is dropped after this long. */
export const DRAFT_EXPIRY_MS = 10 * 60_000;
export const MAX_LINKS = 100;
/**
 * For this long after a link is made, its follow-up may still change key: Gemini shows a new turn
 * before the reply has an id, then gives the turn its real id once the reply starts.
 */
export const REKEY_MS = 5 * 60_000;

interface Recent {
  link: FollowUpLink;
  /** The question just before the follow-up when the link was made (null: it was the first). */
  prev: string | null;
  known: ReadonlySet<string>;
  at: number;
}

export class FollowUpTracker {
  private pins: Pin[] = [];
  private links: FollowUpLink[] = [];
  private recent: Recent[] = [];
  private nextId = 1;

  constructor(private readonly now: () => number = Date.now) {}

  /** New conversation: forget pins, adopt that conversation's stored links. */
  reset(links: readonly FollowUpLink[] = []): void {
    this.pins = [];
    this.recent = [];
    this.links = links.slice(-MAX_LINKS);
  }

  setLinks(links: readonly FollowUpLink[]): void {
    const mine = new Set(this.links.map((l) => l.followUpKey));
    // Links made in this tab before the stored ones loaded win.
    this.links = [...links.filter((l) => !mine.has(l.followUpKey)), ...this.links].slice(
      -MAX_LINKS,
    );
  }

  getLinks(): readonly FollowUpLink[] {
    return this.links;
  }

  top(): Pin | null {
    return this.pins[this.pins.length - 1] ?? null;
  }

  depth(): number {
    return this.pins.length;
  }

  /**
   * Pin the reader's place. Asking again before sending replaces the draft pin (keeping the mode
   * to restore); otherwise the pin is pushed, so Back unwinds one level at a time.
   */
  pin(
    anchor: ReadingAnchor,
    passage: Passage,
    previousMode: ReadingMode,
    known: Iterable<string>,
    explicit: boolean,
    streamingNow = false,
  ): Pin {
    const top = this.top();
    const replacing = top?.state === "drafting" ? top : null;
    const pin: Pin = {
      id: this.nextId++,
      anchor,
      passage,
      previousMode: replacing ? replacing.previousMode : previousMode,
      known: new Set(known),
      state: "drafting",
      followUpKey: null,
      explicit: explicit || (replacing?.explicit ?? false),
      sawStreaming: false,
      waitIdle: streamingNow,
      createdAt: this.now(),
    };
    if (replacing) this.pins[this.pins.length - 1] = pin;
    else this.pins.push(pin);
    return pin;
  }

  /** The chat box was emptied after holding text: the user sent their question. */
  markSent(): boolean {
    const top = this.top();
    if (top?.state !== "drafting") return false;
    top.state = "answering";
    return true;
  }

  /** Returns true when the top pin's state changed. */
  onStreaming(state: StreamingState): boolean {
    const top = this.top();
    if (!top || top.state === "reading") return false;
    if (top.waitIdle) {
      if (state === "idle") top.waitIdle = false;
      return false;
    }
    if (state === "streaming") {
      top.sawStreaming = true;
      if (top.state === "drafting" || top.state === "answered") {
        top.state = "answering";
        return true;
      }
      return false;
    }
    if (state === "idle" && top.state === "answering" && top.sawStreaming) {
      top.state = "answered";
      return true;
    }
    return false;
  }

  /**
   * Questions currently known (in order). The first question not known when a pin was made is
   * its follow-up. Returns links created by this call.
   */
  onQuestions(keys: readonly string[]): FollowUpLink[] {
    const created: FollowUpLink[] = [];
    const taken = new Set(this.links.map((l) => l.followUpKey));
    for (const pin of this.pins) {
      if (pin.followUpKey) continue;
      // Only questions after every question known at pin time count: older questions the
      // provider mounts later (scrolling up a virtualized chat) are not follow-ups.
      let lastKnown = -1;
      keys.forEach((k, i) => {
        if (pin.known.has(k)) lastKnown = i;
      });
      if (lastKnown < 0 && pin.known.size > 0) continue;
      const fresh = keys.slice(lastKnown + 1).find((k) => !pin.known.has(k) && !taken.has(k));
      if (!fresh) continue;
      pin.followUpKey = fresh;
      taken.add(fresh);
      if (pin.state === "drafting") pin.state = "answering";
      const link: FollowUpLink = {
        followUpKey: fresh,
        sourceQuestionKey: pin.passage.sourceQuestionKey,
        answerKey: pin.passage.answerKey,
        createdAt: this.now(),
      };
      if (pin.passage.blockIndex !== undefined) link.blockIndex = pin.passage.blockIndex;
      if (pin.passage.fingerprint) link.fingerprint = pin.passage.fingerprint;
      this.links = [...this.links, link].slice(-MAX_LINKS);
      created.push(link);
      const at = keys.indexOf(fresh);
      this.recent.push({ link, prev: at > 0 ? keys[at - 1]! : null, known: pin.known, at: this.now() });
    }
    return created;
  }

  /**
   * A follow-up linked moments ago is gone and a new question sits in its place (right after the
   * question that preceded it): the provider re-keyed the turn. Move the link to the new key.
   * Call before onQuestions. Returns true when a link changed.
   */
  rekey(keys: readonly string[]): boolean {
    const cutoff = this.now() - REKEY_MS;
    this.recent = this.recent.filter((r) => r.at >= cutoff && this.links.includes(r.link));
    if (this.recent.length === 0) return false;
    const present = new Set(keys);
    const taken = new Set(this.links.map((l) => l.followUpKey));
    let changed = false;
    for (const r of this.recent) {
      const old = r.link.followUpKey;
      if (present.has(old)) continue;
      let at = 0;
      if (r.prev !== null) {
        at = keys.indexOf(r.prev) + 1;
        if (at === 0) continue; // the question before it isn't there either: wait
      }
      const next = keys[at];
      if (next === undefined || r.known.has(next) || taken.has(next)) continue;
      const link: FollowUpLink = { ...r.link, followUpKey: next };
      this.links = this.links.map((l) => (l === r.link ? link : l));
      for (const p of this.pins) if (p.followUpKey === old) p.followUpKey = next;
      taken.delete(old);
      taken.add(next);
      r.link = link;
      changed = true;
    }
    return changed;
  }

  /** The reader went to read the follow-up: the pin stops following them. */
  markReading(): boolean {
    const top = this.top();
    if (!top || top.state === "reading") return false;
    top.state = "reading";
    return true;
  }

  /** While still holding (not reading yet), the reader's place moves with their own scrolling. */
  updateAnchor(anchor: ReadingAnchor): void {
    const top = this.top();
    if (top && top.state !== "reading") top.anchor = anchor;
  }

  /** Remove the top pin (Back, Stop holding). */
  pop(): Pin | null {
    return this.pins.pop() ?? null;
  }

  /** Drop drafting pins nobody sent in time. Returns the removed pins, newest first. */
  expire(): Pin[] {
    const removed: Pin[] = [];
    const cutoff = this.now() - DRAFT_EXPIRY_MS;
    while (this.top()?.state === "drafting" && this.top()!.createdAt < cutoff)
      removed.push(this.pins.pop()!);
    return removed;
  }

  linkFor(followUpKey: string): FollowUpLink | null {
    return this.links.find((l) => l.followUpKey === followUpKey) ?? null;
  }

  /** Links grouped by passage (answer + block), newest last. */
  passages(): {
    answerKey: string;
    blockIndex?: number;
    fingerprint?: string;
    links: FollowUpLink[];
  }[] {
    const groups = new Map<
      string,
      { answerKey: string; blockIndex?: number; fingerprint?: string; links: FollowUpLink[] }
    >();
    for (const l of this.links) {
      const id = `${l.answerKey}#${l.blockIndex ?? ""}`;
      let g = groups.get(id);
      if (!g) {
        g = {
          answerKey: l.answerKey,
          blockIndex: l.blockIndex,
          fingerprint: l.fingerprint,
          links: [],
        };
        groups.set(id, g);
      }
      g.links.push(l);
    }
    return [...groups.values()];
  }
}
