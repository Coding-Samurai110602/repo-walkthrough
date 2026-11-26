// Port of walkthrough/langs/symbols.py (brace languages, line declarations, indent_symbols, cap) and
// of the symbol half of walkthrough/langs/__init__.py's extract(). Tier 2 (SPEC.md "Scanner port"):
// JavaScript, TypeScript, Go and Java from brace matching, Python from python.js. Other languages
// come in tier 4; until then extract() gives them no symbols.
//
// Regex translation (SPEC.md "Scanner port"): Python's \w and \b are Unicode, so \w is
// [\p{L}\p{N}_] and \b is a lookaround on it; Python's \s is PY_S below (JS's \s has U+FEFF and
// lacks \x1c-\x1f and \x85); re.M's ^ is (?<![^\n]) (after "\n" only, not "\r"); \Z is $ without
// the m flag. Every repeat is bounded or runs over a header of at most HEADER_CHARS.
import { Lines, mask, matchBraces, cpBack, JS, GO, JAVA } from "./masking.js";
import { splitLines } from "./text.js";
import { pythonFacts } from "./python.js";

export const HEADER_CHARS = 600;
export const MAX_SYMBOLS_PER_FILE = 300;

const W = "[\\p{L}\\p{N}_]";                     // Python \w
const WD = "[\\p{L}\\p{N}_$]";                   // Python [\w$]
export const PY_SPACE_CHARS = "\\t\\n\\v\\f\\r \\x1c-\\x1f\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const S = `[${PY_SPACE_CHARS}]`;                 // Python \s
const NB = `(?<!${W})`, NA = `(?!${W})`;         // \b before / after a word character
const SP_RE = new RegExp(S, "u");
const rx = (src, flags = "u") => new RegExp(src, flags);

/** Python's str.isspace for one character. */
export const isPySpace = (c) => SP_RE.test(c);
/** Python's str.rstrip() / strip() (no argument). */
export function pyRstrip(s) {
  let e = s.length;
  while (e > 0 && isPySpace(s[e - 1])) e--;
  return s.slice(0, e);
}
export function pyStrip(s) {
  let b = 0;
  while (b < s.length && isPySpace(s[b])) b++;
  return pyRstrip(s.slice(b));
}

const CONTROL = new Set(["if", "for", "while", "switch", "catch", "return", "new", "throw", "else", "do",
  "try", "finally", "synchronized", "using", "lock", "fixed", "foreach", "when",
  "match", "select", "sizeof", "typeof", "delete", "function", "defer", "go",
  "unsafe", "loop", "await", "yield", "case", "with", "elif", "elsif", "unless",
  "until", "in", "of", "assert", "checked", "unchecked", "guard", "repeat", "def",
  "fn", "fun", "func", "static", "operator", "alignof", "decltype", "noexcept",
  "requires", "constexpr", "foreach", "forEach", "map", "then", "is", "as"]);

const TYPE_KW = new Map(Object.entries({ class: "class", struct: "struct", union: "struct", interface: "interface",
  enum: "enum", trait: "trait", record: "class", object: "class",
  protocol: "interface", namespace: "module", module: "module", mod: "module",
  mixin: "class", actor: "class" }));

// symbols.BRACE_LANGS for the tier-2 languages: (type keywords, function keyword)
const BRACE_LANGS = new Map([
  ["java", [["class", "interface", "enum", "record"], null]],
  ["go", [[], "func"]],
  ["javascript", [["class"], "function"]],
  ["typescript", [["class", "interface", "enum", "namespace", "module"], "function"]],
]);
const PROFILES = new Map([["java", JAVA], ["go", GO], ["javascript", JS], ["typescript", JS]]);

const NAME = `[A-Za-z_$]${WD}{0,200}`;
// _ATTRS = \A(?:\s|@[\w.]{1,200}(?:\([^()]{0,400}\))?|#\[[^\]]{0,400}\]|\[[\w.]{1,200}(?:\([^()]{0,400}\))?\])+
const ATTRS = rx(`^(?:${S}|@[\\p{L}\\p{N}_.]{1,200}(?:\\([^()]{0,400}\\))?|#\\[[^\\]]{0,400}\\]|\\[[\\p{L}\\p{N}_.]{1,200}(?:\\([^()]{0,400}\\))?\\])+`);
// _GO_FUNC = \bfunc\s*(?:\(\s*(?:\w{1,100}\s+)?\*?\s*([\w.]{1,200})(?:\[[^\]]{0,200}\])?\s*\)\s*)?([A-Za-z_]\w{0,200})
const GO_FUNC = rx(`${NB}func${S}*(?:\\(${S}*(?:${W}{1,100}${S}+)?\\*?${S}*([\\p{L}\\p{N}_.]{1,200})(?:\\[[^\\]]{0,200}\\])?${S}*\\)${S}*)?([A-Za-z_]${W}{0,200})`, "dgu");
// _GO_TYPE = (?:\btype[ \t]+|^[ \t]*)([A-Za-z_]\w{0,200})(?:\[[^\]\n]{0,200}\])?[ \t]+(struct|interface)[ \t]*\Z  (re.M)
const GO_TYPE = rx(`(?:${NB}type[ \\t]+|(?<![^\\n])[ \\t]*)([A-Za-z_]${W}{0,200})(?:\\[[^\\]\\n]{0,200}\\])?[ \\t]+(struct|interface)[ \\t]*$`, "du");
const ARROW_TAIL = `${S}*(?::[^=\\n]{1,200})?=${S}*(?:async${NA}${S}*)?(?:function${NA}|\\(|[A-Za-z_$]${WD}{0,200}${S}*=>|<)`;
// _ARROW = \b(?:const|let|var)\s+(NAME)\s*(?::[^=\n]{1,200})?=\s*(?:async\b\s*)?(?:function\b|\(|[A-Za-z_$][\w$]{0,200}\s*=>|<)
const ARROW = rx(`${NB}(?:const|let|var)${S}+(${NAME})${ARROW_TAIL}`, "dgu");
// _PROP_ARROW = (?:^|\n)[ \t]*(?:(?:public|private|protected|static|readonly|async|override)[ \t]+){0,5}(NAME)<ARROW_TAIL>
const PROP_ARROW = rx(`(?:^|\\n)[ \\t]*(?:(?:public|private|protected|static|readonly|async|override)[ \\t]+){0,5}(${NAME})${ARROW_TAIL}`, "dgu");
// _TS_TYPE = (?:^|[\s;])type[ \t]+([A-Za-z_$][\w$]{0,200})(?:<[^=]{0,300}>)?[ \t]*=[ \t\n]*\Z
const TS_TYPE = rx(`(?:^|[${PY_SPACE_CHARS};])type[ \\t]+(${NAME})(?:<[^=]{0,300}>)?[ \\t]*=[ \\t\\n]*$`, "du");
// _FUNC_CANDIDATE = (?<![\w$~])([A-Za-z_$~][\w$]{0,200}(?:\s*::\s*~?[A-Za-z_$][\w$]{0,200}){0,8})\s*(?:<[^<>(){};]{0,200}>)?\s*\(
const FUNC_CANDIDATE = rx(`(?<![\\p{L}\\p{N}_$~])([A-Za-z_$~]${WD}{0,200}(?:${S}*::${S}*~?[A-Za-z_$]${WD}{0,200}){0,8})${S}*(?:<[^<>(){};]{0,200}>)?${S}*\\(`, "gu");
// _BAD_PRENAME = [=()\"+!|^%]|->|\breturn\b|\bnew\b|\belse\b|\bthrow\b|\bcase\b|\bawait\b|\byield\b|\bgoto\b
const BAD_PRENAME = rx(`[=()"+!|^%]|->|${NB}(?:return|new|else|throw|case|await|yield|goto)${NA}`);
const COLONS = rx(`${S}{0,20}::${S}{0,20}`);                       // re.split(r"\s{0,20}::\s{0,20}", name)
// _TYPE_NAME = (?<!\s)\s{1,50}(?:@\w{1,100}\s{1,50})?([A-Za-z_$][\w$.:]{0,200})   (.match at a position)
const TYPE_NAME = rx(`(?<!${S})${S}{1,50}(?:@${W}{1,100}${S}{1,50})?([A-Za-z_$][\\p{L}\\p{N}_$.:]{0,200})`, "dyu");
const FKW = new Map();   // \b<fkw>\b\*?\s*(&?\s*[A-Za-z_$][\w$\-]{0,200}|\()
const fkwRx = (fkw) => FKW.get(fkw) || FKW.set(fkw, rx(`${NB}${fkw}${NA}\\*?${S}*(&?${S}*[A-Za-z_$][\\p{L}\\p{N}_$\\-]{0,200}|\\()`, "dgu")).get(fkw);
const TYPE_RX = new Map();
// re.compile(r"\b(enum\s+(?:class|struct)|" + "|".join(sorted(kws)) + r")\b")
const typeRx = (kws) => {
  const key = [...kws].sort().join("|");
  return TYPE_RX.get(key) || TYPE_RX.set(key, rx(`${NB}(enum${S}+(?:class|struct)|${key})${NA}`, "gu")).get(key);
};

// _LINE_DECLS for the tier-2 languages (re.M)
const LINE_DECLS = new Map([
  ["go", [
    // ^type[ \t]+([A-Za-z_]\w{0,200})(?:\[[^\]\n]{0,200}\])?[ \t]+(?!struct\b|interface\b)[\w*\[\].]
    [rx(`(?<![^\\n])type[ \\t]+([A-Za-z_]${W}{0,200})(?:\\[[^\\]\\n]{0,200}\\])?[ \\t]+(?!struct${NA}|interface${NA})[\\p{L}\\p{N}_*\\[\\].]`, "dgu"), "type"],
    // ^(?:const|var)[ \t]+([A-Z]\w{0,200})\b
    [rx(`(?<![^\\n])(?:const|var)[ \\t]+([A-Z]${W}{0,200})${NA}`, "dgu"), "constant"]]],
  // ^[ \t]*(?:export[ \t]+)?(?:declare[ \t]+)?type[ \t]+([A-Za-z_$][\w$]{0,200})[^=\n]{0,300}=
  ["typescript", [[rx(`(?<![^\\n])[ \\t]*(?:export[ \\t]+)?(?:declare[ \\t]+)?type[ \\t]+(${NAME})[^=\\n]{0,300}=`, "dgu"), "type"]]],
  ["java", []],
]);

// indent_symbols, Python only for now: ^([ \t]*)(?:async[ \t]+)?(def|class)[ \t]+([A-Za-z_]\w{0,200})
const INDENT_DECLS = new Map([["python", rx(`^([ \\t]*)(?:async[ \\t]+)?(def|class)[ \\t]+([A-Za-z_]${W}{0,200})`)]]);

/** Every regex in this module, for the crafted-input audit (test/regex-audit.test.js). */
export const REGEXES = Object.freeze({
  ATTRS, GO_FUNC, GO_TYPE, ARROW, PROP_ARROW, TS_TYPE, FUNC_CANDIDATE, BAD_PRENAME, COLONS, TYPE_NAME,
  FKW_FUNCTION: fkwRx("function"), TYPE_JAVA: typeRx(BRACE_LANGS.get("java")[0]),
  TYPE_TS: typeRx(BRACE_LANGS.get("typescript")[0]), INDENT_PYTHON: INDENT_DECLS.get("python"),
  ...Object.fromEntries([...LINE_DECLS].flatMap(([l, a]) => a.map(([r, k], i) => [`LINE_${l}_${k}_${i}`, r]))),
});

const lastMatch = (re, s) => { let m = null; re.lastIndex = 0; for (const x of s.matchAll(re)) m = x; return m; };
const NO_EQ = (s) => s.replaceAll("=>", "").replaceAll("==", "");

/** symbols._type_match: the last type keyword followed by a name: [kind, name, offset] or null. */
function typeMatch(h, kws) {
  let best = null;
  for (const m of h.matchAll(typeRx(kws))) {
    const kw = m[1].split(SP_RE)[0];
    const end = m.index + m[0].length;
    TYPE_NAME.lastIndex = end;
    const nm = TYPE_NAME.exec(h);
    if (nm && !TYPE_KW.has(nm[1]) && !["extends", "implements", "where"].includes(nm[1])) {
      const nmEnd = TYPE_NAME.lastIndex;
      if (NO_EQ(h.slice(nmEnd)).includes("=")) continue;
      best = [TYPE_KW.get(kw), nm[1], nm.indices[1][0]];
    } else {
      best = [TYPE_KW.get(kw), null, m.index];
    }
  }
  return best;
}

/** symbols._func_match: a function signature ending the header: [name, offset] or null. */
function funcMatch(h) {
  FUNC_CANDIDATE.lastIndex = 0;
  for (const m of h.matchAll(FUNC_CANDIDATE)) {
    const name = m[1];
    const parts = name.split(COLONS), last = parts[parts.length - 1];
    const pre = h.slice(0, m.index);
    if (CONTROL.has(last) || CONTROL.has(last.replace(/^~+/, ""))) return null;
    if (BAD_PRENAME.test(pre) || pyRstrip(pre).endsWith(".")) return null;
    // the parameter list must close before the brace: otherwise the brace is a callback
    let depth = 1, q = m.index + m[0].length;
    while (q < h.length && depth) {
      const c = h[q];
      depth += c === "(" ? 1 : c === ")" ? -1 : 0;
      q++;
    }
    if (depth) return null;
    const tail = h.slice(q);
    if (NO_EQ(tail).includes("=") && !tail.includes(":")) return null;
    return [name, m.index];
  }
  return null;
}

/** symbols._classify for the tier-2 languages: [role, kind, name, offset, parentHint] or null. */
function classify(lang, h) {
  const [kws, fkw] = BRACE_LANGS.get(lang);
  h = h.replace(ATTRS, (s) => " ".repeat(s.length));
  if (lang === "go") {
    const m = GO_TYPE.exec(h);
    if (m) return ["container", m[2] === "struct" ? "struct" : "interface", m[1], m.indices[1][0], null];
    const f = lastMatch(GO_FUNC, h);
    if (f) {
      const recv = f[1] ? f[1].split(".").pop() : null;
      return ["symbol", recv ? "method" : "function", f[2], f.indices[2][0], recv];
    }
    return null;
  }
  if (lang === "typescript") {
    const m = TS_TYPE.exec(h);
    if (m) return ["symbol", "type", m[1], m.indices[1][0], null];
  }
  let fpos = null;
  if (fkw) {
    for (const m of h.matchAll(fkwRx(fkw)))
      fpos = m[1] !== "(" ? [pyStrip(m[1].replace(/^&+/, "")), m.indices[1][0]] : null;
  }
  const tm = kws.length ? typeMatch(h, kws) : null;
  if (lang === "javascript" || lang === "typescript") {
    let am = lastMatch(ARROW, h);
    if (!am) am = lastMatch(PROP_ARROW, h);
    const hr = pyRstrip(h);
    if (am && (hr.endsWith("=>") || hr.endsWith(")")) && (!tm || am.index > tm[2])) {
      if (!CONTROL.has(am[1])) return ["symbol", "function", am[1], am.indices[1][0], null];
    }
  }
  if (fpos && (!tm || fpos[1] > tm[2])) return ["symbol", "function", fpos[0], fpos[1], null];
  if (tm) {
    const [kind, name, off] = tm;
    if (name === null) return ["transparent", null, null, off, null];
    if (kind === "module") return ["container", "module", name, off, null];
    return ["container", kind, name.split("::").pop().split(".").pop(), off, null];
  }
  if (lang === "go") return null;
  const fm2 = funcMatch(h);
  if (fm2) {
    const [name, off] = fm2;
    const parts = name.split(COLONS);
    if (parts.length > 1) return ["symbol", "method", parts[parts.length - 1], off + name.lastIndexOf(parts[parts.length - 1]), parts[parts.length - 2]];
    return ["symbol", "function", name, off, null];
  }
  return null;
}

/** symbols.brace_symbols: symbols of a brace language, with end lines from brace matching. */
export function braceSymbols(lang, text, masked, lines) {
  const [blocks, parent] = matchBraces(masked);
  const info = new Array(blocks.length).fill(null);
  const syms = [];
  for (let i = 0; i < blocks.length; i++) {
    const [op, close, boundary] = blocks[i];
    const p = parent[i];
    if (p >= 0 && info[p][0] !== "container" && info[p][0] !== "transparent") { info[i] = ["opaque", null]; continue; }
    const start = Math.max(boundary + 1, cpBack(masked, op, HEADER_CHARS));
    const h = masked.slice(start, op);
    const c = classify(lang, h);
    if (c === null) { info[i] = ["opaque", null]; continue; }
    const [role, kind0, name, off, hint] = c;
    let kind = kind0;
    const enclosing = p >= 0 ? info[p][1] : null;
    if (lang === "go" && p >= 0) { info[i] = ["opaque", null]; continue; }
    if (role === "container") info[i] = ["container", kind === "module" ? enclosing : (name || hint)];
    else info[i] = [role === "transparent" ? role : "opaque", enclosing];
    if (!name || !kind) continue;
    const par = hint || enclosing;
    if (kind === "function" && par) kind = "method";
    const line = lines.lineOf(start + off);
    const end = close !== null ? lines.lineOf(close) : line;
    syms.push({ name, kind, line, end_line: Math.max(end, line), parent: par, exact: false });
  }
  return syms;
}

/** symbols.line_decls: single-statement declarations not already found as brace blocks. */
export function lineDecls(lang, masked, lines, taken) {
  const out = [];
  for (const [re, kind] of LINE_DECLS.get(lang) || []) {
    re.lastIndex = 0;
    for (const m of masked.matchAll(re)) {
      const line = lines.lineOf(m.indices[1][0]);
      const key = line + "\0" + m[1];
      if (taken.has(key)) continue;
      out.push({ name: m[1], kind, line, end_line: line, parent: null, exact: false });
      taken.add(key);
    }
  }
  return out;
}

/** Python's len(s.expandtabs(4)) */
function expandLen(s) {
  let col = 0, len = 0;
  for (const ch of s) {
    if (ch === "\t") { const k = 4 - (col % 4); len += k; col += k; }
    else if (ch === "\n" || ch === "\r") { len++; col = 0; }
    else { len++; col++; }
  }
  return len;
}
const cpLen = (s) => { let n = 0; for (const _ of s) n++; return n; };

/** symbols.indent_symbols, for "python" (the fallback for files ast cannot parse). */
export function indentSymbols(lang, text) {
  const re = INDENT_DECLS.get(lang);
  const rows = splitLines(text);
  const found = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (row.length > 2000 && cpLen(row) > 2000) continue;
    const m = re.exec(row);
    if (!m) continue;
    const ind = expandLen(m[1]);
    const kind = m[2] === "class" ? "class" : "function", name = m[3];
    let lastCode = i;
    for (let j = i + 1; j < rows.length; j++) {
      const r = rows[j];
      const st = pyStrip(r);
      if (!st) continue;
      let k = 0;
      while (k < r.length && isPySpace(r[k])) k++;
      if (expandLen(r.slice(0, k)) <= ind) break;   // python: no `end` line
      lastCode = j;
    }
    found.push([name, kind, i + 1, lastCode + 1, ind]);
  }
  const syms = [], stack = [];
  for (const [name, kind0, line, end, ind] of found) {
    let kind = kind0;
    while (stack.length && (stack[stack.length - 1][3] < line || stack[stack.length - 1][4] >= ind)) stack.pop();
    const par = stack.length ? stack[stack.length - 1][0] : null;
    if (par && kind === "function") kind = "method";
    const top = stack.length ? stack[stack.length - 1][1] : null;
    if (!stack.length || top === "class" || top === "module" || top === "struct")
      syms.push({ name, kind, line, end_line: end, parent: par, exact: false });
    stack.push([name, kind, line, end, ind]);
  }
  return syms;
}

/** symbols.cap: at most MAX_SYMBOLS_PER_FILE, largest first (ties by line). */
export function cap(symbols) {
  const seen = new Set(), out = [];
  for (const s of symbols) {
    if (!s || !s.name) continue;
    const k = s.name + "\0" + s.kind + "\0" + s.line;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(s);
  }
  out.sort((a, b) => (b.end_line - b.line) - (a.end_line - a.line) || a.line - b.line);
  return out.slice(0, MAX_SYMBOLS_PER_FILE);
}

/** The languages whose symbols this port produces (tier 2). */
export const SYMBOL_LANGS = new Set(["python", "javascript", "typescript", "go", "java"]);

/** langs.extract, symbols only: never throws; a parser that fails leaves the file with none. */
export function extractSymbols(lang, text) {
  let syms = [];
  try {
    if (lang === "python") syms = pythonFacts(text).symbols;
    else if (PROFILES.has(lang)) {
      const masked = mask(text, PROFILES.get(lang));
      const lines = new Lines(text);
      syms = braceSymbols(lang, text, masked, lines);
      const taken = new Set(syms.map(s => s.line + "\0" + s.name));
      syms = syms.concat(lineDecls(lang, masked, lines, taken));
    }
  } catch {
    syms = [];
  }
  return cap(syms || []);
}
