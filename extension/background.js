// Repo Walkthrough extension: background service worker (SPEC.md "Chrome extension").
import "./config.js";
// - resolveRef: maps "<ref>/<path>" from a /tree/ or /blob/ URL to the real ref with one GitHub API
//   call (git/matching-refs), used when the page's own data can't be used.
// - downloadZip: a page on an allowed origin (externally_connectable) asks for a repo's zip; the
//   worker fetches it from codeload.github.com (host permission, so the page's CORS limit doesn't
//   apply: https://developer.chrome.com/docs/extensions/develop/concepts/network-requests) and
//   streams it back over the port in base64 chunks (runtime messaging is JSON, 64 MiB per message:
//   https://developer.chrome.com/docs/extensions/develop/concepts/messaging).
// Nothing downloaded is ever run; the worker never parses the zip.

const OWNER_RE = /^[A-Za-z0-9-]{1,39}$/;
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;
const SHA_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const MAX_ZIP_BYTES = 100 * 1024 * 1024;   // app/config.py MAX_REPO_KB, about 100 MB
const CHUNK_BYTES = 4 * 1024 * 1024;       // base64 of this is ~5.6 MB, far under 64 MiB
const API = "https://api.github.com";

export function validOwnerRepo(owner, repo) {
  return typeof owner === "string" && typeof repo === "string" && OWNER_RE.test(owner)
    && REPO_RE.test(repo) && repo !== "." && repo !== "..";
}

// A subset of git check-ref-format (https://git-scm.com/docs/git-check-ref-format), strict on
// purpose: anything odd is refused rather than passed to a URL.
export function validRef(ref) {
  if (typeof ref !== "string" || ref.length < 1 || ref.length > 255) return false;
  if (ref === "HEAD" || SHA_RE.test(ref)) return true;
  if (/[\x00-\x20\x7f~^:?*[\\]/.test(ref)) return false;
  if (ref.includes("..") || ref.includes("@{") || ref.includes("//")) return false;
  if (ref.startsWith("/") || ref.endsWith("/") || ref.endsWith(".")) return false;
  return ref.split("/").every(s => s.length > 0 && !s.startsWith(".") && !s.endsWith(".lock"));
}

const enc = ref => ref.split("/").map(encodeURIComponent).join("/");

async function apiJson(path) {
  const r = await fetch(API + path, { credentials: "omit",
    headers: { Accept: "application/vnd.github+json" } });
  const remaining = r.headers.get("x-ratelimit-remaining");
  if ((r.status === 403 || r.status === 429) && remaining === "0") {
    const reset = Number(r.headers.get("x-ratelimit-reset"));
    const at = Number.isFinite(reset) && reset > 0 ? new Date(reset * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "within the hour";
    throw new Error(`GitHub's hourly limit for this network is used up; it resets at ${at}`);
  }
  if (r.status === 403 || r.status === 429) throw new Error(`GitHub refused the request (${r.status})`);
  if (r.status === 404) return { status: 404, data: null, remaining };
  if (!r.ok) throw new Error(`GitHub API ${r.status}`);
  return { status: r.status, data: await r.json(), remaining };
}

// "<ref>/<path>" after /tree/ or /blob/: list the refs under the first segment (one call each for
// heads and tags) and take the longest that matches whole segments. Branch names may contain "/".
async function resolveRef(owner, repo, rest) {
  if (!validOwnerRepo(owner, repo) || typeof rest !== "string" || rest.length > 1024) throw new Error("bad input");
  const first = rest.split("/")[0];
  if (SHA_RE.test(first)) return { ref: first, kind: "commit", via: "url (commit id)" };
  if (!validRef(first)) throw new Error("bad ref");
  let best = null;
  for (const kind of ["heads", "tags"]) {
    const { status, data } = await apiJson(`/repos/${owner}/${repo}/git/matching-refs/${kind}/${enc(first)}`);
    if (status === 404) throw new Error("repository not found, or private");
    for (const r of Array.isArray(data) ? data : []) {
      const name = String(r.ref || "").replace(`refs/${kind}/`, "");
      if (!validRef(name)) continue;
      if ((rest === name || rest.startsWith(name + "/")) && (!best || name.length > best.ref.length))
        best = { ref: name, kind: kind === "heads" ? "branch" : "tag", via: "api (git/matching-refs)" };
    }
    if (best) break;
  }
  if (!best) throw new Error("no branch or tag matches this URL");
  return best;
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  // Only our own content script on github.com.
  if (sender.id !== chrome.runtime.id || !String(sender.url || "").startsWith("https://github.com/")) return;
  if (msg?.type === "resolveRef") {
    resolveRef(msg.owner, msg.repo, msg.rest).then(r => reply({ ok: true, ...r }),
      e => reply({ ok: false, error: String(e.message || e) }));
    return true;   // async reply
  }
});

// The toolbar button brings the floating button back after "Always hide".
chrome.action?.onClicked?.addListener(() => chrome.storage.local.set({ hidden: false }));

function b64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function refPath(ref, kind) {
  if (ref === "HEAD" || SHA_RE.test(ref)) return ref;
  if (kind === "branch") return "refs/heads/" + enc(ref);
  if (kind === "tag") return "refs/tags/" + enc(ref);
  return enc(ref);
}

function originAllowed(origin) {
  const cfg = globalThis.RW_CONFIG;
  if (cfg.allowedOrigins.includes(origin)) return true;
  return !!cfg.allowLocalhost && /^http:\/\/localhost(:\d{1,5})?$/.test(origin);   // dev build only
}

// The port protocol (web/src/acquire/index.js is the other side; SPEC.md "Repo acquisition"):
//   page -> {type: "downloadZip", owner, repo, ref, kind}
//   worker -> {type: "accepted"} at once, then {type: "start", url, declared}, {type: "chunk", seq, b64}...,
//             {type: "done", bytes, chunks, ms}, with {type: "progress", bytes} every 5 s meanwhile;
//             or {type: "error", message}
// Every request gets an answer: a refusal or failure is an "error" message (Issue 53). "accepted" comes
// before the codeload request, so the page's 20 s first-reply limit measures the extension, not how long
// codeload takes to build a cold archive; "progress" keeps a slow download from looking stalled.
// An error also carries `error` (the same text) because the Studio build before Issue 53 looked for
// that key: with it, an old Studio falls back to trees + raw instead of waiting.
const errorMsg = (message) => ({ type: "error", message, error: message });

chrome.runtime.onConnectExternal.addListener(port => {
  // externally_connectable already limits who can connect; check the origin again here, and say why
  // (best effort: the page falls back on the disconnect either way).
  if (!originAllowed(port.sender?.origin || "")) {
    try { port.postMessage(errorMsg("refused: this page's origin may not ask for zips")); } catch { /* gone */ }
    port.disconnect();
    return;
  }
  let busy = false, connected = true;     // one download per port at a time
  const aborter = new AbortController();  // a page that goes away stops its download
  port.onDisconnect.addListener(() => { connected = false; aborter.abort(); });
  const post = (m) => { if (connected) try { port.postMessage(m); } catch { connected = false; } };
  port.onMessage.addListener(async msg => {
    if (msg?.type !== "downloadZip") {
      post(errorMsg("refused: unknown request (expected type \"downloadZip\")"));
      return;
    }
    const { owner, repo, ref, kind } = msg;
    if (!validOwnerRepo(owner, repo) || !validRef(ref) || !["branch", "tag", "commit", "unknown"].includes(kind)) {
      post(errorMsg("refused: invalid owner, repo or ref"));
      return;
    }
    if (busy) { post(errorMsg("a download is already running")); return; }
    busy = true;
    const url = `https://codeload.github.com/${owner}/${repo}/legacy.zip/${refPath(ref, kind)}`;
    const t0 = Date.now();
    let total = 0;
    post({ type: "accepted" });
    const beat = setInterval(() => post({ type: "progress", bytes: total }), 5000);
    try {
      // codeload answers directly; any redirect is refused, and the final URL must still be codeload.
      const r = await fetch(url, { credentials: "omit", redirect: "error", signal: aborter.signal });
      if (!r.ok) throw new Error(`codeload ${r.status}`);
      if (!r.url.startsWith("https://codeload.github.com/")) throw new Error("unexpected response origin");
      const declared = Number(r.headers.get("content-length") || 0);
      if (declared > MAX_ZIP_BYTES) throw new Error(`zip is ${declared} bytes, over the limit`);
      post({ type: "start", url, declared });
      const reader = r.body.getReader();
      let seq = 0, buf = [], bufLen = 0;
      const flush = () => {
        if (!bufLen) return;
        const out = new Uint8Array(bufLen); let o = 0;
        for (const b of buf) { out.set(b, o); o += b.length; }
        post({ type: "chunk", seq: seq++, b64: b64(out) });
        buf = []; bufLen = 0;
      };
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > MAX_ZIP_BYTES) { reader.cancel(); throw new Error("zip over the size limit"); }
        buf.push(value); bufLen += value.length;
        if (bufLen >= CHUNK_BYTES) flush();
      }
      flush();
      post({ type: "done", bytes: total, chunks: seq, ms: Date.now() - t0 });
    } catch (e) {
      post(errorMsg(String(e?.message || e)));
    } finally {
      clearInterval(beat);
      busy = false;
    }
  });
});
