// The viewer's pages: masthead, overview, folders, map levels, modules, files and symbols, tours list,
// glossary and first steps. Ported from viewer/index.html (Phase 1c, Data v2 views). Phase 2 adds the
// "Offline copy, saved <date>" banner and creator notes. All text goes in with textContent.
import { h, plural, dirname, basename, encPath } from "./dom.js";
import { S, moduleSummary } from "./state.js";
import { ghButton, refEl, mapHref, fileHref, moduleHref, flowHref, modTourHref, needPart, partStatus, safePath } from "./links.js";
import { repoModel, moduleRoot, isFolderIn, levelModel, mapBlock } from "./map.js";
import { codeView } from "./code.js";
import { creatorNote } from "./notes.js";
import { treeRows } from "./tree.js";
import { directoryLines } from "../data/directories.js";
import { ROOT_MODULE, moduleLabel, modelName, starterItems, tourTitle } from "./labels.js";

const UNRES = { external: "a package from outside the repo", system: "the standard library or a system header",
                unresolved: "looks local, but no file matched", dynamic: "computed at runtime" };

function fmtTime(iso) {
  if (!iso) return null;
  const dt = new Date(iso);
  if (isNaN(dt.getTime())) return null;
  return dt.toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function masthead() {
  const d = S.data;
  const parts = [];
  if (d.commit) {
    const short = d.commit.slice(0, 7);
    parts.push(["commit ", S.links
      ? h("a", { href: "https://github.com/" + S.source + "/commit/" + S.commit, class: "mono",
                 target: "_blank", rel: "noopener noreferrer", title: S.commit, text: short })
      : h("code", { title: d.commit, text: short })]);
  } else parts.push("commit unknown");
  const local = fmtTime(d.generated_at);
  if (local) parts.push(["generated ", h("time", { datetime: d.generated_at, title: d.generated_at + " (UTC)", text: local })]);
  else if (d.generated_at) parts.push("generated " + d.generated_at);
  if (S.owner) parts.push(["by ", h("span", { class: "owner", text: S.owner })]);
  const line = [S.source ? h("a", { href: "https://github.com/" + S.source, target: "_blank", rel: "noopener noreferrer", text: S.source }) : d.repo];
  for (const p of parts) line.push(" · ", p);

  const notes = [];
  if (S.wt.offline) {
    const saved = fmtTime(S.savedAt);
    notes.push(h("p", { class: "offline-banner", role: "status" },
      h("span", { class: "ob-dot", "aria-hidden": "true" }),
      saved ? ["Offline copy, saved ", h("time", { datetime: S.savedAt, text: saved })] : "Offline copy",
      h("span", { class: "ob-more", text: ". Tours and saved code work; cloud questions need a connection." })));
  }
  if (!S.links) {
    notes.push(h("p", { class: "quiet" }, !S.commit && !S.source
      ? "Code links are off: this walkthrough records no commit and no GitHub source, so file references are shown as plain text."
      : !S.commit ? "Code links are off: this walkthrough records no commit, so file references are shown as plain text."
                  : "Code links are off: this walkthrough records no GitHub source, so file references are shown as plain text."));
  } else if (d.visibility === "private") {
    notes.push(h("p", { class: "quiet", text: "Private repository: code is not fetched into this page. Reference links open GitHub, which needs access to the repo." }));
  }
  if (d.unsupported.length) {
    notes.push(h("details", { class: "quiet", open: d.unsupported.length <= 5 },
      h("summary", { text: d.unsupported.length === 1
        ? "1 claim could not be confirmed against the code and is not stated as fact"
        : d.unsupported.length + " claims could not be confirmed against the code and are not stated as fact" }),
      h("ul", null, d.unsupported.map(u => h("li", { text: u })))));
  }
  return h("header", { class: "masthead" },
    h("h1", { text: d.repo }),
    h("p", { class: "fresh" }, line),
    notes);
}

export function sectionHead(title, intro) {
  return h("div", { class: "section-head" }, h("h2", { text: title }), intro ? h("p", { text: intro }) : null);
}
export const empty = msg => h("p", { class: "quiet", text: msg });
/** Breadcrumbs: real links in an ordered list; the last item is the current page. */
export function crumbs(items) {
  return h("nav", { class: "crumbs", "aria-label": "Breadcrumb" }, h("ol", null, items.map((it, i) =>
    h("li", null, i === items.length - 1
      ? h("span", { "aria-current": "page", class: it.sec ? "sec" : null, text: it.label })
      : h("a", { href: it.href, class: it.sec ? "sec" : null, text: it.label })))));
}
/** Map › module › folder › … for a path inside module m whose top folder is `root` */
function pathCrumbs(m, root, folder) {
  const out = [{ label: "Map", href: "#map", sec: true }, { label: moduleLabel(m), href: mapHref(m), sec: m === ROOT_MODULE }];
  if (folder == null || folder === root) return out;
  const start = root === "" ? 0 : root.length + 1;
  if (root !== "" && !folder.startsWith(root + "/")) { out.push({ label: folder, href: mapHref(m, folder) }); return out; }
  const segsF = folder.slice(start).split("/");
  for (let i = 0; i < segsF.length; i++) {
    const p = (root === "" ? "" : root + "/") + segsF.slice(0, i + 1).join("/");
    out.push({ label: segsF[i] + "/", href: mapHref(m, p) });
  }
  return out;
}

export function viewOverview() {
  const o = S.data.overview, st = S.data.stats;
  const first = starterItems(S.data.flows, S.data.modules, 1)[0];
  const firstTour = !first ? null : first.kind === "flow" ? flowHref(first.flow.index, 0) : modTourHref(first.module.module, 0);
  const n = k => (st && st[k] != null ? st[k] : null);
  const statLine = [
    n("files_explained") != null ? plural(n("files_explained"), "file") + " explained" : null,
    n("files_summarized") != null ? n("files_summarized") + " summarised" : null,
    n("files_skipped") != null ? n("files_skipped") + " skipped" : null,
    n("modules") != null ? plural(n("modules"), "module") : null,
    n("module_tours") != null ? plural(n("module_tours"), "module tour") : null,
    n("flows") != null ? plural(n("flows"), "cross-module flow") : null,
  ].filter(Boolean).join(" · ");
  return h("section", null,
    sectionHead("Overview"),
    h("div", { class: "card" },
      o.summary ? h("p", { class: "lede", text: o.summary }) : empty("No summary was written."),
      o.stack.length ? [h("p", { class: "label", text: "Stack" }), h("ul", { class: "chips" }, o.stack.map(x => h("li", { text: x })))] : null,
      h("p", { class: "label", text: "How to run" }),
      o.how_to_run.length ? h("ol", { class: "cmds" }, o.how_to_run.map(c => h("li", null, h("code", { text: c }))))
                          : empty("The repository does not say how to run it."),
      statLine ? [h("p", { class: "label", text: "Coverage" }), h("p", { class: "stat", style: "margin:0", text: statLine })] : null,
      S.data.model ? h("p", { class: "stat", style: "margin:6px 0 0", text: "Written by " + modelName(S.data.model) + " in the cloud, once, by the creator." }) : null),
    h("div", { class: "btnrow" },
      firstTour ? h("a", { class: "btn primary", href: firstTour, text: "Start the first tour →" }) : null,
      h("a", { class: "btn", href: "#map", text: "Explore the map" })),
    startHere());
}

// "Where to start": the walkthrough's tours as cards under the overview, so the page leads somewhere
// instead of ending in empty space (Issue 39, layout). Flows first, then module tours of modules with
// code by size; modules with no code only when there is nothing else (labels.js starterItems).
// Flow and module-tour titles share one font.
function startHere() {
  const items = starterItems(S.data.flows, S.data.modules).map(({ kind, flow: f, module: m }) => kind === "flow"
    ? { title: f.title, stat: plural(f.stops.length, "stop") + " · across modules", text: f.summary, href: flowHref(f.index, 0) }
    : { title: tourTitle(null, m.module), stat: `${plural(m.tour_stops, "stop")} · ${plural(m.file_count, "file")}`, text: m.plain, href: modTourHref(m.module, 0) });
  if (!items.length) return null;
  return h("section", { class: "start", "aria-labelledby": "start-title" },
    h("h3", { id: "start-title", text: "Where to start" }),
    h("ul", { class: "start-grid" }, items.map(it => h("li", { class: "card" },
      h("a", { class: "start-link", href: it.href, text: it.title }),
      h("p", { class: "stat", text: it.stat }),
      it.text ? h("p", { class: "start-text", text: it.text }) : null))));
}

export const FOLDER_FALLBACK_AUTO_PARTS = 8;

export function viewFolders() {
  // index.directories; a walkthrough published before Issue 57 has none, so its lines are rebuilt
  // from the folder notes in the parts (each part loads once and is cached). That loads every part,
  // so it happens by itself only for a small walkthrough; a bigger one asks first.
  let dirs = S.data.directories, status = null;
  const parts = S.data.parts;
  if (!dirs.length && parts.length) {
    if (parts.length <= FOLDER_FALLBACK_AUTO_PARTS || S.folderNotesAsked) {
      const folders = [], failed = [];
      let loading = 0, offline = false;
      for (const p of parts) {
        const c = needPart(p.module);
        if (c.state === "ready") folders.push(...c.data.folders);
        else if (c.state === "loading") loading++;
        else if (c.state === "error") { failed.push(p.module); offline = offline || !!c.offline; }
      }
      dirs = directoryLines(folders);
      if (loading) status = h("p", { class: "code-status", role: "status", text: `Loading the folder notes (${parts.length - loading} of ${parts.length} modules)…` });
      else if (failed.length) status = h("div", { class: "quiet", role: "note" },
        h("p", { text: (offline ? "Some module notes aren't in the offline copy" : "Some module notes could not be loaded")
          + ` (${failed.join(", ")}), so their folders are missing here.` }),
        h("button", { type: "button", class: "btn sm", text: "Try again",
          onclick: () => { for (const m of failed) S.partCache.delete(m); S.render(); } }));
    } else {
      status = h("p", null, h("button", { type: "button", class: "btn", text: `Show folder notes (loads the notes of ${parts.length} modules)`,
        onclick: () => { S.folderNotesAsked = true; S.render(); } }));
    }
  }
  const rootMod = S.moduleIds.includes("(root)") ? "(root)" : null;
  const pathEl = p => {
    const label = p === "" ? "(root folder)" : p;
    const mod = p === "" ? rootMod : S.moduleIds.includes(p) ? p : null;
    return mod ? h("a", { class: "path", href: mapHref(mod), text: label }) : h("span", { text: label });
  };
  return h("section", null,
    sectionHead("Folders", "What lives where, one line per folder."),
    h("div", { class: "card" },
      status,
      dirs.length ? h("dl", { class: "rows" }, dirs.map(x => [h("dt", { class: "path" }, pathEl(x.path)), h("dd", { text: x.purpose })]))
        : status ? null : empty("No folder notes."),
      S.data.tree ? h("details", { class: "tree-box" }, h("summary", { text: "Full file tree" }), fileTree(S.data.tree, S.data.repo)) : null));
}

/** The file tree as tree(1) draws it, in text nodes only; folders bold with a trailing "/". */
function fileTree(text, repo) {
  const rows = treeRows(text);
  const nDirs = rows.filter(r => r.dir).length, nFiles = rows.filter(r => !r.dir && !r.more).length;
  const pre = h("pre", { class: "tree", role: "group", "aria-label": `File tree of ${repo}: ${plural(nDirs, "folder")}, ${plural(nFiles, "file")} shown` },
    h("span", { class: "tree-dir", text: repo + "/" }), "\n");
  for (const r of rows) {
    if (r.guide) pre.append(h("span", { class: "tree-guide", "aria-hidden": "true", text: r.guide }));
    pre.append(h("span", { class: r.more ? "tree-more" : r.dir ? "tree-dir" : "tree-file", text: r.name }), "\n");
  }
  return pre;
}

// ---------- Map: the repo level. Drawn from the index's module graph only: no part is loaded. ----------
export function viewMap() {
  const nodes = S.data.graph.nodes;
  const hidden = nodes.filter(n => n.code_lines === 0);
  const ids = nodes.filter(n => S.showAllMap || n.code_lines !== 0).map(n => n.id);
  const toggle = hidden.length ? h("button", {
    type: "button", class: "btn", id: "toggle-map", "aria-pressed": String(S.showAllMap),
    onclick: () => { S.showAllMap = !S.showAllMap; S.render(); },
    text: S.showAllMap ? "Hide modules with no code" : `Show all (${hidden.length} with no code hidden)` }) : null;
  return h("section", null,
    crumbs([{ label: "Map", sec: true }]),
    sectionHead("Map", "Modules from the scanner. An arrow points from a module to a module it imports. Built by code, not by a model. Open a module to see its folders and files."),
    nodes.length ? mapBlock({
      key: "map:" + S.showAllMap, model: repoModel(), ids, label: `Module map with ${ids.length} modules`, tools: toggle,
      count: `${ids.length} modules · ${S.data.graph.edges.length} import links`, dot: "module",
      hint: "Point at a dot for its size; click it to open the module. The list below has the same links.",
      onNode: id => { location.hash = mapHref(id); },
      list: { title: "Modules and imports as a list" } })
      : empty("The walkthrough has no module graph."));
}

// ---------- Map: a module or folder level ----------
export function viewLevel(r) {
  const m = r.module, sum = moduleSummary(m);
  const c = needPart(m);
  if (c.state !== "ready") {
    return h("section", null, crumbs([{ label: "Map", href: "#map", sec: true }, { label: moduleLabel(m), sec: m === ROOT_MODULE }]),
      sectionHead(moduleLabel(m)), sum && sum.plain ? h("p", { class: "lede", text: sum.plain }) : null, partStatus(c, m));
  }
  const part = c.data, root = moduleRoot(part, m);
  const at = r.folder == null ? root : r.folder;
  if (!isFolderIn(part, root, at)) return viewMissing({ what: "folder", module: m });
  const model = levelModel(m, part, at);
  const ids = model.nodes.filter(n => n.kind !== "stub" || model.drawnStubs.has(n.id)).map(n => n.id);
  const note = part.folderMap.get(at);
  const isModuleLevel = at === root;
  const realCount = model.nodes.filter(n => n.kind !== "stub").length;
  const head = isModuleLevel
    ? h("div", { class: "card" },
        sum && sum.plain ? h("p", { class: "lede", text: sum.plain }) : note && note.plain ? h("p", { class: "lede", text: note.plain }) : empty("No summary was written for this module."),
        sum && sum.technical ? [h("p", { class: "label", text: "Technical note" }), h("p", { class: "tech", text: sum.technical })] : null,
        creatorNote(sum && sum.note),
        h("div", { class: "btnrow" },
          h("a", { class: "btn", href: moduleHref(m), text: "About this module" }),
          part.tour && part.tour.stops.length ? h("a", { class: "btn primary", href: modTourHref(m, 0), text: "Take the tour →" }) : null))
    : h("div", { class: "card" },
        note && note.plain ? h("p", { class: "lede", text: note.plain }) : empty("No summary was written for this folder."),
        note && note.technical ? [h("p", { class: "label", text: "Technical note" }), h("p", { class: "tech", text: note.technical })] : null,
        S.links && safePath(at) ? h("div", { class: "btnrow" }, h("a", { class: "btn sm", href: "https://github.com/" + S.source + "/tree/" + S.commit + "/" + encPath(at),
          target: "_blank", rel: "noopener noreferrer", "aria-label": "View the folder " + at + " on GitHub (commit " + S.commit.slice(0, 7) + ", opens in a new tab)" },
          "View on GitHub", h("span", { class: "ext", "aria-hidden": "true", text: "↗" }))) : null);
  return h("section", null,
    crumbs(pathCrumbs(m, root, isModuleLevel ? null : at)),
    sectionHead(isModuleLevel ? moduleLabel(m) : at + "/", isModuleLevel ? "Folders and files in this module. Arrows are imports between them, added up to this level."
                                                            : "Folders and files in this folder. Arrows are imports between them, added up to this level."),
    head,
    ids.length ? mapBlock({
      key: "lvl:" + m + ":" + at, model, ids, label: `Map of ${isModuleLevel ? moduleLabel(m) : at} with ${plural(realCount, "item")}`,
      count: `${plural(realCount, "item")} · ${plural(model.edges.filter(e => e.kind === "import").length, "import link")}`,
      dot: "folder or file", hint: "Point at a dot for details; click a folder to open it, or a file to read it. The list below has the same links.",
      onNode: id => { const n = model.nodes.find(x => x.id === id); if (n && n.href) location.hash = n.href; },
      list: { title: "This level as a list", module: m } }) : empty("No files at this level."),
    !realCount && ids.length ? h("p", { class: "quiet", text: "No files of this module sit here; the subfolders belong to other modules (the rings)." }) : null);
}

export function viewModules() {
  const isEmpty = m => m.code_lines === 0;
  const hidden = S.data.modules.filter(isEmpty);
  const list = S.data.modules.filter(m => S.showAllModules || !isEmpty(m));
  const toggle = hidden.length ? h("p", null, h("button", {
    type: "button", class: "btn", id: "toggle-mods", "aria-pressed": String(S.showAllModules),
    onclick: () => { S.showAllModules = !S.showAllModules; S.render(); },
    text: S.showAllModules ? "Hide modules with no code" : `Show all (${hidden.length} with no code hidden)` })) : null;
  return h("section", null,
    sectionHead("Modules", "What each part of the codebase is for. Open one for its folders, files and tour."),
    toggle,
    list.length ? list.map(m => h("article", { class: "card" },
      h("div", { class: "mod-head" }, h("h3", null, h("a", { href: moduleHref(m.module), text: moduleLabel(m.module) })),
        h("span", { class: "stat", text: `${plural(m.file_count, "file")} · ${m.code_lines} lines of code${m.isolated ? " · no imports in or out" : ""}` }),
        m.note ? h("span", { class: "tag cn", text: "creator note" }) : null),
      m.plain ? h("p", { style: "margin-top:10px", text: m.plain }) : null,
      m.how_it_fits ? [h("p", { class: "label", text: "How it fits" }), h("p", { text: m.how_it_fits })] : null,
      h("div", { class: "btnrow" },
        h("a", { class: "btn sm", href: mapHref(m.module), text: "Open its map" }),
        m.tour_stops ? h("a", { class: "btn sm primary", href: modTourHref(m.module, 0), text: `Take the tour (${plural(m.tour_stops, "stop")})` }) : null)))
      : empty("No module notes."));
}

export function viewModulePage(m) {
  const sum = moduleSummary(m);
  const c = needPart(m);
  const edges = S.data.graph.edges;
  const uses = [...new Set(edges.filter(e => e.from === m && e.to !== m).map(e => e.to))];
  const usedBy = [...new Set(edges.filter(e => e.to === m && e.from !== m).map(e => e.from))];
  const modLinks = ids => ids.map((id, i) => [i ? ", " : "", h("a", { href: moduleHref(id), class: id === ROOT_MODULE ? null : "mono", text: moduleLabel(id) })]);
  let files = null;
  if (c.state === "ready") {
    const part = c.data, root = moduleRoot(part, m), tourFiles = new Set(part.tour ? part.tour.stops.map(x => x.ref && x.ref.file) : []);
    const folders = part.folders.filter(f => f.path !== root && isFolderIn(part, root, f.path));
    files = [
      folders.length ? [h("p", { class: "label", text: `Folders (${folders.length})` }),
        h("ul", { class: "links" }, folders.map(f => h("li", null, h("a", { href: mapHref(m, f.path), text: f.path + "/" }),
          f.plain ? h("span", { class: "stat", text: " · " + f.plain }) : null)))] : null,
      h("p", { class: "label", text: `Files (${part.files.length})` }),
      h("ul", { class: "links" }, part.files.map(f => h("li", null, h("a", { href: fileHref(f.path), text: f.path }),
        h("span", { class: "stat", text: ` · ${f.lines} lines` + (f.explained === "skipped" ? " · not explained" : f.explained === "summary" ? " · summary" : "") +
          (tourFiles.has(f.path) ? " · on the tour" : "") + (f.note ? " · creator note" : "") })))),
    ];
  }
  return h("section", null,
    crumbs([{ label: "Map", href: "#map", sec: true }, { label: moduleLabel(m), href: mapHref(m), sec: m === ROOT_MODULE }, { label: "About", sec: true }]),
    sectionHead(moduleLabel(m)),
    h("div", { class: "card" },
      sum ? h("p", { class: "meta", text: `${plural(sum.file_count, "file")} · ${sum.code_lines} lines of code${sum.isolated ? " · no imports in or out" : ""}` }) : null,
      sum && sum.plain ? h("p", { class: "lede", text: sum.plain }) : empty("No summary was written for this module."),
      sum && sum.how_it_fits ? [h("p", { class: "label", text: "How it fits" }), h("p", { text: sum.how_it_fits })] : null,
      sum && sum.technical ? [h("p", { class: "label", text: "Technical note" }), h("p", { class: "tech", text: sum.technical })] : null,
      creatorNote(sum && sum.note),
      sum && sum.entry_files.length ? [h("p", { class: "label", text: "Entry files" }),
        h("ul", { class: "links" }, sum.entry_files.map(p => h("li", null, h("a", { href: fileHref(p), text: p }))))] : null,
      h("p", { class: "label", text: "Imports" }),
      h("p", null, uses.length ? ["Uses ", modLinks(uses), ". "] : "Uses no other module. ",
        usedBy.length ? ["Used by ", modLinks(usedBy), "."] : "Not used by another module."),
      h("div", { class: "btnrow" },
        sum && sum.tour_stops ? h("a", { class: "btn primary", href: modTourHref(m, 0), text: `Take the tour (${plural(sum.tour_stops, "stop")}) →` }) : null,
        h("a", { class: "btn", href: mapHref(m), text: "Open its map" }))),
    h("div", { class: "card" }, c.state === "ready" ? files : partStatus(c, m)));
}

// ---------- file and symbol pages ----------
function findFile(sg) {
  const full = sg.join("/");
  const cands = S.moduleIds.filter(m => m !== "(root)" && full.startsWith(m + "/"));
  if (S.moduleIds.includes("(root)")) cands.push("(root)");
  for (const m of cands) {
    const c = needPart(m);
    if (c.state === "loading") return { loading: c, module: m };
    if (c.state !== "ready") continue;
    for (let i = sg.length; i >= Math.max(1, sg.length - 1); i--) {
      const f = c.data.fileMap.get(sg.slice(0, i).join("/"));
      if (f) return { part: c.data, module: m, file: f, sym: i < sg.length ? sg[i] : null };
    }
  }
  return { notFound: true, path: full };
}
const EXPLAINED = { full: "explained", summary: "summarised", skipped: "not explained" };
/** Returns {el, what}: what = {module, file, symbol, folder} for the ReaderLocation. */
export function viewFile(r) {
  const found = findFile(r.segs);
  if (found.loading) return { el: h("section", null, crumbs([{ label: "Map", href: "#map", sec: true }, { label: r.segs.join("/") }]),
    sectionHead(basename(r.segs.join("/"))), partStatus(found.loading, found.module)) };
  if (found.notFound) return { el: viewMissing({ what: "file", path: found.path }) };
  const { part, module: m, file: f } = found;
  const root = moduleRoot(part, m);
  const folder = dirname(f.path);
  const trail = pathCrumbs(m, root, folder === root || (root !== "" && !f.path.startsWith(root + "/")) ? null : folder);
  const what = { module: m, file: f.path, symbol: null, folder: folder || null };
  if (found.sym != null) {
    const sym = f.symbols.find(x => x.key === found.sym) || f.symbols.find(x => x.name === found.sym);
    if (!sym) return { el: viewMissing({ what: "symbol", path: f.path + " › " + found.sym, back: fileHref(f.path) }), what };
    what.symbol = sym.name;
    return { el: viewSymbol(f, sym, trail.concat([{ label: basename(f.path), href: fileHref(f.path) }, { label: sym.key }])), what };
  }
  const skipped = f.explained === "skipped";
  const imports = f.imports.filter(i => i.path);
  const notebook = f.kind === "notebook" || /\.ipynb$/i.test(f.path);
  const byReason = new Map();
  for (const u of f.unresolved) (byReason.get(u.reason) || byReason.set(u.reason, []).get(u.reason)).push(u);
  const fileRef = { file: f.path, start: 0, end: 0 };
  const el = h("section", null,
    crumbs(trail.concat([{ label: basename(f.path) }])),
    sectionHead(basename(f.path)),
    h("p", { class: "meta" }, h("span", { class: "mono", text: f.path }),
      ` · ${[f.language, f.kind, plural(f.lines, "line"), EXPLAINED[f.explained]].filter(Boolean).join(" · ")}`),
    h("div", { class: "card" },
      skipped
        ? h("p", { class: "quiet", role: "note", text: "This file was not explained" + (f.skip_reason ? ": " + f.skip_reason + "." : ".") + " It has no notes; open it on GitHub to read it." })
        : [f.plain ? h("p", { class: "lede", text: f.plain }) : empty("No explanation was written for this file."),
           f.how_it_fits ? [h("p", { class: "label", text: "How it fits" }), h("p", { text: f.how_it_fits })] : null,
           f.technical ? [h("p", { class: "label", text: "Technical note" }), h("p", { class: "tech", text: f.technical })] : null,
           f.gotchas.length ? [h("p", { class: "label", text: "Gotchas" }), h("ul", { class: "gotchas" }, f.gotchas.map(g => h("li", { text: g })))] : null],
      creatorNote(f.note),
      h("div", { class: "btnrow" }, ghButton(fileRef))),
    f.symbols.length ? h("div", { class: "card" },
      h("h3", { text: `Symbols (${f.symbols.length})` }),
      h("ul", { class: "syml" }, f.symbols.map(x => h("li", null,
        h("a", { href: fileHref(f.path, x.key), text: x.key }),
        h("span", { class: "stat", text: ` ${x.kind}${x.ref && x.ref.start ? " · lines " + x.ref.start + (x.ref.end !== x.ref.start ? "–" + x.ref.end : "") : ""}` }),
        x.plain ? h("p", { text: x.plain }) : null)))) : null,
    h("div", { class: "card" },
      h("h3", { text: "Imports" }),
      imports.length ? h("ul", { class: "links" }, imports.map(i => h("li", null, h("a", { href: fileHref(i.path), text: i.path }),
        i.line ? h("span", { class: "stat", text: " · line " + i.line }) : null)))
        : h("p", { class: "stat", text: "Imports no other file in the repo." }),
      h("p", { class: "label", text: "Imported by" }),
      f.imported_by.length ? h("ul", { class: "links" }, f.imported_by.map(p => h("li", null, h("a", { href: fileHref(p), text: p }))))
        : h("p", { class: "stat", text: "No file in the repo imports it." }),
      f.unresolved.length ? h("details", { class: "quiet" },
        h("summary", { text: `${plural(f.unresolved.length, "import")} not linked to a repo file` }),
        [...byReason.entries()].map(([why, us]) => [
          h("p", { style: "margin:8px 0 0", text: `${why || "unknown"}: ${UNRES[why] || "no reason given"}` }),
          h("ul", null, us.map(u => h("li", null, h("code", { text: u.spec }), u.line ? " (line " + u.line + ")" : null)))])) : null),
    skipped ? null : notebook
      ? h("p", { class: "quiet", text: "Notebooks are summarised from their cells; the raw notebook is not shown here." })
      : h("div", { class: "card" }, h("h3", { text: "Code" }), r.lines
          ? codeView({ file: f.path, start: r.lines.start, end: r.lines.end }, { scroll: true, fullFile: true })
          : codeView({ file: f.path, start: 1, end: Math.max(1, Math.min(f.lines || 80, 80)) }, { plain: true, fullFile: true })));
  return { el, what };
}
function viewSymbol(f, sym, trail) {
  const others = f.symbols.filter(x => x !== sym);
  return h("section", null,
    crumbs(trail),
    sectionHead(sym.name),
    h("p", { class: "meta" }, `${sym.kind || "symbol"}${sym.parent ? " in " + sym.parent : ""} · `,
      h("a", { href: fileHref(f.path), class: "mono", text: f.path })),
    h("div", { class: "card" },
      sym.plain ? h("p", { class: "lede", text: sym.plain }) : empty("No explanation was written for this symbol."),
      sym.technical ? [h("p", { class: "label", text: "Technical note" }), h("p", { class: "tech", text: sym.technical })] : null,
      sym.ref ? [h("p", { class: "where" }, refEl(sym.ref)), codeView(sym.ref)] : null),
    others.length ? h("div", { class: "card" }, h("h3", { text: "Other symbols in this file" }),
      h("ul", { class: "links" }, others.map(x => h("li", null, h("a", { href: fileHref(f.path, x.key), text: x.key }),
        h("span", { class: "stat", text: " " + x.kind }))))) : null);
}
export function viewMissing(r) {
  const what = r.what || "page";
  return h("section", null,
    sectionHead("Not found"),
    h("p", { class: "quiet", role: "note", text: `This walkthrough has no ${what}${r.path ? ' "' + r.path + '"' : r.module ? " in " + moduleLabel(r.module) : ""}.` }),
    h("p", null, h("a", { class: "btn", href: r.back || "#map", text: r.back ? "Back" : "Go to the map" })));
}

export function viewTours() {
  const flows = S.data.flows;
  const modTours = S.data.modules.filter(m => m.tour_stops);
  const flowCards = flows.length ? h("div", { class: "tour-cards" }, flows.map(f => {
    const failed = f.stops.filter(x => x.check === "failed").length;
    return h("article", { class: "card" },
      h("h3", { text: f.title }),
      h("p", { text: f.summary }),
      h("p", { class: "stat" }, `${f.stops.length} stops`,
        failed ? ` · ${failed} not verified against the code` : null),
      h("div", null, h("a", { class: "btn primary", href: flowHref(f.index, 0), text: "Start tour →" })));
  })) : null;
  return h("section", null,
    sectionHead("Tours", "Flows follow one path through several modules. Module tours walk the files of one module in reading order."),
    h("h3", { text: "Flows across modules" }),
    flowCards || empty("No cross-module flows in this walkthrough."),
    h("h3", { style: "margin-top:24px", text: "Module tours" }),
    modTours.length ? h("ul", { class: "modtours" }, modTours.map(m => h("li", null,
      h("span", null, h("span", { class: m.module === ROOT_MODULE ? null : "path", text: moduleLabel(m.module) }), h("span", { class: "stat", text: " · " + plural(m.tour_stops, "stop") })),
      h("a", { class: "btn sm", href: modTourHref(m.module, 0), "aria-label": "Take the tour of " + moduleLabel(m.module), text: "Take the tour →" }))))
      : empty("No module tours in this walkthrough."));
}

export function viewGlossary() {
  const g = S.data.glossary;
  return h("section", null,
    sectionHead("Glossary", "Words you will meet in this codebase, and what they mean here."),
    h("div", { class: "card" },
      g.length ? h("dl", { class: "rows" }, g.map(t => [
        h("dt", null, h("b", { class: "term", text: t.term })),
        h("dd", null, h("p", { text: t.meaning }), t.ref ? h("p", null, refEl(t.ref)) : null)]))
        : empty("No glossary entries.")));
}

export function viewFirstSteps() {
  const p = S.data.first_steps;
  return h("section", null,
    sectionHead("First steps", "Common first tasks, where to make the change, and what to copy from."),
    p.length ? h("ol", { class: "steps" }, p.map(x => h("li", { class: "card", style: "margin:0" },
      h("h3", { text: x.task }), h("p", { text: x.where }), x.ref ? refEl(x.ref) : null)))
      : empty("No first steps."));
}
