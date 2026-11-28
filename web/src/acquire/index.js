// Main acquisition entry point (SPEC.md "Repo acquisition").
// Tries zip via the Chrome extension first, falls back to trees+raw.
// credentials: "omit" on every GitHub API call (AGENTS.md Phase 2 rules).
// No eval, no CDN, no innerHTML (AGENTS.md Phase 2 rules).

import { repoFromZip } from "./zip.js";
import { resolveRef } from "./ref.js";
import { fetchViaTreesAndRaw, AcquireError } from "./trees.js";
export { AcquireError } from "./trees.js";
export { RateLimitError } from "./ref.js";

// The extension's first reply must come within this time, and then no gap between messages may be
// longer than STALL_MS; otherwise the Studio uses trees + raw (Issue 53). The extension answers
// "accepted" before it asks codeload, and sends "progress" every 5 s while it downloads.
export const EXT_FIRST_REPLY_MS = 20_000;
export const EXT_STALL_MS = 60_000;

/**
 * Acquire a repo for scanning. Tries the zip route via the Chrome extension first (if extId is
 * known), then falls back to the trees+raw route.
 *
 * @param {{owner: string, repo: string, ref: string, commit?: string, kind?: string,
 *          extId?: string, token?: string,
 *          onProgress?: (done: number, total: number) => void,
 *          onLog?: (message: string) => void,
 *          signal?: AbortSignal, timeouts?: {firstReplyMs?: number, stallMs?: number}}}
 * @returns {Promise<{files: Map<string, Uint8Array|null>, commit: string, links: [], dirs: string[], route: "zip"|"trees"}>}
 */
export async function acquire(opts) {
  const { owner, repo, ref, commit: givenCommit, kind, extId, token, onProgress, onLog = () => {}, signal, timeouts } = opts;

  // Try zip via extension first
  if (extId && extensionApi()) {
    try {
      const result = await acquireViaExtension({ owner, repo, ref, kind, extId, onProgress, signal, timeouts });
      // The zip names its commit in the archive comment. Without it, trees + raw fetches by an exact
      // commit instead (a branch may have moved since the ref was resolved).
      if (!result.commit) throw new ExtensionError("the zip has no commit id");
      return { ...result, route: "zip" };
    } catch (e) {
      // Cancel stops the run; it never falls back.
      if (signal?.aborted) throw e;
      if (e && e.name === "RateLimitError") throw e;
      onLog(e?.name === "ExtensionTimeout" ? "extension did not answer, using trees + raw"
        : `extension: ${String(e?.message || e).slice(0, 200)}; using trees + raw`);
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

class ExtensionError extends Error { constructor(m) { super(m); this.name = "ExtensionError"; } }
class ExtensionTimeout extends Error { constructor(m) { super(m); this.name = "ExtensionTimeout"; } }

/** chrome.runtime.connect exists only when some extension exposes it to this page. */
function extensionApi() {
  const rt = globalThis.chrome?.runtime;
  return rt && typeof rt.connect === "function" ? rt : null;
}

function fromB64(s) {
  const binary = atob(s);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * Acquire a repo via the Chrome extension port protocol (extension/background.js):
 *   page -> {type: "downloadZip", owner, repo, ref, kind}
 *   extension -> {type: "accepted"}, {type: "start", declared}, {type: "chunk", seq, b64}*, {type: "done",
 *                bytes, chunks}, with {type: "progress", bytes} meanwhile; or {type: "error", message}.
 *   An older extension sends no "accepted" or "progress"; "start" is then its first reply.
 * Rejects (so acquire() falls back) on an error reply, a dropped port, a missing or out-of-order
 * chunk, no first reply within firstReplyMs, or a gap over stallMs; rejects with the abort reason
 * on Cancel.
 */
function acquireViaExtension({ owner, repo, ref, kind, extId, onProgress, signal, timeouts = {} }) {
  const firstReplyMs = timeouts.firstReplyMs ?? EXT_FIRST_REPLY_MS;
  const stallMs = timeouts.stallMs ?? EXT_STALL_MS;
  const rt = extensionApi();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason ?? new DOMException("Aborted", "AbortError")); return; }
    let port, settled = false, timer = 0;
    const chunks = [];
    let totalBytes = 0;
    const finish = (fn, v) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      try { port?.disconnect(); } catch { /* already gone */ }
      fn(v);
    };
    const arm = (ms, what) => {
      clearTimeout(timer);
      timer = setTimeout(() => finish(reject, new ExtensionTimeout(what)), ms);
    };
    const onAbort = () => finish(reject, signal.reason ?? new DOMException("Aborted", "AbortError"));
    signal?.addEventListener("abort", onAbort, { once: true });

    try {
      port = rt.connect(extId);
    } catch (e) {
      finish(reject, new ExtensionError(`could not connect (${e?.message || e})`));
      return;
    }
    arm(firstReplyMs, "no first reply");

    port.onMessage.addListener((msg) => {
      if (settled) return;
      try {
        const type = msg?.type;
        if (type === "error") { finish(reject, new ExtensionError(String(msg.message || "the extension refused"))); return; }
        if (type === "accepted" || type === "start" || type === "progress") { arm(stallMs, "stalled"); return; }
        if (type === "chunk") {
          if (msg.seq !== chunks.length || typeof msg.b64 !== "string") throw new ExtensionError("a chunk is missing or out of order");
          const bytes = fromB64(msg.b64);
          chunks.push(bytes);
          totalBytes += bytes.length;
          onProgress?.(totalBytes, totalBytes);   // bytes: the Studio shows KB when done === total
          arm(stallMs, "stalled");
          return;
        }
        if (type === "done") {
          if (msg.chunks !== chunks.length || msg.bytes !== totalBytes) throw new ExtensionError("the zip arrived incomplete");
          const merged = new Uint8Array(totalBytes);
          let offset = 0;
          for (const c of chunks) { merged.set(c, offset); offset += c.length; }
          finish(resolve, repoFromZip(merged));
          return;
        }
        // Anything else is ignored; the timers still run.
      } catch (e) {
        finish(reject, e);
      }
    });

    port.onDisconnect.addListener(() => {
      const err = rt.lastError;   // reading it also keeps Chrome from logging "unchecked lastError"
      finish(reject, new ExtensionError(err?.message ? `disconnected: ${err.message}` : "the extension closed the connection"));
    });

    try {
      port.postMessage({ type: "downloadZip", owner, repo, ref, kind });
    } catch (e) {
      finish(reject, new ExtensionError(`could not send the request (${e?.message || e})`));
    }
  });
}
