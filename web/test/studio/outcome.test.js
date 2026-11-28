import { test } from "node:test";
import assert from "node:assert/strict";
import { isUserCancel } from "../../src/studio/outcome.js";
import { makeFakeError } from "../../src/fakes/models.js";

// Issue 33: the SDK's 180 s request timeout is an AbortError too; it must not read as "Cancelled.".
test("the SDK request timeout is not a user cancel", () => {
  const timeout = Object.assign(new Error("Timeout has expired."), { name: "AbortError" });
  assert.equal(isUserCancel(timeout, new AbortController().signal), false);
  assert.equal(isUserCancel(timeout, null), false);
});

test("a cancel the creator asked for is a user cancel", () => {
  const ac = new AbortController();
  ac.abort();
  assert.equal(isUserCancel(ac.signal.reason, ac.signal), true);
  // The scanner Worker's own cancel error, and the fakes' aborted error.
  assert.equal(isUserCancel(Object.assign(new Error("Cancelled"), { name: "AbortError" }), null), true);
  assert.equal(isUserCancel(makeFakeError("aborted"), null), true);
  // Whatever error surfaces, an aborted run signal means the creator cancelled.
  assert.equal(isUserCancel(Object.assign(new Error("Timeout has expired."), { name: "AbortError" }), ac.signal), true);
});

test("other errors are not cancels", () => {
  for (const kind of ["server", "daily_quota", "rate_limit", "network", "app_check"])
    assert.equal(isUserCancel(makeFakeError(kind), new AbortController().signal), false, kind);
});
