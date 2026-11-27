// Scanner Worker for the Studio page (SPEC.md "Scanner port": the scanner runs in a Worker).
// Receives {type: "scan", entries: [[path, ArrayBuffer|null, byteOffset, byteLength], ...], opts}
// and posts back {type: "result", map} or {type: "error", message}.
// Each entry carries its own offset and length, so files that are views into one shared buffer
// arrive as exactly the bytes acquisition produced. No network, no eval (AGENTS.md).
import { scan } from "../scanner/scan.js";

self.onmessage = async (e) => {
  if (!e.data || e.data.type !== "scan") return;
  const { entries, opts } = e.data;
  try {
    const files = new Map();
    for (const [path, buf, off, len] of entries) {
      files.set(path, buf != null ? new Uint8Array(buf, off, len) : null);
    }
    // opts: {repoName, source, ref, commit, links, dirs}, built by scanOptions() in scan-opts.js.
    const map = await scan(files, opts);
    self.postMessage({ type: "result", map });
  } catch (err) {
    self.postMessage({ type: "error", message: err?.message || String(err) });
  }
};
