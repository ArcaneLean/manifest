// Reads a Planner day note — free-form markdown Claude writes in the data
// project (planner/days/YYYY-MM-DD.md, conventions in
// lib/sync/planner/README.md) — into blocks the Planner app shows, and ticks
// its checkboxes. Deliberately a small subset of markdown: whatever isn't
// recognized is shown as plain text, and a tick only ever changes the
// `[ ]`/`[x]` of one line, so the note stays Claude's and the owner's text.
// See ARCHITECTURE.md §7 ("Planner").

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const ITEM = /^(\s*)([-*+]|\d+[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/;
const HR = /^\s*([-*_])(\s*\1){2,}\s*$/;
const QUOTE = /^\s*>\s?(.*)$/;
const TABLE = /^\s*\|.*\|\s*$/;
const TABLE_RULE = /^\s*\|?(\s*:?-{2,}:?\s*\|)+\s*:?-*:?\s*\|?\s*$/;
const COMMENT = /<!--([\s\S]*?)-->/g;
const TASK = /<!--\s*task:\s*([0-9A-Za-z-]+)\s*-->/;
// "09:30", "~21:15", "15:30–16:30", "9.30 - 10.00", then an optional ":" or "," before the text.
const TIME = /^(~?)(\d{1,2})[:.](\d{2})(?:\s*[–—-]\s*~?(\d{1,2})[:.](\d{2}))?(?=$|[\s,:])[,:]?\s*/;

const minutes = (h, m) => Number(h) * 60 + Number(m);
const pad = (n) => String(n).padStart(2, "0");
const indentOf = (s) => s.match(/^\s*/)[0].replace(/\t/g, "  ").length;

// Leading time of an item's text: { label, start, end|null, rest } or null.
export function leadingTime(text) {
  const m = text.match(TIME);
  if (!m || Number(m[2]) > 24 || Number(m[3]) > 59) return null;
  const start = minutes(m[2], m[3]);
  const end = m[4] != null ? minutes(m[4], m[5]) : null;
  const label = `${m[1]}${pad(m[2])}:${m[3]}${end != null ? `–${pad(m[4])}:${m[5]}` : ""}`;
  return { label, start, end, rest: text.slice(m[0].length) };
}

const clean = (s) => s.replace(COMMENT, "").replace(/\s+$/, "");

// text -> { title, blocks }. Blocks:
//   { type: "heading", level, text }
//   { type: "item", line, depth, ordered, check: null|false|true, text, time, taskId }
//   { type: "para", lines } · { type: "quote", lines } · { type: "hr" } · { type: "table", rows }
// `line` is the item's first line in the note (0-based), for ticking it.
export function parseNote(text) {
  const lines = String(text || "").replace(/\r\n?/g, "\n").split("\n");
  const blocks = [];
  let title = null;
  let prev = null; // the block the next line may continue
  let inComment = false;

  lines.forEach((raw, i) => {
    // Multi-line HTML comments are hidden altogether.
    if (inComment) {
      if (raw.includes("-->")) inComment = false;
      return;
    }
    if (/<!--/.test(raw) && !/<!--[\s\S]*?-->/.test(raw)) {
      inComment = true;
      return;
    }
    if (!raw.trim()) {
      prev = null;
      return;
    }
    let m;
    if ((m = raw.match(HEADING)) && !/^\s/.test(raw)) {
      const t = clean(m[2]);
      if (m[1].length === 1 && title == null && !blocks.length) title = t;
      else blocks.push({ type: "heading", level: m[1].length, text: t });
      prev = null;
      return;
    }
    if (HR.test(raw)) {
      blocks.push({ type: "hr" });
      prev = null;
      return;
    }
    if ((m = raw.match(ITEM))) {
      const [, indent, marker, check, rest] = m;
      const item = {
        type: "item",
        line: i,
        indent: indentOf(indent),
        depth: 0,
        ordered: /\d/.test(marker),
        marker,
        check: check == null ? null : check !== " ",
        raw: rest,
      };
      blocks.push(item);
      prev = item;
      return;
    }
    if ((m = raw.match(QUOTE))) {
      if (prev?.type === "quote") prev.lines.push(clean(m[1]));
      else blocks.push((prev = { type: "quote", lines: [clean(m[1])] }));
      return;
    }
    if (TABLE.test(raw)) {
      if (TABLE_RULE.test(raw)) return;
      const cells = raw.trim().replace(/^\||\|$/g, "").split("|").map((c) => clean(c.trim()));
      if (prev?.type === "table") prev.rows.push(cells);
      else blocks.push((prev = { type: "table", rows: [cells] }));
      return;
    }
    // A wrapped list item goes on (indented or not, as in markdown), and so
    // does a paragraph; anything else starts a paragraph.
    if (prev?.type === "item") {
      prev.raw += ` ${raw.trim()}`;
      return;
    }
    if (prev?.type === "para") {
      prev.lines.push(clean(raw.trim()));
      return;
    }
    blocks.push((prev = { type: "para", lines: [clean(raw.trim())] }));
  });

  // Nesting from indentation, relative to the items above.
  const stack = [];
  for (const b of blocks) {
    if (b.type !== "item") {
      stack.length = 0;
      continue;
    }
    while (stack.length && stack[stack.length - 1] >= b.indent) stack.pop();
    b.depth = stack.length;
    stack.push(b.indent);
    const taskId = b.raw.match(TASK)?.[1] || null;
    const text = clean(b.raw).trim();
    const time = leadingTime(text);
    Object.assign(b, { taskId, time: time && { label: time.label, start: time.start, end: time.end }, text: time ? time.rest : text });
    delete b.raw;
    delete b.indent;
  }
  for (const b of blocks) if (b.type === "para" || b.type === "quote") b.lines = b.lines.filter((l, i, a) => l || i < a.length - 1);
  return { title, blocks: blocks.filter((b) => !(b.type === "para" && !b.lines.some(Boolean))) };
}

// The checkboxes of a note: { done, total }.
export function progress(blocks) {
  const checks = blocks.filter((b) => b.type === "item" && b.check !== null);
  return { done: checks.filter((b) => b.check).length, total: checks.length };
}

// The timed item of `nowMin` (minutes since midnight): the one that started
// last. null before the first.
export function currentItem(blocks, nowMin) {
  let current = null;
  for (const b of blocks) if (b.type === "item" && b.time && b.time.start <= nowMin && (!current || b.time.start >= current.time.start)) current = b;
  return current;
}

// Sets the checkbox on line `line` of `text`. `expected` is that line as the
// app showed it: when the note changed since (a sync), the same line is
// looked up by content instead. Returns the new text, or null when the line
// is gone or isn't a checkbox.
export function setCheck(text, line, checked, expected) {
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  let i = line;
  if (expected != null && lines[i] !== expected) i = lines.indexOf(expected);
  if (i < 0 || i >= lines.length) return null;
  const m = lines[i].match(/^(\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\]/);
  if (!m) return null;
  lines[i] = `${m[1]}[${checked ? "x" : " "}]${lines[i].slice(m[0].length)}`;
  return lines.join(nl);
}

// The raw line an item came from (for setCheck's `expected`).
export const lineAt = (text, line) => String(text).split(/\r?\n/)[line];

// Inline markdown -> [{ t: "text"|"b"|"i"|"code"|"s"|"link", v, href? }].
// Not nested: **bold with *italic* inside** shows the inner stars as text.
export function inlineTokens(text) {
  const re = /(`[^`]+`)|(\*\*[^*]+\*\*|__[^_]+__)|(~~[^~]+~~)|(\*[^*\s][^*]*\*|\b_[^_\s][^_]*_\b)|(\[[^\]]+\]\([^)\s]+\))/g;
  const out = [];
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push({ t: "text", v: text.slice(last, m.index) });
    const s = m[0];
    if (m[1]) out.push({ t: "code", v: s.slice(1, -1) });
    else if (m[2]) out.push({ t: "b", v: s.slice(2, -2) });
    else if (m[3]) out.push({ t: "s", v: s.slice(2, -2) });
    else if (m[4]) out.push({ t: "i", v: s.slice(1, -1) });
    else {
      const [, label, href] = s.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
      out.push({ t: "link", v: label, href });
    }
    last = m.index + s.length;
  }
  if (last < text.length) out.push({ t: "text", v: text.slice(last) });
  return out;
}

// A starting note for a day with none yet.
export function blankNote(title) {
  return `# ${title}\n\n- [ ] \n`;
}
