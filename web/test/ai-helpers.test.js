import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyError } from "../src/ai/quota.js";
import { usageOf } from "../src/ai/usage.js";
import { checkCitation, refProblem } from "../src/ai/grounding.js";
import { fakeModel, makeFakeError } from "../src/fakes/models.js";
import { sampleWalkthrough, fixtureWalkthrough } from "./helpers.js";

test("classifyError maps every fake error kind back to itself", () => {
  for (const kind of ["daily_quota", "rate_limit", "app_check", "server", "not_enabled", "network",
                      "device_unavailable", "device_context_too_long", "aborted"]) {
    assert.equal(classifyError(makeFakeError(kind)).kind, kind, kind);
  }
  const d = classifyError(makeFakeError("daily_quota"));
  assert.equal(d.status, 429);
  assert.equal(d.retryAfterS, 60);
  assert.deepEqual(d.quotaIds, ["GenerateRequestsPerDayPerProjectPerModel-FreeTier"]);
  assert.equal(classifyError(makeFakeError("rate_limit")).retryAfterS, 41);
});

test("a 429 without a PerDay quota id is a rate limit, whatever the message says", () => {
  const e = Object.assign(new Error("[429 ] You exceeded your current quota"), { code: "fetch-error", customErrorData: { status: 429 } });
  assert.equal(classifyError(e).kind, "rate_limit");
});

test("the SDK's request timeout is a slow server, not a cancel or being offline", () => {
  const e = Object.assign(new Error("Timeout has expired."), { name: "AbortError" });
  assert.equal(classifyError(e).kind, "server");
  assert.equal(classifyError(Object.assign(new Error("The user aborted a request."), { name: "AbortError" })).kind, "aborted");
});

test("a mid-stream failure rejects response even if nobody reads the stream", async () => {
  const s = await fakeModel({ error: "device_context_too_long", errorAt: "stream", source: "on_device" }).generateContentStream("q");
  await assert.rejects(s.response, e => classifyError(e).kind === "device_context_too_long");
});

test("classifyError copes with non-errors", () => {
  assert.equal(classifyError(undefined).kind, "other");
  assert.equal(classifyError("boom").kind, "other");
});

test("usageOf: non-streaming responses carry usage; streaming only in the last chunk", async () => {
  const m = fakeModel({ text: "hello world, this is a reply", chunks: 4 });
  const r = await m.generateContent("q");
  assert.deepEqual(usageOf(r), { input: 100, output: 20 });
  assert.deepEqual(usageOf(r.response), { input: 100, output: 20 });

  const s = await m.generateContentStream("q");
  const chunks = [];
  for await (const c of s.stream) chunks.push(c);
  const final = await s.response;
  assert.equal(usageOf(final), null, "the aggregated streamed response has no usage (SDK 3.1.0)");
  assert.deepEqual(usageOf(chunks), { input: 100, output: 20 });
  assert.equal(chunks.map(c => c.text()).join(""), "hello world, this is a reply");
});

test("usageOf returns null for on-device answers and junk", async () => {
  const r = await fakeModel({ source: "on_device" }).generateContent("q");
  assert.equal(r.response.inferenceSource, "on_device");
  assert.equal(usageOf(r), null);
  assert.equal(usageOf(null), null);
  assert.equal(usageOf([]), null);
});

test("fake streams can fail mid-stream, as Nano can", async () => {
  const s = await fakeModel({ source: "on_device", error: "device_context_too_long", errorAt: "stream" }).generateContentStream("q");
  const got = [];
  await assert.rejects(async () => { for await (const c of s.stream) got.push(c.text()); },
    e => classifyError(e).kind === "device_context_too_long");
  assert.equal(got.length, 1, "one chunk arrived before the error");
  await assert.rejects(s.response);
});

test("refProblem: port of check.ref_problem", () => {
  const lines = new Map([["a.py", 10]]);
  assert.equal(refProblem({ file: "a.py", start_line: 1, end_line: 10 }, lines), null);
  assert.equal(refProblem({ file: "./a.py", start_line: 2, end_line: 3 }, lines), null);
  assert.match(refProblem({ file: "a.py", start_line: 5, end_line: 11 }, lines), /has 10 lines/);
  assert.match(refProblem({ file: "a.py", start_line: 0, end_line: 3 }, lines), /not a valid line range/);
  assert.match(refProblem({ file: "a.py", start_line: 4, end_line: 3 }, lines), /not a valid line range/);
  assert.match(refProblem({ file: "a.py", start_line: 1.5, end_line: 3 }, lines), /not a valid line range/);
  assert.match(refProblem({ file: "b.py", start_line: 1, end_line: 1 }, lines), /not a file/);
});

test("checkCitation on the sample and a fixture", async () => {
  const data = await sampleWalkthrough();
  assert.deepEqual(await checkCitation({ file: "tests/test_api.py", start_line: 19, end_line: 37 }, data), { verified: true, problem: null });
  const bad = await checkCitation({ file: "tests/test_api.py", start_line: 90, end_line: 200 }, data);
  assert.equal(bad.verified, false);
  const notInPrompt = await checkCitation({ file: "tests/test_api.py", start_line: 1, end_line: 2 }, data,
                                          { allowedFiles: new Set(["src/research_assistant/core.py"]) });
  assert.equal(notInPrompt.verified, false);
  assert.match(notInPrompt.problem, /not in the material/);

  const cobra = fixtureWalkthrough("cobra");
  assert.equal((await checkCitation({ file: "command.go", start_line: 1, end_line: 5 }, cobra)).verified, true);
});
