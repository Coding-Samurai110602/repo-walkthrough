# REPORT: Abhishek's loop, Fri Nov 27 session

*Updated at every checkpoint. Newest entry first. HANDOFF.md holds machine
state; this file says what happened and what is left.*

## Checkpoint 7: PR #23 passed every check, merge blocked (Nov 27)

- pr-steward: CI green (web, extension). Local run: 218 pass / 1 known
  regex-audit flake (4/4 alone) / 11 rules skipped (CI runs them). Viewer/data
  35/35. No fakes in dist, chat mount `#chat-slot`, no Ashish paths, no
  HIGH/MEDIUM. LOWs are in Issue #24. Checks posted on the PR.
- **`gh pr merge 23 --merge --delete-branch` was refused by the permission
  system.** It was not retried or worked around. **Abhishek needs to merge #23.**
  The merge-log row is drafted below; add the sha and time after the merge.
  - `| #23 | Viewer: port the Phase 1c viewer … | CI web+extension; local full suite; prod build fake grep + vite preview /w/sample; secrets; ownership; review | CI green; 218 pass / 1 known flake / 11 skipped; no fakes; #chat-slot; lows in #24 | Nov 27, <time> (<sha>) |`
- The Layer 3 answerer can't start a branch yet: the two-open-sub-branch limit
  is used by viewer (#23, waiting for the merge) and studio-ui (fixes in progress).

## Checkpoint 6: studio reviewed (Nov 27)

- Studio review: **no HIGH**. The three MEDIUMs:
  - Cache hits use the RPM limit, so Resume and "Publish what's done" would
    take about 40 minutes on a 30-module repo.
  - Blob chunks can reach 921,600 bytes; SPEC says ≤ 900,000.
  - Event, storm rule and retry gaps (the Issue #19 area).
- All three MEDIUMs went back to studio-builder, with the cheap LOWs: the
  concurrency clamp, bad replies being cached, writeBatch split by bytes, the
  blob-name check, the ref length cap, a sign-in re-check, missing items listed
  one by one, the remove-stop unsupported bug, and a placeholder-config notice.
- To track in an Issue after the PR: the `acl/readers` UI and write, a 20-char
  id, and a SPEC note for `index.ref` and `index.parts[i].blob`.

## Checkpoint 5: viewer PR #23 open (Nov 27)

- `8b8111b` fixes all four viewer LOWs and reads the studio's `index.parts[i].blob`.
  139 pass / 0 fail / 91 skip; build passes.
- PR #23 is open: https://github.com/Coding-Samurai110602/repo-walkthrough/pull/23.
  pr-steward is reviewing and testing it in `../rw-main`. Ashish isn't
  requested as a reviewer, because none of his paths changed.

## Checkpoint 4: viewer reviewed; publish names fixed (Nov 27)

- Studio `b0a9593`: blobs are now `index` and `part-NNN` (1-based, in
  `index.parts` order, `index.parts[i].blob`), and the parent's `blobs` is
  `[{name, chunks, bytes}]`. The rules need no change. 136 pass / 0 fail.
- Viewer review: **no HIGH/MEDIUM**, four LOWs:
  1. `tour.flow` indexes the filtered flow list, not `index.flows`.
  2. The offline copy survives revoked access.
  3. Private repos report false save failures.
  4. The SW cache grows forever.

  All four went back to viewer-builder, along with a check against the
  studio's new blob shape.
- Studio review running.

## Checkpoint 3: Studio built (Nov 27)

- studio-builder (Opus) committed `7b6d4c0` on `abhishek-studio-ui` (not pushed).
  The scanner now gets `{repoName, source: "owner/repo", ref: resolved.ref,
  commit, links, dirs}` (`web/src/studio/scan-opts.js:111`). A typed link
  resolves its ref once, and the zip route uses the extension's ref. The same
  source/ref/commit go into the index. Tests cover `feature/x`, HEAD, a tag and
  a sha link. npm test: 132 pass / 0 fail / 91 skip. The build passes.
- The commit also fixes two quota-pause bugs. `web/src/ai/limiter.js`: the gate
  let bursts through (about 1,528 calls at once instead of 2). `generate.js`:
  the run hung after a daily-quota error. Both stay in this PR and are
  flagged in its description.
- Left out (later or in Issues): the flows phase, the three-429 "storm" rule and
  the `run_paused` event (Issue #19), the private-reader ACL UI, the shared
  Firestore cache, the GitHub remaining-request count, and `Schema` helpers in
  schemas.js.
- The builder was resumed to fix the publish blob names (`index`/`part-NNN`).

## Checkpoint 2: viewer built (Nov 27)

- viewer-builder (Opus) committed `4c47632` on `abhishek-viewer` (not pushed).
  It ports Phase 1c's map (Flat/3D/2D, `3d-force-graph@1.80.2` lazy chunk),
  drill-down, tours, code at commit, and amber stops. It also adds creator notes,
  an offline banner, ReaderLocation, and `#chat-slot` (a third column above
  1180px, a bottom sheet below). Fakes are reachable only under
  `import.meta.env.DEV`: in `vite preview`, `/w/sample?fake=data` shows the
  "private or doesn't exist" message. 30/30 new tests pass and the build passes.
  `regex-audit` failed once under load and passed 3/3 alone.
- Not verified: a real published walkthrough offline round trip (none
  published yet), creator notes on screen, 3D on a real GPU, the chat mounted.
- Found a publish bug in studio code: part blobs were named by module id
  (`src/api~0`), which breaks the Firestore path, while SPEC says
  `index`/`part-NNN`. Sent it to studio-builder to fix in the studio-ui PR.
- Reviewer running on `4c47632`.

## Checkpoint 1: resumed (Nov 27, after the 12:43 AM usage limit)

**State found**
- `../rw-viewer` (branch `abhishek-viewer`, 0 commits ahead of main): uncommitted
  `web/src/data/index.js`, `web/src/viewer/index.js` (919 lines),
  `web/src/viewer/location.js`, `web/src/sw.js`, `web/w/index.html`. The
  builder was cut off right after writing `sw.js`.
- `../rw-studio-ui` (branch `abhishek-studio-ui`, 0 commits ahead): uncommitted
  `web/src/studio/page.js` (596 lines), `worker.js`, `web/studio/index.html`,
  `web/library/index.html`, and a `web/vite.config.js` change.
- No open PRs. No resume waiter running (`resume2.pid` is dead). caffeinate 48617 alive.
- The previous builders ran on Sonnet. Added `model: opus` to the frontmatter of
  Abhishek's five builder agents (firebase, scanner, studio, viewer, extension).
  `chat-builder` is Ashish's and was left alone.

**Defects confirmed before PRs (Abhishek's list)**
1. Viewer: `id === "sample"` and `?fake=data` load fakes without an
   `import.meta.env.DEV` guard (`web/src/viewer/index.js:896`), so production
   would serve fake data for `/w/sample`.
2. Viewer: chat mount is `#chat-mount`; the agreed id is `#chat-slot` (recorded
   in `web/README.md` and `web/dev/index.html`; SPEC.md Interfaces (A3) does not
   actually name it).
3. Studio: scanner gets `source: "trees"`, `ref: commit`, and no `dirs`. It must
   get `source: owner/repo`, the real ref (from `resolveRef` or the extension),
   the commit, and `links` + `dirs` from acquisition.
4. Viewer: a plain list, not a port of Phase 1 `viewer/index.html` (map +
   drill-down). Design is a judging criterion.

**Next:** viewer-builder (Opus) in `../rw-viewer`, studio-builder (Opus) in
`../rw-studio-ui`, in parallel. Then reviewer, pr-liaison, pr-steward. Then the
Layer 3 answerer, then the library page.
