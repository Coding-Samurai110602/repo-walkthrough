// Port of walkthrough/langs/__init__.py detect() and detect_shebang(). Tables come from
// tables.js, generated from the Python module.
import { LANGUAGES, NAMED, SHEBANGS, DOC, CONFIG, DATA, TEMPLATE_SUFFIXES } from "./tables.js";
import { cpSlice } from "./text.js";

const DOC_SET = new Set(DOC), CONFIG_SET = new Set(CONFIG), DATA_SET = new Set(DATA);
const PLAIN_STEMS = new Set(["license", "licence", "copying", "readme", "changelog", "authors", "notice", "contributing"]);
// Python: re.match(r"^(?:license|licence|copying)[-_]|^[\w-]{0,20}[-_](?:license|licence)$", low).
// \w is Unicode in Python, so [\p{L}\p{N}_] here. Python's "$" also matches before a final "\n"
// (zip and git names can end in one), hence "\n?$".
const PLAIN_RE = /^(?:license|licence|copying)[-_]|^[\p{L}\p{N}_-]{0,20}[-_](?:license|licence)\n?$/u;

/** detect(rel_path) -> [language, kind]. Unknown text extensions are ["text", "code"]. */
export function detect(relPath) {
  const name = relPath.slice(relPath.lastIndexOf("/") + 1);
  const low = name.toLowerCase();
  for (const suf of TEMPLATE_SUFFIXES) {
    const inner = name.slice(0, name.length - suf.length);
    if (low.endsWith(suf) && inner && (Object.hasOwn(NAMED, inner.toLowerCase()) || inner.includes("."))) return detect(inner);
  }
  let lang;
  if (Object.hasOwn(NAMED, low)) lang = NAMED[low];
  else if (low.startsWith("dockerfile") || low.startsWith("containerfile") || low.endsWith(".dockerfile")) lang = "dockerfile";
  else if (low.startsWith("makefile")) lang = "makefile";
  else {
    const dot = name.lastIndexOf(".");
    const ext = dot > 0 ? name.slice(dot) : "";
    if (ext === ".S") lang = "assembly";
    else if (Object.hasOwn(LANGUAGES, ext.toLowerCase())) lang = LANGUAGES[ext.toLowerCase()];
    else if (dot === 0 || (dot < 0 && low.startsWith("."))) lang = "config";
    else if (PLAIN_STEMS.has(low.split(".")[0]) || PLAIN_RE.test(low)) lang = "plaintext";
    else lang = "text";
  }
  let kind;
  if (lang === "notebook") kind = "notebook";
  else if (DOC_SET.has(lang)) kind = "doc";
  else if (CONFIG_SET.has(lang)) kind = "config";
  else if (DATA_SET.has(lang)) kind = "data";
  else kind = "code";
  return [lang, kind];
}

// Python: re.compile(r"#![ \t]*(?:/usr)?(?:/local)?/bin/(?:env[ \t]+(?:-\S{1,40}[ \t]+){0,5})?([\w.+-]{1,40})").match
// Python's \s is JS's \s minus U+FEFF plus \x1c-\x1f and \x85, so Python's \S is written out here;
// \w is Unicode. Anchored at the start (.match).
const PY_NONSPACE = "(?:[^\\s\\x1c-\\x1f\\x85]|\\uFEFF)";
const SHEBANG_RE = new RegExp(
  `^#![ \\t]*(?:/usr)?(?:/local)?/bin/(?:env[ \\t]+(?:-${PY_NONSPACE}{1,40}[ \\t]+){0,5})?([\\p{L}\\p{N}_.+-]{1,40})`, "u");

/** detect_shebang(first_line): the language a "#!" line names, or null. */
export function detectShebang(firstLine) {
  const m = SHEBANG_RE.exec(cpSlice(firstLine, 200));   // first_line[:200], in code points
  if (!m) return null;
  const name = m[1];
  const get = (k) => (Object.hasOwn(SHEBANGS, k) ? SHEBANGS[k] : null);
  return get(name) || get(name.replace(/[\p{Nd}.]+$/u, "")) || null;
}

/** Every regex in this module, for the crafted-input audit (test/regex-audit.test.js). */
export const REGEXES = Object.freeze({ PLAIN_RE, SHEBANG_RE });
