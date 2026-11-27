// posixpath.dirname / join / normpath, the three operations PathEval needs (python_lang.PathEval).
// These mirror CPython's posixpath exactly for the inputs PathEval produces (no absolute paths, no
// trailing-slash edge cases beyond what posixpath does).

/** posixpath.dirname(p). */
export function posixDirname(p) {
  const i = p.lastIndexOf("/");
  if (i < 0) return "";
  let head = p.slice(0, i + 1);
  // strip trailing slashes unless head is all slashes
  if (head && !/^\/+$/.test(head)) head = head.replace(/\/+$/, "");
  return head;
}

/** posixpath.join(a, *rest). */
export function posixJoin(a, ...rest) {
  let path = a;
  for (const b of rest) {
    if (b.startsWith("/")) path = b;
    else if (path === "" || path.endsWith("/")) path += b;
    else path += "/" + b;
  }
  return path;
}

/** posixpath.normpath(p). */
export function posixNormpath(p) {
  if (p === "") return ".";
  const initialSlashes = p.startsWith("/") ? (p.startsWith("//") && !p.startsWith("///") ? 2 : 1) : 0;
  const comps = p.split("/");
  const out = [];
  for (const comp of comps) {
    if (comp === "" || comp === ".") continue;
    if (comp !== ".." || (initialSlashes === 0 && out.length === 0) || (out.length && out[out.length - 1] === "..")) {
      out.push(comp);
    } else if (out.length) {
      out.pop();
    }
  }
  let result = out.join("/");
  if (initialSlashes) result = "/".repeat(initialSlashes) + result;
  return result || ".";
}
