/* global document, getComputedStyle, location, navigator, copy, console */
// ChatFlow layout inspector. Paste into DevTools console on a conversation page.
// Records page STRUCTURE only (tags, ids, data-*/role/aria attribute names, class names).
// It never reads message text: no textContent, innerText, value or aria-label contents.
(() => {
  const clip = (s, n = 80) => (s && s.length > n ? s.slice(0, n) + "…" : s);
  const ATTR_OK = /^(id|role|data-[\w-]+|aria-(?!label|description|valuetext)[\w-]+|contenteditable|tabindex|dir)$/;
  const UUIDISH = /[0-9a-f]{8}-[0-9a-f]{4}-/i;
  const desc = (el) => {
    if (!el || el.nodeType !== 1) return null;
    const a = {};
    for (const { name, value } of Array.from(el.attributes)) {
      if (!ATTR_OK.test(name)) continue;
      // Keep short enum-like values and ids; drop anything that could be free text.
      a[name] = value.length <= 48 || UUIDISH.test(value) ? clip(value, 48) : `<${value.length} chars>`;
    }
    const cls = typeof el.className === "string" ? clip(el.className.trim(), 120) : "";
    return { tag: el.tagName.toLowerCase(), ...(cls ? { class: cls } : {}), ...a };
  };
  const outline = (el, depth, maxDepth, maxKids) => {
    const d = desc(el);
    if (depth < maxDepth) {
      const kids = Array.from(el.children).filter((c) => !/^(svg|path|style|script)$/i.test(c.tagName));
      if (kids.length) d.children = kids.slice(0, maxKids).map((c) => outline(c, depth + 1, maxDepth, maxKids));
      if (kids.length > maxKids) d.more = kids.length - maxKids;
    }
    return d;
  };
  const count = (sel) => { try { return document.querySelectorAll(sel).length; } catch { return "bad-selector"; } };
  const chain = (el) => { const out = []; for (let e = el; e && e !== document.body; e = e.parentElement) out.push(desc(e)); return out; };

  const probes = [
    "main", '[role="main"]', "[data-message-author-role]", "[data-message-id]", "article",
    '[data-testid^="conversation-turn-"]', "[data-turn]", "[data-turn-id]", "section", "[data-testid]",
    ".markdown", "[class*='markdown']", "#prompt-textarea", 'div.ProseMirror[contenteditable="true"]', "textarea",
    '[data-testid="stop-button"]', '[data-testid="send-button"]', '[data-testid="composer-speech-button"]',
    "#thread-bottom-container", "#page-header", "header", "form",
  ];
  const counts = Object.fromEntries(probes.map((s) => [s, count(s)]));

  // All distinct data-testid prefixes on the page (numbers stripped) and data-* attribute names.
  const testids = {}; const dataAttrs = {};
  for (const el of Array.from(document.querySelectorAll("*"))) {
    for (const { name, value } of Array.from(el.attributes)) {
      if (name === "data-testid") { const k = value.replace(/\d+/g, "N"); testids[k] = (testids[k] || 0) + 1; }
      else if (name.startsWith("data-")) dataAttrs[name] = (dataAttrs[name] || 0) + 1;
    }
  }

  // The likely message elements: first few matches of whichever turn/message markers exist.
  const pick = (sel, n) => { try { return Array.from(document.querySelectorAll(sel)).slice(0, n); } catch { return []; } };
  const turnSel = ['[data-testid^="conversation-turn-"]', "[data-turn]", "article", "[data-message-author-role]"].find((s) => count(s) > 0);
  const turns = turnSel ? pick(turnSel, 3) : [];

  // Scrollable containers.
  const scrollers = Array.from(document.querySelectorAll("*"))
    .filter((el) => { const s = getComputedStyle(el); return /(auto|scroll)/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 50; })
    .slice(0, 6).map((el) => ({ ...desc(el), scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }));

  const report = {
    host: location.host, pathShape: location.pathname.replace(/[0-9a-f-]{8,}/gi, "<id>"), ua: navigator.userAgent.match(/Chrome\/[\d.]+/)?.[0],
    counts, testids, dataAttrs, turnSelector: turnSel || null,
    turnAncestors: turns[0] ? chain(turns[0]) : [],
    turns: turns.map((t) => outline(t, 0, 7, 6)),
    scrollers,
  };
  const json = JSON.stringify(report, null, 1);
  try { copy(json); console.log("%cChatFlow layout report copied to clipboard (" + json.length + " chars). Paste it to Claude.", "color:green;font-weight:bold"); }
  catch { console.log(json); }
  return report;
})();
