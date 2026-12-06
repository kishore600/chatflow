import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { PLATFORM_NAMES, type Bookmark } from "@chatflow/shared-types";
import { useBridge, useDesktop, useRunner } from "../hooks";
import { describeException, describeFailure } from "../lib/errors";
import { bookmarkTitle, filterByText, groupBookmarks } from "../lib/format";
import { Button, ConfirmButton, EmptyState, Notice, SearchField } from "../components/ui";

interface BookmarkList {
  bookmarks: Bookmark[];
  /** True once a LIST_BOOKMARKS answer arrived since the extension connected. */
  loaded: boolean;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  /** Apply a confirmed change locally until the next fetch. */
  replace: (next: Bookmark[]) => void;
}

/**
 * Bookmarks live in the extension. This view asks for them (LIST_BOOKMARKS) when it opens, when
 * the extension (re)connects, after the extension reports a change, and on Refresh. The list is
 * kept in this component's memory only and dropped when the view closes or the link goes down.
 */
function useBookmarkList(): BookmarkList {
  const bridge = useBridge();
  const state = useDesktop();
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Only the latest request may update the list.
  const seq = useRef(0);

  const refresh = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const r = await bridge.listBookmarks();
      if (mine !== seq.current) return;
      if (r.ok) {
        setBookmarks(r.payload);
        setLoaded(true);
        setError(null);
      } else {
        setError(describeFailure(r));
      }
    } catch (err) {
      if (mine === seq.current) setError(describeException(err));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [bridge]);

  useEffect(() => {
    if (!state.connected) {
      seq.current++;
      setBookmarks([]);
      setLoaded(false);
      setLoading(false);
      setError(null);
      return;
    }
    void refresh();
  }, [state.connected, state.bookmarksRevision, refresh]);

  useEffect(
    () => () => {
      seq.current++;
    },
    [],
  );

  return { bookmarks, loaded, loading, error, refresh, replace: setBookmarks };
}

function EditForm({ bookmark, onSave, onCancel }: { bookmark: Bookmark; onSave: (title: string, note: string) => void; onCancel: () => void }) {
  const [title, setTitle] = useState(bookmark.title ?? "");
  const [note, setNote] = useState(bookmark.note ?? "");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSave(title, note);
  };
  return (
    <form className="edit-form" onSubmit={submit}>
      <label>
        Title
        <input type="text" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label>
        Note
        <textarea value={note} maxLength={2000} rows={3} onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="row">
        <Button variant="primary" type="submit">
          Save
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

export function Bookmarks() {
  const state = useDesktop();
  const { error, send } = useRunner();
  const list = useBookmarkList();
  const bookmarks = list.bookmarks;
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<string | null>(null);

  const filtered = useMemo(
    () => filterByText(bookmarks, query, (b) => [b.title, b.label, b.note, b.conversationTitle, PLATFORM_NAMES[b.platform]]),
    [bookmarks, query],
  );
  const groups = useMemo(() => groupBookmarks(filtered), [filtered]);
  const offline = !state.connected;

  const conversationLabel = (platform: Bookmark["platform"], key: string) => {
    const tab = state.activeTab;
    if (tab && tab.platform === platform && tab.conversationKey === key && tab.conversationTitle) return tab.conversationTitle;
    const stored = bookmarks.find((b) => b.platform === platform && b.conversationKey === key && b.conversationTitle);
    if (stored?.conversationTitle) return stored.conversationTitle;
    return `Conversation ${key.length > 12 ? `${key.slice(0, 8)}…` : key}`;
  };

  return (
    <div className="stack">
      {offline && (
        <Notice tone="info" message="Bookmarks are stored by the Chrome extension. Connect it to see, jump to, edit, or delete bookmarks." />
      )}
      <div className="row">
        <div className="grow">
          <SearchField value={query} onChange={setQuery} label="Search bookmarks" />
        </div>
        <Button icon="refresh" disabled={offline || list.loading} onClick={() => void list.refresh()}>
          Refresh
        </Button>
      </div>
      <Notice message={error ?? list.error} />
      {offline ? null : !list.loaded ? (
        <p className="muted" role="status">
          {list.loading ? "Loading bookmarks from the extension…" : "Bookmarks couldn't be loaded."}
        </p>
      ) : bookmarks.length === 0 ? (
        <EmptyState title="No bookmarks yet">Use "Bookmark current" on the Active Tab page or the floating panel to save your place.</EmptyState>
      ) : groups.length === 0 ? (
        <p className="muted">No bookmarks match "{query}".</p>
      ) : (
        groups.map((g) => (
          <section key={g.id} aria-label={`${PLATFORM_NAMES[g.platform]}: ${conversationLabel(g.platform, g.conversationKey)}`}>
            <h3 className="group-h">
              {PLATFORM_NAMES[g.platform]} <span className="muted">· {conversationLabel(g.platform, g.conversationKey)}</span>
            </h3>
            <ul className="list">
              {g.bookmarks.map((b) => (
                <li key={b.id} className="list-row bm-row">
                  <div className="grow">
                    <div className="bm-title">{bookmarkTitle(b)}</div>
                    {b.title && b.label && <div className="muted small truncate">{b.label}</div>}
                    {b.note && <div className="muted small">{b.note}</div>}
                    <div className="muted small">
                      {b.kind} · {new Date(b.createdAt).toLocaleDateString()}
                    </div>
                    {editing === b.id && (
                      <EditForm
                        bookmark={b}
                        onCancel={() => setEditing(null)}
                        onSave={async (title, note) => {
                          const r = await send({ type: "UPDATE_BOOKMARK", bookmarkId: b.id, title, note });
                          if (r.ok) {
                            setEditing(null);
                            const updated = r.payload as Bookmark | null;
                            if (updated) list.replace(bookmarks.map((x) => (x.id === updated.id ? updated : x)));
                          }
                        }}
                      />
                    )}
                  </div>
                  <div className="row wrap end">
                    <Button disabled={offline} onClick={() => void send({ type: "JUMP_TO_BOOKMARK", bookmarkId: b.id })} aria-label={`Jump to ${bookmarkTitle(b)}`}>
                      Jump
                    </Button>
                    <Button icon="edit" variant="ghost" disabled={offline} onClick={() => setEditing(editing === b.id ? null : b.id)} aria-label={`Edit ${bookmarkTitle(b)}`}>
                      Edit
                    </Button>
                    <ConfirmButton
                      icon="trash"
                      label="Delete"
                      ariaLabel={`Delete ${bookmarkTitle(b)}`}
                      confirmLabel="Delete"
                      prompt="Delete this bookmark?"
                      disabled={offline}
                      onConfirm={async () => {
                        const r = await send({ type: "DELETE_BOOKMARK", bookmarkId: b.id });
                        if (r.ok) list.replace(bookmarks.filter((x) => x.id !== b.id));
                      }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}
