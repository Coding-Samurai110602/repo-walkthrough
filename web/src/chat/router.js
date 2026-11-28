// web/src/chat/router.js — the router's ask() (SPEC.md "Interfaces (A3)" §8, "Chat panel" routing table).
// Code decides the scope (here / repo), then the route, so every choice is explainable and free:
//
//   here, fits Nano, Nano available      → on-device                      "On this device: … never left your browser"
//   here, Nano unavailable/downloading   → cloud chat model               "Cloud: the on-device model isn't available …"
//   here, over device_max_input_chars    → cloud chat model               "Cloud: this context is too long …"
//   Nano threw (incl. mid-stream)        → cloud chat model, partial text dropped  "Cloud: the on-device model failed (…)"
//   repo, retrieve() enough and fits     → on-device with the context     "On this device: the walkthrough's own data was enough"
//   repo, needsTools or too long         → Layer 3 answerWithTools        "Cloud: this needed a search across the repo with tools"
//   repo, offline                        → on-device, Layers 1-2 only     "On this device: you're offline, so … may be incomplete"
//   private mode                         → on-device only, never the cloud; Layer 3 questions get an honest refusal
// Remote Config "routing" (SPEC.md "Remote Config parameters"): routing.here and routing.repo_retrieved set to
// "only_in_cloud" skip Nano, "only_on_device" never fall back to the cloud; the default "prefer_on_device" is
// the table above. Layer 3 (repo_tools) is cloud-only by nature. Nothing ever escapes ask(): failures are
// {error: {kind, message}}.
//
// The badge is result.source, taken from response.inferenceSource, never from the route. Every citation
// goes through checkCitation(); for on-device answers only files that were in the prompt may verify.
// The walkthrough comes from initChat() (web/src/chat/context.js), so ask() takes no data argument.
import * as onDevice from "../ondevice/index.js";
import { OnDeviceError } from "../ondevice/index.js";
import { checkCitation } from "../ai/grounding.js";
import { classifyError } from "../ai/quota.js";
import { DEFAULTS } from "../firebase/settings.js";
import { parseAnswer, cleanCitations } from "../answerer/prompt.js";
import { retrieve, extractNames } from "../retrieval/index.js";
import { normPath } from "../retrieval/structure.js";
import { chatContext } from "./context.js";
import { CHAT_SCHEMA, RULES, herePrompt, repoPrompt, scopePrompt, SCOPE_SCHEMA, partialAnswer } from "./prompt.js";

export const REASONS = Object.freeze({
  hereDevice: "On this device: the question is about the code on screen, so it never left your browser.",
  repoDevice: "On this device: the walkthrough's own data was enough to answer.",
  offline: "On this device: you're offline, so this answer uses only what's saved and may be incomplete.",
  private: "On this device: private mode.",
  tooLong: "Cloud: this context is too long for the on-device model.",
  tools: "Cloud: this needed a search across the repo with tools.",
  unavailable: (a) => `Cloud: the on-device model isn't available in this browser (${a}).`,
  failed: (why) => `Cloud: the on-device model failed (${why}).`,
  cloudSetting: "Cloud: this kind of question is set to use the cloud.",
});
export const SCOPE_TIMEOUT_MS = 8000;

const REPO_WORDS = /\b(?:where else|whole repo|entire (?:repo|codebase|project)|architecture|other modules?|across|everywhere|overall|codebase|the (?:repo|repository|project)\b|elsewhere|all (?:the )?files)/i;
const HERE_WORDS = /\b(?:this|these|here|above|below|on screen|line \d+|lines \d+|this (?:function|method|class|file|stop|code|line|block|loop))\b/i;

async function defaultAnswerWithTools(...args) {
  const m = await import("../answerer/index.js");
  return m.answerWithTools(...args);
}
async function defaultCloudModel(params) {
  const fb = await import("../firebase/index.js");
  return fb.cloudModel("chat", params);
}
async function defaultSetting(key) {
  try { const fb = await import("../firebase/index.js"); return fb.setting(key); } catch { return DEFAULTS[key]; }
}

/**
 * Builds a router. The app uses the default `ask` below; tests inject fakes.
 * @param {object} [deps]
 * @param {{availability: Function, generate: Function}} [deps.ondevice]
 * @param {Function} [deps.answerWithTools]
 * @param {(params: object) => Promise<any>} [deps.makeCloudModel]  the chat's cloud model
 * @param {(key: string) => any} [deps.setting]
 * @param {() => Promise<{data, structure, search}>|null} [deps.context]
 * @param {() => boolean} [deps.online]
 * @param {Function} [deps.checkCitation]
 */
export function createRouter(deps = {}) {
  const od = deps.ondevice || onDevice;
  const tools = deps.answerWithTools || defaultAnswerWithTools;
  const makeCloudModel = deps.makeCloudModel || defaultCloudModel;
  const setting = deps.setting || defaultSetting;
  const getContext = deps.context || chatContext;
  const online = deps.online || (() => typeof navigator === "undefined" || navigator.onLine !== false);
  const check = deps.checkCitation || checkCitation;

  /**
   * @param {string} question
   * @param {object} location  ReaderLocation
   * @param {{history?: {q: string, a: string}[], privateMode?: boolean, signal?: AbortSignal,
   *          onText?: (answerSoFar: string) => void}} [opts]  onText: streaming text; "" means start over
   */
  async function ask(question, location, opts = {}) {
    const t0 = Date.now();
    const out = { answer: "", citations: [], source: null, reason: "", scope: "here", layers: [], ms: 0, error: null, show: null };
    try {
      return await answer(question, location, opts, out, t0);
    } catch (e) {
      // Nothing escapes ask(): an unexpected failure (a module that didn't load, a bad config) is an error result.
      try { opts?.onText?.(""); } catch { /* UI callback */ }
      const kind = e?.kind || classifyError(e).kind;
      return Object.assign(out, { error: { kind, message: kind === "aborted" ? "Stopped." : "Something went wrong answering this question." },
                                  ms: Date.now() - t0 });
    }
  }

  async function answer(question, location, opts, out, t0) {
    const loc = location && typeof location === "object" ? location : {};
    const { privateMode = false, signal } = opts || {};
    const history = oneLineHistory(opts?.history);
    const onText = (t) => { try { opts?.onText?.(t); } catch { /* UI callback */ } };
    const done = (patch) => Object.assign(out, patch, { ms: Date.now() - t0 });
    const fail = (kind, message, reason) => done({ error: { kind, message }, reason: reason ?? out.reason });

    const q = String(question ?? "").trim();
    if (!q) return fail("other", "Ask a question about the code.");
    if (signal?.aborted) return fail("aborted", "Stopped.");
    const ctx = await Promise.resolve(getContext()).catch(() => null);
    if (!ctx || !ctx.data) return fail("other", "The walkthrough isn't loaded yet.");
    if (loc.walkthrough && ctx.data.id && loc.walkthrough !== ctx.data.id) {
      return fail("other", "The chat is still loading this walkthrough. Try again in a moment.");
    }
    const { data, structure, search } = ctx;

    const maxChars = Number(await setting("device_max_input_chars")) || DEFAULTS.device_max_input_chars;
    const budgets = { ...DEFAULTS.retrieval_budget_chars, ...(await setting("retrieval_budget_chars")) };
    const routing = { ...DEFAULTS.routing, ...(await setting("routing")) };
    const avail = await od.availability();
    const isOnline = online();
    const fitsDevice = (prompt) => prompt.length + RULES.length <= maxChars;

    // ---------- the three ways to answer ----------
    async function viaDevice(prompt, allowedFiles, reason, layers) {
      const r = await od.generate({ prompt, system: RULES, schema: CHAT_SCHEMA, signal, onText: (t) => onText(partialAnswer(t)) });
      const parsed = r.json && typeof r.json.answer === "string"
        ? { answer: r.json.answer.trim(), citations: cleanCitations(r.json.citations) } : parseAnswer(r.text);
      return done({ answer: parsed.answer, citations: await verify(parsed.citations, data, allowedFiles), source: r.source, reason, layers });
    }
    /** The chat's cloud model (no tools). allowedFiles: what its prompt showed, so it can't verify the unseen. */
    async function viaCloud(prompt, allowedFiles, reason, layers) {
      if (!isOnline) return fail("network", "You're offline, and this question needs the cloud.", reason);
      onText("");
      let res = null;
      try {
        const model = await makeCloudModel({ systemInstruction: RULES,
          generationConfig: { responseMimeType: "application/json", responseSchema: CHAT_SCHEMA } });
        res = await model.generateContentStream({ contents: [{ role: "user", parts: [{ text: prompt }] }] }, { signal });
        // The SDK's response promise reads its own copy of the stream and rejects too if the stream fails.
        Promise.resolve(res?.response).catch(() => {});
        let text = "";
        for await (const chunk of res.stream) {
          text += typeof chunk?.text === "function" ? chunk.text() : "";
          onText(partialAnswer(text));
        }
        const final = await res.response;
        const parsed = parseAnswer(text || (typeof final?.text === "function" ? final.text() : ""));
        return done({ answer: parsed.answer, citations: await verify(parsed.citations, data, allowedFiles),
                      source: final?.inferenceSource ?? null, reason, layers });
      } catch (e) {
        onText("");
        const c = classifyError(e);
        return fail(c.kind, cloudMessage(c.kind), reason);
      }
    }
    async function viaTools(reason) {
      if (!isOnline) return fail("network", "You're offline, and this question needs a search across the repo.", reason);
      onText("");
      try {
        const r = await tools(q, loc, { data, structure, search, history, signal });
        return done({ answer: String(r.answer ?? "").trim(), citations: await verify(cleanCitations(r.citations), data, null),
                      source: r.source || null, reason, layers: ["tools"] });
      } catch (e) {
        onText("");
        const kind = e?.kind || classifyError(e).kind;
        return fail(kind, e?.message ? String(e.message).slice(0, 300) : cloudMessage(kind), reason);
      }
    }
    /** On-device first; if Nano throws, the cloud (unless noCloud), dropping partial text. */
    async function deviceThenCloud(prompt, allowedFiles, reason, layers, cloudRoute, noCloud) {
      try {
        return await viaDevice(prompt, allowedFiles, reason, layers);
      } catch (e) {
        const err = e instanceof OnDeviceError ? e : null;
        const kind = err?.kind || classifyError(e).kind;
        onText("");
        if (kind === "aborted" || signal?.aborted) return fail("aborted", "Stopped.", reason);
        if (noCloud) return fail(deviceKind(kind), `The on-device model couldn't answer (${err?.message || kind}).`, reason);
        const c = await cloudRoute();
        return viaCloud(c.prompt, c.files, REASONS.failed(failName(err, kind)), layers);
      }
    }

    // ---------- scope ----------
    out.scope = await decideScope(q, loc, structure, data, avail, od, signal);

    if (out.scope === "here") {
      const stop = await findStop(data, loc);
      let text = null;
      if (loc.file && typeof data.fileText === "function") { try { text = await data.fileText(loc.file); } catch { text = null; } }
      const ff = loc.file ? structure.fileFacts(loc.file) : null;
      const fileMeta = ff ? { language: ff.language, fileLines: ff.lines, stopTitle: stop?.title } : { stopTitle: stop?.title };
      const build = (max) => herePrompt({ question: q, loc, history, stop, fileText: text, fileMeta, maxChars: max });
      const dev = build(maxChars - RULES.length);
      const cloudRoute = async () => build(budgets.cloud);
      // "Fits" means the whole visible code made it in. Shrunk or dropped code would answer about lines Nano
      // never saw, so that's the "too long" row; without code text at all (offline, fetch failed) the stop
      // note and location are all there is, on either path.
      const covers = text === null || covered(dev.code, loc, text);
      const fits = fitsDevice(dev.prompt) && covers;
      const deviceOnly = privateMode || routing.here === "only_on_device";
      if (deviceOnly || !isOnline) {
        const reason = privateMode ? REASONS.private : REASONS.hereDevice;
        if (avail !== "available") {
          return privateMode ? fail("device_unavailable", privateUnavailable(avail), reason)
            : fail(isOnline ? "device_unavailable" : "network", isOnline ? `The on-device model isn't available here (${avail}).`
              : "You're offline and the on-device model isn't available here.", REASONS.unavailable(avail));
        }
        if (!fitsDevice(dev.prompt)) return fail("device_context_too_long", "This is too long to answer on this device.", reason);
        return deviceThenCloud(dev.prompt, dev.files, reason, [], cloudRoute, true);   // shrunk code is the best a device-only answer can do
      }
      if (routing.here === "only_in_cloud" || !fits) {
        const c = await cloudRoute();
        return viaCloud(c.prompt, c.files, routing.here === "only_in_cloud" && fits ? REASONS.cloudSetting : REASONS.tooLong, []);
      }
      if (avail !== "available") { const c = await cloudRoute(); return viaCloud(c.prompt, c.files, REASONS.unavailable(avail), []); }
      return deviceThenCloud(dev.prompt, dev.files, REASONS.hereDevice, [], cloudRoute, false);
    }

    // scope "repo"
    const layers = ["structure", "search"];
    let r = await retrieve(q, loc, { data, structure, search, budgetChars: budgets.device });
    let prompt = repoPrompt({ question: q, loc, history, context: r.context });
    if (!fitsDevice(prompt) && r.context) {
      // The rest of the prompt (question, history, location) took more than its share: retrieve again for what's left.
      const room = maxChars - RULES.length - (prompt.length - r.context.length);
      if (room > 200) { r = await retrieve(q, loc, { data, structure, search, budgetChars: room }); prompt = repoPrompt({ question: q, loc, history, context: r.context }); }
    }
    const allowed = new Set(r.refs.map(x => normPath(x.file)));
    const cloudRoute = async () => {
      const wide = await retrieve(q, loc, { data, structure, search, budgetChars: budgets.cloud });
      return { prompt: repoPrompt({ question: q, loc, history, context: wide.context }), files: new Set(wide.refs.map(x => normPath(x.file))) };
    };
    const deviceOnly = privateMode || routing.repo_retrieved === "only_on_device";
    if (deviceOnly || !isOnline) {
      const reason = privateMode ? REASONS.private : !isOnline ? REASONS.offline : REASONS.repoDevice;
      if (avail !== "available") return fail(privateMode ? "device_unavailable" : isOnline ? "device_unavailable" : "network",
        privateMode ? privateUnavailable(avail) : isOnline ? "The on-device model isn't available here." : "You're offline and the on-device model isn't available here.", reason);
      if (privateMode && r.needsTools) {
        return done({ answer: `I can't answer that privately: ${r.reason} Turn off private mode to let the cloud search the repo.`,
                      reason, layers, source: null });
      }
      if (!fitsDevice(prompt)) return fail("device_context_too_long", "This is too long to answer on this device.", reason);
      return deviceThenCloud(prompt, allowed, reason, layers, cloudRoute, true);
    }
    if (r.needsTools || !fitsDevice(prompt)) return viaTools(REASONS.tools);
    if (routing.repo_retrieved === "only_in_cloud") { const c = await cloudRoute(); return viaCloud(c.prompt, c.files, REASONS.cloudSetting, layers); }
    if (avail !== "available") { const c = await cloudRoute(); return viaCloud(c.prompt, c.files, REASONS.unavailable(avail), layers); }
    return deviceThenCloud(prompt, allowed, REASONS.repoDevice, layers, cloudRoute, false);
  }

  /** Every citation through checkCitation(); on-device answers may only cite files that were in the prompt. */
  async function verify(raw, data, allowedFiles) {
    const out = [];
    for (const c of cleanCitations(raw)) {
      const ref = { file: normPath(c.file), start_line: c.start_line, end_line: c.end_line };
      let res;
      try { res = await check(ref, data, allowedFiles ? { allowedFiles } : {}); }
      catch (e) { res = { verified: false, problem: `couldn't check: ${String(e?.message || e).slice(0, 120)}` }; }
      out.push({ ...ref, verified: res?.verified === true, problem: res?.verified === true ? null : (res?.problem || "not verified") });
    }
    return out;
  }

  return { ask };
}

/**
 * here or repo (SPEC.md "Chat panel", "Scope"): code first; only an ambiguous question asks Nano,
 * and only when Nano is available; otherwise "here".
 */
export async function decideScope(q, loc, structure, data, avail, od, signal) {
  if (!loc.file) return "repo";                          // nothing on screen to be "here" about
  if (REPO_WORDS.test(q)) return "repo";
  const modules = new Set((data?.index?.modules || []).map(m => m?.module).filter(Boolean));
  const file = normPath(loc.file);
  let inside = false;
  // module ids written plainly ("the doc module", "src/api")
  const words = new Set(q.split(/[\s`'"(),;:?!]+/).map(w => w.replace(/[./]+$/, "")).filter(Boolean));
  // A plain word counts as a module only when it's clearly one ("the doc module", "doc/", "src/api"),
  // so "this doc comment" doesn't send the question to the whole repo.
  for (const m of modules) {
    if (m.length < 3 || !words.has(m)) continue;
    const e = m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const clear = m.includes("/") || new RegExp(`(?:^|\\s)${e}/|\\b(?:module|package|folder|directory)\\s+\x60?${e}\\b|\\b${e}\x60?\\s+(?:module|package|folder|directory)\\b`, "i").test(q);
    if (!clear) continue;
    if (m !== loc.module) return "repo";
    inside = true;
  }
  for (const { name, kind } of extractNames(q)) {
    if (modules.has(name) || modules.has(normPath(name))) {
      if ((modules.has(name) ? name : normPath(name)) !== loc.module) return "repo";
      inside = true; continue;
    }
    if (kind === "path" || kind === "dir") {
      const p = normPath(name);
      if (p === file || file.endsWith("/" + p)) { inside = true; continue; }
      return "repo";
    }
    if (structure.findSymbol(name, { file }).length) { inside = true; continue; }   // on screen, however common the name
    if (structure.findSymbol(name).length) return "repo";
  }
  if (inside || HERE_WORDS.test(q)) return "here";
  if (avail !== "available") return "here";
  const timer = AbortSignal.timeout(SCOPE_TIMEOUT_MS);
  const both = signal ? AbortSignal.any([signal, timer]) : timer;
  try {
    const r = await od.generate({ prompt: scopePrompt(q, loc), schema: SCOPE_SCHEMA, signal: both });
    return r.json === "repo" ? "repo" : "here";
  } catch { return "here"; }
}

/** The tour stop the reader is on, from the module's part or the index's flows; null if unknown. */
export async function findStop(data, loc) {
  const t = loc?.tour;
  if (!t || !Number.isInteger(t.stop) || t.stop < 1) return null;
  try {
    if (t.kind === "flow") return Number.isInteger(t.flow) ? data.index.flows?.[t.flow]?.stops?.[t.stop - 1] || null : null;
    const module = t.module ?? loc.module;
    if (!module || typeof data.part !== "function") return null;
    const part = await data.part(module);
    return part?.tour?.stops?.[t.stop - 1] || null;
  } catch { return null; }
}

/** Did the prompt's code cover the visible lines (clamped to the file)? */
function covered(code, loc, text) {
  if (!code) return false;
  const n = String(text).split("\n").length - (String(text).endsWith("\n") ? 1 : 0);
  const v = loc.visible && Number.isInteger(loc.visible.start) && Number.isInteger(loc.visible.end) ? loc.visible : { start: 1, end: 120 };
  return code.start <= Math.max(1, Math.min(v.start, n)) && code.end >= Math.min(v.end, n);
}
/** History answers and questions on one line each, so they can't fake a QUESTION header. */
function oneLineHistory(h) {
  return (Array.isArray(h) ? h : []).map(t => ({ q: String(t?.q ?? "").replace(/\s+/g, " "), a: String(t?.a ?? "").replace(/\s+/g, " ") }));
}
/** classifyError's vocabulary where it has one. */
function deviceKind(kind) {
  return ({ too_long: "device_context_too_long", unavailable: "device_unavailable", not_ready: "device_unavailable" })[kind] || `device_${kind}`;
}
const GENERIC = new Set(["Error", "AIError", "FirebaseError", "OnDeviceError", "TypeError"]);
function failName(err, kind) { return err?.errorName && !GENERIC.has(err.errorName) ? err.errorName : kind; }

function privateUnavailable(avail) {
  return `Private mode answers only on this device, and the on-device model isn't available here (${avail}).`;
}
function cloudMessage(kind) {
  return ({
    daily_quota: "The cloud's free daily quota is used up. Try again tomorrow, or ask about the code on screen.",
    rate_limit: "The cloud is busy. Try again in a minute.",
    app_check: "This page couldn't prove it's the real app (App Check).",
    not_enabled: "The cloud AI isn't enabled for this project.",
    network: "Couldn't reach the cloud. Check the connection.",
    server: "The cloud model is overloaded. Try again shortly.",
    aborted: "Stopped.",
  })[kind] || "The cloud couldn't answer.";
}

const instance = createRouter();
/** SPEC.md "Interfaces (A3)" §8. */
export const ask = instance.ask;
