// A scripted fake GenerativeModel for the Layer 3 tests. web/src/fakes/models.js can't return function
// calls, so this local helper does, with the same response shape as @firebase/ai 3.1.0 where it
// matters: {response} with text(), functionCalls(), candidates[0].content, inferenceSource and
// usageMetadata. Errors reuse makeFakeError() from fakes/models.js, so classifyError() sees real shapes.
import { makeFakeError } from "../../src/fakes/models.js";

const USAGE = { promptTokenCount: 100, candidatesTokenCount: 20, totalTokenCount: 120 };

/** A model turn that asks for tools: [{name, args}] */
export function callsTurn(calls, o = {}) { return { calls, ...o }; }
/** A model turn with text (usually the JSON answer). */
export function textTurn(text, o = {}) { return { text: typeof text === "string" ? text : JSON.stringify(text), ...o }; }
/** A model turn that throws a classifyError kind, or the given error object as it is. */
export function errorTurn(kind) { return { error: kind }; }

function response(step, source) {
  const parts = step.calls
    ? [{ thoughtSignature: "sig-123" }, ...step.calls.map(c => ({ functionCall: { name: c.name, args: c.args || {} } }))]
    : [{ text: step.text ?? "" }];
  const usage = step.usage === null ? null : (step.usage || USAGE);
  return {
    candidates: [{ index: 0, content: { role: "model", parts } }],
    inferenceSource: step.source === undefined ? source : step.source,
    ...(usage ? { usageMetadata: usage } : {}),
    text: () => parts.filter(p => typeof p.text === "string").map(p => p.text).join(""),
    functionCalls: () => {
      const fc = parts.filter(p => p.functionCall).map(p => p.functionCall);
      return fc.length ? fc : undefined;
    },
  };
}

/**
 * @param {object[]} script  steps, consumed in order; when exhausted, `repeat` (if given) is used
 * @param {{source?: string, name?: string, repeat?: object, delayMs?: number, onCall?: Function}} [o]
 */
export function scriptedModel(script, o = {}) {
  const steps = [...script];
  const calls = [];
  return {
    model: o.name ?? "models/fake-answerer",
    calls,
    async generateContent(request, options) {
      calls.push({ request: structuredClone(request), options });
      o.onCall?.(calls.length, options);
      if (o.delayMs) await new Promise(r => setTimeout(r, o.delayMs));
      const step = steps.length ? steps.shift() : o.repeat;
      if (!step) throw new Error("scripted model: script exhausted");
      if (step.error) throw typeof step.error === "string" ? makeFakeError(step.error) : step.error;
      return { response: response(step, o.source ?? "in_cloud") };
    },
  };
}

/**
 * makeModel for answerWithTools: returns `tools` when params has tools, else `final`.
 * Records every params object in .made.
 */
export function factory(tools, final = tools) {
  const made = [];
  const fn = (params) => { made.push(params); return params.tools ? tools : final; };
  fn.made = made;
  return fn;
}
