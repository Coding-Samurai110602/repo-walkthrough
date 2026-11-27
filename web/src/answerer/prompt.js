// Prompt text and answer parsing for the Layer 3 answerer (SPEC.md "Chat panel": prompt format and
// answer shape; "Interfaces (A3)" §3 ReaderLocation, §7 CloudAnswer). Pure: no Firebase import.

export const HISTORY_TURNS = 2;
export const HISTORY_CHARS = 600;      // per turn, Q and A together
export const TRANSCRIPT_CHARS = 30_000; // tool results quoted in the final tool-free call
export const MAX_CITATIONS = 20;

/** Structured output for the final answer: plain ObjectSchemaRequest (ai-public.d.ts), lowercase types. */
export const ANSWER_SCHEMA = {
  type: "object",
  properties: {
    answer: { type: "string", description: "The answer in plain language, a few short paragraphs at most." },
    citations: {
      type: "array",
      description: "Code ranges that support the answer, only ranges seen through the tools.",
      items: {
        type: "object",
        properties: {
          file: { type: "string", description: "Repository path exactly as the tools gave it." },
          start_line: { type: "integer", description: "First line, 1-based." },
          end_line: { type: "integer", description: "Last line, inclusive." },
        },
        required: ["file", "start_line", "end_line"],
      },
    },
  },
  required: ["answer", "citations"],
};

const RULES = `You answer questions about one code repository for a developer reading a guided walkthrough of it.
Use the tools to look things up: find_symbol, file_facts and search_notes to find the right files, import tools for how parts connect, and read_lines to read the actual code. Read the code before you explain what it does.
Rules:
- Use only what the tools return. If you can't find the answer, say so in one sentence and suggest where to look.
- Cite code as {file, start_line, end_line}, 1-based and inclusive, and cite only ranges you saw through the tools (read_lines output, or ranges a tool listed).
- Plain language: short sentences, explain any term a newcomer may not know, no marketing words.
- When you are done, reply with only a JSON object: {"answer": "...", "citations": [{"file": "...", "start_line": 1, "end_line": 9}]}.`;

export function systemInstruction() { return RULES; }

const cut = (s, n) => { s = String(s ?? ""); return s.length > n ? s.slice(0, n - 1) + "…" : s; };

/**
 * The WHERE THE READER IS block.
 * @param {object} loc ReaderLocation
 * @param {{stopTitle?: string|null, fileLines?: number|null, language?: string|null}} [extra]
 */
export function locationBlock(loc, extra = {}) {
  if (!loc) return "WHERE THE READER IS\n(unknown)";
  const commit = String(loc.commit || "");
  const out = [`repository: ${loc.repo || "(unknown)"} at commit ${commit.slice(0, 7) || "(unknown)"}`];
  const bits = [`view: ${loc.view || "map"}`];
  if (loc.module) bits.push(`module: ${loc.module}`);
  if (loc.folder) bits.push(`folder: ${loc.folder}`);
  if (loc.tour) {
    const t = loc.tour;
    bits.push(`tour: "${cut(t.title, 120)}", stop ${t.stop} of ${t.of}${extra.stopTitle ? ` ("${cut(extra.stopTitle, 120)}")` : ""}`);
  }
  out.push(bits.join(" · "));
  if (loc.file) {
    const meta = [extra.language, Number.isFinite(extra.fileLines) ? `${extra.fileLines} lines` : null].filter(Boolean).join(", ");
    const f = [`file: ${loc.file}${meta ? ` (${meta})` : ""}`];
    if (loc.visible) f.push(`visible lines ${loc.visible.start}-${loc.visible.end}`);
    if (loc.symbol) f.push(`selected symbol: ${loc.symbol}`);
    out.push(f.join(" · "));
  } else if (loc.symbol) out.push(`selected symbol: ${loc.symbol}`);
  return "WHERE THE READER IS\n" + out.join("\n");
}

/** The last HISTORY_TURNS turns, each cut to HISTORY_CHARS; "" when there is no history. */
export function historyBlock(history) {
  const turns = (Array.isArray(history) ? history : []).filter(t => t && (t.q || t.a)).slice(-HISTORY_TURNS);
  if (!turns.length) return "";
  return `EARLIER IN THIS CHAT (last ${turns.length} turn${turns.length > 1 ? "s" : ""})\n` +
    turns.map(t => cut(`Q: ${String(t.q ?? "").trim()}\nA: ${String(t.a ?? "").trim()}`, HISTORY_CHARS)).join("\n\n");
}

/** The first user turn. */
export function userPrompt(question, loc, history, extra) {
  return [locationBlock(loc, extra), historyBlock(history), `QUESTION\n${String(question ?? "").trim()}`]
    .filter(Boolean).join("\n\n");
}

/** The single user turn for the final tool-free call, quoting what the tools returned. */
export function finalPrompt(question, loc, history, extra, transcript) {
  let budget = TRANSCRIPT_CHARS;
  const quoted = [];
  for (const t of transcript) {
    const block = `> ${t.name}(${JSON.stringify(t.args)})\n${t.result}`;
    if (block.length > budget) { quoted.push(block.slice(0, Math.max(0, budget)) + "\n(… cut)"); break; }
    quoted.push(block); budget -= block.length;
  }
  return [
    locationBlock(loc, extra), historyBlock(history),
    `WHAT THE TOOLS RETURNED\n${quoted.join("\n\n") || "(nothing)"}`,
    "You can't call tools any more. Answer from the material above only, and cite only ranges that appear in it. If it is not enough, say what is missing.",
    `QUESTION\n${String(question ?? "").trim()}`,
  ].filter(Boolean).join("\n\n");
}

// ---------------------------------------------------------------- parsing

const posInt = (v) => {
  const n = typeof v === "string" && /^\s*\d+\s*$/.test(v) ? Number(v) : v;
  return Number.isInteger(n) && n >= 1 ? n : null;
};

/** Keep citations that are well-formed; the router checks them against the walkthrough. */
export function cleanCitations(raw) {
  const out = [], seen = new Set();
  for (const c of Array.isArray(raw) ? raw : []) {
    if (!c || typeof c !== "object") continue;
    const file = String(c.file ?? c.path ?? "").trim().replace(/^\.\//, "");
    const s = posInt(c.start_line ?? c.start), e = posInt(c.end_line ?? c.end ?? c.start_line ?? c.start);
    if (!file || /\s/.test(file) || s === null || e === null || e < s) continue;
    const key = `${file}:${s}-${e}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ file, start_line: s, end_line: e });
    if (out.length >= MAX_CITATIONS) break;
  }
  return out;
}

function tryJson(s) { try { return JSON.parse(s); } catch { return undefined; } }

/** path:12-30 or path:12 in free text, for an answer that is not JSON. */
export function citationsFromText(text) {
  const re = /([A-Za-z0-9_.\-/]+\.[A-Za-z0-9_]+):(\d+)(?:\s*[-–]\s*(\d+))?/g;
  const raw = [];
  for (const m of String(text).matchAll(re)) raw.push({ file: m[1], start_line: Number(m[2]), end_line: Number(m[3] ?? m[2]) });
  return cleanCitations(raw);
}

/**
 * Parse the model's final text into {answer, citations}. Accepts bare JSON, fenced JSON, JSON inside
 * text, or plain text (citations then come from path:start-end mentions).
 * @returns {{answer: string, citations: object[], structured: boolean}}
 */
export function parseAnswer(text) {
  const t = String(text ?? "").trim();
  if (!t) return { answer: "", citations: [], structured: false };
  const fenced = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates = [t, fenced?.[1], t.includes("{") ? t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1) : null];
  for (const c of candidates) {
    if (!c) continue;
    const j = tryJson(c.trim());
    if (j && typeof j === "object" && !Array.isArray(j) && typeof j.answer === "string")
      return { answer: j.answer.trim(), citations: cleanCitations(j.citations), structured: true };
  }
  return { answer: t, citations: citationsFromText(t), structured: false };
}
