// Syntax highlighting for the code panel: VS Code's Dark+ colours, from Shiki (shiki 4.6.0, pinned in
// web/package.json, bundled by Vite: no CDN). Everything is loaded lazily: the Shiki core, the
// Oniguruma regex engine (wasm) and the Dark+ theme on the first code panel, then one grammar per language
// as files need it. A language we don't map, a grammar that fails to load (offline, say) or a slow
// file simply stays plain text.
//
// No HTML at all: we use Shiki's token API, never codeToHtml. codeToTokensBase returns
// ThemedToken[][] (one array per line; each token has `content`, `color`, `fontStyle`), and code.js
// turns each token into a <span> with textContent and style.color. Repo text never passes through
// an HTML parser.
//
// Engine: Oniguruma (WebAssembly), the regex engine VS Code itself runs these grammars on. We tried
// Shiki's JavaScript RegExp engine first: on cobra's command.go (Go, a long struct with comments) one
// of its translated patterns backtracked for minutes and froze the page; Oniguruma tokenises the same
// 2,073 lines in about 0.1 s. The wasm comes from shiki/wasm (inlined in its own lazy chunk), so there
// is no CDN and nothing to configure.
//
// API checked in node_modules at the pinned version (4.6.0):
//   shiki/core           -> createHighlighterCore({ themes, langs, engine })   (@shikijs/core/dist/index.d.mts)
//   shiki/engine/oniguruma -> createOnigurumaEngine(LoadWasmOptions)           (@shikijs/engine-oniguruma/dist/index.d.mts)
//   shiki/wasm           -> the Oniguruma wasm, inlined (re-exports @shikijs/engine-oniguruma/wasm-inlined)
//   highlighter.loadLanguage(lang), getLoadedLanguages(),
//   highlighter.codeToTokensBase(code, { lang, theme, tokenizeMaxLineLength, tokenizeTimeLimit }) -> ThemedToken[][]
//                                                                          (@shikijs/types/dist/index.d.mts, ShikiPrimitive / HighlighterGeneric)
//   ThemedToken { content, offset, color?, fontStyle? }; FontStyle bits Italic 1, Bold 2, Underline 4
//                                                                          (@shikijs/types, @shikijs/vscode-textmate)
//   Grammars: shiki/langs/<id>.mjs (re-exports @shikijs/langs/<id>); theme: shiki/themes/dark-plus.mjs.
// Docs: https://shiki.style/guide/install#fine-grained-bundle , https://shiki.style/guide/regex-engines#oniguruma-engine
import { ensureContrast } from "./colour.js";

// One loader per Shiki grammar. Static import() calls, so Vite makes one lazy chunk per grammar; the
// key is chosen from the scanner's language name below, never from repo text.
const LOADERS = {
  go: () => import("shiki/langs/go.mjs"),
  python: () => import("shiki/langs/python.mjs"),
  javascript: () => import("shiki/langs/javascript.mjs"),
  jsx: () => import("shiki/langs/jsx.mjs"),
  typescript: () => import("shiki/langs/typescript.mjs"),
  tsx: () => import("shiki/langs/tsx.mjs"),
  java: () => import("shiki/langs/java.mjs"),
  c: () => import("shiki/langs/c.mjs"),
  cpp: () => import("shiki/langs/cpp.mjs"),
  csharp: () => import("shiki/langs/csharp.mjs"),
  rust: () => import("shiki/langs/rust.mjs"),
  ruby: () => import("shiki/langs/ruby.mjs"),
  php: () => import("shiki/langs/php.mjs"),
  kotlin: () => import("shiki/langs/kotlin.mjs"),
  swift: () => import("shiki/langs/swift.mjs"),
  scala: () => import("shiki/langs/scala.mjs"),
  shellscript: () => import("shiki/langs/shellscript.mjs"),
  powershell: () => import("shiki/langs/powershell.mjs"),
  sql: () => import("shiki/langs/sql.mjs"),
  yaml: () => import("shiki/langs/yaml.mjs"),
  toml: () => import("shiki/langs/toml.mjs"),
  json: () => import("shiki/langs/json.mjs"),
  html: () => import("shiki/langs/html.mjs"),
  css: () => import("shiki/langs/css.mjs"),
  scss: () => import("shiki/langs/scss.mjs"),
  less: () => import("shiki/langs/less.mjs"),
  sass: () => import("shiki/langs/sass.mjs"),
  xml: () => import("shiki/langs/xml.mjs"),
  markdown: () => import("shiki/langs/markdown.mjs"),
  docker: () => import("shiki/langs/docker.mjs"),
  make: () => import("shiki/langs/make.mjs"),
  haskell: () => import("shiki/langs/haskell.mjs"),
  lua: () => import("shiki/langs/lua.mjs"),
  perl: () => import("shiki/langs/perl.mjs"),
  r: () => import("shiki/langs/r.mjs"),
  dart: () => import("shiki/langs/dart.mjs"),
  elixir: () => import("shiki/langs/elixir.mjs"),
  erlang: () => import("shiki/langs/erlang.mjs"),
  clojure: () => import("shiki/langs/clojure.mjs"),
  julia: () => import("shiki/langs/julia.mjs"),
  groovy: () => import("shiki/langs/groovy.mjs"),
  graphql: () => import("shiki/langs/graphql.mjs"),
  terraform: () => import("shiki/langs/terraform.mjs"),
  proto: () => import("shiki/langs/proto.mjs"),
  ini: () => import("shiki/langs/ini.mjs"),
  "objective-c": () => import("shiki/langs/objective-c.mjs"),
  vue: () => import("shiki/langs/vue.mjs"),
  svelte: () => import("shiki/langs/svelte.mjs"),
  latex: () => import("shiki/langs/latex.mjs"),
  cmake: () => import("shiki/langs/cmake.mjs"),
  dotenv: () => import("shiki/langs/dotenv.mjs"),
  asm: () => import("shiki/langs/asm.mjs"),
};

// The scanner's language names (web/src/scanner/tables.js) that differ from Shiki's grammar ids.
const RENAME = { shell: "shellscript", dockerfile: "docker", makefile: "make", protobuf: "proto", properties: "ini",
                 starlark: "python", svg: "xml", jsonl: "json", assembly: "asm", "agc-assembly": "asm" };

/** The Shiki grammar for a file, from the scanner's language and (for JSX/TSX and CSS dialects) the
 *  file's extension. null when we have no grammar: the code stays plain. */
export function shikiLang(language, path = "") {
  if (typeof language !== "string" || !language) return null;
  const ext = String(path).toLowerCase().replace(/^.*\.(?=[^./]+$)/, ".");
  let id = RENAME[language] || language;
  if (id === "typescript" && ext === ".tsx") id = "tsx";
  else if (id === "javascript" && ext === ".jsx") id = "jsx";
  else if (id === "css" && [".scss", ".less", ".sass"].includes(ext)) id = ext.slice(1);
  return Object.hasOwn(LOADERS, id) ? id : null;
}

// ---------- tokens to spans (pure) ----------
const FONT_ITALIC = 1, FONT_BOLD = 2;
/** One line of Shiki tokens as span descriptors: { text, color, italic, bold }. Colours are kept only
 *  if they are plain hex, and lifted where needed so every token reaches 4.5:1 on every background the
 *  panel uses (the code background and the cited-line tint). Adjacent tokens of one style merge. */
export function lineSpans(tokens, backgrounds, fallback = "#D4D4D4") {
  const out = [];
  for (const t of Array.isArray(tokens) ? tokens : []) {
    if (!t || typeof t.content !== "string" || !t.content) continue;
    const color = safeColour(typeof t.color === "string" ? t.color : fallback, backgrounds) || safeColour(fallback, backgrounds);
    const fs = typeof t.fontStyle === "number" && t.fontStyle > 0 ? t.fontStyle : 0;
    const span = { text: t.content, color, italic: !!(fs & FONT_ITALIC), bold: !!(fs & FONT_BOLD) };
    const prev = out[out.length - 1];
    if (prev && prev.color === span.color && prev.italic === span.italic && prev.bold === span.bold) prev.text += span.text;
    else out.push(span);
  }
  return out;
}
const liftCache = new Map();
function safeColour(c, backgrounds) {
  const key = c + "|" + backgrounds.join(",");
  if (liftCache.has(key)) return liftCache.get(key);
  let out = /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(c) || /^#[0-9a-f]{3}$/i.test(c) ? c : null;
  for (const bg of backgrounds) if (out) out = ensureContrast(out, bg, 4.5);
  // a second pass: lifting for one background can't drop below 4.5 on a darker one, but check anyway
  for (const bg of backgrounds) if (out) out = ensureContrast(out, bg, 4.5);
  liftCache.set(key, out);
  return out;
}

// ---------- the highlighter (lazy) ----------
let core = null;
function highlighter() {
  if (!core) {
    core = Promise.all([import("shiki/core"), import("shiki/engine/oniguruma"), import("shiki/themes/dark-plus.mjs")])
      .then(([c, e, theme]) => c.createHighlighterCore({
        themes: [theme.default], langs: [],
        engine: e.createOnigurumaEngine(import("shiki/wasm")),
        warnings: false,
      }));
    core.catch(() => { core = null; });          // offline on first use: try again next time
  }
  return core;
}
const langLoads = new Map();
function ensureLang(hl, id) {
  if (hl.getLoadedLanguages().includes(id)) return Promise.resolve();
  if (!langLoads.has(id)) {
    const p = LOADERS[id]().then(m => hl.loadLanguage(m.default));
    p.catch(() => langLoads.delete(id));
    langLoads.set(id, p);
  }
  return langLoads.get(id);
}

export const THEME = "dark-plus";
export const MAX_CHARS = 400_000;          // bigger files stay plain: highlighting them would stall the page
/** Highlight lines [from, to] (1-based) of a file. Tokenises from line 1 (or 400 lines before `from`
 *  in a long file) so block comments and strings that open earlier are coloured right.
 *  Resolves to { first, lines: [span descriptors per line] } or null (no grammar, failed, too big). */
export async function highlightLines(lines, { language, path, from, to, backgrounds, maxChars = MAX_CHARS }) {
  const id = shikiLang(language, path);
  if (!id || !Array.isArray(lines) || !lines.length) return null;
  const start = Math.max(1, from - 400), end = Math.min(lines.length, to);
  const text = lines.slice(start - 1, end).join("\n");
  if (text.length > Math.min(MAX_CHARS, maxChars)) return null;
  try {
    const hl = await highlighter();
    await ensureLang(hl, id);
    const toks = hl.codeToTokensBase(text, { lang: id, theme: THEME, tokenizeMaxLineLength: 2000, tokenizeTimeLimit: 200 });
    const out = [];
    for (let i = from; i <= end; i++) out.push(lineSpans(toks[i - start], backgrounds));
    return { first: from, lines: out };
  } catch (err) {
    console.warn("syntax highlighting unavailable for", id, err);
    return null;
  }
}

/** Load the highlighter and the grammars for these files without tokenising anything, so the service
 *  worker caches their chunks while online and the offline copy is coloured too. Failures are ignored. */
export function warmHighlighting(files) {
  const ids = new Set(files.map(f => shikiLang(f.language, f.path)).filter(Boolean));
  if (!ids.size) return Promise.resolve();
  return highlighter().then(hl => Promise.all([...ids].map(id => ensureLang(hl, id).catch(() => {})))).catch(() => {});
}
