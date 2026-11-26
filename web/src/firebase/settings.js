// Remote Config defaults (SPEC.md "Remote Config parameters") and typed parsing.
// Pure module: no Firebase imports, so it is unit-tested in Node (test/settings.test.js).
// Remote Config stores strings, numbers and booleans; objects are stored as JSON strings and parsed
// back to the type of their default. A malformed remote value falls back to the default.

export const DEFAULTS = Object.freeze({
  studio_model: "gemini-3.5-flash-lite",
  chat_cloud_model: "gemini-3.5-flash-lite",
  answerer_model: "gemini-3.5-flash-lite",
  routing: { here: "prefer_on_device", repo_retrieved: "prefer_on_device", repo_tools: "only_in_cloud" },
  device_max_input_chars: 12000,
  retrieval_budget_chars: { device: 8000, cloud: 60000 },
  studio_rpm: 10,
  studio_concurrency: 2,
  answerer_max_tool_calls: 6,
});

/** Remote Config's defaultConfig: every value as a string, number or boolean. */
export function remoteConfigDefaults(defaults = DEFAULTS) {
  const out = {};
  for (const [k, v] of Object.entries(defaults)) out[k] = (v !== null && typeof v === "object") ? JSON.stringify(v) : v;
  return out;
}

/**
 * Parse a raw Remote Config string to the type of the key's default.
 * @param {string} key
 * @param {string|undefined|null} raw  the value's asString(), or undefined when there is none
 */
export function parseSetting(key, raw, defaults = DEFAULTS) {
  if (!(key in defaults)) throw new Error(`Unknown setting: ${key}`);
  const def = defaults[key];
  if (raw === undefined || raw === null || raw === "") return clone(def);
  if (typeof def === "number") {
    const n = Number(raw);
    return Number.isFinite(n) ? n : def;
  }
  if (typeof def === "boolean") return raw === "true" ? true : raw === "false" ? false : def;
  if (typeof def === "string") return String(raw);
  try {
    const v = JSON.parse(raw);
    // Objects merge over the default so a remote value that omits a field keeps the default's.
    if (v && typeof v === "object" && !Array.isArray(v) && !Array.isArray(def)) return { ...def, ...v };
    return Array.isArray(def) === Array.isArray(v) ? v : clone(def);
  } catch {
    return clone(def);
  }
}

function clone(v) { return (v !== null && typeof v === "object") ? JSON.parse(JSON.stringify(v)) : v; }
