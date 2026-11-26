// FAKE ReaderLocation (SPEC.md "Interfaces (A3)" §3) until web/src/viewer/location.js lands.
// Same getLocation/onLocation as the real one, plus setFakeLocation(partial) for tests and the dev page.
export const __RW_FAKE__ = "location";

const BLANK = {
  walkthrough: "sample", repo: "Coding-Samurai110602/research-assistant-rag",
  commit: "0e7816af0682a4d3bb978965ceb5071528abe3db", view: "map",
  module: null, folder: null, file: null, symbol: null, tour: null, visible: null,
};
let current = { ...BLANK };
const listeners = new Set();

/** @returns {object} ReaderLocation */
export function getLocation() { return { ...current }; }

/** Calls fn now and on every change; returns an unsubscribe function. */
export function onLocation(fn) {
  listeners.add(fn);
  fn(getLocation());
  return () => listeners.delete(fn);
}

/** Merge a partial location and notify listeners. Pass {reset: true} to start from blank. */
export function setFakeLocation(partial = {}) {
  const { reset, ...rest } = partial;
  current = { ...(reset ? BLANK : current), ...rest };
  for (const fn of [...listeners]) fn(getLocation());
}
