// The flows phase: cross-module tours traced by a tool-using model (SPEC.md Studio step 4, "flows";
// Issue 25 item 4). Port of walkthrough/pipeline.py plan_task / trace_task / flow_check_task:
//   plan (structured) -> one tracer per flow (function calling over read-only tools on the in-memory
//   repo) -> structure the trace -> de-duplicate by stop files (Jaccard > 0.5, in plan order) ->
//   check every stop against its code -> one retry for failed stops -> Tour {kind: "flow"}.
// The pattern is the course's tool loop (W02b.2, W04b.1), with the tracer's own step limit and one
// tool-free write-up call at the limit (W09a.1), as in Phase 1.
//
// Function calling through Firebase AI Logic, checked against the installed @firebase/ai 3.1.0
// (firebase 13.4.0) and https://firebase.google.com/docs/ai-logic/function-calling:
//   - ai-public.d.ts:939 GenerateContentRequest {contents, tools?, toolConfig?, systemInstruction?};
//     esm/index.esm.js:3335 GenerativeModel.generateContent spreads the request AFTER the model's own
//     tools / systemInstruction, so the Studio's one cloud model takes the tracer's tools per request;
//     :2021 formatGenerateContentInput keeps a request's systemInstruction.
//   - :873 FunctionDeclarationsTool {functionDeclarations}; :842 FunctionDeclaration {name,
//     description, parameters}; :773 FunctionCall {id?, name, args}; :896 FunctionResponse {id?, name,
//     response}. History is kept as Content[]; the model turn is echoed back verbatim so Gemini's
//     thoughtSignature parts survive (same as web/src/answerer/index.js).
// Every model call goes through the Studio Limiter (quota pause, retries) and the reply cache
// (call-cache.js), so Resume replays finished tracer rounds instead of paying for them again.
// Tools never throw: every result is a string the model can act on. Nothing is executed, and grep
// is a plain-text search (no model-written regex runs in the page).
import { classifyError } from "../ai/quota.js";
import { repoPath } from "./paths.js";
import { isTestFile } from "./workplan.js";
import { usageOf } from "../ai/usage.js";
import { FlowPlanSchema, FlowDraftSchema } from "../ai/schemas.js";
import { mapSummary, flowPlanPrompt, TRACER_RULES, tracerTask, writeupPrompt, toFlowPrompt, fixFlowPrompt } from "../ai/prompts.js";

export const MAX_FLOWS = 8;                    // workplan.py MAX_FLOWS; code keeps the cap
export const FLOW_DUPLICATE_JACCARD = 0.5;     // workplan.py FLOW_DUPLICATE_JACCARD
export const MAX_TOOL_ROUNDS = 15;             // pipeline.py MAX_TOOL_ROUNDS = 30 graph steps, about 15 tool rounds
export const MAX_CALLS_PER_ROUND = 8;          // as the answerer: calls past this in one turn are refused
export const READ_MAX_LINES = 200;             // read_file: at most this many lines per call (tools.py)
export const LINE_MAX_CHARS = 400;             // one code line as shown to the model
export const TOOL_RESULT_CHARS = 6_000;        // pipeline.py TOOL_RESULT_CHARS: each result in the write-up transcript
export const WRITEUP_TRANSCRIPT_CHARS = 60_000; // pipeline.py WRITEUP_TRANSCRIPT_CHARS
export const GREP_MAX_HITS = 40;
export const MAX_SYMBOLS_SHOWN = 60;

const PATH_ARG = { type: "string", description: "Repo path exactly as list_dir shows it, e.g. 'src/app.js'." };
export const TRACER_TOOLS = [{
  functionDeclarations: [
    { name: "list_dir", description: "List the files and folders directly inside a repo folder. Empty path means the repo root.",
      parameters: { type: "object", properties: { path: { type: "string", description: "Folder path; empty for the root." } } } },
    { name: "read_file", description: `Read a repo file with line numbers, at most ${READ_MAX_LINES} lines per call. Cite the line numbers you rely on.`,
      parameters: { type: "object", properties: { path: PATH_ARG,
        start_line: { type: "integer", description: "First line, 1-based. Default 1." },
        end_line: { type: "integer", description: "Last line, inclusive. 0 or omitted: as far as the limit allows." } },
        required: ["path"] } },
    { name: "grep", description: "Search the repo's files for a plain piece of text (not a regular expression), such as a function name. path_prefix limits it to one folder.",
      parameters: { type: "object", properties: { text: { type: "string", description: "The exact text to find (case-sensitive)." },
        path_prefix: { type: "string", description: "Only files under this folder. Optional." } }, required: ["text"] } },
    { name: "file_info", description: "What the code map knows about a file: what it imports, what imports it, its functions and classes.",
      parameters: { type: "object", properties: { path: PATH_ARG }, required: ["path"] } },
  ],
}];

const str = (v) => (typeof v === "string" ? v : v == null ? "" : String(v));
const int = (v, d) => (Number.isFinite(Number(v)) ? Math.trunc(Number(v)) : d);
const show = (s) => JSON.stringify(str(s).slice(0, 120));

/**
 * The tracer's read-only tools over the scanner's map and the in-memory file texts (the secret guard
 * already ran in acquire/scan: a secret file is never in either). An identical repeated call is
 * answered with a note instead of the same result again (SPEC "Repeated tool calls").
 * @param {object} map repo map v2
 * @param {Map<string,string>} codeFiles path -> text
 */
export function makeTracerTools(map, codeFiles) {
  // Own keys only, so a model-chosen path like "constructor" never resolves to Object.prototype.
  const files = Object.assign(Object.create(null), map.files || {});
  const textOf = (p) => (codeFiles?.get ? codeFiles.get(p) : undefined);
  const seen = new Set();
  const tools = {
    list_dir({ path = "" } = {}) {
      const dir = repoPath(path);
      const prefix = dir ? dir + "/" : "";
      const entries = new Set();
      for (const p of Object.keys(files)) {
        if (!p.startsWith(prefix)) continue;
        const rest = p.slice(prefix.length);
        entries.add(rest.split("/")[0] + (rest.includes("/") ? "/" : ""));
      }
      if (!entries.size) return files[dir] ? `Error: ${show(dir)} is a file. Use read_file.` : `${show(dir || "/")} has no files the scanner kept.`;
      return [...entries].sort().join("\n");
    },
    read_file({ path, start_line = 1, end_line = 0 } = {}) {
      const p = repoPath(path);
      if (!files[p]) return `Error: ${show(path)} is not a file in the repo map. Use list_dir to find real files.`;
      const text = textOf(p);
      if (text == null) return `Error: ${show(p)} has no text to read (binary or not kept).`;
      const lines = text.split("\n");
      if (lines.length && lines[lines.length - 1] === "") lines.pop();
      const s = Math.max(1, int(start_line, 1));
      if (s > lines.length) return `Error: ${show(p)} has ${lines.length} lines; start_line ${s} is past the end.`;
      let e = int(end_line, 0);
      e = e <= 0 ? lines.length : Math.min(e, lines.length);
      if (e < s) return `Error: end_line ${e} is before start_line ${s}.`;
      const cut = Math.min(e, s + READ_MAX_LINES - 1);
      const out = [];
      for (let i = s; i <= cut; i++) {
        const l = lines[i - 1];
        out.push(`${String(i).padStart(5)}  ${l.length > LINE_MAX_CHARS ? l.slice(0, LINE_MAX_CHARS) + " …[line cut]" : l}`);
      }
      if (cut < e) out.push(`… stopped at line ${cut} (at most ${READ_MAX_LINES} lines per call); ask for ${cut + 1}-${e} next.`);
      return out.join("\n");
    },
    grep({ text, path_prefix = "" } = {}) {
      const needle = str(text);
      if (!needle.trim()) return "Error: give a piece of text to search for.";
      if (needle.length > 200) return "Error: the text is too long; search for a name or a short phrase.";
      const dir = repoPath(path_prefix);
      const prefix = dir ? dir + "/" : "";
      const hits = [];
      for (const [p, f] of Object.entries(files)) {
        // lock files, minified and generated files (explain: skip) are not worth searching (tools.py)
        if (!p.startsWith(prefix) || !(f.lines > 0) || f.explain === "skip") continue;
        const body = textOf(p);
        if (body == null || !body.includes(needle)) continue;
        const lines = body.split("\n");
        for (let i = 0; i < lines.length && hits.length < GREP_MAX_HITS; i++)
          if (lines[i].includes(needle)) hits.push(`${p}:${i + 1}: ${lines[i].trim().slice(0, 200)}`);
        if (hits.length >= GREP_MAX_HITS) break;
      }
      if (!hits.length) return `No file${prefix ? ` under ${show(dir)}` : ""} contains ${show(needle)}.`;
      return hits.join("\n") + (hits.length >= GREP_MAX_HITS ? `\n… stopped at ${GREP_MAX_HITS} matches; narrow it with path_prefix.` : "");
    },
    file_info({ path } = {}) {
      const f = files[repoPath(path)];
      if (!f) return `Error: ${show(path)} is not in the repo map.`;
      const syms = f.symbols || [];
      const shown = syms.slice(0, MAX_SYMBOLS_SHOWN).map(s =>
        `  ${s.kind} ${s.parent ? `${s.parent}.${s.name}` : s.name} (lines ${s.line}-${s.end_line ?? s.line}${s.exact === false ? ", end approximate" : ""})`);
      if (syms.length > MAX_SYMBOLS_SHOWN) shown.push(`  ... ${syms.length - MAX_SYMBOLS_SHOWN} more`);
      const outside = new Map();
      for (const u of f.unresolved || []) {
        const k = u.reason || "unresolved";
        if (!outside.has(k)) outside.set(k, new Set());
        outside.get(k).add(str(u.spec));
      }
      const outsideText = [...outside].sort().map(([k, v]) => `${k}: ${[...v].sort().slice(0, 8).join(", ")}`).join("; ") || "none";
      return `${f.path} [${f.language}, ${f.kind || "code"}, ${f.lines} lines, module ${f.module}]` +
        (f.explain === "skip" && f.skip_reason ? ` (not explained: ${f.skip_reason})` : "") +
        `\nimports (in this repo): ${(f.imports_internal || []).join(", ") || "none"}` +
        `\nimported by: ${(f.imported_by || []).join(", ") || "nothing in this repo"}` +
        `\nother imports: ${outsideText}` +
        `\nsymbols:\n${shown.join("\n") || "  none found"}`;
    },
  };
  return {
    /** Run one tool call; always returns a string. */
    run(name, args) {
      const fn = Object.hasOwn(tools, name) ? tools[name] : null;
      if (!fn) return `Error: there is no tool called ${show(name)}. Use list_dir, read_file, grep or file_info.`;
      const a = args && typeof args === "object" ? args : {};
      const key = `${name}\0${JSON.stringify(a, Object.keys(a).sort())}`;
      if (seen.has(key)) return `You already called ${name} with these arguments; its result is above. Use it, or try something else.`;
      seen.add(key);
      try { return str(fn(a)); } catch (e) { return `Error: ${name} failed (${str(e?.message).slice(0, 120)}).`; }
    },
  };
}

/** Jaccard overlap of two sets. */
export function jaccard(a, b) {
  const union = new Set([...a, ...b]);
  if (!union.size) return 0;
  let both = 0;
  for (const x of a) if (b.has(x)) both++;
  return both / union.size;
}

export const MAX_FLOW_CANDIDATES = 20;
const MAX_ENTRY_CANDIDATES = 40;
const NOT_A_START = new Set(["text", "makefile"]);
const canStart = (f) => !!f && f.kind === "code" && !!f.language && !NOT_A_START.has(f.language) && !isTestFile(f.path);

/**
 * Files the flow planner may start a flow at (Issue 56), paths exactly as in the map: the scanner's
 * entry points, each module's entry files, then the most-imported code files (ties: more lines
 * first). Tests and plain text are left out. A library such as cobra has no entry points, so
 * without this list the planner guessed a path.
 * @returns {{path: string, module: string, why: string}[]}
 */
export function flowCandidates(map, cap = MAX_FLOW_CANDIDATES) {
  const files = map.files || {};
  const out = [], seen = new Set();
  const add = (path, why, limit = cap) => {
    if (out.length >= limit || seen.has(path) || !Object.hasOwn(files, path)) return;
    seen.add(path);
    out.push({ path, module: files[path].module || "", why });
  };
  // every entry point the prompt names is on the list (up to MAX_ENTRY_CANDIDATES), then the rest up to cap
  for (const p of map.entry_points || []) add(p, "entry point", Math.max(cap, MAX_ENTRY_CANDIDATES));
  for (const m of Object.values(map.modules || {})) for (const p of m.entry_files || []) add(p, `entry file of ${m.id}`);
  const code = Object.values(files)
    .filter(canStart)
    .map(f => ({ path: f.path, n: (f.imported_by || []).length, lines: f.lines || 0 }))
    .sort((a, b) => b.n - a.n || b.lines - a.lines || (a.path < b.path ? -1 : 1));
  for (const f of code) add(f.path, f.n ? `imported by ${f.n} file${f.n === 1 ? "" : "s"}` : `${f.lines} lines`);
  return out;
}

const baseName = (p) => p.slice(p.lastIndexOf("/") + 1);

/**
 * The plan's flows that code keeps: entry file in the map (or, if not, one file with the same name:
 * a candidate first, else the only such file in the repo), title not repeated, at most MAX_FLOWS.
 * @returns {{flows: {title: string, entry: string}[], notes: string[], logs: string[]}}
 *   notes go to index.unsupported; logs are run-log lines (what happened to each guessed path)
 */
export function keepPlanned(map, planned, max = MAX_FLOWS, candidates = []) {
  const files = map.files || {};
  const flows = [], titles = new Set(), logs = [];
  let missing = 0, repeated = 0;
  // only files a flow could start at (the candidates' filter), so a guess never lands on a test or a README
  const byName = (name) => Object.keys(files).filter(p => baseName(p) === name && canStart(files[p]));
  for (const f of Array.isArray(planned) ? planned : []) {
    let entry = repoPath(f?.entry_file);
    const title = str(f?.title).trim();
    if (!title || titles.has(title)) { repeated++; continue; }
    if (!Object.hasOwn(files, entry)) {
      const name = baseName(entry);
      const all = name ? byName(name) : [];
      const fromList = all.filter(p => candidates.some(c => c.path === p));
      const pick = fromList.length === 1 ? fromList[0] : all.length === 1 ? all[0] : null;
      const shown = JSON.stringify(entry.slice(0, 200));
      if (!pick) {
        missing++;
        logs.push(`flow '${title.slice(0, 120)}': entry file ${shown} is not in the repo` +
          (all.length > 1 ? ` (${all.length} files are named ${name}; left out)` : "; left out"));
        continue;
      }
      logs.push(`flow '${title.slice(0, 120)}': entry file ${shown} is not in the repo; using ${pick} (same file name)`);
      entry = pick;
    }
    titles.add(title);
    flows.push({ title, entry });
  }
  const over = Math.max(0, flows.length - max);
  const notes = [];
  if (missing) notes.push(`${missing} left out: entry file not in the repo`);
  if (repeated) notes.push(`${repeated} left out: title missing or repeated`);
  if (over) notes.push(`${over} over the cap of ${max} left out`);
  return { flows: flows.slice(0, max), notes, logs };
}

const partsText = (parts) => (parts || []).filter(p => typeof p?.text === "string" && !p.thought).map(p => p.text).join("");

/**
 * One raw model turn (text and function calls) through the reply cache and the Limiter.
 * Cached as the model's parts, so a replayed tracer round sees exactly the same tool calls.
 */
async function modelTurn(deps, request) {
  const { limiter, model } = deps;
  const call_id = ++limiter.callCount;
  if (typeof model.cachedReply === "function") {
    const hit = await model.cachedReply(request);   // offline mode throws on a miss
    if (hit) {
      try {
        const parts = JSON.parse(hit.text)?.parts;
        if (Array.isArray(parts)) {
          limiter.onEvent({ type: "model_call", call_id, stage: "flows", source: hit.source || "in_cloud", tokens: 0,
                            cached: true, gate_wait_s: 0, duration_s: 0, attempts: 0 });
          return { parts, usage: null };
        }
      } catch { /* a bad cache entry is a miss */ }
    }
  }
  const timing = {};
  const r = await limiter.run(async () => {
    const result = await model.generateContent(request);
    const resp = result?.response ?? result;
    const src = resp?.inferenceSource || "in_cloud";
    const parts = resp?.candidates?.[0]?.content?.parts || [];
    if (!parts.length) throw new Error("Empty response from model");
    // Store only a usable turn (a tool call or some text), so Resume never replays a dead one.
    const usable = parts.some(p => p?.functionCall) || partsText(parts).trim() !== "";
    if (usable && typeof model.storeReply === "function") await model.storeReply(request, JSON.stringify({ parts }), src);
    return { parts, usage: usageOf(result), source: src };
  }, timing);
  limiter.onEvent({ type: "model_call", call_id, stage: "flows", source: r.source, cached: false,
                    tokens: (r.usage?.input || 0) + (r.usage?.output || 0),
                    gate_wait_s: timing.gate_wait_s, duration_s: timing.duration_s, attempts: timing.attempts });
  return r;
}

/**
 * One tracer: the tool loop over makeTracerTools, at most MAX_TOOL_ROUNDS rounds, then one tool-free
 * write-up from what it read (pipeline.py run_worker / writeup). Returns the trace text, or null.
 * A daily-quota error is rethrown (it pauses the run); other errors bubble to the caller, which drops
 * only this flow.
 */
export async function runTracer(deps, map, codeFiles, task) {
  const tools = makeTracerTools(map, codeFiles);
  const contents = [{ role: "user", parts: [{ text: task }] }];
  const transcript = [];
  let tokens = 0;
  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const { parts, usage } = await modelTurn(deps, { contents, tools: TRACER_TOOLS, systemInstruction: TRACER_RULES });
    tokens += (usage?.input || 0) + (usage?.output || 0);
    const calls = parts.filter(p => p?.functionCall).map(p => p.functionCall);
    const note = partsText(parts);
    if (note) transcript.push(`[your note] ${note}`);
    if (!calls.length) return { trace: note || null, tokens };
    const responses = calls.map((fc, i) => {
      const name = str(fc?.name), args = fc?.args && typeof fc.args === "object" ? fc.args : {};
      const result = i < MAX_CALLS_PER_ROUND ? tools.run(name, args)
        : `Error: at most ${MAX_CALLS_PER_ROUND} tool calls per turn; ask again in the next turn.`;
      transcript.push(`[you called] ${name}(${JSON.stringify(args)})`,
                      `[${name} result]\n${result.length <= TOOL_RESULT_CHARS ? result : result.slice(0, TOOL_RESULT_CHARS) + "\n...[cut]"}`);
      return { functionResponse: { name, response: { result }, ...(fc?.id ? { id: fc.id } : {}) } };
    });
    contents.push({ role: "model", parts }, { role: "user", parts: responses });
  }
  // The step limit: one tool-free write-up from the reading so far (no tools on this request).
  let t = transcript.join("\n\n");
  if (t.length > WRITEUP_TRANSCRIPT_CHARS) t = "...[earlier reading cut]\n" + t.slice(-WRITEUP_TRANSCRIPT_CHARS);
  try {
    const { parts, usage } = await modelTurn(deps, { contents: [{ role: "user", parts: [{ text: writeupPrompt(task, t) }] }] });
    tokens += (usage?.input || 0) + (usage?.output || 0);
    return { trace: partsText(parts) || null, tokens, hitLimit: true };
  } catch (e) {
    if (classifyError(e).kind === "daily_quota") throw e;
    return { trace: null, tokens, hitLimit: true };
  }
}

/**
 * The flows phase. deps (from generate.js): {limiter, model, callStructured, checkStop, symbolRef,
 * onFlow(done, total, title)}. Returns {flows: Tour[], unsupported: string[], failedStops, tokens,
 * planned}. Only a daily-quota error escapes (it pauses the run); anything else drops one flow, or
 * all of them if the plan fails, each with a note.
 */
export async function runFlows(map, codeFiles, deps) {
  const { limiter, model, callStructured, checkStop, symbolRef, onFlow = () => {} } = deps;
  const unsupported = [];
  let tokens = 0, failedStops = 0;
  const quota = (e) => { if (classifyError(e).kind === "daily_quota") throw e; };
  const why = (e) => `failed after repeated request failures (${str(e?.message).slice(0, 120) || "error"})`;

  // ---- plan
  const candidates = flowCandidates(map);
  let plan;
  try {
    const r = await callStructured(limiter, model, flowPlanPrompt(mapSummary(map), map.entry_points || [], MAX_FLOWS, candidates), FlowPlanSchema);
    plan = r.data;
    tokens += (r.usage?.input || 0) + (r.usage?.output || 0);
  } catch (e) {
    quota(e);
    unsupported.push(`Flows: skipped, planning ${why(e)}`);
    onFlow(0, 0, null);
    return { flows: [], unsupported, failedStops, tokens, planned: 0 };
  }
  const { flows: planned, notes, logs } = keepPlanned(map, plan?.flows, MAX_FLOWS, candidates);
  for (const l of logs) limiter.onEvent({ type: "log", level: "log", message: l });
  for (const n of notes) unsupported.push(`Flows: ${n}`);
  onFlow(0, planned.length, null);
  if (!planned.length) return { flows: [], unsupported, failedStops, tokens, planned: 0 };

  // ---- trace every flow (the Limiter bounds concurrency), then structure each trace
  const traced = await Promise.all(planned.map(async (f) => {
    const task = tracerTask(f.title, f.entry);
    try {
      const t = await runTracer(deps, map, codeFiles, task);
      tokens += t.tokens;
      if (!t.trace) return { ...f, dropped: "the tracer hit its step limit and the write-up failed" };
      const { data, usage } = await callStructured(limiter, model, toFlowPrompt(f.title, t.trace), FlowDraftSchema);
      tokens += (usage?.input || 0) + (usage?.output || 0);
      if (!Array.isArray(data?.stops) || !data.stops.length) return { ...f, dropped: "could not structure the trace" };
      // The duplicate check compares files as the code resolved them, the same as kept flows' ref.file
      // (Issue 45 item 1): a stop whose reference can't be filled doesn't count.
      const files = new Set(data.stops.map(s => symbolRef(map.files, s.file, s.symbol, s.start_line, s.end_line).ref?.file).filter(Boolean));
      return { ...f, task, trace: t.trace, draft: data, files };
    } catch (e) {
      quota(e);
      return { ...f, dropped: `dropped, ${why(e)}` };
    }
  }));

  // ---- in plan order: de-duplicate against kept flows, check, retry once, keep
  const stopsOf = (draft) => draft.stops.map((s) => {
    const { ref, sym, problem } = symbolRef(map.files, s.file, s.symbol, s.start_line, s.end_line);
    const stop = ref ? {
      title: str(s.title) || ref.file, explanation: str(s.explanation), technical: str(s.technical), ref,
      symbol: sym?.name || null, module: map.files[ref.file]?.module || "", check: "unchecked", check_reason: null,
    } : null;
    // The code's ref when there is one (as Phase 1's ref_text); else the model's, cut short.
    const shown = ref ? `${ref.file}:${ref.start_line}-${ref.end_line}` : `${repoPath(s.file)}:${s.start_line}-${s.end_line}`.slice(0, 200);
    return { stop, problem, shown };
  });
  const checkAll = async (entries) => {
    for (const e of entries) {
      if (!e.stop) { e.result = { check: "failed", check_reason: str(e.problem).slice(0, 300) }; continue; }
      e.result = await checkStop(e.stop, codeFiles, map.files, limiter, model, "flows");
    }
  };
  const kept = [];   // {title, files}
  const tours = [];
  let done = 0;
  for (const f of traced) {
    if (f.dropped) {
      unsupported.push(`Flow '${f.title}': ${f.dropped}`);
    } else {
      const dup = kept.map(k => ({ k, jac: jaccard(f.files, k.files) })).find(x => x.jac > FLOW_DUPLICATE_JACCARD);
      if (dup) {
        // a duplicate is logged, not an unsupported claim (pipeline.py: status "duplicate")
        limiter.onEvent({ type: "log", level: "log", message: `flow '${f.title}': duplicate of '${dup.k.title}' (stop files overlap ${dup.jac.toFixed(2)})` });
      } else {
        try {
          let draft = f.draft, entries = stopsOf(draft);
          await checkAll(entries);
          const failed = entries.map((e, i) => [e, i]).filter(([e]) => e.result.check === "failed");
          if (failed.length) {   // one chance to fix, as W07b's writer gets
            const lines = failed.map(([e, i]) => `Stop ${i + 1} '${e.stop?.title || draft.stops[i]?.title || ""}' (${e.shown}): ${e.result.check_reason}`);
            try {
              const t = await runTracer(deps, map, codeFiles, `${f.task}\n\nYour previous trace:\n${f.trace}\n\n${fixFlowPrompt(lines.join("\n"))}`);
              tokens += t.tokens;
              if (!t.trace) unsupported.push(`Flow '${f.title}': the retry hit its step limit and the write-up failed; kept the first trace`);
              else {
                const { data, usage } = await callStructured(limiter, model, toFlowPrompt(f.title, t.trace), FlowDraftSchema);
                tokens += (usage?.input || 0) + (usage?.output || 0);
                if (Array.isArray(data?.stops) && data.stops.length) {
                  const again = stopsOf(data);
                  await checkAll(again);
                  draft = data; entries = again;
                }
              }
            } catch (e) {
              // A failed (or, offline, never generated) retry keeps the checked first trace (Phase 1 dropped the flow).
              quota(e);
              unsupported.push(`Flow '${f.title}': the retry failed; kept the first trace`);
            }
          }
          const out = [];
          entries.forEach((e, i) => {
            if (!e.stop) {   // its reference failed: never shown as fact
              unsupported.push(`Flow '${f.title}', stop ${i + 1} (${e.shown}): dropped, ${e.result.check_reason}`);
              failedStops++;
              return;
            }
            out.push({ ...e.stop, check: e.result.check, check_reason: e.result.check === "failed" ? e.result.check_reason : null });
            if (e.result.check === "failed") {
              unsupported.push(`Flow '${f.title}', stop ${i + 1} (${e.shown}): ${e.result.check_reason}`);
              failedStops++;
            }
          });
          if (!out.length) unsupported.push(`Flow '${f.title}': no stop has a valid reference`);
          else {
            kept.push({ title: f.title, files: new Set(out.map(s => s.ref.file)) });
            tours.push({ kind: "flow", title: f.title, summary: str(draft.summary), stops: out });
          }
        } catch (e) {
          quota(e);
          unsupported.push(`Flow '${f.title}': dropped, ${why(e)}`);
        }
      }
    }
    done++;
    onFlow(done, planned.length, f.title);
  }
  return { flows: tours, unsupported, failedStops, tokens, planned: planned.length };
}
