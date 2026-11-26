// FAKE Layer 1 (SPEC.md "Interfaces (A3)" §4) until Ashish's web/src/retrieval/structure.js lands.
// Same methods and return shapes, done with simple loops and no index. Used by Abhishek's Layer 3
// tests. Not optimised: fine for fixtures, never shipped.
export const __RW_FAKE__ = "structure";

export async function buildStructureIndex(data) {
  const parts = await data.allParts();
  const files = new Map();      // path -> FileNote
  const moduleOfPath = new Map();
  for (const part of parts) for (const f of part.files) { files.set(f.path, f); moduleOfPath.set(f.path, part.module); }
  const edges = data.index.graph.edges;

  const hit = (f, s) => ({ name: s.name, kind: s.kind, parent: s.parent ?? null, file: f.path,
                           module: moduleOfPath.get(f.path), ref: s.ref, plain: s.plain || "" });

  function findSymbol(name, opts = {}) {
    const q = String(name || "").trim().replace(/\(\)$/, "");
    const [parent, child] = q.includes(".") ? [q.slice(0, q.lastIndexOf(".")), q.slice(q.lastIndexOf(".") + 1)] : [null, q];
    const tiers = [[], [], []];
    for (const f of files.values()) {
      if (opts.file && f.path !== opts.file) continue;
      for (const s of f.symbols || []) {
        if (opts.kind && s.kind !== opts.kind) continue;
        if (!parent && s.name === q) tiers[0].push(hit(f, s));
        else if (parent && s.name === child && s.parent === parent) tiers[1].push(hit(f, s));
        else if (s.name.toLowerCase() === child.toLowerCase() &&
                 (!parent || (s.parent || "").toLowerCase() === parent.toLowerCase())) tiers[2].push(hit(f, s));
      }
    }
    return tiers.flat().slice(0, 20);
  }

  function importPath(from, to, level = "file") {
    const next = level === "module"
      ? (n) => edges.filter(e => e.from === n).map(e => e.to)
      : (n) => files.get(n)?.imports || [];
    const known = level === "module" ? data.index.modules.some(m => m.module === from) : files.has(from);
    if (!known) return null;
    if (from === to) return [from];
    const prev = new Map([[from, null]]);
    let frontier = [from];
    for (let hop = 0; hop < 12 && frontier.length; hop++) {
      const nextFrontier = [];
      for (const n of frontier) for (const m of next(n)) {
        if (prev.has(m)) continue;
        prev.set(m, n);
        if (m === to) {
          const path = [m];
          for (let p = n; p !== null; p = prev.get(p)) path.unshift(p);
          return path;
        }
        nextFrontier.push(m);
      }
      frontier = nextFrontier;
    }
    return null;
  }

  return {
    findSymbol,
    importsOf: (p) => [...(files.get(p)?.imports || [])],
    importersOf: (p) => [...(files.get(p)?.imported_by || [])],
    moduleOf: (p) => moduleOfPath.get(p) ?? null,
    moduleImports: (m) => edges.filter(e => e.from === m).map(e => ({ to: e.to, count: e.count })),
    moduleImporters: (m) => edges.filter(e => e.to === m).map(e => ({ from: e.from, count: e.count })),
    importPath,
    fileFacts(p) {
      const f = files.get(p);
      if (!f) return null;
      return { path: f.path, module: moduleOfPath.get(p), language: f.language, lines: f.lines,
               explained: f.explained, symbols: (f.symbols || []).map(s => hit(f, s)),
               imports: [...(f.imports || [])], imported_by: [...(f.imported_by || [])] };
    },
  };
}
