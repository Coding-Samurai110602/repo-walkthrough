// Studio generation pipeline. Port of walkthrough/pipeline.py's file/folder/module/tour/assemble
// stages to the browser using Firebase AI Logic.
//
// Pipeline order (matches SPEC.md "Pipeline stages"):
//   files  →  folders (bottom-up)  →  modules  →  module_tours  →  assemble
//
// All model calls go through the Limiter for concurrency, RPM, retries and quota pause.
// Structured output uses responseMimeType + responseSchema from firebase/ai (AGENTS.md rule).
// Code fills refs from the scanner's symbol table; models never write refs (AGENTS.md rule).
// Cache keys include NOTES_VERSION and the model name (SPEC "Caching").
// Stop checks: one retry per failed stop → "unsupported" if still failed (SPEC "module_tours").

import { Limiter } from "../ai/limiter.js";
import { assertCloudOnly } from "../ai/cloud-only.js";
import { classifyError } from "../ai/quota.js";
import { usageOf } from "../ai/usage.js";
import { refProblem } from "../ai/grounding.js";
import { msToPacificMidnight } from "./pause.js";
import { moduleCover, tourPlan } from "./workplan.js";
import { runFlows } from "./flows.js";
import { repoPath } from "./paths.js";
import { directoryLines } from "../data/directories.js";
import {
  filePrompt, chunkPrompt, mergePrompt, summaryPrompt,
  folderPrompt, modulePrompt, tourPrompt, tourFixPrompt,
  checkPrompt, assemblePrompt,
  NOTES_VERSION, SCHEMA_VERSION,
} from "../ai/prompts.js";
import {
  FileExplanationSchema, ChunkExplanationSchema, SummarySchema,
  FolderSchema, ModuleSchema,
  TourSchema, TourFixSchema, StopCheckSchema, AssembleSchema, FlowPlanSchema, FlowDraftSchema,
} from "../ai/schemas.js";

// Pipeline constants (SPEC.md "Pipeline stages")
const CHUNK_LINES = 500;        // files longer than this are chunked
const CHUNK_OVERLAP = 40;       // lines of overlap between consecutive chunks
const DOC_HEAD_LINES = 300;     // first N lines for doc/config summary
const README_HEAD_LINES = 150;  // first N lines of the README for the overview (Phase 1 assemble_task)
const README_LINE_CHARS = 400;  // each cut like Phase 1 RepoView.read_lines(max_line_chars=400)
const MAX_MODULE_TOUR_STOPS = 12;
const NOTE_QUOTE_CHARS = 700;   // child note quoted in parent prompt
const MAX_CHILDREN_LISTED = 60;   // pipeline.py: a prompt lists at most this many children

// ---------------------------------------------------------------- helpers

/** Add line numbers to code text (1-indexed). */
function addLineNumbers(text, startLine = 1) {
  return text.split("\n").map((l, i) => `${startLine + i}  ${l}`).join("\n");
}

/**
 * Find a symbol in the scanner table by name. Port of check.py find_symbol().
 * Tolerates 'def '/'class ' prefix and stray '()'. Parent.name lookups win.
 */
function findSymbol(symbols, name) {
  let n = String(name || "").trim().replace(/\(\)$/, "").trim();
  for (const prefix of ["def ", "async def ", "class ", "function ", "func ", "fn "]) {
    if (n.startsWith(prefix)) { n = n.slice(prefix.length).trim(); break; }
  }
  if (!n) return null;
  const dot = n.lastIndexOf(".");
  const parent = dot >= 0 ? n.slice(0, dot) : "";
  const short = dot >= 0 ? n.slice(dot + 1) : n;
  if (parent) {
    for (const s of symbols) if (s.name === short && (s.parent || "") === parent) return s;
  }
  const exact = symbols.filter(s => s.name === n);
  if (!exact.length && parent) {
    const shortMatch = symbols.filter(s => s.name === short);
    return shortMatch.find(s => !s.parent) || shortMatch[0] || null;
  }
  return exact.find(s => !s.parent) || exact[0] || null;
}

/**
 * Build a Ref for a stop, filling from the scanner's symbol table when possible.
 * Port of check.py symbol_ref().
 * @param {object} mapFiles  — map.files
 * @param {string} filePath
 * @param {string} symbolName
 * @param {number|null} startLine
 * @param {number|null} endLine
 * @returns {{ ref: object|null, sym: object|null, problem: string|null }}
 */
function symbolRef(mapFiles, filePath, symbolName, startLine, endLine) {
  const p = repoPath(filePath);
  // Own keys only: a model-chosen path like "constructor" must not resolve to Object.prototype.
  const f = Object.hasOwn(mapFiles, p) ? mapFiles[p] : null;
  if (!f || !Number.isInteger(f.lines)) return { ref: null, sym: null, problem: `${filePath} is not a file in the repo` };
  const sym = symbolName ? findSymbol(f.symbols || [], symbolName) : null;
  if (sym) {
    const ref = { file: p, start_line: sym.line, end_line: Math.max(sym.line, sym.end_line ?? sym.line) };
    return { ref, sym, problem: null };
  }
  if (startLine != null && endLine != null) {
    const s = Number(startLine), e = Number(endLine);
    if (!Number.isInteger(s) || !Number.isInteger(e) || s < 1 || e < s)
      return { ref: null, sym: null, problem: `${p}: invalid line range ${s}-${e}` };
    if (e > f.lines) return { ref: null, sym: null, problem: `${p} has ${f.lines} lines, range goes to ${e}` };
    return { ref: { file: p, start_line: s, end_line: e }, sym: null, problem: null };
  }
  if (symbolName) return { ref: null, sym: null, problem: `'${symbolName}' is not a symbol the code map found in ${p}` };
  // No symbol, no lines: use file's first lines.
  const e = Math.min(f.lines, 80);
  if (e < 1) return { ref: null, sym: null, problem: `${p} has no lines` };
  return { ref: { file: p, start_line: 1, end_line: e }, sym: null, problem: null };
}

// The stage a schema belongs to, for model_call events (Phase 1c event contract).
const STAGE_OF = new Map([
  [FileExplanationSchema, "files"], [ChunkExplanationSchema, "files"], [SummarySchema, "files"],
  [FolderSchema, "folders"], [ModuleSchema, "modules"],
  [TourSchema, "module_tours"], [TourFixSchema, "module_tours"], [StopCheckSchema, "module_tours"],
  [AssembleSchema, "assemble"],
  [FlowPlanSchema, "flows"], [FlowDraftSchema, "flows"],
]);

/** Parse and check a structured reply. A reply that fails is a failed call (W07b rule). */
function parseReply(text, schema) {
  if (!text) throw new Error("Empty response from model");
  const parsed = JSON.parse(text);
  for (const req of (schema.required || [])) {
    if (!(req in parsed)) throw new Error(`Missing required field: ${req}`);
  }
  return parsed;
}

/**
 * Call the model with structured output. Returns parsed JSON or throws.
 * A model that offers a reply cache (`cachedReply` / `storeReply`, see call-cache.js) is asked
 * BEFORE the limiter, so a replayed call takes no concurrency slot and no RPM token; only replies
 * that parse and validate are stored. Emits a model_call event per call through
 * limiter.onEvent: {type, call_id, stage, source, tokens, cached, gate_wait_s, duration_s, attempts}.
 */
async function callStructured(limiter, model, prompt, schema, inferenceSource, stageOverride) {
  const request = {
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: { responseMimeType: "application/json", responseSchema: schema },
  };
  const stage = stageOverride || STAGE_OF.get(schema) || "other";
  const call_id = ++limiter.callCount;
  if (typeof model.cachedReply === "function") {
    const hit = await model.cachedReply(request);   // offline mode throws on a miss
    if (hit) {
      try {
        const data = parseReply(hit.text, schema);
        limiter.onEvent({ type: "model_call", call_id, stage, source: hit.source || "in_cloud", tokens: 0,
                          cached: true, gate_wait_s: 0, duration_s: 0, attempts: 0 });
        return { data, usage: null, source: hit.source || "in_cloud" };
      } catch { /* a bad cache entry is a miss */ }
    }
  }
  const timing = {};
  return limiter.run(async () => {
    // Use generateContent (non-streaming) for Studio generation (SPEC fix-list item 6).
    const result = await model.generateContent(request);
    const resp = result.response;
    const src = resp.inferenceSource || "in_cloud";
    if (inferenceSource) inferenceSource.value = src;
    const text = resp.text();
    const parsed = parseReply(text, schema);
    const usage = usageOf(result);
    if (typeof model.storeReply === "function") await model.storeReply(request, text, src);
    return { data: parsed, usage, source: src };
  }, timing).then((r) => {
    limiter.onEvent({ type: "model_call", call_id, stage, source: r.source, cached: false,
                      tokens: (r.usage?.input || 0) + (r.usage?.output || 0),
                      gate_wait_s: timing.gate_wait_s, duration_s: timing.duration_s, attempts: timing.attempts });
    return r;
  });
}

/** Retrieve code text for a file from the in-memory files map. */
function getCodeText(files, path, start, end) {
  const text = files?.get ? files.get(path) : files?.[path];
  if (text == null) return null;
  const lines = text.split("\n");
  const s = Math.max(0, (start ?? 1) - 1);
  const e = end ?? lines.length;
  return lines.slice(s, e).join("\n");
}

// ---------------------------------------------------------------- phase: files

/**
 * Explain one file. Returns a partial FileNote object.
 * @param {object} fileEntry  — scanner file entry
 * @param {object} map  — full repo map
 * @param {object} codeFiles  — Map<path, text> or object<path, text>
 * @param {object} limiter
 * @param {object} model
 * @param {object} [opts]  — { cache? }
 */
async function explainFile(fileEntry, map, codeFiles, limiter, model, opts = {}) {
  const { path, language, lines, kind, symbols = [], imports_internal = [], imported_by = [], unresolved = [] } = fileEntry;

  // Check cache
  if (opts.cache) {
    const cached = await opts.cache.get(fileCacheKey(fileEntry, model));
    if (cached) return { ...cached, _cached: true };
  }

  if (fileEntry.explain === "skip") return null;

  // Summary path: doc/config/notebook/data files
  if (kind !== "code" || fileEntry.explain === "summary") {
    const rawText = getCodeText(codeFiles, path, 1, DOC_HEAD_LINES);
    if (!rawText) return null;
    const head = addLineNumbers(rawText);
    const prompt = summaryPrompt(fileEntry, head);
    const { data, usage, source } = await callStructured(limiter, model, prompt, SummarySchema);
    const result = { plain: data.plain, how_it_fits: "", technical: data.technical, symbols: [], gotchas: [], _usage: usage, _source: source };
    if (opts.cache) await opts.cache.set(fileCacheKey(fileEntry, model), result).catch(() => {});
    return result;
  }

  // Full explanation
  const rawText = getCodeText(codeFiles, path, null, null);
  if (!rawText) return null;

  // Symbols from scanner for the prompt
  const symbolLines = symbols.map(s => ({
    name: s.name, kind: s.kind, line: s.line,
    end_line: s.end_line ?? s.line, parent: s.parent,
  }));

  // Outside imports
  const outside = unresolved.filter(u => u.reason === "external").slice(0, 20);

  let data, usage, source;

  if (lines <= CHUNK_LINES) {
    // Single call
    const codeWithLines = addLineNumbers(rawText);
    const ctx = {
      module: fileEntry.module || "(root)",
      imports: imports_internal,
      importedBy: imported_by,
      outside,
      symbols: symbolLines,
      codeWithLines,
    };
    const { data: d, usage: u, source: s } = await callStructured(limiter, model, filePrompt(fileEntry, ctx), FileExplanationSchema);
    data = d; usage = u; source = s;
  } else {
    // Chunked path: CHUNK_LINES lines per chunk, CHUNK_OVERLAP overlap
    const allLines = rawText.split("\n");
    const chunks = [];
    let start = 0;
    while (start < allLines.length) {
      const end = Math.min(start + CHUNK_LINES, allLines.length);
      chunks.push({ start: start + 1, end, text: allLines.slice(start, end).join("\n") });
      if (end >= allLines.length) break;
      start = end - CHUNK_OVERLAP;
    }

    const chunkNotes = [];
    for (let i = 0; i < chunks.length; i++) {
      const ch = chunks[i];
      const chunkSyms = symbolLines.filter(s => s.line >= ch.start && s.line <= ch.end);
      const codeWithLines = addLineNumbers(ch.text, ch.start);
      const ctx = { module: fileEntry.module || "(root)", part: `${i + 1}/${chunks.length}`, start: ch.start, end: ch.end, symbols: chunkSyms, codeWithLines };
      const { data: cd } = await callStructured(limiter, model, chunkPrompt(fileEntry, ctx), ChunkExplanationSchema);
      chunkNotes.push(cd.plain);
    }

    // Merge
    const mergeCtx = { module: fileEntry.module || "(root)", imports: imports_internal, importedBy: imported_by, chunks: chunkNotes };
    const { data: md, usage: mu, source: ms } = await callStructured(limiter, model, mergePrompt(fileEntry, mergeCtx), FileExplanationSchema);
    data = md; usage = mu; source = ms;
  }

  // Build symbol notes from the structured output + scanner table
  const symbolNotes = (data.symbols || []).map(sd => {
    const scanner = findSymbol(symbols, sd.name);
    const ref = scanner
      ? { file: path, start_line: scanner.line, end_line: Math.max(scanner.line, scanner.end_line ?? scanner.line) }
      : (sd.start_line != null && sd.end_line != null ? { file: path, start_line: sd.start_line, end_line: sd.end_line } : null);
    if (!ref) return null; // drop if no ref
    return {
      name: sd.name,
      kind: scanner?.kind || "other",
      parent: scanner?.parent ?? null,
      ref,
      plain: sd.plain || "",
      technical: sd.technical || "",
    };
  }).filter(Boolean);

  const result = {
    plain: data.plain || "",
    how_it_fits: data.how_it_fits || "",
    technical: data.technical || "",
    symbols: symbolNotes,
    gotchas: data.gotchas || [],
    _usage: usage,
    _source: source,
  };
  if (opts.cache) await opts.cache.set(fileCacheKey(fileEntry, model), result).catch(() => {});
  return result;
}

/** Cache key for a file note (SPEC "Caching"). */
function fileCacheKey(fileEntry, model) {
  const modelName = model?._modelName || model?.model || "unknown";
  const deps = JSON.stringify([fileEntry.sha, fileEntry.imports_internal || [], fileEntry.imported_by || [], NOTES_VERSION, modelName]);
  // Simple hash: use the string itself as a key (a real cache can hash it; for in-memory it's fine)
  return `file:${deps}`;
}

// ---------------------------------------------------------------- phase: folders

/** Build a folder note from child notes (bottom-up). */
async function explainFolder(folderPath, map, filledNotes, limiter, model) {
  const folder = map.folders[folderPath];
  if (!folder) return { plain: "", technical: "" };

  // Pass-through: single-file single-subfolder folders don't need a call.
  const files = (folder.files || []);
  const subs = (folder.subfolders || []);
  if (files.length === 1 && subs.length === 0) {
    const fn = filledNotes.files.get(files[0]);
    if (fn?.plain) return { plain: fn.plain.slice(0, NOTE_QUOTE_CHARS), technical: fn.technical || "" };
  }
  if (files.length === 0 && subs.length === 1) {
    const sf = filledNotes.folders.get(subs[0]);
    if (sf?.plain) return { plain: sf.plain.slice(0, NOTE_QUOTE_CHARS), technical: sf.technical || "" };
  }

  // Gather children notes
  const children = [];
  for (const fp of files) {
    const n = filledNotes.files.get(fp);
    children.push({ path: fp, plain: n?.plain || "" });
  }
  for (const sp of subs) {
    const n = filledNotes.folders.get(sp);
    children.push({ path: sp, plain: n?.plain || "" });
  }
  children.sort((a, b) => a.path < b.path ? -1 : 1);

  const prompt = folderPrompt(folderPath, children.slice(0, 60));
  const { data } = await callStructured(limiter, model, prompt, FolderSchema);
  return { plain: data.plain || "", technical: data.technical || "" };
}

// ---------------------------------------------------------------- phase: modules

/** Build a module note from folder summaries. */
async function explainModule(moduleId, map, filledNotes, limiter, model) {
  const m = map.modules[moduleId];
  if (!m) return { plain: "", how_it_fits: "", technical: "" };

  // Calculate uses/used_by from graph edges
  const uses = new Map(), usedBy = new Map();
  for (const e of map.edges || []) {
    const fromMod = map.files[e.from]?.module;
    const toMod = map.files[e.to]?.module;
    if (!fromMod || !toMod || fromMod === toMod) continue;
    if (fromMod === moduleId) uses.set(toMod, (uses.get(toMod) || 0) + 1);
    if (toMod === moduleId) usedBy.set(fromMod, (usedBy.get(fromMod) || 0) + 1);
  }

  // Written from the module's own material only (moduleCover, a port of workplan.py module_cover):
  // folders wholly inside it, and its own files in folders it shares, like the root (Issue 36).
  const folderSummaries = [];
  for (const [kind, x] of moduleCover(map, moduleId)) {
    const n = kind === "folder" ? filledNotes.folders.get(x) : filledNotes.files.get(x);
    if (n?.plain) folderSummaries.push({ path: kind === "folder" ? `folder ${x || "(root)"}/` : `file ${x}`, plain: n.plain });
  }
  if (!folderSummaries.length) return { plain: "", how_it_fits: "", technical: "" };   // nothing in it is explained
  folderSummaries.splice(MAX_CHILDREN_LISTED);

  const modSpec = {
    id: moduleId,
    entry_files: m.entry_files || [],
    file_count: Object.values(map.files).filter(f => f.module === moduleId).length,
    code_lines: m.code_lines || 0,
    uses: [...uses.entries()],
    used_by: [...usedBy.entries()],
  };

  const prompt = modulePrompt(modSpec, folderSummaries);
  const { data, usage, source } = await callStructured(limiter, model, prompt, ModuleSchema);
  return { plain: data.plain || "", how_it_fits: data.how_it_fits || "", technical: data.technical || "", _usage: usage, _source: source };
}

// ---------------------------------------------------------------- phase: module tours

/**
 * Check one stop against the code. Port of check.py check_stop / supports().
 * Returns { check: "passed"|"failed"|"unchecked", check_reason: string|null }
 */
async function checkStop(stop, codeFiles, mapFiles, limiter, model, stage) {
  // First: ref_problem check (code, no model call)
  const fileEntry = mapFiles[stop.ref?.file];
  if (!fileEntry) return { check: "failed", check_reason: `${stop.ref?.file || "(no file)"} is not a file in the repo` };

  const lines = new Map([[stop.ref.file, fileEntry.lines]]);
  const problem = refProblem(stop.ref, lines);
  if (problem) return { check: "failed", check_reason: problem.slice(0, 300) };

  // Model check: does the code support the claim?
  const rawText = getCodeText(codeFiles, stop.ref.file, null, null);
  if (!rawText) return { check: "unchecked", check_reason: "code text not available" };

  const allLines = rawText.split("\n");
  const pad = 3;
  const s = Math.max(0, (stop.ref.start_line - 1) - pad);
  const e = Math.min(allLines.length, stop.ref.end_line + pad);
  const codeAt = addLineNumbers(allLines.slice(s, e).join("\n"), s + 1);

  const claim = stop.explanation + (stop.technical ? `\nTechnical note: ${stop.technical}` : "");
  const prompt = checkPrompt(claim, stop.ref.file, stop.ref.start_line, stop.ref.end_line, codeAt);

  try {
    const { data } = await callStructured(limiter, model, prompt, StopCheckSchema, undefined, stage);
    if (data.supported === true) return { check: "passed", check_reason: null };
    const reason = String(data.reasoning || "").replace(/\s+/g, " ").slice(0, 300);
    return { check: "failed", check_reason: reason || "the checker found the code does not show this" };
  } catch (e) {
    if (classifyError(e).kind === "daily_quota") throw e;   // pauses the run; not a verdict
    // W07b rule: a checker that fails to return structure is a failed checker, not a failed claim
    return { check: "unchecked", check_reason: "the checker gave no verdict" };
  }
}

/**
 * Build tour stops for one module with checking and one retry.
 * @returns {object[]} stops with check results filled in
 */
async function buildModuleTour(moduleId, map, codeFiles, filledNotes, limiter, model, onProgress, plan) {
  const m = map.modules[moduleId];
  if (!m) return [];

  // Stop files: tour_order, code first, tests left out when there is other code (tourPlan, Issue 36)
  const tourOrder = (plan || tourPlan(map, moduleId, MAX_MODULE_TOUR_STOPS)).stops;

  if (!tourOrder.length) return [];

  // Build the symbols-per-file map for the prompt
  const symbolsPerFile = new Map();
  for (const p of tourOrder) {
    const f = map.files[p];
    const scannerSyms = (f.symbols || []).map(s => ({ name: s.name, kind: s.kind }));
    symbolsPerFile.set(p, scannerSyms);
  }

  // Build stop context (file note for the prompt)
  const stopFiles = tourOrder.map(p => ({
    file: p,
    note: filledNotes.files.get(p)?.plain?.slice(0, NOTE_QUOTE_CHARS) || "",
  }));

  // Write the tour
  const prompt = tourPrompt(moduleId, stopFiles, symbolsPerFile);
  let tourData;
  try {
    const { data } = await callStructured(limiter, model, prompt, TourSchema);
    tourData = data;
  } catch (e) {
    if (classifyError(e).kind === "daily_quota") throw e;   // pauses the run
    return [];  // tour write failed; it will be absent from the part
  }

  const draftStops = (tourData.stops || []).slice(0, tourOrder.length);

  // Build refs for each stop from the scanner table
  const stops = draftStops.map((sd, i) => {
    const filePath = sd.file || tourOrder[i] || tourOrder[0];
    const { ref, sym, problem } = symbolRef(map.files, filePath, sd.symbol, sd.start_line, sd.end_line);
    return {
      title: sd.title || filePath,
      explanation: sd.explanation || "",
      technical: sd.technical || "",
      ref: ref || { file: filePath, start_line: 1, end_line: Math.min((map.files[filePath]?.lines || 1), 80) },
      symbol: sym?.name || sd.symbol || null,
      module: moduleId,
      check: "unchecked",
      check_reason: problem || null,
      _filePath: filePath,
    };
  });

  // Check each stop
  for (let i = 0; i < stops.length; i++) {
    const result = await checkStop(stops[i], codeFiles, map.files, limiter, model);
    stops[i].check = result.check;
    stops[i].check_reason = result.check_reason;
  }

  const failed = stops.filter(s => s.check === "failed");
  if (!failed.length) return stops;

  // One retry for failed stops (SPEC "module_tours" and grounding rules)
  const failures = failed.map(s => ({
    file: s._filePath,
    symbol: s.symbol || "",
    title: s.title,
    explanation: s.explanation,
    technical: s.technical,
    problem: s.check_reason || "failed check",
    codeAt: (() => {
      const raw = getCodeText(codeFiles, s.ref.file, null, null);
      if (!raw) return "(unavailable)";
      const lines = raw.split("\n");
      const pad = 3;
      const st = Math.max(0, (s.ref.start_line - 1) - pad);
      const en = Math.min(lines.length, s.ref.end_line + pad);
      return addLineNumbers(lines.slice(st, en).join("\n"), st + 1);
    })(),
    symbols: symbolsPerFile.get(s._filePath) || [],
  }));

  let fixData;
  try {
    const { data } = await callStructured(limiter, model, tourFixPrompt(moduleId, failures), TourFixSchema);
    fixData = data;
  } catch (e) {
    if (classifyError(e).kind === "daily_quota") throw e;   // pauses the run
    fixData = null;
  }

  if (fixData?.stops) {
    const fixMap = new Map(fixData.stops.map(fs => [fs.file, fs]));
    for (const stop of stops) {
      if (stop.check !== "failed") continue;
      const fix = fixMap.get(stop._filePath);
      if (!fix) continue;
      const { ref: fixRef, sym: fixSym } = symbolRef(map.files, stop._filePath, fix.symbol, fix.start_line, fix.end_line);
      if (!fixRef) continue;
      stop.title = fix.title || stop.title;
      stop.explanation = fix.explanation || stop.explanation;
      stop.technical = fix.technical || stop.technical;
      stop.ref = fixRef;
      stop.symbol = fixSym?.name || fix.symbol || null;
      // Re-check the fixed stop
      const result2 = await checkStop(stop, codeFiles, map.files, limiter, model);
      stop.check = result2.check;
      stop.check_reason = result2.check_reason;
    }
  }

  // Stops still failed remain in the tour for display (amber mark)
  return stops;
}

// ---------------------------------------------------------------- phase: assemble

/** map.readme is the README's path; the assemble prompt needs its text: the first 150 lines, each cut
 *  to 400 characters, as Phase 1 walkthrough/pipeline.py assemble_task did. "" when there is none. */
export function readmeHead(map, codeFiles) {
  const text = map.readme ? getCodeText(codeFiles, map.readme, 1, README_HEAD_LINES) : null;
  if (!text) return "";
  return text.split("\n").map(l => {
    if (l.length <= README_LINE_CHARS) return l;
    const cps = Array.from(l);   // code points, as Python counts them
    return cps.length <= README_LINE_CHARS ? l : cps.slice(0, README_LINE_CHARS).join("") + " …[line cut]";
  }).join("\n");
}

async function assembleWalkthrough(map, filledNotes, limiter, model, codeFiles) {
  const moduleNotes = [...filledNotes.modules.entries()].map(([id, n]) => ({
    module: id, plain: n.plain || "", how_it_fits: n.how_it_fits || "", technical: n.technical || "",
  }));
  const topFolders = Object.values(map.folders).filter(f => !f.parent || f.parent === "");
  const folderNotes = topFolders.map(f => ({
    path: f.path, plain: filledNotes.folders.get(f.path)?.plain || "",
  }));
  const ctx = {
    repo: map.root_name || "(repo)",
    tree: map.tree || "",
    readme: readmeHead(map, codeFiles),
    folderNotes,
    moduleNotes,
  };
  const { data, usage, source } = await callStructured(limiter, model, assemblePrompt(ctx), AssembleSchema);
  return { data, usage, source };
}

// ---------------------------------------------------------------- main entry point

/**
 * Generate a walkthrough for a scanned repo map.
 * @param {object} map  — from scan()
 * @param {object} opts  — { model, onProgress, onQuotaPause, signal, cache?, codeFiles? }
 * @returns {Promise<{index: object, parts: Map<string, object>}>}
 *
 * codeFiles: Map<path, text> of the in-memory file bytes (same bytes scanner was given).
 * No network calls during generation (AGENTS.md "Code for prompts comes from in-memory files").
 */
export async function generate(map, opts = {}) {
  const { model, onProgress, onQuotaPause, onEvent = () => {}, signal, cache, codeFiles = new Map(), setting, sleep } = opts;
  if (!model) throw new Error("generate(): model is required");
  assertCloudOnly(model);   // never a hybrid / on-device model (src/ai/cloud-only.js)

  // Items for run_paused {done, remaining}: every file, folder, module and module tour, plus assemble.
  // The flows the planner keeps are added once the plan is known.
  let planned = Object.values(map.files).filter(f => f.explain !== "skip").length
    + Object.keys(map.folders).length + 2 * Object.keys(map.modules).length + 1;
  const finished = new Set();
  const pausedWith = (err) => {
    const done = finished.size;
    const evt = { type: "run_paused", reason: "daily_quota", done, remaining: Math.max(0, planned - done),
                  resets_at: Math.round((Date.now() + msToPacificMidnight()) / 1000) };
    onEvent(evt);
    if (onQuotaPause) onQuotaPause(err, evt);
  };

  // Pass setting() from web/src/firebase/index.js so the Limiter reads studio_rpm and
  // studio_concurrency from Remote Config (SPEC.md "Rate limiting"). In tests, omit it
  // and the Limiter uses built-in defaults (studio_concurrency: 2, studio_rpm: 10).
  const limiter = new Limiter(null, { onQuotaPause: pausedWith, signal, setting, onEvent, sleep });
  const startTime = Date.now();

  const filledNotes = {
    files: new Map(),    // path -> { plain, how_it_fits, technical, symbols, gotchas }
    folders: new Map(),  // path -> { plain, technical }
    modules: new Map(),  // id   -> { plain, how_it_fits, technical }
  };

  const parts = new Map();      // module id -> WalkthroughPart
  const stats = {
    files_explained: 0, files_summarized: 0, files_skipped: 0,
    folders: 0, modules: 0, module_tours: 0, flows: 0, unsupported_stops: 0,
    tokens: 0, seconds: 0,
  };

  const emit = (phase, done, total, item) => {
    if (item != null && (phase !== "module_tours" || Object.hasOwn(map.modules, item))) finished.add(`${phase}\0${item}`);
    if (onProgress) onProgress({ phase, done, total, item });
  };

  // ---- Phase: files ----
  const explainableFiles = Object.values(map.files).filter(f => f.explain !== "skip");
  emit("files", 0, explainableFiles.length, null);

  let filesDone = 0;
  // Run files in parallel up to the limiter's concurrency
  await Promise.all(explainableFiles.map(async (fileEntry) => {
    try {
      const note = await explainFile(fileEntry, map, codeFiles, limiter, model, { cache });
      if (note) {
        filledNotes.files.set(fileEntry.path, note);
        if (fileEntry.kind !== "code" || fileEntry.explain === "summary") stats.files_summarized++;
        else stats.files_explained++;
        if (note._usage) stats.tokens += (note._usage.input || 0) + (note._usage.output || 0);
      } else {
        stats.files_skipped++;
      }
    } catch (e) {
      const { kind } = classifyError(e);
      if (kind === "daily_quota") throw e;  // propagate quota errors to stop the run
      // Other errors: drop this file, leave note empty
      stats.files_skipped++;
    }
    filesDone++;
    emit("files", filesDone, explainableFiles.length, fileEntry.path);
  }));

  stats.folders = Object.keys(map.folders).length;

  // ---- Phase: folders (bottom-up: deepest folders first) ----
  const allFolders = Object.values(map.folders).sort((a, b) => (b.depth || 0) - (a.depth || 0));
  emit("folders", 0, allFolders.length, null);
  let foldersDone = 0;
  for (const folder of allFolders) {
    try {
      const note = await explainFolder(folder.path, map, filledNotes, limiter, model);
      filledNotes.folders.set(folder.path, note);
    } catch (e) {
      const { kind } = classifyError(e);
      if (kind === "daily_quota") throw e;
      filledNotes.folders.set(folder.path, { plain: "", technical: "" });
    }
    foldersDone++;
    emit("folders", foldersDone, allFolders.length, folder.path);
  }

  // ---- Phase: modules ----
  const moduleIds = Object.keys(map.modules);
  emit("modules", 0, moduleIds.length, null);
  let modsDone = 0;
  for (const moduleId of moduleIds) {
    try {
      const note = await explainModule(moduleId, map, filledNotes, limiter, model);
      filledNotes.modules.set(moduleId, note);
      if (note._usage) stats.tokens += (note._usage.input || 0) + (note._usage.output || 0);
      if (note.plain) stats.modules++;   // a module with nothing explained in it is skipped, as in Phase 1
    } catch (e) {
      const { kind } = classifyError(e);
      if (kind === "daily_quota") throw e;
      filledNotes.modules.set(moduleId, { plain: "", how_it_fits: "", technical: "" });
    }
    modsDone++;
    emit("modules", modsDone, moduleIds.length, moduleId);
  }

  // ---- Phase: module tours ----
  emit("module_tours", 0, moduleIds.length, null);
  let toursDone = 0;
  for (const moduleId of moduleIds) {
    let tourStops = [];
    const plan = tourPlan(map, moduleId, MAX_MODULE_TOUR_STOPS);   // once per module: stops and also_in_module agree
    try {
      tourStops = await buildModuleTour(moduleId, map, codeFiles, filledNotes, limiter, model, emit, plan);
      const unsupported = tourStops.filter(s => s.check === "failed").length;
      stats.unsupported_stops += unsupported;
      if (tourStops.length > 0) stats.module_tours++;
    } catch (e) {
      const { kind } = classifyError(e);
      if (kind === "daily_quota") throw e;
    }

    // Build the part for this module
    const m = map.modules[moduleId];
    const memberFiles = Object.values(map.files).filter(f => f.module === moduleId);
    const fileNotes = memberFiles.map(f => ({
      path: f.path, language: f.language, kind: f.kind, lines: f.lines, sha: f.sha || "",
      explained: f.explain === "skip" ? "skipped" : (f.kind !== "code" ? "summary" : "full"),
      skip_reason: f.skip_reason ?? null,
      ...(filledNotes.files.get(f.path) || { plain: "", how_it_fits: "", technical: "", symbols: [], gotchas: [] }),
      imports: [...(f.imports_internal || [])],
      imported_by: [...(f.imported_by || [])],
      unresolved: (f.unresolved || []).map(u => ({ ...u })),
    }));

    const folderNotesList = (m.folders || []).map(fp => ({
      path: fp, parent: map.folders[fp]?.parent ?? null,
      subfolders: [...(map.folders[fp]?.subfolders || [])],
      files: [...(map.folders[fp]?.files || [])],
      ...(filledNotes.folders.get(fp) || { plain: "", technical: "" }),
    }));

    const cleanStops = tourStops.map(s => {
      const { _filePath, _usage, _source, ...rest } = s;
      return rest;
    });

    const tour = cleanStops.length > 0 ? {
      kind: "module",
      module: moduleId,
      title: `Tour of ${moduleId}`,
      summary: "",
      stops: cleanStops,
      also_in_module: plan.also,
    } : null;

    const modOf = (p) => map.files[p]?.module;
    const fileEdges = (map.edges || [])
      .filter(e => modOf(e.from) === moduleId || modOf(e.to) === moduleId)
      .map(e => {
        const other = modOf(e.from) === moduleId ? modOf(e.to) : modOf(e.from);
        return { from: e.from, to: e.to, external_module: other === moduleId ? null : other };
      });

    parts.set(moduleId, {
      schema_version: SCHEMA_VERSION,
      module: moduleId,
      folders: folderNotesList,
      files: fileNotes,
      tour,
      file_edges: fileEdges,
    });

    toursDone++;
    emit("module_tours", toursDone, moduleIds.length, moduleId);
  }

  // ---- Phase: flows (cross-module tours; src/studio/flows.js, port of pipeline.py) ----
  let flowsOut = { flows: [], unsupported: [], failedStops: 0, tokens: 0 };
  if (opts.flows !== false) {
    let counted = false;
    try {
      flowsOut = await runFlows(map, codeFiles, {
        limiter, model, callStructured, checkStop, symbolRef,
        onFlow: (done, total, title) => {
          if (!counted) { planned += total; counted = true; }
          emit("flows", done, total, title);
        },
      });
    } catch (e) {
      if (classifyError(e).kind === "daily_quota") throw e;
      flowsOut.unsupported.push("Flows: skipped, the phase failed");
    }
    if (!counted) emit("flows", 0, 0, null);   // the ring finishes even if the plan never reported
    stats.flows = flowsOut.flows.length;
    stats.unsupported_stops += flowsOut.failedStops;
    stats.tokens += flowsOut.tokens;
  } else emit("flows", 0, 0, null);

  // ---- Phase: assemble ----
  emit("assemble", 0, 1, null);
  let overviewData = { summary: "", stack: [], how_to_run: [] };
  let glossaryData = [], firstStepsData = [];

  try {
    const { data, usage } = await assembleWalkthrough(map, filledNotes, limiter, model, codeFiles);
    overviewData = data.overview || overviewData;
    glossaryData = (data.glossary || []).slice(0, 12).map(g => ({
      term: g.term, meaning: g.definition || g.meaning || "", ref: null,
    }));
    firstStepsData = (data.first_steps || []).slice(0, 5).map(ps => {
      const { ref: fsRef } = ps.file ? symbolRef(map.files, ps.file, ps.symbol, null, null) : { ref: null };
      return { task: ps.task, where: ps.where, ref: fsRef || null };
    });
    if (usage) stats.tokens += (usage.input || 0) + (usage.output || 0);
  } catch (e) {
    const { kind } = classifyError(e);
    if (kind === "daily_quota") throw e;
  }
  emit("assemble", 1, 1, "done");

  stats.seconds = (Date.now() - startTime) / 1000;

  // ---- Build graph (module level) ----
  const edgeCounts = new Map();
  for (const e of map.edges || []) {
    const a = map.files[e.from]?.module, b = map.files[e.to]?.module;
    if (!a || !b || a === b) continue;
    const k = a + "\x00" + b;
    edgeCounts.set(k, (edgeCounts.get(k) || 0) + 1);
  }

  const graph = {
    nodes: moduleIds.map(id => ({
      id, files: Object.values(map.files).filter(f => f.module === id).length,
      code_lines: map.modules[id]?.code_lines || 0,
      isolated: !!(map.modules[id]?.isolated),
    })),
    edges: [...edgeCounts].map(([k, count]) => {
      const [from, to] = k.split("\x00");
      return { from, to, count };
    }),
  };

  // ---- Build module summaries ----
  const partEntries = [...parts.entries()];
  const partRefs = partEntries.map(([modId], i) => ({
    module: modId,
    file: `walkthrough.part-${String(i + 1).padStart(3, "0")}.json`,
  }));
  const partByModule = new Map(partRefs.map(pr => [pr.module, pr.file]));

  const moduleSummaries = moduleIds.map((id) => {
    const mn = filledNotes.modules.get(id) || {};
    const p = parts.get(id);
    return {
      module: id,
      plain: mn.plain || "",
      how_it_fits: mn.how_it_fits || "",
      technical: mn.technical || "",
      entry_files: [...(map.modules[id]?.entry_files || [])],
      file_count: (p?.files || []).length,
      code_lines: map.modules[id]?.code_lines || 0,
      isolated: !!(map.modules[id]?.isolated),
      part: partByModule.get(id) || `walkthrough.part-001.json`,
      tour_stops: (p?.tour?.stops || []).length,
    };
  });

  // Build unsupported list
  const unsupportedList = [...flowsOut.unsupported];
  for (const [modId, part] of parts) {
    if (part.tour) {
      for (const stop of part.tour.stops) {
        if (stop.check === "failed") {
          unsupportedList.push(`${modId}: ${stop.title} — ${stop.check_reason || "failed check"}`);
        }
      }
    }
  }

  const index = {
    schema_version: SCHEMA_VERSION,
    repo: map.root_name || "(repo)",
    source: map.source || "",
    visibility: "public",
    commit: map.commit || "",
    generated_at: new Date().toISOString(),
    model: model?._modelName || model?.model || "unknown",
    stats,
    tree: map.tree || "",
    graph,
    overview: {
      summary: overviewData.summary || "",
      stack: overviewData.stack || [],
      how_to_run: overviewData.how_to_run || [],
    },
    // One line per folder from the folder notes (Issue 57); the viewer used to get nothing here.
    directories: directoryLines(Object.values(map.folders).map(f => ({ path: f.path, plain: filledNotes.folders.get(f.path)?.plain }))),
    glossary: glossaryData,
    first_steps: firstStepsData,
    modules: moduleSummaries,
    flows: flowsOut.flows,
    unsupported: unsupportedList,
    parts: partRefs,
  };

  // Rename parts to match index.parts file names
  const namedParts = new Map();
  for (const pr of partRefs) {
    const p = parts.get(pr.module);
    if (p) namedParts.set(pr.file, p);
  }

  return { index, parts: namedParts };
}
