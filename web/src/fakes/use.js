// The one switch between real modules and fakes (SPEC.md "Interfaces (A3)", fakes table).
// In dev (`vite`), ?fake=data,location,answerer turns fakes on by name. In production builds
// import.meta.env.DEV is false, so callers that guard their fake imports with it lose them entirely:
//
//   const data = import.meta.env.DEV && useFake("data")
//     ? await import("../fakes/walkthrough-data.js").then(m => m.loadSampleWalkthrough())
//     : await import("../data/index.js").then(m => m.loadWalkthrough(id));
//
// Tests import fakes directly and don't use this switch.
export const __RW_FAKE__ = "use";
export const FAKE_NAMES = ["data", "location", "structure", "search", "answerer", "models"];

/** The fakes requested in the URL (dev only); an empty set in production and in Node. */
export function fakesRequested(search = typeof location !== "undefined" ? location.search : "") {
  const dev = typeof import.meta !== "undefined" && import.meta.env && import.meta.env.DEV;
  if (!dev) return new Set();
  const raw = new URLSearchParams(search).get("fake") || "";
  return new Set(raw.split(",").map(s => s.trim()).filter(n => FAKE_NAMES.includes(n)));
}

export function useFake(name) { return fakesRequested().has(name); }
