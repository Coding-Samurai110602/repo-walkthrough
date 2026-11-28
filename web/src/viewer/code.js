// The code panel: the file at the walkthrough's commit (WalkthroughData.fileText: raw.githubusercontent.com
// or the offline copy), cited lines highlighted. Ported from the Phase 1c viewer. Phase 2 adds the visible
// line range of the code on screen, reported through onVisible() for ReaderLocation.visible.
// Syntax colours (VS Code Dark+) come from highlight.js after the plain lines are on screen: each row
// keeps its line number and cited mark, and only its text node is swapped for coloured spans, built
// with textContent (no HTML).
import { h } from "./dom.js";
import { S } from "./state.js";
import { ghButton, refText, safePath } from "./links.js";
import { highlightLines, warmHighlighting } from "./highlight.js";
import { over } from "./colour.js";
import { detect } from "../scanner/detect.js";

// The code panel's backgrounds (tokens.css --code-bg, and the cited-line tint --cited over it): every
// token colour is lifted to 4.5:1 on both.
const CODE_BG = "#0A0E10";
export const CODE_BACKGROUNDS = [CODE_BG, over("#5B8CFF", 0.12, CODE_BG)];

/** The scanner's language for a file: from a loaded part when we have it, else the scanner's own rule. */
export function languageOf(path) {
  for (const c of S.partCache.values()) {
    const f = c && c.data && c.data.fileMap && c.data.fileMap.get(path);
    if (f && f.language) return f.language;
  }
  try { return detect(path)[0]; } catch { return null; }
}

const fileCache = new Map();
function loadFile(file) {
  if (!fileCache.has(file)) {
    const p = Promise.resolve().then(() => S.wt.fileText(file)).then(t => {
      if (typeof t !== "string") throw new Error("unavailable");
      const lines = t.replace(/\r\n?/g, "\n").split("\n");
      if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
      return lines;
    });
    p.catch(() => fileCache.delete(file));
    fileCache.set(file, p);
  }
  return fileCache.get(file);
}

/** After the offline copy is saved: fetch the highlighter and the grammars its cited files need (the
 *  flows' stops and every loaded part's files), so the service worker has them for offline reading. */
export function warmCodeColours() {
  const paths = new Set();
  for (const f of S.data.flows) for (const st of f.stops) if (st.ref && st.ref.file) paths.add(st.ref.file);
  for (const c of S.partCache.values()) if (c && c.data && c.data.files) for (const f of c.data.files) paths.add(f.path);
  return warmHighlighting([...paths].slice(0, 400).map(path => ({ path, language: languageOf(path) })));
}

// ---------- visible lines ----------
let current = null;          // {pre, from, to}
let listener = () => {};
let raf = 0;
/** fn({start, end} | null) whenever the lines on screen in the main code panel change. */
export function onVisible(fn) { listener = fn; }
/** Called at the start of every render: no code panel until one loads. */
export function resetCode() { current = null; listener(null); }

function measure() {
  raf = 0;
  if (!current || !current.pre.isConnected) { if (current) { current = null; listener(null); } return; }
  const { pre, from, to } = current;
  const rows = pre.querySelectorAll(".ln-row");
  if (!rows.length) return listener(null);
  const r = pre.getBoundingClientRect();
  const vh = window.innerHeight || document.documentElement.clientHeight;
  let top = Math.max(r.top, 0), bottom = Math.min(r.bottom, vh);
  if (bottom <= top) { top = r.top; bottom = r.bottom; }          // off screen: report what the panel itself shows
  const first = rows[0].getBoundingClientRect();
  const rowH = first.height || 20;
  const n = to - from + 1;
  const a = Math.min(n - 1, Math.max(0, Math.floor((top - first.top) / rowH)));
  const b = Math.min(n - 1, Math.max(a, Math.ceil((bottom - first.top) / rowH) - 1));
  listener({ start: from + a, end: from + b });
}
const schedule = () => { if (!raf) raf = requestAnimationFrame(measure); };
if (typeof document !== "undefined") {
  document.addEventListener("scroll", schedule, { capture: true, passive: true });   // the page, the tour panel, the code itself
  window.addEventListener("resize", schedule, { passive: true });
}

function codeFallback(ref, why) {
  return h("div", { class: "quiet fallback" }, h("span", { text: why }), ghButton(ref, true));
}

/** opts.plain: show the lines without marking them as cited (a file's first lines). opts.track: report visible lines. */
export function codeView(ref, opts = {}) {
  const box = h("div", { class: "code-slot" });
  if (!S.fetchable && !S.wt.offline) {
    box.appendChild(codeFallback(ref, !S.links
      ? "Code is not shown: the walkthrough records no commit or GitHub source to fetch it from."
      : "Code is not fetched for a private repository. View it on GitHub, which needs access to the repo."));
    return box;
  }
  if (!safePath(ref.file)) {
    box.appendChild(h("p", { class: "quiet", text: 'Code is not shown: "' + ref.file + '" is not a plain repo path, so it is not linked or fetched.' }));
    return box;
  }
  box.appendChild(h("p", { class: "code-status", role: "status", text: "Loading " + ref.file + "…" }));
  loadFile(ref.file).then(lines => {
    if (!box.isConnected) return;
    const fig = codeBlock(lines, ref, opts);
    box.replaceChildren(fig.el);
    if (opts.track !== false && fig.pre) { current = { pre: fig.pre, from: fig.from, to: fig.to }; schedule(); }
    if (opts.scroll && fig.pre) {
      const first = fig.pre.querySelector(".cited");
      if (first) first.scrollIntoView({ block: "center" });
    }
  }, () => {
    if (!box.isConnected) return;
    box.replaceChildren(codeFallback(ref, S.wt.offline
      ? "This file isn't in the offline copy. Reconnect to load it, or view it on GitHub."
      : "Could not load the code at this commit. View it on GitHub instead."));
  });
  return box;
}

function codeBlock(lines, ref, opts) {
  const CTX = opts.plain ? 0 : 3, CAP = 160;
  const total = lines.length;
  let start = ref.start || 1, end = ref.end || Math.min(total, start + 40);
  if (start > total) return { el: codeFallback(ref, `The cited lines start past the end of the file (${total} lines at this commit).`) };
  end = Math.min(end, total);
  const capped = end - start + 1 > CAP;
  const shownEnd = capped ? start + CAP - 1 : end;
  const from = Math.max(1, start - CTX), to = Math.min(total, shownEnd + (capped ? 0 : CTX));
  const code = h("code");
  const rows = [];
  for (let i = from; i <= to; i++) {
    const cited = !opts.plain && i >= start && i <= end && ref.start;
    const text = document.createTextNode(lines[i - 1] + "\n");
    rows.push(text);
    code.appendChild(h("span", { class: "ln-row" + (cited ? " cited" : "") }, h("span", { class: "ln", text: String(i) }), text));
  }
  highlightLines(lines, { language: languageOf(ref.file), path: ref.file, from, to, backgrounds: CODE_BACKGROUNDS }).then(hl => {
    if (!hl) return;
    hl.lines.forEach((spans, k) => {
      const node = rows[k];
      if (!node || !node.parentNode || !spans.length) return;
      const frag = document.createDocumentFragment();
      for (const sp of spans) {
        const el = document.createElement("span");
        el.textContent = sp.text;                       // repo text as text, never HTML
        el.style.color = sp.color;                      // a checked hex colour from the Dark+ theme
        if (sp.italic) el.style.fontStyle = "italic";
        if (sp.bold) el.style.fontWeight = "600";
        frag.appendChild(el);
      }
      frag.appendChild(document.createTextNode("\n"));
      node.parentNode.replaceChild(frag, node);
    });
    code.classList.add("hl");
  });
  const ghRef = opts.plain ? { file: ref.file, start: 0, end: 0 } : ref;
  const pre = h("pre", { tabindex: "0", "aria-label": opts.plain ? `Code from ${ref.file}, lines ${from} to ${to}` : "Code from " + refText(ref) }, code);
  const el = h("figure", { class: "code" }, pre,
    h("figcaption", null,
      h("span", null, opts.plain ? `Lines ${from}–${to} of ${total}. ` : capped ? `Showing the first ${CAP} of ${end - start + 1} cited lines. ` : null,
        "At commit ", h("span", { class: "mono", text: S.commit.slice(0, 7) }), ".", S.wt.offline ? " From the offline copy." : null),
      ghButton(ghRef, true)));
  return { el, pre, from, to };
}
