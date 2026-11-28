// Shared viewer state (ported from the Phase 1c viewer's `S`). One walkthrough per page.

export const MAX_NODES = 150;   // SPEC.md "Viewer v2": a level shows at most 150 nodes, then 2D boxes and the list
export const MAX_STUBS = 16;    // cross-module stubs drawn per level; the rest are in the list

// Map colours: one palette for the graph (Flat and 3D) and the 2D boxes (Issue 39). Contrast measured
// with colour.js against --surface #161D21 / --page #0F1417 (test/viewer/colour.test.js checks them):
//   node #B4C0BB 9.6:1 (dots, box outlines); link #5CC2B4 8.1:1 (import arrowheads, the bright end of a
//   line; the dim end #2F6A63 is only the start of the gradient); route #82A8FF 7.3:1; route ahead
//   #6278B4 3.9:1 (>= 3:1 for graphics); box sub-text #B4BEB9 on box fill #1D262B 8.5:1.
export const COL = { accent: "#5B8CFF", fill: "#3A6AD9", warn: "#E5A04B",
                     node: "#B4C0BB", nodeEmpty: "#66726D",
                     link: "#5CC2B4", linkDim: "#2F6A63", glow: "#C6F6EF",
                     route: "#82A8FF", routeDim: "#30508F", routeGlow: "#DCE6FF",
                     routeAhead: "#6278B4", routeAheadDim: "#2B3760",
                     boxFill: "#1D262B", boxText: "#E6EAE8", boxSub: "#B4BEB9", stubFill: "#161D21",
                     visFill: "#22314A" };

export const S = {
  wt: null,            // WalkthroughData
  data: null,          // normalised index
  owner: "",           // creator's display name, for "Note from <name>"
  savedAt: null,       // offline copy date
  source: "", commit: "", links: false, fetchable: false, moduleIds: [],
  showAllMap: false, showAllModules: false, lastKey: null, view: "graph",   // 'graph' (default) | 'svg' (2D boxes)
  depth: false,         // the graph's "3D" switch: false = Flat (default)
  sheetCollapsed: false,
  partCache: new Map(), need: new Set(),
  render: () => {},     // set by index.js
  saving: null,         // {done, total} while the offline copy is being written, "done" after
  folderNotesAsked: false,   // Folders page: the reader asked to build the list from every part (Issue 57)
};

const mq = q => (typeof window !== "undefined" && window.matchMedia ? window.matchMedia(q) : { matches: false, addEventListener() {} });
export const narrow = mq("(max-width: 600px)");             // fewer 2D map columns on phones
export const phone = mq("(max-width: 760px)");              // 2D map, bottom-sheet tour panel
export const reduceMotion = mq("(prefers-reduced-motion: reduce)");

export const moduleSummary = m => S.data.modules.find(x => x.module === m) || null;
/** The module a repo path belongs to: the longest module id that is a folder prefix, else "(root)" for top-level files. */
export function moduleOfPath(p) {
  for (const m of S.moduleIds) if (m !== "(root)" && (p === m || p.startsWith(m + "/"))) return m;
  return S.moduleIds.includes("(root)") && p.indexOf("/") === -1 ? "(root)" : null;
}
