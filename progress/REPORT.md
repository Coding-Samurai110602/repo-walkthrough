# REPORT: Abhishek's loop, Fri Nov 27 session

*Updated at every checkpoint. Newest entry first. HANDOFF.md holds machine
state; this file says what happened and what is left.*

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
