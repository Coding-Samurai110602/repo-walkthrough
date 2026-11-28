// Tours: flows across modules and module tours, with the floating stop panel over the map (desktop),
// the side-by-side panel (no 3D), or the bottom sheet (phones). Ported from the Phase 1c viewer.
// Failed stops stay amber and say "not verified"; creator notes are shown apart and never verified.
import { h } from "./dom.js";
import { S, phone, narrow } from "./state.js";
import { refEl, fileHref, mapHref, moduleHref, flowHref, modTourHref, needPart, partStatus } from "./links.js";
import { repoModel, moduleFilesModel, mapMode, modeTools, mapLegend, levelList, use3D, graphLinks, drawMap } from "./map.js";
import { routeOrder } from "./layout.js";
import { codeView } from "./code.js";
import { creatorNote } from "./notes.js";
import { crumbs, sectionHead, empty, viewMissing } from "./views.js";
import { ROOT_MODULE, moduleLabel, tourTitle } from "./labels.js";

export const sheetRoot = () => document.getElementById("sheet-root");

/** A tour, whichever kind: the stops, where each stop sits on the map, and the links.
 *  ctx: { tour, model, nodeOf(stop), href(k), key, also: [files], unit: 'module'|'file', loading } */
export function tourCtx(r) {
  if (r.kind === "flow") {
    const tour = S.data.flows.find(f => f.index === r.tour);
    if (!tour) return { tour: null };
    return { tour, model: repoModel(), nodeOf: st => st.module, href: k => flowHref(r.tour, k), key: "tour:flow:" + r.tour,
             unit: "module", also: null };
  }
  const c = needPart(r.module);
  if (c.state !== "ready") return { loading: c, module: r.module };
  const part = c.data, tour = part.tour;
  if (!tour || !tour.stops.length) return { tour: null, module: r.module };
  const stopFiles = tour.stops.map(x => x.ref && x.ref.file).filter(Boolean);
  const onTour = new Set(stopFiles);
  return { tour, module: r.module, model: moduleFilesModel(r.module, part, stopFiles), nodeOf: st => st.ref && st.ref.file,
           href: k => modTourHref(r.module, k), key: "tour:module:" + r.module, unit: "file",
           also: tour.also ? tour.also.map(p => ({ path: p })) : part.files.filter(f => !onTour.has(f.path)) };
}

function stopNote(ctx, stop, current) {
  if (current) return null;
  const what = ctx.unit === "file" ? "file" : "module";
  const id = ctx.nodeOf(stop);
  return h("p", { class: "note-mod", text: id
    ? `This stop's ${what} (${id}) is not on the map, so the map stays where it was.`
    : `This stop is not tied to a ${what} on the map, so the map stays where it was.` });
}

// panel content: "Stop k of n", title, file, explanation, creator note, code, Previous/Next, stop list
function panelContent(ctx, si, opts) {
  const f = ctx.tour, stop = f.stops[si], n = f.stops.length;
  const failed = stop.check === "failed";
  const go = k => () => { location.hash = ctx.href(k); };
  return [
    opts.noCount ? null : h("p", { class: "stop-count" }, `Stop ${si + 1} of ${n}`, failed ? [" · ", h("span", { class: "tag nv", text: "Not verified" })] : null),
    h("h3", { class: "stop-title", id: "stop-title", text: stop.title }),
    stop.ref ? h("p", { class: "where" }, refEl(stop.ref)) : null,
    stop.ref && stop.symbol ? h("p", { class: "meta" }, "In ", h("a", { href: fileHref(stop.ref.file, stop.symbol), class: "mono", text: stop.symbol }),
      " · ", h("a", { href: fileHref(stop.ref.file), text: "file page" })) : null,
    stopNote(ctx, stop, opts.current),
    failed
      ? h("div", { class: "warn", role: "note" },
          h("strong", { text: "Not verified: the grounding check could not confirm this stop against the code." }),
          h("span", { text: "Read the cited lines yourself rather than relying on the text below." }),
          stop.explanation ? h("p", { class: "claim", text: stop.explanation }) : null,
          stop.technical ? h("p", { class: "tech-claim", text: stop.technical }) : null,
          stop.check_reason ? h("p", { class: "reason" }, h("b", { text: "Why it failed: " }), stop.check_reason) : null)
      : [stop.explanation ? h("p", { class: "explain", text: stop.explanation }) : null,
         stop.technical ? h("p", { class: "tech", text: stop.technical }) : null],
    creatorNote(stop.note),
    stop.ref ? codeView(stop.ref) : null,
    opts.noNav ? null : navRow(ctx, si, go),
    h("p", { class: "kbd-hint", text: "Tip: the ← and → keys move between stops." }),
    h("p", { class: "label", text: "All stops" }),
    h("ol", { class: "stops" }, f.stops.map((x, i) => {
      const cls = [i < si ? "visited" : "", x.check === "failed" ? "failed" : ""].join(" ").trim();
      return h("li", null, h("a", { href: ctx.href(i), id: `stop-link-${i}`, class: cls || null,
                                    "aria-current": i === si ? "step" : null },
        h("span", { class: "num", "aria-hidden": "true", text: x.check === "failed" ? "!" : String(i + 1) }),
        h("span", { class: "st" }, h("span", { class: "vh", text: `Stop ${i + 1}: ` }),
          h("span", { class: "st-title", text: x.title }),
          x.check === "failed" ? [" ", h("span", { class: "tag nv", text: "not verified" })] : null,
          x.note ? [" ", h("span", { class: "tag cn", text: "creator note" })] : null)));
    })),
    ctx.also && ctx.also.length ? h("details", { class: "also" },
      h("summary", { class: "label", style: "display:list-item", text: `Also in this module (${ctx.also.length})` }),
      h("ul", { class: "links" }, ctx.also.map(x => h("li", null, h("a", { href: fileHref(x.path), text: x.path }))))) : null,
  ];
}
function navRow(ctx, si, go, compact) {
  const n = ctx.tour.stops.length;
  const cls = compact ? " sm" : "";
  return h("div", { class: compact ? null : "navrow", style: compact ? "display:flex;gap:6px" : null },
    h("button", { type: "button", class: "btn" + cls, id: "prev-stop", disabled: si === 0, onclick: go(si - 1),
                  "aria-label": compact ? "Previous stop" : null, text: compact ? "←" : "← Previous" }),
    si < n - 1
      ? h("button", { type: "button", class: "btn primary" + cls, id: "next-stop", onclick: go(si + 1),
                      "aria-label": compact ? "Next stop" : null, text: compact ? "→" : "Next →" })
      : h("a", { class: "btn primary" + cls, id: "next-stop", href: ctx.unit === "file" ? moduleHref(ctx.module) : "#tours", text: compact ? "Done" : "Finish tour" }));
}

function bottomSheet(ctx, si, current) {
  const f = ctx.tour, stop = f.stops[si];
  const collapsed = S.sheetCollapsed;
  const go = k => () => { location.hash = ctx.href(k); };
  const sheet = h("div", { class: "sheet", role: "region", "aria-label": "Tour stop" });
  const grip = h("button", { type: "button", class: "sheet-grip", id: "sheet-toggle", "aria-expanded": String(!collapsed),
                             "aria-controls": "sheet-body",
                             title: collapsed ? "Show the stop (or drag up)" : "Hide the stop (or drag down)" },
    h("span", { class: "sg-count" }, `Stop ${si + 1} of ${f.stops.length}`,
      stop.check === "failed" ? [" · ", h("span", { class: "tag nv", text: "Not verified" })] : null,
      h("span", { class: "vh", text: collapsed ? " (collapsed, press to expand)" : " (press to collapse)" })),
    collapsed ? h("span", { class: "sg-title", text: stop.title }) : null);
  const setCollapsed = c => { S.sheetCollapsed = c; S.render(); };
  let drag = null, dragged = false;
  grip.addEventListener("pointerdown", e => { drag = { y: e.clientY, id: e.pointerId }; dragged = false; });
  grip.addEventListener("pointermove", e => {
    if (!drag || e.pointerId !== drag.id) return;
    const dy = e.clientY - drag.y;
    if (Math.abs(dy) > 6) {
      dragged = true;
      try { grip.setPointerCapture(drag.id); } catch { /* ignore */ }
      sheet.classList.add("dragging");
      sheet.style.transform = `translateY(${Math.max(collapsed ? -40 : 0, dy)}px)`;
    }
  });
  const endDrag = e => {
    if (!drag) return;
    const dy = e.clientY - drag.y;
    drag = null;
    sheet.style.transform = ""; sheet.classList.remove("dragging");
    if (dragged && Math.abs(dy) > 30) setCollapsed(dy > 0);
  };
  grip.addEventListener("pointerup", endDrag);
  grip.addEventListener("pointercancel", endDrag);
  grip.addEventListener("click", () => { if (dragged) { dragged = false; return; } setCollapsed(!collapsed); });
  sheet.append(h("div", { class: "sheet-bar" }, grip, collapsed ? navRow(ctx, si, go, true) : null));
  if (!collapsed) sheet.append(h("div", { class: "sheet-body", id: "sheet-body", "aria-live": "polite" },
    panelContent(ctx, si, { current, noCount: true })));
  return sheet;
}

/** Returns {el, what} where `what` feeds the ReaderLocation. */
export function viewTourRoute(r) {
  const ctx = tourCtx(r);
  if (ctx.loading) return { el: h("section", null, crumbs([{ label: "Tours", href: "#tours", sec: true }, { label: moduleLabel(r.module), sec: r.module === ROOT_MODULE }]),
    sectionHead(tourTitle(null, r.module)), partStatus(ctx.loading, r.module)) };
  if (!ctx.tour) return { el: viewMissing({ what: "tour", module: r.module, back: r.module ? moduleHref(r.module) : "#tours" }) };
  const si = Math.max(0, Math.min(r.stop, ctx.tour.stops.length - 1));
  const stop = ctx.tour.stops[si];
  return {
    el: viewTour(ctx, si),
    what: { tour: { title: ctx.tour.title, of: ctx.tour.stops.length },
            stopModule: stop.module || (r.kind === "module" ? r.module : null),
            stopFile: stop.ref ? stop.ref.file : null, stopSymbol: stop.symbol || null },
  };
}

function viewTour(ctx, si) {
  const f = ctx.tour, stop = f.stops[si], n = f.stops.length;
  const model = ctx.model;
  const inGraph = new Set(model.nodes.map(x => x.id));
  const on = st => { const id = ctx.nodeOf(st); return id && inGraph.has(id) ? id : null; };
  const routeNodes = new Set(f.stops.map(on).filter(Boolean));
  const byId = new Map(model.nodes.map(x => [x.id, x]));
  const ids = model.nodes.filter(x => ctx.unit === "file" || S.showAllMap || !x.empty || routeNodes.has(x.id)).map(x => x.id);
  const visited = new Set(f.stops.slice(0, si).map(on).filter(Boolean));
  const current = on(stop);
  if (current) visited.delete(current);
  const failed = stop.check === "failed";
  // route hops between consecutive stops' nodes; hop i (stop i -> i+1) is "done" once we reach stop i+1
  const pairs = [], route = [];
  for (let i = 0; i + 1 < n; i++) {
    const a = on(f.stops[i]), b = on(f.stops[i + 1]);
    if (a && b && a !== b) { pairs.push([a, b, i]); route.push([a, b, i + 1 <= si]); }
  }
  const mm = ids.length ? mapMode(ids.length) : { mode: "2d" };
  const onPhone = phone.matches;
  const head = [
    crumbs(ctx.unit === "file"
      ? [{ label: "Map", href: "#map", sec: true }, { label: moduleLabel(ctx.module), href: mapHref(ctx.module), sec: ctx.module === ROOT_MODULE }, { label: "Tour", sec: true }]
      : [{ label: "Tours", href: "#tours", sec: true }, { label: f.title, sec: true }]),
    h("h2", { text: ctx.unit === "file" ? tourTitle(f.title, ctx.module) : f.title }),
    f.summary ? h("p", { style: "max-width:72ch", text: f.summary }) : null,
    ctx.model.trimmed ? h("p", { class: "stat", text: `The map shows the tour's files and their neighbours (${model.nodes.length} of ${model.nodes.length + ctx.model.trimmed} files).` }) : null,
  ];
  const tools = h("div", { class: "map-tools", style: "margin:12px 0 0" }, modeTools(mm));
  const dotWord = ctx.unit === "file" ? "file" : "module";
  const legend = mapLegend(true, !(mm.mode === "graph" && !onPhone), { dot: dotWord });
  const list = levelList(model, ids, { title: ctx.unit === "file" ? "Files and imports as a list" : "Modules and imports as a list", module: ctx.module });

  if (mm.mode === "graph" && !onPhone) {
    // the stops' nodes in stop order: the graph lays them out along an arc so the route has no loops
    const path = routeOrder(f.stops.map(on));
    const ctl = use3D({ key: ctx.key + ":" + S.showAllMap, kind: "tour", depth: mm.depth, model, ids, path,
      links: graphLinks(model, ids, pairs), bg: "#0F1417",
      onNode: id => {
        const k = f.stops.findIndex(x => on(x) === id);
        if (k >= 0) location.hash = ctx.href(k);
        else if (byId.get(id) && byId.get(id).href && ctx.unit === "file") location.hash = byId.get(id).href;
      } });
    ctl.setState({ stop: si, current, visited, failed });
    const panel = h("div", { class: "float-panel", "aria-live": "polite", role: "region", "aria-label": "Tour stop" },
      panelContent(ctx, si, { current }));
    return h("section", null, head,
      h("div", { class: "stage tour-stage" }, ctl.el, panel),
      tools, legend, list);
  }

  const mapBox = h("div", { class: "tour-map" },
    h("div", { class: "map-wrap" + (ids.length > 40 ? " map-scroll" : "") },
      ids.length ? drawMap({ model, ids, maxCols: narrow.matches ? 2 : 3, current, failed, visited, route, linked: true,
                             label: `Map of the tour. Current stop is in ${current || "no " + dotWord + " on the map"}.` })
                 : empty("No map for this tour."),
      legend),
    tools);
  if (onPhone) {
    sheetRoot().replaceChildren(bottomSheet(ctx, si, current));
    document.body.classList.add("has-sheet");
    if (S.sheetCollapsed) document.body.classList.add("sheet-collapsed");
    return h("section", null, head, mapBox, list);
  }
  const panel = h("div", { class: "panel", "aria-live": "polite" }, panelContent(ctx, si, { current }));
  return h("section", null, head, h("div", { class: "tour-grid" }, mapBox, panel), list);
}
