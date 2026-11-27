// Studio progress UI: the rings, grouped item lists and capped log ported from
// app/static/index.html (SPEC.md "Studio (creator)" step 5, Phase 1c event contract).
// Every string (paths, module ids, model text, error messages) goes in with textContent only.
// Rendering is batched to one animation frame, so a burst of events costs one layout.

export const PHASES = ["fetch", "scan", "plan", "files", "folders", "modules", "module_tours", "flows", "assemble"];
const LABEL = { module_tours: "module tours" };
const ITEM_PHASES = new Set(["files", "folders", "modules", "module_tours"]);
const LOG_CAP = 1000;       // as Phase 1 (app/static/index.html LOG_CAP)
const ROWS_CAP = 100;       // rows shown per group, newest first
const SVG = "http://www.w3.org/2000/svg";
const R = 36, C = 2 * Math.PI * R;

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = String(text);
  return e;
}

function clock(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/**
 * @param {{rings: HTMLElement, groups: HTMLElement, log: HTMLElement, stats: HTMLElement, count: HTMLElement}} dom
 */
export function createProgress(dom) {
  let state, dirty = new Set(), dirtyGroups = new Set(), pendingLog = [], frame = 0;

  function reset() {
    state = { phases: {}, groups: new Map(), calls: 0, tokens: 0, bySource: {}, logLines: 0 };
    dom.rings.textContent = "";
    dom.groups.textContent = "";
    dom.log.textContent = "";
    pendingLog = [];
    for (const p of PHASES) ensureRing(p);
    schedule();
  }

  function ensureRing(p) {
    if (state.phases[p]) return state.phases[p];
    const ph = { status: "waiting", detail: "", done: 0, total: null, bad: 0 };
    const li = el("li", "ring");
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 84 84");
    svg.setAttribute("aria-hidden", "true");
    const track = document.createElementNS(SVG, "circle");
    const bar = document.createElementNS(SVG, "circle");
    for (const c of [track, bar]) { c.setAttribute("cx", "42"); c.setAttribute("cy", "42"); c.setAttribute("r", String(R)); }
    track.setAttribute("class", "track");
    bar.setAttribute("class", "bar");
    bar.style.strokeDasharray = `${C} ${C}`;
    bar.style.strokeDashoffset = String(C);
    const center = document.createElementNS(SVG, "text");
    center.setAttribute("x", "42"); center.setAttribute("y", "46"); center.setAttribute("text-anchor", "middle");
    center.setAttribute("class", "center");
    svg.append(track, bar, center);
    const name = el("span", "name", LABEL[p] || p);
    const sub = el("span", "sub", "waiting");
    li.append(svg, name, sub);
    dom.rings.append(li);
    Object.assign(ph, { li, bar, center, sub });
    state.phases[p] = ph;
    dirty.add(p);
    return ph;
  }

  function drawRing(p) {
    const ph = state.phases[p];
    let frac = 0, mid = "", label = ph.status, spin = false;
    const total = ph.total;
    if (ITEM_PHASES.has(p) && total != null) {
      const all = Math.max(total, ph.done);
      frac = all > 0 ? Math.min(ph.done / all, 1) : (ph.status === "done" ? 1 : 0);
      if (ph.status === "done") frac = 1;
      mid = `${ph.done}/${all}`;
      label = ph.status === "waiting" ? `waiting · ${all} planned`
        : `${ph.status === "started" ? "running" : ph.status}: ${ph.done} of ${all}`;
      if (ph.bad) label += ` · ${ph.bad} not ok`;
    } else if (ph.status === "started") {
      frac = total ? Math.min(ph.done / total, 1) : 0.25; spin = !total; mid = total ? `${Math.round(frac * 100)}%` : "…"; label = "running";
    } else if (ph.status === "done") { frac = 1; mid = "✓"; }
    else if (ph.status === "skipped") { frac = 1; mid = "–"; }
    else if (ph.status === "paused") { frac = total ? Math.min(ph.done / Math.max(total, 1), 1) : 0; mid = "II"; }
    else if (ph.status === "failed") { frac = 1; mid = "!"; }
    if (ph.detail) label += ` · ${ph.detail}`;
    ph.bar.style.strokeDashoffset = String(C * (1 - frac));
    ph.center.textContent = mid;
    ph.sub.textContent = label;
    ph.li.className = "ring" + (spin ? " spin" : "") + (ph.status === "failed" || ph.status === "paused" ? " failed" : "")
      + (ph.status === "skipped" ? " skipped" : "");
    ph.li.setAttribute("aria-label", `${LABEL[p] || p}: ${label}`);
  }

  /** Update a phase ring. status: waiting|started|done|skipped|paused|failed. */
  function phase(p, status, { done, total, detail, bad } = {}) {
    const ph = ensureRing(p);
    if (status) ph.status = status;
    if (done != null) ph.done = done;
    if (total != null) ph.total = total;
    if (detail !== undefined) ph.detail = detail || "";
    if (bad != null) ph.bad = bad;
    dirty.add(p);
    schedule();
  }

  function group(p) {
    let g = state.groups.get(p);
    if (g) return g;
    const det = el("details", "grp");
    const sum = el("summary");
    const gname = el("span", "gname", LABEL[p] || p);
    const gcount = el("span", "gcount", "0");
    const gsum = el("span", "gsum", "");
    sum.append(gname, gcount, gsum);
    const rows = el("ul", "rows");
    det.append(sum, rows);
    dom.groups.append(det);
    g = { det, gcount, gsum, rows, items: [], ok: 0, bad: 0 };
    state.groups.set(p, g);
    return g;
  }

  /** One finished (or failed) item in a phase's group. */
  function item(p, id, status = "done", note = "") {
    const g = group(p);
    g.items.push({ id, status, note });
    if (status === "done") g.ok++; else g.bad++;
    dirtyGroups.add(p);
    schedule();
  }

  function drawGroup(p) {
    const g = state.groups.get(p);
    g.gcount.textContent = String(g.items.length);
    g.gsum.textContent = g.bad ? `${g.ok} done · ${g.bad} not ok` : `${g.ok} done`;
    g.det.classList.toggle("has-bad", g.bad > 0);
    g.rows.textContent = "";
    const shown = g.items.slice(-ROWS_CAP).reverse();
    for (const it of shown) {
      const li = el("li", "row");
      li.append(el("span", "id", it.id), el("span", "st " + (it.status === "done" ? "ok" : "bad"), it.status));
      if (it.note) li.append(el("span", "note", it.note));
      g.rows.append(li);
    }
    if (g.items.length > ROWS_CAP) g.rows.append(el("li", "row more", `${g.items.length - ROWS_CAP} older items not shown`));
  }

  /**
   * One log line. kind: phase|item|model_call|log|warn. `source` (on_device|in_cloud) is shown as
   * a label on every model_call line (SPEC.md "Studio (creator)" step 5).
   */
  function log(kind, text, { source = null, warn = false } = {}) {
    pendingLog.push({ t: clock(), kind, text: String(text), source, warn: warn || kind === "warn" });
    schedule();
  }

  /** Count a model call for the stats line. */
  function call({ source, tokens }) {
    state.calls++;
    state.tokens += tokens || 0;
    state.bySource[source] = (state.bySource[source] || 0) + 1;
    schedule();
  }

  function drawLog() {
    if (!pendingLog.length) return;
    const atBottom = dom.log.scrollHeight - dom.log.scrollTop - dom.log.clientHeight < 40;
    const frag = document.createDocumentFragment();
    for (const l of pendingLog) {
      const d = el("div", "ln " + l.kind + (l.warn ? " warn" : ""));
      d.append(el("span", "ts", l.t + " "), el("span", "k", l.kind === "model_call" ? "model" : l.kind));
      if (l.source) d.append(el("span", "src", l.source));
      d.append(document.createTextNode(" " + l.text));
      frag.append(d);
    }
    dom.log.append(frag);
    state.logLines += pendingLog.length;
    pendingLog = [];
    while (dom.log.childElementCount > LOG_CAP) dom.log.firstElementChild.remove();
    dom.count.textContent = state.logLines > LOG_CAP ? `showing the newest ${LOG_CAP} of ${state.logLines} lines` : "";
    if (atBottom) dom.log.scrollTop = dom.log.scrollHeight;
  }

  function schedule() {
    if (frame) return;
    const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (f) => setTimeout(f, 16);
    frame = raf(flush);
  }

  function flush() {
    frame = 0;
    for (const p of dirty) drawRing(p);
    dirty = new Set();
    for (const p of dirtyGroups) drawGroup(p);
    dirtyGroups = new Set();
    drawLog();
    const src = Object.entries(state.bySource).map(([k, v]) => `${v} ${k}`).join(", ");
    dom.stats.textContent = `${state.calls.toLocaleString()} model calls${src ? ` (${src})` : ""} · ${state.tokens.toLocaleString()} tokens`;
  }

  /** Items finished so far in the item phases, and the planned total (for the pause notice). */
  function counts() {
    let done = 0, total = 0;
    for (const p of ITEM_PHASES) {
      const ph = state.phases[p];
      if (!ph) continue;
      done += ph.done;
      total += Math.max(ph.total || 0, ph.done);
    }
    return { done, total };
  }

  /** Clear the item groups (a Resume lists its items again, from the cache). */
  function resetGroups() { state.groups = new Map(); dirtyGroups = new Set(); dom.groups.textContent = ""; }

  reset();
  return { reset, resetGroups, phase, item, log, call, counts, phaseState: (p) => state.phases[p]?.status };
}
