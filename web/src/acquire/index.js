// Main acquisition entry point (SPEC.md "Repo acquisition").
// Tries zip via the Chrome extension first, falls back to trees+raw.
// credentials: "omit" on every GitHub API call (AGENTS.md Phase 2 rules).
// No eval, no CDN, no innerHTML (AGENTS.md Phase 2 rules).

import { repoFromZip } from "./zip.js";
import { resolveRef } from "./ref.js";
import { fetchViaTreesAndRaw, AcquireError } from "./trees.js";
export { AcquireError } from "./trees.js";
export { RateLimitError } from "./ref.js";

/**
 * Acquire a repo for scanning. Tries the zip route via the Chrome extension first (if extId is
 * known), then falls back to the trees+raw route.
 *
 * @param {{owner: string, repo: string, ref: string, commit?: string, kind?: string,
 *          extId?: string, token?: string,
 *          onProgress?: (done: number, total: number) => void,
 *          signal?: AbortSignal}}
 * @returns {Promise<{files: Map<string, Uint8Array|null>, commit: string, links: [], dirs: string[], route: "zip"|"trees"}>}
 */
export async function acquire(opts) {
  const { owner, repo, ref, commit: givenCommit, kind, extId, token, onProgress, signal } = opts;

  // Try zip via extension first
  if (extId) {
    try {
      const result = await acquireViaExtension({ owner, repo, ref, kind, extId, onProgress, signal });
      return { ...result, route: "zip" };
    } catch (e) {
      // On extension error, fall back to trees+raw
      // (not a RateLimitError — those should propagate)
      if (e && e.name === "RateLimitError") throw e;
      // Extension failed; fall through to trees+raw
    }
  }

  // Trees + raw route
  let commit = givenCommit;
  if (!commit) {
    // resolveRef needs treePath which is the ref without HEAD-defaulting
    // For the trees+raw route, we pass the ref as the treePath when it's not HEAD
    const treePath = ref === "HEAD" ? null : ref;
    const resolved = await resolveRef(owner, repo, treePath, { token });
    commit = resolved.commit;
  }

  const { files, links, dirs } = await fetchViaTreesAndRaw(owner, repo, commit, { token, onProgress, signal });
  return { files, commit, links, dirs, route: "trees" };
}

/**
 * Acquire a repo via the Chrome extension port protocol.
 * Sends {downloadZip, owner, repo, ref, kind}, collects base64 chunks until done/error,
 * decodes and passes to repoFromZip.
 *
 * @param {{owner, repo, ref, kind, extId, onProgress, signal}}
 * @returns {Promise<{files, commit, links, dirs}>}
 */
async function acquireViaExtension({ owner, repo, ref, kind, extId, onProgress, signal }) {
  // chrome.runtime.connect is only available in browser extension contexts.
  // If not available, throw so we fall back to trees+raw.
  if (typeof globalThis.chrome === "undefined" ||
      typeof globalThis.chrome.runtime === "undefined" ||
      typeof globalThis.chrome.runtime.connect !== "function") {
    throw new Error("Chrome extension API not available");
  }

  return new Promise((resolve, reject) => {
    let port;
    try {
      port = globalThis.chrome.runtime.connect(extId);
    } catch (e) {
      reject(e);
      return;
    }

    const chunks = [];
    let totalBytes = 0;

    const onAbort = () => {
      port.disconnect();
      reject(new Error("aborted"));
    };
    if (signal) signal.addEventListener("abort", onAbort, { once: true });

    port.onMessage.addListener((msg) => {
      if (msg.chunk) {
        // Decode base64 chunk
        const binary = atob(msg.chunk);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        chunks.push(bytes);
        totalBytes += bytes.length;
        if (onProgress) onProgress(totalBytes, totalBytes); // indeterminate
      } else if (msg.done) {
        if (signal) signal.removeEventListener("abort", onAbort);
        port.disconnect();
        // Concatenate all chunks
        const merged = new Uint8Array(totalBytes);
        let offset = 0;
        for (const chunk of chunks) {
          merged.set(chunk, offset);
          offset += chunk.length;
        }
        try {
          const result = repoFromZip(merged);
          resolve(result);
        } catch (e) {
          reject(e);
        }
      } else if (msg.error) {
        if (signal) signal.removeEventListener("abort", onAbort);
        port.disconnect();
        reject(new Error(`Extension error: ${msg.error}`));
      }
    });

    port.onDisconnect.addListener(() => {
      if (signal) signal.removeEventListener("abort", onAbort);
      const err = globalThis.chrome.runtime.lastError;
      if (err) reject(new Error(`Extension disconnected: ${err.message}`));
    });

    // Send the download request
    port.postMessage({ downloadZip: true, owner, repo, ref, kind });
  });
}
