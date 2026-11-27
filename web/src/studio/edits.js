// Creator edits on a generated walkthrough (SPEC.md "Studio (creator)" step 6, "Firestore data").
// Pure: no DOM, no IndexedDB, so test/studio/edits.test.js runs it in Node.
//
// Edits are kept apart from the generated data, so the draft can be re-applied and the model's
// text is never rewritten:
//   order: {[moduleId]: number[]}   original stop indexes in their new order; a missing index is a
//                                   removed stop. No entry means "as generated".
//   notes: {[key]: string}          "stop:<module>:<original index>", "file:<path>", "module:<id>"
// applyEdits() writes TourStop.note, FileNote.note and ModuleSummary.note as {text, author, at}.

export const NOTE_MAX_CHARS = 2000;

export function emptyEdits() { return { order: {}, notes: {} }; }

export const stopKey = (moduleId, i) => `stop:${moduleId}:${i}`;
export const fileKey = (path) => `file:${path}`;
export const moduleKey = (id) => `module:${id}`;

/** The current order of a module's stops (original indexes), given `n` generated stops. */
export function currentOrder(edits, moduleId, n) {
  const o = edits.order[moduleId];
  if (!Array.isArray(o)) return [...Array(n).keys()];
  return o.filter(i => Number.isInteger(i) && i >= 0 && i < n);
}

/** Move the stop at position `from` of the current order to position `to`. Returns new edits. */
export function moveStop(edits, moduleId, n, from, to) {
  const order = currentOrder(edits, moduleId, n);
  if (from < 0 || from >= order.length) return edits;
  const t = Math.max(0, Math.min(order.length - 1, to));
  if (t === from) return edits;
  const [it] = order.splice(from, 1);
  order.splice(t, 0, it);
  return { ...edits, order: { ...edits.order, [moduleId]: order } };
}

/** Remove the stop at position `pos` of the current order. Returns new edits. */
export function removeStop(edits, moduleId, n, pos) {
  const order = currentOrder(edits, moduleId, n);
  if (pos < 0 || pos >= order.length) return edits;
  order.splice(pos, 1);
  return { ...edits, order: { ...edits.order, [moduleId]: order } };
}

/** Restore a module's stops to the generated order. */
export function resetStops(edits, moduleId) {
  const order = { ...edits.order };
  delete order[moduleId];
  return { ...edits, order };
}

/** Set (or clear, with empty text) a note. Returns new edits. */
export function setNote(edits, key, text) {
  const notes = { ...edits.notes };
  const t = String(text ?? "").slice(0, NOTE_MAX_CHARS);
  if (t.trim()) notes[key] = t; else delete notes[key];
  return { ...edits, notes };
}

function noteOf(edits, key, author, at) {
  const t = edits.notes[key];
  return t && t.trim() ? { text: t.trim(), author, at } : null;
}

/**
 * Apply edits to a generated result. Returns a new {index, parts}; the input is not changed.
 * @param {{index: object, parts: Map<string, object>}} result
 * @param {{order: object, notes: object}} edits
 * @param {{author: string, at: string}} who
 */
export function applyEdits(result, edits, { author = "", at = new Date().toISOString() } = {}) {
  const index = structuredClone(result.index);
  const parts = new Map();
  const stopsByModule = new Map();
  const removedFailed = [];          // exact unsupported entries of removed failed stops
  for (const [name, part0] of result.parts) {
    const part = structuredClone(part0);
    const mod = part.module;
    if (part.tour && Array.isArray(part.tour.stops)) {
      const stops = part.tour.stops;
      const order = currentOrder(edits, mod, stops.length);
      const kept = new Set(order);
      stops.forEach((s, i) => {
        // generate() writes one unsupported entry per failed stop in this exact form.
        if (!kept.has(i) && s.check === "failed") removedFailed.push(`${mod}: ${s.title} — ${s.check_reason || "failed check"}`);
      });
      part.tour.stops = order.map(i => {
        const s = { ...stops[i] };
        const n = noteOf(edits, stopKey(mod, i), author, at);
        if (n) s.note = n; else delete s.note;
        return s;
      });
      stopsByModule.set(mod, part.tour.stops.length);
    }
    for (const f of part.files || []) {
      const n = noteOf(edits, fileKey(f.path), author, at);
      if (n) f.note = n; else delete f.note;
    }
    parts.set(name, part);
  }
  for (const m of index.modules || []) {
    const n = noteOf(edits, moduleKey(m.module), author, at);
    if (n) m.note = n; else delete m.note;
    if (stopsByModule.has(m.module)) m.tour_stops = stopsByModule.get(m.module);
  }
  // A removed stop's claim is no longer in the walkthrough: drop exactly one matching entry each.
  if (Array.isArray(index.unsupported)) {
    for (const entry of removedFailed) {
      const i = index.unsupported.indexOf(entry);
      if (i >= 0) index.unsupported.splice(i, 1);
    }
  }
  if (index.stats && Number.isFinite(index.stats.unsupported_stops))
    index.stats.unsupported_stops = Math.max(0, index.stats.unsupported_stops - removedFailed.length);
  return { index, parts };
}

/** A draft as stored in IndexedDB (structured-clone friendly). */
export function toDraft(key, meta, result, edits) {
  return { key, meta, index: result.index, parts: [...result.parts.entries()], edits, saved_at: new Date().toISOString() };
}

/** Back from a stored draft. Returns null for anything that doesn't look like one. */
export function fromDraft(d) {
  if (!d || typeof d !== "object" || !d.index || !Array.isArray(d.parts)) return null;
  const edits = d.edits && typeof d.edits === "object" ? d.edits : emptyEdits();
  return {
    key: d.key, meta: d.meta || {}, saved_at: d.saved_at || "",
    result: { index: d.index, parts: new Map(d.parts) },
    edits: { order: edits.order || {}, notes: edits.notes || {} },
  };
}

/** The draft key: one draft per repo and commit. */
export function draftKey(source, commit) { return `${source}@${commit}`; }
