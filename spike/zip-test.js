// Spike: can a normal page download a repo zip from GitHub, or does the extension have to?
// Four paths, each reported with what the browser actually did:
//   1. direct fetch of the REST zipball URL (api.github.com, 302 to codeload)
//   2. direct fetch of codeload.github.com
//   3. the extension's background worker (externally_connectable port, base64 chunks)
//   4. no zip at all: the git trees API plus raw.githubusercontent.com (the no-extension fallback)
// Nothing downloaded is run. Results go in as text only.
import * as fflate from "https://cdn.jsdelivr.net/npm/fflate@0.8.3/esm/browser.js";
import { readCentralDirectory, topFolder, repoPath, entryBytes } from "./zip-reader.js";

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const OWNER_RE = /^[A-Za-z0-9-]{1,39}$/, REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;
const EXT_ID_RE = /^[a-p]{32}$/;
const results = [];

// Values handed over by the extension (or typed in). Shown as text, validated before use.
const fromExt = { owner: params.get("owner"), repo: params.get("repo"), ref: params.get("ref"),
  refkind: params.get("refkind"), via: params.get("via"), ext: params.get("ext"), view: params.get("view") };
if (fromExt.owner || fromExt.view) {
  $("ext-card").hidden = false;
  $("ext-params").textContent = JSON.stringify(fromExt, null, 1);
}
$("zip-repo").value = fromExt.owner && fromExt.repo ? `${fromExt.owner}/${fromExt.repo}` : "DaveGamble/cJSON";
$("zip-ref").value = fromExt.ref || "HEAD";
$("zip-kind").value = ["branch", "tag", "commit"].includes(fromExt.refkind) ? fromExt.refkind : "unknown";
$("zip-ext").value = EXT_ID_RE.test(fromExt.ext || "") ? fromExt.ext : "";

function target() {
  const [owner, repo] = $("zip-repo").value.trim().split("/");
  if (!OWNER_RE.test(owner || "") || !REPO_RE.test(repo || "")) throw new Error("owner/repo is not valid");
  return { owner, repo, ref: $("zip-ref").value.trim() || "HEAD", kind: $("zip-kind").value };
}
const encRef = r => r.split("/").map(encodeURIComponent).join("/");
function refPath(ref, kind) {
  if (ref === "HEAD" || /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(ref)) return ref;
  return (kind === "branch" ? "refs/heads/" : kind === "tag" ? "refs/tags/" : "") + encRef(ref);
}

function show(r) {
  results.push(r);
  const li = document.createElement("li");
  li.className = r.ok ? "pass" : "fail";
  li.textContent = `${r.path}: ${r.ok ? "OK" : "FAILED"} in ${r.ms} ms — ${r.detail}`;
  $("zip-results").append(li);
  window.__zipResults = results;   // spike only: read by the automated test
}

function summarise(buf) {
  const cd = readCentralDirectory(buf);
  const top = topFolder(cd.entries);
  const files = cd.entries.filter(e => !e.isDir && !e.isLink);
  for (const e of cd.entries) repoPath(e.name, top);
  const readme = files.find(e => /^[^/]+\/readme(\.md)?$/i.test(e.name));
  let readmeLines = null;
  if (readme) {
    const text = new TextDecoder().decode(entryBytes(buf, readme, fflate));
    readmeLines = text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
  }
  return `${buf.length} bytes; ${cd.entries.length} entries, ${files.length} files, `
    + `${cd.entries.filter(e => e.isLink).length} symlinks, ${cd.total} bytes uncompressed; top folder ${top}; `
    + `commit from zip comment ${cd.commit || "MISSING"}`
    + (readme ? `; README inflated: ${readmeLines} lines` : "");
}

async function direct(path, url) {
  const t0 = performance.now();
  try {
    const r = await fetch(url, { credentials: "omit" });
    const buf = new Uint8Array(await r.arrayBuffer());
    show({ path, ok: true, ms: Math.round(performance.now() - t0), detail: `HTTP ${r.status}, final URL ${r.url}; ` + summarise(buf) });
  } catch (e) {
    show({ path, ok: false, ms: Math.round(performance.now() - t0),
      detail: `${e.name}: ${e.message} (a CORS refusal shows only as a TypeError here; DevTools Console has the reason)` });
  }
}

$("zip-api").addEventListener("click", () => {
  const t = target();
  direct("direct: api.github.com zipball", `https://api.github.com/repos/${t.owner}/${t.repo}/zipball/${encRef(t.ref)}`);
});
$("zip-codeload").addEventListener("click", () => {
  const t = target();
  direct("direct: codeload.github.com", `https://codeload.github.com/${t.owner}/${t.repo}/legacy.zip/${refPath(t.ref, t.kind)}`);
});

$("zip-via-ext").addEventListener("click", () => {
  const t = target(), ext = $("zip-ext").value.trim();
  const t0 = performance.now();
  if (!EXT_ID_RE.test(ext)) { show({ path: "via extension", ok: false, ms: 0, detail: "no extension id (open this page from the extension)" }); return; }
  if (!globalThis.chrome?.runtime?.connect) {
    show({ path: "via extension", ok: false, ms: 0, detail: "chrome.runtime is not exposed to this page (extension not installed, or origin not in externally_connectable)" });
    return;
  }
  const port = chrome.runtime.connect(ext);
  const chunks = [];
  port.onMessage.addListener(m => {
    if (m.type === "chunk") chunks[m.seq] = Uint8Array.from(atob(m.b64), c => c.charCodeAt(0));
    else if (m.type === "done") {
      let detail;
      try {
        const got = chunks.reduce((a, c) => a + c.length, 0);
        if (got !== m.bytes || chunks.length !== m.chunks) throw new Error(`expected ${m.bytes} bytes in ${m.chunks} chunks, got ${got} in ${chunks.length}`);
        const buf = new Uint8Array(got); let o = 0;
        for (const c of chunks) { buf.set(c, o); o += c.length; }
        detail = `${m.chunks} chunk(s), worker fetch ${m.ms} ms; ` + summarise(buf);
      }
      catch (e) { detail = "downloaded but refused: " + e.message; }
      show({ path: "via extension", ok: true, ms: Math.round(performance.now() - t0), detail });
      port.disconnect();
    } else if (m.type === "error") {
      show({ path: "via extension", ok: false, ms: Math.round(performance.now() - t0), detail: m.message });
      port.disconnect();
    }
  });
  port.onDisconnect.addListener(() => {
    const err = chrome.runtime.lastError;
    if (err) show({ path: "via extension", ok: false, ms: Math.round(performance.now() - t0), detail: err.message });
  });
  port.postMessage({ type: "downloadZip", owner: t.owner, repo: t.repo, ref: t.ref, kind: t.kind });
});

$("zip-trees").addEventListener("click", async () => {
  const t = target(), t0 = performance.now();
  try {
    const c = await fetch(`https://api.github.com/repos/${t.owner}/${t.repo}/commits/${encRef(t.ref)}`,
      { credentials: "omit", headers: { Accept: "application/vnd.github.sha" } });
    if (!c.ok) throw new Error(`commits API ${c.status}`);
    const commit = (await c.text()).trim();
    const tr = await fetch(`https://api.github.com/repos/${t.owner}/${t.repo}/git/trees/${commit}?recursive=1`,
      { credentials: "omit", headers: { Accept: "application/vnd.github+json" } });
    if (!tr.ok) throw new Error(`trees API ${tr.status}`);
    const remaining = tr.headers.get("x-ratelimit-remaining");
    const tree = await tr.json();
    const blobs = tree.tree.filter(e => e.type === "blob" && e.mode !== "120000");
    const first = blobs.find(e => /^readme(\.md)?$/i.test(e.path)) || blobs[0];
    const raw = await fetch(`https://raw.githubusercontent.com/${t.owner}/${t.repo}/${commit}/${encRef(first.path)}`, { credentials: "omit" });
    const bytes = new Uint8Array(await raw.arrayBuffer());
    show({ path: "no zip: trees API + raw", ok: raw.ok, ms: Math.round(performance.now() - t0),
      detail: `commit ${commit}; ${tree.tree.length} tree entries (${blobs.length} files, `
        + `${tree.tree.filter(e => e.mode === "120000").length} symlinks), truncated=${tree.truncated}; `
        + `raw ${first.path}: HTTP ${raw.status}, ${bytes.length} bytes; API calls left this hour: ${remaining}` });
  } catch (e) {
    show({ path: "no zip: trees API + raw", ok: false, ms: Math.round(performance.now() - t0), detail: `${e.name}: ${e.message}` });
  }
});

$("zip-copy").addEventListener("click", async () => {
  const text = JSON.stringify({ when: new Date().toISOString(), user_agent: navigator.userAgent, from_extension: fromExt, results }, null, 2);
  try { await navigator.clipboard.writeText(text); $("zip-copy-note").textContent = "Copied."; }
  catch { $("zip-copy-note").textContent = "Clipboard blocked."; }
});
