// web/src/ondevice/index.js — the on-device wrapper (Ashish's own API, not in "Interfaces (A3)").
// Gemini Nano in Chrome, always through Firebase AI Logic (AGENTS.md section 0): a GenerativeModel with
// mode ONLY_ON_DEVICE. The router (web/src/chat/router.js) calls generate() and retries in the cloud itself
// when it throws. This module never returns a cloud answer: private mode relies on that.
//
//   availability()          → "available" | "downloadable" | "downloading" | "unavailable"
//   prepare(onProgress)     → downloads Nano with progress 0..1; call it from a click (user activation)
//   generate({prompt, system, schema, signal, onText}) → {text, json, source: "on_device", ms, firstMs}
//   errors                  → OnDeviceError {kind, errorName, message}; kinds in KINDS below
//
// SDK facts, checked on 2026-11-28 in the installed @firebase/ai 3.1.0 (firebase 13.4.0),
// node_modules/@firebase/ai/dist, and the docs:
//   - ai-public.d.ts:2349 OnDeviceParams {createOptions?, promptOptions?}; :1748 LanguageModelCreateOptions
//     (expectedInputs, expectedOutputs, initialPrompts, signal, monitor); :1815 LanguageModelPromptOptions
//     {responseConstraint}. https://firebase.google.com/docs/ai-logic/hybrid/web/configuration-options
//   - esm/index.esm.js ChromeAdapterImpl keeps a *reference* to our onDeviceParams (constructor) and reads
//     createOptions / promptOptions on every call (createSession → LanguageModel.create(createOptions),
//     session.promptStreaming(contents, promptOptions)). So one long-lived model is reused and the
//     per-call system prompt, schema and abort signal are set on that object just before each call.
//     Calls run one at a time, and the next call waits (up to SETTLE_MS) for the SDK's own promises from
//     the previous one to settle, so a timed-out call can't pick up the next call's options. Even if it
//     did, its session was created with its own signal, which is aborted by then.
//   - createSession holds the last session ("Holds session reference, so model isn't unloaded from
//     memory"). A long-lived model may avoid some of the ~17 s cold starts in Issue #52; not measured.
//   - The SDK forwards promptOptions to Chrome unchanged. Chrome's Prompt API takes `signal` in the
//     prompt options and in create options (https://developer.chrome.com/docs/ai/prompt-api, "Stop a
//     prompt"). The TypeScript type doesn't list it, so we also stop reading the stream on abort.
//   - ai-public.d.ts:1118 initializeDeviceModel(onDownloadProgress), progress 0..1. It ends with
//     `await this.chromeAdapter.downloadPromise` (index.esm.js GenerativeModel.initializeDeviceModel), so it
//     waits for the whole download; prepare() races it against the caller's signal. If the model isn't
//     built yet when the click comes, prepare() calls LanguageModel.create({monitor}) itself (the Prompt
//     API's download, https://developer.chrome.com/docs/ai/prompt-api "Model download"), so the download
//     starts inside the click's user-activation window; no prompt is sent.
//   - ONLY_ON_DEVICE still calls the cloud when no Chrome adapter exists (callCloudOrDevice:
//     `if (!chromeAdapter) return inCloudCall()`), so generate() checks availability first and rejects any
//     answer whose response.inferenceSource isn't "on_device".
//   - systemInstruction and generationConfig never reach Nano (SPEC.md "Verified SDK facts"): the system
//     text goes in createOptions.initialPrompts with role "system".
//
// From the spike runs on Ashish's Mac (Issue #52):
//   - input over the limit fails fast with QuotaExceededError "The input is too large." → kind too_long;
//   - with JSON output Nano sometimes loops on whitespace until "The response exceeded output limits and
//     was truncated." (4 minutes) → we stop it early (RUNAWAY_WHITESPACE, STALL_MS) as kind runaway.
import { classifyError } from "../ai/quota.js";
import { DEFAULTS } from "../firebase/settings.js";

export const KINDS = Object.freeze({
  unavailable: "unavailable",   // no Prompt API, Nano can't run here, or ?ondevice=off
  not_ready: "not_ready",       // Nano is downloadable or still downloading
  too_long: "too_long",         // the prompt is over device_max_input_chars, or Nano said "input is too large"
  runaway: "runaway",           // the answer turned into whitespace or hit Nano's output limit
  timeout: "timeout",           // no first words in time, no new words in time, or the whole answer too slow
  bad_json: "bad_json",         // a schema was given but the answer wasn't valid JSON
  aborted: "aborted",           // the caller's signal fired
  failed: "failed",             // anything else, including an answer that didn't come from the device
});

export class OnDeviceError extends Error {
  /** @param {string} kind one of KINDS @param {string} message @param {unknown} [cause] */
  constructor(kind, message, cause) {
    super(message);
    this.name = "OnDeviceError";
    this.kind = kind;
    /** The original error's name (e.g. "QuotaExceededError"), for the router's badge reason. */
    this.errorName = cause && typeof cause === "object" && "name" in cause ? String(cause.name) : null;
    if (cause !== undefined) this.cause = cause;
  }
}

// Time limits. Warm Nano answers in 12-26 s and starts in ~4.6 s; cold, ~17 s to the first words (#52).
export const FIRST_CHUNK_MS = 45_000;
export const TOTAL_MS = 90_000;
export const STALL_MS = 10_000;            // after the first words, no new non-whitespace text for this long
export const RUNAWAY_WHITESPACE = 200;     // this many whitespace characters in a row: the #52 loop
export const SETTLE_MS = 2_000;            // how long the next call waits for the last call's SDK promises

// availability() must be asked with the same options as create() (Chrome's Prompt API rule).
const EXPECTED = Object.freeze({
  expectedInputs: [{ type: "text", languages: ["en"] }],
  expectedOutputs: [{ type: "text", languages: ["en"] }],
});
const STATES = new Set(["available", "downloadable", "downloading", "unavailable"]);

async function defaultMakeModel(onDeviceParams) {
  const fb = await import("../firebase/index.js");
  const { getGenerativeModel, InferenceMode } = await import("firebase/ai");
  return getGenerativeModel(fb.ai, { mode: InferenceMode.ONLY_ON_DEVICE, onDeviceParams });
}
async function defaultMaxInputChars() {
  try {
    const fb = await import("../firebase/index.js");
    return fb.setting("device_max_input_chars");
  } catch { return DEFAULTS.device_max_input_chars; }
}
/** Resolves after ms; rejects at once if signal is (or becomes) aborted. Leaves no listener behind. */
function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason); return; }
    const onAbort = () => { clearTimeout(t); reject(signal.reason); };
    const t = setTimeout(() => { signal?.removeEventListener("abort", onAbort); resolve(); }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
/** A promise that rejects when signal aborts (never settles without one), plus its cleanup. */
function abortPromise(signal, makeError) {
  if (!signal) return { promise: new Promise(() => {}), done: () => {} };
  let onAbort;
  const promise = new Promise((_, reject) => {
    onAbort = () => reject(makeError(signal.reason));
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
  });
  promise.catch(() => {});
  return { promise, done: () => signal.removeEventListener("abort", onAbort) };
}
const stopped = (reason) => new OnDeviceError(KINDS.aborted, "Stopped.", reason);

/**
 * Builds a wrapper. Tests pass fakes; the app uses the default instance exported below.
 * @param {object} [deps]
 * @param {() => any} [deps.languageModel]   returns Chrome's LanguageModel (or undefined)
 * @param {(params: object) => Promise<any>} [deps.makeModel]  builds the ONLY_ON_DEVICE GenerativeModel
 * @param {() => Promise<number>|number} [deps.maxInputChars]
 * @param {() => string} [deps.search]        location.search, for ?ondevice=off
 * @param {{firstChunkMs?: number, totalMs?: number, stallMs?: number, pollMs?: number, settleMs?: number}} [deps.limits]
 */
export function createOnDevice(deps = {}) {
  const getLM = deps.languageModel || (() => (typeof self !== "undefined" ? self.LanguageModel : undefined));
  const makeModel = deps.makeModel || defaultMakeModel;
  const maxChars = deps.maxInputChars || defaultMaxInputChars;
  const search = deps.search || (() => (typeof location !== "undefined" ? location.search : ""));
  const lim = { firstChunkMs: FIRST_CHUNK_MS, totalMs: TOTAL_MS, stallMs: STALL_MS, pollMs: 1000,
                settleMs: SETTLE_MS, ...deps.limits };

  const params = { createOptions: { ...EXPECTED }, promptOptions: {} };
  let modelPromise = null, builtModel = null;
  const model = () => (modelPromise ??= Promise.resolve(makeModel(params))
    .then(m => { builtModel = m; return m; })
    .catch(e => { modelPromise = null; throw e; }));
  let queue = Promise.resolve();

  // ?ondevice=off is a dev switch (plan.md section 6). Vite sets import.meta.env.DEV to false in
  // production builds; in Node tests import.meta.env is undefined, so the switch works there.
  const devSwitch = !(typeof import.meta.env === "object" && import.meta.env !== null && import.meta.env.DEV === false);
  function switchedOff() {
    if (!devSwitch) return false;
    try { return new URLSearchParams(search()).get("ondevice") === "off"; } catch { return false; }
  }

  /** @returns {Promise<"available"|"downloadable"|"downloading"|"unavailable">} never throws */
  async function availability() {
    if (switchedOff()) return "unavailable";
    const LM = getLM();
    if (!LM || typeof LM.availability !== "function") return "unavailable";
    let a;
    try {
      a = await LM.availability({ ...EXPECTED });
      a = STATES.has(a) ? a : "unavailable";
    } catch { return "unavailable"; }
    // Build the model now, so prepare() can call initializeDeviceModel at once inside the click's
    // user-activation window instead of after two module loads. Building it downloads nothing.
    if (a !== "unavailable") model().catch(() => {});
    return a;
  }

  /**
   * Downloads Nano. Call it only from a click or key press: Chrome refuses a download without user
   * activation. Resolves when Nano is "available"; rejects with OnDeviceError.
   * @param {(progress: number) => void} [onProgress] 0..1
   * @param {{signal?: AbortSignal}} [opts]
   */
  async function prepare(onProgress, opts = {}) {
    const { signal } = opts;
    if (signal?.aborted) throw stopped(signal.reason);
    const report = (p) => { try { onProgress?.(Math.max(0, Math.min(1, Number(p) || 0))); } catch { /* UI callback */ } };
    const stop = abortPromise(signal, stopped);
    try {
      let a = await Promise.race([availability(), stop.promise]);
      if (a === "available") { report(1); return; }
      if (a === "unavailable") throw new OnDeviceError(KINDS.unavailable, "The on-device model isn't available in this browser.");
      try {
        // Chrome allows a download only for a few seconds after the click, so nothing slow may come first.
        // availability() builds the model ahead of time; if that hasn't happened (or failed), start the
        // download with Chrome's own create() right here, still on-device, and let the model load later.
        let download;
        if (builtModel) download = builtModel.initializeDeviceModel(report);
        else {
          const LM = getLM();
          download = Promise.resolve(LM.create({ ...EXPECTED,
            monitor: (mon) => mon.addEventListener("downloadprogress", (e) => report(e.loaded)) }))
            .then((session) => { try { session?.destroy?.(); } catch { /* fine */ } });
          model().catch(() => {});
        }
        download.catch?.(() => {});
        await Promise.race([download, stop.promise]);
      } catch (e) { throw toOnDeviceError(e); }
      // initializeDeviceModel has waited for the download; confirm with Chrome.
      while ((a = await availability()) !== "available") {
        if (a === "unavailable") throw new OnDeviceError(KINDS.unavailable, "The on-device model couldn't be downloaded.");
        try { await sleep(lim.pollMs, signal); } catch (e) { throw stopped(e); }
      }
      report(1);
    } finally { stop.done(); }
  }

  /**
   * One self-contained prompt to Nano, streamed. Calls run one at a time.
   * @param {object} req
   * @param {string} req.prompt
   * @param {string} [req.system]       rules for Nano (sent as the system initial prompt)
   * @param {object} [req.schema]       JSON Schema: sets responseConstraint and parses the answer
   * @param {AbortSignal} [req.signal]
   * @param {(textSoFar: string) => void} [req.onText]  streaming updates
   * @returns {Promise<{text: string, json: any, source: "on_device", ms: number, firstMs: number|null}>}
   */
  function generate(req = {}) {
    const inflight = [];                // the SDK's own promises for this call
    const turn = queue;
    const run = (async () => {
      const wait = abortPromise(req.signal, stopped);
      try { await Promise.race([turn, wait.promise]); } finally { wait.done(); }
      return generateNow(req, inflight);
    })();
    // The next call starts once this one is done and its SDK promises have settled (or SETTLE_MS passed).
    queue = run.catch(() => {}).then(() => Promise.race([Promise.allSettled(inflight), sleep(lim.settleMs)])).then(() => {});
    return run;
  }

  async function generateNow({ prompt, system = "", schema = null, signal, onText }, inflight) {
    if (signal?.aborted) throw stopped(signal.reason);
    if (typeof prompt !== "string" || !prompt.trim()) throw new OnDeviceError(KINDS.failed, "The prompt is empty.");

    const t0 = Date.now();
    const ctl = new AbortController();
    let why = null;                     // set when the answer is stopped, by us or by the caller
    const stop = (kind, message, cause) => { if (!why) { why = new OnDeviceError(kind, message, cause); ctl.abort(why); } };
    const onCallerAbort = () => stop(KINDS.aborted, "Stopped.", signal.reason);
    signal?.addEventListener("abort", onCallerAbort, { once: true });
    if (signal?.aborted) onCallerAbort();
    const aborted = abortPromise(ctl.signal, () => why);
    let total = null, first = null, stall = null, trail = 0;
    const clearTimers = () => { clearTimeout(total); clearTimeout(first); clearTimeout(stall); };

    try {
      const a = await Promise.race([availability(), aborted.promise]);
      if (a === "unavailable") throw new OnDeviceError(KINDS.unavailable, "The on-device model isn't available in this browser.");
      if (a !== "available") throw new OnDeviceError(KINDS.not_ready, `The on-device model is ${a}.`);
      const limit = Number(await Promise.race([maxChars(), aborted.promise])) || DEFAULTS.device_max_input_chars;
      const size = prompt.length + (system ? system.length : 0);
      if (size > limit) throw new OnDeviceError(KINDS.too_long, `The prompt is ${size} characters; the on-device limit is ${limit}.`);

      total = setTimeout(() => stop(KINDS.timeout, `The on-device answer took over ${lim.totalMs / 1000} s.`), lim.totalMs);
      first = setTimeout(() => stop(KINDS.timeout, `The on-device model didn't start answering within ${lim.firstChunkMs / 1000} s.`), lim.firstChunkMs);
      const armStall = () => {
        clearTimeout(stall);
        stall = setTimeout(() => trail > 0
          ? stop(KINDS.runaway, "The on-device answer turned into blank output.")
          : stop(KINDS.timeout, `The on-device answer stopped for over ${lim.stallMs / 1000} s.`), lim.stallMs);
      };

      params.createOptions = { ...EXPECTED, signal: ctl.signal,
        ...(system ? { initialPrompts: [{ role: "system", content: [{ type: "text", value: system }] }] } : {}) };
      params.promptOptions = { signal: ctl.signal, ...(schema ? { responseConstraint: schema } : {}) };

      const m = await Promise.race([model(), aborted.promise]);
      const call = m.generateContentStream({ contents: [{ role: "user", parts: [{ text: prompt }] }] });
      const responseOf = Promise.resolve(call).then(r => r?.response);
      responseOf.catch(() => {});     // whichever way the race below goes, the response's error is handled
      inflight.push(call, responseOf);
      const res = await Promise.race([call, aborted.promise]);

      let text = "", firstMs = null;
      const it = res.stream[Symbol.asyncIterator]();
      try {
        for (;;) {
          const step = await Promise.race([it.next(), aborted.promise]);
          if (step.done) break;
          const piece = typeof step.value?.text === "function" ? step.value.text() : "";
          if (!piece) continue;
          if (firstMs === null) { firstMs = Date.now() - t0; clearTimeout(first); }
          text += piece;
          const blank = piece.length - piece.trimEnd().length;    // whitespace at the end of this piece
          if (blank === piece.length) trail += blank;
          else { trail = blank; armStall(); }
          if (trail >= RUNAWAY_WHITESPACE) stop(KINDS.runaway, "The on-device answer turned into blank output.");
          if (why) throw why;
          try { onText?.(text); } catch { /* UI callback */ }
        }
      } finally {
        if (why) Promise.resolve(it.return?.()).catch(() => {});
      }
      const final = await Promise.race([responseOf, aborted.promise]);
      if (final?.inferenceSource !== "on_device") {
        throw new OnDeviceError(KINDS.failed, `The answer didn't come from the device (inferenceSource: ${final?.inferenceSource ?? "missing"}).`);
      }
      let json = null;
      if (schema) {
        try { json = JSON.parse(text); }
        catch (e) { throw new OnDeviceError(KINDS.bad_json, "The on-device answer wasn't valid JSON.", e); }
      }
      return { text, json, source: "on_device", ms: Date.now() - t0, firstMs };
    } catch (e) {
      if (e instanceof OnDeviceError) throw e;
      if (why) throw why;
      throw toOnDeviceError(e);
    } finally {
      clearTimers();
      aborted.done();
      signal?.removeEventListener("abort", onCallerAbort);
      params.createOptions = { ...EXPECTED };
      params.promptOptions = {};
    }
  }

  return { availability, prepare, generate };
}

/** Maps an SDK or Chrome error to an OnDeviceError. Exported for the router's tests. */
export function toOnDeviceError(e) {
  if (e instanceof OnDeviceError) return e;
  const msg = String(/** @type {any} */ (e)?.message || e || "");
  const { kind } = classifyError(e);
  if (kind === "device_unavailable") return new OnDeviceError(KINDS.unavailable, "The on-device model isn't available in this browser.", e);
  if (kind === "aborted") return new OnDeviceError(KINDS.aborted, "Stopped.", e);
  // classifyError's own kind for a runaway answer (Issue #65, PR #71).
  if (kind === "device_output_limit") return new OnDeviceError(KINDS.runaway, "The on-device answer hit its output limit.", e);
  if (kind === "device_context_too_long") {
    // Same error name for both directions (#52): "The input is too large." vs
    // "The response exceeded output limits and was truncated." Kept until PR #71 is on main, which
    // gives the second one its own kind (device_output_limit, above).
    if (/output limit|truncated/i.test(msg)) return new OnDeviceError(KINDS.runaway, "The on-device answer hit its output limit.", e);
    return new OnDeviceError(KINDS.too_long, "The prompt is too long for the on-device model.", e);
  }
  return new OnDeviceError(KINDS.failed, `The on-device model failed: ${msg.slice(0, 200)}`, e);
}

// The app's instance. Nothing touches Firebase or Chrome until the first call.
const instance = createOnDevice();
export const availability = instance.availability;
export const prepare = instance.prepare;
export const generate = instance.generate;
