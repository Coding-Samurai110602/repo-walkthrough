// web/src/retrieval/structure.js — Layer 1: structural facts (SPEC.md "Interfaces (A3)" §4).
// Every lookup is built once from data.allParts() and the index's module graph. No AI and no network
// beyond data.part(). All methods are synchronous after the build, and return fresh arrays and objects,
// so a caller can't change the index by editing a result.
// Called by retrieve() (web/src/retrieval/index.js) and by the Layer 3 tools (web/src/answerer/tools.js).
//
// Paths are compared after the same normalisation as checkCitation (web/src/ai/grounding.js normPath,
// the port of check.norm_path): trimmed, leading and trailing slashes removed, leading "./" removed.

/** @typedef {{file: string, start_line: number, end_line: number}} Ref */
/** @typedef {{name: string, kind: string, parent: string|null, file: string, module: string,
 *             ref: Ref|null, plain: string}} SymbolHit   ref is null only when the data has none */

export const MAX_SYMBOL_HITS = 20;
export const MAX_HOPS = 12;

export function normPath(path) {
  let p = String(path ?? "").trim().replace(/^\/+|\/+$/g, "");
  while (p.startsWith("./")) p = p.slice(2);
  return p;
}

/** A symbol name as a reader or model might write it: `ExecuteC()`, `def foo`, `` `Command.Execute` ``. */
function cleanName(name) {
  return String(name ?? "").trim()
    .replace(/^`+|`+$/g, "")
    .replace(/^(?:def|class|func|function|fn|type|struct|interface|enum|method)\s+/i, "")
    .replace(/\s*\(\s*\)$/, "")
    .trim();
}

const push = (map, key, value) => { const list = map.get(key); if (list) list.push(value); else map.set(key, [value]); };
const copyRef = (r) => (r && typeof r === "object" ? { file: r.file, start_line: r.start_line, end_line: r.end_line } : null);
const copyHit = (h) => ({ ...h, ref: copyRef(h.ref) });

/**
 * @param {{index: object, allParts: () => Promise<object[]>}} data  WalkthroughData
 * @returns {Promise<object>} StructureIndex
 */
export async function buildStructureIndex(data) {
  const parts = await data.allParts();
  const files = new Map();          // path -> FileNote
  const moduleOfPath = new Map();   // path -> module id
  const symbolsOf = new Map();      // path -> SymbolHit[] (file order)
  const byName = new Map();         // exact name -> SymbolHit[]
  const byQualified = new Map();    // "Parent.name" -> SymbolHit[]
  const byLower = new Map();        // lowercased name and lowercased "Parent.name" -> SymbolHit[]
  const byShort = new Map();        // lowercased last segment of a name -> SymbolHit[] (for "pkg.Name")
  const importsOfPath = new Map();  // path -> [path]
  const importersOfPath = new Map();

  // A path listed in two parts keeps the last copy, the same rule as the Layer 3 toolbox
  // (web/src/answerer/tools.js), so both report the same module for it.
  const entries = new Map();        // path -> {f, module}
  for (const part of parts || []) {
    for (const f of part?.files || []) {
      const path = normPath(f?.path);
      if (path) entries.set(path, { f, module: part.module });
    }
  }
  for (const [path, { f, module }] of entries) {
    files.set(path, f);
    moduleOfPath.set(path, module);
    const hits = [];
    for (const s of f.symbols || []) {
      if (!s || typeof s.name !== "string" || !s.name) continue;
      // The ref is the scanner's, or null: never made up (AGENTS.md "refs filled by code").
      const h = { name: s.name, kind: s.kind || "", parent: s.parent ?? null, file: path, module,
                  ref: copyRef(s.ref) ?? null, plain: s.plain || "" };
      hits.push(h);
      push(byName, s.name, h);
      push(byLower, s.name.toLowerCase(), h);
      const short = s.name.includes(".") ? s.name.slice(s.name.lastIndexOf(".") + 1) : null;
      if (short) push(byShort, short.toLowerCase(), h);
      if (h.parent) {
        const q = `${h.parent}.${h.name}`;
        push(byQualified, q, h);
        push(byLower, q.toLowerCase(), h);
      }
      push(byShort, s.name.toLowerCase(), h);
    }
    symbolsOf.set(path, hits);
    importsOfPath.set(path, unique((f.imports || []).map(normPath)));
  }
  // imported_by from the data, completed from the import edges (both directions agree after this).
  const importerSets = new Map();
  for (const [path, f] of files) importerSets.set(path, new Set(unique((f.imported_by || []).map(normPath))));
  for (const [from, tos] of importsOfPath) {
    for (const to of tos) {
      if (!importerSets.has(to)) importerSets.set(to, new Set());
      importerSets.get(to).add(from);
    }
  }
  for (const [path, set] of importerSets) importersOfPath.set(path, [...set]);

  // Module graph, from index.graph.edges (counts are file-level import edges between modules).
  const moduleIds = new Set([...(data.index?.modules || []).map(m => m.module), ...(data.index?.graph?.nodes || []).map(n => n.id)]);
  const modOut = new Map(), modIn = new Map();
  for (const e of data.index?.graph?.edges || []) {
    if (!e || e.from === e.to) continue;
    push(modOut, e.from, { to: e.to, count: e.count || 0 });
    push(modIn, e.to, { from: e.from, count: e.count || 0 });
    moduleIds.add(e.from); moduleIds.add(e.to);
  }
  const byCount = (a, b) => b.count - a.count || String(a.to ?? a.from).localeCompare(String(b.to ?? b.from));
  for (const list of modOut.values()) list.sort(byCount);
  for (const list of modIn.values()) list.sort(byCount);

  // Within a tier, top-level symbols come before methods and nested ones (as check.find_symbol does),
  // then file order.
  const topFirst = (list) => (list ? [...list].sort((a, b) => (a.parent ? 1 : 0) - (b.parent ? 1 : 0)) : list);

  function findSymbol(name, opts = {}) {
    const raw = String(name ?? "").trim();
    const clean = cleanName(raw);
    if (!raw && !clean) return [];
    // The raw query first, so a name that really contains backticks, "()" or a leading word like
    // "Type Aliases" is found; then the cleaned one, for how readers and models write names.
    const queries = raw === clean || !clean ? [raw] : [raw, clean];
    const file = opts.file ? normPath(opts.file) : null;
    const keep = (h) => (!file || h.file === file) && (!opts.kind || h.kind === opts.kind);
    const out = [], seen = new Set();
    const add = (list) => {
      for (const h of topFirst(list) || []) {
        if (out.length >= MAX_SYMBOL_HITS) return;
        if (seen.has(h) || !keep(h)) continue;
        seen.add(h); out.push(copyHit(h));
      }
    };
    for (const q of queries) add(byName.get(q));                  // 1. exact name
    for (const q of queries) add(byQualified.get(q));             // 2. "Parent.name"
    for (const q of queries) add(byLower.get(q.toLowerCase()));   // 3. case-insensitive, name or Parent.name
    // 4. Only when nothing matched: "pkg.Name" or "module.Class" where the prefix isn't the parent,
    //    by the last segment alone (check.find_symbol's fallback to the short name).
    if (!out.length) for (const q of queries) {
      const dot = q.lastIndexOf(".");
      if (dot > 0 && dot < q.length - 1) add(byShort.get(q.slice(dot + 1).toLowerCase()));
    }
    return out;
  }

  function importPath(from, to, level = "file") {
    const isModule = level === "module";
    const a = isModule ? String(from ?? "") : normPath(from);
    const b = isModule ? String(to ?? "") : normPath(to);
    const known = (n) => (isModule ? moduleIds.has(n) : files.has(n));
    if (!known(a) || !known(b)) return null;
    if (a === b) return [a];
    const next = isModule ? (n) => (modOut.get(n) || []).map(e => e.to) : (n) => importsOfPath.get(n) || [];
    const prev = new Map([[a, null]]);
    let frontier = [a];
    for (let hop = 0; hop < MAX_HOPS && frontier.length; hop++) {
      const nextFrontier = [];
      for (const n of frontier) {
        for (const m of next(n)) {
          if (prev.has(m)) continue;
          prev.set(m, n);
          if (m === b) {
            const chain = [m];
            for (let p = n; p !== null; p = prev.get(p)) chain.unshift(p);
            return chain;
          }
          nextFrontier.push(m);
        }
      }
      frontier = nextFrontier;
    }
    return null;
  }

  return {
    findSymbol,
    importsOf: (p) => [...(importsOfPath.get(normPath(p)) || [])],
    importersOf: (p) => [...(importersOfPath.get(normPath(p)) || [])],
    moduleOf: (p) => moduleOfPath.get(normPath(p)) ?? null,
    moduleImports: (m) => (modOut.get(m) || []).map(e => ({ ...e })),
    moduleImporters: (m) => (modIn.get(m) || []).map(e => ({ ...e })),
    importPath,
    fileFacts(p) {
      const path = normPath(p);
      const f = files.get(path);
      if (!f) return null;
      return { path, module: moduleOfPath.get(path), language: f.language ?? null, lines: f.lines ?? null,
               explained: f.explained ?? null, symbols: (symbolsOf.get(path) || []).map(copyHit),
               imports: [...(importsOfPath.get(path) || [])], imported_by: [...(importersOfPath.get(path) || [])] };
    },
  };
}

/** Non-empty values, first occurrence kept, in order. */
function unique(list) {
  return [...new Set(list.filter(Boolean))];
}
