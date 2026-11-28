// web/src/chat/format.js — a small, safe Markdown-like renderer for chat answers (SPEC.md "Chat panel").
// Model text is never HTML (AGENTS.md section 0): it is parsed here into blocks and inline runs, and the
// panel builds them with DOM calls and textContent only. Nothing the model writes becomes a tag, an
// link, and no attribute other than a fenced block's language label (matched to [\w+#.-]{0,20}, so inert);
// "<b>" in an answer shows as the four characters "<b>".
//
// Supported, because answers use them (found testing the live chat): paragraphs (blank lines), line
// breaks, "- " / "* " / "• " bullet lists, "1. " / "1) " numbered lists, ``` fenced code blocks, `inline
// code`. **Bold** and every other mark stay as typed. Also a run-on list ("Lines: - Line 51: … - Line 52: …") is split into bullets.

const MAX_TEXT = 40_000;
const BULLET = /^\s{0,6}[-*•]\s+(.*)$/;
const NUMBER = /^\s{0,6}(\d{1,3})[.)]\s+(.*)$/;
const FENCE = /^\s{0,3}```\s*([\w+#.-]{0,20})\s*$/;

/**
 * Parse answer text into blocks.
 * @returns {({type: "p", lines: string[]}|{type: "ul", items: string[]}|{type: "ol", start: number, items: string[]}|
 *            {type: "code", lang: string, text: string})[]}
 */
export function parseBlocks(text) {
  const lines = String(text ?? "").slice(0, MAX_TEXT).replace(/\r\n?/g, "\n").split("\n");
  const blocks = [];
  let cur = null;
  const close = () => { cur = null; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const f = FENCE.exec(line);
    if (f) {
      const body = [];
      let j = i + 1;
      for (; j < lines.length && !/^\s{0,3}```\s*$/.test(lines[j]); j++) body.push(lines[j]);
      blocks.push({ type: "code", lang: f[1] || "", text: body.join("\n") });
      i = j; close(); continue;            // an unclosed fence runs to the end
    }
    if (!line.trim()) { close(); continue; }
    const b = BULLET.exec(line), n = b ? null : NUMBER.exec(line);
    if (b) {
      if (cur?.type !== "ul") { cur = { type: "ul", items: [] }; blocks.push(cur); }
      cur.items.push(b[1].trim()); continue;
    }
    if (n) {
      if (cur?.type !== "ol") { cur = { type: "ol", start: Number(n[1]), items: [] }; blocks.push(cur); }
      cur.items.push(n[2].trim()); continue;
    }
    if (cur && (cur.type === "ul" || cur.type === "ol") && /^\s{2,}\S/.test(line)) {   // an indented continuation
      cur.items[cur.items.length - 1] += " " + line.trim(); continue;
    }
    if (cur?.type !== "p") { cur = { type: "p", lines: [] }; blocks.push(cur); }
    cur.lines.push(line.trim());
  }
  return blocks.flatMap(splitRunOn);
}

/** "Here are the lines: - Line 51: a - Line 52: b" (one paragraph) → the lead-in, then a bullet list.
 *  Only when there are at least two items, each dash after sentence punctuation, so "a - b" stays prose. */
function splitRunOn(block) {
  if (block.type !== "p" || block.lines.length !== 1) return [block];
  const parts = block.lines[0].split(/(?<=[.:;!?)`])\s+[-•*]\s+(?=\S)/);
  if (parts.length < 3) return [block];
  const [lead, ...items] = parts;
  return [...(lead.trim() ? [{ type: "p", lines: [lead.trim()] }] : []), { type: "ul", items: items.map(s => s.trim()) }];
}

/** Inline runs: `code` and plain text. */
export function parseInline(text) {
  const s = String(text ?? "");
  const out = [];
  const re = /`([^`\n]{1,400})`/g;
  let last = 0;
  for (let m; (m = re.exec(s));) {
    if (m.index > last) out.push({ type: "text", text: s.slice(last, m.index) });
    out.push({ type: "code", text: m[1] });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push({ type: "text", text: s.slice(last) });
  return out;
}

/**
 * DOM nodes for an answer, built with createElement / createTextNode only.
 * @param {Document} doc
 * @param {string} text
 * @returns {Node[]}
 */
export function renderAnswer(doc, text) {
  const el = (tag, cls) => { const e = doc.createElement(tag); if (cls) e.className = cls; return e; };
  const inline = (parent, s) => {
    for (const run of parseInline(s)) {
      if (run.type === "text") parent.append(doc.createTextNode(run.text));
      else { const e = el("code", "rwc-code"); e.textContent = run.text; parent.append(e); }
    }
  };
  const nodes = [];
  for (const b of parseBlocks(text)) {
    if (b.type === "p") {
      const p = el("p", "rwc-p");
      b.lines.forEach((l, i) => { if (i) p.append(el("br")); inline(p, l); });
      nodes.push(p);
    } else if (b.type === "ul" || b.type === "ol") {
      const list = el(b.type, "rwc-list");
      if (b.type === "ol" && b.start !== 1) list.setAttribute("start", String(b.start));
      for (const item of b.items) { const li = el("li"); inline(li, item); list.append(li); }
      nodes.push(list);
    } else {
      const pre = el("pre", "rwc-pre"), code = el("code");
      if (b.lang) code.setAttribute("data-lang", b.lang);
      code.textContent = b.text;
      pre.setAttribute("tabindex", "0");               // scrollable with the keyboard at phone width
      pre.setAttribute("aria-label", b.lang ? `Code (${b.lang})` : "Code");
      pre.append(code);
      nodes.push(pre);
    }
  }
  if (!nodes.length) { const p = el("p", "rwc-p"); p.textContent = "(No answer.)"; nodes.push(p); }
  return nodes;
}
