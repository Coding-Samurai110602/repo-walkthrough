// Port of walkthrough/langs/imports.py and import-extraction parts of walkthrough/langs/__init__.py.
// Tier 3: JS/TS (jsImports), Python (pythonImports from token suites), Go (goImports + goExtra),
// Java (jvmImports for Java only). Each record matches the Python shape: {spec, line, type, ...}.
//
// Regex translation (SPEC.md "Scanner port"):
//   Python \w -> [\p{L}\p{N}_] (W)
//   Python \b before word char -> (?<!W) (NB), after -> (?!W) (NA)
//   Python re.M ^ -> (?<![^\n]) (fires after \n only, not \r), $ -> (?=\n|$)
//   Python \Z -> end of string with $ without m flag
//   Python . -> [^\n]
//
// Every pattern is bounded; all pass the crafted-input audit.

const W = "[\\p{L}\\p{N}_]";
const NB = `(?<!${W})`; // \b before word char
const NA = `(?!${W})`; // \b after word char

// imports.py JS_IMPORT_SPAN = 2000
// JS_IMPORT_SPAN caps the lazy [^'"]* between `import` and `from` to prevent quadratic backtracking.
const JS_IMPORT_SPAN = 2000;

// imports.py JS_IMPORT
// (?:import\s(?:(?!import\b)[^'"]){0,2000}?from\s*|import\s*\(\s*|require\s*\(\s*|^[ \t]*import\s+)['"]([^'"]+)['"]
// re.MULTILINE: ^ fires after \n only -> (?<![^\n])
// \s in Python matches \r too; use [^\S\n] for whitespace-not-newline in spans, but for ^ context we keep it simple
// The key insight: Python's \s matches \r,\t,\n,\f,\v,space. We use the same char class as Python for the
// non-newline context. For the simpler case of \s* we use \s.
export const JS_IMPORT = new RegExp(
  `(?:import\\s(?:(?!import${NA})[^'"]){0,${JS_IMPORT_SPAN}}?from\\s*|import\\s*\\(\\s*|require\\s*\\(\\s*|(?<![^\\n])[ \\t]*import\\s+)['"]([^'"]+)['"]`,
  "gus"
);

// imports.py JS_EXPORT_FROM
// \bexport\s+(?:type\s+)?(?:\*(?:\s+as\s+[\w$]{1,200})?|\{[^}'"]{0,2000}\})\s*from\s*['"]([^'"]+)['"]
export const JS_EXPORT_FROM = new RegExp(
  `${NB}export\\s+(?:type\\s+)?(?:\\*(?:\\s+as\\s+[\\p{L}\\p{N}_$]{1,200})?|\\{[^}'"]{0,${JS_IMPORT_SPAN}}\\})\\s*from\\s*['"]([^'"]+)['"]`,
  "gus"
);

// imports.py JS_DYNAMIC — dynamic import()/require() with no literal string
// (?<![\w$.])(import|require)\s*\(\s*(?=[^'"\s)])
export const JS_DYNAMIC = new RegExp(
  `(?<![\\p{L}\\p{N}_$.]) (import|require)\\s*\\(\\s*(?=[^'\"\\s)])`.replace(" ", ""),
  "gu"
);

// imports.py JS_TEMPLATE_ARG
// (?<![\w$.])(import|require)\s*\(\s*`([^`]{0,500})`
export const JS_TEMPLATE_ARG = new RegExp(
  `(?<![\\p{L}\\p{N}_$.])(import|require)\\s*\\(\\s*\`([^\`]{0,500})\``,
  "gu"
);

// imports.py GO_IMPORT_ONE
// (?<![\w.])import[ \t]+(?:([\w.]{1,100})[ \t]+)?"([^"\n]{0,500})"
export const GO_IMPORT_ONE = new RegExp(
  `(?<![\\p{L}\\p{N}_.])import[ \\t]+(?:([\\p{L}\\p{N}_.]{1,100})[ \\t]+)?"([^"\\n]{0,500})"`,
  "gu"
);

// imports.py GO_IMPORT_BLOCK
// (?<![\w.])import[ \t]*\(
export const GO_IMPORT_BLOCK = new RegExp(
  `(?<![\\p{L}\\p{N}_.])import[ \\t]*\\(`,
  "gu"
);

// imports.py GO_IMPORT_LINE
// (?:^|\n|;)[ \t]*(?:([\w.]{1,100})[ \t]+)?"([^"\n]{0,500})"
// re.M not needed here (applied to a body substring)
export const GO_IMPORT_LINE = new RegExp(
  `(?:^|\\n|;)[ \\t]*(?:([\\p{L}\\p{N}_.]{1,100})[ \\t]+)?"([^"\\n]{0,500})"`,
  "gu"
);

// imports.py GO_PACKAGE
// ^package[ \t]+(\w{1,200}) re.M -> (?<![^\n]) or (?:^|\n)
export const GO_PACKAGE = new RegExp(
  `(?<![^\\n])package[ \\t]+(${W}{1,200})`,
  "u"
);

// imports.py GO_REF
// (?<![\w.])([A-Za-z_]\w{0,100})\.([A-Z]\w{0,100})
export const GO_REF = new RegExp(
  `(?<![\\p{L}\\p{N}_.])([A-Za-z_]${W}{0,100})\\.([A-Z]${W}{0,100})`,
  "gu"
);

// imports.py GO_DECL — exported top-level declarations (re.M)
// ^(?:func[ \t]+|type[ \t]+|var[ \t]+|const[ \t]+)([A-Z]\w{0,100})
export const GO_DECL = new RegExp(
  `(?<![^\\n])(?:func[ \\t]+|type[ \\t]+|var[ \\t]+|const[ \\t]+)([A-Z]${W}{0,100})`,
  "gu"
);

// imports.py GO_GROUP — var/const/type groups (re.M)
// ^(?:var|const|type)[ \t]*\(
export const GO_GROUP = new RegExp(
  `(?<![^\\n])(?:var|const|type)[ \\t]*\\(`,
  "gu"
);

// imports.py GO_GROUP_NAME — exported names inside a group (re.M)
// ^[ \t]+([A-Z]\w{0,100})
export const GO_GROUP_NAME = new RegExp(
  `(?<![^\\n])[ \\t]+([A-Z]${W}{0,100})`,
  "gu"
);

// imports.py JAVA_IMPORT
// ^[ \t]*import[ \t]+(static[ \t]+)?([\w.]{1,500}?)(\.\*)?[ \t]*;  re.M
export const JAVA_IMPORT = new RegExp(
  `(?<![^\\n])[ \\t]*import[ \\t]+(static[ \\t]+)?([\\p{L}\\p{N}_.]{1,500}?)(\\.[*])?[ \\t]*;`,
  "gu"
);

// imports.py JVM_PACKAGE
// ^[ \t]*package[ \t]+([\w.`]{1,500})  re.M
export const JVM_PACKAGE = new RegExp(
  `(?<![^\\n])[ \\t]*package[ \\t]+([\\p{L}\\p{N}_.\`]{1,500})`,
  "gu"
);

// Python fallback: _FALLBACK_IMPORT, _FALLBACK_FROM
// ^[ \t]*import[ \t]+([\w.]{1,300}(?:[ \t]*,[ \t]*[\w.]{1,300}){0,30})  re.M
export const PY_FALLBACK_IMPORT = new RegExp(
  `(?<![^\\n])[ \\t]*import[ \\t]+([\\p{L}\\p{N}_.]{1,300}(?:[ \\t]*,[ \\t]*[\\p{L}\\p{N}_.]{1,300}){0,30})`,
  "gu"
);
// ^[ \t]*from[ \t]+(\.{0,10}[\w.]{0,300})[ \t]+import[ \t]+\(?[ \t]*([\w*]{1,200}(?:[ \t]*,[ \t]*\w{1,200}){0,50})  re.M
export const PY_FALLBACK_FROM = new RegExp(
  `(?<![^\\n])[ \\t]*from[ \\t]+(\\.{0,10}[\\p{L}\\p{N}_.]{0,300})[ \\t]+import[ \\t]+\\(?[ \\t]*([\\p{L}\\p{N}_*]{1,200}(?:[ \\t]*,[ \\t]*[\\p{L}\\p{N}_]{1,200}){0,50})`,
  "gu"
);

// python.js: PY_CALL_IMPORT — __import__("spec") and importlib.import_module("spec") patterns
// Also exported here for the regex audit so test/regex-audit.test.js only needs to import REGEXES from imports.js
export const PY_CALL_IMPORT = /(?<![\p{L}\p{N}_.])(?:__import__|importlib\.import_module|import_module)\s*\(\s*(['"])([\p{L}\p{N}_.]{1,300})\1/gu;

/** Every new regex in this module for the crafted-input audit (test/regex-audit.test.js). */
export const REGEXES = Object.freeze({
  JS_IMPORT, JS_EXPORT_FROM, JS_DYNAMIC, JS_TEMPLATE_ARG,
  GO_IMPORT_ONE, GO_IMPORT_BLOCK, GO_IMPORT_LINE, GO_PACKAGE, GO_REF,
  GO_DECL, GO_GROUP, GO_GROUP_NAME,
  JAVA_IMPORT, JVM_PACKAGE,
  PY_FALLBACK_IMPORT, PY_FALLBACK_FROM, PY_CALL_IMPORT,
});

/** imports._rec */
function _rec(spec, line, type, extra) {
  const r = { spec, line, type };
  if (extra) Object.assign(r, extra);
  return r;
}

// ---- JS/TS ----

/**
 * imports.js_imports — ES imports, `export ... from`, import() and require().
 * Python: js_imports(text, masked, lines, raw_only=False)
 */
export function jsImports(text, masked, lines, rawOnly = false) {
  const src = rawOnly ? text : masked;
  const out = [], seen = new Set();

  // JS_IMPORT and JS_EXPORT_FROM: find the spec capture group position
  for (const rx of [JS_IMPORT, JS_EXPORT_FROM]) {
    rx.lastIndex = 0;
    let m;
    while ((m = rx.exec(src)) !== null) {
      // m[1] is the spec; find its start in the source string
      // The spec appears as the last quoted value. Its start is m.index + offset within m[0].
      const specInMatch = m[0].lastIndexOf(m[1]);
      if (specInMatch < 0) continue;
      const specStart = m.index + specInMatch;
      if (seen.has(specStart)) continue;
      seen.add(specStart);
      out.push(_rec(text.slice(specStart, specStart + m[1].length), lines.lineOf(specStart), "module"));
    }
  }

  // Template literal args: import(`…`) or require(`…`)
  JS_TEMPLATE_ARG.lastIndex = 0;
  let m;
  while ((m = JS_TEMPLATE_ARG.exec(src)) !== null) {
    const arg = m[2];
    const line = lines.lineOf(m.index);
    if (arg.includes("${")) {
      out.push(_rec("`" + arg.slice(0, 80) + "`", line, "dynamic"));
    } else {
      out.push(_rec(arg, line, "module"));
    }
  }

  // Dynamic import()/require() with no string arg
  JS_DYNAMIC.lastIndex = 0;
  while ((m = JS_DYNAMIC.exec(src)) !== null) {
    // skip if next char is a backtick (already handled by JS_TEMPLATE_ARG)
    const nextIdx = m.index + m[0].length;
    if (src[nextIdx] === "`") continue;
    const snippet = text.slice(m.index, m.index + 80).split("\n")[0];
    out.push(_rec(snippet, lines.lineOf(m.index), "dynamic"));
  }

  out.sort((a, b) => a.line - b.line);
  return out;
}

// ---- Go ----

/**
 * imports.go_imports — single imports and import blocks.
 * Python: go_imports(text, masked, lines)
 */
export function goImports(text, masked, lines) {
  const out = [];

  // Single-line imports: import "pkg" or import alias "pkg"
  GO_IMPORT_ONE.lastIndex = 0;
  let m;
  while ((m = GO_IMPORT_ONE.exec(masked)) !== null) {
    // find the quoted string in the original match within masked
    const qStart = m.index + m[0].indexOf('"') + 1;
    const qEnd = m.index + m[0].lastIndexOf('"');
    if (qStart >= qEnd) continue;
    out.push(_rec(text.slice(qStart, qEnd), lines.lineOf(qStart), "package", { alias: m[1] || null }));
  }

  // Import blocks: import ( "pkg1" "pkg2" )
  GO_IMPORT_BLOCK.lastIndex = 0;
  while ((m = GO_IMPORT_BLOCK.exec(masked)) !== null) {
    const closeIdx = masked.indexOf(")", m.index + m[0].length);
    if (closeIdx < 0) continue;
    const bodyStart = m.index + m[0].length;
    const body = masked.slice(bodyStart, closeIdx);
    GO_IMPORT_LINE.lastIndex = 0;
    let gm;
    while ((gm = GO_IMPORT_LINE.exec(body)) !== null) {
      const qStart = bodyStart + gm.index + gm[0].indexOf('"') + 1;
      const qEnd = bodyStart + gm.index + gm[0].lastIndexOf('"');
      if (qStart >= qEnd) continue;
      out.push(_rec(text.slice(qStart, qEnd), lines.lineOf(qStart), "package", { alias: gm[1] || null }));
    }
  }

  return out;
}

/**
 * imports.go_extra — package name, pkg.Name refs, and exported names.
 * Python: go_extra(masked)
 */
export function goExtra(masked) {
  // GO_PACKAGE: search (not exec with global flag) since we only want the first match
  const pkgM = GO_PACKAGE.exec(masked);
  const refs = new Set();
  GO_REF.lastIndex = 0;
  let m;
  while ((m = GO_REF.exec(masked)) !== null) {
    refs.add(`${m[1]}.${m[2]}`);
  }
  const declares = new Set();
  GO_DECL.lastIndex = 0;
  while ((m = GO_DECL.exec(masked)) !== null) {
    declares.add(m[1]);
  }
  GO_GROUP.lastIndex = 0;
  while ((m = GO_GROUP.exec(masked)) !== null) {
    const endIdx = masked.indexOf("\n)", m.index + m[0].length);
    if (endIdx > 0) {
      const body = masked.slice(m.index + m[0].length, endIdx);
      GO_GROUP_NAME.lastIndex = 0;
      let nm;
      while ((nm = GO_GROUP_NAME.exec(body)) !== null) {
        declares.add(nm[1]);
      }
    }
  }
  return { package: pkgM ? pkgM[1] : null, refs, go_declares: declares };
}

// ---- Java ----

/**
 * imports.jvm_imports — Java import statements only (we port only java for tier 3).
 * Python: jvm_imports(lang, text, masked, lines)
 */
export function jvmImports(lang, text, masked, lines) {
  const out = [];
  if (lang !== "java") return out; // only Java for tier 3
  JAVA_IMPORT.lastIndex = 0;
  let m;
  while ((m = JAVA_IMPORT.exec(masked)) !== null) {
    // m[1] = "static " or null, m[2] = dotted name, m[3] = ".*" or null
    // Find where m[2] appears in the original match
    const matchStr = m[0];
    const nameInMatch = matchStr.indexOf(m[2]);
    if (nameInMatch < 0) continue;
    const specStart = m.index + nameInMatch;
    const spec = text.slice(specStart, specStart + m[2].length);
    const wild = !!m[3];
    out.push(_rec(spec, lines.lineOf(m.index), "jvm", { wildcard: wild }));
  }
  return out;
}

/**
 * imports.jvm_package — the package declared in a JVM file.
 * Python: jvm_package(masked)
 */
export function jvmPackage(masked) {
  const pk = [];
  const head = masked.slice(0, 200000);
  JVM_PACKAGE.lastIndex = 0;
  let m;
  while ((m = JVM_PACKAGE.exec(head)) !== null) {
    pk.push(m[1].replaceAll("`", ""));
  }
  return pk.length ? pk.join(".") : null;
}

// ---- Python imports from token suites ----

const IMPORT_KWS = new Set(["as", "from", "import", "if", "else", "and", "or", "not", "in", "is"]);

/** Parse a single `import x, y` or `from x import y` statement. Returns import record(s). */
function parseImportStatement(ts, lines) {
  const t0 = ts[0];
  const out = [];
  if (t0.k !== "NAME") return out;

  if (t0.v === "import") {
    // `import x, y, z` or `import x.y.z [as alias]`
    let i = 1;
    while (i < ts.length) {
      let name = "";
      while (i < ts.length) {
        const tk = ts[i];
        if (tk.k === "NAME" && !IMPORT_KWS.has(tk.v)) { name += tk.v; i++; }
        else if (tk.k === "OP" && tk.v === ".") { name += "."; i++; }
        else break;
      }
      if (name) out.push({ spec: name, line: lines.lineOf(t0.s), type: "import" });
      // skip alias
      if (i < ts.length && ts[i].k === "NAME" && ts[i].v === "as") { i += 2; }
      // continue at comma
      if (i < ts.length && ts[i].k === "OP" && ts[i].v === ",") { i++; continue; }
      break;
    }
  } else if (t0.v === "from") {
    // `from x import y, z` or `from .x import y`
    let spec = "";
    let i = 1;
    while (i < ts.length && ts[i].k === "OP" && ts[i].v === ".") { spec += "."; i++; }
    while (i < ts.length) {
      const tk = ts[i];
      if (tk.k === "NAME" && tk.v === "import") break;
      if (tk.k === "NAME" && !IMPORT_KWS.has(tk.v)) { spec += tk.v; i++; }
      else if (tk.k === "OP" && tk.v === ".") { spec += "."; i++; }
      else { i++; break; }
    }
    if (i < ts.length && ts[i].k === "NAME" && ts[i].v === "import") {
      i++;
      const names = [];
      if (i < ts.length && ts[i].k === "OP" && ts[i].v === "(") { i++; }
      while (i < ts.length) {
        const tk = ts[i];
        if (tk.k === "OP" && (tk.v === ")" || tk.v === ";")) break;
        if (tk.k === "NAME" && tk.v === "as") { i += 2; continue; }
        if (tk.k === "NAME" && tk.v === "*") { i++; continue; }
        if (tk.k === "NAME") {
          names.push(tk.v); i++;
          if (i < ts.length && ts[i].k === "NAME" && ts[i].v === "as") { i += 2; }
        } else if (tk.k === "OP" && tk.v === ",") { i++; }
        else { i++; }
      }
      out.push({ spec, line: lines.lineOf(t0.s), type: "from", names });
    }
  }
  return out;
}

/**
 * Extract Python imports by walking the suites (token-based). Equivalent to the ast.walk portion
 * of python_lang.python_facts that handles ast.Import and ast.ImportFrom nodes.
 *
 * Uses BFS (breadth-first search) to match ast.walk's traversal order: top-level statements are
 * processed before nested bodies. This matches Python's ast.walk order.
 *
 * suites: the parsed suite structure from tokenize()+suites() in python.js
 * lines:  Lines instance
 */
export function pythonImportsFromSuites(suiteBody, lines) {
  const out = [];
  // BFS: process each level of bodies in document order, matching ast.walk's traversal.
  // ast.walk yields: module -> module's body statements -> each statement's children -> ...
  // For imports: all top-level Import/ImportFrom first, then those inside functions/classes.
  const queue = [suiteBody];
  while (queue.length) {
    const body = queue.shift();
    for (const st of body) {
      const ts = st.toks;
      if (!ts.length) continue;
      const t0 = ts[0];
      if (t0.k === "NAME" && (t0.v === "import" || t0.v === "from")) {
        out.push(...parseImportStatement(ts, lines));
      }
      // Queue nested bodies for the NEXT iteration (BFS)
      if (st.body) queue.push(st.body);
    }
  }
  return out;
}

/**
 * Python fallback import extraction (for files that fail to tokenize), mirroring
 * python_lang._fallback's import patterns.
 */
export function pythonImportsFallback(text, lines) {
  const out = [];
  PY_FALLBACK_IMPORT.lastIndex = 0;
  let m;
  while ((m = PY_FALLBACK_IMPORT.exec(text)) !== null) {
    for (const part of m[1].split(",")) {
      const spec = part.trim();
      if (spec) out.push({ spec, line: lines.lineOf(m.index), type: "import" });
    }
  }
  PY_FALLBACK_FROM.lastIndex = 0;
  while ((m = PY_FALLBACK_FROM.exec(text)) !== null) {
    const names = m[2].split(",").map(n => n.trim()).filter(n => n && n !== "*");
    out.push({ spec: m[1], line: lines.lineOf(m.index), type: "from", names });
  }
  return out;
}
