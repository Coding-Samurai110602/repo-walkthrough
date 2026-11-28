// Folder lines for the Folders page (Issue 57): index.directories is [{path, purpose}], one plain line
// per folder. Built by code from the folder notes generate() already wrote (no model call), so the
// Studio fills it and the viewer can rebuild it from the parts of a walkthrough published before.
// Pure: used by web/src/studio/generate.js and web/src/viewer/views.js.

const MAX_LINE = 240;
export const MAX_DIRECTORIES = 200;   // a 20,000-file repo can have thousands of folders: keep the shallowest

/** The first sentence of a note (up to MAX_LINE characters). A loop, not a regex. */
export function oneLine(text) {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  for (let i = 0; i < s.length && i < MAX_LINE; i++) {
    const c = s[i];
    if ((c === "." || c === "!" || c === "?") && (i + 1 === s.length || s[i + 1] === " ")) return s.slice(0, i + 1);
  }
  if (s.length <= MAX_LINE) return s;
  let cut = s.slice(0, MAX_LINE - 1);
  const last = cut.charCodeAt(cut.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1);   // never half an emoji
  return cut.trimEnd() + "…";
}

/**
 * @param {{path: string, plain?: string}[]} folders  folder notes
 * @returns {{path: string, purpose: string}[]}  root first, then by path; folders without a note
 *   are left out; over `max`, the shallowest folders are kept
 */
export function directoryLines(folders, max = MAX_DIRECTORIES) {
  const out = [], seen = new Set();
  for (const f of folders || []) {
    const path = String(f?.path ?? "");
    const purpose = oneLine(f?.plain);
    if (!purpose || seen.has(path)) continue;
    seen.add(path);
    out.push({ path, purpose });
  }
  const depth = (p) => (p === "" ? 0 : p.split("/").length);
  const kept = out.length > max
    ? out.sort((a, b) => depth(a.path) - depth(b.path) || (a.path < b.path ? -1 : 1)).slice(0, max)
    : out;
  return kept.sort((a, b) => (a.path === b.path ? 0 : a.path === "" ? -1 : b.path === "" ? 1 : a.path < b.path ? -1 : 1));
}
