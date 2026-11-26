// FAKE WalkthroughData (SPEC.md "Interfaces (A3)" §2) until web/src/data/ lands.
// Two sources:
//   loadSampleWalkthrough()          the committed sample (web/public/dev-data/sample-v2*.json):
//                                    research-assistant-rag, 14 modules, placeholder notes
//   walkthroughFromMap(map, opts)    any repo map v2 (web/scanner-fixtures/*.map.json.gz) as a
//                                    structure-complete walkthrough with empty notes. Follows the A3
//                                    symbol rule: every scanner symbol for every file.
// Same shape as the real thing, so code written against it works unchanged when the real one lands.
export const __RW_FAKE__ = "walkthrough-data";

/**
 * @param {object} index  Data v2 index
 * @param {(file: string) => Promise<object>} loadPart  loads a part by its file name
 * @param {{id: string, fileText?: (path: string) => Promise<string|null>, offline?: boolean}} opts
 */
export function makeWalkthroughData(index, loadPart, { id, fileText, offline = false }) {
  const cache = new Map();
  const byModule = new Map(index.parts.map(p => [p.module, p.file]));
  const part = (module) => {
    const file = byModule.get(module);
    if (!file) return Promise.reject(new Error(`No part for module ${module}`));
    if (!cache.has(file)) cache.set(file, loadPart(file));
    return cache.get(file);
  };
  let all = null;
  return {
    id, index, offline,
    part,
    allParts: () => (all ??= Promise.all(index.parts.map(p => part(p.module)))),
    fileText: fileText || (async () => null),
  };
}

/** The committed sample. In the browser it fetches from /dev-data/; pass fetchJson to load it elsewhere. */
export async function loadSampleWalkthrough({ base = "/dev-data/", fetchJson, withCode = false } = {}) {
  const get = fetchJson || (async (name) => {
    const r = await fetch(base + name);
    if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
    return r.json();
  });
  const index = await get("sample-v2.json");
  const fileText = withCode ? rawFileText(index) : undefined;
  return makeWalkthroughData(index, get, { id: "sample", fileText });
}

/** Code at the commit from raw.githubusercontent.com (network). Off unless asked for. */
function rawFileText(index) {
  return async (path) => {
    try {
      const enc = path.split("/").map(encodeURIComponent).join("/");
      const r = await fetch(`https://raw.githubusercontent.com/${index.source}/${index.commit}/${enc}`, { credentials: "omit" });
      return r.ok ? await r.text() : null;
    } catch { return null; }
  };
}

const EXPLAINED = { full: "full", summary: "summary", skip: "skipped" };

/**
 * A structure-complete walkthrough from a repo map v2, with empty notes.
 * @param {object} map  repo map v2 (scan.py output)
 * @param {{source?: string, commit?: string, id?: string, files?: Map<string, string>}} [opts]
 *        files: optional path -> text, served by fileText() (tests)
 */
export function walkthroughFromMap(map, opts = {}) {
  const source = opts.source || `fixture/${map.root_name}`;
  const commit = opts.commit || "0".repeat(40);
  const id = opts.id || `fixture:${map.root_name}`;
  const files = map.files, moduleIds = Object.keys(map.modules);
  const partName = (i) => `fixture.part-${String(i + 1).padStart(3, "0")}.json`;
  const modOf = (p) => files[p]?.module;

  const parts = new Map();
  moduleIds.forEach((mod, i) => {
    const m = map.modules[mod];
    const members = Object.values(files).filter(f => f.module === mod);
    const fileNotes = members.map(f => ({
      path: f.path, language: f.language, kind: f.kind, lines: f.lines, sha: f.sha,
      explained: EXPLAINED[f.explain] || "skipped", skip_reason: f.skip_reason ?? null,
      plain: "", how_it_fits: "", technical: "",
      symbols: (f.symbols || []).map(s => ({
        name: s.name, kind: s.kind, parent: s.parent ?? null,
        ref: { file: f.path, start_line: s.line, end_line: Math.max(s.line, s.end_line ?? s.line) },
        plain: "", technical: "",
      })),
      imports: [...(f.imports_internal || [])], imported_by: [...(f.imported_by || [])],
      unresolved: (f.unresolved || []).map(u => ({ ...u })), gotchas: [],
    }));
    const folders = (m.folders || []).filter(p => map.folders[p]).map(p => {
      const fo = map.folders[p];
      return { path: fo.path, parent: fo.parent ?? null, subfolders: [...(fo.subfolders || [])],
               files: [...(fo.files || [])], plain: "", technical: "" };
    });
    const order = (m.tour_order || []).filter(p => files[p] && files[p].lines > 0);
    const stops = order.slice(0, 12).map(p => {
      const f = files[p];
      const sym = (f.symbols || [])[0];
      return {
        title: sym ? `${p} · ${sym.name}` : p, explanation: "", technical: "",
        ref: sym ? { file: p, start_line: sym.line, end_line: Math.max(sym.line, sym.end_line ?? sym.line) }
                 : { file: p, start_line: 1, end_line: Math.min(f.lines, 80) },
        symbol: sym ? sym.name : null, module: mod, check: "unchecked", check_reason: null,
      };
    });
    const fileEdges = (map.edges || [])
      .filter(e => modOf(e.from) === mod || modOf(e.to) === mod)
      .map(e => {
        const other = modOf(e.from) === mod ? modOf(e.to) : modOf(e.from);
        return { from: e.from, to: e.to, external_module: other === mod ? null : other };
      });
    parts.set(partName(i), {
      schema_version: 2, module: mod, folders, files: fileNotes,
      tour: stops.length ? { kind: "module", module: mod, title: `Tour of ${mod}`, summary: "", stops,
                             also_in_module: order.slice(12) } : null,
      file_edges: fileEdges,
    });
  });

  const counts = new Map();
  for (const e of map.edges || []) {
    const a = modOf(e.from), b = modOf(e.to);
    if (!a || !b || a === b) continue;
    const k = a + "\u0000" + b;
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  const index = {
    schema_version: 2, repo: map.root_name, source, visibility: "public", commit,
    generated_at: "fixture", model: "none (fixture)",
    stats: { files_explained: 0, files_summarized: 0, files_skipped: 0, folders: Object.keys(map.folders).length,
             modules: moduleIds.length, module_tours: 0, flows: 0, unsupported_stops: 0, tokens: 0, seconds: 0 },
    tree: map.tree || "",
    graph: {
      nodes: moduleIds.map(mod => ({ id: mod, files: Object.values(files).filter(f => f.module === mod).length,
                                     code_lines: map.modules[mod].code_lines || 0, isolated: !!map.modules[mod].isolated })),
      edges: [...counts].map(([k, count]) => { const [from, to] = k.split("\u0000"); return { from, to, count }; }),
    },
    overview: { summary: "", stack: [], how_to_run: [] },
    directories: [], glossary: [], first_steps: [],
    modules: moduleIds.map((mod, i) => {
      const m = map.modules[mod];
      const p = parts.get(partName(i));
      return { module: mod, plain: "", how_it_fits: "", technical: "", entry_files: [...(m.entry_files || [])],
               file_count: p.files.length, code_lines: m.code_lines || 0, isolated: !!m.isolated,
               part: partName(i), tour_stops: p.tour ? p.tour.stops.length : 0 };
    }),
    flows: [], unsupported: [],
    parts: moduleIds.map((mod, i) => ({ module: mod, file: partName(i) })),
  };
  const text = opts.files;
  return makeWalkthroughData(index, async (name) => parts.get(name), {
    id, fileText: text ? async (p) => text.get(p) ?? null : undefined,
  });
}

/** Browser only: a fixture map from /scanner-fixtures/<name>.map.json.gz (Vite serves web/ in dev). */
export async function loadFixtureWalkthrough(name) {
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(name)) throw new Error(`Bad fixture name: ${name}`);
  const r = await fetch(`/scanner-fixtures/${name}.map.json.gz`);
  if (!r.ok) throw new Error(`fixture ${name}: HTTP ${r.status}`);
  const meta = await (await fetch(`/scanner-fixtures/${name}.meta.json`)).json();
  // Vite's dev server sends .gz files with Content-Encoding: gzip, so the browser may already have
  // decompressed them. Gunzip only if the bytes still start with gzip's magic number.
  const bytes = new Uint8Array(await r.arrayBuffer());
  const gz = bytes[0] === 0x1f && bytes[1] === 0x8b;
  const text = gz ? await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text()
                  : new TextDecoder().decode(bytes);
  return walkthroughFromMap(JSON.parse(text), { source: meta.source, commit: meta.commit, id: `fixture:${name}` });
}
