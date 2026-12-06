import type { ReactNode } from "react";

export type IconName =
  | "home"
  | "tab"
  | "list"
  | "bookmark"
  | "settings"
  | "help"
  | "lock"
  | "follow"
  | "hand"
  | "arrow-down"
  | "up"
  | "down"
  | "panel"
  | "collapse"
  | "expand"
  | "close"
  | "window"
  | "input"
  | "check"
  | "link"
  | "search"
  | "refresh"
  | "trash"
  | "edit";

const PATHS: Record<IconName, ReactNode> = {
  home: <path d="M3 8.5 8 4l5 4.5V13H3zM6.5 13V9.5h3V13" />,
  tab: <path d="M2.5 4.5h11v8h-11zM2.5 7h11M5 4.5V3h3v1.5" />,
  list: <path d="M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.5M2.5 8h.5M2.5 12h.5" />,
  bookmark: <path d="M4.5 2.5h7v11L8 10.5l-3.5 3z" />,
  settings: <path d="M2.5 4.5h6M11.5 4.5h2M2.5 11.5h2M7.5 11.5h6M9 3v3M6 10v3" />,
  help: <path d="M8 13.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11zM6.5 6.3A1.6 1.6 0 1 1 8.7 7.8c-.5.3-.7.6-.7 1.2M8 11v.2" />,
  lock: <path d="M4.5 7.5h7v5.5h-7zM6 7.5V5.5a2 2 0 0 1 4 0v2" />,
  follow: <path d="M8 3v8.5M4.5 8.5 8 12l3.5-3.5M3.5 13.5h9" />,
  hand: <path d="M4 8.5V5.2M6.2 8V3.8M8.4 8V4.3M10.6 8.5V6M4 8.5c0 3 1.5 5 4 5s3.5-1.6 3.5-3.8L10.6 8" />,
  "arrow-down": <path d="M8 3v9M4.5 8.5 8 12l3.5-3.5" />,
  up: <path d="M4 10l4-4 4 4" />,
  down: <path d="M4 6l4 4 4-4" />,
  panel: <path d="M2.5 3.5h11v9h-11zM2.5 6h11" />,
  collapse: <path d="M4 10l4-4 4 4" />,
  expand: <path d="M4 6l4 4 4-4" />,
  close: <path d="M4 4l8 8M12 4l-8 8" />,
  window: <path d="M2.5 3.5h11v9h-11zM9 3.5v9" />,
  input: <path d="M2.5 6h11v4h-11zM5 8h.5" />,
  check: <path d="M3.5 8.5l3 3 6-6.5" />,
  link: <path d="M7 9a2.5 2.5 0 0 0 3.5 0l2-2A2.5 2.5 0 0 0 9 3.5L8.2 4.3M9 7a2.5 2.5 0 0 0-3.5 0l-2 2A2.5 2.5 0 0 0 7 12.5l.8-.8" />,
  search: <path d="M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM10.5 10.5l3 3" />,
  refresh: <path d="M13 8a5 5 0 1 1-1.5-3.5M13 2.5v3h-3" />,
  trash: <path d="M3.5 4.5h9M6.5 4.5V3h3v1.5M4.5 4.5l.5 8.5h6l.5-8.5" />,
  edit: <path d="M3 13l.5-3L11 2.5 13.5 5 6 12.5z" />,
};

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  );
}
