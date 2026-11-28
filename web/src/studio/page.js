// Studio page: sign in, choose a repo, acquire + scan, generate, edit, publish.
// SPEC.md "Studio (creator)" steps 1-7. No framework; no innerHTML with data (every repo path,
// model text and error message goes in as text). All model calls are cloud-only, through
// cloudModel("studio") -> the Limiter in generate() -> classifyError() in web/src/ai/quota.js.
// Fakes only in dev: ?fake=models (with &quota_after=N to try the daily-quota pause).

import { auth, db, cloudModel, setting, ready } from "../firebase/index.js";
import { onAuthStateChanged, GoogleAuthProvider, signInWithPopup, signOut } from "firebase/auth";
import { doc, collection, setDoc, getDoc, getDocs, writeBatch, serverTimestamp } from "firebase/firestore";
import { acquire } from "../acquire/index.js";
import { resolveRef } from "../acquire/ref.js";
import { classifyError } from "../ai/quota.js";
import { generate } from "./generate.js";
import { publish, makeFirestoreDb } from "./publish.js";
import { parseGithubLink, parseExtensionParams, linkFor, zipKind, scanOptions } from "./scan-opts.js";
import { applyEdits, emptyEdits, toDraft, fromDraft, draftKey } from "./edits.js";
import { saveDraft, loadDraft, listDrafts, deleteDraft, generationCache } from "./store.js";
import { instrumentModel, missingItems } from "./call-cache.js";
import { createProgress } from "./progress.js";
import { renderEditor } from "./editor.js";
import { pauseMessage } from "./pause.js";
import { isUserCancel } from "./outcome.js";

// The extension's ID is pinned by the public key in extension/manifest.json (extension/README.md),
// so the Studio knows it without trusting a URL parameter (SPEC.md "Extension").
const EXTENSION_ID = "mfbppkifhhnmgaidcbgncfdohnehhfcb";

const $ = (id) => document.getElementById(id);
const show = (id, on = true) => { $(id).hidden = !on; };
const say = (id, text) => { $(id).textContent = text == null ? "" : String(text); };

// ---------------------------------------------------------------- dev fakes (never in a build)
let devModel = null, devNoAuth = false;
if (import.meta.env.DEV) {
  const { useFake } = await import("../fakes/use.js");
  if (useFake("models")) {
    const { devFakeModel } = await import("./dev-fake.js");
    const q = new URLSearchParams(location.search);
    const qa = q.get("quota_after");
    devModel = devFakeModel({ quotaAfter: qa != null && /^\d+$/.test(qa) ? Number(qa) : null,
                              delayMs: Number(q.get("fake_delay")) || 30 });
    devNoAuth = true;   // generate without signing in; publishing still needs a real sign-in
  }
}

// Remote Config (studio_model, studio_rpm, studio_concurrency); generation waits for it.
const settingsReady = ready().catch(() => ({ ok: false, reason: "" }));
settingsReady.then((r) => {
  if (r && !r.ok && /placeholder/i.test(String(r.reason))) {
    say("config-notice", "This build has no real Firebase project configured (web/src/firebase/config.js is a placeholder). Sign-in, generation and publishing will not work.");
    show("config-notice");
  }
});

// ---------------------------------------------------------------- state
let user = null;
let busy = false;
let abort = null;
/** The current run: inputs and what each phase produced. */
let run = null;      // {owner, repo, resolved, route, map, codeFiles, opts}
let result = null;   // {index, parts} as generated
let edits = emptyEdits();
let draftId = null;
let draftMeta = null;  // {source, ref, commit} of the open draft (the ref is not in the Data v2 index)
let lastPause = null;  // the last run_paused event
let runToken = 0;    // a stale generate() (left hanging by a quota pause) must not touch the UI

const progress = createProgress({ rings: $("rings"), groups: $("groups"), log: $("log"), stats: $("stats"), count: $("log-count") });

// ---------------------------------------------------------------- sign in (step 1)
onAuthStateChanged(auth, (u) => { user = u; drawAuth(); });

function drawAuth() {
  if (user) say("auth-status", `Signed in as ${user.displayName || user.email || "you"}.`);
  else say("auth-status", devNoAuth ? "Not signed in. Dev fake model: you can generate; publishing needs a real sign-in."
    : "Sign in with Google to generate and publish walkthroughs.");
  say("who", user ? (user.displayName || user.email || "Signed in") : "");
  show("sign-in", !user);
  show("sign-out", !!user);
  $("generate").disabled = busy || !(user || devNoAuth);
  $("publish").disabled = !user;
  $("publish-partial").disabled = busy;
}

$("sign-in").addEventListener("click", async () => {
  $("sign-in").disabled = true;
  try { await signInWithPopup(auth, new GoogleAuthProvider()); }
  catch (e) { say("auth-status", `Sign-in did not finish: ${e?.message || e}`); }
  finally { $("sign-in").disabled = false; }
});
$("sign-out").addEventListener("click", () => signOut(auth));

// ---------------------------------------------------------------- choose a repo (step 2)
const ext = parseExtensionParams(location.search);
if (ext) {
  $("url").value = linkFor(ext.owner, ext.repo, ext.ref);
  show("from-ext");
  say("from-ext", `From the extension: ${ext.owner}/${ext.repo} at ${ext.ref}${ext.kind !== "unknown" ? ` (${ext.kind})` : ""}.`);
}

/** What the user asked for: the extension's {ref, kind} as given, or a typed link to resolve. */
function requestedRepo() {
  const raw = $("url").value.trim();
  if (ext && raw === linkFor(ext.owner, ext.repo, ext.ref)) return { owner: ext.owner, repo: ext.repo, fromExt: ext };
  const p = parseGithubLink(raw);
  return p ? { owner: p.owner, repo: p.repo, treePath: p.treePath } : null;
}

$("repo-form").addEventListener("submit", (ev) => { ev.preventDefault(); startRun(); });
$("cancel").addEventListener("click", () => { if (abort) { abort.abort(); progress.log("log", "Cancelling…"); } });

function setBusy(on) {
  busy = on;
  show("cancel", on);
  drawAuth();
}

function friendlyAcquireError(e) {
  const msg = String(e?.message || e);
  if (e?.name === "RateLimitError") {
    const at = e.resetAt instanceof Date ? e.resetAt.toLocaleTimeString() : "later";
    return `GitHub's limit of 60 requests an hour for this network is used up. It resets at ${at}. With the Repo Walkthrough extension the zip route needs almost no requests.`;
  }
  if (/\b404\b/.test(msg) || /no branch or tag matched/.test(msg))
    return "That repository, branch or tag was not found, or it is not public.";
  return msg;
}

// ---------------------------------------------------------------- acquire + scan (step 3)
async function startRun() {
  if (busy) return;
  runToken++;
  say("url-error", "");
  if (!user && !devNoAuth) { say("url-error", "Sign in first."); return; }
  const req = requestedRepo();
  if (!req) { say("url-error", "Enter a link like https://github.com/owner/repo or https://github.com/owner/repo/tree/main."); return; }

  run = null; result = null; edits = emptyEdits(); draftId = null;
  for (const id of ["pause", "run-error", "edit-card", "publish-card", "published", "route"]) show(id, false);
  show("run");
  progress.reset();
  setBusy(true);
  abort = new AbortController();
  const { owner, repo } = req;
  try {
    // fetch
    progress.phase("fetch", "started");
    say("run-status", `Fetching ${owner}/${repo}…`);
    let resolved;
    if (req.fromExt) {
      // SPEC "Ref resolution": a ref from the extension is used as given, with its kind.
      resolved = { ref: req.fromExt.ref, kind: req.fromExt.kind, commit: undefined };
      progress.log("log", `ref ${resolved.ref} (${resolved.kind}, from the extension)`);
    } else {
      resolved = await resolveRef(owner, repo, req.treePath);
      progress.log("log", `ref ${resolved.ref} (${resolved.kind}) is commit ${resolved.commit.slice(0, 12)}`);
    }
    const acquired = await acquire({
      owner, repo, ref: resolved.ref, kind: zipKind(resolved.kind), commit: resolved.commit,
      extId: EXTENSION_ID, signal: abort.signal,
      onLog: (m) => progress.log("log", m),
      onProgress: (done, total) => progress.phase("fetch", "started",
        { detail: total && done !== total ? `${done} of ${total} files` : `${Math.round(done / 1024)} KB` }),
    });
    const fileCount = [...acquired.files.values()].filter(b => b != null).length;
    show("route"); say("route", acquired.route === "zip" ? "zip via extension" : "trees + raw");
    progress.phase("fetch", "done", { detail: `${acquired.route} · ${fileCount} files` });
    progress.log("log", `fetched ${fileCount} files at ${acquired.commit.slice(0, 12)} via the ${acquired.route} route`);

    // Code for prompts: the same bytes the scanner counts, decoded once, before the buffers are
    // transferred to the Worker. Never fetched again during generation.
    const codeFiles = decodeFiles(acquired.files);

    // scan
    const opts = scanOptions({ owner, repo, resolved, acquired });
    progress.phase("scan", "started");
    say("run-status", "Scanning…");
    const map = await runScanner(acquired.files, opts, abort.signal);
    progress.phase("scan", "done", { detail: `${Object.keys(map.files).length} files · ${Object.keys(map.modules).length} modules` });
    progress.log("log", `scanned ${opts.source} @ ${opts.ref} (${opts.commit.slice(0, 12)})`);

    run = { owner, repo, resolved, route: acquired.route, map, codeFiles, opts };
    await generateRun({ offline: false });
  } catch (e) {
    failRun(e, friendlyAcquireError(e));
  } finally {
    setBusy(false);
    abort = null;
  }
}

function decodeFiles(fileMap) {
  const dec = new TextDecoder("utf-8");
  const out = new Map();
  for (const [p, bytes] of fileMap) if (bytes != null) out.set(p, dec.decode(bytes));
  return out;
}

function runScanner(files, opts, signal) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
    const done = (fn, v) => { worker.terminate(); signal?.removeEventListener("abort", onAbort); fn(v); };
    const onAbort = () => done(reject, Object.assign(new Error("Cancelled"), { name: "AbortError" }));
    signal?.addEventListener("abort", onAbort, { once: true });
    worker.onmessage = (e) => {
      if (e.data?.type === "result") done(resolve, e.data.map);
      else if (e.data?.type === "error") done(reject, new Error(`Scanner: ${e.data.message}`));
    };
    worker.onerror = (e) => done(reject, new Error(`Scanner Worker: ${e.message || "failed"}`));
    // Each entry keeps its own view (offset, length); each distinct buffer is transferred once.
    const entries = [], transfer = new Set();
    for (const [p, b] of files) {
      if (b == null) { entries.push([p, null, 0, 0]); continue; }
      entries.push([p, b.buffer, b.byteOffset, b.byteLength]);
      transfer.add(b.buffer);
    }
    worker.postMessage({ type: "scan", entries, opts }, [...transfer]);
  });
}

// ---------------------------------------------------------------- generate (steps 4-5)
const PHASE_ITEMS = { files: "file", folders: "folder", modules: "module", module_tours: "tour", flows: "flow" };

/**
 * Run (or re-run) generation over run.map. Every call goes through the call cache, so Resume
 * repeats nothing that finished. offline: answer only from the cache ("Publish what's done").
 */
async function generateRun({ offline }) {
  const { map, codeFiles } = run;
  show("pause", false); show("run-error", false);
  progress.resetGroups();
  const files = Object.values(map.files).filter(f => f.explain !== "skip").length;
  const folders = Object.keys(map.folders).length, modules = Object.keys(map.modules).length;
  progress.phase("plan", "done", { detail: `${files + folders + modules * 2 + 1} items` });
  progress.phase("files", "waiting", { total: files, done: 0 });
  progress.phase("folders", "waiting", { total: folders, done: 0 });
  progress.phase("modules", "waiting", { total: modules, done: 0 });
  progress.phase("module_tours", "waiting", { total: modules, done: 0 });
  progress.phase("flows", "waiting");   // the planner decides how many (at most 8)
  progress.phase("assemble", "waiting");
  say("run-status", offline ? "Building what's done from saved notes…" : "Generating…");

  await settingsReady;
  const token = ++runToken;
  const live = () => token === runToken;
  lastPause = null;
  const base = devModel || cloudModel("studio");
  const model = instrumentModel(base, { cache: generationCache, offline });
  const seen = {};
  // The Limiter pauses on a daily-quota 429 and holds every later call; a stage that swallows
  // the error would then wait forever. So the pause itself ends this run: generate() is
  // abandoned (its stale callbacks are ignored) and Resume starts a new one from the cache.
  let quotaHit;
  const quotaPaused = new Promise((_, reject) => { quotaHit = reject; });
  quotaPaused.catch(() => {});
  let generated;
  try {
  generated = await Promise.race([quotaPaused, generate(map, {
    model, codeFiles, setting, signal: abort?.signal,
    // file notes also go to generate()'s own file cache (keys carry NOTES_VERSION and the model)
    cache: generationCache,
    onQuotaPause: (e, evt) => {
      if (!live()) return;
      lastPause = evt || null;
      progress.log("warn", `daily quota: ${classifyError(e).quotaIds.join(", ") || e?.message || "429"}; pausing`);
      quotaHit(e);
    },
    // Phase 1c event contract: model_call carries source, gate wait apart from time in flight.
    onEvent: (evt) => {
      if (!live()) return;
      if (evt.type === "model_call") {
        progress.call({ source: evt.cached ? "cache" : evt.source, tokens: evt.tokens });
        if (!evt.cached) progress.log("model_call",
          `#${evt.call_id} ${evt.stage} · ${evt.tokens || "—"} tokens · wait ${evt.gate_wait_s.toFixed(1)} s · ` +
          `${evt.duration_s.toFixed(1)} s${evt.attempts > 1 ? ` · ${evt.attempts} attempts` : ""}`, { source: evt.source });
      } else if (evt.type === "log" && evt.message) {
        progress.log("log", String(evt.message));
      } else if (evt.type === "run_paused") {
        progress.log("warn", `run_paused: ${evt.reason}, ${evt.done} done, ${evt.remaining} remaining`);
      }
    },
    onProgress: ({ phase, done, total, item }) => {
      if (!live()) return;
      if (!(phase in PHASE_ITEMS) && phase !== "assemble") return;
      // module_tours also reports per-stop progress from inside a tour; count only whole modules.
      if (phase === "module_tours" && item != null && !Object.hasOwn(map.modules, item)) return;
      const key = `${phase}:${item}`;
      if (item != null && !seen[key]) {
        seen[key] = true;
        const label = item === "" ? "(root folder)" : String(item);
        progress.item(phase, label, "done");
        progress.log("item", `${PHASE_ITEMS[phase] || phase} ${label}`);
      }
      // flows: the planner may keep none (or fail); that phase is then finished with 0 items
      const finishedPhase = total > 0 ? done >= total : phase === "flows" && total === 0;
      progress.phase(phase, finishedPhase ? "done" : "started", { done, total });
    },
  })]);
  } finally {
    runToken++;   // this run is over; anything it still reports is stale
  }
  if (offline) {
    // One unsupported entry per missing item (SPEC "Publish what's done").
    const missing = missingItems(generated);
    if (missing.length) generated.index.unsupported = [...(generated.index.unsupported || []), ...missing];
  }
  progress.phase("assemble", "done");
  say("run-status", offline ? "Built from what was done. Review, then publish." : "Done. Review and edit, then publish.");
  progress.log("log", `walkthrough ready: ${generated.index.modules.length} modules, ${generated.index.stats.unsupported_stops || 0} stops not verified`);
  await openResult(generated, emptyEdits(), run.opts);
}

function failRun(e, message) {
  const c = classifyError(e);
  if (isUserCancel(e, abort?.signal)) {   // not the SDK's request timeout (Issue 33)
    say("run-status", "Cancelled.");
    progress.log("warn", "cancelled");
    for (const p of ["fetch", "scan", "files", "folders", "modules", "module_tours", "assemble"])
      if (progress.phaseState(p) === "started") progress.phase(p, "failed", { detail: "cancelled" });
    return;
  }
  if (c.kind === "daily_quota" && run) {
    const { done, total } = lastPause ? { done: lastPause.done, total: lastPause.done + lastPause.remaining } : progress.counts();
    for (const p of ["files", "folders", "modules", "module_tours", "assemble"])
      if (progress.phaseState(p) === "started" || progress.phaseState(p) === "waiting") progress.phase(p, "paused");
    say("pause-text", pauseMessage(done, total));
    say("run-status", "Paused: daily quota.");
    show("pause");
    $("resume").focus();
    return;
  }
  const text = c.kind === "app_check" ? "This page could not prove it is the real Studio (App Check). Reload and try again."
    : c.kind === "not_enabled" ? "The Firebase AI API is not enabled for this project."
    : message || c.message;
  say("run-error-text", `Error: ${text}`);
  show("run-error");
  say("run-status", "Stopped.");
  progress.log("warn", `error (${c.kind}): ${c.message}`);
  for (const p of ["fetch", "scan", "files", "folders", "modules", "module_tours", "assemble"])
    if (progress.phaseState(p) === "started") progress.phase(p, "failed");
}

async function regenerate(offline) {
  if (busy || !run) return;
  if (!user && !devNoAuth) { say("run-status", "Sign in again to continue."); $("sign-in").focus(); return; }
  setBusy(true);
  abort = new AbortController();
  try { await generateRun({ offline }); }
  catch (e) { failRun(e); }
  finally { setBusy(false); abort = null; }
}
$("resume").addEventListener("click", () => { devModel?.resetQuota?.(); regenerate(false); });
$("publish-partial").addEventListener("click", () => regenerate(true));

// ---------------------------------------------------------------- edit (step 6) + drafts
async function openResult(generated, draftEdits, meta) {
  result = generated;
  edits = draftEdits;
  draftId = draftKey(generated.index.source, generated.index.commit);
  show("edit-card"); show("publish-card"); show("published", false);
  say("publish-status", "");
  renderEditor($("editor"), result, () => edits, (next) => { edits = next; queueSave(); });
  await persistDraft(meta);
}

let saveTimer = 0;
function queueSave() {
  say("draft-status", "Saving…");
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => persistDraft(), 400);
}

async function persistDraft(meta) {
  if (!result || !draftId) return;
  if (meta) draftMeta = meta;
  const d = draftMeta || {};
  const m = { source: d.source || result.index.source, ref: d.ref || "", commit: d.commit || result.index.commit };
  try {
    await saveDraft(toDraft(draftId, m, result, edits));
    say("draft-status", "Draft saved on this device.");
  } catch (e) {
    say("draft-status", `Draft not saved: ${e?.message || e}`);
  }
}

async function drawDrafts() {
  let all = [];
  try { all = await listDrafts(); } catch { all = []; }
  const ul = $("drafts");
  ul.textContent = "";
  show("drafts-card", all.length > 0);
  all.sort((a, b) => String(b.saved_at).localeCompare(String(a.saved_at)));
  for (const d of all.slice(0, 10)) {
    const li = document.createElement("li");
    li.className = "row-flex";
    const label = document.createElement("span");
    label.className = "path";
    label.textContent = `${d.meta?.source || d.key} @ ${d.meta?.ref || ""} (${String(d.meta?.commit || "").slice(0, 7)}) · saved ${new Date(d.saved_at).toLocaleString()}`;
    const open = document.createElement("button");
    open.type = "button"; open.className = "small"; open.textContent = "Open";
    open.setAttribute("aria-label", `Open draft ${d.meta?.source || d.key}`);
    open.addEventListener("click", async () => {
      const got = fromDraft(await loadDraft(d.key));
      if (!got) return;
      run = null;
      show("run", false);
      await openResult(got.result, got.edits, got.meta);
      $("edit-h").focus();
    });
    const del = document.createElement("button");
    del.type = "button"; del.className = "small"; del.textContent = "Delete";
    del.setAttribute("aria-label", `Delete draft ${d.meta?.source || d.key}`);
    del.addEventListener("click", async () => { await deleteDraft(d.key).catch(() => {}); drawDrafts(); });
    li.append(label, open, del);
    ul.append(li);
  }
}

// ---------------------------------------------------------------- publish (step 7)
$("publish").addEventListener("click", async () => {
  if (!result) return;
  if (!user) { say("publish-status", "Sign in to publish."); return; }
  const visibility = document.querySelector('input[name="visibility"]:checked')?.value === "private" ? "private" : "public";
  const final = applyEdits(result, edits, { author: user.displayName || user.email || "", at: new Date().toISOString() });
  final.index.visibility = visibility;
  if (!final.index.source || !final.index.commit) { say("publish-status", "This walkthrough has no source or commit; generate it again."); return; }
  $("publish").disabled = true;
  say("publish-status", "Publishing…");
  try {
    const fdb = makeFirestoreDb(db, { doc, collection, setDoc, getDoc, getDocs, writeBatch, serverTimestamp });
    const id = await publish(final.index, final.parts, { db: fdb, auth, visibility, ownerId: user.uid });
    const url = new URL(`/w/${encodeURIComponent(id)}`, location.origin).href;
    $("viewer-link").href = url;
    say("viewer-link", url);
    show("published");
    say("publish-status", visibility === "private" ? "Published as private: only you can open it." : "Published as public.");
    $("viewer-link").focus();
  } catch (e) {
    say("publish-status", `Publishing failed: ${e?.message || e}`);
  } finally {
    $("publish").disabled = !user;
  }
});

$("copy-link").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText($("viewer-link").href); say("copy-link", "Copied"); }
  catch { say("copy-link", "Copy failed"); }
  setTimeout(() => say("copy-link", "Copy link"), 1500);
});

// ---------------------------------------------------------------- start
drawAuth();
drawDrafts();
