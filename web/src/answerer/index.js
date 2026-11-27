// Layer 3: the cloud answerer (SPEC.md "Interfaces (A3)" §7, "Chat panel"). Cloud function calling
// over Layer 1 (StructureIndex), Layer 2 (SearchIndex) and read_lines at index.commit. Called by
// Ashish's router (web/src/chat/router.js); the router verifies citations with checkCitation().
//
// Function calling, checked on 2026-11-27 against https://firebase.google.com/docs/ai-logic/function-calling
// and the installed @firebase/ai 3.1.0 (firebase 13.4.0), node_modules/@firebase/ai/dist:
//   - ai-public.d.ts:873  FunctionDeclarationsTool {functionDeclarations?: FunctionDeclaration[]} (max 64);
//     :842 FunctionDeclaration {name, description, parameters?: ObjectSchema | ObjectSchemaRequest};
//     :2332 ObjectSchemaRequest {type: 'object', ...}: plain JSON schema objects are accepted.
//     Tools go on the model (cloudModel(..., {tools})); GenerativeModel.generateContent merges
//     this.tools / toolConfig / systemInstruction / generationConfig into every request (esm/index.esm.js,
//     class GenerativeModel, generateContent).
//   - :592 EnhancedGenerateContentResponse.functionCalls(): FunctionCall[] | undefined (throws if blocked);
//     :773 FunctionCall {id?, name, args}; :896 FunctionResponse {id?, name, response: object, parts?};
//     :914 FunctionResponsePart {functionResponse}. We keep the history ourselves as Content[]
//     (:481 Content {role, parts}); the SDK's VALID_PARTS_PER_ROLE (index.esm.js ~3033) allows
//     functionResponse parts in role "user" and functionCall/thoughtSignature parts in role "model".
//     The model turn is echoed back verbatim (candidates[0].content), so Gemini's thoughtSignature
//     parts survive; the SDK strips its client-side `type` field on the wire (stripPartType).
//   - :1123 generateContent(request, singleRequestOptions?); :2826 SingleRequestOptions.signal:
//     abort() cancels the HTTP request and throws an AbortError (makeRequest, AbortSignal.any).
//   - :613 response.inferenceSource. createEnhancedContentResponse() defaults it to IN_CLOUD and
//     callCloudOrDevice() returns IN_CLOUD when the model has no chrome adapter (cloudModel() passes no
//     mode), so the SDK always sets it here. The "in_cloud" fallback below is only for test fakes.
// Not verified with a real call yet: whether Gemini accepts responseSchema together with function
// declarations. So the tool rounds ask for JSON in the prompt and parse it robustly, and only the final
// tool-free call (no tools on that model) uses responseMimeType + responseSchema.
//
// Not routed through web/src/ai/limiter.js: that is the Studio's batch limiter (15-60 s back-off).
// A reader is waiting here, so errors surface at once as AnswerError {kind, message} via classifyError.

import { AnswerError } from "../ai/errors.js";
import { classifyError } from "../ai/quota.js";
import { usageOf } from "../ai/usage.js";
import { DEFAULTS } from "../firebase/settings.js";
import { makeToolbox, toolsParam } from "./tools.js";
import { ANSWER_SCHEMA, systemInstruction, userPrompt, finalPrompt, parseAnswer } from "./prompt.js";

export const MAX_CALLS_PER_ROUND = 8;

/** @typedef {{file: string, start_line: number, end_line: number}} Ref */
/** @typedef {object} CloudAnswer
 * @property {string} answer
 * @property {Ref[]} citations          raw; the router verifies them
 * @property {{name: string, args: object, ms: number}[]} toolCalls
 * @property {"in_cloud"} source        from response.inferenceSource
 * @property {string} model
 * @property {number} ms
 * @property {{input: number, output: number}|null} usage */

const MESSAGES = {
  network: "The cloud answer needs a connection. You seem to be offline; try again when you're back online.",
  daily_quota: "The cloud model's free daily quota is used up. It resets at midnight Pacific time.",
  aborted: "The question was cancelled.",
  app_check: "The cloud refused the request because this site couldn't be verified (App Check).",
  not_enabled: "The cloud AI service isn't enabled for this project.",
  server: "The cloud model is busy or failed. Try again in a moment.",
};

const TIMEOUT_RE = /Timeout has expired/i;

function toAnswerError(e) {
  if (e instanceof AnswerError) return e;
  const c = classifyError(e);
  // The SDK's own 180 s request timeout (an AbortError "Timeout has expired.") is a slow server, not
  // being offline. classifyError() currently says "network" for it; map it here so the reader isn't
  // told to reconnect.
  const kind = c.kind === "network" && e?.name === "AbortError" && TIMEOUT_RE.test(String(e?.message || "")) ? "server" : c.kind;
  let msg = MESSAGES[kind];
  if (kind === "rate_limit") msg = `Too many questions in a short time. Try again in ${Math.ceil(c.retryAfterS ?? 60)} seconds.`;
  // Never pass raw SDK text through (it can hold URLs, the project id and error details).
  if (!msg) msg = `The cloud answer failed${c.status ? ` (status ${c.status})` : ""}. Try again in a moment.`;
  return new AnswerError(kind, msg);
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw new AnswerError("aborted", MESSAGES.aborted);
}

function functionCallsOf(resp) {
  if (typeof resp?.functionCalls === "function") return resp.functionCalls() || [];
  const parts = resp?.candidates?.[0]?.content?.parts || [];
  return parts.filter(p => p?.functionCall).map(p => p.functionCall);
}

function textOf(resp) {
  if (typeof resp?.text === "function") return resp.text() || "";
  return (resp?.candidates?.[0]?.content?.parts || []).filter(p => typeof p?.text === "string" && !p.thought).map(p => p.text).join("");
}

function modelName(model, resp) {
  const m = typeof model?.model === "string" ? model.model.replace(/^.*models\//, "") : "";
  return m || resp?.modelVersion || "unknown";
}

async function defaultMakeModel(params) {
  const fb = await import("../firebase/index.js");
  return fb.cloudModel("answerer", params);
}
async function defaultMaxToolCalls() {
  const fb = await import("../firebase/index.js");
  return fb.setting("answerer_max_tool_calls");
}

/** Stop title and file metadata for the location block; best effort, never throws. */
async function locationExtra(loc, data, toolbox) {
  const extra = { stopTitle: null, fileLines: null, language: null };
  try {
    if (loc?.file && toolbox.files.has(loc.file)) extra.fileLines = toolbox.files.get(loc.file).lines;
    const t = loc?.tour;
    if (t && Number.isInteger(t.stop)) {
      const tour = t.kind === "flow" ? data.index?.flows?.[t.flow] : (t.module ? (await data.part(t.module))?.tour : null);
      extra.stopTitle = tour?.stops?.[t.stop - 1]?.title || null;
    }
  } catch { /* the block is still useful without these */ }
  return extra;
}

/**
 * Function calling over Layers 1-2 and read_lines(file, start, end) (1-based, inclusive) at commit, at most
 * setting("answerer_max_tool_calls") rounds. Throws AnswerError {kind, message}, kind from classifyError().
 *
 * Test-only extras (not part of the A3 contract): makeModel(params) returns a GenerativeModel-like object
 * (default: cloudModel("answerer", params)); maxToolCalls overrides the setting; log(line) receives one
 * line per model call, each carrying inferenceSource.
 *
 * @param {string} question
 * @param {object} location  ReaderLocation
 * @param {{data: object, structure: object, search: object, history?: {q: string, a: string}[],
 *          signal?: AbortSignal, makeModel?: (params: object) => object|Promise<object>,
 *          maxToolCalls?: number, log?: (line: string) => void}} opts
 * @returns {Promise<CloudAnswer>}
 */
export async function answerWithTools(question, location, opts) {
  const t0 = Date.now();
  const { data, structure, search, history = [], signal } = opts || {};
  const log = typeof opts?.log === "function" ? opts.log : () => {};
  const makeModel = opts?.makeModel || defaultMakeModel;
  try {
    throwIfAborted(signal);
    if (typeof navigator !== "undefined" && navigator.onLine === false) throw new AnswerError("network", MESSAGES.network);
    if (!data || !structure || !search) throw new AnswerError("other", "The answerer needs data, structure and search.");

    let maxRounds = opts?.maxToolCalls ?? (opts?.makeModel ? DEFAULTS.answerer_max_tool_calls : await defaultMaxToolCalls());
    maxRounds = Number.isInteger(maxRounds) && maxRounds >= 0 ? maxRounds : DEFAULTS.answerer_max_tool_calls;

    const toolbox = await makeToolbox({ data, structure, search });
    const extra = await locationExtra(location, data, toolbox);
    const system = systemInstruction();
    const toolModel = await makeModel({ tools: toolsParam(), systemInstruction: system });

    const toolCalls = [], transcript = [];
    let usage = null, source = null, model = null, calls = 0;
    const addUsage = (resp) => {
      const u = usageOf(resp);
      if (u) usage = { input: (usage?.input || 0) + u.input, output: (usage?.output || 0) + u.output };
    };
    async function call(m, request, label) {
      throwIfAborted(signal);
      const result = await m.generateContent(request, signal ? { signal } : undefined);
      throwIfAborted(signal);
      const resp = result?.response ?? result;
      calls++;
      addUsage(resp);
      source = resp?.inferenceSource || "in_cloud";
      model = modelName(m, resp);
      log(`answerer ${label} call ${calls}: model=${model} inferenceSource=${source}`);
      return resp;
    }
    const done = (parsed) => ({
      answer: parsed.answer, citations: parsed.citations, toolCalls,
      source, model, ms: Date.now() - t0, usage,
    });

    async function finalAnswer() {
      const finalModel = await makeModel({
        systemInstruction: system,
        generationConfig: { responseMimeType: "application/json", responseSchema: ANSWER_SCHEMA },
      });
      const text = finalPrompt(question, location, history, extra, transcript);
      const resp = await call(finalModel, { contents: [{ role: "user", parts: [{ text }] }] }, "final (no tools)");
      const parsed = parseAnswer(textOf(resp));
      if (!parsed.answer) throw new AnswerError("other", "The cloud model returned an empty answer.");
      return done(parsed);
    }

    if (maxRounds === 0) return await finalAnswer();
    const contents = [{ role: "user", parts: [{ text: userPrompt(question, location, history, extra) }] }];
    for (let round = 0; ; round++) {
      const resp = await call(toolModel, { contents }, `round ${round + 1}`);
      const fcs = functionCallsOf(resp);
      if (!fcs.length) {
        const parsed = parseAnswer(textOf(resp));
        return parsed.answer ? done(parsed) : await finalAnswer();
      }
      // One round = one model turn that asked for tools. Answer every call (Gemini expects one
      // functionResponse per functionCall), refusing any past MAX_CALLS_PER_ROUND.
      const responses = [];
      for (let i = 0; i < fcs.length; i++) {
        throwIfAborted(signal);
        const fc = fcs[i] || {};
        const name = String(fc.name || ""), args = fc.args && typeof fc.args === "object" ? fc.args : {};
        let result;
        if (i >= MAX_CALLS_PER_ROUND) result = `Error: at most ${MAX_CALLS_PER_ROUND} tool calls per turn; ask again in the next turn.`;
        else {
          const ts = Date.now();
          result = await toolbox.runTool(name, args);
          toolCalls.push({ name, args, ms: Date.now() - ts });
          transcript.push({ name, args, result });
        }
        responses.push({ functionResponse: { name, response: { result }, ...(fc.id ? { id: fc.id } : {}) } });
      }
      const modelContent = resp?.candidates?.[0]?.content?.parts?.length
        ? resp.candidates[0].content
        : { role: "model", parts: fcs.map(fc => ({ functionCall: fc })) };
      contents.push({ role: "model", parts: modelContent.parts }, { role: "user", parts: responses });
      log(`answerer round ${round + 1}: ${fcs.length} tool call(s): ${fcs.map(f => f?.name).join(", ")}`);
      if (round + 1 >= maxRounds) return await finalAnswer();
    }
  } catch (e) {
    // Any failure after the reader cancelled is a cancel, whatever reason abort() was given.
    if (signal?.aborted) throw new AnswerError("aborted", MESSAGES.aborted);
    throw toAnswerError(e);
  }
}
