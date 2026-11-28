// "Show the full file" on the file page (Issue 77). The walkthrough stores no source: the viewer fetches the
// whole file at the walkthrough's commit (WalkthroughData.fileText) and the code panel draws a window of it
// (the first 80 lines, or the cited lines with context). These pure helpers decide whether the rest can be
// shown. No DOM here, so they are unit-tested in node.

export const FULL_FILE_MAX_BYTES = 2 * 1024 * 1024;   // beyond this the full file is left to GitHub
export const FULL_FILE_MAX_LINES = 20_000;            // and beyond this many lines (3 DOM nodes a line)
export const FULL_COLOUR_MAX_CHARS = 150_000;         // a full file longer than this is shown plain: colouring it
                                                      // is one synchronous tokenising pass that would stall the page

/** Characters of the file as the lines join back up (no copy of the text). */
export const textChars = lines => lines.reduce((n, l) => n + l.length, Math.max(0, lines.length - 1));

/** The lines a code block draws for ref {start, end} in a file of `total` lines: the cited lines (at most 160)
 *  with 3 lines of context, or the plain range (opts.plain); opts.full: the whole file, the cited lines still
 *  marked. null when the cited lines start past the end of the file. */
export function windowOf(total, ref, opts = {}) {
  const CTX = opts.plain ? 0 : 3, CAP = opts.full ? Infinity : 160;
  const start = ref.start || 1;
  if (start > total) return null;
  const end = Math.min(ref.end || Math.min(total, start + 40), total);
  const capped = end - start + 1 > CAP;
  const shownEnd = capped ? start + CAP - 1 : end;
  return { start, end, capped, CAP,
    from: opts.full ? 1 : Math.max(1, start - CTX), to: opts.full ? total : Math.min(total, shownEnd + (capped ? 0 : CTX)) };
}

/** UTF-8 size of the file as the lines join back up (one "\n" between lines). Stops counting past `limit`. */
export function utf8Bytes(lines, limit = Infinity) {
  let n = 0;
  for (let k = 0; k < lines.length; k++) {
    const l = lines[k];
    if (k) n += 1;                                            // the "\n" before this line
    for (let i = 0; i < l.length; i++) {
      const c = l.charCodeAt(i);
      if (c < 0x80) n += 1;
      else if (c < 0x800) n += 2;
      else if (c >= 0xd800 && c <= 0xdbff && i + 1 < l.length && (l.charCodeAt(i + 1) & 0xfc00) === 0xdc00) { n += 4; i++; }   // a surrogate pair: one 4-byte code point
      else n += 3;
    }
    if (n > limit) return n;
  }
  return n;
}

/**
 * What the code panel offers under a window of lines [from, to] of a file with `lines`.
 * @returns {{partial: boolean, total: number, tooBig: boolean, bytes: number}}
 *   partial: the window leaves lines out, so there is something more to show;
 *   tooBig: the file is over a cap (bytes or lines), so the full file is not drawn (the GitHub link stays).
 */
export function fullFileOffer(lines, from, to, max = FULL_FILE_MAX_BYTES, maxLines = FULL_FILE_MAX_LINES) {
  const total = lines.length;
  const partial = from > 1 || to < total;
  const bytes = partial ? utf8Bytes(lines) : 0;              // the real size, for the message (one pass)
  return { partial, total, tooBig: partial && (bytes > max || total > maxLines), bytes };
}

/** "2.4 MB" / "800 KB" for the size message. */
export function sizeText(bytes) {
  return bytes >= 1024 * 1024 ? (bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, "") + " MB" : Math.max(1, Math.round(bytes / 1024)) + " KB";
}
