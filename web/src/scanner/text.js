// Port of walkthrough/langs/text.py (decode, count_lines, split_lines) and the code-point helpers
// the port needs (SPEC.md "Scanner port": Python's len() and sorted() count code points).
// Lines count "\n" only, as GitHub does: "\r\n" is one break; a lone "\r", form feed, U+2028 and
// U+2029 stay inside their line.

// Python's bytes.decode("utf-8", errors="replace") keeps a BOM as U+FEFF; TextDecoder strips it unless told not to.
const UTF8 = new TextDecoder("utf-8", { ignoreBOM: true });

/** decode(): UTF-8 with replacement, then "\r\n" folded to "\n". */
export function decode(bytes) {
  const text = UTF8.decode(bytes);
  return text.includes("\r\n") ? text.replaceAll("\r\n", "\n") : text;
}

/** count_lines(): the "\n" count, plus one for a last line without "\n". */
export function countLines(text) {
  if (!text) return 0;
  let n = 0;
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) n++;
  return text.endsWith("\n") ? n : n + 1;
}

/** LineCounter over raw bytes: same result as countLines(decode(bytes)) (0x0A never occurs inside a UTF-8 sequence). */
export function countLinesBytes(bytes) {
  if (!bytes.length) return 0;
  let n = 0;
  for (let i = 0; i < bytes.length; i++) if (bytes[i] === 10) n++;
  return bytes[bytes.length - 1] === 10 ? n : n + 1;
}

/** split_lines(): split on "\n" only; length equals countLines(text). */
export function splitLines(text) {
  if (!text) return [];
  const rows = text.split("\n");
  if (text.endsWith("\n")) rows.pop();
  return rows;
}

/** Python's text[:n] (n code points). */
export function cpSlice(text, n) {
  let i = 0, count = 0;
  while (i < text.length && count < n) {
    const c = text.codePointAt(i);
    i += c > 0xffff ? 2 : 1;
    count++;
  }
  return text.slice(0, i);
}

/** Python's str ordering (by code point), for sorting paths exactly like sorted(). */
export function cpCompare(a, b) {
  if (a === b) return 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; ) {
    const x = a.codePointAt(i), y = b.codePointAt(i);
    if (x !== y) return x < y ? -1 : 1;
    i += x > 0xffff ? 2 : 1;
  }
  return a.length < b.length ? -1 : a.length > b.length ? 1 : 0;
}
export const cpSort = (arr) => arr.sort(cpCompare);
