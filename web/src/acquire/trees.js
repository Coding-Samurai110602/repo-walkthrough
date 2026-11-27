// Trees + raw fetcher for GitHub repos (SPEC.md "Repo acquisition": trees+raw route).
// Fetches the file tree via the GitHub Trees API, then fetches blobs 6 at a time
// from raw.githubusercontent.com.  No network inside the scanner.
// credentials: "omit" on every fetch (AGENTS.md Phase 2 rules).

import { pathPolicy } from "../scanner/scan.js";
import { RateLimitError } from "./ref.js";

export class AcquireError extends Error {
  constructor(message) {
    super(message);
    this.name = "AcquireError";
  }
}

/** Maximum number of blobs to fetch (after policy filtering). */
const MAX_BLOBS = 2500;

/** Number of parallel raw fetches. */
const CONCURRENCY = 6;

/**
 * Handle a GitHub API response: throw RateLimitError on 403/429.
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
 * Fetches a repo via the GitHub Trees + raw route.
 * @param {string} owner
 * @param {string} repo
 * @param {string} commit  — a resolved commit SHA
 * @param {{token?: string, onProgress?: (done: number, total: number) => void}} opts
 * @returns {Promise<{files: Map<string, Uint8Array|null>, links: [], dirs: string[]}>}
 */
export async function fetchViaTreesAndRaw(owner, repo, commit, opts = {}) {
  const { token, onProgress, signal } = opts;

  const headers = { Accept: "application/vnd.github+json" };
  if (token) headers["Authorization"] = `Bearer ${token}`;

  // Step 1: Fetch the recursive tree
  const treeUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(commit)}?recursive=1`;
  const treeRes = await ghFetch(treeUrl, { headers, signal });
  if (!treeRes.ok) throw new AcquireError(`GitHub Trees API error ${treeRes.status}`);

  const treeData = await treeRes.json();

  if (treeData.truncated) {
    throw new AcquireError("repo too large for the trees API; use the extension");
  }

  const tree = treeData.tree || [];

  // Step 2: Collect dirs, blobs, and submodules
  const dirs = [];
  const blobs = [];  // { path, policy }

  for (const item of tree) {
    if (item.type === "tree") {
      dirs.push(item.path);
    } else if (item.type === "blob") {
      const policy = pathPolicy(item.path);
      if (policy === "skip") continue;
      blobs.push({ path: item.path, policy });
    }
    // "commit" items are submodules — skip silently
  }

  // Step 3: Check the blob count limit
  const readBlobs = blobs.filter(b => b.policy === "read");
  if (readBlobs.length > MAX_BLOBS) {
    throw new AcquireError(
      `repo has ${readBlobs.length} files to fetch, over the ${MAX_BLOBS} limit; use the extension for large repos`
    );
  }

  // Step 4: Build the files map — secrets go in as null immediately
  const files = new Map();
  for (const { path, policy } of blobs) {
    if (policy === "secret") files.set(path, null);
  }

  // Step 5: Fetch blobs 6 at a time
  const toFetch = readBlobs;
  let done = 0;
  const total = toFetch.length;

  for (let i = 0; i < toFetch.length; i += CONCURRENCY) {
    const batch = toFetch.slice(i, i + CONCURRENCY);
    await Promise.all(batch.map(async ({ path }) => {
      const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(commit)}/${path}`;
      const res = await fetch(rawUrl, { credentials: "omit", signal });
      if (res.ok) {
        const buf = await res.arrayBuffer();
        files.set(path, new Uint8Array(buf));
      } else {
        // On fetch failure, treat as missing (null) rather than crashing
        files.set(path, null);
      }
      done++;
      if (onProgress) onProgress(done, total);
    }));
  }

  return { files, links: [], dirs };
}
