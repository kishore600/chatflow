import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { ConversationIndex } from "@chatflow/messaging";
import { useBridge, useDesktop, useRunner } from "../hooks";
import { filterByText } from "../lib/format";
import { describeException, describeFailure } from "../lib/errors";
import { tabReadiness } from "../lib/status";
import { Button, EmptyState, Notice, SearchField } from "../components/ui";
import { NotAvailable } from "./ActiveTab";
import type { MainSection } from "../../shared/bridge";

type IndexState = { status: "loading" } | { status: "error"; message: string } | { status: "ok"; index: ConversationIndex | null };

/** Fetches the conversation index; refetches when the question count or conversation changes. */
function useConversationIndex(enabled: boolean, questionCount: number, conversationKey: string | null) {
  const bridge = useBridge();
  const [state, setState] = useState<IndexState>({ status: "loading" });
  const seq = useRef(0);
  const load = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const r = await bridge.getConversationIndex();
      if (mine !== seq.current) return;
      setState(r.ok ? { status: "ok", index: r.payload } : { status: "error", message: describeFailure(r) });
    } catch (err) {
      if (mine === seq.current) setState({ status: "error", message: describeException(err) });
    }
  }, [bridge]);
  useEffect(() => {
    if (enabled) void load();
  }, [enabled, questionCount, conversationKey, load]);
  return { state, reload: load };
}

export function Navigator({ go }: { go: (s: MainSection) => void }) {
  const state = useDesktop();
  const ready = tabReadiness(state);
  const tab = ready.kind === "ready" ? ready.tab : null;
  const { state: idx, reload } = useConversationIndex(ready.kind === "ready", tab?.questionCount ?? 0, tab?.conversationKey ?? null);
  const { error, send } = useRunner();
  const [query, setQuery] = useState("");
  const [localActive, setLocalActive] = useState<string | null>(null);
  const [cursor, setCursor] = useState(0);
  const listId = useId();

  const index = idx.status === "ok" ? idx.index : null;
  const questions = useMemo(() => index?.questions ?? [], [index]);
  const shown = useMemo(() => filterByText(questions, query, (q) => [q.label]), [questions, query]);
  const activeKey = localActive ?? index?.activeKey ?? null;

  useEffect(() => setLocalActive(null), [index]);
  useEffect(() => setCursor(0), [query]);

  if (ready.kind !== "ready") return <NotAvailable kind={ready.kind} go={go} />;

  const jump = async (key: string) => {
    const r = await send({ type: "JUMP_TO_MESSAGE", messageKey: key });
    if (r.ok) setLocalActive(key);
  };

  const onKey = (e: KeyboardEvent) => {
    if (shown.length === 0) return;
    const max = shown.length - 1;
    let next: number;
    if (e.key === "ArrowDown") next = Math.min(max, cursor + 1);
    else if (e.key === "ArrowUp") next = Math.max(0, cursor - 1);
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = max;
    else if (e.key === "Enter") {
      const q = shown[cursor];
      if (q) void jump(q.key);
      e.preventDefault();
      return;
    } else return;
    e.preventDefault();
    setCursor(next);
    document.getElementById(`${listId}-${next}`)?.scrollIntoView?.({ block: "nearest" });
  };

  return (
    <div className="stack">
      <div className="row">
        <SearchField value={query} onChange={setQuery} label="Filter questions" />
        <Button icon="refresh" onClick={() => void reload()}>
          Refresh
        </Button>
      </div>
      <Notice message={error} />
      {idx.status === "loading" && <p className="muted" role="status">Loading questions…</p>}
      {idx.status === "error" && <Notice message={idx.message} />}
      {idx.status === "ok" && !index && (
        <EmptyState title="Conversation not detected">
          ChatFlow can't find a conversation on this page. Open a conversation to see its questions here.
        </EmptyState>
      )}
      {index && questions.length === 0 && (
        <EmptyState title="No questions yet">They'll appear here as you chat.</EmptyState>
      )}
      {index && questions.length > 0 && (
        <>
          <p className="muted small" aria-live="polite">
            {index.title ? `${index.title} · ` : ""}
            {shown.length} of {questions.length} questions
          </p>
          {shown.length === 0 ? (
            <p className="muted">No questions match "{query}".</p>
          ) : (
            <ul
              className="qlist"
              role="listbox"
              tabIndex={0}
              aria-label="Questions in this conversation, oldest first"
              aria-activedescendant={`${listId}-${Math.min(cursor, shown.length - 1)}`}
              onKeyDown={onKey}
            >
              {shown.map((q, i) => {
                const active = q.key === activeKey;
                return (
                  <li
                    key={q.key}
                    id={`${listId}-${i}`}
                    role="option"
                    aria-selected={active}
                    aria-current={active ? "true" : undefined}
                    className={`qitem${active ? " qitem-active" : ""}${i === cursor ? " qitem-cursor" : ""}`}
                    onClick={() => {
                      setCursor(i);
                      void jump(q.key);
                    }}
                  >
                    <span className="qnum">{q.ordinal + 1}</span>
                    <span className="truncate">{q.label || "(untitled question)"}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
