// DOM helpers for the viewer (ported from viewer/index.html, Phase 1c).
// Everything model-written or repo-derived goes in as text nodes or attributes, never as HTML:
// there is no innerHTML anywhere in web/src/viewer/.

export const SVGNS = "http://www.w3.org/2000/svg";

function setAttrs(el, attrs) {
  if (!attrs) return;
  for (const k of Object.keys(attrs)) {
    const v = attrs[k];
    if (v == null || v === false) continue;
    if (k === "text") el.textContent = String(v);
    else if (k.slice(0, 2) === "on" && typeof v === "function") el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
}
function add(el, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k == null || k === false) continue;
    el.appendChild(typeof k === "object" ? k : document.createTextNode(String(k)));
  }
  return el;
}
/** An HTML element: h("p", {class: "x", text: "…"}, ...children). Strings become text nodes. */
export function h(tag, attrs, ...kids) { const el = document.createElement(tag); setAttrs(el, attrs); return add(el, kids); }
/** An SVG element, same calling convention. */
export function s(tag, attrs, ...kids) { const el = document.createElementNS(SVGNS, tag); setAttrs(el, attrs); return add(el, kids); }

export const arr = x => (Array.isArray(x) ? x : []);
export const str = x => (typeof x === "string" ? x : x == null ? "" : String(x));
export function int(x) { const n = parseInt(x, 10); return Number.isFinite(n) && n > 0 ? n : 0; }
export const plural = (n, w) => n + " " + w + (n === 1 ? "" : "s");
export const dirname = p => (p.lastIndexOf("/") >= 0 ? p.slice(0, p.lastIndexOf("/")) : "");
export const basename = p => p.slice(p.lastIndexOf("/") + 1);
export const encPath = p => p.split("/").map(encodeURIComponent).join("/");
