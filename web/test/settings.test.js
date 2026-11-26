import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULTS, remoteConfigDefaults, parseSetting } from "../src/firebase/settings.js";

test("defaults match SPEC.md Remote Config parameters", () => {
  assert.equal(DEFAULTS.studio_model, "gemini-3.5-flash-lite");
  assert.equal(DEFAULTS.device_max_input_chars, 12000);
  assert.deepEqual(DEFAULTS.retrieval_budget_chars, { device: 8000, cloud: 60000 });
  assert.deepEqual(DEFAULTS.routing, { here: "prefer_on_device", repo_retrieved: "prefer_on_device", repo_tools: "only_in_cloud" });
  assert.ok(DEFAULTS.retrieval_budget_chars.device < DEFAULTS.device_max_input_chars, "context share leaves room for the prompt");
});

test("remoteConfigDefaults stores objects as JSON strings", () => {
  const d = remoteConfigDefaults();
  assert.equal(typeof d.routing, "string");
  assert.deepEqual(JSON.parse(d.routing), DEFAULTS.routing);
  assert.equal(d.studio_rpm, 10);
});

test("parseSetting parses by the default's type and falls back on bad values", () => {
  assert.equal(parseSetting("studio_rpm", "14"), 14);
  assert.equal(parseSetting("studio_rpm", "fourteen"), 10);
  assert.equal(parseSetting("studio_model", "gemini-3.8-flash"), "gemini-3.8-flash");
  assert.deepEqual(parseSetting("routing", '{"here":"only_in_cloud"}'),
    { ...DEFAULTS.routing, here: "only_in_cloud" }, "objects merge over the default");
  assert.deepEqual(parseSetting("routing", "{not json"), DEFAULTS.routing);
  assert.deepEqual(parseSetting("routing", ""), DEFAULTS.routing);
  assert.throws(() => parseSetting("no_such_key", "x"));
});

test("parseSetting never hands out the shared default object", () => {
  const a = parseSetting("routing", undefined);
  a.here = "changed";
  assert.equal(DEFAULTS.routing.here, "prefer_on_device");
});
