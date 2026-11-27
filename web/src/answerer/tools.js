// Layer 3 tools (SPEC.md "Interfaces (A3)" §7): function declarations for the cloud model, and the
// code that runs them over Layer 1 (StructureIndex, §4), Layer 2 (SearchIndex, §5) and the code at
// index.commit (WalkthroughData.fileText, §2).
//
// AGENTS.md "Tools never raise": every tool returns a readable string the model can act on, errors
// included ("Error: X is not in this walkthrough. Files with that name: ..."). runTool() catches
// anything a layer throws and turns it into such a string.
//
// Declarations follow @firebase/ai 3.1.0 ai-public.d.ts: FunctionDeclarationsTool
// {functionDeclarations: FunctionDeclaration[]} (max 64), FunctionDeclaration {name, description,
// parameters?: ObjectSchema | ObjectSchemaRequest}. We pass plain ObjectSchemaRequest objects
// (type: "object", lowercase types as the SDK's Schema helpers emit), not the Schema helpers, so this
// module has no Firebase import and runs in Node tests.
// Doc: https://firebase.google.com/docs/ai-logic/function-calling

export const READ_MAX_LINES = 200;        // per read_lines call
export const READ_CHAR_BUDGET = 60_000;   // all read_lines output in one answer
export const LINE_MAX_CHARS = 400;        // one code line, as shown to the model
export const TOOL_RESULT_MAX_CHARS = 8_000;
const LIST_MAX = 40;

const str = (description) => ({ type: "string", description });
const int = (description) => ({ type: "integer", description });
const obj = (properties, required = []) => ({ type: "object", properties, required });

/** @type {{name: string, description: string, parameters: object}[]} */
export const FUNCTION_DECLARATIONS = [
  { name: "find_symbol",
    description: "Find where a function, class, method or other symbol is defined. Returns each match with its file and line range. Use 'Parent.name' for a method.",
    parameters: obj({ name: str("The symbol name, e.g. 'ExecuteC' or 'Command.ExecuteC'."),
                      file: str("Optional: only look in this file path."),
                      kind: str("Optional: only this kind, e.g. 'function', 'method', 'class', 'struct'.") }, ["name"]) },
  { name: "imports_of",
    description: "List the repository files that a file imports.",
    parameters: obj({ path: str("A file path from the walkthrough.") }, ["path"]) },
  { name: "importers_of",
    description: "List the repository files that import a file.",
    parameters: obj({ path: str("A file path from the walkthrough.") }, ["path"]) },
  { name: "module_of",
    description: "Name the module (top-level part of the walkthrough) a file belongs to.",
    parameters: obj({ path: str("A file path from the walkthrough.") }, ["path"]) },
  { name: "module_imports",
    description: "List the modules a module imports from, with how many import lines each.",
    parameters: obj({ module: str("A module name, e.g. '(root)' or 'doc'.") }, ["module"]) },
  { name: "module_importers",
    description: "List the modules that import from a module, with how many import lines each.",
    parameters: obj({ module: str("A module name.") }, ["module"]) },
  { name: "import_path",
    description: "Find the shortest chain of imports from one file (or module) to another.",
    parameters: obj({ from: str("Start file path or module."), to: str("End file path or module."),
                      level: { type: "string", enum: ["file", "module"], description: "'file' (default) or 'module'." } },
                    ["from", "to"]) },
  { name: "file_facts",
    description: "Facts about one file: module, language, line count, symbols with line ranges, imports and importers.",
    parameters: obj({ path: str("A file path from the walkthrough.") }, ["path"]) },
  { name: "search_notes",
    description: "Keyword search over the walkthrough's notes and symbol names. Returns the best matches with their line ranges when they have one.",
    parameters: obj({ query: str("Keywords."), module: str("Optional: only this module."),
                      kinds: { type: "array", items: { type: "string" },
                               description: "Optional: only these kinds: overview, module, folder, file, symbol, stop, glossary, note." },
                      limit: int("Optional: how many results, 1 to 20 (default 8).") }, ["query"]) },
  { name: "read_lines",
    description: `Read lines of a file at the walkthrough's commit, 1-based and inclusive, at most ${READ_MAX_LINES} lines per call. Each line comes back prefixed with its number. Cite only ranges you read here or got from another tool.`,
    parameters: obj({ file: str("A file path from the walkthrough."), start: int("First line, 1-based."),
                      end: int("Last line, inclusive.") }, ["file", "start", "end"]) },
];

export const TOOL_NAMES = FUNCTION_DECLARATIONS.map(d => d.name);

/** The `tools` array for getGenerativeModel / cloudModel: one FunctionDeclarationsTool. */
export function toolsParam() {
  return [{ functionDeclarations: FUNCTION_DECLARATIONS }];
}

// ---------------------------------------------------------------- helpers

const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const refText = (r) => (r && r.file ? `${r.file}:${r.start_line}-${r.end_line}` : "");
function listText(items, fmt = String) {
  const shown = items.slice(0, LIST_MAX).map(x => `- ${fmt(x)}`);
  if (items.length > LIST_MAX) shown.push(`- … and ${items.length - LIST_MAX} more`);
  return shown.join("\n");
}
function normPath(p) {
  return String(p ?? "").trim().replace(/^\.\//, "").replace(/^\/+/, "");
}
function toInt(v) {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return Number.isInteger(n) ? n : null;
}

/**
 * Per-answer tool state: the walkthrough's files (from allParts) and the read budget.
 * @param {{data: object, structure: object, search: object}} layers
 */
export async function makeToolbox({ data, structure, search }) {
  const files = new Map();     // path -> {lines, module}
  const modules = new Set((data.index?.modules || []).map(m => m.module));
  for (const part of await data.allParts()) {
    modules.add(part.module);
    for (const f of part.files || []) files.set(f.path, { lines: f.lines, module: part.module });
  }
  const state = { readChars: 0 };

  function unknownFile(p) {
    const base = p.split("/").pop().toLowerCase();
    const same = base ? [...files.keys()].filter(k => k.split("/").pop().toLowerCase() === base) : [];
    const near = same.length ? same
      : [...files.keys()].filter(k => base.length >= 3 && k.toLowerCase().includes(base.replace(/\.[^.]*$/, "")));
    const hint = near.length ? ` Files with that name: ${near.slice(0, 10).join(", ")}.`
                             : " Use search_notes or find_symbol to find the right path.";
    return `Error: ${p || "(empty path)"} is not in this walkthrough.${hint}`;
  }
  function unknownModule(m) {
    const all = [...modules];
    const lower = m.toLowerCase();
    const near = all.filter(x => x.toLowerCase().includes(lower) || lower.includes(x.toLowerCase()));
    return `Error: ${m || "(empty)"} is not a module in this walkthrough. Modules: ${(near.length ? near : all).slice(0, 30).join(", ")}.`;
  }
  const needFile = (p) => (files.has(p) ? null : unknownFile(p));

  const impl = {
    find_symbol({ name, file, kind }) {
      const n = String(name ?? "").trim();
      if (!n) return "Error: find_symbol needs a name.";
      const f = file ? normPath(file) : undefined;
      if (f && !files.has(f)) return unknownFile(f);
      const hits = structure.findSymbol(n, { ...(f ? { file: f } : {}), ...(kind ? { kind: String(kind) } : {}) }) || [];
      if (!hits.length) return `No symbol named ${n}${f ? ` in ${f}` : ""}${kind ? ` of kind ${kind}` : ""}. Try search_notes with a keyword.`;
      return listText(hits, h => `${h.parent ? h.parent + "." : ""}${h.name} (${h.kind}) in ${refText(h.ref)}` +
                                 `${h.plain ? ` — ${cut(h.plain, 160)}` : ""}`);
    },
    imports_of({ path }) {
      const p = normPath(path);
      const bad = needFile(p); if (bad) return bad;
      const xs = structure.importsOf(p) || [];
      return xs.length ? `${p} imports ${xs.length} repository file(s):\n${listText(xs)}` : `${p} imports no other repository files.`;
    },
    importers_of({ path }) {
      const p = normPath(path);
      const bad = needFile(p); if (bad) return bad;
      const xs = structure.importersOf(p) || [];
      return xs.length ? `${xs.length} file(s) import ${p}:\n${listText(xs)}` : `No repository file imports ${p}.`;
    },
    module_of({ path }) {
      const p = normPath(path);
      const bad = needFile(p); if (bad) return bad;
      const m = structure.moduleOf(p);
      return m ? `${p} is in module ${m}.` : `Error: no module is recorded for ${p}.`;
    },
    module_imports({ module }) {
      const m = String(module ?? "").trim();
      if (!modules.has(m)) return unknownModule(m);
      const xs = structure.moduleImports(m) || [];
      return xs.length ? `Module ${m} imports from:\n${listText(xs, x => `${x.to} (${x.count} import lines)`)}`
                       : `Module ${m} imports from no other module.`;
    },
    module_importers({ module }) {
      const m = String(module ?? "").trim();
      if (!modules.has(m)) return unknownModule(m);
      const xs = structure.moduleImporters(m) || [];
      return xs.length ? `Modules that import from ${m}:\n${listText(xs, x => `${x.from} (${x.count} import lines)`)}`
                       : `No other module imports from ${m}.`;
    },
    import_path({ from, to, level }) {
      const lv = level === "module" ? "module" : "file";
      const a = lv === "file" ? normPath(from) : String(from ?? "").trim();
      const b = lv === "file" ? normPath(to) : String(to ?? "").trim();
      if (lv === "file") { const bad = needFile(a) || needFile(b); if (bad) return bad; }
      else { if (!modules.has(a)) return unknownModule(a); if (!modules.has(b)) return unknownModule(b); }
      const chain = structure.importPath(a, b, lv);
      return chain ? `Import chain (${chain.length - 1} step(s)): ${chain.join(" -> ")}`
                   : `No import chain from ${a} to ${b} at ${lv} level (within 12 steps).`;
    },
    file_facts({ path }) {
      const p = normPath(path);
      const bad = needFile(p); if (bad) return bad;
      const f = structure.fileFacts(p);
      if (!f) return unknownFile(p);
      const lines = [`${f.path}: module ${f.module}, ${f.language || "unknown language"}, ${f.lines} lines, ${f.explained || "not explained"}.`];
      if (f.symbols?.length) lines.push(`Symbols (${f.symbols.length}):\n` +
        listText(f.symbols, s => `${s.parent ? s.parent + "." : ""}${s.name} (${s.kind}) ${refText(s.ref)}`));
      lines.push(f.imports?.length ? `Imports:\n${listText(f.imports)}` : "Imports: none in the repository.");
      lines.push(f.imported_by?.length ? `Imported by:\n${listText(f.imported_by)}` : "Imported by: no repository file.");
      return lines.join("\n");
    },
    search_notes({ query, module, kinds, limit }) {
      const q = String(query ?? "").trim();
      if (!q) return "Error: search_notes needs a query.";
      const m = module ? String(module).trim() : undefined;
      if (m && !modules.has(m)) return unknownModule(m);
      const lim = Math.min(20, Math.max(1, toInt(limit) ?? 8));
      const ks = Array.isArray(kinds) && kinds.length ? kinds.map(String) : undefined;
      const hits = search.search(q, { limit: lim, ...(m ? { module: m } : {}), ...(ks ? { kinds: ks } : {}) }) || [];
      if (!hits.length) return `No notes match "${q}". Try other words, or find_symbol for an exact name.`;
      return hits.map(h => `- [${h.kind}] ${h.title}${h.ref ? ` (${refText(h.ref)})` : ""}${h.module ? ` · module ${h.module}` : ""}` +
                           `${h.text ? `\n  ${cut(String(h.text).replace(/\s+/g, " "), 300)}` : ""}`).join("\n");
    },
    async read_lines({ file, start, end }) {
      const p = normPath(file);
      const bad = needFile(p); if (bad) return bad;
      let s = toInt(start), e = toInt(end);
      if (s === null || e === null) return "Error: read_lines needs whole-number start and end lines (1-based).";
      if (s < 1) return `Error: start must be 1 or more (lines are 1-based); got ${s}.`;
      if (e < s) return `Error: end (${e}) is before start (${s}).`;
      if (state.readChars >= READ_CHAR_BUDGET)
        return "Error: the reading budget for this question is used up. Answer from what you have read.";
      const text = await data.fileText(p);
      if (text == null) return `Error: the code of ${p} is not available right now (offline, or not saved). Use file_facts or search_notes instead.`;
      const all = text.split("\n");
      if (all.length > 1 && all[all.length - 1] === "") all.pop();   // trailing newline is not a line
      const total = all.length;
      if (s > total) return `Error: ${p} has ${total} lines; start ${s} is past the end.`;
      const notes = [];
      if (e > total) { notes.push(`(${p} has ${total} lines; showing up to line ${total}.)`); e = total; }
      if (e - s + 1 > READ_MAX_LINES) { notes.push(`(At most ${READ_MAX_LINES} lines per call; showing ${s}-${s + READ_MAX_LINES - 1}. Call again for more.)`); e = s + READ_MAX_LINES - 1; }
      const out = [];
      let used = 0, last = s - 1;
      for (let i = s; i <= e; i++) {
        const line = `${i}  ${cut(all[i - 1], LINE_MAX_CHARS)}`;
        if (state.readChars + used + line.length + 1 > READ_CHAR_BUDGET) {
          notes.push(`(Reading budget reached; stopped after line ${last}.)`);
          break;
        }
        out.push(line); used += line.length + 1; last = i;
      }
      state.readChars += used;
      if (!out.length) return "Error: the reading budget for this question is used up. Answer from what you have read.";
      return `${p}:${s}-${last}\n${out.join("\n")}${notes.length ? "\n" + notes.join("\n") : ""}`;
    },
  };

  /**
   * Run one tool call. Never throws.
   * @param {string} name @param {object} args
   * @returns {Promise<string>}
   */
  async function runTool(name, args) {
    const fn = Object.hasOwn(impl, name) ? impl[name] : null;
    if (!fn) return `Error: there is no tool named ${name}. Tools: ${TOOL_NAMES.join(", ")}.`;
    try {
      const a = args && typeof args === "object" && !Array.isArray(args) ? args : {};
      const r = await fn(a);
      return cut(String(r), TOOL_RESULT_MAX_CHARS);
    } catch (e) {
      return `Error: ${name} failed: ${cut(String(e?.message || e), 300)}`;
    }
  }

  return { runTool, files, modules, state };
}
