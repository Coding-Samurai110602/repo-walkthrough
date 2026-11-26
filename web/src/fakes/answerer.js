// FAKE Layer 3 (SPEC.md "Interfaces (A3)" §7) until web/src/answerer/ lands.
// Returns a canned answer that cites a real range after a delay (800 ms by default), or throws an
// AnswerError of a chosen kind, so the router's error paths can be tested.
import { AnswerError } from "../ai/errors.js";
export const __RW_FAKE__ = "answerer";

let config = { delayMs: 800, fail: null, answer: null };
/** @param {{delayMs?: number, fail?: string|null, answer?: string|null}} c  fail: a classifyError kind */
export function configureFakeAnswerer(c = {}) { config = { ...config, ...c }; }

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    const abort = () => reject(new AnswerError("aborted", "the question was cancelled"));
    if (signal?.aborted) return abort();
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(t); abort(); }, { once: true });
  });
}

export async function answerWithTools(question, location, opts = {}) {
  const t0 = Date.now();
  await sleep(config.delayMs, opts.signal);
  if (config.fail) throw new AnswerError(config.fail, `fake answerer failure: ${config.fail}`);
  let file = location?.file || null, lines = 0;
  for (const part of await opts.data.allParts()) {
    const f = part.files.find(x => (file ? x.path === file : x.lines > 0));
    if (f) { file = f.path; lines = f.lines; break; }
  }
  const citations = file && lines ? [{ file, start_line: 1, end_line: Math.min(lines, 3) }] : [];
  return {
    answer: config.answer || `(fake answer) You asked: "${String(question).slice(0, 120)}". See ${file ?? "the overview"}.`,
    citations,
    toolCalls: [{ name: "search_notes", args: { query: String(question).slice(0, 60) }, ms: 4 }],
    source: "in_cloud", model: "fake-answerer", ms: Date.now() - t0, usage: { input: 1200, output: 150 },
  };
}
