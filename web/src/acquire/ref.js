// Ref resolution for GitHub URLs (SPEC.md "Repo acquisition": ref resolution).
// No network inside the scanner; this module is part of acquisition only.
// credentials: "omit" on every fetch (AGENTS.md Phase 2 rules).

export class RateLimitError extends Error {
  constructor(resetAt) {
    super("GitHub rate limit reached");
    this.name = "RateLimitError";
    this.resetAt = resetAt;
  }
}

/**
 * Checks a string against a strict subset of git check-ref-format:
 * returns true if safe to use in a URL.  Refuses: "..", "~", "^", ":", "?",
 * "*", "[", "\", spaces, control characters, "@{", ".lock" suffix, leading/trailing "/"
 */
export function checkRef(ref) {
  if (!ref || typeof ref !== "string") return false;
  // Control characters (0x00–0x1f) and DEL (0x7f)
  for (let i = 0; i < ref.length; i++) {
    const c = ref.charCodeAt(i);
    if (c <= 0x1f || c === 0x7f) return false;
  }
  // Forbidden characters
  if (/[~^:?*[\\ ]/.test(ref)) return false;
  // Forbidden sequences
  if (ref.includes("..")) return false;
  if (ref.includes("@{")) return false;
  // Forbidden suffix
  if (ref.endsWith(".lock")) return false;
  // No leading or trailing slash
  if (ref.startsWith("/") || ref.endsWith("/")) return false;
  // No empty segments (consecutive slashes)
  if (ref.includes("//")) return false;
  return true;
}

const SHA_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;

/**
 * Build request headers for the GitHub API.
 * credentials: "omit" (AGENTS.md). No API key beyond optional token.
 */
function ghHeaders(token, accept = "application/vnd.github+json") {
  const h = { Accept: accept };
  if (token) h["Authorization"] = `Bearer ${token}`;
  return h;
}

/**
 * Handle a GitHub API response: throw RateLimitError on 403/429, throw on other errors.
 */
async function ghFetch(url, opts = {}) {
  const res = await fetch(url, { credentials: "omit", ...opts });
  if (res.status === 403 || res.status === 429) {
    const resetHeader = res.headers.get("x-ratelimit-reset");
    const resetAt = resetHeader ? new Date(Number(resetHeader) * 1000) : null;
    throw new RateLimitError(resetAt);
  }
  return res;
}

/**
 * Resolves a GitHub link to {ref, commit, kind} where kind is "branch"|"tag"|"commit"|"head".
 * - If treePath is null/empty: ref="HEAD", kind:"head".
 * - If treePath is a 40- or 64-hex string: returns it as kind:"commit", commit:treePath.
 * - Otherwise: calls GET /repos/{o}/{r}/git/matching-refs/heads/{first-segment}
 *   then /tags/{first-segment}, picks the longest whole-segment match.
 * - On 403/429: throws RateLimitError with reset timestamp from x-ratelimit-reset.
 *
 * @param {string} owner
 * @param {string} repo
 * @param {string|null} treePath  — the part after /tree/ in the URL, or null
 * @param {{token?: string}} opts
 * @returns {Promise<{ref: string, commit: string, kind: string}>}
 */
export async function resolveRef(owner, repo, treePath, opts = {}) {
  const { token } = opts;

  // Validate owner and repo
  if (!owner || !repo) throw new Error("owner and repo are required");

  // No /tree/ part: use HEAD
  if (!treePath) {
    const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/HEAD`;
    const res = await ghFetch(url, {
      headers: ghHeaders(token, "application/vnd.github.sha"),
    });
    if (!res.ok) throw new Error(`GitHub API error ${res.status} resolving HEAD`);
    const commit = (await res.text()).trim();
    return { ref: "HEAD", commit, kind: "head" };
  }

  // Validate and split path segments
  const segments = treePath.split("/");
  const firstSegment = segments[0];
  if (!firstSegment) throw new Error("empty treePath");

  // If the first (and only) segment is a full SHA, it's a commit reference
  if (SHA_RE.test(firstSegment) && segments.length === 1) {
    return { ref: firstSegment, commit: firstSegment, kind: "commit" };
  }

  // If all of treePath is a SHA (e.g. 40-hex only path), treat as commit
  if (SHA_RE.test(treePath)) {
    return { ref: treePath, commit: treePath, kind: "commit" };
  }

  // Try to find a matching branch or tag via matching-refs API.
  // We try heads first, then tags. We pick the longest whole-segment match.

  if (!checkRef(firstSegment)) throw new Error(`unsafe ref segment: ${firstSegment}`);

  const encodedFirst = encodeURIComponent(firstSegment);
  const headsUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/matching-refs/heads/${encodedFirst}`;
  const tagsUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/matching-refs/tags/${encodedFirst}`;

  const [headsRes, tagsRes] = await Promise.all([
    ghFetch(headsUrl, { headers: ghHeaders(token) }),
    ghFetch(tagsUrl, { headers: ghHeaders(token) }),
  ]);

  let headRefs = [], tagRefs = [];
  if (headsRes.ok) headRefs = await headsRes.json();
  if (tagsRes.ok) tagRefs = await tagsRes.json();

  // Each item is { ref: "refs/heads/<name>", object: { sha } }
  // Find the longest ref name that matches whole segments of treePath.
  let best = null, bestLen = -1, bestKind = null;
  for (const item of headRefs) {
    const name = item.ref.replace(/^refs\/heads\//, "");
    if (refMatchesPath(name, treePath) && name.length > bestLen) {
      best = { ref: name, commit: item.object.sha, kind: "branch" };
      bestLen = name.length;
    }
  }
  for (const item of tagRefs) {
    const name = item.ref.replace(/^refs\/tags\//, "");
    if (refMatchesPath(name, treePath) && name.length > bestLen) {
      best = { ref: name, commit: item.object.sha, kind: "tag" };
      bestLen = name.length;
    }
  }

  if (best) return best;

  // Last resort: try to resolve as a commit SHA via the commits API
  if (!checkRef(treePath)) throw new Error(`no branch or tag matched: ${treePath}`);
  const commitUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${encodeURIComponent(treePath)}`;
  const res = await ghFetch(commitUrl, {
    headers: ghHeaders(token, "application/vnd.github.sha"),
  });
  if (!res.ok) throw new Error(`GitHub API error ${res.status}: could not resolve ref ${treePath}`);
  const commit = (await res.text()).trim();
  return { ref: treePath, commit, kind: "branch" };
}

/**
 * Returns true if refName matches the beginning of path at a whole-segment boundary.
 * e.g. "feature/my-branch" matches "feature/my-branch/src/index.js"
 * but not "feature/my-branchX/..."
 */
function refMatchesPath(refName, path) {
  if (refName === path) return true;
  if (path.startsWith(refName + "/")) return true;
  return false;
}
