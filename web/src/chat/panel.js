// web/src/chat/panel.js — the chat panel in #chat-slot (SPEC.md "Chat panel"; Issue #22 step 8).
// Built with DOM calls only: model, repo and reader text always go in through textContent, never
// innerHTML (AGENTS.md section 0). Every control is a native button, checkbox, textarea or link, so the
// panel works with the keyboard alone; the badge's reason shows on hover and on keyboard focus.
//
//   status row   on-device state, the "Enable on-device answers" button (Nano download, from the click,
//                with progress), the private-mode switch, and an offline notice
//   log          question, streamed answer (plain text while it streams, then simple Markdown built with DOM
//                calls by ./format.js: paragraphs, line breaks, bullet and numbered lists, code), badge (On-device / Cloud) with its reason, citations:
//                verified ones are links (code panel and GitHub at the commit), the others plain text
//                with an amber "unverified" mark and the reason
//   form         textarea (Enter sends, Shift+Enter adds a line), Ask, and Stop while answering
import { injectStyles } from "./styles.js";
import { renderAnswer } from "./format.js";
import { moduleLabel } from "../viewer/labels.js";

const SHA = /^(?:[0-9a-f]{7,40}|[0-9a-f]{64})$/;
const SOURCE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const encPath = (p) => p.split("/").map(encodeURIComponent).join("/");
const safePath = (p) => typeof p === "string" && p.length > 0 && !p.startsWith("/") &&
  p.split("/").every(seg => seg && seg !== "." && seg !== "..") && !/[\u0000-\u001f\\]/.test(p);
const HISTORY_KEEP = 6;

let uid = 0;
const nextId = (p) => `chat-${p}-${++uid}`;

/**
 * @param {HTMLElement} slot
 * @param {object} deps
 * @param {object} deps.data                 WalkthroughData (for links: index.source, commit, visibility)
 * @param {Function} deps.ask                the router's ask()
 * @param {{availability: Function, prepare: Function}} deps.ondevice
 * @param {() => object} deps.getLocation
 * @param {(fn: Function) => Function} deps.onLocation
 * @param {Document} [deps.document]
 * @param {Window} [deps.window]
 * @returns {{unmount: () => void, ask: (q: string) => Promise<object>}}
 */
export function renderPanel(slot, deps) {
  const doc = deps.document || slot.ownerDocument || document;
  const win = deps.window || doc.defaultView || (typeof window !== "undefined" ? window : null);
  injectStyles(doc);
  const h = (tag, attrs = {}, ...kids) => {
    const el = doc.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === "text") el.textContent = String(v);
      else if (k === "class") el.className = v;
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? "" : String(v));
    }
    for (const c of kids.flat()) if (c != null && c !== false) el.append(typeof c === "string" ? doc.createTextNode(c) : c);
    return el;
  };

  const state = { busy: false, ctl: null, history: [], privateMode: false, avail: "unavailable", preparing: false };
  const cleanups = [];
  const openTips = new Set();
  const closeTip = (w) => { w.classList.remove("rwc-open"); openTips.delete(w); };

  // ---------- status row ----------
  const statusText = h("span", { class: "rwc-status-text", tabindex: "-1", text: "Checking the on-device model…" });
  const progress = h("progress", { class: "rwc-progress", max: "1", value: "0", hidden: true, "aria-label": "On-device model download" });
  const enableBtn = h("button", { type: "button", class: "rwc-btn", hidden: true, onclick: () => enable() }, "Enable on-device answers");
  const privateId = nextId("private");
  const privateBox = h("input", { type: "checkbox", id: privateId, class: "rwc-switch",
    onchange: () => { state.privateMode = privateBox.checked; renderStatus(); } });
  const privateHelp = h("span", { class: "rwc-help", id: nextId("private-help"), text: "Answers only on this device; nothing is sent to the cloud." });
  privateBox.setAttribute("aria-describedby", privateHelp.getAttribute("id"));
  const offlineNote = h("p", { class: "rwc-offline", role: "status", hidden: true,
    text: "You're offline. Answers come from this device and the saved walkthrough only, and may be incomplete." });
  const where = h("p", { class: "rwc-where", "aria-live": "off" });
  const status = h("div", { class: "rwc-status" },
    h("div", { class: "rwc-row" }, statusText, enableBtn),
    progress,
    h("div", { class: "rwc-row" }, h("label", { for: privateId, class: "rwc-private" }, privateBox, h("span", { text: "Private mode" })), privateHelp),
    offlineNote, where);

  // ---------- log and form ----------
  const log = h("ol", { class: "rwc-log", "aria-label": "Questions and answers" });
  const live = h("div", { class: "rwc-sr", "aria-live": "polite", role: "status" });
  const inputId = nextId("q");
  const input = h("textarea", { id: inputId, class: "rwc-input", rows: "2", maxlength: "2000",
    placeholder: "Ask about this code…", "aria-describedby": nextId("hint") });
  const hint = h("p", { id: input.getAttribute("aria-describedby"), class: "rwc-help", text: "Enter to ask, Shift+Enter for a new line." });
  const askBtn = h("button", { type: "submit", class: "rwc-btn rwc-primary" }, "Ask");
  const stopBtn = h("button", { type: "button", class: "rwc-btn", hidden: true, onclick: () => stop() }, "Stop");
  const form = h("form", { class: "rwc-form", onsubmit: (e) => { e.preventDefault(); submit(); } },
    h("label", { for: inputId, class: "rwc-sr", text: "Your question" }), input, hint, h("div", { class: "rwc-row rwc-actions" }, askBtn, stopBtn));
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); }
    else if (e.key === "Escape" && state.busy) { e.preventDefault(); e.stopPropagation?.(); stop(); }   // not the dock's Escape
  });

  const root = h("div", { class: "rwc" }, status, log, live, form);
  slot.replaceChildren(root);

  // ---------- on-device status ----------
  function online() { return !win || !win.navigator || win.navigator.onLine !== false; }
  function renderStatus() {
    const a = state.avail;
    statusText.textContent = state.preparing ? "Downloading the on-device model…"
      : a === "available" ? "On-device answers are ready."
      : a === "downloadable" ? "On-device answers are off. Enable them to keep answers private and working offline."
      : a === "downloading" ? "The on-device model is downloading."
      : "On-device answers aren't available in this browser. Answers come from the cloud.";
    enableBtn.hidden = !(a === "downloadable" || a === "downloading") || state.preparing;
    enableBtn.textContent = a === "downloading" ? "Show download progress" : "Enable on-device answers";
    progress.hidden = !state.preparing;
    offlineNote.hidden = online();
    root.classList.toggle("rwc-private-on", state.privateMode);
  }
  async function refresh() {
    try { state.avail = await deps.ondevice.availability(); } catch { state.avail = "unavailable"; }
    renderStatus();
  }
  async function enable() {
    // A click: Chrome needs user activation for the download (SPEC.md "Verified SDK facts").
    const hadFocus = doc.activeElement === enableBtn;
    state.preparing = true; progress.value = 0; renderStatus();
    if (hadFocus) statusText.focus?.();     // the button hides while downloading; keep keyboard users in place
    try {
      await deps.ondevice.prepare((p) => { progress.value = p; progress.setAttribute("aria-valuetext", `${Math.round(p * 100)}%`); });
      live.textContent = "On-device answers are ready.";
    } catch (e) {
      live.textContent = `The on-device model couldn't be enabled: ${String(e?.message || e).slice(0, 160)}`;
    } finally {
      state.preparing = false;
      await refresh();
    }
  }
  const onDocClick = (e) => { for (const w of [...openTips]) if (!within2(w, e.target)) closeTip(w); };
  const within2 = (outer, el) => { for (let n = el; n; n = n.parentNode) if (n === outer) return true; return false; };
  doc.addEventListener?.("click", onDocClick);
  cleanups.push(() => doc.removeEventListener?.("click", onDocClick));
  const onNet = () => renderStatus();
  win?.addEventListener?.("online", onNet);
  win?.addEventListener?.("offline", onNet);
  cleanups.push(() => { win?.removeEventListener?.("online", onNet); win?.removeEventListener?.("offline", onNet); });

  // ---------- where the reader is ----------
  const unsub = deps.onLocation((loc) => {
    where.textContent = loc?.file ? `Asking about ${loc.file}${loc.visible ? `, lines ${loc.visible.start}-${loc.visible.end}` : ""}`
      : loc?.module ? `Asking about ${loc.module === "(root)" ? "the top level of the repository" : `module ${moduleLabel(loc.module)}`}`
      : "Asking about the whole repository";
  });
  if (typeof unsub === "function") cleanups.push(unsub);

  // ---------- asking ----------
  function stop() { state.ctl?.abort(); }
  /** focusBack: only when focus was in the panel when the question was asked, so it's never stolen. */
  function setBusy(b, focusBack = false) {
    const stopHadFocus = doc.activeElement === stopBtn;
    state.busy = b;
    askBtn.disabled = b; stopBtn.hidden = !b;
    log.setAttribute("aria-busy", b ? "true" : "false");
    if (b) return;
    const now = doc.activeElement;
    const lost = !now || now === doc.body || within(now);      // still in the panel, or dropped to <body>
    if (stopHadFocus || (focusBack && lost)) input.focus?.();
  }
  async function submit() {
    const q = input.value.trim();
    if (!q || state.busy) return null;
    input.value = "";
    return run(q);
  }
  const within = (el) => { for (let n = el; n; n = n.parentNode) if (n === root) return true; return false; };
  async function run(q) {
    if (state.busy) return null;
    const asked = { privateMode: state.privateMode, focusInside: within(doc.activeElement) };
    const askHadFocus = doc.activeElement === askBtn;
    setBusy(true);
    if (askHadFocus) stopBtn.focus?.();
    const ctl = new AbortController();
    state.ctl = ctl;
    const item = h("li", { class: "rwc-turn" });
    const question = h("p", { class: "rwc-q" }, h("span", { class: "rwc-sr", text: "You asked: " }), h("span", { text: q }));
    const answerEl = h("div", { class: "rwc-a", "aria-live": "off" });
    const pending = h("p", { class: "rwc-pending", text: "Thinking…" });
    item.append(question, pending, answerEl);
    log.append(item);
    item.scrollIntoView?.({ block: "end" });
    let result;
    try {
      try {
        result = await deps.ask(q, deps.getLocation(), {
          // Turns asked in private mode never travel with a later non-private question (they'd reach the cloud).
          history: state.history.filter(t => state.privateMode || !t.private).slice(-2).map(({ q: tq, a }) => ({ q: tq, a })),
          privateMode: state.privateMode, signal: ctl.signal,
          onText: (t) => { pending.hidden = !!t; answerEl.textContent = t; },
        });
      } catch (e) {
        result = { answer: "", citations: [], source: null, reason: "", error: { kind: "other", message: String(e?.message || e) } };
      }
      if (!result || typeof result !== "object") result = { error: { kind: "other", message: "No answer came back." }, citations: [] };
      pending.remove();
      try { showResult(item, answerEl, result); }
      catch { answerEl.replaceChildren(h("p", { class: "rwc-error", role: "alert", text: "This answer couldn't be shown." })); }
      if (!result.error && result.answer) {
        state.history.push({ q, a: result.answer, private: asked.privateMode });
        state.history = state.history.slice(-HISTORY_KEEP);
      }
    } finally {
      state.ctl = null;
      setBusy(false, asked.focusInside);
      refresh();
    }
    return result;
  }

  function showResult(item, answerEl, r) {
    if (r.error) {
      answerEl.replaceChildren(h("p", { class: "rwc-error", role: "alert", text: r.error.kind === "aborted" ? "Stopped." : r.error.message || "Something went wrong." }));
      if (r.reason) answerEl.append(badge(null, r.reason));
      return;      // role="alert" announces it; the status region stays quiet
    }
    const answer = typeof r.answer === "string" ? r.answer : "";
    answerEl.replaceChildren(...renderAnswer(doc, answer));
    const meta = h("div", { class: "rwc-meta" }, badge(r.source, r.reason, true));
    answerEl.append(meta);
    if (r.citations?.length) answerEl.append(citations(r.citations));
    live.textContent = `Answered${r.source === "on_device" ? " on this device" : r.source === "in_cloud" ? " in the cloud" : ""}. ${answer.slice(0, 200)}`;
  }
  /**
   * On-device / Cloud, from the SDK's inferenceSource; the reason shows on hover and focus (and on tap),
   * and Escape hides it until focus or the pointer leaves (WCAG 1.4.13).
   */
  function badge(source, reason, answered = false) {
    const tipId = nextId("why");
    const label = source === "on_device" ? "On-device" : source === "in_cloud" ? "Cloud" : answered ? "Not sent" : "Not answered";
    const tip = h("span", { id: tipId, role: "tooltip", class: "rwc-tip", text: reason || "" });
    const wrap = h("span", { class: "rwc-badge-wrap" });
    const btn = h("button", { type: "button", class: `rwc-badge rwc-${source || "none"}`, "aria-describedby": tipId,
      onclick: () => { wrap.classList.remove("rwc-dismissed"); const open = wrap.classList.toggle("rwc-open"); if (open) openTips.add(wrap); else openTips.delete(wrap); },
      onkeydown: (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation?.(); closeTip(wrap); wrap.classList.add("rwc-dismissed"); } },
      onblur: () => { wrap.classList.remove("rwc-dismissed"); closeTip(wrap); } }, label);
    wrap.addEventListener("mouseleave", () => wrap.classList.remove("rwc-dismissed"));
    wrap.append(btn, tip);
    return wrap;
  }
  function citations(list) {
    const ul = h("ul", { class: "rwc-cites", "aria-label": "Sources" });
    for (const c of list) {
      const text = `${c.file}:${c.start_line}-${c.end_line}`;
      if (c.verified && safePath(c.file)) {
        const gh = githubUrl(deps.data, c);
        ul.append(h("li", {},
          h("a", { href: `#file/${encPath(c.file)}`, class: "rwc-cite", title: `Open ${c.file} in the code panel`, text }),
          gh ? h("a", { href: gh, target: "_blank", rel: "noopener noreferrer", class: "rwc-gh",
                        "aria-label": `${text} on GitHub at the walkthrough's commit (opens in a new tab)` }, "GitHub ↗") : null));
      } else {
        const why = nextId("unv");
        ul.append(h("li", { class: "rwc-unverified" },
          h("span", { class: "rwc-cite-text", text }), " ",
          h("span", { class: "rwc-amber", text: "unverified" }),
          h("span", { id: why, class: "rwc-help", text: c.problem ? ` (${c.problem})` : "" })));
      }
    }
    return ul;
  }

  refresh();
  return {
    ask: (q) => run(String(q)),
    /** Shown when the chat can't work (e.g. building the indexes failed); the form is disabled. */
    showProblem(message) {
      const p = h("p", { class: "rwc-error", role: "alert", text: message });
      status.append(p);
      askBtn.disabled = true; input.disabled = true;
    },
    unmount() { stop(); for (const f of cleanups) { try { f(); } catch { /* ignore */ } } slot.replaceChildren(); },
  };
}

/** GitHub at the walkthrough's commit, never a branch; null for private repos or odd data. */
export function githubUrl(data, ref) {
  const ix = data?.index || {};
  if (!SOURCE.test(String(ix.source || "")) || String(ix.source).split("/").some(x => x === "." || x === "..")) return null;
  if (!SHA.test(String(ix.commit || "")) || ix.visibility !== "public" || !safePath(ref?.file)) return null;
  if (!Number.isInteger(ref.start_line) || !Number.isInteger(ref.end_line) || ref.start_line < 1 || ref.end_line < ref.start_line) return null;
  return `https://github.com/${ix.source}/blob/${ix.commit}/${encPath(ref.file)}#L${ref.start_line}${ref.end_line !== ref.start_line ? `-L${ref.end_line}` : ""}`;
}
