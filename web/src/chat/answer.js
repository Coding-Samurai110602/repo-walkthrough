// web/src/chat/answer.js — turns whatever a model returned into {answer, citations}, so the reader never
// sees raw JSON (SPEC.md "Chat panel", "Answer shape"). Every path (on-device, the cloud chat model,
// Layer 3) goes through readAnswer() before the router checks citations with checkCitation().
//
// Why the answerer's parseAnswer() isn't enough on its own: it tries the whole text, a ```json fence, and
// the span from the first "{" to the last "}". Prose that itself holds a brace ("calls main() { ... }")
// followed by the JSON object defeats all three, and the whole text came back as the "answer", JSON and
// all, with no citations (found testing the live chat on the hey walkthrough). Here every
// {"answer": …} / {"citations": …} object in the text is found by a string-aware brace match and tried.
import { parseAnswer, cleanCitations, citationsFromText } from "../answerer/prompt.js";
import { partialAnswer } from "./prompt.js";

const MAX_SCAN = 60_000;           // longer text is cut before scanning (answers are a few KB)
const MAX_TRIES = 12;              // candidate objects tried: each try is linear, so the whole scan stays bounded
const OBJ_START = /\{\s*"(?:answer|citations)"\s*:/g;
const FENCE_LEFTOVER = /```(?:json)?\s*```/gi;

/** The end index (exclusive) of the JSON object that starts at s[i] === "{", or -1. Linear, string-aware. */
function objectEnd(s, i) {
  let depth = 0, inStr = false;
  for (let k = i; k < s.length; k++) {
    const c = s[k];
    if (inStr) {
      if (c === "\\") k++;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{" || c === "[") depth++;
    else if (c === "}" || c === "]") { if (--depth === 0) return k + 1; if (depth < 0) return -1; }
  }
  return -1;
}
function tryJson(s) { try { return JSON.parse(s); } catch { return undefined; } }

/**
 * The first {"answer": "...", ...} object in text, with what came before and after it. With atEnd, only an
 * object that ends the text (a fence or whitespace may follow): that is how a leaked reply looks ("prose,
 * then the JSON"), while an answer that quotes a JSON example ("it returns {"answer": "ok"} to …") goes on.
 * @returns {{obj: object, before: string, after: string}|null}
 */
export function findAnswerObject(text, { atEnd = false } = {}) {
  const s = String(text ?? "").slice(0, MAX_SCAN);
  OBJ_START.lastIndex = 0;
  for (let m, tries = 0; tries < MAX_TRIES && (m = OBJ_START.exec(s)); tries++) {
    const end = objectEnd(s, m.index);
    if (end < 0) continue;
    const obj = tryJson(s.slice(m.index, end));
    if (obj && typeof obj === "object" && !Array.isArray(obj) && typeof obj.answer === "string" && (!atEnd || !prose(s.slice(end)))) {
      return { obj, before: s.slice(0, m.index), after: s.slice(end) };
    }
  }
  return null;
}

/** Text a model put around the JSON: fences and "json" labels dropped, trimmed. */
function prose(t) {
  return String(t ?? "").replace(FENCE_LEFTOVER, "").replace(/```(?:json)?\s*$/i, "").replace(/^\s*```/, "").replace(/\bjson\s*$/i, "").trim();
}

/** Does this look like the start of a JSON answer (an object or a fence), as opposed to prose? */
const looksJson = (t) => /^\s*(?:```(?:json)?\s*)?[{[]/i.test(t);

/**
 * Model output → {answer, citations, structured}. Never returns raw JSON as the answer:
 *  - a whole-text or fenced JSON answer, or one that ends the text after prose (prose with braces included):
 *    its answer and citations; an answer string that is wholly a JSON answer (double-encoded) is unwrapped once;
 *  - JSON that doesn't parse (cut off): the answer string read so far, or the prose before it, no citations;
 *  - plain prose: the prose, with path:start-end mentions as citations.
 * @param {string} text
 * @param {object[]} [extraCitations]  citations that came separately (Layer 3's own field)
 */
export function readAnswer(text, extraCitations = []) {
  const t = String(text ?? "").trim().slice(0, MAX_SCAN);
  let answer = t, cites = [], structured = false;
  const p = parseAnswer(t);
  // parseAnswer also lifts an object out of the middle of prose; only trust that when the text starts as JSON.
  if (p.structured && looksJson(t)) { answer = p.answer; cites = p.citations; structured = true; }
  else {
    const f = findAnswerObject(t, { atEnd: true });
    if (f) {
      answer = f.obj.answer.trim() || prose(f.before);
      cites = cleanCitations(f.obj.citations); structured = true;
    } else if (looksJson(t)) {
      answer = partialAnswer(t).trim();   // cut-off JSON: what it said so far
      structured = true;
    } else {
      // Prose, then a JSON answer that was cut off: the prose. Prose that only quotes JSON stays whole.
      const m = /\{\s*"(?:answer|citations)"\s*:/.exec(t);
      if (m && objectEnd(t, m.index) < 0 && prose(t.slice(0, m.index))) { answer = prose(t.slice(0, m.index)); structured = true; }
      else cites = p.structured ? citationsFromText(t) : p.citations;
    }
  }
  // An answer whose whole text is itself a JSON answer (double-encoded): unwrap once. An answer that only
  // mentions or quotes JSON inside its prose is left as it is.
  if (structured && looksJson(answer)) {
    const inner = findAnswerObject(answer, { atEnd: true });
    if (inner && !prose(inner.before)) {
      answer = inner.obj.answer.trim();
      cites = [...cites, ...cleanCitations(inner.obj.citations)];
    } else if (!inner) answer = partialAnswer(answer).trim();
  }
  return { answer, citations: cleanCitations([...cleanCitations(extraCitations), ...cites]), structured };
}

/**
 * What to show while an answer streams: the JSON answer string so far, or prose up to where a JSON object
 * or fence starts, so the reader never watches raw JSON being typed out.
 */
export function liveAnswer(text) {
  const s = String(text ?? "");
  const obj = s.search(/\{\s*"(?:answer|citations)"\s*:/);
  if (/"answer"\s*:\s*"/.test(s)) return partialAnswer(obj >= 0 ? s.slice(obj) : s);
  if (looksJson(s)) return "";
  const cut = s.search(/```|\{\s*(?:"|$)/);
  return (cut >= 0 ? s.slice(0, cut) : s).trimEnd();
}
