// Shared setup for the Layer 3 tests: the cobra fixture as a walkthrough, with synthetic code for two
// files (fileText), and the fake Layers 1-2 over it. No network, no AI.
import { fixtureWalkthrough } from "../helpers.js";
import { buildStructureIndex } from "../../src/fakes/structure.js";
import { buildSearchIndex } from "../../src/fakes/search.js";

export function codeOf(path, n) {
  return Array.from({ length: n }, (_, i) => `// ${path} line ${i + 1}`).join("\n") + "\n";
}
export async function cobraLayers(texts = {}) {
  const files = new Map([["command.go", codeOf("command.go", 2072)], ["doc/md_docs.go", codeOf("doc/md_docs.go", 158)],
                         ...Object.entries(texts)]);
  const data = fixtureWalkthrough("cobra", { files });
  return { data, structure: await buildStructureIndex(data), search: await buildSearchIndex(data) };
}
