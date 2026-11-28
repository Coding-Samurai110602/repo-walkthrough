// Hash routes (SPEC.md "Viewer v2") and the ReaderLocation each route publishes (SPEC.md "Interfaces
// (A3)" §3). Pure: no DOM, so Node tests can check both.
//   #overview #folders #map #modules #tours #glossary #first-steps
//   #map/<module>[/<folder>]  #module/<id>  #file/<path>[/<symbol>]
//   #tour/flow/<i>/<k>  #tour/module/<id>/<k>          (k is 0-based in the hash, 1-based in the location)

export const SECTIONS = [
  ["overview", "Overview"], ["folders", "Folders"], ["map", "Map"], ["modules", "Modules"],
  ["tours", "Tours"], ["glossary", "Glossary"], ["first-steps", "First steps"],
];

/** "/w/<id>" (or "/w/<id>/") -> id, else "". Only the characters a link id can have. */
export function linkIdFromPath(pathname) {
  const m = /^\/w\/([A-Za-z0-9_-]{1,64})\/?$/.exec(String(pathname || ""));
  return m ? m[1] : "";
}

/**
 * Whether to load the dev sample instead of Firestore. Only ever true in a dev build: in production
 * neither the id "sample" nor ?fake=data reaches the fakes (and the caller's import.meta.env.DEV
 * guard lets Vite drop the fake import from the bundle entirely).
 * `requested` is the set from the one fakes switch, src/fakes/use.js fakesRequested() (Issue 24, item 1).
 */
export function wantsFake({ dev, id, requested }) {
  if (dev !== true) return false;
  return id === "sample" || !!requested?.has?.("data");
}

/**
 * @param {string} hash  location.hash
 * @param {{moduleIds: string[], flows: {stops: unknown[]}[], hasModule: (id: string) => boolean}} c
 */
export function parseRoute(hash, c) {
  const sg = String(hash || "").replace(/^#/, "").split("/").map(x => { try { return decodeURIComponent(x); } catch { return null; } });
  if (sg.some(x => x == null)) return { sec: "overview", nav: "overview" };
  const head = sg[0], rest = sg.slice(1);
  const flows = c.flows;
  // i is the flow's index in index.flows (flow.index), not its position in the filtered list
  const flowRoute = (i, k) => {
    if (!flows.length) return { sec: "tours", nav: "tours" };
    const f = flows.find((x, pos) => (x.index ?? pos) === i);
    if (!f) return { sec: "missing", nav: "tours", what: "tour" };
    return { sec: "tour", nav: "tours", kind: "flow", tour: i, stop: Math.max(0, Math.min(k, f.stops.length - 1)) };
  };
  if (head === "tour") {
    if (rest[0] === "flow" && /^\d+$/.test(rest[1] || "")) return flowRoute(+rest[1], /^\d+$/.test(rest[2] || "") ? +rest[2] : 0);
    if (/^\d+$/.test(rest[0] || "")) return flowRoute(+rest[0], /^\d+$/.test(rest[1] || "") ? +rest[1] : 0);
    if (rest[0] === "module" && rest.length >= 2) {
      const last = rest[rest.length - 1], hasK = /^\d+$/.test(last) && rest.length >= 3;
      const id = rest.slice(1, hasK ? -1 : undefined).join("/");
      if (c.hasModule(id)) return { sec: "tour", nav: "tours", kind: "module", module: id, stop: hasK ? +last : 0 };
    }
    return { sec: "missing", nav: "tours", what: "tour" };
  }
  if (head === "map" && rest.length && rest.join("") !== "") {
    const full = rest.join("/");
    const m = c.moduleIds.find(id => full === id || full.startsWith(id + "/"));
    if (!m) return { sec: "missing", nav: "map", what: "module" };
    return { sec: "level", nav: "map", module: m, folder: full === m ? null : full.slice(m.length + 1) };
  }
  if (head === "module") {
    const id = rest.join("/");
    return c.hasModule(id) ? { sec: "module", nav: "modules", module: id } : { sec: "missing", nav: "modules", what: "module" };
  }
  if (head === "file" && rest.length) {
    const last = rest[rest.length - 1];
    const lm = /^(.+):(\d{1,7})-(\d{1,7})$/.exec(last);
    if (lm) {
      const segs = rest.slice(0, -1).concat(lm[1]);
      const a = +lm[2], b = +lm[3];
      const start = Math.max(1, Math.min(a, b)), end = Math.max(1, Math.max(a, b));
      return { sec: "file", nav: "map", segs, lines: { start, end } };
    }
    return { sec: "file", nav: "map", segs: rest };
  }
  const sec = SECTIONS.some(x => x[0] === head) && sg.length === 1 ? head : "overview";
  return { sec, nav: sec };
}

/**
 * The ReaderLocation for a route. `what` holds what the view resolved: {file, symbol, folder,
 * tour: {kind, module, flow, title, of}, stopModule, stopFile, stopSymbol}. `visible` is set separately
 * by the code panel as the reader scrolls.
 */
export function locationFor(r, base, what = {}) {
  const loc = { walkthrough: base.walkthrough, repo: base.repo, commit: base.commit,
                view: "map", module: null, folder: null, file: null, symbol: null, tour: null };
  if (r.sec === "level") {
    loc.module = r.module;
    if (r.folder != null) { loc.view = "folder"; loc.folder = r.folder; } else loc.view = "module";
  } else if (r.sec === "module") {
    loc.view = "module"; loc.module = r.module;
  } else if (r.sec === "file") {
    loc.view = "file"; loc.module = what.module || null; loc.file = what.file || null; loc.symbol = what.symbol || null;
    loc.folder = what.folder || null;
  } else if (r.sec === "tour" && what.tour) {
    loc.view = "tour";
    loc.module = what.stopModule || (r.kind === "module" ? r.module : null);
    loc.file = what.stopFile || null;
    loc.symbol = what.stopSymbol || null;
    loc.tour = { kind: r.kind, module: r.kind === "module" ? r.module : null, flow: r.kind === "flow" ? r.tour : null,
                 title: String(what.tour.title || ""), stop: r.stop + 1, of: what.tour.of };
  }
  return loc;
}
