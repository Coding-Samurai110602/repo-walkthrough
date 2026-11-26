// FAKE Layer 2 (SPEC.md "Interfaces (A3)" §5) until Ashish's web/src/retrieval/search.js lands.
// Substring matching over notes and names; the score is the number of query words found.
export const __RW_FAKE__ = "search";

export async function buildSearchIndex(data) {
  const docs = [];
  const add = (kind, id, title, text, ref = null, module = null) =>
    docs.push({ kind, id, title, text: String(text || "").slice(0, 400), ref, module, hay: `${title}\n${text}`.toLowerCase() });
  const ix = data.index;
  add("overview", "overview", ix.repo, ix.overview?.summary || "");
  for (const m of ix.modules) add("module", m.module, m.module, [m.plain, m.how_it_fits].join(" "), null, m.module);
  for (const g of ix.glossary || []) add("glossary", `glossary:${g.term}`, g.term, g.meaning, g.ref || null);
  for (const part of await data.allParts()) {
    for (const fo of part.folders) add("folder", fo.path, fo.path || "(root)", fo.plain, null, part.module);
    for (const f of part.files) {
      add("file", f.path, f.path, [f.plain, f.how_it_fits].join(" "), null, part.module);
      for (const s of f.symbols || []) add("symbol", `${f.path}#${s.name}`, s.parent ? `${s.parent}.${s.name}` : s.name, s.plain, s.ref, part.module);
      if (f.note?.text) add("note", `note:${f.path}`, f.path, f.note.text, null, part.module);
    }
    (part.tour?.stops || []).forEach((st, k) =>
      add("stop", `tour:${part.tour.title}#${k + 1}`, st.title, st.explanation, st.ref, part.module));
  }
  return {
    search(query, opts = {}) {
      const words = String(query || "").toLowerCase().split(/[^\p{L}\p{N}_]+/u).filter(w => w.length > 1);
      const limit = opts.limit ?? 8;
      const out = [];
      for (const d of docs) {
        if (opts.module && d.module !== opts.module) continue;
        if (opts.kinds && !opts.kinds.includes(d.kind)) continue;
        const score = words.reduce((n, w) => n + (d.hay.includes(w) ? 1 : 0), 0);
        if (score) out.push({ kind: d.kind, id: d.id, title: d.title, text: d.text, ref: d.ref, module: d.module, score });
      }
      return out.sort((a, b) => b.score - a.score).slice(0, limit);
    },
  };
}
