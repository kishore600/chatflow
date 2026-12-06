// Routes a DesktopCommand to the right place and always yields a ContentResponse
// (which the desktop link turns into RESULT). Bookmark CRUD is answered locally from
// storage; everything else goes to the content script of the active supported tab.
import { parseCommandResult, type CommandResultMap } from "@chatflow/messaging";
import type { Bookmark } from "@chatflow/shared-types";
import { deleteBookmark, getBookmark, listBookmarks, updateBookmark } from "../storage/bookmarks";
import { NO_TAB_STATUS, fail, parseContentResponse, withTitlePolicy, type ActiveTabStatus, type ContentResponse, type DesktopCommand } from "../shared/messages";

export interface RouterDeps {
  resolveTarget(): Promise<number | null>;
  /** Must resolve (never throw): transport failures become ok:false responses. */
  sendToTab(tabId: number, cmd: DesktopCommand): Promise<ContentResponse>;
  /** Navigate to the bookmark's conversation and queue the jump. */
  openBookmark(bookmark: Bookmark): Promise<void>;
  /** Whether the user allows conversation titles to be sent to the desktop. */
  shareTitles(): Promise<boolean>;
}

/** Commands whose RESULT payload is an ActiveTabStatus (see CommandResultMap). */
const STATUS_COMMANDS = new Set<DesktopCommand["type"]>([
  "GET_STATUS",
  "SET_READING_MODE",
  "TOGGLE_READING_LOCK",
  "JUMP_TO_LATEST",
  "TOGGLE_NAVIGATOR",
  "PREVIOUS_QUESTION",
  "NEXT_QUESTION",
  "JUMP_TO_MESSAGE",
  "JUMP_TO_BOOKMARK",
]);

const ok = (payload: unknown): ContentResponse => ({ ok: true, payload });

export function createCommandRouter(deps: RouterDeps) {
  async function toTab(tabId: number, cmd: DesktopCommand): Promise<ContentResponse> {
    const res = parseContentResponse(await deps.sendToTab(tabId, cmd));
    if (!res) return fail("internal", "Unexpected reply from the page");
    if (!res.ok) return res;
    const valid = parseCommandResult(cmd.type as keyof CommandResultMap, res.payload);
    if (!valid.ok) return fail("internal", "Invalid reply from the page");
    if (valid.value !== null && STATUS_COMMANDS.has(cmd.type)) return ok(withTitlePolicy(valid.value as ActiveTabStatus, await deps.shareTitles()));
    return ok(valid.value);
  }

  return async function handle(cmd: DesktopCommand): Promise<ContentResponse> {
    switch (cmd.type) {
      case "LIST_BOOKMARKS":
        return ok(await listBookmarks());
      case "UPDATE_BOOKMARK": {
        const updated = await updateBookmark(cmd.bookmarkId, { note: cmd.note, title: cmd.title });
        return updated ? ok(updated) : fail("not-found", "Bookmark not found");
      }
      case "DELETE_BOOKMARK":
        return ok({ deleted: await deleteBookmark(cmd.bookmarkId) });
      case "JUMP_TO_BOOKMARK": {
        const bookmark = await getBookmark(cmd.bookmarkId);
        if (!bookmark) return fail("not-found", "Bookmark not found");
        const tabId = await deps.resolveTarget();
        if (tabId !== null) {
          const here = await toTab(tabId, { type: "GET_STATUS" });
          const status = here.ok ? (here.payload as { platform?: string; conversationKey?: string | null }) : null;
          if (status?.platform === bookmark.platform && status.conversationKey === bookmark.conversationKey) {
            return toTab(tabId, cmd);
          }
        }
        await deps.openBookmark(bookmark);
        return ok(NO_TAB_STATUS);
      }
      default: {
        const tabId = await deps.resolveTarget();
        if (tabId === null) {
          return cmd.type === "GET_STATUS" ? ok(NO_TAB_STATUS) : fail("no-supported-tab", "No supported AI tab is active");
        }
        return toTab(tabId, cmd);
      }
    }
  };
}
