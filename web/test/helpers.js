// Shared test helpers (Node only). Fixtures and the sample are read from disk; no network.
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { loadSampleWalkthrough, walkthroughFromMap } from "../src/fakes/walkthrough-data.js";

export const WEB = join(dirname(fileURLToPath(import.meta.url)), "..");

export function fixtureMap(name) {
  return JSON.parse(gunzipSync(readFileSync(join(WEB, "scanner-fixtures", `${name}.map.json.gz`))).toString("utf8"));
}
export function fixtureMeta(name) {
  return JSON.parse(readFileSync(join(WEB, "scanner-fixtures", `${name}.meta.json`), "utf8"));
}
export function fixtureWalkthrough(name, opts = {}) {
  const meta = fixtureMeta(name);
  return walkthroughFromMap(fixtureMap(name), { source: meta.source, commit: meta.commit, id: `fixture:${name}`, ...opts });
}
export function sampleWalkthrough() {
  return loadSampleWalkthrough({
    fetchJson: async (name) => JSON.parse(readFileSync(join(WEB, "public", "dev-data", name), "utf8")),
  });
}
