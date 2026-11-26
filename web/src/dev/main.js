// Dev page logic. Dev only (vite.config.js leaves dev/ out of production builds).
import "../styles/tokens.css";
import { ready, setting, isLocal, appCheck } from "../firebase/index.js";
import { DEFAULTS } from "../firebase/settings.js";
import { loadSampleWalkthrough, loadFixtureWalkthrough } from "../fakes/walkthrough-data.js";
import { onLocation, setFakeLocation } from "../fakes/location.js";
import { fakesRequested } from "../fakes/use.js";

const $ = (id) => document.getElementById(id);
const FIXTURES = ["cobra", "gin", "research-assistant-rag", "taxonomy", "libuv", "django"];
for (const f of FIXTURES) $("source").append(new Option(`fixture: ${f} (structure only)`, `fixture:${f}`));

(async () => {
  const r = await ready();
  const settings = Object.fromEntries(Object.keys(DEFAULTS).map(k => [k, setting(k)]));
  $("fb").textContent = JSON.stringify({ ready: r, isLocal, appCheck: appCheck ? "initialised" : "off (placeholder config)",
    fakes: [...fakesRequested()], settings }, null, 2);
})();

let data = null;
$("load").addEventListener("click", async () => {
  $("data").textContent = "Loading…";
  try {
    const v = $("source").value;
    data = v === "sample" ? await loadSampleWalkthrough() : await loadFixtureWalkthrough(v.slice("fixture:".length));
    const parts = await data.allParts();
    const files = parts.reduce((n, p) => n + p.files.length, 0);
    const symbols = parts.reduce((n, p) => n + p.files.reduce((m, f) => m + f.symbols.length, 0), 0);
    $("data").textContent = JSON.stringify({ id: data.id, repo: data.index.repo, commit: data.index.commit,
      modules: data.index.modules.length, files, symbols, flows: data.index.flows.length }, null, 2);
    setFakeLocation({ reset: true, walkthrough: data.id, repo: data.index.source, commit: data.index.commit });
    buildLocationControls(parts);
  } catch (e) {
    $("data").textContent = "Failed: " + e.message;
  }
});

function buildLocationControls(parts) {
  const box = $("loc-controls");
  box.replaceChildren();
  const fileSel = document.createElement("select");
  fileSel.setAttribute("aria-label", "File");
  for (const p of parts) for (const f of p.files) fileSel.append(new Option(f.path, f.path));
  const go = document.createElement("button");
  go.type = "button"; go.textContent = "Show this file (lines 1–40)";
  go.addEventListener("click", () => {
    const path = fileSel.value;
    const part = parts.find(p => p.files.some(f => f.path === path));
    const f = part.files.find(x => x.path === path);
    setFakeLocation({ view: "file", module: part.module, file: path, folder: path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "",
                      symbol: null, tour: null, visible: { start: 1, end: Math.min(40, f.lines || 1) } });
  });
  box.append(fileSel, " ", go);
}

onLocation(loc => { $("loc").textContent = JSON.stringify(loc, null, 2); });
