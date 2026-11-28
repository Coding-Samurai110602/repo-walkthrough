// web/src/retrieval/index.js — retrieve(): Layers 1 and 2 combined (SPEC.md "Interfaces (A3)" §6).
// Turns a repo-wide question into a small, prompt-ready context: FACTS from Layer 1 (structure.js),
// then NOTES from Layer 2 (search.js), within budgetChars. No AI. The router (web/src/chat/router.js)
// sends that context on-device when it fits and needsTools is false, and otherwise asks the Layer 3
// cloud answerer, which has tools (SPEC.md "Chat panel", routing table).
//
// What it looks for in the question, by code:
//   names     `backticked`, file paths, name() calls, camelCase / snake_case / dotted identifiers, and
//             capitalised words that aren't the first word of a sentence
//   imports   "import", "depend", "use" + a file or module → importers / imports facts
//   paths     "from A to B", "path", "chain", "reach", "connect" with two files or modules → importPath
//   modules   a module id named in the question, or "this module" → module import counts
//   on screen "this file", "here", or no name at all → the facts of the file the reader is looking at
// needsTools is set when Layers 1–2 can't answer: questions that need the code itself (how something
// runs, who calls or uses a symbol, where something is referenced), a named symbol or file that isn't
// in the walkthrough, a question about a symbol's imports (there's no call graph), or when the facts
// asked for don't fit the budget. It's decided from what was kept in the context, not from what was
// found, so a tight budget can't produce "enough" with nothing to show.
//
// The context's only refs are the scanner's refs (symbols, tour stops, glossary): every one quoted in
// the context is in `refs`, and nothing else is. Ref-shaped text inside notes ("see a.go:1-9") is
// rewritten to "a.go lines 1-9", so prose can't smuggle in a citable range. Whole files are never refs:
// checkCitation checks files, so a whole-file ref would let any range in that file pass.
import { normPath } from "./structure.js";

export const MAX_NAMES = 6;
export const LIST_CAP = 12;           // files listed per imports / importers fact
export const MAX_QUESTION = 2000;     // longer questions are cut: every pattern below stays cheap
const SYMBOLS_PER_NAME = 3;
const HITS = 8;
const DEFAULT_BUDGET = 8000;

/** @typedef {{file: string, start_line: number, end_line: number}} Ref */
/** @typedef {{kind: "symbol"|"imports"|"importers"|"module"|"path"|"file", text: string, refs: Ref[]}} Fact */

const refText = (r) => `${r.file}:${r.start_line}-${r.end_line}`;
const isRef = (r) => r && typeof r.file === "string" && r.file && !/\s/.test(r.file) &&
  Number.isInteger(r.start_line) && Number.isInteger(r.end_line);
/** Prose for the prompt: one line, ref-shaped text defused, cut to n characters. */
const prose = (s, n = 220) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim()
    .replace(/([\w./-]+):(\d+)(?:-(\d+))?/g, (m, f, a, b) => `${f} line${b ? "s" : ""} ${a}${b ? "-" + b : ""}`);
  return t.length <= n ? t : t.slice(0, n - 1).trimEnd() + "…";
};
/** A name from the data (file, module, symbol): one line, so it can't fake a header. */
const name1 = (s) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
const listed = (xs) => {
  const ys = xs.map(name1);
  return ys.length <= LIST_CAP ? ys.join(", ") : `${ys.slice(0, LIST_CAP).join(", ")} and ${ys.length - LIST_CAP} more`;
};

const EXT = "(?:go|py|pyi|js|jsx|mjs|cjs|ts|tsx|rb|rs|java|kt|kts|swift|c|h|cc|cpp|hpp|cs|php|scala|ex|exs|erl|hs|lua|sh|bash|zsh|md|mdx|rst|txt|json|yaml|yml|toml|ini|cfg|xml|html|css|scss|sql|proto|gradle|vue|svelte|dart|r|jl|m|mm|pl|ipynb|lock|mod|sum|env|conf)";
const PATH_RE = new RegExp(String.raw`(?:^|[\s\x60'"(])((?:[\w.-]+\/)*[\w-][\w.-]*\.${EXT})(?=$|[\s\x60'"),:;?!]|\.(?:\s|$))`, "gi");
const DIR_RE = /(?:^|[\s`'"(])((?:[\w.-]+\/)+)(?=$|[\s`'"),:;?!.])/g;
const IDENT_RE = /\b([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)(\s*\(\))?/g;
const ENDS_WITH_EXT = new RegExp(String.raw`\.${EXT}$`, "i");
const COMMON = new Set(("how what why where when who which whose does do did is are was were the this that these those file " +
  "files module modules function functions class classes method methods code repo repository import imports imported " +
  "use uses used call calls called work works there here from into with about between path chain reach get and or of " +
  "to in on for a an it its me my show tell explain find list all every each other more most can could would should " +
  "please help summarize summarise give describe compare api i im ok okay yes no not also just any some").split(" "));
const NOT_CODE = /^(?:e\.g|i\.e|etc|vs|a\.k\.a|node\.js|vue\.js|next\.js|nuxt\.js|three\.js|d3\.js|chart\.js|express\.js|ph\.d)$/i;

/**
 * Names a question refers to, most specific first.
 * @returns {{name: string, kind: "path"|"dir"|"name", strong: boolean}[]}  strong: unmistakably code
 */
export function extractNames(question) {
  const q = String(question ?? "").slice(0, MAX_QUESTION);
  const names = [], seen = new Set();
  const add = (n, kind, strong) => {
    const name = n.trim().replace(/^[`'"]+|[`'",:;?!]+$/g, "").replace(/\(\)$/, "").replace(/\.$/, "");
    if (!name || name.length > 200 || seen.has(name.toLowerCase()) || NOT_CODE.test(name)) return;
    seen.add(name.toLowerCase());
    names.push({ name, kind, strong });
  };
  let rest = q;
  for (const m of q.matchAll(/`([^`\n]{1,200})`/g)) {
    const t = m[1].trim();
    add(t, ENDS_WITH_EXT.test(t) && !/\(\)$/.test(t) ? "path" : /\/$/.test(t) ? "dir" : "name", true);
    rest = rest.split(m[0]).join(" ");
  }
  for (const m of rest.matchAll(PATH_RE)) {
    if (NOT_CODE.test(m[1])) continue;          // "Node.js" is a product, not a file
    add(m[1], "path", true); rest = rest.split(m[1]).join(" ");
  }
  for (const m of rest.matchAll(DIR_RE)) { add(m[1].replace(/\/+$/, ""), "dir", true); rest = rest.split(m[1]).join(" "); }
  for (const m of rest.matchAll(IDENT_RE)) {
    const id = m[1];
    if (COMMON.has(id.toLowerCase()) || NOT_CODE.test(id)) continue;
    const sentenceStart = /(?:^|[.?!]\s+|\n)\s*$/.test(rest.slice(Math.max(0, m.index - 8), m.index)) || m.index === 0;
    const strong = !!m[2] || /[a-z][A-Z]|[A-Z]{2,}[a-z]|_/.test(id) || (id.includes(".") && /[A-Z_]|\w{2,}\.\w{2,}/.test(id));
    const capitalised = /^[A-Z][a-z0-9]{2,}$/.test(id) && !sentenceStart;
    if (strong || capitalised) add(id, "name", strong);
  }
  return names.slice(0, MAX_NAMES * 2);
}

const asks = {
  importers: /\b(?:who|which|what)\b[^?]{0,200}\b(?:imports?|depends?|uses?|rel(?:y|ies) on)\b|\bimported by\b|\bimporters?\b|\bdepend(?:s|ents)? on\b|\bused by\b/i,
  imports: /\b(?:does|do)\b[^?]{0,200}\b(?:import|depend on|use)\b|\bimports of\b|\bdependencies\b|\bwhat does\b[^?]{0,200}\b(?:import|need|pull in)\b/i,
  anyImport: /\bimport|\bdepend|\bdependenc/i,
  path: /\bfrom\b[^?]{0,200}\bto\b|\bpath\b|\bchain\b|\breach(?:es)?\b|\bget(?:s)? to\b|\bconnect(?:ed|s)?\b/i,
  here: /\b(?:this|here|current|on screen|i'?m (?:looking at|reading))\b/i,
  thisModule: /\bthis (?:module|package|folder|directory)\b/i,
  define: /\bwhere\b[^?]{0,200}\b(?:defined|declared|implemented|lives?|located|is)\b|\bwhich file\b|\bfind\b/i,
  code: new RegExp([
    String.raw`\bhow (?:does|do|is|are)\b[^?]{0,200}\b(?:work|works|handled?|implemented|done|built|computed|chosen|decided)\b`,
    String.raw`\bstep[- ]by[- ]step\b`, String.raw`\bwalk me through\b`, String.raw`\btrace\b`, String.raw`\bwhat happens (?:when|if)\b`,
    String.raw`\b(?:who|what|which(?: \w+){0,2}) (?:calls?|invokes?|uses?|references?|reads?|writes?|modif(?:y|ies)|triggers?|depends? on)\b`,
    String.raw`\bcall(?:ed|s)? (?:by|from)\b`, String.raw`\bcall(?:er)?s? of\b`, String.raw`\bcall (?:chain|graph|stack|sites?)\b`,
    String.raw`\busages? of\b`, String.raw`\breferenc(?:ed|es)\b`, String.raw`\binvoked\b`,
    String.raw`\bwhere (?:is|are|does|do)\b[^?]{0,200}\b(?:used|called|invoked|set|changed|modified|read|written|referenced|thrown|raised|caught)\b`,
    String.raw`\bevery (?:place|caller|call|use)\b`, String.raw`\ball (?:the )?(?:places|callers|calls|usages|uses|references)\b`,
    String.raw`\bfind (?:all|every)\b`, String.raw`\bwhy does\b[^?]{0,200}\b(?:fail|break|crash|return|throw|hang)\b`,
  ].join("|"), "i"),
};

/**
 * @param {string} question
 * @param {object|null} location  ReaderLocation
 * @param {{data: object, structure: object, search: object, budgetChars: number}} opts
 * @returns {Promise<{facts: Fact[], hits: object[], context: string, refs: Ref[], needsTools: boolean, reason: string}>}
 */
export async function retrieve(question, location, opts) {
  const { data, structure, search } = opts || {};
  if (!structure || typeof structure.findSymbol !== "function" || !search || typeof search.search !== "function") {
    throw new TypeError("retrieve() needs opts.structure (Layer 1) and opts.search (Layer 2).");
  }
  const b = Number(opts?.budgetChars);
  const budget = opts?.budgetChars == null || !Number.isFinite(b) ? DEFAULT_BUDGET : Math.max(0, Math.floor(b));
  const q = String(question ?? "").trim().slice(0, MAX_QUESTION);
  const loc = location && typeof location === "object" ? location : {};
  const modules = new Set([...(data?.index?.modules || []).map(m => m?.module), ...(data?.index?.graph?.nodes || []).map(n => n?.id)]
    .filter(m => typeof m === "string" && m));
  const facts = [], factKeys = new Set();
  const addFact = (f) => { const k = `${f.kind}|${f.text}`; if (!factKeys.has(k)) { factKeys.add(k); facts.push(f); } };
  const missing = [];

  // ---- what the question names ----
  const names = extractNames(q);
  const fileTargets = [], moduleTargets = [], symbolGroups = [];
  const addModule = (m) => { if (!moduleTargets.includes(m)) moduleTargets.push(m); };
  const resolveFile = (name) => {
    const p = normPath(name);
    if (structure.fileFacts(p)) return p;
    // a bare file name ("routes.py") or a partial path: the file search, matched on the path's end
    const ends = search.search(p, { kinds: ["file"], limit: 10 }).map(h => h.title).filter(t => t === p || t.endsWith("/" + p));
    return ends.length ? ends.sort((x, y) => x.length - y.length)[0] : null;
  };
  for (const { name, kind, strong } of names) {
    const asModule = modules.has(name) ? name : modules.has(normPath(name)) ? normPath(name) : null;
    if (asModule) { addModule(asModule); continue; }
    if (kind === "path") {
      // A path is a file or nothing: a symbol search would match "main.go" on its ".go".
      const file = resolveFile(name);
      if (file) { if (!fileTargets.includes(file)) fileTargets.push(file); } else missing.push(name);
      continue;
    }
    if (kind === "dir") { missing.push(name); continue; }
    const hits = structure.findSymbol(name).filter(h => isRef(h.ref));
    if (hits.length) symbolGroups.push({ name, hits: hits.slice(0, SYMBOLS_PER_NAME) });
    else if (strong || asks.define.test(q)) missing.push(name);
  }
  // module ids written plainly ("the doc module", "doc/", "src/api")
  const words = new Set(q.split(/[\s`'"(),;:?!]+/).map(w => w.replace(/[./]+$/, "")).filter(Boolean));
  for (const m of modules) if (m.length > 2 && words.has(m)) addModule(m);
  if (asks.thisModule.test(q) && typeof loc.module === "string" && modules.has(loc.module)) addModule(loc.module);
  for (let i = missing.length - 1; i >= 0; i--) if (moduleTargets.includes(missing[i])) missing.splice(i, 1);
  const onScreenFile = typeof loc.file === "string" && structure.fileFacts(loc.file) ? normPath(loc.file) : null;
  if (onScreenFile && (asks.here.test(q) || (!names.length && !moduleTargets.length)) && !fileTargets.includes(onScreenFile)) fileTargets.push(onScreenFile);
  if (!symbolGroups.length && typeof loc.symbol === "string" && loc.symbol && asks.here.test(q)) {
    const hits = structure.findSymbol(loc.symbol, { file: onScreenFile || undefined }).filter(h => isRef(h.ref)).slice(0, 1);
    if (hits.length) symbolGroups.push({ name: loc.symbol, hits });
  }

  // ---- Layer 1 facts ----
  for (const h of dedupeHits(symbolGroups.flatMap(g => g.hits)).slice(0, MAX_NAMES * SYMBOLS_PER_NAME)) {
    const full = `${h.parent ? name1(h.parent) + "." : ""}${name1(h.name)}`;
    const what = h.parent ? `${name1(h.kind) || "symbol"} of ${name1(h.parent)}` : (name1(h.kind) || "symbol");
    addFact({ kind: "symbol", refs: [h.ref],
      text: `${full} (${what}) is defined at ${refText(h.ref)}, module ${name1(h.module)}.${h.plain ? " " + prose(h.plain) : ""}` });
  }
  const wantsImports = asks.anyImport.test(q) || asks.importers.test(q);
  const wantImporters = !wantsImports || asks.importers.test(q) || !asks.imports.test(q);
  const wantImports = !wantsImports || asks.imports.test(q) || !asks.importers.test(q);
  for (const file of fileTargets.slice(0, MAX_NAMES)) {
    const ff = structure.fileFacts(file);
    if (!ff) continue;
    const syms = ff.symbols.map(s => (s.parent ? `${s.parent}.${s.name}` : s.name));
    addFact({ kind: "file", refs: [],
      text: `${name1(file)}: ${name1(ff.language) || "file"}, ${Number.isInteger(ff.lines) ? ff.lines : "?"} lines, module ${name1(ff.module)}. ` +
            `${syms.length} symbol${syms.length === 1 ? "" : "s"}${syms.length ? ": " + listed(syms) : ""}.` });
    if (wantImporters) addFact({ kind: "importers", refs: [], text: ff.imported_by.length
      ? `${ff.imported_by.length} file(s) import ${name1(file)}: ${listed(ff.imported_by)}.` : `No file in the repo imports ${name1(file)}.` });
    if (wantImports) addFact({ kind: "imports", refs: [], text: ff.imports.length
      ? `${name1(file)} imports ${ff.imports.length} file(s) from the repo: ${listed(ff.imports)}.` : `${name1(file)} imports no other file from the repo.` });
  }
  for (const m of moduleTargets.slice(0, MAX_NAMES)) {
    const out = structure.moduleImports(m), inn = structure.moduleImporters(m);
    addFact({ kind: "module", refs: [], text: `Module ${name1(m)} imports from ${out.length ? listed(out.map(e => `${e.to} (${e.count})`)) : "no other module"}; ` +
      `it is imported by ${inn.length ? listed(inn.map(e => `${e.from} (${e.count})`)) : "no other module"}. (Counts are file-level import edges.)` });
  }
  if (asks.path.test(q)) {
    // two things the reader named: files, modules, or the best definitions of two different names
    const ends = fileTargets.length >= 2 ? [fileTargets.slice(0, 2), "file"]
      : moduleTargets.length >= 2 ? [moduleTargets.slice(0, 2), "module"]
      : symbolGroups.length >= 2 && symbolGroups[0].hits[0].file !== symbolGroups[1].hits[0].file
        ? [[symbolGroups[0].hits[0].file, symbolGroups[1].hits[0].file], "file"] : null;
    if (ends) {
      const [[a, z], level] = ends;
      const chain = structure.importPath(a, z, level);
      const back = chain ? null : structure.importPath(z, a, level);
      addFact({ kind: "path", refs: [], text: chain ? `Import chain from ${name1(a)} to ${name1(z)}: ${chain.map(name1).join(" → ")}.`
        : back ? `${name1(a)} does not reach ${name1(z)} through imports, but ${name1(z)} reaches ${name1(a)}: ${back.map(name1).join(" → ")}.`
        : `There is no import chain between ${name1(a)} and ${name1(z)} (within 12 steps), in either direction.` });
    }
  }

  // ---- Layer 2 notes ----
  let hits = q ? search.search(q, { limit: HITS }) : [];
  if (!hits.length && q && typeof loc.module === "string" && loc.module) hits = search.search(q, { limit: HITS, module: loc.module });

  // ---- context within budget: the most specific facts first, so a tight budget keeps them ----
  const order = { path: 0, symbol: 1, importers: 2, imports: 2, module: 3, file: 4 };
  const ranked = facts.map((f, i) => [f, i]).sort((x, y) => order[x[0].kind] - order[y[0].kind] || x[1] - y[1]).map(x => x[0]);
  const { context, refs, kept } = buildContext(ranked, hits, budget);

  // ---- needsTools and the reason, from what was kept ----
  const needsCode = asks.code.test(q);
  const symbolImports = wantsImports && symbolGroups.length > 0 && !fileTargets.length && !moduleTargets.length;
  const droppedCore = facts.some(f => f.kind !== "file" && !kept.facts.includes(f));
  const nothing = !kept.facts.length && !kept.hits.length;
  const needsTools = needsCode || symbolImports || missing.length > 0 || nothing || droppedCore;
  const found = [];
  const nSym = kept.facts.filter(f => f.kind === "symbol").length;
  if (nSym) found.push(`${nSym} symbol${nSym > 1 ? "s" : ""} in the symbol table`);
  if (kept.facts.some(f => f.kind === "imports" || f.kind === "importers" || f.kind === "module")) found.push("import facts");
  if (kept.facts.some(f => f.kind === "path")) found.push("an import chain");
  if (kept.facts.some(f => f.kind === "file")) found.push("the file's facts");
  if (kept.hits.length) found.push(`${kept.hits.length} matching note${kept.hits.length > 1 ? "s" : ""}`);
  const reason = needsCode ? "This needs the code itself (how it runs, who calls or uses what), which only a search across the repo with tools can read."
    : symbolImports ? "Who uses a function or class needs the code; the walkthrough only knows which files import which."
    : missing.length ? `${missing.slice(0, 3).map(name1).join(", ")} isn't in the walkthrough, so this needs a search across the repo.`
    : nothing ? (facts.length || hits.length ? "What was found doesn't fit the space for an on-device answer." : "Nothing in the walkthrough's notes or structure matched this question.")
    : droppedCore ? "Not all the facts found fit the space for an on-device answer."
    : `The walkthrough's own data was enough: ${found.join(", ")}.`;

  return { facts: kept.facts, hits: kept.hits, context, refs, needsTools, reason };
}

/** FACTS then NOTES, whole lines only, at most budget characters; refs are those of the lines kept. */
function buildContext(facts, hits, budget) {
  const lines = [], refs = [], seenRefs = new Set(), kept = { facts: [], hits: [] };
  let used = 0;
  const sep = () => (lines.length ? 1 : 0);
  const fits = (line) => used + sep() + line.length <= budget;
  const put = (line, itemRefs) => {
    used += sep() + line.length;
    lines.push(line);
    for (const r of itemRefs) {
      const k = refText(r);
      if (!seenRefs.has(k)) { seenRefs.add(k); refs.push({ file: r.file, start_line: r.start_line, end_line: r.end_line }); }
    }
  };
  // A header goes in only when at least one of its lines fits after it.
  const section = (header, items, lineOf, refsOf, keep) => {
    const head = (lines.length ? "\n" : "") + header;
    const first = items.findIndex(it => used + sep() + head.length + 1 + lineOf(it).length <= budget);
    if (first < 0) return;
    put(head, []);
    for (const it of items.slice(first)) {
      const line = lineOf(it);
      if (fits(line)) { put(line, refsOf(it)); keep.push(it); }
    }
  };
  section("FACTS", facts, f => `- ${f.text}`, f => f.refs.filter(isRef), kept.facts);
  section("NOTES", hits, h => {
    const where = isRef(h.ref) ? ` (${refText(h.ref)})` : h.module ? ` (module ${name1(h.module)})` : "";
    return `- [${name1(h.kind)}] ${prose(h.title, 120)}${where}: ${prose(h.text, 400)}`;
  }, h => (isRef(h.ref) ? [h.ref] : []), kept.hits);
  return { context: lines.join("\n"), refs, kept };
}

function dedupeHits(hits) {
  const seen = new Set();
  return hits.filter(h => { const k = `${h.file}:${h.ref?.start_line}:${h.name}`; if (seen.has(k)) return false; seen.add(k); return true; });
}
