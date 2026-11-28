// Prompt templates for the Studio generation pipeline. Port of walkthrough/prompts.py.
// Plain-language-first: what it's for, why it exists, how it works; jargon explained; nothing
// the code does not show. Workers cite code they read in this run.
//
// SPEC.md Studio step 4 and plan.md fix-list item 7: each prompt opens with
// "Write for someone on their first day who has never seen this codebase."
// file/module prompts include one good and one bad example.
// STYLE carries a banned-jargon list.
// readabilityProblems(text) is a pure function exported from this file.
//
// Bump NOTES_VERSION whenever any prompt here changes — it is part of every file's cache key
// (SPEC "Caching"), so cached notes written with old prompts are rebuilt.

export const NOTES_VERSION = "v3.0";
export const SCHEMA_VERSION = 2;

// Words that make notes hard to understand (SPEC.md Studio step 4).
// When these appear in a plain field, readabilityProblems() flags them.
export const BANNED_JARGON = [
  "leverages",
  "facilitates",
  "encapsulates",
  "abstraction layer",
  "boilerplate",
  "glue code",
];

/**
 * Check a plain-language note for readability problems.
 * Returns [] if the text is fine, or a list of problem strings if it isn't.
 * Rules (SPEC.md Studio step 4):
 *   - average sentence length > 20 words is a problem
 *   - any banned jargon word or phrase found in the text is a problem
 *
 * @param {string} text
 * @returns {string[]}
 */
export function readabilityProblems(text) {
  if (!text || typeof text !== "string") return [];
  const problems = [];

  // Split on sentence-ending punctuation. Each sentence must have at least one word.
  const sentences = text.split(/[.!?]+/).map(s => s.trim()).filter(s => s.length > 0);
  if (sentences.length > 0) {
    const totalWords = sentences.reduce((sum, s) => sum + s.split(/\s+/).filter(w => w.length > 0).length, 0);
    const avgLen = totalWords / sentences.length;
    if (avgLen > 20) {
      problems.push(
        `Average sentence length is ${avgLen.toFixed(1)} words (limit: 20). ` +
        "Split long sentences into shorter ones."
      );
    }
  }

  // Check for banned jargon (case-insensitive).
  const lower = text.toLowerCase();
  for (const word of BANNED_JARGON) {
    if (lower.includes(word.toLowerCase())) {
      problems.push(`Banned jargon found: "${word}". Replace with plain words.`);
    }
  }

  return problems;
}

// Shared style rules appended to every writing prompt so they stay in one place to tune.
// (Port of prompts.py STYLE, with the plain-language upgrade from SPEC.md Studio step 4.)
const STYLE = `How to write:
- Write for someone on their first day who has never seen this codebase.
- Say what the code is FOR before saying how it works.
- Use plain, everyday words. Explain any jargon you cannot avoid.
- Use an everyday comparison only when it genuinely helps — not as decoration.
- Keep the technical note short and separate from the plain note.
- No padding, no praise, no guesses. Say only what the text in front of you shows.
- Do not use: "leverages", "facilitates", "encapsulates", "abstraction layer", "boilerplate", "glue code".

Good plain note: "This file defines the route handlers for the HTTP API. When a request arrives, it checks the user's session, then calls the right function in the core layer and sends the result back as JSON."
Bad plain note: "This module encapsulates the HTTP layer by leveraging abstractions to facilitate request handling."`;

// ---------------------------------------------------------------- files

/**
 * Prompt for a full file explanation (< CHUNK_LINES = 500 lines).
 * @param {object} file  — scanner file entry
 * @param {object} context  — { module, imports, importedBy, symbols, codeWithLines, outside? }
 * @returns {string}
 */
export function filePrompt(file, context) {
  const { module, imports = [], importedBy = [], outside = [], codeWithLines, symbols = [] } = context;
  const symbolLines = symbols.length
    ? symbols.map(s => `  ${s.name} (${s.kind}, lines ${s.line}–${s.end_line ?? s.line}${s.parent ? `, in ${s.parent}` : ""})`).join("\n")
    : "  (none)";
  const importStr = imports.length ? imports.join(", ") : "(none)";
  const importedByStr = importedBy.length ? importedBy.join(", ") : "(none)";
  const outsideStr = outside.length ? outside.map(o => o.spec || String(o)).join(", ") : "(none)";
  return `Write for someone on their first day who has never seen this codebase.
Explain one file of the repository to that developer.

File: ${file.path} (${file.language}, ${file.lines} lines), in module ${module}
Repo files it imports: ${importStr}
Repo files that import it: ${importedByStr}
Outside imports: ${outsideStr}

Symbols the code map found in it (name, kind, lines):
${symbolLines}

The code, with line numbers:
${codeWithLines}

Write the file's note. For symbols, name them exactly as the list gives them; the line numbers
are filled in from the list for you. Only for a symbol that is not in the list, give its first and
last line from the numbered code above.

${STYLE}`;
}

/**
 * Prompt for a chunk of a long file (>= CHUNK_LINES lines, 40-line overlap).
 * @param {object} file  — scanner file entry
 * @param {object} context  — { module, part, start, end, symbols, codeWithLines }
 * @returns {string}
 */
export function chunkPrompt(file, context) {
  const { module, part, start, end, symbols = [], codeWithLines } = context;
  const symbolLines = symbols.length
    ? symbols.map(s => `  ${s.name} (${s.kind}, lines ${s.line}–${s.end_line ?? s.line})`).join("\n")
    : "  (none)";
  return `Write for someone on their first day who has never seen this codebase.
You are reading part ${part} of a long file. Another step will combine the notes on all parts.

File: ${file.path} (${file.language}, ${file.lines} lines), in module ${module}
This part: lines ${start}–${end}

Symbols the code map found in this part (name, kind, lines):
${symbolLines}

The code, with line numbers:
${codeWithLines}

Write notes on this part only. Name symbols exactly as the list gives them. Only for a symbol that
is not in the list, give its first and last line from the numbered code above.

${STYLE}`;
}

/**
 * Prompt to merge chunk notes for a long file into the full file note.
 * @param {object} file  — scanner file entry
 * @param {object} context  — { module, imports, importedBy, chunks: string[] }
 * @returns {string}
 */
export function mergePrompt(file, context) {
  const { module, imports = [], importedBy = [], chunks = [] } = context;
  const importStr = imports.length ? imports.join(", ") : "(none)";
  const importedByStr = importedBy.length ? importedBy.join(", ") : "(none)";
  return `Write for someone on their first day who has never seen this codebase.
Combine notes on the parts of one long file into the file's note for that developer.

File: ${file.path} (${file.language}, ${file.lines} lines), in module ${module}
Repo files it imports: ${importStr}
Repo files that import it: ${importedByStr}

Notes on each part, in order:
${chunks.map((c, i) => `Part ${i + 1}:\n${c}`).join("\n\n")}

Use only what these notes say.

${STYLE}`;
}

/**
 * Prompt for a summary of a non-code file (doc, config, notebook).
 * @param {object} file  — scanner file entry
 * @param {string} head  — first lines of the file
 * @returns {string}
 */
export function summaryPrompt(file, head) {
  const kindLabel = { doc: "document", config: "config", notebook: "notebook", data: "data file" }[file.kind] || file.kind;
  return `Write for someone on their first day who has never seen this codebase.
Summarise one non-code file for that developer: what it is for, and what a newcomer needs to know about it.

File: ${file.path} (${kindLabel}, ${file.lines} lines), in module ${file.module || "(root)"}

${head}

${STYLE}`;
}

// ---------------------------------------------------------------- folders and modules

/**
 * Prompt for a folder note, rolled up from child summaries.
 * @param {string} folder  — folder path
 * @param {Array<{path: string, plain: string}>} childSummaries
 * @returns {string}
 */
export function folderPrompt(folder, childSummaries) {
  const children = childSummaries
    .map(c => `  ${c.path}: ${(c.plain || "").slice(0, 300)}`)
    .join("\n");
  return `Write for someone on their first day who has never seen this codebase.
Describe one folder for that developer, from the notes on what it holds.

Folder: ${folder || "(root)"}
${children}

Say what the folder is for as a whole. Do not list every file.

${STYLE}`;
}

/**
 * Prompt for a module note, from folder summaries and scanner edges.
 * @param {object} module  — { id, entry_files, file_count, code_lines, uses, used_by }
 * @param {Array<{path: string, plain: string}>} folderSummaries
 * @returns {string}
 */
export function modulePrompt(module, folderSummaries) {
  const uses = (module.uses || []).map(([m, n]) => `${m} (${n} imports)`).join(", ") || "(none)";
  const usedBy = (module.used_by || []).map(([m, n]) => `${m} (${n} imports)`).join(", ") || "(none)";
  const notes = folderSummaries
    .map(f => `  ${f.path}: ${(f.plain || "").slice(0, 300)}`)
    .join("\n");
  return `Write for someone on their first day who has never seen this codebase.
Describe one module (a big part) for that developer, from the notes on its folders and files and the import counts the code map measured.

Module: ${module.id}
Entry points: ${(module.entry_files || []).join(", ") || "(none)"}
Files: ${module.file_count || 0}, code lines: ${module.code_lines || 0}
Uses (module, number of file imports): ${uses}
Used by (module, number of file imports): ${usedBy}

Notes on what it holds:
${notes}

Good module note: "This module handles all database reads and writes. Everything that needs to store or retrieve data calls the functions here. It sits between the application logic and the database driver."
Bad module note: "This module encapsulates the data-access layer, leveraging abstraction to facilitate persistence."

${STYLE}`;
}

// ---------------------------------------------------------------- module tours

/**
 * Prompt to write a guided tour through a module.
 * @param {string} moduleId
 * @param {Array<{file: string, note?: string, symbols?: object[]}>} files  — in tour order
 * @param {Map<string, object[]>} symbolsPerFile  — path -> scanner symbols
 * @returns {string}
 */
export function tourPrompt(moduleId, files, symbolsPerFile) {
  const stopLines = files.map((f, i) => {
    const syms = symbolsPerFile.get(f.file) || [];
    const symList = syms.length
      ? syms.slice(0, 10).map(s => `    ${s.name} (${s.kind})`).join("\n")
      : "    (none)";
    const note = f.note ? `\n  Note: ${f.note.slice(0, 300)}` : "";
    return `Stop ${i + 1}: ${f.file}${note}\n  Symbols:\n${symList}`;
  }).join("\n\n");

  return `Write for someone on their first day who has never seen this codebase.
Write a guided tour through the module "${moduleId}" for that developer. The tour has one stop per file below, in this order; the order follows the code's own imports, starting where the module is entered.

${stopLines}

For each stop, pick the one symbol from that file's list that best shows what the file does at
this point of the tour, by its exact name (or leave it empty for a file with no list). Its lines are
filled in from the list for you, and a checker will compare your explanation with that code, so say
only what that code does, as the notes describe it.

${STYLE}`;
}

/**
 * Prompt to rewrite failed tour stops.
 * @param {string} moduleId
 * @param {Array<{file: string, symbol: string, title: string, explanation: string, technical: string, problem: string, codeAt: string, symbols: object[]}>} failures
 * @returns {string}
 */
export function tourFixPrompt(moduleId, failures) {
  const failureLines = failures.map(f => {
    const syms = (f.symbols || []).slice(0, 10).map(s => `    ${s.name} (${s.kind})`).join("\n") || "    (none)";
    return `File: ${f.file}
Symbol picked: ${f.symbol || "(none)"}
Title: ${f.title}
Explanation: ${f.explanation}
Problem: ${f.problem}
Symbols available:
${syms}
Code at the cited range:
${f.codeAt}`;
  }).join("\n\n---\n\n");

  return `Write for someone on their first day who has never seen this codebase.
Some stops of a tour through the module "${moduleId}" failed a check against the code they point at.

${failureLines}

For each failed stop, write it again for the same file: pick the symbol whose code shows what you
say (by its exact name from the list, or empty for the file's first lines), and say only what that
code does. The code each stop pointed at is shown so you can see what it really does.

${STYLE}`;
}

// ---------------------------------------------------------------- checker

/**
 * Prompt for a stop-check: does this code support the claim?
 * @param {string} claim  — stop explanation + technical note
 * @param {string} file
 * @param {number} start
 * @param {number} end
 * @param {string} code  — the code at that range
 * @returns {string}
 */
export function checkPrompt(claim, file, start, end, code) {
  return `A walkthrough of a codebase makes this claim:

${claim}

It points at ${file}, lines ${start}–${end}:

${code}

Does that code support the claim? Answer no if the code is about something else, says the
opposite, or the claim adds details the code does not show.`;
}

// ---------------------------------------------------------------- assembler

/**
 * Prompt for the assembly step: overview, glossary, first_steps.
 * @param {object} context  — { repo, tree, readme, folderNotes, moduleNotes }
 * @returns {string}
 */
export function assemblePrompt(context) {
  const { repo, tree, readme, folderNotes = [], moduleNotes = [] } = context;
  const folderLines = folderNotes.map(f => `  ${f.path}: ${(f.plain || "").slice(0, 300)}`).join("\n");
  const moduleLines = moduleNotes.map(m => `  ${m.module}:\n    ${(m.plain || "").slice(0, 400)}`).join("\n\n");
  return `Write for someone on their first day who has never seen this codebase.
You are writing the front page of a walkthrough of the repository "${repo}" for that developer.

The file tree:
${tree}

The README (may be empty):
${readme || "(no README)"}

Notes on each top-level folder:
${folderLines || "  (none)"}

Notes on each module, with the files and symbols they mention:
${moduleLines || "  (none)"}

Write the overview, one purpose line for each top-level folder, a glossary of the
project-specific words a newcomer will meet, and three to five common first tasks with where to
start each. When you point at code, name a file and a symbol from the notes above. If the README
gives no run commands, leave how_to_run empty rather than guessing.

${STYLE}`;
}

// ---------------------------------------------------------------- flows (port of prompts.py "flows")

/**
 * A short text version of the repo map for the flow planner. Port of walkthrough/scan.py summary().
 * @param {object} map repo map v2
 */
export function mapSummary(map) {
  const files = Object.values(map.files || {});
  const count = (key) => {
    const c = new Map();
    for (const f of files) if (f[key]) c.set(f[key], (c.get(f[key]) || 0) + 1);
    return [...c].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  };
  const list = (pairs, n = 99) => pairs.slice(0, n).map(([k, v]) => `${k} ${v}`).join(", ");
  const entries = map.entry_points || [];
  const out = [
    `Repository: ${map.root_name || "(repo)"}`,
    `Files: ${files.length}, folders: ${Object.keys(map.folders || {}).length}, internal import edges: ${(map.edges || []).length}`,
    `Languages: ${list(count("language"), 12)}`,
    `Kinds: ${list(count("kind"))}`,
    `Entry points: ${entries.slice(0, 20).join(", ") || "none found"}${entries.length > 20 ? ` (+${entries.length - 20} more)` : ""}`,
    `README: ${map.readme || "none"}`,
    "",
    "Modules (largest first):",
  ];
  for (const m of Object.values(map.modules || {})) {
    const dep = (m.depends_on || []).length ? ` -> uses ${m.depends_on.join(", ")}` : "";
    out.push(`- ${m.id}: ${(m.files || []).length} files, ${m.code_lines || 0} code lines${dep}${m.isolated ? " (isolated)" : ""}`);
  }
  return out.join("\n");
}

/** Prompt for the flow planner (prompts.py FLOW_PLAN_PROMPT). */
export function flowPlanPrompt(summary, entryPoints, maxFlows, candidates = []) {
  // Issue 56: the files a flow may start at, so a library with no entry points doesn't make one up.
  const list = candidates.length
    ? `Files a flow may start at (choose entry_file only from this list, copied exactly):
${candidates.map(c => `- ${c.path} (module ${c.module}; ${c.why})`).join("\n")}`
    : "";
  return `Here is the map of a repository:

${summary}

Entry points: ${entryPoints.join(", ") || "none found"}
${list ? `\n${list}\n` : ""}
Every module will get its own tour of what is inside it. Your job is only the paths that cross
modules: a request from arrival to response, a job from trigger to result, a command from input
to output, data from ingestion to storage.

Propose one flow per genuinely distinct path that crosses modules, at most ${maxFlows}. Scale to the
entry points: a small tool may have one, a large service several. Never pad. If several entry
points (say a REST API and a CLI) hand off to the same function, that is one path: pick one entry
point for it. Each flow must start at a file from the repo map${candidates.length ? `, one from the list above. A library with no
main program still has paths worth a tour: a public call from the API a user calls, through the
modules that do the work` : ""}.

Phrase each flow as the question a newcomer would ask.`;
}

/** The tracer's rules (prompts.py TRACER_PROMPT), sent as the system instruction of every tracer call. */
export const TRACER_RULES = `You trace one path that data takes through a codebase, for a developer on their first day.
The message gives you a question and the file where the path starts.

Start at that file. Follow the calls: read the code, use file_info to see a file's symbols and what
it imports, and grep to find where a function is defined or called. Stop when the path reaches its
end (a response is returned, data is stored, or output is shown). Do not repeat a call you already
made; its result is above.

Go deep, not wide. When a function only hands the work to another module (a facade, a route
handler, a wrapper), follow the call into that module and show where the real work happens.

Write the path as four to seven stops, in the order the data moves. For each stop: a short title,
what happens there and why in two to four plain sentences, a one-sentence technical note, the
function or class it is in (by the name file_info lists), and the file and exact line range you
read, like (api/routes/login.ts:12-30). Only include code you have read in this task.

${STYLE}`;

/** The tracer's task message (pipeline.py trace_task). */
export function tracerTask(title, entry) {
  return `Question: ${title}\nThe path starts in: ${entry}`;
}

/** The tool-free write-up after the step limit (prompts.py WRITEUP_PROMPT). */
export function writeupPrompt(task, transcript) {
  return `You have used all the steps allowed for this task. Write up the answer now from what you
already read below; do not ask for more tools. Only include code you read.

The task:
${task}

What you read so far:
${transcript || "(nothing)"}`;
}

/** Turn a trace into FlowDraftSchema (prompts.py TO_FLOW). */
export function toFlowPrompt(title, trace) {
  return `Turn this trace into the structured form for the tour "${title}".
Keep every file, symbol and line reference exactly as the trace gives it; do not add stops.

${trace}`;
}

/** The one retry after failed stops (prompts.py FIX_FLOW). */
export function fixFlowPrompt(failures) {
  return `Some stops in this tour failed a check against the code they cite:

${failures}

Re-read those files and correct the stops: fix the symbol, the line ranges or the explanations so
each stop says only what its code shows. Return the whole trace again in the same format.`;
}
