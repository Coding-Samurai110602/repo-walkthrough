// Token counts (SPEC.md "Interfaces (A3)" §9). In @firebase/ai 3.1.0, aggregateResponses() builds
// the final streamed response without usageMetadata, but each streamed chunk carries it. So:
// non-streaming callers pass the response; streaming callers pass the chunks they read.

function fromMeta(m) {
  if (!m || typeof m !== "object") return null;
  const input = m.promptTokenCount, output = m.candidatesTokenCount;
  if (!Number.isFinite(input) && !Number.isFinite(output)) return null;
  return { input: Number.isFinite(input) ? input : 0, output: Number.isFinite(output) ? output : 0 };
}

/**
 * @param {object | object[]} responseOrChunks  a GenerateContentResponse, a result {response}, or streamed chunks
 * @returns {{input: number, output: number} | null}  null when no usageMetadata is present (show "—", not 0)
 */
export function usageOf(responseOrChunks) {
  if (Array.isArray(responseOrChunks)) {
    for (let i = responseOrChunks.length - 1; i >= 0; i--) {
      const u = fromMeta(responseOrChunks[i]?.usageMetadata);
      if (u) return u;
    }
    return null;
  }
  const r = responseOrChunks?.response ?? responseOrChunks;
  return fromMeta(r?.usageMetadata);
}
