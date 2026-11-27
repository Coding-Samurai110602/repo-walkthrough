// Studio generation refuses hybrid / on-device models (AGENTS.md: every Studio call is ONLY_IN_CLOUD).
import { test } from "node:test";
import assert from "node:assert/strict";
import { assertCloudOnly } from "../../src/ai/cloud-only.js";
import { generate } from "../../src/studio/generate.js";
import { instrumentModel } from "../../src/studio/call-cache.js";
import { fakeModel } from "../../src/fakes/models.js";

const hybrid = (mode, adapter = true) => ({ ...fakeModel(), _apiSettings: { inferenceMode: mode }, ...(adapter ? { chromeAdapter: { mode } } : {}) });
const tinyMap = { root_name: "r", files: {}, folders: {}, modules: {}, edges: [] };

test("a hybrid-mode model is refused by generate() and the cache wrapper", async () => {
  for (const mode of ["prefer_on_device", "only_on_device", "prefer_in_cloud"]) {
    await assert.rejects(() => generate(tinyMap, { model: hybrid(mode) }), /cloud-only/);
    assert.throws(() => instrumentModel(hybrid(mode), { cache: new Map() }), /cloud-only/);
  }
  assert.throws(() => assertCloudOnly({ ...fakeModel(), chromeAdapter: {} }), /on-device adapter/);
});

test("cloud-only models and fakes pass", () => {
  assert.doesNotThrow(() => assertCloudOnly(fakeModel()));
  assert.doesNotThrow(() => assertCloudOnly({ ...fakeModel(), _apiSettings: { inferenceMode: undefined } }));
  assert.doesNotThrow(() => assertCloudOnly({ ...fakeModel(), _apiSettings: { inferenceMode: "only_in_cloud" } }));
});
