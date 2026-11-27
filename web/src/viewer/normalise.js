// Normalising the Data v2 index and parts (ported from viewer/index.html, Phase 1c), so a missing
// optional key never breaks a view. Phase 2 adds creator notes: TourStop.note, ModuleSummary.note
// and FileNote.note, each {text, author, at} (SPEC.md "Firestore data"). A missing note is none.
// Pure: no DOM, safe to import in Node.
import { arr, str, int } from "./dom.js";

export function normRef(r) {
  if (!r || typeof r !== "object") return null;
  const file = str(r.file).trim();
  if (!file) return null;
  let start = int(r.start_line), end = int(r.end_line);
  if (start && end && end < start) [start, end] = [end, start];
  if (start && !end) end = start;
  return { file, start, end };
}

/** A creator note, or null. Text is kept as written (shown with textContent); author and date are cleaned. */
export function normNote(n, fallbackAuthor = "") {
  if (!n || typeof n !== "object") return null;
  const text = str(n.text).trim().slice(0, 4000);
  if (!text) return null;
  const author = str(n.author).replace(/\s+/g, " ").trim().slice(0, 80) || str(fallbackAuthor).trim() || "the creator";
  const at = n.at && typeof n.at.toDate === "function" ? n.at.toDate().toISOString()
    : n.at && typeof n.at.seconds === "number" ? new Date(n.at.seconds * 1000).toISOString() : str(n.at);
  return { text, author, at: isNaN(new Date(at).getTime()) ? "" : at };
}

const CHECKS = ["passed", "failed", "unchecked"];
export function normTour(t, kind, owner) {
  return {
    kind: t && (t.kind === "module" || t.kind === "flow") ? t.kind : kind,
    module: str(t && t.module), title: str(t && t.title), summary: str(t && t.summary),
    also: t && Array.isArray(t.also_in_module) ? t.also_in_module.map(str).filter(Boolean) : null,
    stops: arr(t && t.stops).map(st => ({
      title: str(st && st.title), explanation: str(st && st.explanation), technical: str(st && st.technical),
      ref: normRef(st && st.ref), module: str(st && st.module), symbol: str(st && st.symbol).trim(),
      check: CHECKS.includes(st && st.check) ? st.check : "unchecked",
      check_reason: str(st && st.check_reason).trim(),
      note: normNote(st && st.note, owner),
    })),
  };
}

/** The index (SPEC.md "Walkthrough data v2"). `owner` is the creator's display name, for notes. */
export function normaliseIndex(d, owner = "") {
  const g = d.graph && typeof d.graph === "object" ? d.graph : {};
  const seen = new Set();
  const st = d.stats && typeof d.stats === "object" ? d.stats : {};
  const stats = {};
  for (const k of ["files_explained", "files_summarized", "files_skipped", "folders", "modules", "module_tours",
                   "flows", "unsupported_stops", "tokens", "seconds"]) stats[k] = Number(st[k]) >= 0 ? Number(st[k]) : null;
  return {
    repo: str(d.repo) || "Untitled repository",
    source: str(d.source).trim(),
    visibility: ["public", "private", "unknown"].includes(d.visibility) ? d.visibility : "unknown",
    commit: str(d.commit).trim(),
    generated_at: str(d.generated_at).trim(),
    model: str(d.model),
    stats,
    tree: str(d.tree),
    graph: {
      nodes: arr(g.nodes).filter(n => n && n.id != null && !seen.has(str(n.id)) && seen.add(str(n.id))).map(n => ({
        id: str(n.id), files: int(n.files), code_lines: Number(n.code_lines) || 0, isolated: n.isolated === true })),
      edges: arr(g.edges).filter(e => e && e.from != null && e.to != null)
        .map(e => ({ from: str(e.from), to: str(e.to), count: int(e.count) || 1 })),
    },
    overview: { summary: str(d.overview && d.overview.summary),
                stack: arr(d.overview && d.overview.stack).map(str),
                how_to_run: arr(d.overview && d.overview.how_to_run).map(str) },
    directories: arr(d.directories).map(x => ({ path: str(x && x.path), purpose: str(x && x.purpose) })),
    glossary: arr(d.glossary).map(t => ({ term: str(t && t.term), meaning: str(t && t.meaning), ref: normRef(t && t.ref) })),
    first_steps: arr(d.first_steps).map(p => ({ task: str(p && p.task), where: str(p && p.where), ref: normRef(p && p.ref) })),
    unsupported: arr(d.unsupported).map(str).filter(Boolean),
    modules: arr(d.modules).filter(m => m && m.module != null).map(m => ({
      module: str(m.module), plain: str(m.plain), how_it_fits: str(m.how_it_fits), technical: str(m.technical),
      entry_files: arr(m.entry_files).map(str).filter(Boolean), file_count: int(m.file_count), code_lines: Number(m.code_lines) || 0,
      isolated: m.isolated === true, part: str(m.part), tour_stops: int(m.tour_stops), note: normNote(m.note, owner) })),
    // `index` is the flow's position in index.flows (routes and ReaderLocation.tour.flow use it), kept
    // even though flows with no stops are dropped from this list
    flows: arr(d.flows).map((f, i) => Object.assign(normTour(f, "flow", owner), { index: i })).filter(f => f.stops.length),
    parts: arr(d.parts).map(p => ({ module: str(p && p.module), file: str(p && p.file) })),
  };
}

function normImport(x) {
  if (typeof x === "string") return { path: x.trim(), spec: "", line: 0 };
  if (!x || typeof x !== "object") return null;
  return { path: str(x.path || x.file).trim(), spec: str(x.spec).trim(), line: int(x.line) };
}

/** One part: {module, files, folders, fileMap, folderMap, edges, tour}. */
export function normalisePart(p, owner = "") {
  const files = arr(p.files).filter(f => f && str(f.path)).map(f => {
    const symbols = arr(f.symbols).filter(x => x && str(x.name)).map(x => ({
      name: str(x.name), kind: str(x.kind), parent: str(x.parent), ref: normRef(x.ref),
      plain: str(x.plain), technical: str(x.technical) }));
    const used = new Map();
    for (const x of symbols) {         // a stable key per symbol for #file/<path>/<symbol>
      const base = (x.parent ? x.parent + "." : "") + x.name;
      const n = (used.get(base) || 0) + 1; used.set(base, n);
      x.key = n === 1 ? base : base + "@" + (x.ref && x.ref.start ? x.ref.start : n);
    }
    const explained = ["full", "summary", "skipped"].includes(f.explained) ? f.explained : f.explained === "skip" ? "skipped" : "full";
    return {
      path: str(f.path), language: str(f.language), kind: str(f.kind) || "code", lines: int(f.lines), sha: str(f.sha),
      explained, skip_reason: str(f.skip_reason), plain: str(f.plain), how_it_fits: str(f.how_it_fits), technical: str(f.technical),
      symbols, imports: arr(f.imports).map(normImport).filter(Boolean), imported_by: arr(f.imported_by).map(str).filter(Boolean),
      unresolved: arr(f.unresolved).filter(u => u && typeof u === "object").map(u => ({ spec: str(u.spec), line: int(u.line), reason: str(u.reason) })),
      gotchas: arr(f.gotchas).map(str).filter(Boolean),
      note: normNote(f.note, owner),
    };
  });
  const folders = arr(p.folders).filter(f => f && f.path != null).map(f => ({
    path: str(f.path), parent: f.parent == null ? null : str(f.parent), subfolders: arr(f.subfolders).map(str),
    files: arr(f.files).map(str), plain: str(f.plain), technical: str(f.technical) }));
  const fileMap = new Map(files.map(f => [f.path, f]));
  for (const f of files) for (const i of f.imports) if (!i.path && fileMap.has(i.spec)) i.path = i.spec;
  // file-level edges: the part's file_edges plus every file's imports and imported_by, de-duplicated
  const edges = [], seen = new Set();
  const addE = (a, b, ext) => {
    const k = a + "\u0000" + b;
    if (!a || !b || a === b || seen.has(k)) return;
    seen.add(k); edges.push({ from: a, to: b, ext: ext || "" });
  };
  for (const e of arr(p.file_edges)) if (e) addE(str(e.from), str(e.to), str(e.external_module));
  for (const f of files) {
    for (const i of f.imports) if (i.path) addE(f.path, i.path, "");
    for (const q of f.imported_by) addE(q, f.path, "");
  }
  return { module: str(p.module), files, folders, fileMap, folderMap: new Map(folders.map(f => [f.path, f])), edges,
           tour: p.tour && typeof p.tour === "object" ? normTour(p.tour, "module", owner) : null };
}
