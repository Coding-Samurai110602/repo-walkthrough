// How a failed Studio run ended. Pure, tested in Node (test/studio/outcome.test.js).
import { classifyError } from "../ai/quota.js";

/**
 * True only for a cancel the creator asked for: classifyError says "aborted", or the run's own
 * AbortController was aborted. The SDK's 180 s request timeout is also an AbortError ("Timeout has
 * expired."), but classifyError calls it "server", so a run whose retries all timed out is shown as
 * an error, not as "Cancelled." (Issue 33).
 * @param {unknown} err
 * @param {AbortSignal | null | undefined} signal the run's signal, if it still has one
 */
export function isUserCancel(err, signal) {
  if (signal?.aborted === true) return true;
  return classifyError(err).kind === "aborted";
}
