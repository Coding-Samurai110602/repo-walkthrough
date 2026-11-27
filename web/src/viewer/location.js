// web/src/viewer/location.js — ReaderLocation reactive store (SPEC.md "Interfaces (A3)" §3).
// getLocation() / onLocation() are the two functions the chat panel (Ashish) calls.
// setLocation(partial) / replaceLocation(loc) are called by the viewer when the reader moves.
//
// All values stored here are plain strings, numbers or small objects: no DOM nodes, no model text
// beyond the tour title (which the chat shows as text).

/** @typedef {object} ReaderLocation
 * @property {string} walkthrough         WalkthroughData.id
 * @property {string} repo                "owner/name"
 * @property {string} commit              full sha
 * @property {"map"|"module"|"folder"|"file"|"tour"} view
 * @property {string|null} module
 * @property {string|null} folder
 * @property {string|null} file
 * @property {string|null} symbol         a symbol name on screen, if one is selected
 * @property {{kind: "module"|"flow", module: string|null, flow: number|null, title: string,
 *             stop: number, of: number}|null} tour   stop is 1-based; flow is the index in index.flows
 * @property {{start: number, end: number}|null} visible   lines in the code panel, 1-based, inclusive
 */

const BLANK = Object.freeze(/** @type {ReaderLocation} */ ({
  walkthrough: "",
  repo: "",
  commit: "",
  view: "map",
  module: null,
  folder: null,
  file: null,
  symbol: null,
  tour: null,
  visible: null,
}));

/** @type {ReaderLocation} */
let _current = { ...BLANK };

/** @type {Set<function>} */
const _listeners = new Set();

// tour and visible are small objects: copy them so a listener can't change the viewer's state
const clone = v => (v && typeof v === "object" ? { ...v } : v);

/**
 * Return a snapshot of the current reader location.
 * @returns {ReaderLocation}
 */
export function getLocation() {
  return { ..._current, tour: clone(_current.tour), visible: clone(_current.visible) };
}

/**
 * Subscribe to location changes. Calls fn immediately with the current location,
 * then again on every change.
 * @param {(loc: ReaderLocation) => void} fn
 * @returns {() => void}  unsubscribe function
 */
export function onLocation(fn) {
  if (typeof fn !== "function") return () => {};
  _listeners.add(fn);
  try { fn(getLocation()); } catch { /* a listener must not crash the viewer */ }
  return () => { _listeners.delete(fn); };
}

/**
 * Merge a partial location into the current one and notify listeners if anything changed.
 * Unknown keys are ignored.
 * @param {Partial<ReaderLocation>} partial
 */
export function setLocation(partial) {
  if (!partial || typeof partial !== "object") return;
  const next = { ..._current };
  for (const k of Object.keys(BLANK)) if (k in partial) next[k] = clone(partial[k]);
  if (JSON.stringify(next) === JSON.stringify(_current)) return;   // nothing moved: don't wake the chat
  _current = next;
  for (const fn of [..._listeners]) {
    try { fn(getLocation()); } catch { /* listeners must not crash the viewer */ }
  }
}

/** Replace the whole location: fields not given go back to blank. */
export function replaceLocation(loc) {
  setLocation({ ...BLANK, ...(loc && typeof loc === "object" ? loc : {}) });
}
