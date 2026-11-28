// One normaliser for model-chosen repo paths (Issue 45 item 2), shared by the flow tracer's tools
// (flows.js) and the ref filler (generate.js symbolRef), so both read a path such as "/./src/a.js"
// the same way. Strips any mix of leading "/" and "./", and trailing "/". A loop, not a regex, so a
// long run of slashes stays linear.
export function repoPath(p) {
  const s = (typeof p === "string" ? p : p == null ? "" : String(p)).trim();
  let i = 0;
  while (i < s.length) {
    if (s[i] === "/") i += 1;
    else if (s[i] === "." && s[i + 1] === "/") i += 2;
    else break;
  }
  let j = s.length;
  while (j > i && s[j - 1] === "/") j--;
  return s.slice(i, j);
}
