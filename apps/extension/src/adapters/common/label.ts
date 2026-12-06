// Navigator labels for questions: one line, about 80 characters. Shared by every adapter.

export const LABEL_MAX = 80;

const collapse = (text: string) => text.replace(/\s+/g, " ").trim();

/**
 * A question that opens with a "> quote" block (Ask in place drafts these, people also type them)
 * is labelled by the asker's own words first, then the quote:
 * `Explain this more simply: “the quoted text…”`. Undefined when empty.
 */
export function makeLabel(text: string): string | undefined {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const quote: string[] = [];
  let i = 0;
  for (; i < lines.length; i++) {
    const l = lines[i]!.trim();
    if (l.startsWith(">")) quote.push(l.replace(/^>\s?/, ""));
    else if (l !== "") break;
  }
  const own = collapse(lines.slice(i).join(" "));
  const quoted = collapse(quote.join(" "));
  const t = quoted ? (own ? `${own} “${quoted}”` : `“${quoted}”`) : collapse(text);
  if (!t) return undefined;
  return t.length > LABEL_MAX ? `${t.slice(0, LABEL_MAX).trimEnd()}…` : t;
}
