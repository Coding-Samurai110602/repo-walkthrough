// Creator edits on a generated walkthrough (SPEC.md "Studio (creator)" step 6, "Firestore data").
// Pure: no DOM, no IndexedDB, so test/studio/edits.test.js runs it in Node.
//
// Edits are kept apart from the generated data, so the draft can be re-applied and the model's
// text is never rewritten:
//   order: {[moduleId]: number[]}   original stop indexes in their new order; a missing index is a
//                                   removed stop. No entry means "as generated".
//   flowOrder: {[flowIndex]: number[]}  the same for flows (index.flows), kept apart so a module id
//                                   can never clash with a flow (Issue 45 item 3)
//   notes: {[key]: string}          "stop:<module>:<original index>", "flowstop:<flow index>:<original
//                                   index>", "file:<path>", "module:<id>"
// applyEdits() writes TourStop.note, FileNote.note and ModuleSummary.note as {text, author, at}.

export const NOTE_MAX_CHARS = 2000;

export function emptyEdits() { return { order: {}, flowOrder: {}, notes: {} }; }

export const stopKey = (moduleId, i) => `stop:${moduleId}:${i}`;
export const flowStopKey = (flow, i) => `flowstop:${flow}:${i}`;
export const fileKey = (path) => `file:${path}`;
export const moduleKey = (id) => `module:${id}`;

// The order helpers work on one field: "order" (module tours, keyed by module id) or "flowOrder"
// (flows, keyed by the flow's index in index.flows).
function orderIn(edits, field, key, n) {
  const all = edits[field] || {};
  const o = Object.hasOwn(all, key) ? all[key] : null;
  if (!Array.isArray(o)) return [...Array(n).keys()];
  return o.filter(i => Number.isInteger(i) && i >= 0 && i < n);
}
function withOrder(edits, field, key, order) {
  return { ...edits, [field]: { ...(edits[field] || {}), [key]: order } };
}
function moveIn(edits, field, key, n, from, to) {
  const order = orderIn(edits, field, key, n);
  if (from < 0 || from >= order.length) return edits;
  const t = Math.max(0, Math.min(order.length - 1, to));
  if (t === from) return edits;
  const [it] = order.splice(from, 1);
  order.splice(t, 0, it);
  return withOrder(edits, field, key, order);
}
function removeIn(edits, field, key, n, pos) {
  const order = orderIn(edits, field, key, n);
  if (pos < 0 || pos >= order.length) return edits;
  order.splice(pos, 1);
  return withOrder(edits, field, key, order);
}
function resetIn(edits, field, key) {
  const all = { ...(edits[field] || {}) };
  delete all[key];
  return { ...edits, [field]: all };
}

/** The current order of a module's stops (original indexes), given `n` generated stops. */
export const currentOrder = (edits, moduleId, n) => orderIn(edits, "order", moduleId, n);
/** Move the stop at position `from` of the current order to position `to`. Returns new edits. */
export const moveStop = (edits, moduleId, n, from, to) => moveIn(edits, "order", moduleId, n, from, to);
/** Remove the stop at position `pos` of the current order. Returns new edits. */
export const removeStop = (edits, moduleId, n, pos) => removeIn(edits, "order", moduleId, n, pos);
/** Restore a module's stops to the generated order. */
export const resetStops = (edits, moduleId) => resetIn(edits, "order", moduleId);

// The same four for a flow, by its index in index.flows (Issue 45 item 3).
export const currentFlowOrder = (edits, flow, n) => orderIn(edits, "flowOrder", String(flow), n);
export const moveFlowStop = (edits, flow, n, from, to) => moveIn(edits, "flowOrder", String(flow), n, from, to);
export const removeFlowStop = (edits, flow, n, pos) => removeIn(edits, "flowOrder", String(flow), n, pos);
export const resetFlowStops = (edits, flow) => resetIn(edits, "flowOrder", String(flow));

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
  // Flows: the same reorder, remove and notes. A removed failed stop's unsupported entry is dropped;
  // flows.js writes it as "Flow '<title>', stop <n> (<file:start-end>): <reason>", where n counts
  // stops before ones whose reference failed, so it is matched by its start and end.
  const removedFlowFailed = [];
  if (Array.isArray(index.flows)) {
    index.flows.forEach((f, fi) => {
      if (!f || !Array.isArray(f.stops)) return;
      const stops = f.stops;
      const order = currentFlowOrder(edits, fi, stops.length);
      const kept = new Set(order);
      // rank: this stop is the rank-th failed stop with the same text in this flow, and flows.js wrote
      // their entries in stop order, so it owns the rank-th matching entry (the model can repeat a stop).
      const seen = new Map();
      stops.forEach((s, i) => {
        if (s.check !== "failed" || !s.ref) return;
        const tail = ` (${s.ref.file}:${s.ref.start_line}-${s.ref.end_line}): ${s.check_reason}`;
        const rank = seen.get(tail) || 0;
        seen.set(tail, rank + 1);
        if (!kept.has(i)) removedFlowFailed.push({ head: `Flow '${f.title}', stop `, tail, rank });
      });
      f.stops = order.map(i => {
        const s = { ...stops[i] };
        const n = noteOf(edits, flowStopKey(fi, i), author, at);
        if (n) s.note = n; else delete s.note;
        return s;
      });
    });
    // A flow with every stop removed stays in the list (routes use its index); the viewer skips it.
    if (index.stats && Number.isFinite(index.stats.flows)) index.stats.flows = index.flows.filter(f => f?.stops?.length).length;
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
    const drop = new Set();
    for (const { head, tail, rank } of removedFlowFailed) {
      let seen = -1;
      const i = index.unsupported.findIndex(u => typeof u === "string" && u.startsWith(head) && u.endsWith(tail)
        && /^\d+$/.test(u.slice(head.length, u.length - tail.length)) && ++seen === rank);
      if (i >= 0) drop.add(i);
    }
    if (drop.size) index.unsupported = index.unsupported.filter((_, i) => !drop.has(i));
  }
  const removedCount = removedFailed.length + removedFlowFailed.length;
  if (index.stats && Number.isFinite(index.stats.unsupported_stops))
    index.stats.unsupported_stops = Math.max(0, index.stats.unsupported_stops - removedCount);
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
    edits: { order: edits.order || {}, flowOrder: edits.flowOrder || {}, notes: edits.notes || {} },
  };
}

/** The draft key: one draft per repo and commit. */
export function draftKey(source, commit) { return `${source}@${commit}`; }
