// web/src/viewer/index.js — the reader at /w/<id> (SPEC.md "Phase 2", "Viewer (reader)").
// The Phase 1c viewer (viewer/index.html) ported to modules: map.js (3D/Flat/2D map, models, lists),
// views.js (pages), tour.js (tours), code.js (code at commit), links.js, normalise.js, route.js.
// Phase 2 additions: Firestore data through web/src/data/, the offline copy and its banner,
// creator notes, ReaderLocation on every move (location.js), and the #chat-slot mount point for the
// chat panel (web/src/chat/, Ashish's: this file never imports or styles its insides).
//
// Model, repo and creator text is never HTML: every view builds DOM nodes with textContent.
import "../styles/tokens.css";
import "./viewer.css";
import { h } from "./dom.js";
import { S, phone, narrow, reduceMotion, moduleSummary } from "./state.js";
import { SECTIONS, parseRoute, locationFor, linkIdFromPath, wantsFake } from "./route.js";
import { normaliseIndex } from "./normalise.js";
import { G3, destroy3D } from "./map.js";
import { resetCode, onVisible, warmCodeColours } from "./code.js";
import { replaceLocation, setLocation } from "./location.js";
import { tourCtx, viewTourRoute, sheetRoot } from "./tour.js";
import { masthead, viewOverview, viewFolders, viewMap, viewLevel, viewModules, viewModulePage, viewFile, viewMissing,
         viewTours, viewGlossary, viewFirstSteps } from "./views.js";
import { loadWalkthrough, saveOfflineCopy, walkthroughMeta, NOT_AVAILABLE } from "../data/index.js";
import { chatHook } from "./chat-hook.js";

// The chat panel (Issue 22): a lazy chunk, and an empty glob while web/src/chat/ is not there yet.
const mountChat = chatHook(import.meta.glob("../chat/index.js"));

export { getLocation, onLocation } from "./location.js";

const $ = id => document.getElementById(id);

// ---------- routing and rendering ----------
function route() {
  return parseRoute(location.hash, {
    moduleIds: S.moduleIds, flows: S.data.flows,
    hasModule: id => !!moduleSummary(id) || S.data.parts.some(p => p.module === id) || S.moduleIds.includes(id),
  });
}
function routeKey(r) {
  // the same key keeps focus where it is; a new key moves focus to the new page's heading
  if (r.sec === "tour") return "tour:" + r.kind + ":" + (r.kind === "flow" ? r.tour : r.module);
  return location.hash || r.sec;
}

function render() {
  if (!S.data) return;
  const r = route();
  S.need = new Set();
  const focusedId = document.activeElement && document.activeElement.id;
  const onHeading = document.activeElement && document.activeElement.tagName === "H2";
  for (const a of document.querySelectorAll("#nav a")) {
    if (a.getAttribute("data-sec") === r.nav) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  const main = $("main");
  const views = { overview: viewOverview, folders: viewFolders, map: viewMap, modules: viewModules,
                  tours: viewTours, glossary: viewGlossary, "first-steps": viewFirstSteps,
                  tour: () => viewTourRoute(r), level: () => viewLevel(r), module: () => viewModulePage(r.module),
                  file: () => viewFile(r), missing: () => viewMissing(r) };
  G3.claimed = false;
  resetCode();
  sheetRoot().replaceChildren();
  document.body.classList.remove("has-sheet", "sheet-collapsed");
  const out = views[r.sec]();
  const el = out instanceof Node ? out : out.el;
  const what = out instanceof Node ? {} : out.what || {};
  main.replaceChildren(masthead(), el);
  if (!G3.claimed) destroy3D();          // leaving the map/tour: no 3D instance or animation loop survives
  else if (G3.ctl) G3.ctl.attached();
  replaceLocation(locationFor(r, { walkthrough: S.wt.id, repo: S.source || S.data.repo, commit: S.commit || S.data.commit }, what));

  const key = routeKey(r);
  const again = focusedId && document.getElementById(focusedId);
  if (again && !again.disabled && key === S.lastKey) again.focus({ preventScroll: true });
  else if (key === S.lastKey && (focusedId === "prev-stop" || focusedId === "next-stop")) {
    const other = document.getElementById(focusedId === "prev-stop" ? "next-stop" : "prev-stop");
    if (other) other.focus({ preventScroll: true });
  } else if (again && !again.disabled && r.sec === "tour" && /^(prev-stop|next-stop|sheet-toggle|stop-link-\d+)$/.test(focusedId)) {
    again.focus({ preventScroll: true });
  } else if (S.lastKey !== null && (S.lastKey !== key || onHeading)) {   // new page, or the same page after a part loaded
    const h2 = main.querySelector("h2");
    if (h2) { h2.setAttribute("tabindex", "-1"); h2.focus({ preventScroll: true }); }
    const crumb = r.sec === "tour" && main.querySelector(".crumbs");   // a tour starts with its map in view
    if (crumb) crumb.scrollIntoView({ block: "start" }); else if (!(r.sec === "file" && r.lines)) window.scrollTo(0, 0);
  } else if (S.lastKey === null && r.sec === "tour") {
    const crumb = main.querySelector(".crumbs");
    if (crumb) crumb.scrollIntoView({ block: "start" });
  }
  S.lastKey = key;
}

function onKey(e) {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
  const t = e.target;
  if (t && t.nodeType === 1 && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.closest("pre") || t.closest("canvas") ||
      t.closest("#chat-dock"))) return;   // typing in the chat never turns the tour
  const r = route();
  if (r.sec !== "tour") return;
  const ctx = tourCtx(r);
  if (!ctx || !ctx.tour) return;
  const next = r.stop + (e.key === "ArrowRight" ? 1 : -1);
  if (next < 0 || next >= ctx.tour.stops.length) return;
  e.preventDefault();
  location.hash = ctx.href(next);
}

// ---------- the chat dock: a side panel on wide screens, a collapsible sheet on narrow ones ----------
// The chat panel mounts itself into #chat-slot. Until it does, the dock carries class "empty": on wide
// screens its column stays reserved (heading and a quiet line), on narrow ones it is not shown at all.
function setupChatDock() {
  const dock = $("chat-dock"), slot = $("chat-slot"), toggle = $("chat-toggle"), close = $("chat-close");
  if (!dock || !slot) return;
  const sync = () => {
    const has = slot.childElementCount > 0;
    document.body.classList.toggle("has-chat", has);
    dock.classList.toggle("empty", !has);
    dock.hidden = false;
  };
  const setOpen = open => {
    document.body.classList.toggle("chat-open", open);
    toggle.setAttribute("aria-expanded", String(open));
    if (open) slot.focus({ preventScroll: true });
  };
  toggle.addEventListener("click", () => setOpen(!document.body.classList.contains("chat-open")));
  close.addEventListener("click", () => { setOpen(false); toggle.focus(); });
  dock.addEventListener("keydown", e => { if (e.key === "Escape" && document.body.classList.contains("chat-open")) { setOpen(false); toggle.focus(); } });
  new MutationObserver(sync).observe(slot, { childList: true });
  sync();
}

// ---------- offline: the saved copy and the service worker ----------
function saveStatus(text) {
  const el = $("save-status");
  if (el) el.textContent = text;
}
function startOfflineSave(wt) {
  const go = () => saveOfflineCopy(wt, { onProgress: (d, t) => saveStatus(`Saving for offline reading… ${d} of ${t}`) })
    .then(r => { saveStatus(r.failed ? `Saved for offline reading (${r.failed} item${r.failed === 1 ? "" : "s"} could not be saved)` : "Saved for offline reading"); warmCodeColours(); })
    .catch(err => { console.warn("offline save failed", err); saveStatus(""); });
  // after the first paint, so the map is never waiting on the other parts
  if ("requestIdleCallback" in window) requestIdleCallback(go, { timeout: 4000 }); else setTimeout(go, 1500);
}
function registerServiceWorker() {
  // Production only (or ?sw=1 in dev): Vite's dev server serves modules the worker must not pin.
  const dev = import.meta.env.DEV;
  if (!("serviceWorker" in navigator) || (dev && new URLSearchParams(location.search).get("sw") !== "1")) return;
  navigator.serviceWorker.register("/sw.js", { scope: "/" }).then(() => navigator.serviceWorker.ready).then(reg => {
    // what this page already loaded before the worker took control: the shell and the bundles
    const urls = [location.pathname, ...performance.getEntriesByType("resource").map(e => e.name)];
    if (reg.active) reg.active.postMessage({ type: "precache", urls });
  }).catch(err => console.warn("service worker not registered", err));
}

// ---------- boot ----------
function showProblem(message) {
  document.title = "Repo Walkthrough";
  $("main").replaceChildren(h("div", { class: "card error", role: "alert" },
    h("h1", { text: message }),
    h("p", { text: "Check the link you were given. If the walkthrough is private, ask its creator to add your email, then sign in with it." }),
    h("p", null, h("a", { class: "btn", href: "/", text: "Go to Repo Walkthrough" }))));
}

async function boot() {
  setupChatDock();
  registerServiceWorker();
  const id = linkIdFromPath(location.pathname);
  let wt;
  try {
    // Dev only: the committed sample (/w/sample or ?fake=data). In a production build
    // import.meta.env.DEV is false, so this branch and its import of ../fakes/ are removed.
    // The fakes switch is src/fakes/use.js, as SPEC.md "Fakes and when they go away" says.
    let fake = false;
    if (import.meta.env.DEV) {
      const { fakesRequested } = await import("../fakes/use.js");
      fake = wantsFake({ dev: import.meta.env.DEV, id, requested: fakesRequested() });
    }
    if (import.meta.env.DEV && fake) {
      const { loadSampleWalkthrough } = await import("../fakes/walkthrough-data.js");
      wt = await loadSampleWalkthrough({ withCode: true });
    } else {
      if (!id) throw Object.assign(new Error(NOT_AVAILABLE), { userFacing: true });
      wt = await loadWalkthrough(id);
    }
  } catch (err) {
    if (!err || !err.userFacing) console.warn("walkthrough load failed", err);
    showProblem(err && err.userFacing ? err.message : NOT_AVAILABLE);
    return;
  }
  const meta = walkthroughMeta(wt);
  S.wt = wt;
  mountChat($("chat-slot"), wt);   // the chat gets what the viewer loaded: mountChat(slot, { data: wt })
  S.owner = meta.ownerName;
  S.savedAt = meta.savedAt;
  S.data = normaliseIndex(wt.index, S.owner);
  const d = S.data;
  S.source = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(d.source) ? d.source : "";
  // SHA-1 (7-40 hex, short or full) or a full SHA-256 commit (64 hex), lowercase as git prints them
  S.commit = /^(?:[0-9a-f]{7,40}|[0-9a-f]{64})$/.test(d.commit) ? d.commit : "";
  S.links = !!(S.source && S.commit);
  S.fetchable = S.links && d.visibility !== "private";
  S.moduleIds = [...new Set(d.graph.nodes.map(n => n.id).concat(d.modules.map(m => m.module)))]
    .sort((a, b) => b.length - a.length);   // longest first, for prefix matching
  S.render = render;
  document.title = d.repo + " – Repo Walkthrough";
  $("brand-repo").textContent = d.repo;
  $("nav").replaceChildren(...SECTIONS.map(([sid, label]) => h("li", null, h("a", { href: "#" + sid, "data-sec": sid, text: label }))));
  onVisible(visible => setLocation({ visible }));
  window.addEventListener("hashchange", () => {
    if (location.hash.startsWith("#file/") && document.body.classList.contains("chat-open") &&
        window.matchMedia("(max-width: 1180px)").matches) {
      document.body.classList.remove("chat-open");
      const toggle = $("chat-toggle");
      if (toggle) toggle.setAttribute("aria-expanded", "false");
    }
    render();
  });
  document.addEventListener("keydown", onKey);
  for (const mq of [narrow, phone, reduceMotion]) if (mq.addEventListener) mq.addEventListener("change", render);
  render();
  if (wt.offline) saveStatus("Reading the offline copy");
  else if (!(import.meta.env.DEV && wt.id === "sample")) startOfflineSave(wt);
}

boot();
