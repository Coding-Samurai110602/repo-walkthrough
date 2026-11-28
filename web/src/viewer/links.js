// Links: in-page hash routes, and GitHub at the walkthrough's commit (never a branch). Lazy parts.
import { h, encPath, str } from "./dom.js";
import { S } from "./state.js";
import { safePath } from "../data/load.js";
import { normalisePart } from "./normalise.js";
import { moduleLabel } from "./labels.js";

export { safePath };

export function blobUrl(ref) {
  if (!S.links || !ref || !safePath(ref.file)) return null;
  let u = "https://github.com/" + S.source + "/blob/" + S.commit + "/" + encPath(ref.file);
  if (ref.start) u += "#L" + ref.start + (ref.end && ref.end !== ref.start ? "-L" + ref.end : "");
  return u;
}
export function refText(ref) {
  if (!ref.start) return ref.file;
  return ref.file + ":" + ref.start + (ref.end !== ref.start ? "–" + ref.end : "");
}
/** "View on GitHub": a real link styled as a button, at the walkthrough's commit. */
export function ghButton(ref, small) {
  const url = blobUrl(ref);
  if (!url) return null;
  return h("a", { class: "btn" + (small ? " sm" : ""), href: url, target: "_blank", rel: "noopener noreferrer",
                  "aria-label": "View " + refText(ref) + " on GitHub (commit " + S.commit.slice(0, 7) + ", opens in a new tab)" },
    "View on GitHub", h("span", { class: "ext", "aria-hidden": "true", text: "↗" }));
}
export function refEl(ref) {
  if (!ref) return null;
  return h("span", { class: "ref" }, h("span", { class: "loc", text: refText(ref) }), ghButton(ref, true));
}

export const mapHref = (m, folder) => "#map/" + encPath(m) + (folder != null ? "/" + encPath(folder) : "");
export const fileHref = (p, key) => "#file/" + encPath(p) + (key ? "/" + encodeURIComponent(key) : "");
export const fileRangeHref = (p, start, end) => "#file/" + encPath(p) + ":" + start + "-" + end;
export const moduleHref = m => "#module/" + encPath(m);
export const flowHref = (i, k) => "#tour/flow/" + i + "/" + k;
export const modTourHref = (m, k) => "#tour/module/" + encPath(m) + "/" + k;

/**
 * Lazy part loading: a part is asked for (WalkthroughData.part) the first time a view needs its module,
 * never before, and never all at once for the map. Returns {state: loading|ready|error|missing, data?}.
 */
export function needPart(m) {
  S.need.add(m);
  const c = S.partCache.get(m);
  if (c) return c;
  if (!S.data.parts.some(p => p.module === m)) return { state: "missing" };
  const rec = { state: "loading" };
  S.partCache.set(m, rec);
  Promise.resolve().then(() => S.wt.part(m)).then(j => {
    if (!j || typeof j !== "object" || str(j.module) !== m) throw new Error("part for another module");
    rec.data = normalisePart(j, S.owner);
    rec.state = "ready";
  }).catch(err => {
    console.warn("part load failed", m, err);
    rec.state = "error";
    rec.offline = !!(err && err.kind === "offline");
  }).then(() => { if (S.need.has(m)) S.render(); });
  return rec;
}
export function partStatus(c, m) {
  const name = moduleLabel(m);   // display only; the cache stays keyed by the module id
  if (c.state === "loading") return h("p", { class: "code-status", role: "status", text: "Loading the notes for " + name + "…" });
  return h("div", { class: "quiet", role: "note" },
    h("p", { text: c.state === "missing" ? "This walkthrough has no notes for " + name + "."
      : c.offline ? "The notes for " + name + " aren't in the offline copy. Reconnect to read them."
      : "The notes for " + name + " could not be loaded. Check the connection and try again." }),
    c.state === "error" ? h("button", { type: "button", class: "btn sm", onclick: () => { S.partCache.delete(m); S.render(); }, text: "Try again" }) : null);
}
