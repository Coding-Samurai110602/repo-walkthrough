// Shared viewer state (ported from the Phase 1c viewer's `S`). One walkthrough per page.

export const MAX_NODES = 150;   // SPEC.md "Viewer v2": a level shows at most 150 nodes, then 2D boxes and the list
export const MAX_STUBS = 16;    // cross-module stubs drawn per level; the rest are in the list

// Map colours. Import links are a muted teal: 6.21:1 on --page, 5.71:1 on --surface, and clearly
// apart from the neutral dots, the tour blue and the warning amber.
export const COL = { accent: "#5B8CFF", fill: "#3A6AD9", warn: "#E5A04B",
                     link: "#4FA39A", particle: "#8FD3C9", routeAhead: "#4E67AA" };   // route ahead: 3.39:1 on --page

export const S = {
  wt: null,            // WalkthroughData
  data: null,          // normalised index
  owner: "",           // creator's display name, for "Note from <name>"
  savedAt: null,       // offline copy date
  source: "", commit: "", links: false, fetchable: false, moduleIds: [],
  showAllMap: false, showAllModules: false, lastKey: null, view: "flat",   // 'flat' (default) | '3d' | 'svg'
  sheetCollapsed: false,
  partCache: new Map(), need: new Set(),
  render: () => {},     // set by index.js
  saving: null,         // {done, total} while the offline copy is being written, "done" after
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
