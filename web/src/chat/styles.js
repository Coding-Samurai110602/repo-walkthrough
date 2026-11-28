// web/src/chat/styles.js — the chat panel's styles, injected once as a <style> element (so the module
// also loads in Node tests, where a CSS import would fail). Colours come from the design tokens in
// web/src/styles/tokens.css; every text colour here meets WCAG AA (4.5:1) on --surface #161D21:
//   --text #E6EAE8 14.0:1 · --body #C9D1CD 11.0:1 · --muted #8E9A95 5.9:1 · --accent #5B8CFF 5.4:1
//   code: --text on --raised and on --page #0F1417 (16.4:1)
//   --warn #E5A04B 7.7:1 · device teal #5FD0A8 9.0:1 (all still >= 4.8:1 on --raised); white on --accent-fill 4.95:1
// Phone width: nothing has a fixed width; long paths wrap.
const CSS = `
.rwc { display: flex; flex-direction: column; gap: 12px; min-width: 0; color: var(--body, #C9D1CD); font-size: .95rem; }
.rwc-sr { position: absolute !important; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); clip-path: inset(50%); white-space: nowrap; }
.rwc-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
.rwc-status { display: grid; gap: 8px; padding-bottom: 10px; border-bottom: 1px solid var(--border, #2A353B); }
.rwc-status-text, .rwc-help, .rwc-where { color: var(--muted, #8E9A95); font-size: .86rem; margin: 0; }
.rwc-where { overflow-wrap: anywhere; }
.rwc-progress { width: 100%; height: 8px; accent-color: var(--accent, #5B8CFF); }
.rwc-private { display: inline-flex; align-items: center; gap: 8px; color: var(--text, #E6EAE8); font-weight: 600; cursor: pointer; min-height: 32px; }
.rwc-switch { width: 18px; height: 18px; accent-color: #5FD0A8; margin: 0; }
.rwc-private-on .rwc-private { color: #5FD0A8; }
.rwc-offline { margin: 0; padding: 8px 10px; border-radius: 10px; border: 1px solid var(--warn, #E5A04B); color: var(--warn, #E5A04B); font-size: .86rem; }
.rwc-btn { font: inherit; font-size: .88rem; min-height: 36px; padding: 6px 14px; border-radius: 10px; cursor: pointer;
  background: var(--raised, #1D262B); color: var(--text, #E6EAE8); border: 1px solid var(--muted, #8E9A95); }
.rwc-btn:hover { background: #26323A; }
.rwc-btn[disabled] { opacity: .5; cursor: default; }
.rwc-primary { background: var(--accent-fill, #3A6AD9); border-color: var(--accent-fill, #3A6AD9); color: var(--on-accent, #fff); }
.rwc-primary:hover { background: #2F5BC4; }
.rwc-btn:focus-visible, .rwc-badge:focus-visible, .rwc a:focus-visible, .rwc-input:focus-visible, .rwc-switch:focus-visible, .rwc-pre:focus-visible {
  outline: 2px solid var(--accent, #5B8CFF); outline-offset: 2px; }
.rwc-log { list-style: none; margin: 0; padding: 0; display: grid; gap: 16px; }
.rwc-turn { display: grid; gap: 6px; min-width: 0; }
.rwc-q { margin: 0; justify-self: end; max-width: 92%; padding: 8px 12px; border-radius: 12px 12px 4px 12px;
  background: var(--raised, #1D262B); color: var(--text, #E6EAE8); overflow-wrap: anywhere; white-space: pre-wrap; }
.rwc-a { min-width: 0; overflow-wrap: anywhere; white-space: pre-wrap; }
.rwc-p { margin: 0 0 8px; white-space: pre-wrap; }
.rwc-list { margin: 0 0 8px; padding-left: 1.4em; display: grid; gap: 4px; white-space: normal; }
.rwc-list li { overflow-wrap: anywhere; }
.rwc-code { font-family: "JetBrains Mono", ui-monospace, Menlo, monospace; font-size: .85em; padding: 1px 5px; border-radius: 5px;
  background: var(--raised, #1D262B); color: var(--text, #E6EAE8); overflow-wrap: anywhere; }
.rwc-pre { margin: 0 0 8px; padding: 8px 10px; border-radius: 8px; max-width: 100%; overflow-x: auto; white-space: pre;
  background: var(--page, #0F1417); color: var(--text, #E6EAE8); border: 1px solid var(--border, #2A353B);
  font-family: "JetBrains Mono", ui-monospace, Menlo, monospace; font-size: .82rem; line-height: 1.45; }
.rwc-pre code { font: inherit; }
.rwc-pending { margin: 0; color: var(--muted, #8E9A95); font-style: italic; }
.rwc-error { margin: 0 0 6px; color: var(--warn, #E5A04B); }
.rwc-meta { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-top: 4px; }
.rwc-badge-wrap { position: relative; display: inline-flex; }
.rwc-badge { font: inherit; font-size: .78rem; font-weight: 600; line-height: 1; padding: 6px 10px; min-height: 28px; border-radius: 999px;
  cursor: help; background: transparent; border: 1px solid currentColor; }
.rwc-on_device { color: #5FD0A8; }
.rwc-in_cloud { color: var(--accent, #5B8CFF); }
.rwc-none { color: var(--muted, #8E9A95); }
.rwc-tip { display: none; position: absolute; z-index: 5; left: 0; top: calc(100% + 6px); width: max-content; max-width: min(320px, 80vw);
  padding: 8px 10px; border-radius: 8px; background: var(--page, #0F1417); color: var(--text, #E6EAE8); border: 1px solid var(--border, #2A353B);
  font-size: .82rem; font-weight: 400; white-space: normal; box-shadow: 0 6px 20px rgba(0,0,0,.4); }
.rwc-badge-wrap:hover .rwc-tip, .rwc-badge-wrap:focus-within .rwc-tip, .rwc-badge-wrap.rwc-open .rwc-tip { display: block; }
.rwc-badge-wrap.rwc-dismissed .rwc-tip { display: none; }
.rwc-status-text:focus { outline: none; }
.rwc-cites { list-style: none; margin: 8px 0 0; padding: 0; display: grid; gap: 4px; font-size: .86rem; }
.rwc-cites li { overflow-wrap: anywhere; }
.rwc-cite, .rwc-cite-text { font-family: "JetBrains Mono", ui-monospace, Menlo, monospace; font-size: .82rem; }
.rwc-cite { color: var(--accent, #5B8CFF); }
.rwc-gh { margin-left: 8px; color: var(--accent, #5B8CFF); font-size: .8rem; }
.rwc-cite-text { color: var(--body, #C9D1CD); }
.rwc-amber { color: var(--warn, #E5A04B); font-weight: 600; font-size: .8rem; border: 1px solid var(--warn, #E5A04B); border-radius: 6px; padding: 1px 6px; }
.rwc-form { display: grid; gap: 6px; position: sticky; bottom: 0; padding-top: 8px; background: var(--surface, #161D21); }
.rwc-input { width: 100%; resize: vertical; min-height: 44px; font: inherit; padding: 8px 10px; border-radius: 10px;
  background: var(--raised, #1D262B); color: var(--text, #E6EAE8); border: 1px solid var(--muted, #8E9A95); }
.rwc-input::placeholder { color: var(--muted, #8E9A95); }
.rwc-actions { justify-content: flex-end; }
@media (prefers-reduced-motion: reduce) { .rwc * { scroll-behavior: auto !important; } }
`;

/** Adds the panel's <style> once per document. */
export function injectStyles(doc) {
  if (!doc || typeof doc.getElementById !== "function" || doc.getElementById("rwc-styles")) return;
  const el = doc.createElement("style");
  el.id = "rwc-styles";
  el.textContent = CSS;
  (doc.head || doc.documentElement || doc.body)?.append?.(el);
}
export { CSS };
