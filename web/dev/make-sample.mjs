// Rebuilds the committed dev sample (web/public/dev-data/sample-v2*.json) from a scanner fixture.
// Dev only; never shipped (public/dev-data is dropped from the production build by vite.config.js).
//
// The sample is a structure-complete walkthrough with placeholder notes, so the dev page, the fakes
// and Ashish's retrieval tests have a real multi-module walkthrough to run against without a model.
// It is derived from the gin fixture map (gin-gonic/gin, MIT) so every file, symbol and line
// reference is real: walkthroughFromMap() builds the structure from the map, and this script only
// fills the empty note text with placeholders. Rebuild after the gin fixture changes:
//   node web/dev/make-sample.mjs
import { readFileSync, writeFileSync, readdirSync, rmSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { walkthroughFromMap } from "../src/fakes/walkthrough-data.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const WEB = join(HERE, "..");
// gin (gin-gonic/gin, MIT): a real multi-module Go repo. Chosen over cobra because the retrieval
// tests need a sample with a genuine module graph (>= 10 cross-module edges and multi-hop chains),
// which cobra's four modules don't have. Any permissively licensed fixture map would work here.
const FIXTURE = "gin";
const OUT = join(WEB, "public", "dev-data");

const meta = JSON.parse(readFileSync(join(WEB, "scanner-fixtures", `${FIXTURE}.meta.json`), "utf8"));
const map = JSON.parse(gunzipSync(readFileSync(join(WEB, "scanner-fixtures", `${FIXTURE}.map.json.gz`))).toString("utf8"));

// Placeholder note text (the "sample run with no model" voice). "placeholder"/"sample" are searchable.
const PLAIN = "Placeholder: a sample run with no model wrote this note.";
const FITS = "Placeholder: how it fits is not written in this sample.";
const TECH = "Placeholder technical note.";
const SUMMARY = "Placeholder summary from a sample run.";
const STOP_TITLE = "Placeholder stop title";
const STOP_EXPL = "Placeholder: this stop has no real explanation in the sample.";

const data = walkthroughFromMap(map, { source: meta.source, commit: meta.commit, id: "sample" });
const index = structuredClone(data.index);

// --- parts: load each, add placeholder text, rename to sample-v2.part-NNN.json ----------------
const partName = (i) => `sample-v2.part-${String(i + 1).padStart(3, "0")}.json`;
const parts = [];
for (let i = 0; i < index.parts.length; i++) {
  const p = structuredClone(await data.part(index.parts[i].module));
  for (const fo of p.folders) { fo.plain = PLAIN; fo.technical = TECH; }
  for (const f of p.files) {
    f.plain = PLAIN; f.how_it_fits = FITS; f.technical = TECH;
    for (const s of f.symbols) { s.plain = PLAIN; s.technical = TECH; }
  }
  if (p.tour) {
    p.tour.summary = SUMMARY;
    for (const st of p.tour.stops) { st.title = STOP_TITLE; st.explanation = STOP_EXPL; st.technical = TECH; }
  }
  const name = partName(i);
  index.parts[i].file = name;
  index.modules[i].part = name;      // modules and parts share the fixture's module order
  index.modules[i].plain = PLAIN;
  index.modules[i].how_it_fits = FITS;
  index.modules[i].technical = TECH;
  parts.push([name, p]);
}

// --- index overview, directories, glossary, first steps, flows: real refs from the map --------
// Everything below is derived from the fixture map, so every line reference is real for any fixture.
const fileLines = (path) => map.files[path]?.lines ?? 0;
const ref = (file, start, end) => ({ file, start_line: Math.max(1, start), end_line: Math.min(end, fileLines(file)) });
const symRefOf = (file, s) => ref(file, s.line, Math.max(s.line, s.end_line ?? s.line));

// Hero file: the code file with the most symbols, used for the glossary and first-step refs.
const codeFiles = Object.values(map.files).filter((f) => f.lines > 0 && (f.symbols || []).length > 0);
const hero = codeFiles.slice().sort((a, b) => b.symbols.length - a.symbols.length)[0];
// Flow files: up to three code files from each of the two modules with the most code.
const modsByCode = [...new Set(codeFiles.map((f) => f.module))]
  .sort((a, b) => (map.modules[b].code_lines || 0) - (map.modules[a].code_lines || 0));
const topLang = Object.entries(codeFiles.reduce((c, f) => ((c[f.language] = (c[f.language] || 0) + 1), c), {}))
  .sort((a, b) => b[1] - a[1])[0]?.[0];
const codeFilesIn = (mod, n) =>
  codeFiles.filter((f) => f.module === mod && f.language === topLang).slice(0, n).map((f) => f.path);
index.generated_at = "2026-11-21T08:43:27Z";
index.model = "sample (placeholder text)";
index.overview = { summary: SUMMARY, stack: topLang ? [topLang] : [], how_to_run: [] };
index.directories = [{ path: Object.keys(map.folders).filter(Boolean).sort()[0] || "", purpose: "Placeholder purpose." }];
index.glossary = [
  { term: hero.symbols[0].name, meaning: "Placeholder meaning.", ref: symRefOf(hero.path, hero.symbols[0]) },
  { term: "Ghost", meaning: "x", ref: null },
];
index.first_steps = [
  { task: "Placeholder first task", where: "Placeholder: where to start.", ref: symRefOf(hero.path, hero.symbols[1] || hero.symbols[0]) },
  { task: "Read a file", where: "w", ref: ref(hero.path, 1, 40) },
];

// A couple of flows over real files, each stop a valid 1-based range.
const flowStop = (file) => ({
  title: STOP_TITLE, explanation: STOP_EXPL, technical: TECH,
  ref: ref(file, 1, 10), symbol: null, module: map.files[file].module, check: "unchecked", check_reason: null,
});
const flow = (title, files) => ({ kind: "flow", module: null, title, summary: SUMMARY, stops: files.map(flowStop), also_in_module: [] });
index.flows = [
  flow("How does a request flow through the core?", codeFilesIn(modsByCode[0], 3)),
  flow("How does a second area fit in?", codeFilesIn(modsByCode[1], 3)),
];
index.unsupported = [
  "Example: a stop whose cited lines were out of range.",
  "Example: a flow dropped because the tracer reached its step limit.",
];

// --- stats ------------------------------------------------------------------------------------
const explain = (kind) => Object.values(map.files).filter((f) => f.explain === kind).length;
index.stats = {
  files_explained: explain("full"), files_summarized: explain("summary"), files_skipped: explain("skip"),
  folders: Object.keys(map.folders).length, modules: index.modules.length,
  module_tours: parts.filter(([, p]) => p.tour).length, flows: index.flows.length,
  unsupported_stops: index.unsupported.length, tokens: 31920, seconds: 29.9,
};

// --- write: clear old sample-v2* files, then write index and parts ----------------------------
for (const f of readdirSync(OUT)) if (/^sample-v2(\.|$)/.test(f)) rmSync(join(OUT, f));
const write = (name, obj) => writeFileSync(join(OUT, name), JSON.stringify(obj, null, 1) + "\n");
write("sample-v2.json", index);
for (const [name, p] of parts) write(name, p);
console.log(`Wrote sample-v2.json (${index.modules.length} modules) and ${parts.length} parts from ${FIXTURE}.`);
