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

import { matchBraces } from "./masking.js";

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

// ------------------------------------------------------------------------------------------------
// Tier 4 imports: Rust, Scala/Kotlin/Groovy, C/C++/ObjC, C#, PHP, Ruby, shell, PowerShell, AGC, ASM,
// Dart, Lua, R, Julia, Elixir, Haskell, Swift, Terraform, Make.
const DW = "[\\p{L}\\p{N}_.]";     // Python [\w.]
const M = "(?<![^\\n])";           // re.M ^
const E = "(?=\\n|$)";             // re.M $ (before any \n, or end of string)
const S = "\\s";

// RUST_MOD = ^[ \t]*(?:pub(?:\([^)\n]{0,100}\))?[ \t]+)?mod[ \t]+([A-Za-z_]\w{0,200})[ \t]*;  re.M
export const RUST_MOD = new RegExp(`${M}[ \\t]*(?:pub(?:\\([^)\\n]{0,100}\\))?[ \\t]+)?mod[ \\t]+([A-Za-z_]${W}{0,200})[ \\t]*;`, "dgu");
// RUST_PATH_ATTR = #\[path[ \t]*=[ \t]*"([^"\n]{0,300})"\][ \t\n]{0,200}\Z
export const RUST_PATH_ATTR = new RegExp(`#\\[path[ \\t]*=[ \\t]*"([^"\\n]{0,300})"\\][ \\t\\n]{0,200}$`, "du");
// RUST_USE = ^[ \t]*(?:pub(?:\([^)\n]{0,100}\))?[ \t]+)?use[ \t]+([^;]{1,2000});  re.M
export const RUST_USE = new RegExp(`${M}[ \\t]*(?:pub(?:\\([^)\\n]{0,100}\\))?[ \\t]+)?use[ \\t]+([^;]{1,2000});`, "dgu");
// RUST_EXTERN = ^[ \t]*extern[ \t]+crate[ \t]+(\w{1,200})  re.M
export const RUST_EXTERN = new RegExp(`${M}[ \\t]*extern[ \\t]+crate[ \\t]+(${W}{1,200})`, "dgu");
// RUST_INLINE_MOD = \bmod[ \t\n]+([A-Za-z_]\w{0,200})[ \t\n]*\Z
export const RUST_INLINE_MOD = new RegExp(`${NB}mod[ \\t\\n]+([A-Za-z_]${W}{0,200})[ \\t\\n]*$`, "du");

// GROOVY_IMPORT = ^[ \t]*import[ \t]+(static[ \t]+)?([\w.]{1,500}?)(\.\*)?[ \t]*(?:;|$)  re.M
export const GROOVY_IMPORT = new RegExp(`${M}[ \\t]*import[ \\t]+(static[ \\t]+)?(${DW}{1,500}?)(\\.[*])?[ \\t]*(?:;|${E})`, "dgu");
// KOTLIN_IMPORT = ^[ \t]*import[ \t]+([\w.`]{1,500}?)(\.\*)?(?:[ \t]+as[ \t]+\w{1,200})?[ \t]*;?[ \t]*$  re.M
export const KOTLIN_IMPORT = new RegExp(`${M}[ \\t]*import[ \\t]+([\\p{L}\\p{N}_.\`]{1,500}?)(\\.[*])?(?:[ \\t]+as[ \\t]+${W}{1,200})?[ \\t]*;?[ \\t]*${E}`, "dgu");
// SCALA_IMPORT = ^[ \t]*import[ \t]+([\w.]{1,500}?)(?:\.(\{[^}\n]{0,500}\}|_|\*|given))?[ \t]*;?[ \t]*$  re.M
export const SCALA_IMPORT = new RegExp(`${M}[ \\t]*import[ \\t]+(${DW}{1,500}?)(?:\\.(\\{[^}\\n]{0,500}\\}|_|[*]|given))?[ \\t]*;?[ \\t]*${E}`, "dgu");

// C_INCLUDE = ^[ \t]*#[ \t]*(?:include|import|include_next)[ \t]*("[^"\n]{0,300}"|<[^>\n]{0,300}>)  re.M
export const C_INCLUDE = new RegExp(`${M}[ \\t]*#[ \\t]*(?:include|import|include_next)[ \\t]*("[^"\\n]{0,300}"|<[^>\\n]{0,300}>)`, "dgu");
// OBJC_AT_IMPORT = ^[ \t]*@import[ \t]+([\w.]{1,300})[ \t]*;  re.M
export const OBJC_AT_IMPORT = new RegExp(`${M}[ \\t]*@import[ \\t]+(${DW}{1,300})[ \\t]*;`, "dgu");

// CS_USING = ^[ \t]*(?:global[ \t]+)?using[ \t]+(static[ \t]+)?(?:(\w{1,200})[ \t]*=[ \t]*)?([\w.]{1,500})[ \t]*;  re.M
export const CS_USING = new RegExp(`${M}[ \\t]*(?:global[ \\t]+)?using[ \\t]+(static[ \\t]+)?(?:(${W}{1,200})[ \\t]*=[ \\t]*)?(${DW}{1,500})[ \\t]*;`, "dgu");
// CS_NAMESPACE = (?<![\w.])namespace[ \t]+([\w.]{1,500})
export const CS_NAMESPACE = new RegExp(`(?<![\\p{L}\\p{N}_.])namespace[ \\t]+(${DW}{1,500})`, "gu");
// WORD = (?<![\w$])[A-Za-z_]\w{0,100}
export const WORD_RX = new RegExp(`(?<![\\p{L}\\p{N}_$])[A-Za-z_]${W}{0,100}`, "gu");

// PHP_INCLUDE = (?<![\w$])(?:require|include)(?:_once)?(?![\w])[ \t]*\(?[ \t]*((?:__DIR__|dirname[ \t]*\([ \t]*__FILE__[ \t]*\))[ \t]*\.[ \t]*)?(['"])([^'"\n]{0,500})\2
export const PHP_INCLUDE = new RegExp(`(?<![\\p{L}\\p{N}_$])(?:require|include)(?:_once)?(?![\\p{L}\\p{N}_])[ \\t]*\\(?[ \\t]*((?:__DIR__|dirname[ \\t]*\\([ \\t]*__FILE__[ \\t]*\\))[ \\t]*\\.[ \\t]*)?(['"])([^'"\\n]{0,500})\\2`, "dgu");
// PHP_INCLUDE_DYN = (?<![\w$])(?:require|include)(?:_once)?(?![\w])[ \t]*\(?[ \t]*\$
export const PHP_INCLUDE_DYN = new RegExp(`(?<![\\p{L}\\p{N}_$])(?:require|include)(?:_once)?(?![\\p{L}\\p{N}_])[ \\t]*\\(?[ \\t]*\\$`, "dgu");
// PHP_USE = ^[ \t]*use[ \t]+(?:function[ \t]+|const[ \t]+)?\\?([\w\\]{1,500}?)\\?(?:[ \t]*\{([^}]{0,2000})\})?(?:[ \t]+as[ \t]+\w{1,200})?[ \t]*;  re.M
export const PHP_USE = new RegExp(`${M}[ \\t]*use[ \\t]+(?:function[ \\t]+|const[ \\t]+)?\\\\?([\\p{L}\\p{N}_\\\\]{1,500}?)\\\\?(?:[ \\t]*\\{([^}]{0,2000})\\})?(?:[ \\t]+as[ \\t]+${W}{1,200})?[ \\t]*;`, "dgu");
// PHP_NAMESPACE = ^[ \t]*namespace[ \t]+([\w\\]{1,500})  re.M
export const PHP_NAMESPACE = new RegExp(`${M}[ \\t]*namespace[ \\t]+([\\p{L}\\p{N}_\\\\]{1,500})`, "gu");

// RUBY_REQUIRE = (?<![\w.])(require_relative|require|load)(?![\w])[ \t]*\(?[ \t]*(['"])([^'"\n]{0,500})\2
export const RUBY_REQUIRE = new RegExp(`(?<![\\p{L}\\p{N}_.])(require_relative|require|load)(?![\\p{L}\\p{N}_])[ \\t]*\\(?[ \\t]*(['"])([^'"\\n]{0,500})\\2`, "dgu");

// SH_SOURCE = (?:^|[;&|][ \t]*)[ \t]*(?:source|\.)[ \t]+("[^"\n]{0,500}"|'[^'\n]{0,500}'|[^\s;&|]{1,500})  re.M
export const SH_SOURCE = new RegExp(`(?:${M}|[;&|][ \\t]*)[ \\t]*(?:source|\\.)[ \\t]+("[^"\\n]{0,500}"|'[^'\\n]{0,500}'|[^${S};&|]{1,500})`, "dgu");
// SH_DIR_VAR = ^[ \t]*(?:export[ \t]+|local[ \t]+|readonly[ \t]+|declare[ \t]+(?:-\w{1,5}[ \t]+)?)?([A-Za-z_]\w{0,100})=([^\n]{0,400})$  re.M
export const SH_DIR_VAR = new RegExp(`${M}[ \\t]*(?:export[ \\t]+|local[ \\t]+|readonly[ \\t]+|declare[ \\t]+(?:-${W}{1,5}[ \\t]+)?)?([A-Za-z_]${W}{0,100})=([^\\n]{0,400})(?=\\n|$)`, "dgu");

// PS_DOT = ^[ \t]*\.[ \t]+(['"]?[^\s;'"]{1,500}['"]?)  re.M
export const PS_DOT = new RegExp(`${M}[ \\t]*\\.[ \\t]+(['"]?[^${S};'"]{1,500}['"]?)`, "dgu");
// PS_MODULE = \bImport-Module[ \t]+(['"]?[^\s;'"]{1,500}['"]?)  re.I
export const PS_MODULE = new RegExp(`${NB}Import-Module[ \\t]+(['"]?[^${S};'"]{1,500}['"]?)`, "dgiu");

// AGC_INCLUDE = ^\$([^\s#]{1,300})  re.M
export const AGC_INCLUDE = new RegExp(`${M}\\$([^${S}#]{1,300})`, "dgu");
// ASM_INCLUDE = ^[ \t]*(?:\.include|%include|#[ \t]*include|include)[ \t]+["<]?([^"'>\s;]{1,300})  re.M | re.I
export const ASM_INCLUDE = new RegExp(`${M}[ \\t]*(?:\\.include|%include|#[ \\t]*include|include)[ \\t]+["<]?([^"'>${S};]{1,300})`, "dgiu");

// DART_IMPORT = ^[ \t]*(import|export|part)[ \t]+(['"])([^'"\n]{0,500})\2  re.M
export const DART_IMPORT = new RegExp(`${M}[ \\t]*(import|export|part)[ \\t]+(['"])([^'"\\n]{0,500})\\2`, "dgu");
// LUA_REQUIRE = (?<![\w.])(require|dofile|loadfile)[ \t]*\(?[ \t]*(['"])([^'"\n]{0,300})\2
export const LUA_REQUIRE = new RegExp(`(?<![\\p{L}\\p{N}_.])(require|dofile|loadfile)[ \\t]*\\(?[ \\t]*(['"])([^'"\\n]{0,300})\\2`, "dgu");
// R_SOURCE = (?<![\w.])(?:sys\.)?source[ \t]*\([ \t]*(['"])([^'"\n]{0,500})\1
export const R_SOURCE = new RegExp(`(?<![\\p{L}\\p{N}_.])(?:sys\\.)?source[ \\t]*\\([ \\t]*(['"])([^'"\\n]{0,500})\\1`, "dgu");
// R_LIBRARY = (?<![\w.])(?:library|require|requireNamespace)[ \t]*\([ \t]*['"]?([\w.]{1,200})
export const R_LIBRARY = new RegExp(`(?<![\\p{L}\\p{N}_.])(?:library|require|requireNamespace)[ \\t]*\\([ \\t]*['"]?(${DW}{1,200})`, "dgu");
// JULIA_INCLUDE = (?<![\w.])include[ \t]*\([ \t]*"([^"\n]{0,500})"
export const JULIA_INCLUDE = new RegExp(`(?<![\\p{L}\\p{N}_.])include[ \\t]*\\([ \\t]*"([^"\\n]{0,500})"`, "dgu");
// JULIA_USING = ^[ \t]*(?:using|import)[ \t]+(\.{0,5}[\w.]{1,300})  re.M
export const JULIA_USING = new RegExp(`${M}[ \\t]*(?:using|import)[ \\t]+(\\.{0,5}${DW}{1,300})`, "dgu");
// ELIXIR_REF = ^[ \t]*(alias|import|use|require)[ \t]+([A-Z][\w.]{0,300})  re.M
export const ELIXIR_REF = new RegExp(`${M}[ \\t]*(alias|import|use|require)[ \\t]+([A-Z]${DW}{0,300})`, "dgu");
// ELIXIR_MODULE = ^[ \t]*defmodule[ \t]+([A-Z][\w.]{0,300})  re.M
export const ELIXIR_MODULE = new RegExp(`${M}[ \\t]*defmodule[ \\t]+([A-Z]${DW}{0,300})`, "dgu");
// HS_IMPORT = ^import[ \t]+(?:\{-#[^#\n]{0,100}#-\}[ \t]+)?(?:qualified[ \t]+)?(?:"[^"\n]{0,100}"[ \t]+)?([A-Z][\w.]{0,300})  re.M
export const HS_IMPORT = new RegExp(`${M}import[ \\t]+(?:\\{-#[^#\\n]{0,100}#-\\}[ \\t]+)?(?:qualified[ \\t]+)?(?:"[^"\\n]{0,100}"[ \\t]+)?([A-Z]${DW}{0,300})`, "dgu");
// HS_MODULE = ^module[ \t]+([A-Z][\w.]{0,300})  re.M
export const HS_MODULE = new RegExp(`${M}module[ \\t]+([A-Z]${DW}{0,300})`, "dgu");
// SWIFT_IMPORT = ^[ \t]*(?:@testable[ \t]+)?import[ \t]+(?:(?:class|struct|func|enum|protocol|typealias|var|let)[ \t]+)?([\w.]{1,300})  re.M
export const SWIFT_IMPORT = new RegExp(`${M}[ \\t]*(?:@testable[ \\t]+)?import[ \\t]+(?:(?:class|struct|func|enum|protocol|typealias|var|let)[ \\t]+)?(${DW}{1,300})`, "dgu");
// TF_SOURCE = ^[ \t]*source[ \t]*=[ \t]*"([^"\n]{0,500})"  re.M
export const TF_SOURCE = new RegExp(`${M}[ \\t]*source[ \\t]*=[ \\t]*"([^"\\n]{0,500})"`, "dgu");
// MAKE_INCLUDE = ^-?s?include[ \t]+([^\n#]{1,500})  re.M
export const MAKE_INCLUDE = new RegExp(`${M}-?s?include[ \\t]+([^\\n#]{1,500})`, "dgu");

/** Every new regex in this module for the crafted-input audit (test/regex-audit.test.js). */
export const REGEXES = Object.freeze({
  JS_IMPORT, JS_EXPORT_FROM, JS_DYNAMIC, JS_TEMPLATE_ARG,
  GO_IMPORT_ONE, GO_IMPORT_BLOCK, GO_IMPORT_LINE, GO_PACKAGE, GO_REF,
  GO_DECL, GO_GROUP, GO_GROUP_NAME,
  JAVA_IMPORT, JVM_PACKAGE,
  PY_FALLBACK_IMPORT, PY_FALLBACK_FROM, PY_CALL_IMPORT,
  RUST_MOD, RUST_PATH_ATTR, RUST_USE, RUST_EXTERN, RUST_INLINE_MOD,
  GROOVY_IMPORT, KOTLIN_IMPORT, SCALA_IMPORT,
  C_INCLUDE, OBJC_AT_IMPORT, CS_USING, CS_NAMESPACE, WORD_RX,
  PHP_INCLUDE, PHP_INCLUDE_DYN, PHP_USE, PHP_NAMESPACE, RUBY_REQUIRE,
  SH_SOURCE, SH_DIR_VAR, PS_DOT, PS_MODULE, AGC_INCLUDE, ASM_INCLUDE,
  DART_IMPORT, LUA_REQUIRE, R_SOURCE, R_LIBRARY, JULIA_INCLUDE, JULIA_USING,
  ELIXIR_REF, ELIXIR_MODULE, HS_IMPORT, HS_MODULE, SWIFT_IMPORT, TF_SOURCE, MAKE_INCLUDE,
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

// ---- JVM: Java, Kotlin, Scala, Groovy ----

/** imports.jvm_imports — Java, Kotlin, Scala, Groovy import statements. */
export function jvmImports(lang, text, masked, lines) {
  const out = [];
  let m;
  if (lang === "scala") {
    SCALA_IMPORT.lastIndex = 0;
    while ((m = SCALA_IMPORT.exec(masked)) !== null) {
      const base = m[1], sel = m[2];
      const line = lines.lineOf(m.indices[1][0]);
      if (sel === "_" || sel === "*" || sel === "given") {
        out.push(_rec(base, line, "jvm", { wildcard: true }));
      } else if (sel) {
        for (const part of sel.replace(/^\{|\}$/g, "").split(",")) {
          const name = part.split("=>")[0].trim();
          if (name === "_" || name === "*") out.push(_rec(base, line, "jvm", { wildcard: true }));
          else if (name) out.push(_rec(base + "." + name, line, "jvm"));
        }
      } else {
        out.push(_rec(base, line, "jvm"));
      }
    }
    return out;
  }
  const rx = { java: JAVA_IMPORT, kotlin: KOTLIN_IMPORT, groovy: GROOVY_IMPORT }[lang];
  if (!rx) return out;
  rx.lastIndex = 0;
  while ((m = rx.exec(masked)) !== null) {
    let spec, wild;
    if (lang === "kotlin") { spec = m[1].replaceAll("`", ""); wild = !!m[2]; }
    else { spec = m[2]; wild = !!m[3]; }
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
    // Leading dots form the relative level. Python's tokenizer emits `...` (ELLIPSIS) as one token
    // (three dots) and `.` as another, so a `from ...x` or `from .....x` level is the sum of both.
    while (i < ts.length && ts[i].k === "OP" && (ts[i].v === "." || ts[i].v === "...")) { spec += ts[i].v; i++; }
    while (i < ts.length) {
      const tk = ts[i];
      if (tk.k === "NAME" && tk.v === "import") break;
      if (tk.k === "NAME" && !IMPORT_KWS.has(tk.v)) { spec += tk.v; i++; }
      else if (tk.k === "OP" && (tk.v === "." || tk.v === "...")) { spec += tk.v; i++; }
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
/**
 * Group a flat suite body into ast.walk nodes. In the suite model `try`, `except`, `else` and
 * `finally` are siblings; in Python's AST they are one `Try` node whose handlers/orelse/finalbody
 * are children, so a handler's body sits one BFS level below the try body. We attach each trailing
 * `except`/`else`/`finally` to its preceding `try` as a handler, so ast.walk order is reproduced.
 * Returns a list of nodes: {st, handlers} where handlers is a list of the same node shape.
 */
function walkNodes(body) {
  const out = [];
  for (let i = 0; i < body.length; i++) {
    const st = body[i];
    const t0 = st.toks?.[0];
    const node = { st, handlers: [] };
    if (t0 && t0.k === "NAME" && t0.v === "try") {
      // collect following except/else/finally siblings as this try's handlers
      while (i + 1 < body.length) {
        const nx = body[i + 1].toks?.[0];
        if (nx && nx.k === "NAME" && (nx.v === "except" || nx.v === "else" || nx.v === "finally")) {
          node.handlers.push({ st: body[i + 1], handlers: [] });
          i++;
        } else break;
      }
    }
    out.push(node);
  }
  return out;
}

/** The ast.walk child nodes of one walk node, in ast.iter_child_nodes order. */
function walkChildren(node) {
  // Try: body statements first, then each handler (ExceptHandler/orelse/finalbody) as its own node.
  // Other compound statements: just their body statements.
  const kids = node.st.body ? walkNodes(node.st.body) : [];
  return kids.concat(node.handlers);
}

export function pythonImportsFromSuites(suiteBody, lines) {
  const out = [];
  // BFS over ast.walk nodes: module -> its statements -> each statement's children -> ...
  // Imports from try/except land in ast.walk order because except bodies are one level deeper.
  const queue = walkNodes(suiteBody);
  while (queue.length) {
    const node = queue.shift();
    const ts = node.st.toks;
    if (ts && ts.length) {
      const t0 = ts[0];
      if (t0.k === "NAME" && (t0.v === "import" || t0.v === "from")) out.push(...parseImportStatement(ts, lines));
    }
    for (const kid of walkChildren(node)) queue.push(kid);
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

// ================================================================================================
// Tier 4 import extractors.

// ---- Rust ----

/** imports._expand_rust_use: `a::{b, c::{d, e as f}, self}` -> ["a::b", "a::c::d", ...]. */
function expandRustUse(tree, limit = 200) {
  tree = tree.replace(/\s+/gu, "");
  const out = [];
  function walk(prefix, s, depth) {
    if (depth > 8 || out.length >= limit) return;
    const parts = [];
    let depthB = 0, cur = [];
    for (const ch of s) {
      if (ch === "{") depthB++;
      else if (ch === "}") depthB--;
      if (ch === "," && depthB === 0) { parts.push(cur.join("")); cur = []; }
      else cur.push(ch);
    }
    parts.push(cur.join(""));
    for (const p of parts) {
      if (!p) continue;
      const i = p.indexOf("{");
      if (i >= 0 && p.endsWith("}")) {
        const head = p.slice(0, i).replace(/:+$/, "");
        walk([...prefix, ...(head ? [head] : [])], p.slice(i + 1, -1), depth + 1);
      } else {
        let segs = p.split("::").filter(Boolean);
        if (segs.length && segs[segs.length - 1] === "self") segs = segs.slice(0, -1);
        if (segs.length && segs[segs.length - 1] === "*") segs = segs.slice(0, -1);
        const full = [...prefix, ...segs];
        if (full.length) out.push(full.join("::"));
      }
    }
  }
  walk([], tree, 0);
  return out;
}

/** imports._strip_rust_as: drop `as alias` segments. */
const stripRustAs = (tree) => tree.replace(/(?<!\s)\s+as\s+[\p{L}\p{N}_]{1,200}/gu, "");

/** imports._rust_inline_mods: [[open, close, name]] for inline `mod name { ... }` blocks. */
function rustInlineMods(masked) {
  const [blocks] = matchBraces(masked);
  const out = [];
  for (const [op, close, boundary] of blocks) {
    const lo = Math.max(boundary + 1, op - 300);
    RUST_INLINE_MOD.lastIndex = 0;
    const m = RUST_INLINE_MOD.exec(masked.slice(lo, op));
    if (m) out.push([op, close !== null ? close : masked.length, m[1]]);
  }
  return out;
}

/** imports.rust_imports. */
export function rustImports(text, masked, lines) {
  const inlineMods = masked.includes("mod") ? rustInlineMods(masked) : [];
  const inlineAt = (pos) => inlineMods.filter(([op, close]) => op < pos && pos < close).map(x => x[2]);
  const out = [];
  RUST_MOD.lastIndex = 0;
  let m;
  while ((m = RUST_MOD.exec(masked)) !== null) {
    const line = lines.lineOf(m.indices[1][0]);
    const before = text.slice(Math.max(0, m.index - 400), m.index);
    RUST_PATH_ATTR.lastIndex = 0;
    const pa = RUST_PATH_ATTR.exec(before);
    out.push(_rec("mod " + m[1], line, "mod", { name: m[1], path_attr: pa ? pa[1] : null, inline: inlineAt(m.index) }));
  }
  RUST_USE.lastIndex = 0;
  while ((m = RUST_USE.exec(masked)) !== null) {
    const line = lines.lineOf(m.indices[1][0]);
    const inl = inlineAt(m.index);
    for (const p of expandRustUse(stripRustAs(m[1]))) out.push(_rec(p, line, "use", { inline: inl }));
  }
  RUST_EXTERN.lastIndex = 0;
  while ((m = RUST_EXTERN.exec(masked)) !== null) out.push(_rec(m[1], lines.lineOf(m.indices[1][0]), "use"));
  return out;
}

/** imports.jvm_package — already defined above as jvmPackage. */

// ---- C / C++ / Objective-C ----

/** imports.c_imports. */
export function cImports(text, masked, lines) {
  const out = [];
  C_INCLUDE.lastIndex = 0;
  let m;
  while ((m = C_INCLUDE.exec(masked)) !== null) {
    const raw = text.slice(m.indices[1][0], m.indices[1][1]);
    out.push(_rec(raw.slice(1, -1), lines.lineOf(m.indices[1][0]), "include", { quoted: raw.startsWith('"') }));
  }
  OBJC_AT_IMPORT.lastIndex = 0;
  while ((m = OBJC_AT_IMPORT.exec(masked)) !== null) out.push(_rec(m[1], lines.lineOf(m.indices[1][0]), "module-name"));
  return out;
}

// ---- C# ----

/** imports.cs_imports. */
export function csImports(text, masked, lines) {
  const out = [];
  CS_USING.lastIndex = 0;
  let m;
  while ((m = CS_USING.exec(masked)) !== null) {
    out.push(_rec(m[3], lines.lineOf(m.indices[3][0]), "namespace", { static: !!m[1], alias: m[2] || null }));
  }
  return out;
}

/** imports.words. */
export function words(masked) {
  const out = new Set();
  WORD_RX.lastIndex = 0;
  for (const m of masked.matchAll(WORD_RX)) out.add(m[0]);
  return out;
}

// ---- PHP ----

/** imports.php_imports. */
export function phpImports(text, masked, lines) {
  const out = [];
  let m;
  PHP_INCLUDE.lastIndex = 0;
  while ((m = PHP_INCLUDE.exec(masked)) !== null) {
    const spec = text.slice(m.indices[3][0], m.indices[3][1]);
    out.push(_rec(spec, lines.lineOf(m.index), "path", { dir_relative: !!m[1] }));
  }
  PHP_INCLUDE_DYN.lastIndex = 0;
  while ((m = PHP_INCLUDE_DYN.exec(masked)) !== null)
    out.push(_rec(text.slice(m.index, m.index + 80).split("\n")[0], lines.lineOf(m.index), "dynamic"));
  PHP_USE.lastIndex = 0;
  while ((m = PHP_USE.exec(masked)) !== null) {
    const line = lines.lineOf(m.indices[1][0]);
    const base = m[1].replace(/^\\+|\\+$/g, "");
    if (m[2]) {
      for (const part of m[2].split(",")) {
        const t = part.trim();
        const name = t ? t.split(/\s+/)[0] : "";
        if (name) out.push(_rec(base + "\\" + name.replace(/^\\+|\\+$/g, ""), line, "php-class"));
      }
    } else {
      out.push(_rec(base, line, "php-class"));
    }
  }
  return out;
}

// ---- Ruby ----

/** imports.ruby_imports. */
export function rubyImports(text, masked, lines) {
  const out = [];
  RUBY_REQUIRE.lastIndex = 0;
  let m;
  while ((m = RUBY_REQUIRE.exec(masked)) !== null) {
    const spec = text.slice(m.indices[3][0], m.indices[3][1]);
    const after = masked.slice(m.index + m[0].length, m.index + m[0].length + 20).replace(/^[ \t]+/, "");
    if (spec.includes("#{") || after.startsWith("+") || after.startsWith("<<")) {
      out.push(_rec(text.slice(m.index, m.index + m[0].length + 40).split("\n")[0], lines.lineOf(m.index), "dynamic"));
      continue;
    }
    out.push(_rec(spec, lines.lineOf(m.index), "ruby-" + m[1]));
  }
  return out;
}

// ---- Shell ----

/** imports.shell_imports. */
export function shellImports(text, masked, lines) {
  const dirVars = {};
  SH_DIR_VAR.lastIndex = 0;
  let m;
  while ((m = SH_DIR_VAR.exec(text)) !== null) {
    const val = m[2];
    if ((val.includes("dirname") || val.includes("%/*")) && (val.includes("$0") || val.includes("${0") || val.includes("BASH_SOURCE"))) {
      dirVars[m[1]] = (val.match(/\/\.\./g) || []).length;
      continue;
    }
    const ref = /\$\{?([A-Za-z_][\p{L}\p{N}_]{0,100})\}?/u.exec(val);
    if (ref && Object.hasOwn(dirVars, ref[1])) {
      dirVars[m[1]] = dirVars[ref[1]] + (val.match(/dirname/g) || []).length + (val.match(/\/\.\./g) || []).length;
    }
  }
  const out = [];
  SH_SOURCE.lastIndex = 0;
  while ((m = SH_SOURCE.exec(masked)) !== null) {
    const spec = text.slice(m.indices[1][0], m.indices[1][1]);
    out.push(_rec(spec, lines.lineOf(m.indices[1][0]), "shell", { dir_vars: { ...dirVars } }));
  }
  return out;
}

// ---- PowerShell ----

/** imports.powershell_imports. */
export function powershellImports(text, masked, lines) {
  const out = [];
  for (const rx of [PS_DOT, PS_MODULE]) {
    rx.lastIndex = 0;
    let m;
    while ((m = rx.exec(masked)) !== null) {
      const spec = text.slice(m.indices[1][0], m.indices[1][1]).replace(/^['"]+|['"]+$/g, "");
      out.push(_rec(spec, lines.lineOf(m.indices[1][0]), "powershell"));
    }
  }
  return out;
}

// ---- AGC / ASM ----

/** imports.agc_imports. */
export function agcImports(text, lines) {
  const out = [];
  AGC_INCLUDE.lastIndex = 0;
  for (const m of text.matchAll(AGC_INCLUDE)) out.push(_rec(m[1], lines.lineOf(m.index), "path"));
  return out;
}

/** imports.asm_imports. */
export function asmImports(text, lines) {
  const out = [];
  ASM_INCLUDE.lastIndex = 0;
  for (const m of text.matchAll(ASM_INCLUDE)) out.push(_rec(m[1], lines.lineOf(m.index), "path"));
  return out;
}

// ---- Dart ----

/** imports.dart_imports. */
export function dartImports(text, masked, lines) {
  const out = [];
  DART_IMPORT.lastIndex = 0;
  let m;
  while ((m = DART_IMPORT.exec(masked)) !== null) {
    if (m[1] === "part" && masked.slice(m.indices[1][1], m.indices[1][1] + 4).trim().startsWith("of")) continue;
    out.push(_rec(text.slice(m.indices[3][0], m.indices[3][1]), lines.lineOf(m.index), "dart"));
  }
  return out;
}

// ---- Lua ----

/** imports.lua_imports. */
export function luaImports(text, masked, lines) {
  const out = [];
  LUA_REQUIRE.lastIndex = 0;
  for (const m of masked.matchAll(LUA_REQUIRE))
    out.push(_rec(text.slice(m.indices[3][0], m.indices[3][1]), lines.lineOf(m.index), "lua-" + m[1]));
  return out;
}

// ---- R ----

/** imports.r_imports. */
export function rImports(text, masked, lines) {
  const out = [];
  R_SOURCE.lastIndex = 0;
  for (const m of masked.matchAll(R_SOURCE))
    out.push(_rec(text.slice(m.indices[2][0], m.indices[2][1]), lines.lineOf(m.index), "r-source"));
  R_LIBRARY.lastIndex = 0;
  for (const m of masked.matchAll(R_LIBRARY)) out.push(_rec(m[1], lines.lineOf(m.index), "package-name"));
  return out;
}

// ---- Julia ----

/** imports.julia_imports. */
export function juliaImports(text, masked, lines) {
  const out = [];
  JULIA_INCLUDE.lastIndex = 0;
  for (const m of masked.matchAll(JULIA_INCLUDE))
    out.push(_rec(text.slice(m.indices[1][0], m.indices[1][1]), lines.lineOf(m.index), "path"));
  JULIA_USING.lastIndex = 0;
  for (const m of masked.matchAll(JULIA_USING)) out.push(_rec(m[1], lines.lineOf(m.indices[1][0]), "module-name"));
  return out;
}

// ---- Elixir ----

/** imports.elixir_imports. */
export function elixirImports(text, masked, lines) {
  const out = [];
  ELIXIR_REF.lastIndex = 0;
  for (const m of masked.matchAll(ELIXIR_REF)) out.push(_rec(m[2], lines.lineOf(m.indices[2][0]), "declared-module"));
  return out;
}

/** The modules an Elixir file declares (ELIXIR_MODULE.findall). */
export function elixirDeclares(masked) {
  const out = [];
  ELIXIR_MODULE.lastIndex = 0;
  for (const m of masked.matchAll(ELIXIR_MODULE)) out.push(m[1]);
  return out;
}

// ---- Haskell ----

/** imports.haskell_imports. */
export function haskellImports(text, masked, lines) {
  const out = [];
  HS_IMPORT.lastIndex = 0;
  for (const m of masked.matchAll(HS_IMPORT)) out.push(_rec(m[1], lines.lineOf(m.indices[1][0]), "declared-module"));
  return out;
}

/** The module a Haskell file declares (HS_MODULE.findall[:1]). */
export function haskellDeclares(masked) {
  HS_MODULE.lastIndex = 0;
  const m = HS_MODULE.exec(masked);
  return m ? [m[1]] : [];
}

// ---- Swift ----

/** imports.swift_imports. */
export function swiftImports(text, masked, lines) {
  const out = [];
  SWIFT_IMPORT.lastIndex = 0;
  for (const m of masked.matchAll(SWIFT_IMPORT)) out.push(_rec(m[1], lines.lineOf(m.indices[1][0]), "module-name"));
  return out;
}

// ---- Terraform ----

/** imports.terraform_imports. */
export function terraformImports(text, masked, lines) {
  const out = [];
  TF_SOURCE.lastIndex = 0;
  for (const m of text.matchAll(TF_SOURCE)) out.push(_rec(m[1], lines.lineOf(m.indices[1][0]), "tf-module"));
  return out;
}

// ---- Make ----

/** imports.make_imports. */
export function makeImports(text, lines) {
  const out = [];
  MAKE_INCLUDE.lastIndex = 0;
  for (const m of text.matchAll(MAKE_INCLUDE)) {
    for (const tok of m[1].split(/\s+/).filter(Boolean)) {
      const typ = tok.includes("$") ? "dynamic" : "path";
      out.push(_rec(tok, lines.lineOf(m.index), typ));
    }
  }
  return out;
}

/** The namespaces a C# file declares (sorted unique CS_NAMESPACE.findall). */
export function csNamespaces(masked) {
  const set = new Set();
  CS_NAMESPACE.lastIndex = 0;
  for (const m of masked.matchAll(CS_NAMESPACE)) set.add(m[1]);
  return [...set].sort();
}

/** The PHP namespace declared (PHP_NAMESPACE.search). */
export function phpNamespace(masked) {
  PHP_NAMESPACE.lastIndex = 0;
  const m = PHP_NAMESPACE.exec(masked);
  return m ? m[1] : null;
}
