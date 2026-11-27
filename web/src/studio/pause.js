// The daily-quota pause notice (SPEC.md "Quota-aware stopping"). Pure, tested in Node.

/** Milliseconds from `now` to the next midnight in America/Los_Angeles (when Gemini's daily quota resets). */
export function msToPacificMidnight(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles", hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(now);
  const get = (t) => Number(parts.find(p => p.type === t)?.value || 0);
  const h = get("hour") % 24, m = get("minute"), s = get("second");
  return ((24 * 3600) - (h * 3600 + m * 60 + s)) * 1000 - now.getMilliseconds();
}

/** "5 h 12 min" / "12 min" */
export function formatWait(ms) {
  const mins = Math.max(1, Math.round(ms / 60_000));
  const h = Math.floor(mins / 60), m = mins % 60;
  return h ? `${h} h ${m} min` : `${m} min`;
}

/** The notice text, as SPEC.md words it. */
export function pauseMessage(done, total, now = new Date()) {
  return `Gemini's free daily quota for this project is used up. ${done} of ${total} items are done and saved. ` +
    `The quota resets at midnight Pacific (in ${formatWait(msToPacificMidnight(now))}).`;
}
