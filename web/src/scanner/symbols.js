// Port of walkthrough/langs/symbols.py (brace languages, line declarations, indent_symbols, cap) and
// of the symbol half of walkthrough/langs/__init__.py's extract(). Tier 2 (SPEC.md "Scanner port"):
// JavaScript, TypeScript, Go and Java from brace matching, Python from python.js. Other languages
// come in tier 4; until then extract() gives them no symbols.
//
// Regex translation (SPEC.md "Scanner port"): Python's \w and \b are Unicode, so \w is
// [\p{L}\p{N}_] and \b is a lookaround on it; Python's \s is PY_S below (JS's \s has U+FEFF and
// lacks \x1c-\x1f and \x85); re.M's ^ is (?<![^\n]) (after "\n" only, not "\r"); \Z is $ without
// the m flag. Every repeat is bounded or runs over a header of at most HEADER_CHARS.
import {
  Lines, mask, matchBraces, cpBack, JS, GO, JAVA,
  C_LIKE, CPP, CSHARP, DART, HASH, HEREDOC, HCL, KOTLIN, LUA, PHP, POWERSHELL, RUST, SHELL, SQL, SWIFT, HASKELL,
} from "./masking.js";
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

// symbols.BRACE_LANGS: (type keywords, function keyword)
const BRACE_LANGS = new Map([
  ["c", [["struct", "union", "enum"], null]],
  ["cpp", [["class", "struct", "union", "enum", "namespace"], null]],
  ["objective-c", [["struct", "union", "enum"], null]],
  ["java", [["class", "interface", "enum", "record"], null]],
  ["groovy", [["class", "interface", "enum", "trait"], "def"]],
  ["csharp", [["class", "struct", "interface", "enum", "record", "namespace"], null]],
  ["kotlin", [["class", "interface", "object"], "fun"]],
  ["scala", [["class", "trait", "object"], "def"]],
  ["swift", [["class", "struct", "enum", "protocol", "actor"], "func"]],
  ["dart", [["class", "enum", "mixin"], null]],
  ["go", [[], "func"]],
  ["rust", [["struct", "enum", "trait", "union", "mod"], "fn"]],
  ["javascript", [["class"], "function"]],
  ["typescript", [["class", "interface", "enum", "namespace", "module"], "function"]],
  ["php", [["class", "interface", "trait", "enum", "namespace"], "function"]],
  ["shell", [[], "function"]],
  ["powershell", [["class", "enum"], "function"]],
  ["r", [[], null]],
  ["terraform", [[], null]],
]);
export const SYMBOL_BRACE_LANGS = BRACE_LANGS;
// __init__.py _PROFILES: the mask profile per language (c/cpp both classify as "cpp" brace lang).
const PROFILES = new Map([
  ["c", CPP], ["cpp", CPP], ["objective-c", C_LIKE], ["java", JAVA], ["groovy", JAVA], ["csharp", CSHARP],
  ["kotlin", KOTLIN], ["scala", KOTLIN], ["swift", SWIFT], ["dart", DART], ["go", GO], ["rust", RUST],
  ["javascript", JS], ["typescript", JS], ["php", PHP], ["shell", SHELL], ["powershell", POWERSHELL],
  ["r", HASH], ["terraform", HCL], ["ruby", HASH], ["elixir", HEREDOC], ["julia", HEREDOC], ["lua", LUA],
  ["haskell", HASKELL], ["sql", SQL], ["starlark", HASH],
]);
export const SYMBOL_PROFILES = PROFILES;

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

// ---- extra classify regexes for tier-4 brace languages ----
const DW = "[\\p{L}\\p{N}_.]";   // Python [\w.]
// _TEMPLATE = \btemplate\s*<
const TEMPLATE = rx(`${NB}template${S}*<`, "gu");
// _RUST_IMPL = \bimpl\b(?:\s*<[^{]{0,300}?>)?\s+(?:[^{]{0,300}?\bfor\s+)?(?:dyn\s+)?([\w:]{1,200})
const RUST_IMPL = rx(`${NB}impl${NA}(?:${S}*<[^{]{0,300}?>)?${S}+(?:[^{]{0,300}?${NB}for${S}+)?(?:dyn${S}+)?([\\p{L}\\p{N}_:]{1,200})`, "dgu");
// _RUST_MACRO = \bmacro_rules!\s*([A-Za-z_]\w{0,200})
const RUST_MACRO = rx(`${NB}macro_rules!${S}*([A-Za-z_]${W}{0,200})`, "dgu");
// _SWIFT_EXT = \bextension\s+([\w.]{1,200})
const SWIFT_EXT = rx(`${NB}extension${S}+(${DW}{1,200})`, "dgu");
// _DART_EXT = \bextension\s+(?:\w{1,200}\s+)?on\s+([\w.]{1,200})
const DART_EXT = rx(`${NB}extension${S}+(?:${W}{1,200}${S}+)?on${S}+(${DW}{1,200})`, "dgu");
// _KOTLIN_FUN_KW = \bfun\b
const KOTLIN_FUN_KW = rx(`${NB}fun${NA}`, "dgu");
// _LAST_IDENT = (?<!\w)([A-Za-z_]\w{0,200})[ \t\n]*\Z
const LAST_IDENT = rx(`(?<!${W})([A-Za-z_]${W}{0,200})[ \\t\\n]*$`, "du");
// _R_FUNC = (?<![\w.])([\w.]{1,200})[ \t]*(?:<<-|<-|=)[ \t]*function[ \t]*\(
const R_FUNC = rx(`(?<![\\p{L}\\p{N}_.])(${DW}{1,200})[ \\t]*(?:<<-|<-|=)[ \\t]*function[ \\t]*\\(`, "dgu");
// _TF_BLOCK = \A\s*(resource|data|module|variable|output|provider|locals|terraform|moved|import|check)\b((?:\s*"[^"\n]{0,200}"){0,2})\s*\Z
const TF_BLOCK = rx(`^${S}*(resource|data|module|variable|output|provider|locals|terraform|moved|import|check)${NA}((?:${S}*"[^"\\n]{0,200}"){0,2})${S}*$`, "du");
// re.findall(r'"([^"\n]{0,200})"', ...)
const TF_QUOTED = /"([^"\n]{0,200})"/gu;
// _OBJC_METHOD = \A\s*[-+]\s*\([^)]{0,200}\)\s*([A-Za-z_]\w{0,200})
const OBJC_METHOD = rx(`^${S}*[-+]${S}*\\([^)]{0,200}\\)${S}*([A-Za-z_]${W}{0,200})`, "du");
// _TYPEDEF_NAME = (?<![ \t\n\w])[ \t\n]{0,200}([A-Za-z_]\w{0,200})[ \t\n]{0,200}[;,\[]
const TYPEDEF_NAME = rx(`(?<![ \\t\\n\\p{L}\\p{N}_])[ \\t\\n]{0,200}([A-Za-z_]${W}{0,200})[ \\t\\n]{0,200}[;,\\[]`, "dyu");
// swift init/deinit/subscript: (?<![\w.])(init|deinit|subscript)\b[?!]?\s*[(<{]?[^{]{0,300}\Z
const SWIFT_INIT = rx(`(?<![\\p{L}\\p{N}_.])(init|deinit|subscript)${NA}[?!]?${S}*[(<{]?[^{]{0,300}$`, "du");
// shell func: (?<![\w:.\-])([A-Za-z_][\w:.\-]{0,200})[ \t]*\([ \t]*\)[ \t\n]*\Z
const SHELL_FUNC = rx(`(?<![\\p{L}\\p{N}_:.\\-])([A-Za-z_][\\p{L}\\p{N}_:.\\-]{0,200})[ \\t]*\\([ \\t]*\\)[ \\t\\n]*$`, "du");
// _TYPEDEF_HEAD = \btypedef\s+(struct|union|enum)\s*$   (anonymous typedef struct { ... } Name;)
const TYPEDEF_HEAD = rx(`${NB}typedef${S}+(struct|union|enum)${S}*$`, "u");
// \btypedef\b for struct/enum close-name rewrite
const TYPEDEF_WORD = rx(`${NB}typedef${NA}`, "u");
// extern "C" blocks (c/cpp/objc): extern\s{0,50}"
const EXTERN_C = rx(`^extern${S}{0,50}"`, "u");

// _LINE_DECLS for the tier-2 languages (re.M)
const M = "(?<![^\\n])";   // re.M ^ (fires after \n only)
const C_DEFINE = [rx(`${M}[ \\t]*#[ \\t]*define[ \\t]+([A-Za-z_]${W}{0,200})`, "dgu"), "macro"];
const LINE_DECLS = new Map([
  ["c", [C_DEFINE]],
  ["cpp", [C_DEFINE]],
  ["objective-c", [C_DEFINE]],
  ["go", [
    // ^type[ \t]+([A-Za-z_]\w{0,200})(?:\[[^\]\n]{0,200}\])?[ \t]+(?!struct\b|interface\b)[\w*\[\].]
    [rx(`${M}type[ \\t]+([A-Za-z_]${W}{0,200})(?:\\[[^\\]\\n]{0,200}\\])?[ \\t]+(?!struct${NA}|interface${NA})[\\p{L}\\p{N}_*\\[\\].]`, "dgu"), "type"],
    // ^(?:const|var)[ \t]+([A-Z]\w{0,200})\b
    [rx(`${M}(?:const|var)[ \\t]+([A-Z]${W}{0,200})${NA}`, "dgu"), "constant"]]],
  ["rust", [
    // ^[ \t]*(?:pub(?:\([^)\n]{0,100}\))?[ \t]+)?(?:const|static)[ \t]+(?:mut[ \t]+)?([A-Z_][A-Z0-9_]{0,200})\b
    [rx(`${M}[ \\t]*(?:pub(?:\\([^)\\n]{0,100}\\))?[ \\t]+)?(?:const|static)[ \\t]+(?:mut[ \\t]+)?([A-Z_][A-Z0-9_]{0,200})${NA}`, "dgu"), "constant"],
    // ^[ \t]*(?:pub(?:\([^)\n]{0,100}\))?[ \t]+)?type[ \t]+([A-Za-z_]\w{0,200})
    [rx(`${M}[ \\t]*(?:pub(?:\\([^)\\n]{0,100}\\))?[ \\t]+)?type[ \\t]+([A-Za-z_]${W}{0,200})`, "dgu"), "type"],
    // ^[ \t]*(?:pub(?:\([^)\n]{0,100}\))?[ \t]+)?struct[ \t]+([A-Za-z_]\w{0,200})[^{\n]{0,300};
    [rx(`${M}[ \\t]*(?:pub(?:\\([^)\\n]{0,100}\\))?[ \\t]+)?struct[ \\t]+([A-Za-z_]${W}{0,200})[^{\\n]{0,300};`, "dgu"), "struct"]]],
  ["kotlin", [
    // ^(?:(?:private|...)[ \t]+){0,5}fun\b[^(=\n]{0,300}?([A-Za-z_]\w{0,200})[ \t]*\(
    [rx(`${M}(?:(?:private|public|internal|protected|inline|suspend|override|operator|infix|tailrec|external|actual|expect)[ \\t]+){0,5}fun${NA}[^(=\\n]{0,300}?([A-Za-z_]${W}{0,200})[ \\t]*\\(`, "dgu"), "function"],
    // ^(?:(?:private|...)[ \t]+){0,5}(?:class|interface|object)[ \t]+([A-Za-z_]\w{0,200})
    [rx(`${M}(?:(?:private|public|internal|protected|data|sealed|abstract|open|inner|value|annotation|enum|actual|expect|fun)[ \\t]+){0,5}(?:class|interface|object)[ \\t]+([A-Za-z_]${W}{0,200})`, "dgu"), "class"],
    // ^(?:@\w{1,100}[ \t]+){0,3}(?:(?:private|...)[ \t]+){0,4}(?:val|var)[ \t]+(?:<[^>\n]{0,200}>[ \t]*)?(?:[\w.<>?, ]{1,200}?\.)?([A-Za-z_]\w{0,200})[ \t]*[:=\n]
    [rx(`${M}(?:@${W}{1,100}[ \\t]+){0,3}(?:(?:private|public|internal|protected|const|inline|actual|expect|lateinit)[ \\t]+){0,4}(?:val|var)[ \\t]+(?:<[^>\\n]{0,200}>[ \\t]*)?(?:[\\p{L}\\p{N}_.<>?, ]{1,200}?\\.)?([A-Za-z_]${W}{0,200})[ \\t]*[:=\\n]`, "dgu"), "constant"],
    // ^(?:\w+[ \t]+){0,4}typealias[ \t]+(\w{1,200})
    [rx(`${M}(?:${W}+[ \\t]+){0,4}typealias[ \\t]+(${W}{1,200})`, "dgu"), "type"]]],
  ["scala", [
    // ^[ \t]*(?:(?:private|protected|override|final|implicit|inline)(?:\[\w{0,100}\])?[ \t]+){0,5}def[ \t]+([A-Za-z_]\w{0,200})
    [rx(`${M}[ \\t]*(?:(?:private|protected|override|final|implicit|inline)(?:\\[${W}{0,100}\\])?[ \\t]+){0,5}def[ \\t]+([A-Za-z_]${W}{0,200})`, "dgu"), "function"],
    // ^[ \t]*(?:\w+[ \t]+){0,4}(?:case[ \t]+)?(?:class|object|trait)[ \t]+(\w{1,200})
    [rx(`${M}[ \\t]*(?:${W}+[ \\t]+){0,4}(?:case[ \\t]+)?(?:class|object|trait)[ \\t]+(${W}{1,200})`, "dgu"), "class"]]],
  ["swift", [
    // ^[ \t]*(?:\w+[ \t]+){0,4}typealias[ \t]+(\w{1,200})
    [rx(`${M}[ \\t]*(?:${W}+[ \\t]+){0,4}typealias[ \\t]+(${W}{1,200})`, "dgu"), "type"]]],
  // ^[ \t]*(?:export[ \t]+)?(?:declare[ \t]+)?type[ \t]+([A-Za-z_$][\w$]{0,200})[^=\n]{0,300}=
  ["typescript", [[rx(`${M}[ \\t]*(?:export[ \\t]+)?(?:declare[ \\t]+)?type[ \\t]+(${NAME})[^=\\n]{0,300}=`, "dgu"), "type"]]],
  ["csharp", []],
  ["java", []],
]);

// _INDENT_DECLS: end-terminated and indentation languages (re.M applied per-line with .match)
const INDENT_DECLS = new Map([
  // ^([ \t]*)(?:(class|module)[ \t]+([A-Z][\w:]{0,200})|def[ \t]+((?:self\.)?[A-Za-z_][\w]{0,200}[?!=]?))
  ["ruby", rx(`^([ \\t]*)(?:(class|module)[ \\t]+([A-Z][\\p{L}\\p{N}_:]{0,200})|def[ \\t]+((?:self\\.)?[A-Za-z_]${W}{0,200}[?!=]?))`, "u")],
  // ^([ \t]*)(?:local[ \t]+)?function[ \t]+([A-Za-z_][\w]{0,200}(?:[.:][A-Za-z_]\w{0,200})?)
  ["lua", rx(`^([ \\t]*)(?:local[ \\t]+)?function[ \\t]+([A-Za-z_]${W}{0,200}(?:[.:][A-Za-z_]${W}{0,200})?)`, "u")],
  // ^([ \t]*)(defmodule|...|defguard)[ \t]+([A-Za-z_][\w.!?]{0,200})
  ["elixir", rx(`^([ \\t]*)(defmodule|defprotocol|defimpl|def|defp|defmacro|defmacrop|defguard)[ \\t]+([A-Za-z_][\\p{L}\\p{N}_.!?]{0,200})`, "u")],
  // ^([ \t]*)(?:(?:mutable[ \t]+)?(struct|module|macro|function|abstract[ \t]+type)[ \t]+([A-Za-z_][\w.!]{0,200}))
  ["julia", rx(`^([ \\t]*)(?:(?:mutable[ \\t]+)?(struct|module|macro|function|abstract[ \\t]+type)[ \\t]+([A-Za-z_][\\p{L}\\p{N}_.!]{0,200}))`, "u")],
  // ^([ \t]*)(?:async[ \t]+)?(def|class)[ \t]+([A-Za-z_]\w{0,200})
  ["python", rx(`^([ \\t]*)(?:async[ \\t]+)?(def|class)[ \\t]+([A-Za-z_]${W}{0,200})`, "u")],
]);
// _END_LINE = ^[ \t]*end\b
const END_LINE = rx(`^[ \\t]*end${NA}`, "u");
// re.split(r"[.:]", name, maxsplit=1)
const LUA_SPLIT = /[.:]/u;

// ---- line-oriented symbol regexes ----
const AGC_LABEL = rx(`^([A-Za-z0-9_+\\-*/.&]{1,40})(?:[ \\t]+(\\S{1,40}))?`, "du");
const ASM_LABEL = rx(`^[ \\t]*([A-Za-z_.$][\\p{L}\\p{N}_.$@]{0,200}):(?!=)`, "du");
const ASM_MACRO = rx(`^[ \\t]*(?:\\.macro|%macro)[ \\t]+([A-Za-z_.$][\\p{L}\\p{N}_.$]{0,200})`, "diu");
const MD_ATX = rx("^ {0,3}(#{1,6})[ \\t]+([^\\n]{1,300}?)[ \\t]*#*[ \\t]*$", "du");
const MD_FENCE = rx("^ {0,3}(`{3,}|~{3,})", "du");
const MD_SETEXT = rx("^ {0,3}(=+|-+)[ \\t]*$", "u");
const MAKE_TARGET = rx(`^([A-Za-z0-9_.\\-/%$(){}]{1,200})(?:[ \\t]+[A-Za-z0-9_.\\-/%$(){}]{1,200}){0,20}[ \\t]*::?(?![=])`, "du");
const DOCKER_FROM = rx(`^[ \\t]*FROM[ \\t]+(?:--\\S{1,200}[ \\t]+){0,4}(\\S{1,300})(?:[ \\t]+AS[ \\t]+(\\S{1,200}))?`, "diu");
const TOML_TABLE = rx(`^[ \\t]*\\[\\[?[ \\t]*([^\\]\\n]{1,200}?)[ \\t]*\\]\\]?[ \\t]*(?:#[^\\n]*)?$`, "du");
const YAML_KEY = rx(`^([A-Za-z_"'][\\p{L}\\p{N}_.\\-"' /]{0,100}):(?:[ \\t]|$)`, "du");
const HS_DECL = rx(`^(?:(data|newtype|type|class|instance)[ \\t]+(?:family[ \\t]+|instance[ \\t]+)?(?:\\([^)\\n]{0,200}\\)[ \\t]*=>[ \\t]*)?([A-Z][\\p{L}\\p{N}_']{0,200}(?:[ \\t]+[\\p{L}\\p{N}_'()\\[\\]]{1,100}){0,4})|([a-z_][\\p{L}\\p{N}_']{0,200})[ \\t]*::)`, "du");
const SQL_CREATE = rx(`${NB}create${S}+(?:or${S}+replace${S}+)?(?:(?:temp|temporary|unique|materialized|recursive|global|local)${S}+){0,3}(table|view|function|procedure|index|trigger|type|schema|sequence|extension|domain)${S}+(?:if${S}+not${S}+exists${S}+)?([\\p{L}\\p{N}_."\`\\[\\]]{1,200})`, "dgiu");
const SETEXT_PREV = rx("^ {0,3}(?:[-*>|])", "u");
const LINE_ORIENTED_REGEXES = () =>
  ({ AGC_LABEL, ASM_LABEL, ASM_MACRO, MD_ATX, MD_FENCE, MAKE_TARGET, DOCKER_FROM, TOML_TABLE, YAML_KEY, HS_DECL, SQL_CREATE });

/** Every regex in this module, for the crafted-input audit (test/regex-audit.test.js). */
export const REGEXES = Object.freeze({
  ATTRS, GO_FUNC, GO_TYPE, ARROW, PROP_ARROW, TS_TYPE, FUNC_CANDIDATE, BAD_PRENAME, COLONS, TYPE_NAME,
  TEMPLATE, RUST_IMPL, RUST_MACRO, SWIFT_EXT, DART_EXT, KOTLIN_FUN_KW, LAST_IDENT, R_FUNC, TF_BLOCK, TF_QUOTED,
  OBJC_METHOD, TYPEDEF_NAME, SWIFT_INIT, SHELL_FUNC, TYPEDEF_HEAD, TYPEDEF_WORD, EXTERN_C, END_LINE,
  FKW_FUNCTION: fkwRx("function"), FKW_FUN: fkwRx("fun"), FKW_FN: fkwRx("fn"), FKW_DEF: fkwRx("def"), FKW_FUNC: fkwRx("func"),
  TYPE_JAVA: typeRx(BRACE_LANGS.get("java")[0]),
  TYPE_TS: typeRx(BRACE_LANGS.get("typescript")[0]), INDENT_PYTHON: INDENT_DECLS.get("python"),
  INDENT_RUBY: INDENT_DECLS.get("ruby"), INDENT_LUA: INDENT_DECLS.get("lua"),
  INDENT_ELIXIR: INDENT_DECLS.get("elixir"), INDENT_JULIA: INDENT_DECLS.get("julia"),
  ...Object.fromEntries([...LINE_DECLS].flatMap(([l, a]) => a.map(([r, k], i) => [`LINE_${l}_${k}_${i}`, r]))),
  ...LINE_ORIENTED_REGEXES(),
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

/** symbols._strip_template: blank out C++ `template <...>` prefixes. */
function stripTemplate(h) {
  for (let r = 0; r < 4; r++) {
    TEMPLATE.lastIndex = 0;
    const m = TEMPLATE.exec(h);
    if (!m) break;
    let depth = 1, q = m.index + m[0].length;
    while (q < h.length && depth) {
      const c = h[q];
      depth += c === "<" ? 1 : c === ">" ? -1 : 0;
      q++;
    }
    h = h.slice(0, m.index) + " ".repeat(q - m.index) + h.slice(q);
  }
  return h;
}

const TF_KIND = new Map(Object.entries({ module: "module", variable: "constant", output: "constant" }));

/** symbols._classify: [role, kind, name, offset, parentHint] or null. */
function classify(lang, h, rawH) {
  const [kws, fkw] = BRACE_LANGS.get(lang);
  h = h.replace(ATTRS, (s) => " ".repeat(s.length));
  if (lang === "cpp") h = stripTemplate(h);
  if (lang === "terraform") {
    TF_BLOCK.lastIndex = 0;
    const m = TF_BLOCK.exec(rawH);
    if (!m) return null;
    const names = [...m[2].matchAll(TF_QUOTED)].map(x => x[1]);
    const kind = TF_KIND.get(m[1]) || "section";
    const prefix = ["data", "module", "variable", "output"].includes(m[1]) ? [m[1]] : [];
    const label = [...prefix, ...names].join(".") || m[1];
    return ["symbol", kind, label, rawH.indexOf(m[1]), null];
  }
  if ((lang === "c" || lang === "cpp" || lang === "objective-c") && EXTERN_C.test(pyLstrip(rawH))) {
    return ["transparent", null, null, 0, null];
  }
  if (lang === "objective-c") {
    OBJC_METHOD.lastIndex = 0;
    const m = OBJC_METHOD.exec(h);
    if (m) return ["symbol", "method", m[1], m.indices[1][0], null];
  }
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
  if (lang === "rust") {
    const k = h.lastIndexOf("impl");
    let m = null;
    if (k >= 0) { RUST_IMPL.lastIndex = Math.max(0, k - 1); m = RUST_IMPL.exec(h); }
    if (m) return ["container", null, null, m.index, m[1].split("::").pop()];
    RUST_MACRO.lastIndex = 0;
    m = RUST_MACRO.exec(h);
    if (m) return ["symbol", "macro", m[1], m.indices[1][0], null];
  }
  if (lang === "swift") {
    SWIFT_EXT.lastIndex = 0;
    let m = SWIFT_EXT.exec(h);
    if (m) return ["container", null, null, m.index, m[1].split(".").pop()];
    m = SWIFT_INIT.exec(h);
    if (m && !h.slice(m.index).includes("func") && !h.slice(m.index).includes("="))
      return ["symbol", "function", m[1], m.indices[1][0], null];
  }
  if (lang === "typescript") {
    const m = TS_TYPE.exec(h);
    if (m) return ["symbol", "type", m[1], m.indices[1][0], null];
  }
  if (lang === "dart") {
    DART_EXT.lastIndex = 0;
    const m = DART_EXT.exec(h);
    if (m) return ["container", null, null, m.index, m[1]];
  }
  if (lang === "r") {
    const m = lastMatch(R_FUNC, h);
    return m ? ["symbol", "function", m[1], m.indices[1][0], null] : null;
  }

  // a function keyword closest to the brace wins over a type keyword before it
  let fpos = null;
  if (fkw === "fun") {
    // Kotlin: the name is the last identifier between the last `fun` and the next `(`
    const fm = lastMatch(KOTLIN_FUN_KW, h);
    if (fm) {
      const fend = fm.index + fm[0].length;
      const piece = h.slice(fend, fend + 300);
      const cands = [piece.indexOf("("), piece.indexOf("=")].filter(i => i >= 0);
      const cut = cands.length ? Math.min(...cands) : -1;
      if (cut >= 0 && piece[cut] === "(") {
        LAST_IDENT.lastIndex = 0;
        const lm = LAST_IDENT.exec(piece.slice(0, cut));
        if (lm) fpos = [lm[1], fend + lm.indices[1][0]];
      }
    }
  } else if (fkw) {
    for (const m of h.matchAll(fkwRx(fkw)))
      fpos = m[1] !== "(" ? [pyStrip(m[1].replace(/^&+/, "")), m.indices[1][0]] : null;
  }
  let tm = kws.length ? typeMatch(h, kws) : null;
  if (lang === "javascript" || lang === "typescript") {
    let am = lastMatch(ARROW, h);
    if (!am) am = lastMatch(PROP_ARROW, h);
    const hr = pyRstrip(h);
    if (am && (hr.endsWith("=>") || hr.endsWith(")")) && (!tm || am.index > tm[2])) {
      if (!CONTROL.has(am[1])) return ["symbol", "function", am[1], am.indices[1][0], null];
    }
  }
  if (fpos && (!tm || fpos[1] > tm[2])) return ["symbol", "function", fpos[0], fpos[1], null];
  if (tm && (lang === "c" || lang === "cpp" || lang === "objective-c") && tm[1]) {
    const fm2 = funcMatch(h);          // `struct foo *make_foo(void) {` is a function
    if (fm2 && fm2[1] > tm[2]) tm = null;
  }
  if (tm) {
    const [kind, name, off] = tm;
    if (name === null) return ["transparent", null, null, off, null];
    if (kind === "module") return ["container", "module", name, off, null];
    return ["container", kind, name.split("::").pop().split(".").pop(), off, null];
  }
  if (["go", "shell", "powershell", "rust", "kotlin", "swift", "scala"].includes(lang)) {
    if (lang === "shell") {
      SHELL_FUNC.lastIndex = 0;
      const m = SHELL_FUNC.exec(h);
      if (m) return ["symbol", "function", m[1], m.indices[1][0], null];
    }
    return null;
  }
  const fm2 = funcMatch(h);
  if (fm2) {
    const [name, off] = fm2;
    const parts = name.split(COLONS);
    if (parts.length > 1) return ["symbol", "method", parts[parts.length - 1], off + name.lastIndexOf(parts[parts.length - 1]), parts[parts.length - 2]];
    return ["symbol", "function", name, off, null];
  }
  return null;
}
/** Python's str.lstrip() (no args). */
function pyLstrip(s) {
  let b = 0;
  while (b < s.length && isPySpace(s[b])) b++;
  return s.slice(b);
}

const CEL = new Set(["c", "cpp", "objective-c"]);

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
    const h = masked.slice(start, op), rawH = text.slice(start, op);
    let c = null;
    try { c = classify(lang, h, rawH); } catch { c = null; }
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
    const sym = { name, kind, line, end_line: Math.max(end, line), parent: par, exact: false };
    syms.push(sym);
    if (CEL.has(lang) && (kind === "struct" || kind === "enum") && close !== null) {
      TYPEDEF_NAME.lastIndex = close + 1;
      const tm = TYPEDEF_NAME.exec(masked);
      if (tm && tm.index === close + 1 && TYPEDEF_WORD.test(h) && tm[1] !== name) sym.name = tm[1];
    }
  }
  // anonymous `typedef struct { ... } Name;`
  if (CEL.has(lang)) {
    for (let i = 0; i < blocks.length; i++) {
      const [op, close, boundary] = blocks[i];
      if (close === null || parent[i] >= 0) continue;
      const h = masked.slice(Math.max(boundary + 1, cpBack(masked, op, HEADER_CHARS)), op);
      if (TYPEDEF_HEAD.test(h)) {
        TYPEDEF_NAME.lastIndex = close + 1;
        const tm = TYPEDEF_NAME.exec(masked);
        if (tm && tm.index === close + 1) {
          const kind = h.includes("enum") ? "enum" : "struct";
          syms.push({ name: tm[1], kind, line: lines.lineOf(op), end_line: lines.lineOf(close), parent: null, exact: false });
        }
      }
    }
  }
  return syms;
}

/** symbols._paren_end: position of the `)` closing the first `(` on the line, or pos. */
function parenEnd(masked, pos, limit = 20000) {
  const eol = masked.indexOf("\n", pos);
  const op = masked.indexOf("(", pos);
  if (op < 0 || (eol >= 0 && op >= eol)) return pos;
  let depth = 0, q = op;
  const end = Math.min(masked.length, op + limit);
  while (q < end) {
    const c = masked[q];
    if (c === "(") depth++;
    else if (c === ")") { depth--; if (depth === 0) return q; }
    q++;
  }
  return pos;
}

/** symbols.line_decls: single-statement declarations not already found as brace blocks. */
export function lineDecls(lang, masked, lines, taken) {
  const out = [];
  for (const [re, kind] of LINE_DECLS.get(lang) || []) {
    re.lastIndex = 0;
    for (const m of masked.matchAll(re)) {
      const line = lines.lineOf(m.indices[1][0]);
      const key = m[1] + "\0" + line;   // Python: (name, line)
      if (taken.has(key)) continue;
      let end = line;
      if (kind === "macro") {   // continuation lines
        let ls = lines.startOf(line);
        for (;;) {
          const e = masked.indexOf("\n", ls);
          if (e < 0 || !pyRstrip(masked.slice(ls, e)).endsWith("\\")) break;
          end++;
          ls = e + 1;
        }
      }
      if (lang === "kotlin" || lang === "scala") {
        end = lines.lineOf(parenEnd(masked, m.indices[1][1]));   // _paren_end(masked, m.end(1))
      }
      out.push({ name: m[1], kind, line, end_line: Math.max(end, line), parent: null, exact: false });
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

const _indent = (s) => (s ? expandLen(s) : 0);

/** symbols.indent_symbols: end-terminated and indentation languages (ruby, lua, elixir, julia, python). */
export function indentSymbols(lang, text) {
  const re = INDENT_DECLS.get(lang);
  const rows = splitLines(text);
  const found = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (cpLen(row) > 2000) continue;
    re.lastIndex = 0;
    const m = re.exec(row);
    if (!m || m.index !== 0) continue;
    const ind = _indent(m[1]);
    let kind, name;
    if (lang === "ruby") {
      kind = m[2] === "class" ? "class" : m[2] === "module" ? "module" : "function";
      name = m[3] || m[4];
    } else if (lang === "lua") {
      kind = "function"; name = m[2];
    } else if (lang === "elixir") {
      kind = ["defmodule", "defprotocol", "defimpl"].includes(m[2]) ? "module"
        : m[2].startsWith("defmacro") ? "macro" : "function";
      name = m[3];
    } else if (lang === "julia") {
      const k = m[2].split(SP_RE)[0];
      kind = { struct: "struct", module: "module", macro: "macro", abstract: "type" }[k] || "function";
      name = m[3];
    } else {
      kind = m[2] === "class" ? "class" : "function"; name = m[3];
    }
    let lastCode = i;
    for (let j = i + 1; j < rows.length; j++) {
      const r = rows[j];
      if (!pyStrip(r)) continue;
      let k = 0;
      while (k < r.length && isPySpace(r[k])) k++;
      if (_indent(r.slice(0, k)) <= ind) {
        if (lang !== "python" && END_LINE.test(r)) lastCode = j;
        break;
      }
      lastCode = j;
    }
    found.push([name, kind, i + 1, lastCode + 1, ind]);
  }
  // parents: the nearest enclosing class/module by line range
  const syms = [], stack = [];
  for (let [name, kind, line, end, ind] of found) {
    while (stack.length && (stack[stack.length - 1][3] < line || stack[stack.length - 1][4] >= ind)) stack.pop();
    let par = stack.length ? stack[stack.length - 1][0] : null;
    if (lang === "lua" && (name.includes(".") || name.includes(":"))) {
      const parts = name.split(LUA_SPLIT);
      par = parts[0];
      name = name.slice(parts[0].length + 1);
    }
    if (par && kind === "function") kind = "method";
    const top = stack.length ? stack[stack.length - 1][1] : null;
    if (!stack.length || top === "class" || top === "module" || top === "struct")
      syms.push({ name, kind, line, end_line: end, parent: par, exact: false });
    if (kind === "class" || kind === "module" || kind === "struct") stack.push([name, kind, line, end, ind]);
    else if (kind === "function" || kind === "method" || kind === "macro") stack.push([name, kind, line, end, ind]);
  }
  return syms;
}

/** symbols._close_ranges: end_line = next symbol's line - 1 (or last line), minus trailing blanks. */
function closeRanges(syms, rows, total) {
  syms.sort((a, b) => a.line - b.line);
  for (let k = 0; k < syms.length; k++) {
    const s = syms[k];
    const nxt = k + 1 < syms.length ? syms[k + 1].line - 1 : total;
    let e = Math.max(nxt, s.line);
    while (e > s.line && e - 1 < rows.length && !pyStrip(rows[e - 1])) e--;
    s.end_line = e;
  }
  return syms;
}

const AGC_CONST = new Set(["=", "EQUALS", "ERASE", "=MINUS", "=ECADR", "OCT", "DEC", "2DEC", "2OCT", "ADRES", "ECADR", "GENADR"]);

/** symbols.agc_symbols. */
export function agcSymbols(text) {
  const rows = splitLines(text);
  const syms = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row || " \t#$".includes(row[0]) || cpLen(row) > 400) continue;
    AGC_LABEL.lastIndex = 0;
    const m = AGC_LABEL.exec(row);
    if (!m) continue;
    const op = (m[2] || "").toUpperCase();
    const kind = AGC_CONST.has(op) ? "constant" : "label";
    syms.push({ name: m[1], kind, line: i + 1, end_line: i + 1, parent: null, exact: false });
  }
  return closeRanges(syms, rows, rows.length);
}

/** symbols.asm_symbols. */
export function asmSymbols(text) {
  const rows = splitLines(text);
  const syms = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (cpLen(row) > 1000) continue;
    ASM_MACRO.lastIndex = 0;
    let m = ASM_MACRO.exec(row);
    if (m) { syms.push({ name: m[1], kind: "macro", line: i + 1, end_line: i + 1, parent: null, exact: false }); continue; }
    ASM_LABEL.lastIndex = 0;
    m = ASM_LABEL.exec(row);
    if (m && !m[1].startsWith(".L") && !m[1].startsWith("L$") && !(m[1][0] >= "0" && m[1][0] <= "9"))
      syms.push({ name: m[1], kind: "label", line: i + 1, end_line: i + 1, parent: null, exact: false });
  }
  return closeRanges(syms, rows, rows.length);
}

/** symbols.markdown_symbols. */
export function markdownSymbols(text) {
  const rows = splitLines(text);
  const heads = [];
  let fence = null;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (cpLen(row) > 1000) continue;
    MD_FENCE.lastIndex = 0;
    const f = MD_FENCE.exec(row);
    if (f) { if (fence === null) fence = f[1][0]; else if (f[1][0] === fence) fence = null; continue; }
    if (fence) continue;
    MD_ATX.lastIndex = 0;
    const m = MD_ATX.exec(row);
    let level = null, title, hline = i;
    if (m) { level = m[1].length; title = m[2]; }
    else if (i > 0 && pyStrip(rows[i - 1]) && MD_SETEXT.test(row) && !MD_ATX.test(rows[i - 1]) && !SETEXT_PREV.test(pyLstrip(rows[i - 1]))) {
      level = row.includes("=") ? 1 : 2;
      title = cpSliceLocal(pyStrip(rows[i - 1]), 300);
      hline = i - 1;
    }
    if (level) heads.push([level, title, hline + 1]);
  }
  const syms = [], stack = [];
  for (const [level, title, line] of heads) {
    while (stack.length && stack[stack.length - 1][0] >= level) {
      const s = stack.pop()[1];
      s.end_line = line - 1;
    }
    const s = { name: title, kind: "section", line, end_line: rows.length, parent: null, exact: false };
    syms.push(s);
    stack.push([level, s]);
  }
  for (const s of syms) {
    let end = Math.max(s.end_line, s.line);
    while (end > s.line && !pyStrip(rows[end - 1])) end--;
    s.end_line = end;
  }
  return syms;
}
const cpSliceLocal = (s, n) => { let i = 0, c = 0; while (i < s.length && c < n) { const cp = s.codePointAt(i); i += cp > 0xffff ? 2 : 1; c++; } return s.slice(0, i); };

/** symbols.make_symbols. */
export function makeSymbols(text) {
  const rows = splitLines(text);
  const syms = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row || " \t#".includes(row[0]) || cpLen(row) > 1000) continue;
    MAKE_TARGET.lastIndex = 0;
    const m = MAKE_TARGET.exec(row);
    if (m && !m[1].startsWith(".") && !row.slice(0, m.index + m[0].length).includes("="))
      syms.push({ name: m[1], kind: "label", line: i + 1, end_line: i + 1, parent: null, exact: false });
  }
  syms.sort((a, b) => a.line - b.line);
  for (const s of syms) {
    let e = s.line;
    for (let j = s.line; j < rows.length; j++) {
      const r = rows[j];
      if (r.startsWith("\t") || (pyStrip(r) === "" && j + 1 < rows.length && rows[j + 1].startsWith("\t"))) e = j + 1;
      else break;
    }
    s.end_line = e;
  }
  return syms;
}

/** symbols.dockerfile_symbols. */
export function dockerfileSymbols(text) {
  const rows = splitLines(text);
  const syms = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    DOCKER_FROM.lastIndex = 0;
    const m = cpLen(row) < 2000 ? DOCKER_FROM.exec(row) : null;
    if (m) syms.push({ name: m[2] || m[1], kind: "section", line: i + 1, end_line: i + 1, parent: null, exact: false });
  }
  return closeRanges(syms, rows, rows.length);
}

/** symbols.toml_symbols. */
export function tomlSymbols(text) {
  const rows = splitLines(text);
  const syms = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    TOML_TABLE.lastIndex = 0;
    const m = cpLen(row) < 1000 ? TOML_TABLE.exec(row) : null;
    if (m) syms.push({ name: m[1], kind: "section", line: i + 1, end_line: i + 1, parent: null, exact: false });
  }
  return closeRanges(syms, rows, rows.length);
}

/** symbols.yaml_symbols. */
export function yamlSymbols(text) {
  const rows = splitLines(text);
  const syms = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    YAML_KEY.lastIndex = 0;
    const m = cpLen(row) < 1000 ? YAML_KEY.exec(row) : null;
    if (m) syms.push({ name: m[1].replace(/^["']+|["']+$/g, ""), kind: "section", line: i + 1, end_line: i + 1, parent: null, exact: false });
    // Python appends None then pops it (a document break) — a net no-op; replicated as nothing.
  }
  return closeRanges(syms, rows, rows.length);
}

const HS_KIND = { data: "type", newtype: "type", type: "type", class: "class", instance: "type" };

/** symbols.haskell_symbols. */
export function haskellSymbols(text) {
  const rows = splitLines(text);
  const syms = [], seen = new Set();
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    HS_DECL.lastIndex = 0;
    const m = cpLen(row) < 1000 ? HS_DECL.exec(row) : null;
    if (!m) continue;
    let kind, name;
    if (m[1]) {
      kind = HS_KIND[m[1]];
      name = m[1] !== "instance" ? m[2].split(SP_RE)[0] : pyStrip(m[2]);
      name = cpSliceLocal(name, 200);
    } else {
      kind = "function"; name = m[3];
      if (seen.has(name)) continue;
    }
    seen.add(name);
    syms.push({ name, kind, line: i + 1, end_line: i + 1, parent: null, exact: false });
  }
  return closeRanges(syms, rows, rows.length);
}

const SQL_KINDS = { table: "type", view: "type", type: "type", domain: "type", function: "function",
  procedure: "function", trigger: "function", schema: "module", index: "section", sequence: "section", extension: "section" };

/** symbols.sql_symbols. */
export function sqlSymbols(text, masked, lines) {
  const syms = [];
  SQL_CREATE.lastIndex = 0;
  for (const m of masked.matchAll(SQL_CREATE)) {
    const line = lines.lineOf(m.index);
    const semi = masked.indexOf(";", m.index + m[0].length);
    const end = semi >= 0 ? lines.lineOf(semi) : line;
    const name = text.slice(m.indices[2][0], m.indices[2][1]).replace(/^["`[\]]+|["`[\]]+$/g, "");
    syms.push({ name, kind: SQL_KINDS[m[1].toLowerCase()], line, end_line: Math.max(end, line), parent: null, exact: false });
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

// __init__._OBJC_CLASS = ^@(interface|implementation|protocol)[ \t]+(\w{1,200})  re.M
const OBJC_CLASS = rx(`${M}@(interface|implementation|protocol)[ \\t]+(${W}{1,200})`, "dgu");

/** __init__._objc_classes: @interface/@implementation/@protocol blocks become classes. */
function objcClasses(text, syms) {
  const lines = new Lines(text);
  const blocks = [];
  OBJC_CLASS.lastIndex = 0;
  for (const m of text.matchAll(OBJC_CLASS)) {
    const end = text.indexOf("\n@end", m.index + m[0].length);
    const startLine = lines.lineOf(m.index);
    const endLine = end >= 0 ? lines.lineOf(end + 1) : startLine;
    const kind = m[1] === "protocol" ? "interface" : "class";
    blocks.push({ name: m[2], kind, line: startLine, end_line: endLine, parent: null, exact: false });
  }
  for (const s of syms) {
    if ((s.kind === "method" || s.kind === "function") && s.parent === null) {
      for (const b of blocks) {
        if (b.line < s.line && s.line <= b.end_line) { s.parent = b.name; s.kind = "method"; break; }
      }
    }
  }
  return syms.concat(blocks);
}

const BRACE_SYMBOL_LANGS = new Set([...BRACE_LANGS.keys(), "c", "cpp"]);
const END_LANGS = new Set(["ruby", "lua", "elixir", "julia"]);

/** The languages whose symbols this port produces (tier 4: all). */
export const SYMBOL_LANGS = new Set([
  ...BRACE_LANGS.keys(), "python", "ruby", "lua", "elixir", "julia", "haskell", "sql", "starlark",
  "agc-assembly", "assembly", "markdown", "makefile", "dockerfile", "toml", "yaml",
]);

/** langs.extract, symbols only: never throws; a parser that fails leaves the file with none. */
export function extractSymbols(lang, text) {
  let syms = [];
  try {
    if (lang === "python") { syms = pythonFacts(text).symbols; return cap(syms || []); }
    if (lang === "agc-assembly") return cap(agcSymbols(text));
    if (lang === "assembly") return cap(asmSymbols(text));
    if (lang === "markdown") return cap(markdownSymbols(text));
    if (lang === "makefile") return cap(makeSymbols(text));
    if (lang === "dockerfile") return cap(dockerfileSymbols(text));
    if (lang === "toml") return cap(tomlSymbols(text));
    if (lang === "yaml") return cap(yamlSymbols(text));
    if (!PROFILES.has(lang)) return cap([]);
    const masked = mask(text, PROFILES.get(lang));
    const lines = new Lines(text);
    if (BRACE_SYMBOL_LANGS.has(lang)) {
      const blang = lang === "c" ? "cpp" : lang;
      syms = braceSymbols(blang, text, masked, lines);
      const taken = new Set(syms.map(s => s.name + "\0" + s.line));   // {(name, line)}
      syms = syms.concat(lineDecls(blang, masked, lines, taken));
      if (lang === "objective-c") syms = objcClasses(text, syms);
    } else if (END_LANGS.has(lang)) {
      syms = indentSymbols(lang, text);
    } else if (lang === "haskell") {
      syms = haskellSymbols(text);
    } else if (lang === "sql") {
      syms = sqlSymbols(text, masked, lines);
    } else if (lang === "starlark") {
      syms = indentSymbols("python", text);
    }
  } catch {
    syms = [];
  }
  return cap(syms || []);
}
