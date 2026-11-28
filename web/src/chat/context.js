// web/src/chat/context.js — the walkthrough the chat answers about (Issue #22, decision 1, option b).
// initChat({data}) is called once the viewer has loaded the walkthrough (through mountChat in
// web/src/chat/index.js). It builds Layer 1 and Layer 2 once per walkthrough and keeps them, so
// ask() needs no data argument and SPEC.md "Interfaces (A3)" §8 stays as written.
// Tests pass their own structure and search, or fakes.
import { buildStructureIndex } from "../retrieval/structure.js";
import { buildSearchIndex } from "../retrieval/search.js";

let current = null;      // {data, ready: Promise<{data, structure, search}>}

/**
 * @param {{data: object, structure?: object, search?: object}} opts
 * @returns {Promise<{data: object, structure: object, search: object}>}
 */
export function initChat({ data, structure, search } = {}) {
  if (!data || !data.index) throw new TypeError("initChat needs the loaded WalkthroughData.");
  if (current && current.data === data && !structure && !search) return current.ready;
  const ready = (async () => ({
    data,
    structure: structure || await buildStructureIndex(data),
    search: search || await buildSearchIndex(data),
  }))();
  current = { data, ready };
  ready.catch(() => { if (current?.ready === ready) current = null; });
  return ready;
}

/** The chat's walkthrough and indexes, or null before initChat. */
export function chatContext() {
  return current ? current.ready : null;
}

/** For tests. */
export function resetChat() { current = null; }
