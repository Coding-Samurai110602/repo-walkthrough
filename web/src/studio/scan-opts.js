// Pure helpers for the Studio's "choose a repo -> acquire -> scan" wiring (SPEC.md "Studio
// (creator)" steps 2-3, "Repo acquisition", "Scanner port"). No DOM, no network, no Firebase, so
// test/studio/scan-opts.test.js runs them in Node.
//
// The scanner's inputs mean what they mean for the Python oracle (walkthrough/scan.py and the
// fixtures' *.meta.json): `source` is "owner/repo", `ref` is the ref the user asked for (a branch,
// a tag, "HEAD" or a commit id when the link named one), and `commit` is the full sha the files
// came from. The commit never stands in for the ref.

import { checkRef } from "../acquire/ref.js";

const OWNER = "[A-Za-z0-9-]{1,39}";
const REPO = "[A-Za-z0-9._-]{1,100}?";
// Whole-string match, like app/github.py's GITHUB_URL with re.fullmatch: no prefix or substring
// tests, so "https://github.com.evil.example/..." and "https://evil.example/https://github.com/..."
// never match. The /tree/ rest is checked segment by segment below.
const LINK_RE = new RegExp(`^https://github\\.com/(${OWNER})/(${REPO})(?:(?:\\.git)?/?|/tree/([A-Za-z0-9._~%@+:^/-]{1,400}?)/?)$`);
const OWNER_RE = new RegExp(`^${OWNER}$`);
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;
const SHA_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const MAX_LINK_CHARS = 600;
const MAX_REF_CHARS = 255;
/** The kinds the extension sends as ?refkind= (extension/background.js accepts these). */
export const REF_KINDS = ["branch", "tag", "commit", "unknown"];

function validRepoName(repo) {
  return REPO_RE.test(repo) && repo !== "." && repo !== "..";
}

/**
 * Parse a typed GitHub link. Returns null for anything that is not exactly
 * https://github.com/<owner>/<repo>[.git][/] or https://github.com/<owner>/<repo>/tree/<rest>.
 * `treePath` is the decoded part after /tree/ (it may hold a ref with slashes plus a folder path;
 * resolveRef() finds where the ref ends), or null when the link has no /tree/ part.
 * @param {string} raw
 * @returns {{owner: string, repo: string, treePath: string|null} | null}
 */
export function parseGithubLink(raw) {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (!s || s.length > MAX_LINK_CHARS) return null;
  const m = LINK_RE.exec(s);
  if (!m) return null;
  const [, owner, repo, rest] = m;
  if (!validRepoName(repo)) return null;
  if (rest === undefined) return { owner, repo, treePath: null };
  const segments = [];
  for (const seg of rest.split("/")) {
    let d;
    try { d = decodeURIComponent(seg); } catch { return null; }
    if (!d || d === "." || d === ".." || d.includes("/") || d.includes("\\") || /[\u0000-\u001f\u007f]/.test(d)) return null;
    segments.push(d);
  }
  // Where the ref ends and a folder path begins is only known after resolveRef() (refs may hold
  // "/"). The ref always starts with the first segment, so only that gets the git check-ref
  // rules here; later segments may be folder names (spaces, "~", …). resolveRef() checks the
  // ref it matches before it goes into any URL.
  if (!checkRef(segments[0])) return null;
  const treePath = segments.join("/");
  return { owner, repo, treePath };
}

/**
 * Parse the extension's ?owner=&repo=&ref=&refkind= (SPEC.md "Build"). The ref is used as given
 * (SPEC.md "Ref resolution": "A ref from the extension is used as given, with its kind").
 * @param {string} search  location.search
 * @returns {{owner: string, repo: string, ref: string, kind: string} | null}
 */
export function parseExtensionParams(search) {
  const p = new URLSearchParams(search || "");
  const owner = p.get("owner"), repo = p.get("repo");
  if (owner == null || repo == null) return null;
  if (!OWNER_RE.test(owner) || !validRepoName(repo)) return null;
  const ref = p.get("ref") || "HEAD";
  if (ref.length > MAX_REF_CHARS) return null;
  if (ref !== "HEAD" && !checkRef(ref)) return null;
  let kind = p.get("refkind") || "unknown";
  if (!REF_KINDS.includes(kind)) kind = "unknown";
  if (SHA_RE.test(ref)) kind = "commit";
  if (ref === "HEAD") kind = "unknown";   // HEAD has no kind; the zip route sends it as given
  return { owner, repo, ref, kind };
}

/** The link the Studio shows for a repo and ref (the inverse of parseGithubLink for refs). */
export function linkFor(owner, repo, ref) {
  const base = `https://github.com/${owner}/${repo}`;
  if (!ref || ref === "HEAD") return base;
  return `${base}/tree/${ref.split("/").map(encodeURIComponent).join("/")}`;
}

/**
 * The `kind` acquire() forwards to the extension's zip route, from resolveRef()'s kind
 * ("branch"|"tag"|"commit"|"head"). HEAD needs no kind: the extension sends it as given.
 */
export function zipKind(resolvedKind) {
  return REF_KINDS.includes(resolvedKind) ? resolvedKind : "unknown";
}

/**
 * Build the scanner's options from what acquisition returned and the ref the user asked for.
 *
 * @param {{owner: string, repo: string,
 *          resolved: {ref: string, kind?: string, commit?: string},
 *          acquired: {commit: string, links?: Array, dirs?: string[], route?: string}}} input
 *   resolved: resolveRef()'s result on a typed link, or the extension's {ref, kind} as given.
 *   acquired: acquire()'s result ({files, commit, links, dirs, route}).
 * @returns {{repoName: string, source: string, ref: string, commit: string, links: Array, dirs: string[]}}
 */
export function scanOptions({ owner, repo, resolved, acquired }) {
  if (!OWNER_RE.test(String(owner || "")) || !validRepoName(String(repo || "")))
    throw new Error(`scanOptions: invalid owner/repo ${owner}/${repo}`);
  const ref = resolved?.ref;
  if (typeof ref !== "string" || !ref) throw new Error("scanOptions: the resolved ref is missing");
  const commit = typeof acquired?.commit === "string" ? acquired.commit.toLowerCase() : "";
  if (!SHA_RE.test(commit))
    throw new Error(`scanOptions: acquisition returned no full commit sha (${acquired?.commit})`);
  return {
    repoName: repo,
    source: `${owner}/${repo}`,
    ref,
    commit,
    links: Array.isArray(acquired.links) ? acquired.links : [],
    dirs: Array.isArray(acquired.dirs) ? acquired.dirs : [],
  };
}
