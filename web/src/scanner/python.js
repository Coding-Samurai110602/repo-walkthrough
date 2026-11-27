// Python symbols without `ast` (port of walkthrough/langs/python_lang.py: python_facts, _symbols,
// _fallback). SPEC.md "Scanner port": a tokenizer stands in for ast.parse. It follows CPython 3.12's
// tokenizer (strings with prefixes, triple quotes and nested f-strings, numbers, brackets, backslash
// continuations, comments, INDENT/DEDENT with the tab checks) and splits the tokens into logical
// lines and indented suites. That is enough for what _symbols reads: classes and functions in the
// module body and in class bodies, and UPPER_CASE names assigned at module level.
//
// Where ast.parse would raise (SyntaxError, ValueError for NUL bytes, too deep nesting), Python
// falls back to line patterns (symbols.indent_symbols), so this has to notice syntax errors too: every
// tokenizer error, an indent that follows no `:` line, a `:` line with no indented block, and two
// atoms in a row (`print "x"`, `1abc`). Anything subtler parses here and fails in ast; the fixtures
// have no such file.
//
// Lines: the tokenizer, like ast, breaks lines at a lone "\r" too; line numbers are reported in the
// scanner's numbering ("\n" only), as python_lang's ast_line_map does.
//
// Tier 3: pythonFacts now also returns imports (from pythonImportsFromSuites in imports.js) and
// is_script. When withImports=true (the default for tier 3), the full python_facts() output is
// returned; with withImports=false the symbols-only tier-2 output is returned for compatibility.
import { Lines } from "./masking.js";
import { indentSymbols } from "./symbols.js";
import { pythonImportsFromSuites, pythonImportsFallback } from "./imports.js";
import { pythonPathFacts } from "./patheval.js";

class PySyntaxError extends Error {}
const fail = (msg) => { throw new PySyntaxError(msg); };

const KEYWORDS = new Set(["False", "None", "True", "and", "as", "assert", "async", "await", "break", "class",
  "continue", "def", "del", "elif", "else", "except", "finally", "for", "from", "global", "if", "import", "in",
  "is", "lambda", "nonlocal", "not", "or", "pass", "raise", "return", "try", "while", "with", "yield"]);
const ATOM_KEYWORDS = new Set(["False", "None", "True"]);
const COMPOUND = new Set(["if", "elif", "else", "while", "for", "try", "except", "finally", "with", "def",
  "class", "async"]);
const SOFT = new Set(["match", "case", "type"]);
const MAXINDENT = 100, MAXLEVEL = 200;

const isD = (c) => c >= "0" && c <= "9";
const isX = (c) => isD(c) || (c >= "a" && c <= "f") || (c >= "A" && c <= "F");
const isAsciiIdent = (c) => (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || c === "_" || isD(c);
// is_potential_identifier_start / _char: ASCII letters, "_", digits (char only) or any non-ASCII unit
const isIdStart = (c) => c !== undefined && ((c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || c === "_" || c.charCodeAt(0) >= 128);
const isIdChar = (c) => c !== undefined && (isIdStart(c) || isD(c));
const XID_START = /^[\p{XID_Start}_]$/u, XID_CONT = /^\p{XID_Continue}$/u;
const OPS3 = new Set(["**=", "//=", ">>=", "<<=", "...", "!="]);
const OPS2 = new Set(["==", "!=", "<=", ">=", "->", ":=", "**", "//", "<<", ">>", "+=", "-=", "*=", "/=", "%=",
  "&=", "|=", "^=", "@="]);
const OPS1 = new Set("()[]{}:,;+-*/|&<>=.%~^@");
const CLOSE = { ")": "(", "]": "[", "}": "{" };

/** Tokens of a Python source (CPython 3.12 rules), or a PySyntaxError. `t` has every "\r" as "\n". */
function tokenize(t) {
  const n = t.length, toks = [];
  const indents = [0], alts = [0], parens = [];
  let i = 0, atBol = true, lineHasTokens = false;
  const push = (k, v, s, e) => { toks.push({ k, v, s, e }); if (k !== "INDENT" && k !== "DEDENT") lineHasTokens = true; };

  // verify_end_of_number: c = t[k] is the character after the number
  const verifyEnd = (k) => {
    const c = t[k];
    let r = false;
    if (c === "a") r = t.startsWith("nd", k + 1);
    else if (c === "e") r = t.startsWith("lse", k + 1);
    else if (c === "f") r = t.startsWith("or", k + 1);
    else if (c === "i") r = "fns".includes(t[k + 1] ?? "\0");
    else if (c === "o") r = t.startsWith("r", k + 1);
    else if (c === "n") r = t.startsWith("ot", k + 1);
    if (!r && c !== undefined && isAsciiIdent(c)) fail("invalid literal");
    return k;
  };
  const number = (start) => {
    let j = start, c = t[j];
    const next = () => (c = t[++j]);
    const decTail = () => {
      for (;;) {
        do next(); while (isD(c));
        if (c !== "_") return;
        next();
        if (!isD(c)) fail("invalid decimal literal");
      }
    };
    const imaginary = () => { next(); return verifyEnd(j); };
    const exponent = () => {
      const ej = j;
      next();
      if (c === "+" || c === "-") { next(); if (!isD(c)) fail("invalid decimal literal"); }
      else if (!isD(c)) { verifyEnd(ej); return ej; }
      decTail();
      if (c === "j" || c === "J") return imaginary();
      return verifyEnd(j);
    };
    const afterFraction = () => {
      if (c === "e" || c === "E") return exponent();
      if (c === "j" || c === "J") return imaginary();
      return verifyEnd(j);
    };
    const fraction = () => { if (isD(c)) decTail(); return afterFraction(); };
    if (c === ".") { next(); return fraction(); }
    if (c === "0") {
      next();
      const radix = (test, name) => {
        next();
        do {
          if (c === "_") next();
          if (!test(c)) fail(`invalid ${name} literal`);
          do next(); while (test(c));
        } while (c === "_");
        if (name !== "hexadecimal" && isD(c)) fail(`invalid digit in ${name} literal`);
        return verifyEnd(j);
      };
      if (c === "x" || c === "X") return radix(isX, "hexadecimal");
      if (c === "o" || c === "O") return radix((d) => d >= "0" && d <= "7", "octal");
      if (c === "b" || c === "B") return radix((d) => d === "0" || d === "1", "binary");
      let nonzero = false;
      for (;;) {
        if (c === "_") { next(); if (!isD(c)) fail("invalid decimal literal"); }
        if (c !== "0") break;
        next();
      }
      if (isD(c)) { nonzero = true; decTail(); }
      if (c === ".") { next(); return fraction(); }
      if (c === "e" || c === "E") return exponent();
      if (c === "j" || c === "J") return imaginary();
      if (nonzero) fail("leading zeros in decimal integer literals are not permitted");
      return verifyEnd(j);
    }
    decTail();
    if (c === ".") { next(); return fraction(); }
    return afterFraction();
  };

  // a string literal; t[q] is the opening quote, `prefix` the letters before it. Returns its end.
  const string = (q, prefix) => {
    const p = prefix.toLowerCase();
    if (p.includes("f")) return fstring(q);
    const quote = t[q];
    const triple = t[q + 1] === quote && t[q + 2] === quote;
    if (!triple && t[q + 1] === quote) return q + 2;
    const size = triple ? 3 : 1;
    let j = q + size, endq = 0;
    while (endq !== size) {
      if (j >= n) fail("unterminated string literal");
      const c = t[j++];
      if (!triple && c === "\n") fail("unterminated string literal");
      if (c === quote) endq++;
      else { endq = 0; if (c === "\\") j++; }
    }
    if (p.includes("b")) for (let k = q; k < j; k++) if (t.charCodeAt(k) >= 128) fail("bytes can only contain ASCII literal characters");
    return j;
  };
  // an f-string (PEP 701): literal parts, {{ }}, and replacement fields holding any expression
  const fstring = (q) => {
    const quote = t[q];
    const triple = t[q + 1] === quote && t[q + 2] === quote;
    const size = triple ? 3 : 1;
    let j = q + size;
    for (;;) {
      if (j >= n) fail("unterminated f-string literal");
      const c = t[j];
      if (triple ? (c === quote && t[j + 1] === quote && t[j + 2] === quote) : c === quote) return j + size;
      if (!triple && c === "\n") fail("unterminated f-string literal");
      if (c === "\\") { j += t[j + 1] === "{" || t[j + 1] === "}" ? 1 : 2; continue; }
      if (c === "{") { if (t[j + 1] === "{") { j += 2; continue; } j = field(j + 1, quote, triple); continue; }
      if (c === "}") { if (t[j + 1] === "}") { j += 2; continue; } fail("f-string: single '}' is not allowed"); }
      j++;
    }
  };
  // a replacement field's expression, from after "{"; returns the index after its closing "}"
  const field = (j, quote, triple) => {
    let depth = 0;
    for (;;) {
      if (j >= n) fail("unterminated f-string");
      const c = t[j];
      if (c === "'" || c === '"') { j = string(j, ""); continue; }
      if (isIdStart(c)) {
        let k = j;
        while (isIdChar(t[k])) k++;
        const word = t.slice(j, k);
        if ((t[k] === "'" || t[k] === '"') && /^(?:[rRbBuUfF]|[rR][bBfF]|[bBfF][rR])$/.test(word)) { j = string(k, word); continue; }
        j = k; continue;
      }
      if (c === "#") { while (j < n && t[j] !== "\n") j++; continue; }
      if (!triple && c === "\n" && depth === 0) fail("unterminated f-string");
      if (c === "(" || c === "[" || c === "{") depth++;
      else if (c === ")" || c === "]") depth--;
      else if (c === "}") { if (depth === 0) return j + 1; depth--; }
      else if (c === ":" && depth === 0) return spec(j + 1, quote, triple);
      j++;
    }
  };
  // a format spec, from after ":"; nested fields allowed
  const spec = (j, quote, triple) => {
    for (;;) {
      if (j >= n) fail("unterminated f-string");
      const c = t[j];
      if (c === "}") return j + 1;
      if (c === "{") { j = field(j + 1, quote, triple); continue; }
      if (!triple && (c === "\n" || c === quote)) fail("unterminated f-string");
      j++;
    }
  };

  for (;;) {
    if (atBol) {
      atBol = false;
      let col = 0, alt = 0, j = i;
      for (;; j++) {
        const c = t[j];
        if (c === " ") { col++; alt++; }
        else if (c === "\t") { col = (Math.floor(col / 8) + 1) * 8; alt++; }
        else if (c === "\f") { col = alt = 0; }
        else break;
      }
      i = j;
      const c = t[i];
      const blank = c === "#" || c === "\n";
      if (!blank && parens.length === 0 && i < n) {
        const top = indents.length - 1;
        if (col === indents[top]) { if (alt !== alts[top]) fail("inconsistent use of tabs"); }
        else if (col > indents[top]) {
          if (indents.length >= MAXINDENT) fail("too many levels of indentation");
          if (alt <= alts[top]) fail("inconsistent use of tabs");
          indents.push(col); alts.push(alt); push("INDENT", "", i, i);
        } else {
          while (indents.length > 1 && col < indents[indents.length - 1]) { indents.pop(); alts.pop(); push("DEDENT", "", i, i); }
          if (col !== indents[indents.length - 1]) fail("unindent does not match any outer indentation level");
          if (alt !== alts[alts.length - 1]) fail("inconsistent use of tabs");
        }
      }
    }
    while (t[i] === " " || t[i] === "\t" || t[i] === "\f") i++;
    if (i >= n) break;
    const c = t[i];
    if (c === "#") { while (i < n && t[i] !== "\n") i++; continue; }
    if (c === "\n") {
      i++; atBol = true;
      if (parens.length === 0 && lineHasTokens) { toks.push({ k: "NEWLINE", v: "", s: i - 1, e: i }); lineHasTokens = false; }
      continue;
    }
    if (c === "\\") {
      if (t[i + 1] !== "\n") fail("unexpected character after line continuation character");
      i += 2;
      if (i >= n) fail("unexpected EOF while parsing");
      continue;
    }
    if (isIdStart(c)) {
      let j = i;
      // string prefixes: b, r, u, f and br, rb, fr, rf, in any case
      let sb = false, sr = false, su = false, sf = false;
      for (;;) {
        const d = t[j];
        if (!(sb || su || sf) && (d === "b" || d === "B")) sb = true;
        else if (!(sb || su || sr || sf) && (d === "u" || d === "U")) su = true;
        else if (!(sr || su) && (d === "r" || d === "R")) sr = true;
        else if (!(sf || sb || su) && (d === "f" || d === "F")) sf = true;
        else break;
        j++;
        if (t[j] === '"' || t[j] === "'") break;
      }
      if (j > i && (t[j] === '"' || t[j] === "'")) {
        const e = string(j, t.slice(i, j));
        push("STRING", "", i, e); i = e; continue;
      }
      j = i;
      let ascii = true;
      while (isIdChar(t[j])) { if (t.charCodeAt(j) >= 128) ascii = false; j++; }
      const word = t.slice(i, j);
      if (!ascii) {
        const cps = [...word];
        if (!XID_START.test(cps[0]) || cps.some((x, k) => k > 0 && !XID_CONT.test(x))) fail("invalid character");
      }
      push("NAME", word, i, j); i = j; continue;
    }
    if (isD(c) || (c === "." && isD(t[i + 1]))) {
      const e = number(i);
      push("NUMBER", "", i, e); i = e; continue;
    }
    if (c === '"' || c === "'") { const e = string(i, ""); push("STRING", "", i, e); i = e; continue; }
    const three = t.slice(i, i + 3), two = t.slice(i, i + 2);
    let op = null;
    if (OPS3.has(three) && three !== "!=") op = three;
    else if (two === "<>") fail("invalid syntax");
    else if (OPS2.has(two)) op = two;
    else if (OPS1.has(c)) op = c;
    else fail("invalid character");
    if (op === "(" || op === "[" || op === "{") {
      if (parens.length >= MAXLEVEL) fail("too many nested parentheses");
      parens.push(op);
    } else if (op === ")" || op === "]" || op === "}") {
      if (!parens.length || parens.pop() !== CLOSE[op]) fail("unmatched bracket");
    }
    push("OP", op, i, i + op.length); i += op.length;
  }
  if (parens.length) fail("unexpected EOF: bracket never closed");
  if (lineHasTokens) toks.push({ k: "NEWLINE", v: "", s: n, e: n });
  while (indents.length > 1) { indents.pop(); toks.push({ k: "DEDENT", v: "", s: n, e: n }); }
  return toks;
}

const isAtomEnd = (a) => (a.k === "NAME" && (!KEYWORDS.has(a.v) || ATOM_KEYWORDS.has(a.v))) || a.k === "NUMBER" ||
  a.k === "STRING" || (a.k === "OP" && (a.v === ")" || a.v === "]" || a.v === "}"));
const isAtomStart = (a, b) => (b.k === "NAME" && (!KEYWORDS.has(b.v) || ATOM_KEYWORDS.has(b.v))) || b.k === "NUMBER" ||
  (b.k === "STRING" && a.k !== "STRING");

/** The logical lines and indented suites: [{toks, body}], the parser checks ast.parse would fail on. */
function suites(toks) {
  let idx = 0;
  const suite = () => {
    const stmts = [];
    while (idx < toks.length) {
      const tk = toks[idx];
      if (tk.k === "DEDENT") { idx++; return stmts; }
      if (tk.k === "INDENT") fail("unexpected indent");
      const line = [];
      while (toks[idx].k !== "NEWLINE") {
        if (toks[idx].k === "INDENT" || toks[idx].k === "DEDENT") fail("unexpected indent");
        line.push(toks[idx++]);
      }
      idx++;
      checkLine(line);
      const last = line[line.length - 1];
      const opens = last.k === "OP" && last.v === ":";
      if (opens && !(line[0].k === "NAME" && BLOCK_OPENERS.has(line[0].v))) fail("invalid syntax");
      const st = { toks: line, body: null };
      if (idx < toks.length && toks[idx].k === "INDENT") {
        if (!opens) fail("unexpected indent");
        idx++;
        st.body = suite();
        checkSuite(st.body);
      } else if (opens) fail("expected an indented block");
      stmts.push(st);
    }
    return stmts;
  };
  const module = suite();
  checkSuite(module);
  return module;
}

const BLOCK_OPENERS = new Set(["if", "elif", "else", "while", "for", "try", "except", "finally", "with", "def",
  "class", "async", "match", "case"]);
// keywords that only start a statement (or follow `;`, a one-line suite's `:`, or `async`)
const STMT_ONLY = new Set(["def", "class", "while", "with", "try", "except", "finally", "elif", "del", "pass",
  "return", "import", "global", "nonlocal", "raise", "break", "continue", "assert"]);
const BINARY_KW = new Set(["and", "or", "not", "in", "is"]);
const NO_OPERAND = new Set([")", "]", "}", ",", "=", ":", ";"]);
const isOp = (tk, v) => tk !== undefined && tk.k === "OP" && tk.v === v;
const isKw = (tk, v) => tk !== undefined && tk.k === "NAME" && tk.v === v;

/** Token-level checks on one logical line: places where ast.parse raises a SyntaxError. */
function checkLine(line) {
  const n = line.length;
  for (let k = 0; k < n; k++) {
    const a = line[k], b = line[k + 1];
    // two atoms in a row: `print "x"`, `exec code`, `x y` (soft keywords at the start excepted)
    if (b && isAtomEnd(a) && isAtomStart(a, b) && !(k === 0 && a.k === "NAME" && SOFT.has(a.v))) fail("invalid syntax");
    if (a.k === "NAME") {
      if (STMT_ONLY.has(a.v) && k > 0) {
        const p = line[k - 1];
        const ok = isOp(p, ";") || isOp(p, ":") || (isKw(p, "async") && (a.v === "def" || a.v === "with")) ||
          (a.v === "import" && isKw(line[0], "from"));
        if (!ok) fail("invalid syntax");
      }
      if (BINARY_KW.has(a.v) && (!b || (b.k === "OP" && NO_OPERAND.has(b.v)))) fail("invalid syntax");
    } else if (a.k === "OP") {
      if (a.v === "=" && (!b || (b.k === "OP" && NO_OPERAND.has(b.v)))) fail("invalid syntax");
      if (a.v === ".") {
        const p = line[k - 1];
        const ok = p !== undefined && ((p.k === "NAME" && (!KEYWORDS.has(p.v) || ATOM_KEYWORDS.has(p.v) || p.v === "from" || p.v === "import")) ||
          p.k === "NUMBER" || p.k === "STRING" || (p.k === "OP" && [")", "]", "}", ".", "..."].includes(p.v)));
        if (!ok) fail("invalid syntax");
      }
    }
  }
  // def / class headers: `class N[...](...):` and `[async] def N[...](...) [-> x]:`
  let k = isKw(line[0], "async") ? 1 : 0;
  const t0 = line[k];
  if (isKw(t0, "def") || (k === 0 && isKw(t0, "class"))) {
    const nm = line[k + 1];
    if (!nm || nm.k !== "NAME" || KEYWORDS.has(nm.v)) fail("invalid syntax");
    k += 2;
    const skip = (open, close) => {
      let d = 0;
      do {
        if (k >= n) fail("invalid syntax");
        if (isOp(line[k], open)) d++; else if (isOp(line[k], close)) d--;
        k++;
      } while (d);
    };
    if (isOp(line[k], "[")) skip("[", "]");
    if (isKw(t0, "def")) {
      if (!isOp(line[k], "(")) fail("expected '('");
      skip("(", ")");
      if (isOp(line[k], "->")) {
        k++;
        let d = 0;
        while (k < n && !(d === 0 && isOp(line[k], ":"))) {
          const tk = line[k];
          if (tk.k === "OP" && (tk.v === "(" || tk.v === "[" || tk.v === "{")) d++;
          else if (tk.k === "OP" && (tk.v === ")" || tk.v === "]" || tk.v === "}")) d--;
          k++;
        }
      }
    } else if (isOp(line[k], "(")) skip("(", ")");
    if (!isOp(line[k], ":")) fail("expected ':'");
  }
}

/** Suite-level checks: decorators, and the clauses of if / for / while / try. */
function checkSuite(stmts) {
  const first = (st) => (!st ? null : st.toks[0].k === "NAME" || st.toks[0].k === "OP" ? st.toks[0].v : null);
  for (let i = 0; i < stmts.length; i++) {
    const v = first(stmts[i]), prev = first(stmts[i - 1]), next = stmts[i + 1];
    if (v === "@") {
      const nv = first(next);
      if (stmts[i].body || !(nv === "@" || nv === "def" || nv === "class" || (nv === "async" && isKw(next.toks[1], "def")))) fail("invalid syntax");
    } else if (v === "try") {
      const nv = first(next);
      if (nv !== "except" && nv !== "finally") fail("expected 'except' or 'finally' block");
    } else if (v === "except") {
      if (prev !== "try" && prev !== "except") fail("invalid syntax");
    } else if (v === "finally") {
      if (prev !== "try" && prev !== "except" && prev !== "else") fail("invalid syntax");
    } else if (v === "elif") {
      if (prev !== "if" && prev !== "elif") fail("invalid syntax");
    } else if (v === "else") {
      if (!["if", "elif", "for", "while", "except", "async"].includes(prev)) fail("invalid syntax");
    }
  }
}

/** The last token of a statement, its body included (a trailing ";" is not part of it). */
function lastTok(st) {
  while (st.body && st.body.length) st = st.body[st.body.length - 1];
  const ts = st.toks;
  return ts.length > 1 && ts[ts.length - 1].k === "OP" && ts[ts.length - 1].v === ";" ? ts[ts.length - 2] : ts[ts.length - 1];
}

/** Python's str.isupper(): no lowercase or titlecase character, and at least one uppercase. */
const isUpper = (s) => !/[\p{Lowercase}\p{Lt}]/u.test(s) && /\p{Uppercase}/u.test(s);
const ident = (tok) => tok.v.normalize("NFKC");   // ast normalizes identifiers (PEP 3131)

/** The Name targets of one simple statement at module level, if it is an Assign or AnnAssign. */
function assignTargets(seg) {
  if (seg.length >= 2 && seg[0].k === "NAME" && !KEYWORDS.has(seg[0].v) && seg[1].k === "OP" && seg[1].v === ":")
    return [seg[0]];                                                   // AnnAssign
  const parts = [];
  let depth = 0, from = 0;
  for (let k = 0; k < seg.length; k++) {
    const tk = seg[k];
    if (tk.k !== "OP") continue;
    if (tk.v === "(" || tk.v === "[" || tk.v === "{") depth++;
    else if (tk.v === ")" || tk.v === "]" || tk.v === "}") depth--;
    else if (tk.v === "=" && depth === 0) { parts.push(seg.slice(from, k)); from = k + 1; }
  }
  const out = [];
  for (let p of parts) {
    while (p.length >= 3 && p[0].v === "(" && p[0].k === "OP" && p[p.length - 1].v === ")" && p[p.length - 1].k === "OP") p = p.slice(1, -1);
    if (p.length === 1 && p[0].k === "NAME" && !KEYWORDS.has(p[0].v)) out.push(p[0]);
  }
  return out;
}

/** python_lang._symbols, on the suites. */
function symbolsOf(module, lines) {
  const symbols = [];
  const lineOf = (tk) => lines.lineOf(tk.s), endOf = (tk) => lines.lineOf(tk.e - 1);
  const stack = [[module, null]];
  while (stack.length) {
    const [body, parent] = stack.pop();
    for (const st of body) {
      const ts = st.toks, t0 = ts[0];
      if (t0.k === "OP" && t0.v === "@") continue;                      // a decorator line
      if (t0.k === "NAME" && t0.v === "class" && ts[1]?.k === "NAME") {
        const name = ident(ts[1]);
        symbols.push({ name, kind: "class", line: lineOf(t0), end_line: endOf(lastTok(st)), parent, exact: true });
        stack.push([st.body || [], name]);
        continue;
      }
      const isDef = t0.k === "NAME" && (t0.v === "def" || (t0.v === "async" && ts[1]?.v === "def"));
      if (isDef) {
        const nameTok = t0.v === "def" ? ts[1] : ts[2];
        if (nameTok?.k === "NAME")
          symbols.push({ name: ident(nameTok), kind: parent ? "method" : "function", line: lineOf(t0),
            end_line: endOf(lastTok(st)), parent, exact: true });
        continue;
      }
      if (parent !== null || st.body || (t0.k === "NAME" && COMPOUND.has(t0.v))) continue;
      let from = 0;
      for (let k = 0; k <= ts.length; k++) {
        if (k < ts.length && !(ts[k].k === "OP" && ts[k].v === ";")) continue;
        const seg = ts.slice(from, k);
        from = k + 1;
        if (!seg.length) continue;
        const end = endOf(seg[seg.length - 1]);
        for (const tg of assignTargets(seg)) {
          const id = ident(tg);
          if ([...id].length > 1 && isUpper(id))
            symbols.push({ name: id, kind: "constant", line: lineOf(seg[0]), end_line: end, parent: null, exact: true });
        }
      }
    }
  }
  return symbols;
}

/** python_lang.python_facts, symbols only (imports come in tier 3). */
export function pythonFacts(text) {
  if (text.startsWith("﻿")) text = text.slice(1);
  let module = null;
  if (!text.includes("\0")) {
    try {
      let t = text.replaceAll("\r", "\n");
      if (!t.endsWith("\n")) t += "\n";      // CPython's string tokenizer ends the source with a newline
      module = suites(tokenize(t));
    } catch (e) {
      if (!(e instanceof PySyntaxError) && !(e instanceof RangeError)) throw e;
      module = null;
    }
  }
  if (module === null) return { symbols: indentSymbols("python", text) };   // python_lang._fallback
  return { symbols: symbolsOf(module, new Lines(text)) };
}

// _MAIN_GUARD = ^if[ \t]+__name__[ \t]*==[ \t]*['"]__main__['"]  re.M
const MAIN_GUARD = /(?<![^\n])if[ \t]+__name__[ \t]*==[ \t]*['"]__main__['"]/u;

/**
 * python_lang.python_facts with imports and is_script (tier 3).
 * Returns {symbols, imports, is_script, extra_roots}.
 * This is the full port of python_facts(), parallel to what Python's ast-based version produces.
 */
export function pythonFactsFull(text, path = "") {
  if (text.startsWith("﻿")) text = text.slice(1);
  const lines = new Lines(text);
  let module = null;
  if (!text.includes("\0")) {
    try {
      let t = text.replaceAll("\r", "\n");
      if (!t.endsWith("\n")) t += "\n";
      module = suites(tokenize(t));
    } catch (e) {
      if (!(e instanceof PySyntaxError) && !(e instanceof RangeError)) throw e;
      module = null;
    }
  }
  if (module === null) {
    // python_lang._fallback
    return {
      symbols: indentSymbols("python", text),
      imports: pythonImportsFallback(text, lines),
      is_script: MAIN_GUARD.test(text),
      extra_roots: [],
    };
  }
  const symbols = symbolsOf(module, lines);
  const imports = pythonImportsFromSuites(module, lines);

  // ast.Call imports: path-loading (spec_from_file_location/run_path/SourceFileLoader via PathEval),
  // importlib.import_module / __import__ / run_module, and sys.path.insert/append extra_roots.
  let extra_roots = [];
  try {
    const pf = pythonPathFacts(module, lines, text, path);
    imports.push(...pf.imports);
    extra_roots = pf.extraRoots;
  } catch { /* a parser slip leaves one file without its path imports, never stops the scan */ }

  // is_script: an `if __name__ == "__main__":` at module level
  const is_script = module.some(st => {
    const ts = st.toks;
    return ts.length >= 1 && ts[0].k === "NAME" && ts[0].v === "if" &&
      ts.some(tk => tk.k === "NAME" && tk.v === "__name__") &&
      ts.some(tk => tk.k === "STRING" && text.slice(tk.s, tk.e).includes("__main__"));
  });
  return { symbols, imports, is_script, extra_roots };
}
