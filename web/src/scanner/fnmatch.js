// Port of Python's fnmatch.fnmatch on POSIX, where the fixtures were built: case-sensitive
// (os.path.normcase is the identity), the whole name must match, "*" matches anything including a
// leading dot, "?" one character, [seq] / [!seq] one character from a set (ranges allowed).
// No regex: a two-pointer wildcard matcher, so a crafted 64 KB name can't make it backtrack
// exponentially (Python's own translate() uses atomic groups for the same reason).
// Characters are code points, as in Python.

function parse(pat) {
  const toks = [];
  const cs = [...pat];
  for (let i = 0; i < cs.length; i++) {
    const c = cs[i];
    if (c === "*") { if (toks.at(-1)?.t !== "*") toks.push({ t: "*" }); }
    else if (c === "?") toks.push({ t: "?" });
    else if (c === "[") {
      let j = i + 1;
      if (cs[j] === "!") j++;
      if (cs[j] === "]") j++;
      while (j < cs.length && cs[j] !== "]") j++;
      if (j >= cs.length) { toks.push({ t: "c", c: "[" }); continue; }
      let body = cs.slice(i + 1, j);
      const neg = body[0] === "!";
      if (neg) body = body.slice(1);
      const ranges = [];
      for (let k = 0; k < body.length; k++) {
        if (body[k + 1] === "-" && k + 2 < body.length) { ranges.push([body[k], body[k + 2]]); k += 2; }
        else ranges.push([body[k], body[k]]);
      }
      toks.push({ t: "set", neg, ranges });
      i = j;
    } else toks.push({ t: "c", c });
  }
  return toks;
}

function one(tok, ch) {
  if (tok.t === "?") return true;
  if (tok.t === "c") return tok.c === ch;
  const cp = ch.codePointAt(0);
  const hit = tok.ranges.some(([a, b]) => cp >= a.codePointAt(0) && cp <= b.codePointAt(0));
  return tok.neg ? !hit : hit;
}

const cache = new Map();
export function fnmatch(name, pat) {
  let toks = cache.get(pat);
  if (!toks) { toks = parse(pat); cache.set(pat, toks); }
  const s = [...name];
  let i = 0, p = 0, star = -1, mark = 0;
  while (i < s.length) {
    if (p < toks.length && toks[p].t !== "*" && one(toks[p], s[i])) { i++; p++; }
    else if (p < toks.length && toks[p].t === "*") { star = p++; mark = i; }
    else if (star !== -1) { p = star + 1; i = ++mark; }
    else return false;
  }
  while (p < toks.length && toks[p].t === "*") p++;
  return p === toks.length;
}
