// Grounding checks for citations (SPEC.md "Interfaces (A3)" §9). Port of walkthrough/check.py
// ref_problem: a citation is a link only if the file is in the walkthrough and the lines exist.
// Pure apart from data.allParts(); no AI, no network beyond what WalkthroughData does.

const lineCounts = new WeakMap();   // WalkthroughData -> Promise<Map<path, lines>>

function normPath(path) {           // port of check.norm_path
  let p = String(path ?? "").trim().replace(/^\/+|\/+$/g, "");
  while (p.startsWith("./")) p = p.slice(2);
  return p;
}

async function fileLines(data) {
  if (!lineCounts.has(data)) {
    lineCounts.set(data, data.allParts().then(parts => {
      const m = new Map();
      for (const part of parts) for (const f of part.files || []) m.set(f.path, f.lines);
      return m;
    }));
  }
  return lineCounts.get(data);
}

/**
 * Why a reference cannot be right, or null if it points at real lines. Port of check.ref_problem.
 * @param {{file: string, start_line: number, end_line: number}} ref
 * @param {Map<string, number>} lines  path -> line count
 */
export function refProblem(ref, lines) {
  const file = normPath(ref?.file);
  if (!lines.has(file)) return `${file || "(no file)"} is not a file in the repo`;
  const s = ref.start_line, e = ref.end_line;
  if (!Number.isInteger(s) || !Number.isInteger(e) || s < 1 || e < s)
    return `${file}:${s}-${e} is not a valid line range`;
  const n = lines.get(file);
  if (!Number.isInteger(n) || e > n) return `${file} has ${n} lines, but the claim cites up to line ${e}`;
  return null;
}

/**
 * @param {{file: string, start_line: number, end_line: number}} ref
 * @param {{allParts: () => Promise<object[]>}} data  WalkthroughData
 * @param {{allowedFiles?: Set<string>}} [opts]  for on-device answers: the files that were in the prompt
 * @returns {Promise<{verified: boolean, problem: string|null}>}
 */
export async function checkCitation(ref, data, opts = {}) {
  const lines = await fileLines(data);
  const problem = refProblem(ref, lines);
  if (problem) return { verified: false, problem };
  if (opts.allowedFiles && !opts.allowedFiles.has(normPath(ref.file)))
    return { verified: false, problem: `${normPath(ref.file)} was not in the material the answer was given` };
  return { verified: true, problem: null };
}
