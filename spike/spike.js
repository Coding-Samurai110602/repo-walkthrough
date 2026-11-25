// Day 1 spike: Firebase AI Logic hybrid inference, on-device (Gemini Nano in Chrome) vs cloud.
// Not wired into the product. Every API below was checked on 2026-11-25 against the docs and the
// shipped code of @firebase/ai 3.1.0 (inside firebase@13.4.0):
//   hybrid get-started    https://firebase.google.com/docs/ai-logic/hybrid/web/get-started
//   configuration options https://firebase.google.com/docs/ai-logic/hybrid/web/configuration-options
//   structured output     https://firebase.google.com/docs/ai-logic/hybrid/web/generate-structured-output
//   App Check             https://firebase.google.com/docs/ai-logic/app-check
//   debug provider        https://firebase.google.com/docs/app-check/web/debug-provider
//   Chrome Prompt API     https://developer.chrome.com/docs/ai/prompt-api
import { initializeApp, SDK_VERSION } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import { initializeAppCheck, ReCaptchaEnterpriseProvider, getToken }
  from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app-check.js";
import { getAI, getGenerativeModel, GoogleAIBackend, InferenceMode, Schema }
  from "https://www.gstatic.com/firebasejs/13.4.0/firebase-ai.js";
import { firebaseConfig, RECAPTCHA_ENTERPRISE_SITE_KEY, CLOUD_MODEL } from "./firebase-config.js";

const $ = id => document.getElementById(id);
const IS_LOCAL = location.hostname === "localhost";  // debug App Check only here (AGENTS.md section 0)
const isPlaceholder = v => !v || String(v).includes("REPLACE_ME");
const CONFIG_OK = !["apiKey", "projectId", "appId"].some(k => isPlaceholder(firebaseConfig[k]));

// ---------- small DOM helpers: data only ever goes in as text, never as HTML ----------
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === "text") el.textContent = v;
    else if (k === "class") el.className = v;
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null) el.append(kid);
  return el;
}
const redact = s => String(s ?? "")
  .replace(/AIza[0-9A-Za-z_\-]{20,}/g, "AIza…(redacted)")
  .replace(/("?token"?\s*[:=]\s*"?)[^",\s}]{12,}/gi, "$1…(redacted)");
const cut = (s, n) => (s.length > n ? s.slice(0, n) + "…" : s);
function log(msg) {
  const t = new Date().toISOString().slice(11, 19);
  $("log").textContent += `[${t}] ${redact(msg)}\n`;
  $("log").scrollTop = $("log").scrollHeight;
}

// ---------- Firebase init: App Check first, then AI ----------
const state = { status: {}, file: null, runs: {} };
const app = initializeApp(CONFIG_OK ? firebaseConfig : {
  apiKey: "placeholder", projectId: "placeholder", appId: "placeholder" });
let appCheck = null;
if (!CONFIG_OK) {
  // Deliberate, spike only: with placeholder config there is no project to attest to, so getAI is
  // created without App Check and only the on-device runs can work. The product never does this.
  $("config-banner").hidden = false;
  state.status.app_check = "skipped (placeholder config)";
} else {
  // Debug provider only on localhost, and only as `true` so the token stays in this browser's
  // storage and is printed to the console for registering. Never a token string in code.
  if (IS_LOCAL) self.FIREBASE_APPCHECK_DEBUG_TOKEN = true;
  try {
    appCheck = initializeAppCheck(app, {
      provider: new ReCaptchaEnterpriseProvider(RECAPTCHA_ENTERPRISE_SITE_KEY),
      isTokenAutoRefreshEnabled: true,
    });
    state.status.app_check = IS_LOCAL ? "debug provider (localhost)" : "reCAPTCHA Enterprise";
  } catch (e) {
    state.status.app_check = "init failed: " + e.message;
  }
}
const ai = getAI(app, { backend: new GoogleAIBackend() });

// ---------- prompts and schemas ----------
const SYSTEM = "You explain code from a repository to a developer on their first day. You use only "
  + "the numbered lines you are given and never invent code that is not shown.";
const INSTRUCTIONS = `Explain this file for a developer on their first day: what it is for, why it exists and
how it works, in plain language. Explain jargon or avoid it. Say nothing the code does not show.
Use only the numbered lines below, and when you point at code use the line numbers shown.`;
const JSON_ASK = `Reply with JSON only: {"summary": string (under 150 words), "key_lines": [{"start": integer, "end": integer, "why": string}]} with 2 to 5 key_lines.`;
const TEXT_ASK = `Reply in under 150 words. Then list 2 to 5 key line ranges, one per line, as "L<start>-L<end>: <why>".`;

// On-device: a plain JSON Schema in promptOptions.responseConstraint.
const DEVICE_SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string" },
    key_lines: { type: "array", maxItems: 5, items: {
      type: "object",
      properties: { start: { type: "integer" }, end: { type: "integer" }, why: { type: "string" } },
      required: ["start", "end", "why"], additionalProperties: false } },
  },
  required: ["summary", "key_lines"], additionalProperties: false,
};
// Cloud: the SDK's Schema helpers in generationConfig.responseSchema.
const CLOUD_SCHEMA = Schema.object({ properties: {
  summary: Schema.string(),
  key_lines: Schema.array({ items: Schema.object({ properties: {
    start: Schema.integer(), end: Schema.integer(), why: Schema.string() } }) }),
} });

// The on-device path sends only request.contents to Nano: systemInstruction and generationConfig
// are not passed (ChromeAdapterImpl.generateContent in @firebase/ai 3.1.0). So the rules travel in
// initialPrompts (system role) and in the prompt text; structured output in responseConstraint.
function onDeviceParams(structured) {
  return {
    createOptions: {
      expectedInputs: [{ type: "text", languages: ["en"] }],
      expectedOutputs: [{ type: "text", languages: ["en"] }],
      initialPrompts: [{ role: "system", content: [{ type: "text", value: SYSTEM }] }],
    },
    promptOptions: structured ? { responseConstraint: DEVICE_SCHEMA } : {},
  };
}
function inCloudParams(structured) {
  return {
    model: CLOUD_MODEL,
    systemInstruction: SYSTEM,
    generationConfig: structured
      ? { responseMimeType: "application/json", responseSchema: CLOUD_SCHEMA, maxOutputTokens: 1024 }
      : { maxOutputTokens: 1024 },
  };
}
let models = {};
function buildModels() {
  const s = $("structured").checked;
  models = {
    device: getGenerativeModel(ai, { mode: InferenceMode.ONLY_ON_DEVICE, onDeviceParams: onDeviceParams(s) }),
    cloud: getGenerativeModel(ai, { mode: InferenceMode.ONLY_IN_CLOUD, inCloudParams: inCloudParams(s) }),
    hybrid: getGenerativeModel(ai, { mode: InferenceMode.PREFER_ON_DEVICE,
      onDeviceParams: onDeviceParams(s), inCloudParams: inCloudParams(s) }),
  };
}
buildModels();
$("structured").addEventListener("change", () => { buildModels(); log("Models rebuilt, structured = " + $("structured").checked); });

// ---------- status ----------
async function refreshStatus() {
  const st = state.status;
  st.origin = location.origin + (isSecureContext ? " (secure context)" : " (NOT a secure context)");
  const m = navigator.userAgent.match(/Chrome\/(\d+)/);
  st.chrome = m ? m[1] : "not Chrome";
  st.firebase_sdk = SDK_VERSION;
  st.config = CONFIG_OK ? `set (project ${firebaseConfig.projectId})` : "placeholder";
  st.cloud_model = CLOUD_MODEL;
  st.network = navigator.onLine ? "online" : "offline";
  st.prompt_api = "LanguageModel" in self ? "present" : "absent (no LanguageModel in this browser)";
  if ("LanguageModel" in self) {
    try {
      // Same options the SDK passes, as Chrome asks (availability() must match create()).
      st.on_device = await LanguageModel.availability({
        expectedInputs: [{ type: "text", languages: ["en"] }],
        expectedOutputs: [{ type: "text", languages: ["en"] }] });
    } catch (e) { st.on_device = "availability() threw: " + e.name + ": " + e.message; }
  } else st.on_device = "unavailable";
  if (appCheck) {
    try {
      const r = await getToken(appCheck, false);
      st.app_check_token = r && r.token ? `obtained (${r.token.length} chars, value not shown)` : "empty";
    } catch (e) { st.app_check_token = "failed: " + cut(redact(e.message), 200); }
  }
  const dl = $("status"); dl.replaceChildren();
  const labels = { origin: "Page", chrome: "Chrome major version", firebase_sdk: "Firebase JS SDK",
    config: "Firebase config", cloud_model: "Cloud model", network: "Network", prompt_api: "Prompt API",
    on_device: "On-device availability", app_check: "App Check", app_check_token: "App Check token" };
  for (const [k, label] of Object.entries(labels)) {
    if (st[k] === undefined) continue;
    dl.append(h("dt", { text: label }), h("dd", { text: String(st[k]) }));
  }
  log("Status: on-device = " + st.on_device + ", App Check = " + (st.app_check_token || st.app_check));
}
$("recheck").addEventListener("click", refreshStatus);
window.addEventListener("online", refreshStatus);
window.addEventListener("offline", refreshStatus);

// initializeDeviceModel must run on a user gesture (Chrome's user-activation rule).
$("prepare").addEventListener("click", async () => {
  $("prepare").disabled = true; $("dl").hidden = false; $("dl-text").textContent = "Preparing…";
  try {
    await models.device.initializeDeviceModel(p => {
      $("dl").value = p; $("dl-text").textContent = `Downloading ${Math.round(p * 100)}%`;
    });
    $("dl-text").textContent = "Ready";
    log("initializeDeviceModel finished");
  } catch (e) {
    $("dl-text").textContent = "Failed: " + e.message;
    log("initializeDeviceModel failed: " + e.name + ": " + e.message);
  } finally {
    $("prepare").disabled = false; refreshStatus();
  }
});

// ---------- source file ----------
// Lines count "\n" only, as GitHub and the Phase 1 scanner do.
function splitLines(text) {
  const parts = text.split("\n");
  if (parts.length && parts[parts.length - 1] === "") parts.pop();
  return parts.map(l => l.replace(/\r$/, ""));
}
function setFile(name, text) {
  const lines = splitLines(text);
  state.file = { name, text, lines };
  $("file-info").textContent = `${name}: ${lines.length} lines, ${text.length} characters`;
  for (const id of ["run-both", "run-device", "run-cloud", "run-hybrid"]) $(id).disabled = false;
  log(`Loaded ${name} (${lines.length} lines)`);
}
$("sample").addEventListener("click", async () => {
  try {
    const r = await fetch("../walkthrough/check.py", { cache: "no-cache" });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    setFile("walkthrough/check.py", await r.text());
  } catch (e) {
    log("Could not load the sample (serve the repo root, then open /spike/): " + e.message);
  }
});
$("file").addEventListener("change", async e => {
  const f = e.target.files[0];
  if (!f) return;
  if (f.size > 2_000_000) { log("File too large for the spike (over 2 MB)"); return; }
  setFile(f.name, await f.text());
});

// The same prompt goes to both models, so the comparison is fair. It is cut to the budget,
// because Nano's limit is 9216 tokens and countTokens is not available in hybrid mode.
function buildPrompt() {
  const { name, lines } = state.file;
  const structured = $("structured").checked;
  const budget = Math.max(1000, Number($("budget").value) || 12000);
  const width = String(lines.length).length;
  let body = "", shownEnd = 0;
  const head = `${INSTRUCTIONS}\n${structured ? JSON_ASK : TEXT_ASK}\n\nFILE ${name} (${lines.length} lines)\n`;
  for (let i = 0; i < lines.length; i++) {
    const row = `${String(i + 1).padStart(width)}  ${lines[i]}\n`;
    if (head.length + body.length + row.length + 40 > budget) break;
    body += row; shownEnd = i + 1;
  }
  const tail = shownEnd < lines.length ? `(lines ${shownEnd + 1}-${lines.length} not shown)\n` : "";
  return { prompt: head + body + tail, shownEnd, chars: head.length + body.length + tail.length };
}

// Port of walkthrough/check.py ref_problem, plus a check that the model only cites lines it saw.
function refProblem(start, end, lines, shownEnd) {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start)
    return `L${start}-L${end} is not a valid line range`;
  if (end > lines) return `the file has ${lines} lines, but the answer cites up to line ${end}`;
  if (end > shownEnd) return `line ${end} is beyond the lines shown to the model (1-${shownEnd})`;
  return null;
}
function extractRefs(text, structured) {
  if (structured) {
    try {
      const obj = JSON.parse(text);
      return { parsed: obj, refs: (obj.key_lines || []).map(k => ({ start: k.start, end: k.end, why: k.why })) };
    } catch (e) { return { parsed: null, refs: [], parseError: e.message }; }
  }
  const refs = [];
  const re = /\bL(\d+)(?:\s*[-–]\s*L?(\d+))?|\blines?\s+(\d+)(?:\s*(?:-|–|to)\s*(\d+))?/gi;
  for (const m of text.matchAll(re)) {
    const s = Number(m[1] ?? m[3]); const e = Number(m[2] ?? m[4] ?? s);
    refs.push({ start: s, end: e, why: "" });
  }
  return { parsed: null, refs };
}

// ---------- error classification (prototype of web/src/ai/quota.js) ----------
function describeError(e) {
  const data = e?.customErrorData || {};
  const details = Array.isArray(data.errorDetails) ? data.errorDetails : [];
  const quotaIds = [], out = { name: e?.name, code: e?.code, status: data.status ?? null,
    message: cut(redact(e?.message), 700), retry_delay_s: null };
  for (const d of details) {
    const t = String(d?.["@type"] || "");
    if (t.endsWith("RetryInfo") && d.retryDelay) out.retry_delay_s = parseFloat(d.retryDelay);
    if (t.endsWith("QuotaFailure")) for (const v of d.violations || []) quotaIds.push(String(v.quotaId || ""));
  }
  out.quota_ids = quotaIds;
  const msg = String(e?.message || "");
  if (data.status === 429 || /RESOURCE_EXHAUSTED/.test(msg))
    out.kind = quotaIds.some(q => /PerDay/i.test(q)) ? "daily_quota" : "rate_limit";
  // ONLY_ON_DEVICE throws api-not-enabled with "Local LanguageModel API not available" when Nano is
  // unavailable (esm isAvailable), so check that before treating it as a project setup problem.
  else if (e?.code === "api-not-enabled" && /Local LanguageModel/i.test(msg)) out.kind = "device_unavailable";
  else if (e?.code === "api-not-enabled") out.kind = "not_enabled";
  else if (data.status === 403 && /app.?check/i.test(msg)) out.kind = "app_check";
  else if (e?.code === "unsupported" || e?.name === "NotSupportedError") out.kind = "device_unavailable";
  else if (e?.name === "QuotaExceededError") out.kind = "device_context_too_long";
  else if (data.status >= 500) out.kind = "server";
  // A failed fetch (offline, DNS) is wrapped as AIError code "error" ("Error fetching from ...").
  else if (!navigator.onLine || e?.name === "TypeError" || (e?.code === "error" && /Error fetching from/.test(msg)))
    out.kind = "network";
  else out.kind = "other";
  out.details = cut(redact(JSON.stringify(details)), 2000);
  return out;
}

// ---------- runs ----------
const TITLES = { device: "On-device (ONLY_ON_DEVICE)", cloud: "Cloud (ONLY_IN_CLOUD)",
  hybrid: "Hybrid (PREFER_ON_DEVICE)" };
function renderCard(which) {
  const r = state.runs[which] || {};
  const card = $("card-" + which);
  const src = r.source || "none";
  const badgeText = r.source === "on_device" ? "On-device" : r.source === "in_cloud" ? "Cloud" : "no answer";
  const metrics = h("dl", { class: "metrics" });
  const add = (k, v) => { if (v !== undefined && v !== null && v !== "") metrics.append(h("dt", { text: k }), h("dd", { text: String(v) })); };
  add("state", r.state);
  add("inferenceSource", r.source);
  add("first chunk", r.first_ms != null ? `${r.first_ms} ms` : null);
  add("total", r.total_ms != null ? `${r.total_ms} ms` : null);
  add("prompt", r.prompt_chars != null ? `${r.prompt_chars} chars, lines 1-${r.shown_end}` : null);
  add("tokens", r.usage ? `${r.usage.promptTokenCount ?? "?"} in / ${r.usage.candidatesTokenCount ?? "?"} out` : null);
  add("JSON", r.parse_error ? "did not parse: " + r.parse_error : (r.structured && r.output ? "parsed" : null));
  const kids = [h("h2", { text: TITLES[which] }), h("span", { class: "badge " + src, text: badgeText }), metrics];
  if (r.refs && r.refs.length) {
    kids.push(h("div", { class: "muted", text: "Cited lines, checked by code:" }),
      h("ul", { class: "refs" }, r.refs.map(x => h("li", { class: x.problem ? "fail" : "pass",
        text: `L${x.start}-L${x.end}` + (x.problem ? ` — ${x.problem}` : "") + (x.why ? ` · ${cut(x.why, 120)}` : "") }))));
  }
  if (r.output) kids.push(h("pre", { class: "out", text: r.output }));
  if (r.error) kids.push(h("pre", { class: "err", text: JSON.stringify(r.error, null, 2) }));
  card.replaceChildren(...kids);
}
for (const w of ["device", "cloud", "hybrid"]) renderCard(w);

async function run(which) {
  if (!state.file) return;
  const { prompt, shownEnd, chars } = buildPrompt();
  const structured = $("structured").checked;
  const avail = state.status.on_device;
  // ONLY_ON_DEVICE waits for Chrome's download when the model is downloadable or downloading
  // (SDK isAvailable), which can take minutes; PREFER_ON_DEVICE goes to the cloud meanwhile.
  const waiting = which === "device" && (avail === "downloadable" || avail === "downloading");
  const r = state.runs[which] = { state: waiting
      ? `waiting for the on-device model (availability: ${avail}); Chrome is downloading it, which can take several minutes`
      : "running", structured, prompt_chars: chars, shown_end: shownEnd, output: "" };
  renderCard(which);
  log(`${which}: sending ${chars} chars (lines 1-${shownEnd})`);
  const t0 = performance.now();
  try {
    const res = await models[which].generateContentStream(prompt);
    for await (const chunk of res.stream) {
      if (r.first_ms == null) { r.first_ms = Math.round(performance.now() - t0); r.state = "streaming"; }
      try { r.output += chunk.text(); } catch { /* a chunk with no text */ }
      renderCard(which);
    }
    const final = await res.response;
    r.total_ms = Math.round(performance.now() - t0);
    r.source = final.inferenceSource ?? null;
    r.usage = final.usageMetadata ?? null;
    const { refs, parseError } = extractRefs(r.output, structured);
    r.parse_error = parseError;
    r.refs = refs.map(x => ({ ...x, problem: refProblem(x.start, x.end, state.file.lines.length, shownEnd) }));
    r.state = "done";
    log(`${which}: done in ${r.total_ms} ms via ${r.source}; ${r.refs.length} citation(s), ${r.refs.filter(x => x.problem).length} failed`);
  } catch (e) {
    r.total_ms = Math.round(performance.now() - t0);
    r.state = "error";
    r.error = describeError(e);
    log(`${which}: ${r.error.kind}: ${r.error.message}`);
  }
  renderCard(which);
}
function lockRuns(on) { for (const id of ["run-both", "run-device", "run-cloud", "run-hybrid"]) $(id).disabled = on || !state.file; }
async function guarded(fn) { lockRuns(true); try { await fn(); } finally { lockRuns(false); refreshStatus(); } }
$("run-device").addEventListener("click", () => guarded(() => run("device")));
$("run-cloud").addEventListener("click", () => guarded(() => run("cloud")));
$("run-hybrid").addEventListener("click", () => guarded(() => run("hybrid")));
$("run-both").addEventListener("click", () => guarded(async () => { await run("device"); await run("cloud"); }));

// ---------- report: no keys, no tokens, outputs cut short ----------
$("copy").addEventListener("click", async () => {
  const runs = {};
  for (const [k, r] of Object.entries(state.runs))
    runs[k] = { ...r, output: cut(r.output || "", 1500) };
  const report = redact(JSON.stringify({
    when: new Date().toISOString(), user_agent: navigator.userAgent, status: state.status,
    file: state.file && { name: state.file.name, lines: state.file.lines.length,
      budget: Number($("budget").value), structured: $("structured").checked },
    runs }, null, 2));
  try { await navigator.clipboard.writeText(report); $("copy-note").textContent = "Copied."; }
  catch { log("Clipboard blocked; report follows:\n" + report); $("copy-note").textContent = "Printed to the log."; }
});

refreshStatus();
