// Port of the masking half of walkthrough/langs/text.py: Lines, Profile, mask, _regex_allowed,
// match_braces. mask(text, profile) returns a string of the same length (UTF-16 units here, code
// points in Python) in which comments and string contents are spaces and line breaks are kept.
//
// Positions are UTF-16 indexes throughout the JS scanner; line numbers come out the same as
// Python's. Where Python counts a fixed number of characters (the 200-character look-back in
// _regex_allowed, the 10-character escape in _CHAR_LIT) this counts code points too.
//
// The string-literal regexes of text.py (_ESC_DQ_LINE, _CHAR_LIT, _BT_TEMPLATE, _JS_REGEX_BODY, ...)
// are written as loops: each one is deterministic (no alternative can start where another ends), so a
// forward scan gives exactly the regex's match, in linear time and without a backtracking stack.

/** text.Lines: offset -> 1-based line number ("\n" breaks only). */
export class Lines {
  constructor(text) {
    const b = [];
    for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) b.push(i);
    this.breaks = b;
    this.text = text;
  }
  /** Lines.line_of: bisect_left(breaks, pos) + 1. */
  lineOf(pos) {
    const b = this.breaks;
    let lo = 0, hi = b.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (b[mid] < pos) lo = mid + 1; else hi = mid; }
    return lo + 1;
  }
  /** Lines.start_of */
  startOf(line) {
    if (line <= 1) return 0;
    const i = line - 2;
    return i < this.breaks.length ? this.breaks[i] + 1 : this.text.length;
  }
}

/** The index `n` code points before `pos` (Python's pos - n), clamped at 0. */
export function cpBack(s, pos, n) {
  let i = pos;
  for (let k = 0; k < n && i > 0; k++) {
    i--;
    const c = s.charCodeAt(i);
    if (c >= 0xdc00 && c <= 0xdfff && i > 0) {
      const h = s.charCodeAt(i - 1);
      if (h >= 0xd800 && h <= 0xdbff) i--;
    }
  }
  return i;
}
/** The index one code point after `i`. */
const cpNext = (s, i) => {
  const c = s.charCodeAt(i);
  if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
    const d = s.charCodeAt(i + 1);
    if (d >= 0xdc00 && d <= 0xdfff) return i + 2;
  }
  return i + 1;
};

/** text.Profile: the comment and string syntax of a language family. */
export class Profile {
  constructor({ line = ["//"], block = [["/*", "*/"]], nestedBlock = false, dq = true, dqMultiline = false,
    sq = "char", backtick = null, triple = [], rawRust = false, rawCpp = false, verbatimCs = false,
    regexJs = false, hashWordStart = false, dollarQuote = false } = {}) {
    Object.assign(this, { line, block, nestedBlock, dq, dqMultiline, sq, backtick, triple, rawRust, rawCpp,
      verbatimCs, regexJs, hashWordStart, dollarQuote });
  }
  /** The opener alternation, built on first use (text._OPENER_CACHE). */
  get rx() { return (this._rx ??= openers(this)); }
}

export const C_LIKE = new Profile();
export const JAVA = new Profile({ triple: ['"""'] });
export const GO = new Profile({ backtick: "raw" });
export const RUST = new Profile({ nestedBlock: true, dqMultiline: true, rawRust: true });
export const CPP = new Profile({ rawCpp: true });
export const CSHARP = new Profile({ verbatimCs: true, triple: ['"""'] });
export const KOTLIN = new Profile({ nestedBlock: true, triple: ['"""'] });
export const SWIFT = new Profile({ nestedBlock: true, triple: ['"""'] });
export const DART = new Profile({ sq: "string", triple: ['"""', "'''"] });
export const JS = new Profile({ sq: "string", backtick: "template", regexJs: true });
export const PHP = new Profile({ line: ["//", "#"], sq: "string", dqMultiline: true });
export const SHELL = new Profile({ line: ["#"], block: [], sq: "raw", dqMultiline: true, hashWordStart: true });
export const POWERSHELL = new Profile({ line: ["#"], block: [["<#", "#>"]], sq: "raw", dqMultiline: true, hashWordStart: true });
export const HASH = new Profile({ line: ["#"], block: [], sq: "string" });
export const HEREDOC = new Profile({ line: ["#"], block: [], sq: "string", triple: ['"""', "'''"] });
export const HCL = new Profile({ line: ["#", "//"], sq: null });
export const LUA = new Profile({ line: ["--"], block: [["--[[", "]]"]], sq: "string" });
export const HASKELL = new Profile({ line: ["--"], block: [["{-", "-}"]], nestedBlock: true, sq: "char" });
export const SQL = new Profile({ line: ["--"], dq: false, sq: "sql", dollarQuote: true });

// Python's re.escape (3.7+) escapes these; the escaped length decides the alternation order.
const PY_SPECIAL = new Set("()[]{}?*+-|^$\\.&~# \t\n\r\v\f");
const pyEscapeLen = (s) => [...s].reduce((n, c) => n + (PY_SPECIAL.has(c) ? 2 : 1), 0);
const jsEscape = (s) => s.replace(/[\\^$.*+?()[\]{}|\/]/g, "\\$&");
const W = "[\\p{L}\\p{N}_]";   // Python's Unicode \w

/** text._openers: one alternation of every opener, longest (Python pattern length) first. */
function openers(p) {
  const alts = [];   // [python pattern length, JS source]
  const lit = (s) => alts.push([pyEscapeLen(s), jsEscape(s)]);
  for (const b of p.block) lit(b[0]);
  for (const c of p.line) lit(c);
  for (const t of p.triple) lit(t);
  if (p.rawRust) alts.push([r`\br#{0,10}"`.length, `(?<!${W})r#{0,10}"`]);
  if (p.rawCpp) alts.push([r`\bR"`.length, `(?<!${W})R"`]);
  if (p.verbatimCs) alts.push([2, '@"']);
  if (p.dq) lit('"');
  if (p.sq) lit("'");
  if (p.backtick) lit("`");
  if (p.regexJs) lit("/");
  // Python: \$(?:[A-Za-z_]\w{0,30})?\$
  if (p.dollarQuote) alts.push([r`\$(?:[A-Za-z_]\w{0,30})?\$`.length, `\\$(?:[A-Za-z_]${W}{0,30})?\\$`]);
  alts.sort((a, b) => b[0] - a[0]);   // stable, like Python's sort
  return new RegExp(alts.map(a => a[1]).join("|"), "gu");
}
function r(strings) { return strings.raw[0]; }

// ---- the string-literal regexes of text.py, as forward scans. Each returns the match end or -1.

/** _ESC_DQ_LINE / _ESC_SQ_LINE: q(?:[^q\\\n]|\\[\s\S])*(?:q|\n|$) */
function escLine(t, s, q) {
  const n = t.length;
  let i = s + 1;
  for (;;) {
    if (i >= n) return n;
    const c = t[i];
    if (c === q || c === "\n") return i + 1;
    if (c === "\\") { if (i + 1 >= n) return -1; i = cpNext(t, i + 1); continue; }
    i++;
  }
}
/** _ESC_DQ_ML (DOTALL): "(?:[^"\\]|\\.)*(?:"|$) ; also _BT_TEMPLATE with q = "`". */
function escMultiline(t, s, q) {
  const n = t.length;
  let i = s + 1;
  for (;;) {
    if (i >= n) return n;
    const c = t[i];
    if (c === q) return i + 1;
    if (c === "\\") { if (i + 1 >= n) return -1; i = cpNext(t, i + 1); continue; }
    i++;
  }
}
/** _CHAR_LIT: '(?:[^'\\\n]|\\[^\n]{1,10}?)' */
function charLit(t, s) {
  const n = t.length;
  let i = s + 1;
  if (i >= n) return -1;
  const c = t[i];
  if (c !== "'" && c !== "\\" && c !== "\n") {
    i = cpNext(t, i);
    return i < n && t[i] === "'" ? i + 1 : -1;
  }
  if (c !== "\\") return -1;
  i++;
  for (let k = 1; k <= 10; k++) {   // lazy: the shortest escape followed by '
    if (i >= n || t[i] === "\n") return -1;
    i = cpNext(t, i);
    if (i < n && t[i] === "'") return i + 1;
  }
  return -1;
}
/** _SQ_RAW: '[^']*(?:'|$) ; _BT_RAW the same with ` */
function upTo(t, s, q) {
  const e = t.indexOf(q, s + 1);
  return e < 0 ? t.length : e + 1;
}
/** _SQ_SQL: '(?:[^']|'')*(?:'|$) */
function sqSql(t, s) {
  const n = t.length;
  let i = s + 1;
  for (;;) {
    const e = t.indexOf("'", i);
    if (e < 0) return n;
    if (t[e + 1] === "'") { i = e + 2; continue; }
    return e + 1;
  }
}
/** _JS_REGEX_BODY: /(?:[^/\\\[\n]|\\.|\[(?:[^\]\\\n]|\\.)*\])+/ */
function jsRegexBody(t, s) {
  const n = t.length;
  let i = s + 1, items = 0;
  for (;;) {
    if (i >= n) return -1;
    const c = t[i];
    if (c === "/") return items ? i + 1 : -1;
    if (c === "\n") return -1;
    if (c === "\\") {
      if (i + 1 >= n || t[i + 1] === "\n") return -1;
      i = cpNext(t, i + 1);
    } else if (c === "[") {
      let j = i + 1, closed = false;
      while (j < n) {
        const d = t[j];
        if (d === "]") { closed = true; break; }
        if (d === "\n") break;
        if (d === "\\") { if (j + 1 >= n || t[j + 1] === "\n") break; j = cpNext(t, j + 1); continue; }
        j++;
      }
      if (!closed) return -1;
      i = j + 1;
    } else {
      i = cpNext(t, i);
    }
    items++;
  }
}

// _CPP_RAW: R"([^()\\\s"]{0,16})\(   (Python \s)
const PY_SPACE = "\\t\\n\\v\\f\\r \\x1c-\\x1f\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const CPP_RAW = new RegExp(`R"([^()\\\\${PY_SPACE}"]{0,16})\\(`, "uy");
const WORD_BEFORE = new RegExp(`[A-Za-z_$][\\p{L}\\p{N}_$]*$`, "u");   // _WORD_BEFORE on a slice ending before any "\n"
const JS_REGEX_PREV = new Set("(,=:[!&|?{};+-*%<>~^");
const JS_REGEX_WORDS = new Set(["return", "typeof", "case", "in", "of", "delete", "void", "throw", "new",
  "else", "do", "yield", "await", "instanceof"]);

/** Every regex in this module, for the crafted-input audit. */
export const REGEXES = Object.freeze({ CPP_RAW, WORD_BEFORE, ...Object.fromEntries(
  [["OPEN_JS", JS], ["OPEN_CPP", CPP], ["OPEN_RUST", RUST], ["OPEN_SQL", SQL], ["OPEN_CSHARP", CSHARP], ["OPEN_LUA", LUA]].map(([k, p]) => [k, p.rx])) });

/** text._blank: spaces for every character except "\n". */
function blank(seg) {
  if (!seg.includes("\n")) return " ".repeat(seg.length);
  return seg.replace(/[^\n]/g, " ");
}

/** text._regex_allowed: a `/` starts a JS regex literal when the code before it cannot end an expression. */
function regexAllowed(t, s) {
  if (t.startsWith("//", s) || t.startsWith("/*", s)) return false;
  let q = s - 1;
  const lo = cpBack(t, s, 200);
  while (q >= lo && (t[q] === " " || t[q] === "\t")) q--;
  if (q < lo || t[q] === "\n") return true;
  if (JS_REGEX_PREV.has(t[q])) return true;
  // _WORD_BEFORE.search(text, q - 20, q + 1): `$` at the slice end (text[q] is not "\n")
  const w = WORD_BEFORE.exec(t.slice(cpBack(t, q, 20), q + 1));
  return !!(w && JS_REGEX_WORDS.has(w[0]));
}

/** text.mask: comments and string contents replaced by spaces; same length, same line breaks. */
export function mask(text, p) {
  const rx = p.rx, n = text.length, out = [];
  const lineSet = new Set(p.line), tripleSet = new Set(p.triple);
  let pos = 0;
  while (pos < n) {
    rx.lastIndex = pos;
    const m = rx.exec(text);
    if (!m) break;
    const s = m.index, tok = m[0];
    let end = null, keep = 0;
    const skipOne = () => { out.push(text.slice(pos, s + 1)); pos = s + 1; };
    const blockOpen = p.block.find(b => b[0] === tok);
    if (lineSet.has(tok) && !(p.hashWordStart && tok === "#" && s > 0 && !" \t\n;|&(".includes(text[s - 1]))) {
      const e = text.indexOf("\n", s);
      end = e < 0 ? n : e;
    } else if (blockOpen) {
      const close = blockOpen[1];
      if (p.nestedBlock) {
        let depth = 1, q = s + tok.length;
        while (depth && q < n) {
          const a = text.indexOf(tok, q), b = text.indexOf(close, q);
          if (b < 0) { q = n; break; }
          if (a >= 0 && a < b) { depth++; q = a + tok.length; } else { depth--; q = b + close.length; }
        }
        end = q;
      } else {
        const e = text.indexOf(close, s + tok.length);
        end = e < 0 ? n : e + close.length;
      }
    } else if (tripleSet.has(tok)) {
      const e = text.indexOf(tok, s + 3);
      [end, keep] = e < 0 ? [n, 3] : [e + 3, 3];
    } else if (p.rawRust && tok.startsWith("r") && tok.endsWith('"')) {
      const hashes = tok.slice(1, -1);
      const e = text.indexOf('"' + hashes, s + tok.length);
      end = e < 0 ? n : e + 1 + hashes.length; keep = 1;
    } else if (p.rawCpp && tok === 'R"') {
      CPP_RAW.lastIndex = s;
      const rm = CPP_RAW.exec(text);
      if (rm) {
        const e = text.indexOf(")" + rm[1] + '"', s + rm[0].length);
        end = e < 0 ? n : e + rm[1].length + 2; keep = 2;
      } else { end = s + 2; keep = 0; }
    } else if (p.verbatimCs && tok === '@"') {
      let q = s + 2;
      for (;;) {
        const e = text.indexOf('"', q);
        if (e < 0) { end = n; break; }
        if (text.startsWith('""', e)) { q = e + 2; continue; }
        end = e + 1; break;
      }
      keep = 1;
    } else if (tok === '"') {
      const e = p.dqMultiline ? escMultiline(text, s, '"') : escLine(text, s, '"');
      [end, keep] = e >= 0 ? [e, 1] : [s + 1, 0];
    } else if (tok === "'") {
      let e;
      if (p.sq === "char") {
        e = charLit(text, s);
        if (e < 0) { skipOne(); continue; }   // a lifetime ('a), or an apostrophe: not a literal
      } else if (p.sq === "raw") e = upTo(text, s, "'");
      else if (p.sq === "sql") e = sqSql(text, s);
      else e = escLine(text, s, "'");
      [end, keep] = e >= 0 ? [e, 1] : [s + 1, 0];
    } else if (tok === "`") {
      const e = p.backtick === "raw" ? upTo(text, s, "`") : escMultiline(text, s, "`");
      [end, keep] = e >= 0 ? [e, 1] : [s + 1, 0];
    } else if (tok === "/") {
      if (!regexAllowed(text, s)) { skipOne(); continue; }
      const e = jsRegexBody(text, s);
      if (e < 0) { skipOne(); continue; }
      [end, keep] = [e, 1];
    } else if (p.dollarQuote && tok.startsWith("$")) {
      const e = text.indexOf(tok, s + tok.length);
      end = e < 0 ? n : e + tok.length; keep = 1;
    } else { skipOne(); continue; }
    end = Math.max(end, s + 1);
    out.push(text.slice(pos, s));
    const seg = text.slice(s, end);
    // keep counts delimiter characters, all ASCII, so UTF-16 slicing matches Python's
    if (keep && seg.length > 2 * keep) out.push(seg.slice(0, keep) + blank(seg.slice(keep, -keep)) + seg.slice(-keep));
    else out.push(!keep ? blank(seg) : seg.slice(0, 1) + blank(seg.slice(1)));
    pos = end;
  }
  out.push(text.slice(pos));
  const masked = out.join("");
  return masked.length === n ? masked : text;   // never return a misaligned mask
}

/**
 * text.match_braces: [blocks, parent]; blocks[i] = [open_pos, close_pos or null, boundary_pos],
 * boundary_pos the last `;`, `{` or `}` before the open brace (or -1).
 */
export function matchBraces(masked) {
  const blocks = [], parent = [], stack = [];
  let last = -1;
  for (let pos = 0; pos < masked.length; pos++) {
    const c = masked.charCodeAt(pos);
    if (c === 123) {          // {
      blocks.push([pos, null, last]);
      parent.push(stack.length ? stack[stack.length - 1] : -1);
      stack.push(blocks.length - 1);
    } else if (c === 125) {   // }
      if (stack.length) blocks[stack.pop()][1] = pos;
    } else if (c !== 59) continue;   // ;
    last = pos;
  }
  return [blocks, parent];
}
