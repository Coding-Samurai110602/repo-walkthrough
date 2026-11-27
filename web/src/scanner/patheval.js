// Port of walkthrough/langs/python_lang.py's PathEval and the path-import / extra_roots detection
// in python_facts(). SPEC.md "Scanner port": Python uses ast; JS has only the tokenizer in python.js.
// This builds a small expression AST from the token stream (no eval, nothing executed) covering the
// patterns PathEval handles: __file__, string constants, module-level names assigned once,
// os.path.{dirname,abspath,realpath,normpath,join}, Path(...), .parent, .parents[n], .resolve(),
// .absolute(), .joinpath(), `/` and `+`.
//
// A statement's tokens come from python.js suites(): a flat token list {k, v, s, e} per logical line.
// We parse the argument expressions of calls to spec_from_file_location / run_path / SourceFileLoader /
// run_module / import_module / __import__ and of sys.path.insert / sys.path.append.

import { posixDirname, posixJoin, posixNormpath } from "./resolve-path.js";

const MAX_EVAL_DEPTH = 20;

// ---- a tiny expression parser over a token slice ----
// Node kinds: {t:"str", v}, {t:"name", v}, {t:"attr", value, attr}, {t:"sub", value, index},
//   {t:"call", func, args}, {t:"bin", op:"/"|"+", left, right}, {t:"num", v}, {t:"other"}.

/** Parse a comma-separated argument list starting at `(` index i (ts[i] == "("). Returns {args, end}. */
function parseArgs(ts, i) {
  // i points at "("
  const args = [];
  let j = i + 1;
  if (isOp(ts[j], ")")) return { args, end: j + 1 };
  for (;;) {
    const [node, next] = parseExpr(ts, j, 0);
    j = next;
    // keyword `name=value`: capture the value node so PathEval can read location=/path=/path_name=.
    if (isOp(ts[j], "=")) { const [val, n2] = parseExpr(ts, j + 1, 0); j = n2; args.push({ t: "kw", name: node, value: val }); }
    else args.push(node);
    if (isOp(ts[j], ",")) { j++; if (isOp(ts[j], ")")) break; continue; }
    break;
  }
  while (j < ts.length && !isOp(ts[j], ")")) j++;
  return { args, end: j + 1 };
}

const isOp = (tk, v) => tk !== undefined && tk.k === "OP" && tk.v === v;
const isName = (tk) => tk !== undefined && tk.k === "NAME";

/** Parse a primary expression (atom + postfix: attr, subscript, call). Returns [node, nextIndex]. */
function parsePrimary(ts, i) {
  let node, j = i;
  const tk = ts[j];
  if (tk === undefined) return [{ t: "other" }, j];
  if (tk.k === "STRING") { node = { t: "str", raw: true, s: tk.s, e: tk.e }; j++; }
  else if (tk.k === "NUMBER") { node = { t: "num", s: tk.s, e: tk.e }; j++; }
  else if (tk.k === "NAME") { node = { t: "name", v: tk.v }; j++; }
  else if (isOp(tk, "(")) {
    // parenthesised expression (single)
    const [inner, next] = parseExpr(ts, j + 1, 0);
    j = next;
    while (j < ts.length && !isOp(ts[j], ")")) j++;
    j++;
    node = inner;
  } else return [{ t: "other" }, j + 1];
  // postfix
  for (;;) {
    if (isOp(ts[j], ".") && isName(ts[j + 1])) { node = { t: "attr", value: node, attr: ts[j + 1].v }; j += 2; }
    else if (isOp(ts[j], "(")) { const { args, end } = parseArgs(ts, j); node = { t: "call", func: node, args }; j = end; }
    else if (isOp(ts[j], "[")) {
      const [idx, next] = parseExpr(ts, j + 1, 0);
      let k = next;
      while (k < ts.length && !isOp(ts[k], "]")) k++;
      node = { t: "sub", value: node, index: idx }; j = k + 1;
    } else break;
  }
  return [node, j];
}

/** Parse an expression with `/` (left-assoc) and `+` (left-assoc), enough for PathEval.
 * `%` and `*` are also consumed so a format expression like `"%s.base" % name` parses as one
 * (non-string) binary node — PathEval leaves it unevaluated, so it is recorded as a dynamic import,
 * not as the literal "%s.base". Matches Python, where the arg is an ast.BinOp, not an ast.Constant. */
function parseExpr(ts, i, _depth) {
  let [left, j] = parsePrimary(ts, i);
  for (;;) {
    if (isOp(ts[j], "/") || isOp(ts[j], "+") || isOp(ts[j], "%") || isOp(ts[j], "*")) {
      const op = ts[j].v;
      const [right, next] = parsePrimary(ts, j + 1);
      left = { t: "bin", op, left, right }; j = next;
    } else break;
  }
  return [left, j];
}

// ---- dotted name of a call's func expression (ast._dotted) ----
function dotted(node) {
  const parts = [];
  for (let i = 0; i < 10; i++) {
    if (node.t === "attr") { parts.push(node.attr); node = node.value; }
    else if (node.t === "name") { parts.push(node.v); return parts.reverse().join("."); }
    else return null;
  }
  return null;
}

// ---- PathEval ----

export class PathEval {
  constructor(moduleBody, importer, text) {
    this.importer = importer;
    this.text = text;
    this.assigns = Object.create(null);     // name -> value node (or null if reassigned)
    const counts = Object.create(null);
    for (const st of moduleBody) {
      const ts = st.toks;
      const targets = assignTargetsAndValue(ts);
      if (!targets) continue;
      const [names, valueStart] = targets;
      const [value] = parseExpr(ts, valueStart, 0);
      for (const nm of names) {
        counts[nm] = (counts[nm] || 0) + 1;
        this.assigns[nm] = value;
      }
    }
    for (const [name, n] of Object.entries(counts)) if (n > 1) this.assigns[name] = null;   // reassigned
  }

  strValue(node) {
    // the literal string of a STRING token node (handles only simple quotes; good enough for paths)
    const raw = this.text.slice(node.s, node.e);
    return pyStringLiteral(raw);
  }

  eval(node, depth = 0) {
    if (depth > MAX_EVAL_DEPTH || !node) return null;
    const d = depth + 1;
    if (node.t === "str") { const v = this.strValue(node); return v === null ? null : ["str", v]; }
    if (node.t === "name") {
      if (node.v === "__file__") return ["path", this.importer];
      const v = this.assigns[node.v];
      return v !== undefined && v !== null ? this.eval(v, d) : null;
    }
    if (node.t === "attr") {
      if (node.attr === "parent") return up(this.eval(node.value, d), 1);
      return null;
    }
    if (node.t === "sub" && node.value.t === "attr" && node.value.attr === "parents") {
      const idx = node.index;
      if (idx && idx.t === "num") {
        const n = Number(this.text.slice(idx.s, idx.e));
        if (Number.isInteger(n) && n >= 0 && n < 50) return up(this.eval(node.value.value, d), n + 1);
      }
      return null;
    }
    if (node.t === "bin") {
      const left = this.eval(node.left, d), right = this.eval(node.right, d);
      if (node.op === "/") return join(left, [right]);
      if (node.op === "+" && left && right && right[0] === "str") {
        if (left[0] === "str") return ["str", left[1] + right[1]];
        if (right[1].startsWith("/") || right[1].startsWith("\\")) return join(left, [["str", right[1].replace(/^[/\\]+/, "")]]);
      }
      return null;
    }
    if (node.t === "call") {
      const name = dotted(node.func) || "";
      const last = name.split(".").pop();
      const args = node.args.filter(a => a.t !== "kw");
      if (node.func.t === "attr" && ["resolve", "absolute", "expanduser"].includes(last) && args.length === 0)
        return this.eval(node.func.value, d);
      if (node.func.t === "attr" && last === "joinpath")
        return join(this.eval(node.func.value, d), args.map(a => this.eval(a, d)));
      if (["abspath", "realpath", "normpath", "fspath", "str", "expanduser"].includes(last) && args.length === 1)
        return this.eval(args[0], d);
      if (last === "dirname" && args.length === 1) return up(this.eval(args[0], d), 1);
      if (last === "join" && args.length && ["os.path.join", "path.join", "join", "osp.join"].includes(name))
        return join(this.eval(args[0], d), args.slice(1).map(a => this.eval(a, d)));
      if (["Path", "PurePath", "PosixPath"].includes(last) && args.length)
        return join(this.eval(args[0], d), args.slice(1).map(a => this.eval(a, d)));
    }
    return null;
  }

  repoPath(node) {
    let v;
    try { v = this.eval(node); } catch { return null; }
    return v && v[0] === "path" ? v[1] : null;
  }
}

const TARGET_CALLS = new Set(["import_module", "__import__", "spec_from_file_location", "run_path",
  "run_module", "SourceFileLoader", "insert", "append"]);
const KW_PATH_ARG = new Set(["location", "path", "path_name"]);

/** The first-line source of a call, short, for a dynamic import's spec (python_lang._source). */
function callSource(text, lines, startTok) {
  const row = lineText(text, lines, startTok.s);
  const col = startTok.s - lines.startOf(lines.lineOf(startTok.s));
  const snip = row.slice(col, col + 80).trim();
  return snip || row.trim().slice(0, 80) || "?";
}
function lineText(text, lines, pos) {
  const line = lines.lineOf(pos);
  const start = lines.startOf(line);
  const nl = text.indexOf("\n", start);
  return text.slice(start, nl < 0 ? text.length : nl);
}

/**
 * The ast.Call portion of python_lang.python_facts: path-loading imports, dynamic import() calls,
 * and sys.path.insert/append extra_roots. Walks every statement's tokens (all nesting levels).
 */
export function pythonPathFacts(moduleBody, lines, text, importer) {
  const imports = [], extraRoots = [];
  let pe = null;
  const peInit = () => (pe ??= new PathEval(moduleBody, importer, text));
  // BFS over bodies (document order within each level), matching the fixture ordering closely.
  const queue = [moduleBody];
  const stmtOrder = [];
  while (queue.length) {
    const body = queue.shift();
    for (const st of body) { stmtOrder.push(st); if (st.body) queue.push(st.body); }
  }
  for (const st of stmtOrder) {
    for (const call of findCalls(st.toks)) {
      const { name, node, startTok } = call;
      const last = name.split(".").pop();
      if (!TARGET_CALLS.has(last)) continue;
      const args = node.args.filter(a => a.t !== "kw");
      const line = lines.lineOf(startTok.s);
      if (last === "insert" || last === "append") {
        if (!(name.endsWith("sys.path." + last) || name === "path." + last)) continue;
        const arg = node.args.length ? lastPositional(node.args) : null;
        if (arg) { const p = peInit().repoPath(arg); if (p !== null) extraRoots.push(p); }
        continue;
      }
      if (last === "import_module" || last === "__import__" || last === "run_module") {
        if (last === "import_module" && !name.includes("importlib") && name !== "import_module") continue;
        const a = args.length ? args[0] : null;
        if (a && a.t === "str") {
          const v = pyStringLiteral(text.slice(a.s, a.e));
          if (v) imports.push({ spec: v, line, type: "import" });
          else imports.push({ spec: callSource(text, lines, startTok), line, type: "dynamic" });
        } else imports.push({ spec: callSource(text, lines, startTok), line, type: "dynamic" });
        continue;
      }
      // spec_from_file_location / SourceFileLoader / run_path: a path argument
      let arg = null;
      if ((last === "spec_from_file_location" || last === "SourceFileLoader") && node.args.length > 1)
        arg = positionalAt(node.args, 1);
      else if (last === "run_path" && node.args.length) arg = positionalAt(node.args, 0);
      if (arg === null) {
        for (const a of node.args) if (a.t === "kw" && a.name && a.name.t === "name" && KW_PATH_ARG.has(a.name.v)) { arg = a.value; break; }
      }
      if (arg === null) continue;
      const p = peInit().repoPath(arg);
      if (p !== null) imports.push({ spec: p, line, type: "path" });
      else imports.push({ spec: callSource(text, lines, startTok), line, type: "dynamic" });
    }
  }
  return { imports, extraRoots };
}

/** The nth positional argument (skipping kw), or null. */
function positionalAt(args, n) {
  let i = 0;
  for (const a of args) { if (a.t === "kw") continue; if (i === n) return a; i++; }
  return null;
}
function lastPositional(args) {
  let last = null;
  for (const a of args) if (a.t !== "kw") last = a; else if (a.value) last = a.value;
  // Python uses node.args[-1] (positional list only); keyword args are node.keywords, not node.args.
  const pos = args.filter(a => a.t !== "kw");
  return pos.length ? pos[pos.length - 1] : null;
}

/** Find all call expressions in a token list: [{name, node, startTok}]. Matches ast.walk, which
 * visits every ast.Call, including a call nested inside a larger expression such as
 * `os.path.dirname(import_module("x").__file__)` (two calls). Every `(` whose preceding token is a
 * NAME (the end of a dotted func name) opens a call; we build that call node directly from its func
 * tokens and args, so a trailing `.attr`/`[idx]` on the result does not hide it. A `def NAME(...)` /
 * `class NAME(...)` header is not a call (Python makes it a FunctionDef/ClassDef), so it is skipped. */
function findCalls(ts) {
  const out = [];
  for (let i = 0; i < ts.length; i++) {
    if (!(isOp(ts[i], "(") && ts[i - 1] && ts[i - 1].k === "NAME")) continue;
    // walk back to the start of the dotted func name
    let j = i - 1;
    while (j - 2 >= 0 && isOp(ts[j - 1], ".") && isName(ts[j - 2])) j -= 2;
    const kw = ts[j - 1];
    if (kw && kw.k === "NAME" && (kw.v === "def" || kw.v === "class")) continue;
    // build the func node from ts[j..i-1] (a dotted name), then its argument list at ts[i]
    let func = { t: "name", v: ts[j].v };
    for (let k = j + 1; k < i; k += 2) {
      if (isOp(ts[k], ".") && isName(ts[k + 1])) func = { t: "attr", value: func, attr: ts[k + 1].v };
    }
    const { args } = parseArgs(ts, i);
    const node = { t: "call", func, args };
    const nm = dotted(func);
    if (nm) out.push({ name: nm, node, startTok: ts[j] });
  }
  return out;
}

/** PathEval._up */
function up(v, n) {
  if (!v || v[0] !== "path") return null;
  let p = v[1];
  for (let i = 0; i < n; i++) {
    if (p === "" || p === ".") return null;    // above the repo root
    p = posixDirname(p);
  }
  return ["path", p];
}

/** PathEval._join */
function join(base, rest) {
  if (!base || rest.some(r => r === null || r[0] !== "str")) return null;
  const parts = rest.map(r => r[1].replace(/\\/g, "/"));
  if (parts.some(p => p.startsWith("/"))) return null;
  if (base[0] === "str") {
    if (base[1].startsWith("/")) return null;
    return ["str", posixJoin(base[1], ...parts)];
  }
  let joined = posixNormpath(posixJoin(base[1] || ".", ...parts));
  if (joined === ".") joined = "";
  if (joined.startsWith("..")) return null;
  return ["path", joined];
}

// ---- assignment targets of a module-level statement ----
/** Returns [names, valueStartIndex] for a top-level Assign/AnnAssign, or null. */
function assignTargetsAndValue(ts) {
  if (!ts.length) return null;
  // AnnAssign: NAME : ... = value  -> single target, value after top-level "="
  // Assign: target (= target)* = value   (targets are Name nodes only)
  // Find the LAST top-level "=" (Python Assign: targets..., value is the final one). But PathEval
  // uses node.value which is the rightmost. Simplest: find the first "=" splitting LHS/RHS for
  // simple `NAME = ...` and `NAME: ann = ...`; collect Name targets on the LHS at top level.
  let depth = 0;
  const eqIdx = [];
  let colon = -1;
  for (let i = 0; i < ts.length; i++) {
    const tk = ts[i];
    if (tk.k === "OP") {
      if (tk.v === "(" || tk.v === "[" || tk.v === "{") depth++;
      else if (tk.v === ")" || tk.v === "]" || tk.v === "}") depth--;
      else if (depth === 0 && tk.v === "=") eqIdx.push(i);
      else if (depth === 0 && tk.v === ":" && colon < 0) colon = i;
      else if (depth === 0 && (tk.v === ";" )) break;
      // augmented assigns (+=, etc.) are OP tokens like "+="; not "=", so ignored
    }
  }
  if (!eqIdx.length) return null;
  const lastEq = eqIdx[eqIdx.length - 1];
  const names = [];
  if (colon >= 0 && colon < eqIdx[0]) {
    // AnnAssign: NAME : ann = value
    if (ts[0].k === "NAME" && colon === 1) names.push(ts[0].v);
  } else {
    // Assign: split LHS segments at each "=" before lastEq; each must be a single NAME
    let start = 0;
    for (const e of eqIdx) {
      const seg = ts.slice(start, e);
      if (seg.length === 1 && seg[0].k === "NAME") names.push(seg[0].v);
      start = e + 1;
    }
  }
  if (!names.length) return null;
  return [names, lastEq + 1];
}

// ---- Python string literal decoding (simple quotes, prefixes r/b/u, escapes) ----
export function pyStringLiteral(raw) {
  let i = 0;
  // strip prefix
  let prefix = "";
  while (i < raw.length && /[rbufRBUF]/.test(raw[i])) { prefix += raw[i].toLowerCase(); i++; if (raw[i] === '"' || raw[i] === "'") break; }
  const rawStr = prefix.includes("r");
  const q = raw[i];
  if (q !== '"' && q !== "'") return null;
  let body, triple = false;
  if (raw[i + 1] === q && raw[i + 2] === q) { triple = true; body = raw.slice(i + 3, raw.length - 3); }
  else body = raw.slice(i + 1, raw.length - 1);
  if (rawStr) return body;
  // decode common escapes
  let out = "";
  for (let k = 0; k < body.length; k++) {
    const c = body[k];
    if (c === "\\" && k + 1 < body.length) {
      const d = body[++k];
      const map = { n: "\n", t: "\t", r: "\r", "\\": "\\", "'": "'", '"': '"', "0": "\0" };
      out += Object.hasOwn(map, d) ? map[d] : "\\" + d;
    } else out += c;
  }
  return out;
}
