// web/src/retrieval/search.js — Layer 2: keyword search (SPEC.md "Interfaces (A3)" §5).
// An in-browser inverted index over the published notes and names, scored with BM25. No AI and no
// network beyond data.part(), so it works offline once the walkthrough is saved. Called by retrieve()
// (web/src/retrieval/index.js) and by the Layer 3 tools (web/src/answerer/tools.js).
//
// Documents, one per thing a reader could ask about (SearchHit.kind):
//   overview  index.overview (summary, stack, how to run), first steps and the directory guide
//   module    a ModuleSummary (plain, how_it_fits, technical, entry files)
//   folder    a FolderNote
//   file      a FileNote (plain, how_it_fits, technical, gotchas)
//   symbol    a SymbolNote; its title is "Parent.name"
//   stop      a stop of a module tour or a flow (with the tour's title and summary)
//   glossary  a glossary term
//   note      a creator note on a module, file or stop (text and author)
// Words are split on camelCase, snake_case, kebab-case, dots and slashes, so "ExecuteC" is found by
// "execute", "find_symbol" by "find symbol", and "command.go" by "command". The whole compound is kept
// as a word too. Text is NFC-normalised; words are capped at MAX_WORD characters.
//
// Offline reuse: save() gives plain JSON; buildSearchIndex(data, {saved}) reuses it only when it was
// built from exactly the same documents (a fingerprint of every indexed text) by the same tokenizer
// version, and rebuilds otherwise. A damaged save is never trusted: it's checked entry by entry.
// Rebuilding Django takes ~0.2 s, so a save is an optimisation, never required.

export const DEFAULT_LIMIT = 8;
export const TEXT_CHARS = 400;
export const MAX_WORD = 64;
export const TOKENIZER_VERSION = 2;        // bump whenever tokenize() or stem() changes
const SAVE_VERSION = `s1.t${TOKENIZER_VERSION}`;
const K1 = 1.2, B = 0.75, TITLE_WEIGHT = 3;

const STOP = new Set(("a an and are as at be but by can do does for from has have how i if in into is it its " +
  "me my of on or so that the their them then there these this those to was we what when where which who " +
  "why will with you your").split(" "));

/** Lowercase words of a text, with compounds split and kept, stop words dropped, light stemming. */
export function tokenize(text) {
  const out = [];
  const s = String(text ?? "").normalize("NFC");
  for (const raw of s.match(/[\p{L}\p{M}\p{N}_$.\/-]+/gu) || []) {
    const compound = raw.replace(/^[._\/-]+|[._\/-]+$/g, "");
    if (!compound) continue;
    const parts = compound
      .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, "$1 $2")          // camelCase → camel Case
      .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, "$1 $2")           // HTTPServer → HTTP Server
      .split(/[\s_$.\/-]+/u)
      .map(w => w.toLowerCase())
      .filter(Boolean);
    const whole = compound.toLowerCase();
    if (parts.length > 1 && whole.length <= MAX_WORD) add(out, whole);
    for (const w of parts) add(out, w.slice(0, MAX_WORD));
  }
  return out;
}
function add(out, w) {
  if (w.length < 2 && !/\p{N}/u.test(w)) return;
  if (STOP.has(w)) return;
  out.push(stem(w));
}
/**
 * A light English stemmer, so a word and its usual forms meet:
 * import/imports/imported/importing, cache/cached/caching, parse/parsed/parsing, create/created,
 * query/queries, entry/entries, cookie/cookies, alias/aliases, class/classes. Words with digits or
 * non-Latin letters are left alone.
 */
export function stem(word) {
  let w = word;
  if (w.length < 4 || !/^[a-z]+$/.test(w)) return w;
  if (w.endsWith("sses")) w = w.slice(0, -2);
  else if (w.endsWith("ies") && w.length > 4) w = w.slice(0, -3) + "i";
  else if (/(?:ss|sh|ch|x|z)es$/.test(w)) w = w.slice(0, -2);
  else if (w.endsWith("s") && !/(?:ss|us|is|as)$/.test(w)) w = w.slice(0, -1);
  if (w.length > 5 && w.endsWith("ing")) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith("ed") && !w.endsWith("eed")) w = w.slice(0, -2);
  if (w.length > 3 && w.endsWith("y")) w = w.slice(0, -1) + "i";
  if (w.length > 3 && w.endsWith("e") && !w.endsWith("ee")) w = w.slice(0, -1);
  return w;
}

const join = (...xs) => xs.map(x => (typeof x === "string" ? x : Array.isArray(x) ? x.map(textOf).join(" ") : textOf(x)))
  .filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
function textOf(x) {
  if (x == null) return "";
  if (typeof x === "string") return x;
  if (typeof x === "object") return Object.values(x).filter(v => typeof v === "string").join(" ");
  return String(x);
}
const cut = (s) => (s.length <= TEXT_CHARS ? s : s.slice(0, TEXT_CHARS - 1).trimEnd() + "…");
const isRef = (r) => r && typeof r === "object" && typeof r.file === "string";
const copyRef = (r) => (isRef(r) ? { file: r.file, start_line: r.start_line, end_line: r.end_line } : null);
const obj = (x) => (x && typeof x === "object" ? x : null);
const str = (x) => (typeof x === "string" ? x : "");

/** Parts that load; one missing part (e.g. offline, not saved) doesn't lose the rest. */
async function loadParts(data) {
  const list = Array.isArray(data.index?.parts) ? data.index.parts : null;
  if (list && typeof data.part === "function") {
    const settled = await Promise.allSettled(list.map(p => data.part(p.module)));
    return settled.filter(r => r.status === "fulfilled").map(r => r.value);
  }
  try { return (await data.allParts()) || []; } catch { return []; }
}

/** Every searchable document in a walkthrough, in a stable order. */
async function collect(data) {
  const docs = [];
  const seen = new Set();
  const put = (kind, id, title, text, ref, module, extra = "") => {
    if (seen.has(id)) return;
    seen.add(id);
    docs.push({ kind, id, title: String(title || id), text: cut(text), ref: copyRef(ref),
                module: module || null, body: `${text} ${extra}` });
  };
  const ix = obj(data.index) || {};
  const ov = obj(ix.overview) || {};
  put("overview", "overview", str(ix.repo) || "Overview",
      join(ov.summary, ov.stack, ov.how_to_run, (ix.first_steps || []).map(s => join(obj(s)?.task, obj(s)?.where))),
      null, null, join((ix.directories || []).map(d => join(obj(d)?.path, obj(d)?.purpose))));
  for (const g of ix.glossary || []) {
    if (obj(g) && str(g.term)) put("glossary", `glossary:${g.term}`, g.term, join(g.meaning), g.ref, null);
  }
  for (const m of ix.modules || []) {
    if (!obj(m) || !str(m.module)) continue;
    put("module", `module:${m.module}`, m.module, join(m.plain, m.how_it_fits, m.technical), null, m.module,
        join(m.entry_files));
    putNote(m.note, `note:module:${m.module}`, `Note on ${m.module}`, null, m.module);
  }
  function putNote(note, id, title, ref, module) {
    const n = obj(note);
    if (n && str(n.text)) put("note", id, title, join(n.text), ref, module, str(n.author));
  }
  const addTour = (tour, idBase, module) => {
    const t = obj(tour);
    if (!t) return;
    (Array.isArray(t.stops) ? t.stops : []).forEach((stop, k) => {
      const st = obj(stop);
      if (!st) return;
      const id = `${idBase}#${k + 1}`;
      const mod = str(st.module) || module || str(t.module) || null;
      put("stop", id, str(st.title) || `${str(t.title) || "Tour"}, stop ${k + 1}`, join(st.explanation, st.technical),
          st.ref, mod, join(t.title, t.summary, st.symbol, obj(st.ref)?.file));
      putNote(st.note, `note:${id}`, `Note on ${str(st.title) || id}`, st.ref, mod);
    });
  };
  for (const part of await loadParts(data)) {
    const p = obj(part);
    if (!p) continue;
    const mod = str(p.module) || null;
    for (const folder of p.folders || []) {
      const fo = obj(folder);
      if (fo) put("folder", `folder:${str(fo.path)}`, str(fo.path) || "(root)", join(fo.plain, fo.technical), null, mod);
    }
    for (const file of p.files || []) {
      const f = obj(file);
      if (!f || !str(f.path)) continue;
      put("file", `file:${f.path}`, f.path, join(f.plain, f.how_it_fits, f.technical, f.gotchas), null, mod);
      for (const sym of f.symbols || []) {
        const s = obj(sym);
        if (!s || !str(s.name)) continue;
        const title = s.parent ? `${s.parent}.${s.name}` : s.name;
        put("symbol", `symbol:${f.path}#${title}:${obj(s.ref)?.start_line ?? ""}`, title, join(s.plain, s.technical),
            s.ref, mod, join(f.path, s.kind));
      }
      putNote(f.note, `note:file:${f.path}`, `Note on ${f.path}`, null, mod);
    }
    addTour(p.tour, `tour:module:${mod ?? ""}`, mod);
  }
  (ix.flows || []).forEach((flow, i) => addTour(flow, `tour:flow:${i}`, null));
  return docs;
}

/** A 53-bit hash (cyrb53) of every indexed text, so a save from other notes is never reused. */
function fingerprint(docs) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  const feed = (s) => {
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 2654435761);
      h2 = Math.imul(h2 ^ c, 1597334677);
    }
  };
  for (const d of docs) feed(`${d.kind}\u0001${d.id}\u0001${d.title}\u0001${d.module ?? ""}\u0001${JSON.stringify(d.ref)}\u0001${d.body}\u0002`);
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return String(4294967296 * (2097151 & h2) + (h1 >>> 0));
}

/** Postings and lengths for a list of documents. A title word counts TITLE_WEIGHT once, however often. */
function indexDocs(docs) {
  const postings = new Map();           // term -> [docIndex, weightedTf, docIndex, weightedTf, ...]
  const lengths = new Float64Array(docs.length);
  docs.forEach((d, i) => {
    const tf = new Map();
    for (const t of new Set(tokenize(d.title))) tf.set(t, TITLE_WEIGHT);
    for (const t of tokenize(d.body)) tf.set(t, (tf.get(t) || 0) + 1);
    let len = 0;
    for (const [t, n] of tf) {
      len += n;
      let list = postings.get(t);
      if (!list) postings.set(t, (list = []));
      list.push(i, n);
    }
    lengths[i] = len;
  });
  return { postings, lengths };
}

/** The saved postings and lengths, if they are well formed for these docs; otherwise null. */
function fromSaved(saved, docs, print) {
  try {
    if (!obj(saved) || saved.version !== SAVE_VERSION || saved.fingerprint !== print) return null;
    if (!Array.isArray(saved.lengths) || saved.lengths.length !== docs.length || !Array.isArray(saved.terms)) return null;
    const N = docs.length;
    const lengths = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const l = saved.lengths[i];
      if (typeof l !== "number" || !Number.isFinite(l) || l < 0) return null;
      lengths[i] = l;
    }
    const postings = new Map();
    for (const entry of saved.terms) {
      if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== "string" || !Array.isArray(entry[1])) return null;
      const [t, list] = entry;
      if (list.length % 2 || postings.has(t)) return null;
      for (let k = 0; k < list.length; k += 2) {
        if (!Number.isInteger(list[k]) || list[k] < 0 || list[k] >= N) return null;
        if (typeof list[k + 1] !== "number" || !Number.isFinite(list[k + 1]) || list[k + 1] <= 0) return null;
      }
      postings.set(t, list.slice());
    }
    return { postings, lengths };
  } catch { return null; }
}

function makeIndex(docs, postings, lengths, print, reused) {
  const N = docs.length;
  let total = 0;
  for (const l of lengths) total += l;
  const avg = N && total ? total / N : 1;

  /**
   * @param {string} query
   * @param {{limit?: number, module?: string, kinds?: string[]}} [opts]
   * @returns {{kind: string, id: string, title: string, text: string, ref: object|null, module: string|null, score: number}[]}
   */
  function search(query, opts = {}) {
    const n = Number(opts?.limit);
    const limit = Number.isInteger(n) && n > 0 ? n : DEFAULT_LIMIT;
    const kinds = Array.isArray(opts?.kinds) && opts.kinds.length ? new Set(opts.kinds) : null;
    const terms = [...new Set(tokenize(query))];
    if (!terms.length || !N) return [];
    const scores = new Map();
    for (const t of terms) {
      const list = postings.get(t);
      if (!list) continue;
      const df = list.length / 2;
      const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
      for (let k = 0; k < list.length; k += 2) {
        const i = list[k], tf = list[k + 1];
        const d = docs[i];
        if (opts?.module && d.module !== opts.module) continue;
        if (kinds && !kinds.has(d.kind)) continue;
        const s = idf * (tf * (K1 + 1)) / (tf + K1 * (1 - B + B * lengths[i] / avg));
        scores.set(i, (scores.get(i) || 0) + s);
      }
    }
    return [...scores]
      .sort((a, b) => b[1] - a[1] || a[0] - b[0])
      .slice(0, limit)
      .map(([i, s]) => {
        const d = docs[i];
        return { kind: d.kind, id: d.id, title: d.title, text: d.text, ref: copyRef(d.ref), module: d.module,
                 score: Math.round(s * 1000) / 1000 };
      });
  }

  /** Plain JSON for the offline copy; pass it back as buildSearchIndex(data, {saved}). */
  function save() {
    return { version: SAVE_VERSION, fingerprint: print, lengths: Array.from(lengths),
             terms: [...postings].map(([t, list]) => [t, list.slice()]) };   // copies, not the live arrays
  }

  return { search, save, size: N, reused };
}

/**
 * @param {{index: object, part?: (m: string) => Promise<object>, allParts: () => Promise<object[]>}} data  WalkthroughData
 * @param {{saved?: object}} [opts]  a previous save(); reused only if it matches these exact notes
 * @returns {Promise<{search: Function, save: Function, size: number, reused: boolean}>} SearchIndex
 */
export async function buildSearchIndex(data, opts = {}) {
  const docs = await collect(data);
  const print = fingerprint(docs);
  const old = opts.saved ? fromSaved(opts.saved, docs, print) : null;
  const { postings, lengths } = old || indexDocs(docs);
  for (const d of docs) delete d.body;      // only needed to build
  return makeIndex(docs, postings, lengths, print, !!old);
}
