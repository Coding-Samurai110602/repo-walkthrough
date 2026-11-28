# REPORT: Abhishek's loop, Fri Nov 27 session

## Checkpoint 59: PR #78 merged; session summary (Nov 28)

- PR #78 (Closes #77) merged by the steward as 1348c79. CI on the head and on main after the merge:
  `ℹ tests 652 / ℹ pass 628 / ℹ fail 0 / ℹ skipped 24`, rules 24/24. Lows → Issue #79.
- Bookkeeping: merge-log row, main merged into `abhishek`, `../rw-fullfile` and its branch removed (remote
  branch deleted by the builder: the steward's `--delete-branch` failed on its detached HEAD).
- **Redeploy needed:** the change is in the viewer bundle, so Hosting must be redeployed for it to show on the live
  site. No data change: existing walkthroughs (leveldb included) get the button without regenerating.

## Checkpoint 58: Issue 77 built, reviewed, pushed (Nov 28)

- `abhishek-fullfile` f3d5c42: the file page offers "Show the full file (N lines)" under the code when the window
  leaves lines out. It redraws from the text `fileText` already fetched at the commit (no second request), same
  highlighting, line numbers and cited marks; caps 2 MB and 20,000 lines (size message + GitHub link); full files
  over 150,000 characters are shown plain; colours cached per range; "Show fewer lines"; focus kept; open state
  per commit+path, so a `#file/<path>:<a>-<b>` link scrolls to its lines in the full file. Private / failed /
  not in the offline copy keep today's fallback. SPEC Viewer v2 "Pages" now says this.
- Reviewer: no HIGH; MEDIUMs fixed (whole-file colouring could stall: 150k cap + cache + stale-row guard; line cap;
  scroll tracking no longer scans every row); lows fixed (windowOf moved to fullfile.js and tested, aria label,
  no page jump on close, key by commit, surrogate count, no 2 MB join).
- Full web suite `ℹ tests 652 / ℹ pass 548 / ℹ fail 0 / ℹ skipped 104`. Screenshots at 1280 (dev server 5177,
  cJSON walkthrough from the fixture map + fake model; raw files from GitHub at the fixture commit, one served as
  3 MB and one as 404 by interception): preview 1–80 of 3206 → all 3206 lines coloured; `#file/cJSON.c:2900-2910`
  scrolled and marked in the full file; 2.9 MB note; 404 fallback; short file has no button; private: no request.

## Checkpoint 57: file page shows part of a file, step 1 (Issue 77) (Nov 28)

- Live report: leveldb `#file/util/coding_test.cc` shows "Lines 1–80 of 193". Issue #77 opened with the cause.
  Worktree `../rw-fullfile` on `abhishek-fullfile` from origin/main 9361c4c.
- **Cause:** the Studio stores no source lines (no excerpt cap; the Firestore 1 MB limit and the offline size
  aren't involved). The viewer fetches the whole file at the commit (`load.js` `rawUrl`/`fileText`,
  raw.githubusercontent.com, public GitHub sources only) and `codeBlock` draws a window of it: the file page
  asks for lines 1–min(lines, 80), a first-lines preview ported unchanged from the Phase 1 viewer
  (`viewer/index.html:1957`); cited ranges show ±3 lines, at most 160.
- **Hosting:** no CSP (`firebase.json` has only Cache-Control on `/sw.js`; no CSP meta tag; checked live with
  `curl -I`). raw.githubusercontent.com sends `access-control-allow-origin: *`.

## Checkpoint 56: Merge main→ashish-chat (blocked); Issue #74 / PR #76 merged; bookkeeping (Nov 28)

**PR #76 merged** (628b978, Viewer: `#file/<path>:<start>-<end>` route). Closes #74. Merge-log row appended to plan.md section 12. Main merged into `abhishek`. Worktrees rw-quota, rw-main2, rw-filerange removed. Remote branch `abhishek-file-range` deleted.

**Still needed from Abhishek (manual step):**

1. `cd /Users/abhishekrajupalathoti/Documents/hackathon/rw-chat && git push origin ashish-chat`
   - Merge commit `3b59b97` is ready there: "Merge origin/main into ashish-chat (brings in #59, #60, #71 formally)". No conflicts; full suite 633/529/0 passed. chat+ondevice 101/101. Build 2/2. Push was refused by Claude Code permission sandbox every time.
2. After the push: `gh pr comment 75 --body "$(cat .github/pr-t4-body.md)"` — (I've pre-written the comment below; paste it or run the gh command)
3. Then: `gh pr ready 75`
4. Then run the steward on #75 (or reopen this session and I will do it).

**Pre-written PR #75 comment** (paste body manually or store in a file):
> Merge of origin/main into ashish-chat completed on Abhishek's instruction (Abhishek's authorisation message: "Ashish is asleep… as project owner I authorise the following one-off exception…").
> 
> No conflict files. The only commits unique to main (52522ce and 789f004) were the merge commits for #59 and #60 — their actual code was already in ashish-chat via direct branch merges, so the working tree was identical. The merge commit (3b59b97) formally ties origin/main into the history.
> 
> Tests after merge (in rw-chat worktree, origin/ashish-chat + 3b59b97):
> - Full web suite: ℹ tests 633 / ℹ pass 529 / ℹ fail 0 / ℹ skipped 104
> - `node --test 'test/chat/*.test.js' 'test/ondevice/*.test.js'`: ℹ tests 101 / ℹ pass 101 / ℹ fail 0
> - `node --test 'test/build.test.js'`: ℹ tests 2 / ℹ pass 2 / ℹ fail 0

**Post-merge main (after PR #76 landed):** ℹ tests 564 (CI run 46120572182, success). Redeploy needed.

**What else is waiting and on whom:**
  - Steward on #75 after it's marked ready (Abhishek or loop with permission to push/gh-ready).
  - Redeploy Hosting: Abhishek (#76 + prior fixes are on main, not deployed).
  - Issue #73 lows (CRLF readmeHead, DOM test for start cards): open, Abhishek when convenient.
  - `git push origin --delete abhishek-zipfix` (remote not deleted after #54).
  - Extension reload: Abhishek (chrome://extensions → reload; PR #54 changed protocol).
  - Scratchpad cleanup: headless Chrome profiles `prof-old`, `prof-bad`, `prof-t` (rm refused).

## Checkpoint 55: PRs #71, #59, #60 merged; session summary (Nov 28)

- **PR #71** (classifyError: device_output_limit and 401 App Check; Closes #65) merged by pr-steward, commit 61e499d. Ashish had approved on the PR. CI and local tests pass. Post-merge main: ℹ tests 454 / ℹ pass 430 / ℹ fail 0 / ℹ skipped 24.
- **PR #59** (On-device wrapper: Ashish's web/src/ondevice/) merged by pr-steward, commit 52522ce. Ashish had flagged "ready to merge". CI pass. Post-merge main: ℹ tests 484 / ℹ pass 460 / ℹ fail 0 / ℹ skipped 24.
- **PR #60** (Retrieval Layers 1–2 and retrieve(): Ashish's web/src/retrieval/) merged by pr-steward, commit 789f004. Ashish had flagged "ready to merge". CI pass. Post-merge main: ℹ tests 562 / ℹ pass 538 / ℹ fail 0 / ℹ skipped 24.
- Merge-log rows appended to plan.md section 12 for all three.
- Main merged into `abhishek`. All work-list items complete.
- **What's waiting and on whom:**
  - Issue #73 lows (CRLF in readmeHead, no DOM test for start cards): open, Abhishek when convenient.
  - Issue #65 closed by #71 merge.
  - Ashish can now open the router/chat panel PR (he's back within 2 open sub-branches).
  - Redeploy Hosting: Abhishek (cobra + hey fixes + classifyError are on main but not deployed).
  - `git push origin --delete abhishek-zipfix` (remote not deleted after #54).
  - `../rw-zipfix` local worktree: safe to remove.
  - Extension reload: Abhishek (chrome://extensions → reload; needed since PR #54 changed extension protocol).
  - Scratchpad cleanup: headless Chrome profiles `prof-old`, `prof-bad`, `prof-t` (rm was refused).

## Checkpoint 54: PR #61 approved, merge left for Abhishek; session summary (Nov 28)

- PR #61 (Closes #56, #57, #58), head d565ab3. Steward: all 8 checks pass, verdict merge. CI on the head:
  `ℹ tests 436 / ℹ pass 412 / ℹ fail 0 / ℹ skipped 24` with the oracle zips, rules tests 24/24.
  `gh pr merge 61 --merge --delete-branch` was refused by the permission system; not retried. **Left for
  Abhishek:** merge #61, then the merge-log row (plan.md section 12), merge main into `abhishek`, delete
  `abhishek-cobra`, remove `../rw-cobra`, redeploy Hosting, and look at the cobra walkthrough by hand.
- Lows filed as Issue #63: oneLine cuts at "e.g."; `walkthrough/schema.py` still describes
  `directories` as top-level folders; `folders.push(...)` in viewFolders would be safer as a loop.
- Also left from earlier: delete remote `abhishek-zipfix` and `../rw-zipfix`; reload the extension;
  Issues #51, #55; #34; #32 and #37 wait for Ashish. Scratchpad deletes were refused (about 14 MB).

## Checkpoint 53: review fixes committed; disk-full recovery (Nov 28)

- The disk filled mid-session (ENOSPC on the temp volume). Checked after: both feature commits intact,
  the review fixes complete (every file parses, none cut short), `web/node_modules` complete, REPORT
  51–52 pushed. `abhishek-cobra` had not been pushed yet; it is now (d565ab3, matches origin).
- Reviewer: no HIGH. Fixed: the folder fallback loads every part on its own only for 8 parts or fewer
  (else a "Show folder notes" button) and says which modules failed, with Try again; `directories`
  capped at 200 (shallowest kept); SPEC names who writes the folder guide; the candidate list keeps every
  entry point; basename match only among code files that can start a flow; a truncated tree keeps ├──;
  tree rows capped at 2000; surrogate-safe one-line notes; `role="group"` on the tree.
  Not changed (in the PR): NOTES_VERSION not bumped (the cache key already hashes the request);
  space-led names / odd indents (same as the scanner's text); "e.g." ends a one-line note early.
- Full web suite `ℹ tests 436 / ℹ pass 332 / ℹ fail 0 / ℹ skipped 104`. Browser re-check at 1280 (dev
  server on 5174, fixture data by interception): published-style data shows all 8 folders; a broken
  part shows "Some module notes could not be loaded (site)…" with Try again and the other folders; the
  tree draws with connectors, text spans only.
- Couldn't delete scratchpad files (rm refused): headless Chrome profiles `prof-old`, `prof-bad`, `prof-t`.

## Checkpoint 52: cobra items, steps 2 and 3 (Issues 57, 58) (Nov 28)

- **Issue 57, cause:** the folder notes were generated and stored in each part (`part.folders[].plain`),
  but `generate.js` wrote `index.directories: []` with the comment "populated from folders by the
  viewer", and the viewer never did: the Folders page reads only `index.directories`.
  - Fix: `web/src/data/directories.js` `directoryLines()` (first sentence of each folder note, root
    first, then by path; by code, no model call). `generate()` fills `index.directories`; the viewer,
    when `directories` is empty (walkthroughs published before this fix, like the cobra one), rebuilds
    the lines from the parts' folder notes. The root folder shows as "(root folder)" and links to (root).
- **Issue 58:** `web/src/viewer/tree.js` `treeRows()` turns the scanner's tree text into rows with
  ├── └── │ guides (one pass, handles the "... N more entries" line and odd indents); views.js draws
  them as text spans only (guides muted and aria-hidden, folders teal and bold with "/", repo name first).
- Tests: `test/data/directories.test.js`, `test/viewer/tree.test.js` (incl. cobra's tree), and the
  cobra `generate()` test now checks 8 directories. Full web suite `ℹ tests 433 / ℹ pass 329 / ℹ fail 0 /
  ℹ skipped 104` (skips: local oracle zips).
- Screenshots at 1280 (dev server on 5174): headless Chrome can't load the published cobra walkthrough
  (App Check rejects headless Chrome, even on the real hosted site), so a cobra walkthrough was built from
  the fixture map with a fake model and served to the viewer by request interception, once with
  `directories` filled (new) and once empty (as published). Both show all 8 folders with one line each;
  the tree draws with connectors. The real published walkthrough itself was not viewed.

## Checkpoint 51: cobra items, step 1 (Issue 56, flows for libraries) (Nov 28)

- Issues #56 (flows), #57 (folder notes), #58 (file tree) opened. Worktree `../rw-cobra` on
  `abhishek-cobra` from origin/main (890d113).
- **Issue 56:** `flowCandidates(map)` in `web/src/studio/flows.js`: entry points, each module's
  `entry_files`, then the most-imported code files (ties: more lines), no tests / text / Makefiles,
  at most 20, paths as in the map. The planner prompt lists them and says to choose `entry_file`
  only from the list. `keepPlanned` matches a path that isn't in the map by file name (a candidate
  first, else the only file with that name) and logs it; else it is left out and logged. Notes now
  say "entry file not in the repo" and "title missing or repeated" separately.
  - cobra's list starts command.go (imported by 11), cobra.go (2), doc/man_docs.go (1), then the
    largest code files.
  - Tests with the cobra fixture and a scripted fake: candidates; basename match / ambiguous / left out;
    `generate()` on the cobra map gets 1 flow from a guessed `spf13/cobra/command.go`. No real AI calls.

## Checkpoint 50: PR #54 merged; session summary (Nov 27, 11:52 PM EST)

- **PR #54 merged** (pr-steward, 890d113). Issue #53 closed. CI on main: web `ℹ tests 423 / ℹ pass 399 /
  ℹ fail 0 / ℹ skipped 24`; rules `ℹ tests 24 / ℹ pass 24`.
- `gh pr merge --delete-branch` was refused for the steward; it merged without it. Remote `abhishek-zipfix`
  is left for Abhishek. Lows → Issue #55.
- Merge log row added; main merged into `abhishek`.
- **Cause:** the Studio sent `{downloadZip: true}` and waited for `{chunk}/{done}/{error}`; the extension
  handles only `{type: "downloadZip"}`, ignored anything else silently, and replies with `type` messages.
  No timeout on the Studio side. Origins, permissions and the codeload fetch were fine.
- **For Abhishek:** reload the unpacked extension (chrome://extensions → reload) and redeploy Hosting.
  Reloading alone already stops the hang on the currently deployed Studio (it falls back to trees + raw);
  the redeploy brings the zip route back.
- No deploys, no real AI calls; `../rw-run` and 5173 not touched (own servers on 4173 and 5174, stopped).

## Checkpoint 49: Issue 53 reviewed; PR #54 open (Nov 28)

- Reviewer: no HIGH. Two MEDIUMs fixed (023a624): the extension now sends `{type: "accepted"}` before asking
  codeload (the 20 s limit no longer includes codeload's cold-archive time) and `{type: "progress"}` every
  5 s (the 60 s stall timer resets on any message). LOWs fixed: postMessage in a try; a zip with no commit
  comment falls back to trees; SPEC wording (the zip is read on the page). Other LOWs answered in the PR.
- Full web suite `ℹ tests 423 / ℹ pass 319 / ℹ fail 0 / ℹ skipped 104`. Production-build browser check
  re-run on the new code at the mapped hosted origin: zip 0.4 s; silent stub → trees after 21.7 s with the
  log line; Cancel at 3.0 s, no fallback.
- **PR #54** opened (Closes #53). Handed to the pr-steward.

## Checkpoint 48: Issue 53 tested in headless Chrome (Nov 28)

Setup: the real hosted origin. Headless Chrome mapped `repo-walkthrough.web.app` to a local HTTPS
server (`--host-resolver-rules`, a throwaway self-signed cert, `--ignore-certificate-errors`), so the
page's origin was exactly `https://repo-walkthrough.web.app` and the **unmodified** extension
(`extension/`, ID mfbppkifhhnmgaidcbgncfdohnehhfcb) accepted it. Nothing touched `../rw-run` or 5173.

- **Production build** (`vite build` + `vite preview` over HTTPS on 4173). The Studio page loaded at the
  hosted origin. Generate needs a real Google sign-in, which headless Chrome can't do, so `acquire()`
  (built from the same source as a separate module, served beside the build) was called from the page:
  1. zip route, cobra main: `route zip`, commit adbc8813901b, 66 files, 1.1 s, no log lines.
  2. a stub extension that never answers: fell back after 23 s (20 s wait + trees + raw), 66 files,
     log "extension did not answer, using trees + raw".
  3. Cancel 3 s into the wait: AbortError at 3.0 s, no fallback.
  - Reproduced the bug: main's Studio code + main's extension was still waiting after 30 s. Main's
    Studio code + this branch's extension fell back to trees + raw at once (1.5 s).
- **Full Studio UI** (dev server over HTTPS on 5174 at the same mapped origin, `?fake=models`, no AI):
  - with the extension: "fetched 66 files … via the zip route", route badge "zip via extension", ~1 s.
  - with a silent stub carrying the production key (same ID): after 20 s "extension did not answer,
    using trees + raw", then "via the trees route", badge "trees + raw".
  - Cancel 3 s into the wait: "Cancelled.", Generate enabled again, and no fallback ran in the next 20 s.
- Not tested: the deployed site itself (no deploy), and a signed-in production run end to end.

## Checkpoint 47: Issue 53 (Studio hangs with the extension): cause and fix (Nov 28)

- Issue #53 opened (bug, abhishek). Worktree `../rw-zipfix` on `abhishek-zipfix` from origin/main (8c6ff19).
- **Cause: the two sides spoke different message formats, and nothing timed out.**
  - The Studio (`web/src/acquire/index.js`) sent `{downloadZip: true, …}` and waited for `{chunk}`, `{done}` or `{error}`.
  - The extension (`extension/background.js`) only handles `{type: "downloadZip"}` and silently ignored
    anything else, and it answers `{type: "start"|"chunk"(b64)|"done"|"error"(message)}`.
  - The Studio had no timeout, and a port closed without `lastError` didn't reject either: so it waited forever.
  - Origins were fine: `externally_connectable`, `config.js` `allowedOrigins` and the check all list
    `https://repo-walkthrough.web.app` and `https://repo-walkthrough.firebaseapp.com`. codeload: host permission
    present, `credentials: "omit"`, `redirect: "error"`.
- **Fix (commit on `abhishek-zipfix`):**
  - Studio sends `{type: "downloadZip"}` and reads the extension's replies; checks chunk order and the done counts.
  - First reply within 20 s (`EXT_FIRST_REPLY_MS`), then no gap over 60 s; else logs
    "extension did not answer, using trees + raw" and falls back. An error reply logs
    "extension: <message>; using trees + raw". Cancel rejects at once and never falls back.
  - Extension answers every request: a refused origin gets an error before the port closes; an unknown
    request gets an error (also under `error`, so the currently deployed Studio falls back instead of hanging).
  - SPEC.md "Zip via extension" now states the real protocol and the timeout. Permissions unchanged.
- Tests: `test/acquire/extension.test.js` (7: zip route, first-reply timeout, stall, error reply, dropped
  port / missing chunk / short zip, Cancel, no API) and `extension-worker.test.js` (5: origins, unknown
  request, invalid input / failed download, a streamed download with omit + no redirects).
  Full web suite `ℹ tests 421 / ℹ pass 317 / ℹ fail 0 / ℹ skipped 104` (skips: local oracle zips).
- Next: headless Chrome against a production build.

## Checkpoint 46: PR #50 merged; session summary (Nov 27, late night)

- **PR #50 merged** (pr-steward, 8c6ff19, 9:20 PM EST). Issues #46, #45 and #49 are closed.
  CI on main: web `ℹ tests 409 / ℹ pass 385 / ℹ fail 0 / ℹ skipped 24`; rules `ℹ tests 24 / ℹ pass 24`.
- The steward opened Issue #51 for its lows: (a) removing a failed flow stop's entry depends on the exact
  text flows.js writes (tests build it by hand); (b) `stats.module_tours` isn't recounted after edits.
- The steward deleted `abhishek-polish` on GitHub (`gh pr merge` hit the detached HEAD before its delete).
- Merge log row added; main merged into `abhishek` for #32.

| Item | PR | Result |
|---|---|---|
| Issue 46: regex-audit timing under load | #50 | merged; closed |
| Issue 45: flows lows (dedupe, one normaliser, flow stops editable) | #50 | merged; closed |
| PR #40's L1–L3 → Issue 49 | #50 | Issue opened, fixed, merged; closed |

- **No deploys and no real AI calls.** `../rw-run` and port 5173 not touched (own dev server on 5174).
- Left for Abhishek: remove `../rw-polish`; Issue #51; #34 signed-in check; #32/#37 wait for Ashish.

## Checkpoint 45: PR #50 open (Nov 27, late night)

- Reviewer: no HIGH/MEDIUM. Two LOWs fixed (ccd639b): the full re-search every 8th tick now tries only
  clear spots; a repeated failed flow stop removes its own unsupported entry (matched by rank). One LOW
  answered, not changed: `stats.module_tours` isn't recounted after edits (existing behaviour).
- Full web suite: `ℹ tests 409 / ℹ pass 385 / ℹ fail 0 / ℹ skipped 24`. L3 browser check re-run: same result.
- **PR #50** opened (`abhishek-polish` → main; Closes #46, #45, #49). Handed to the pr-steward.

## Checkpoint 44: polish PR, step 3 (Issue 49, #40's L1–L3) (Nov 27, late night)

- **Issue 49 opened** for #40's lows; all three fixed in `extension/content.js` on `abhishek-polish`:
  - L1: resize calls `schedulePlace()`, so `settle` is never the Event.
  - L2: `cancelPlace()` clears the 150 ms and settle timers when `render()` removes the button.
  - L3: a fallback spot is re-counted each 800 ms tick and moves if more controls sit under it; every
    8th tick (about 6 s) the full search runs again in case a clear spot opened.
- Headless Chrome on the cobra page at 1280 px, with a wall of fake controls down the right edge:
  - a control lands on the fallback spot: old code stays (y 96), new code moves (y 96 → 192);
  - the wall goes: new code moves back to the first clear spot (y 96), covering nothing.
  - Issue 34 re-check on the new code (400/800/1024/1280, late ⋯ after load and after resize): 0/8 covered.

## Checkpoint 43: polish PR, step 2 (Issue 45) (Nov 27, late night)

- **Issue 45, all three lows fixed** on `abhishek-polish` (de11a40):
  1. The duplicate check builds a traced flow's file set from refs the code filled (`symbolRef`), the
     same as kept flows. New test: a padded copy of a flow (2 real files + 2 missing) was kept before
     (Jaccard 2/4 = 0.5) and is now dropped as a duplicate. It fails on the old code.
  2. One path normaliser, `web/src/studio/paths.js` `repoPath`, used by the tracer tools and `symbolRef`
     (`/./src/a.js` → `src/a.js` in both). A loop, not a regex; tested, including a linear-time check.
  3. Flow stops are editable in the Studio: `edits.flowOrder` (kept apart from module orders), notes
     `flowstop:<flow>:<stop>`, `applyEdits` reorders flows, drops a removed failed stop's unsupported
     entry, and recounts `stats.flows`. The editor has a Flows section using the same stop list code as
     module tours. Driven in headless Chrome on a temporary harness (port 5174; harness deleted).
- Full web suite: `ℹ tests 408 / ℹ pass 304 / ℹ fail 0 / ℹ skipped 104` (skips: local oracle fixtures).
- Issue #49 opened for #40's L1–L3 (`gh issue create` worked this time).

## Checkpoint 42: polish PR, step 1 (Issue 46) (Nov 27, late night)

- Caught up: PR #48 merged (checkpoint 41); Abhishek deleted the merged branches and old worktrees.
- New worktree `../rw-polish` on `abhishek-polish` from origin/main (48f0156).
- **Issue 46:** `budget` in `web/test/regex-audit.test.js` now runs each check up to 3 times and fails
  only if the fastest run is 50 ms or more (Abhishek's decision on #46). The fnmatch-is-linear test uses
  the same helper. File alone: 4/4 pass.
- Next: Issue 45 lows, then an Issue + fixes for #40's L1–L3; one PR for all three.

## Checkpoint 41: PR #48 merged; session summary (Nov 27, late night)

- **PR #48 merged** (pr-steward, 48f0156, Nov 27 late night). Issue 41 is closed.
  CI on main: `ℹ tests 402 / ℹ pass 378 / ℹ fail 0 / ℹ skipped 24`; rules 24/24.
- Main fast-forwarded into `abhishek` (now at 48f0156).

**This session continued from checkpoint 40, completing the remaining item:**

| Item | PR | Result |
|---|---|---|
| Issue 41: home page, library date fix, Studio masthead | #48 | merged 48f0156; closed |

**Issue 41 details:**
- Home page (`web/index.html`, `web/src/home/home.css`, `web/src/main.js`): full landing page with hero, 3-step how-it-works, cobra demo card, try-it-yourself repo list, shared masthead.
- Library date fix (`web/src/library/list.js`): `formatDate` now crosses today/yesterday at the reader's local midnight instead of UTC midnight; local-midnight boundary test added.
- Studio masthead (`web/studio/index.html`, `web/src/studio/studio.css`, `web/src/studio/page.js`): site nav masthead added; sign-out moved from auth card to masthead.
- Reviewer: 1 MEDIUM fixed (Chrome Web Store link to unpublished extension → "coming soon"); 3 LOWs fixed (rel attr, 44px touch target, UTC/local comment).
- **No deploys and no real AI calls.**

**All Abhishek items on the work list are now done.** Remaining open items:
1. #32 (bookkeeping PR): waits for Ashish's approval on SPEC.md.
2. #37 (SPEC storm rule + extension placement): waits for Ashish.
3. Remote branches to delete (steward deletes refused): `git push origin --delete abhishek-fixes abhishek-gen abhishek-flows abhishek-viewer-design abhishek-home-polish`.
4. Issue 11 (signed-in extension check), Issues 1 and 4: Abhishek's decisions.
5. Worktrees to remove: `../rw-fixes`, `../rw-gen`, `../rw-flows`, `../rw-viewer`, `../rw-home`.

**Next for Abhishek:**
1. `firebase deploy --only hosting,firestore:rules`
2. Generate 2–3 demo walkthroughs through the Studio and publish.
3. Record the demo video (3 min or less).
4. Make the GitHub repo public.
5. Submit on Devpost by Mon Nov 30, noon EST.



*Updated at every checkpoint. Newest entry first. HANDOFF.md holds machine
state; this file says what happened and what is left.*

## Checkpoint 40: PR #47 merged; session summary (Nov 27, night)

- **PR #47 merged** (pr-steward, 4f6d82f, 8:11 PM). Issue 39 is closed.
  CI on main: `ℹ tests 401 / ℹ pass 377 / ℹ fail 0 / ℹ skipped 24`; rules 24/24.
- Main merged into `abhishek` again for #32.

**This session (Abhishek's list, in order):**

| Item | PR | Result |
|---|---|---|
| Issue 33: timeout shown as "Cancelled." | #40 | merged 9bce9e7; closed |
| Issue 34: extension button covering GitHub's ⋯ | #40 | fix merged; Issue open for the signed-in check |
| Issue 36: (root) summary + test-first tours | #42 | merged c2bb645; closed |
| Issue 39: viewer design pass | #47 | merged 4f6d82f; closed |
| Issue 25 item 4: flows phase | #44 | merged 709bc16 (+ Issue 43); Issue 25 open for items 1 and 5 |
| Merge main into `abhishek` (#32) | — | done; #32 and #37 wait for Ashish |

- **Issue 34 test:** headless Chrome, signed out, at 400/800/1024/1280 px, after a width change and after a reload.
  - Old and new code both leave every control clear; GitHub doesn't show the ⋯ signed out.
  - With a simulated late ⋯ under the button: old code covered 8/8 cases, new code 0/8.
- **Issue 39 screenshots:** at 1280/1920 on the published cobra walkthrough and on the dev sample, from a dev server on port 5174. `../rw-run` (port 5173) was not touched.
- **No deploys and no real AI calls.**

**For Abhishek:**
1. Delete the merged remote branches (the steward's deletes were refused): `git push origin --delete abhishek-fixes abhishek-gen abhishek-flows abhishek-viewer-design`.
2. Check Issue 34 while signed in to GitHub (Issue 11).
3. Re-generate cobra once to see the Issue 36 fix and the new flows. The published walkthrough predates them, so its (root) card still describes doc.
4. #40's low notes L1–L3 have no Issue: the steward's `gh issue create` was refused. They are in the merge-log row for #40.
5. Open Issues from this session's reviews: #45 (flows lows), plus #25 items 1 and 5.

## Checkpoint 39: viewer design pass in PR #47 (Nov 27, night)

- **PR #47** (`abhishek-viewer-design` → `main`, worktree `../rw-viewer`): Issue 39, every point. The new dependency is `shiki` 4.6.0, pinned and bundled; it uses the token API, so there is no innerHTML. `#chat-slot` and ReaderLocation are unchanged.
  `npm test`: `ℹ tests 401 / ℹ pass 376 / ℹ fail 1 / ℹ skipped 24`; the one failure is the regex-audit flake, 4/4 alone.
  Reviewer: no high or medium findings; 2 lows fixed, 1 note for Ashish (the dock is hidden with CSS, not `hidden`).
- Screenshots at 1280/1920 (cobra + sample) and 390, in the session scratchpad `shots/` (c1, a1, a4, a5, b1, d1, d2, a8, a9, b2, c2, c3).
- Not fully checked: cobra's (root) module map at 1280 is tight; reduced motion and offline were checked in code only.

**Next:** steward on #47 after CI; then the session summary.

## Checkpoint 38: main merged into `abhishek` (#32); spike patch put back (Nov 27, night)

- **Main (709bc16) merged into `abhishek`** (d88a196, pushed). #32 is up to date with main again. It still waits for Ashish (SPEC.md), as does #37.
- **My mistake, fixed:** the checkpoint-34 commit (beb657c) used `git commit -am` and swept in Abhishek's uncommitted hand patch in `spike/extension/content.js`. A new commit restores git's original file; the patch is back as a local, uncommitted change, as HANDOFF asks. History is not rewritten. Bookkeeping commits now `git add` their files by name.
  #32's diff vs main no longer includes the spike file.

## Checkpoint 37: PR #44 merged (Nov 27, night)

- **PR #44 merged** (pr-steward, 709bc16, 7:36 PM). The Studio now has the flows phase. Issue 43 is closed.
  CI: `ℹ tests 386 / ℹ pass 362 / ℹ fail 0 / ℹ skipped 24`; rules 24/24.
  The steward opened Issue 45 for 3 lows: the dedupe uses the draft's files, there are two path normalisers, and flow stops can't be edited.
- **Remote branches still to delete (Abhishek):** `abhishek-fixes`, `abhishek-gen`, `abhishek-flows`; the steward's deletes were refused by permissions. To delete them: `git push origin --delete abhishek-fixes abhishek-gen abhishek-flows`.
- Merge-log row for #44 added.

**Next:** #39's viewer design pass (agent still working), then merge main into `abhishek` for #32.

## Checkpoint 36: flows phase in PR #44 (Nov 27, night)

- **PR #44** (`abhishek-flows` → `main`): Issue 25 item 4, the flows phase. It also closes Issue 43.
  Reviewer: no high findings. 1 medium fixed: a model-chosen path like "constructor" resolved through Object.prototype; lookups are now own-key only, with a test. 6 lows fixed.
  `npm test`: `ℹ tests 386 / ℹ pass 361 / ℹ fail 1 / ℹ skipped 24`; the one failure is the regex-audit flake, 4/4 alone.
- Known gaps, left on the roadmap: no `tool_call` events (#25 item 5), and flow stops can't be edited in the Studio.
- Viewer design pass (#39): the viewer-builder agent is still working.

**Next:** steward on #44 after CI; then review #39's result, its screenshots and a PR; then merge main into `abhishek` for #32.

## Checkpoint 35: #40 and #42 merged; flows phase built; viewer design pass in progress (Nov 27, night)

- **PR #40 merged** (pr-steward, 9bce9e7, 7:19 PM). Post-merge main: `ℹ tests 369 / ℹ pass 345 / ℹ fail 0 / ℹ skipped 24`, rules 24/24. Issue 33 closed; Issue 34 stays open for Abhishek's signed-in check.
- **PR #42 merged** (pr-steward, c2bb645, 7:24 PM). Post-merge main: `ℹ tests 376 / ℹ pass 352 / ℹ fail 0 / ℹ skipped 24`, rules 24/24. Issue 36 closed. The steward opened Issue 43 for 2 lows; both are fixed on `abhishek-flows`.
- **Permissions refused two steward follow-ups; I'm leaving them for Abhishek and not working around them:**
  1. Deleting the merged remote branches `abhishek-fixes` and `abhishek-gen`. `gh pr merge --delete-branch` errored on rw-main's detached HEAD, and `gh api -X DELETE` was denied. To do it: `git push origin --delete abhishek-fixes abhishek-gen`.
  2. Opening an Issue for #40's low notes L1–L3 (extension/content.js); `gh issue create` was denied. The notes are in the plan.md merge-log row for #40.
- Merge-log rows for #40 and #42 added to plan.md section 12.
- **Issue 25 item 4 (flows phase):** built on `abhishek-flows` (worktree `../rw-flows`, commit 56ccc5b). It is `web/src/studio/flows.js`, ported from Phase 1: plan, tracer with function calling over 4 read-only tools on the in-memory repo, write-up at the step limit, structure, Jaccard de-dupe, check, one retry. It runs through the Limiter and the reply cache. 8 new tests.
  `npm test`: `ℹ tests 384 / ℹ pass 359 / ℹ fail 1 / ℹ skipped 24`; the one failure is the known regex-audit flake, 4/4 alone. Reviewer running; PR next.
  - I did #25 before #39 finished because the viewer agent is still working. The PRs stay separate.
- **Issue 39 (viewer design pass):** the viewer-builder agent is working in `../rw-viewer` (branch `abhishek-viewer-design`, not pushed yet), with its own dev server on port 5174. Before screenshots are in the scratchpad.

## Checkpoint 34: Issue 36 fixed, PR #42 open (Nov 27, night)

- **PR #42** (`abhishek-gen` → `main`, worktree `../rw-gen`). Two causes:
  1. `explainModule()` wrote "(root)" from the root folder's note, which rolls up doc/, site/ and .github/. Phase 1's `module_cover()` was never ported; it is now `moduleCover()` in `web/src/studio/workplan.js`.
  2. Tour stops came straight from the scanner's `tour_order`, which puts files nothing imports (tests) first. The new `tourPlan()` leaves tests out of the stops when a module has other code. The scanner itself is unchanged.
- `SCANNER_REQUIRE_ZIPS=1 npm test`: `ℹ tests 373 / ℹ pass 349 / ℹ fail 0 / ℹ skipped 24`. The new end-to-end test fails on main's generate.js. Across the 21 fixtures: 0 cover leaks, and only test-only modules still open on a test.
- Reviewer: no high or medium findings. 3 low notes fixed.
- Not done: a real re-generation of cobra (no AI calls in the loop). Abhishek can re-check after the merge.
- Steward running on #40.

**Next:** #39 viewer design pass (local worktree `../rw-viewer`, branch `abhishek-viewer-design`; pushed after #40 merges, to keep 2 open sub-branches).

## Checkpoint 33: Issues 33 + 34 fixed, PR #40 open (Nov 27, night)

New work list from Abhishek, in order: 33+34, 36, 39 (viewer design pass), 25 item 4 (flows), then a main merge into `abhishek` for #32.

- **PR #40** (`abhishek-fixes` → `main`, worktree `../rw-fixes`): Issue 33 (`isUserCancel` in `web/src/studio/outcome.js`; the SDK timeout now shows as an error) and Issue 34 (the extension places its button again as GitHub's layout settles, and re-checks its own spot every 800 ms).
  `SCANNER_REQUIRE_ZIPS=1 npm test`: `ℹ tests 369 / ℹ pass 345 / ℹ fail 0 / ℹ skipped 24`.
- Issue 34 in headless Chrome, signed out, on cobra at the dependabot branch, at 400/800/1024/1280 px after a width change and after a reload: nothing covered, for old or new code. Signed out, GitHub doesn't show the "Add file" ⋯. With a simulated late ⋯ under the button, the old code stays covered in 8/8 cases and the new code moves clear in 8/8. The signed-in check is still Abhishek's (Issue 11).
- Reviewer: no high or medium findings. One low note is answered with a comment.

**Next:** Issue 36 (root module summary + tests in tours) on `abhishek-gen` (worktree `../rw-gen`), then the steward for #40.

## Checkpoint 32: PR #38 merged; session summary (Nov 27, evening)

- **PR #38 merged** (Abhishek, 197e0b6, Nov 27 5:13 PM). Phase 2 README + Apache-2.0 LICENSE.
  Post-merge main: `ℹ tests 366 / ℹ pass 342 / ℹ fail 0 / ℹ skipped 24`.
- Merge log updated: row #38 added to plan.md section 12.
- Main merged into `abhishek` (now has README + LICENSE).

**What Abhishek needs to do to submit:**
1. `firebase deploy --only hosting,firestore:rules` (from `repo-walkthrough/`).
2. Generate 2–3 demo walkthroughs through the Studio and publish to Firestore.
3. Record the demo video (3 min or less, following the judging table in SPEC.md).
4. Make the GitHub repo public.
5. Submit on Devpost by Mon Nov 30, noon EST.

**Open for the loop:**
- PR #32 (docs): waiting for Ashish's approval on SPEC.md. Needs a main merge.

## Checkpoint 31: PR #38 open (README Phase 2 + LICENSE); hosting config verified (Nov 27, evening)

- **Work item 11 (Hosting)**: `firebase.json` already has correct rewrites (`/w/**`→viewer,
  `sw.js` cache-control). Build verified: all 4 pages (index, studio, library, w) in dist.
  `npm test`: pass 341 / fail 0 / skipped 24. Loop cannot `firebase deploy`; Abhishek deploys.
- **Work item 12 (Demo walkthroughs)**: requires real AI calls + deployed app; Abhishek does
  this manually after deploy.
- **PR #38** (`abhishek-readme` → `main`): Phase 2 README rewrite + Apache-2.0 LICENSE.
  Reviewer: no HIGH/MEDIUM. CI running (`extension` pass, `web` pending).
  Needs steward review; SPEC.md "Interfaces" unchanged so Ashish review not required.
- **Issue #37** (steward from #35): SPEC.md storm rule and extension placement need Ashish review.

**Next:** wait for PR #38 CI, then steward. After merge: work items 11-12 waiting for Abhishek
(deploy + demo walkthroughs). PR #32 (docs) still waiting for Ashish.

## Checkpoint 30: PR #35 merged; main merged into abhishek; work items 9+10 done (Nov 27, evening)

- **PR #35 merged** (pr-steward, 4c2ffac, Nov 27 5:02 PM). Post-merge main:
  `ℹ tests 366 / ℹ pass 342 / ℹ fail 0 / ℹ skipped 24`. LOW: Issue #37 opened by
  steward for SPEC.md storm+placement corrections needing Ashish's review.
- **Merge log** updated: rows for #30 and #35 added to plan.md section 12.
- **Main merged** into `abhishek` (now has library page + e2e rules tests).
- `abhishek-publish-e2e` deleted by the steward's merge.

**Next in the loop:** work item 11 (Hosting config), then 12 (Demo walkthroughs).
- Hosting: `firebase.json` already has the correct rewrites (`/w/**` → w/index.html).
  Need to verify the build test passes (library page added). Abhishek runs `firebase deploy`.
- Also open: PR #32 (docs) waiting for Ashish's approval on SPEC.md.

## Checkpoint 29: work item 9 done; PR #35 open; merge conflict resolved (Nov 27, evening)

- **Work item 9** (publish + rules end-to-end test): 5 e2e tests added to `rules.test.js`
  — run `publish()` with `makeFirestoreDb` backed by the Firestore emulator, verify
  write-order invariant (parent before blobs), `loadWalkthroughWith()` round-trip through
  real rules, private walkthrough refusal. Local: rules 24/24 (19 original + 5 new).
- **PR #35** (`abhishek-publish-e2e` → `main`): open, reviewer found no HIGH/MEDIUM.
- **Merge conflict** with main (PR #30 also modified `rules.test.js`): resolved — all
  library tests (8) and e2e tests (5) kept, `firebase/firestore` import merged
  (`serverTimestamp` added). `npm test`: pass 342 / fail 0 / skipped 24. Rules emulator:
  24/24. Conflict-resolution commit pushed (31713eb). CI running on the new head.
- **Waiting:** CI result for PR #35 (web check in progress), then steward re-review.

**Next in the loop:** wait for CI on PR #35, then re-run pr-steward.
After PR #35 merges: work item 11 (Hosting config), then 12 (Demo walkthroughs).

## Checkpoint 28: #31 merged; #30 and #32 synced; session summary (Nov 27, evening)

- **#31 merged** by pr-steward (a459ae9, 1:00 PM EST; the merge was allowed this
  time). CI on db9111f: `ℹ tests 318 / ℹ pass 307 / ℹ fail 0 / ℹ skipped 11`,
  rules 11/11. Main is green after the merge. #29 is closed. `abhishek-cleanup`
  is deleted (remote by the merge; local branch and ../rw-cleanup by me).
- Merged main (a459ae9) into `abhishek` (#32) and `abhishek-library` (#30,
  a545315; vite input keeps `library` and `sourcemap: false`). #30: `ℹ pass
  341 / ℹ fail 1` (regex-audit, 4/4 alone) / 19 skipped; build has no .map files.
- Merge-log row for #31 is added to plan.md.

**Waiting for Abhishek**
1. Merge #30 (`gh pr merge 30 --merge --delete-branch`), then add its row
   (draft in checkpoint 25).
2. #32 needs Ashish's approval (SPEC.md). Then a steward re-check and merge.
   It closes #12, #15 and #27.
3. #25 items 1 (private-reader ACL), 4 (flows phase) and 5 (Phase 1c events):
   decide the order.
4. #24 item 3: a manual pass once a walkthrough is published and the chat is
   on main.
5. LOWs with no Issue yet: #30 L1 (the 450-delete batch is shown only on the
   emulator), #30 L2 (stale "studio branch" comments in the library), and the
   regex-audit/fnmatch timing tests, which fail most full runs on this Mac
   (but pass in CI).
6. Issue #33 (page.js "Cancelled." on SDK timeouts), opened by the steward.
7. Untouched as asked: #1, #4, #11, #22.

**Next in the loop:** work item 9 (publish + rules end-to-end test).

## Checkpoint 27: steward on #31 and #32; resume-test race fixed (Nov 27, evening)

- #31: CI was red twice (run 46044290881) on `resume.test.js:74` "6 !== 5",
  the race from #26's LOW-1. The test read the cache size while the second
  in-flight call was still writing. Fixed in the test in db9111f: it waits
  until the cache stops growing. Resume passed 6/6 alone and in two full runs
  (`ℹ pass 306 / ℹ fail 1`, the fail being regex-audit, which now fails every
  full run on this Mac and passes alone and in CI). Checks 2–8 passed.
  #31 merges cleanly with #30 (git merge-tree). The steward opened Issue #33
  for the page.js "Cancelled." on SDK timeouts.
- #32: CI green, CLEAN, no HIGH/MEDIUM. Waits for #31, a main merge, and
  Ashish's approval. Its LOW (stale HANDOFF lines) is fixed here: HANDOFF's
  in-progress, work list, open PRs, merged and branches sections are current.
- pr-steward re-checking #31 at db9111f.

## Checkpoint 26: clean-up PRs #31 and #32 open (Nov 27, evening)

- Reviewer on 4d859a7 and 9a29f70: no HIGH/MEDIUM (`ℹ pass 306 / ℹ fail 0`).
  Fixed LOW 1 (stale 22-char id comment in data/load.js) and LOW 2 (a test
  that the deployed config has `sourcemap: false`) in 86e5c00.
  - LOW 3 is left for Abhishek: `web/src/studio/page.js:308` `failRun` shows
    "Cancelled." for any AbortError, the SDK timeout included. This predates
    the clean-up and needs a follow-up Issue.
- **#31** (code, `abhishek-cleanup`, 86e5c00): Closes #29; refers to #12, #24,
  #25 and #27.
- **#32** (docs and bookkeeping, `abhishek`, e277f41): Closes #12, #15 and
  #27; merges after #31. Ashish's review is requested because SPEC.md changes.
- Commented on #24 (items 1 and 2 done, item 3 open) and #25 (item 2 in #31;
  items 1, 4 and 5 are Abhishek's call).
- pr-steward is reviewing #31 (one merge attempt), then #32 (review only,
  pending Ashish).

## Checkpoint 25: #30 passed every check, merge refused (Nov 27, evening)

- pr-steward on e2a8038: CI green (run 46043250667), CLEAN, rules 19/19,
  firestore.rules unchanged, no HIGH/MEDIUM. Its one `gh pr merge 30` was
  refused by the permission system. **#30 waits for Abhishek:**
  `gh pr merge 30 --merge --delete-branch`.
  Comment: https://github.com/Coding-Samurai110602/repo-walkthrough/pull/30#issuecomment-7224664324
- Post-merge check of main 1db2ab3 (#26): `ℹ pass 304 / ℹ fail 1` (regex-audit
  flake), rules 11/11, build OK. Main is healthy.
- Merge-log rows for #23, #28 and #26 are added to plan.md section 12 on `abhishek`.
- LOWs (no Issues: the steward's `gh issue create` is refused):
  - #30 L1: whether the 450-delete batch passes the rules is only shown on
    the emulator (it fails safe).
  - #30 L2: comments in library/list.js and drafts.js still say "on the
    studio branch".
  - #30 L3: the "fnmatch is linear" timing test now flakes too, alongside
    regex-audit.
  - #26 LOW-1: the resume-test flake (checkpoint 22).
- Draft merge-log row for #30: `| #30 | Library page … | CI green on e2a8038;
  CLEAN; 339/1 and 338/2 (timing flakes, 4/4 alone), 19 skipped; rules 19/19;
  firestore.rules unchanged; build OK | Nov 27, <time> (<sha>) |`.

## Checkpoint 24: clean-up committed, in review (Nov 27, evening)

- **PR A (code)**, `abhishek-cleanup` in `../rw-cleanup`, 4d859a7 (not pushed):
  - #29 L1: `quota.js` timeout → `server`, with its test; the answerer's
    workaround is removed.
  - #27: item 2 lets `:`/`^` into folder names (the ref still gets `checkRef`)
    and adds tests. Item 3 turns source maps off in the deployed build; the
    build test turns them on for its own leak check.
  - #12: items 2 (try/catch on sendMessage) and 3 (`/blob/` links).
  - #24 item 1: the viewer's dev sample goes through `src/fakes/use.js`.
  - #25 item 2: `newId()` makes 20 chars of [A-Za-z0-9] with rejection
    sampling and no Math.random fallback.
  - Results: 305 pass / 1 regex-audit flake (4/4 alone) / 11 skipped; build
    passes with no .map files in dist; extension `node --check` and manifest OK.
- **PR B (docs)** on `abhishek`, 9a29f70: SPEC extension placement and paste
  links (#12 items 1, 3), the storm rule written as per call, matching the code
  (#27 item 1), and the steward quoting the runner's summary lines (#15).
- Decisions:
  - #27 item 1: kept the per-call rule. A cross-call count would let one
    concurrent RPM burst pause the run as daily quota.
  - #24: item 2 is already handled (2D on narrow screens, with reduced motion
    and while the 3D chunk loads). Item 3 needs a real published walkthrough
    and Ashish's chat, so #24 stays open with item 3 only.
  - #25: only item 2 is done; the rest stays for Abhishek.
- Reviewer running on both.

## Checkpoint 23: #26 merged; tidy-up done; #30 synced (Nov 27, evening)

- Abhishek merged #26 by hand: 1db2ab3, 12:34 PM EST. Main merged into
  `abhishek`.
- Tidy-up:
  - Removed worktrees: the three `.claude/worktrees/agent-*`, `../rw-ashish-docs`,
    `../rw-viewer`, `../rw-scanner-t4` and `../rw-studio-ui`. agent-a8f2c49 held
    stale Nov 26 copies of HANDOFF and plan.md (rows already in main) and helper
    scripts. rw-studio-ui held an untracked "Coming soon" `web/library/index.html`
    that #30 replaces. I looked at both before removing them.
  - Deleted local branches (all in main): abhishek-acquire, -ashish-docs,
    -scanner-t2/t3/t4, -studio-gen, -studio-ui, -viewer and four worktree-agent-*.
  - Deleted remote branches: abhishek-ashish-docs, -scanner-t4, -studio-gen,
    -viewer, -studio-ui. Left on GitHub: main, abhishek, abhishek-library.
  - Worktrees left: repo-walkthrough (abhishek), ../rw-library, ../rw-main.
- #30: merged the new main in (e2a8038). vite input `{ main, studio, w, library }`.
  339 pass / 1 regex-audit flake (4/4 alone) / 19 skipped; build OK. pr-steward
  reviewing e2a8038, with one merge attempt allowed.
- Clean-up PRs start now (#26 is in).

## Checkpoint 22: #26 passed every check again, merge refused (Nov 27, evening)

- pr-steward on 285539b: CI green (run 46042210117); up to date with main
  dc81d1f; MERGEABLE; no HIGH/MEDIUM; the vite.config.js resolution reviewed;
  paths, secrets and keywords clean. Comment:
  https://github.com/Coding-Samurai110602/repo-walkthrough/pull/26#issuecomment-7224554581
- Its `gh pr merge 26` failed first on a gh error (detached worktree), and the
  retry with `-R` was refused by the permission system ("Undermining
  Oversight"). Not retried again. **#26 waits for Abhishek:**
  `gh pr merge 26 --merge --delete-branch`.
- New LOW-1 (no Issue: the steward's `gh issue create` was refused too, and
  I didn't file it on its behalf): `web/test/studio/resume.test.js` "daily
  quota pauses; Resume finishes from the cache…" flakes in the full suite
  (`hits 6 !== saved 5`). `generate()`'s `Promise.all` (generate.js:623)
  rejects on the first daily-quota error while other calls still finish and
  get cached. Harmless in real use. Fix: `allSettled`, then rethrow.
- Draft merge-log row for #26: `| #26 | Studio page … | CI green on 285539b
  (run 46042210117); up to date with main dc81d1f; local 305/0 ×2 plus
  regex-audit and resume flakes; build OK; merge resolution reviewed; Closes #19
  | merged by hand <time> (<sha>) |`.
- Clean-up (#24, #27, #29, #12, #15, #25 ids) is held until #26 merges, as asked.
- pr-steward is reviewing #30 (review only: it lands after #26).

## Checkpoint 21: library PR #30 open (Nov 27, evening)

- pr-liaison opened #30 (https://github.com/Coding-Samurai110602/repo-walkthrough/pull/30)
  from `abhishek-library` (52b3d2b), "Closes: none", label `abhishek`, no
  reviewers (no Ashish paths). Two sub-branch PRs are open (#26, #30), which is the limit.
- Clean-up prep (read only, no edits until #26 merges):
  - #27 item 2 (tree-link folder check) is already fixed on #26: only the first
    segment gets `checkRef`. Item 4 (vite conflict) was resolved in checkpoint 19.
  - #15 was resolved by #20 (SPEC's PathEval row is gone). The remaining part
    is the steward quoting the runner's summary lines.
  - #29 L1: the limiter retries both `server` and `network`, so the Studio's
    retry behaviour doesn't change.
- pr-steward is still on #26; #30 goes to it next.

## Checkpoint 20: library synced with main and pushed (Nov 27, evening)

- Merged main (dc81d1f) into `abhishek-library`: `52b3d2b`. vite.config.js
  conflict resolved by keeping both `input.w` and `input.library`. It will
  conflict once more with #26's `studio` line; whichever lands second merges main.
- "Edit in Studio" check against #26's Studio (285539b): `studioUrl(source,
  commit)` gives `/studio/?owner=&repo=&ref=<sha>&refkind=commit`; fed through
  the Studio's own `parseExtensionParams` and `linkFor`, it pre-fills
  `https://github.com/<o>/<r>/tree/<sha>` with kind `commit`. Non-sha commits
  fall back to HEAD, a bad source to plain `/studio/`. The drafts reader's
  schema (`rw-studio`/`drafts`, keyPath `key`, `meta.{source,ref,commit}`)
  matches the Studio's store.js and `toDraft`.
- Local: 293 pass / 0 fail / 19 skipped; rules under the emulator (JDK 21)
  19/19; build passes (dist has library/, w/).
- Pushed `abhishek-library`. pr-liaison opening its PR next.

## Checkpoint 19: #26 merged with main, pushed (Nov 27, evening)

- Merged main (dc81d1f) into `abhishek-studio-ui`: `285539b`. Resolved the
  one `web/vite.config.js` hunk with `input = { main, studio, w }`, plus
  `dev` under serve and `viewerPages()` in plugins (as main).
- Local: 304 pass / 1 fail / 11 skipped (rules need the emulator). The one
  failure is the known regex-audit timing flake (COLONS 68 ms under full-suite
  load); 4/4 alone, three runs. Build passes; dist has index, studio/, w/, sw.js.
- Pushed; CI running. pr-steward re-checking #26.

## Checkpoint 18: abhishek pushed and synced with main (Nov 27, evening)

- Abhishek merged #23 (viewer, 1873551) and #28 (answerer, dc81d1f) by hand.
  #26 (Studio) hit the vite.config.js conflict and is still open.
- Pushed `abhishek` (52902ec..3fcea4c), then merged main (dc81d1f) into it
  cleanly. `abhishek` now differs from main only in progress/ files.
- Next: #26's main merge.

## Checkpoint 17: all four items done; waiting on manual merges (Nov 27, afternoon)

**Done this session:** Studio (#26), Viewer (#23), Layer 3 answerer (#28) and
the library page (local `abhishek-library`, ready).

**Library:** `abhishek-library` in `../rw-library`, head 2235b1b (cccc20d →
744c7dd main merge → 985da76 LOW fixes → 2235b1b rules tests).
- 35 library tests pass.
- Rules under the emulator (JDK 21): 19/19, with 9 new tests for the owner list
  query, listing the blobs subcollection, the delete order and outsiders refused.
- A 450-delete writeBatch passes. Repeated `get()` of the same parent counts
  once (measured; a probe with distinct gets refused 21). firestore.rules is
  unchanged.
- **Not pushed**: the two-open-sub-branch limit is used by #23 and #26. Push it
  and open the PR (pr-liaison, then pr-steward) after either merges. It also
  needs main merged in once #23 and #26 land (`vite.config.js` input hunk) and a
  check of the "Edit in Studio" pre-fill against the merged Studio.

**Abhishek, to unblock:**
1. Merge #23, #26 and #28 by hand (commands in checkpoint 15; #28 without
   `--delete-branch`). The second of #23 and #26 needs main merged in for the
   one-hunk vite.config.js conflict.
2. Add the merge-log rows to plan.md section 12 (drafts in checkpoints 7, 11
   and 15).
3. Issue #29 L1: `web/src/ai/quota.js:33` timeout → `server` (the builder's
   edit was blocked by permissions).
4. A small real run to confirm the answerer's function calling against
   Gemini, and a manual browser pass over the Studio, viewer and library.

**Open Issues created this session:** #24 (viewer LOWs), #25 (Studio
follow-ups: ACL, 20-char ids, flows phase, events), #27 (steward LOWs on #26),
#29 (answerer LOWs).

## Checkpoint 16: library reviewed (Nov 27)

- Library review: no HIGH. **MEDIUM M1:** no rules emulator tests for the owner
  list query or the owner delete path (blobs → acl → parent). An open
  question is whether a 450-delete batch hits Firestore's 20 document reads per
  request in rules. LOWs:
  - L1: the delete dialog can be closed mid-delete.
  - L2: a failed subcollection list leaves orphan blobs.
  - L3: no cap on planned deletes.
  - L4: the drafts read loads whole drafts.
  - L5: links 404 until #23 and #26 merge.
  - L6: a literal rgba on the dialog backdrop.
- L1–L4 and L6 are back with studio-builder. M1 goes to firebase-builder next
  (web/test/rules.test.js, in the same worktree), run with the scratchpad JDK
  21. If 450 deletes per batch fails the rules, the batch size drops.

## Checkpoint 15: three PRs ready, every merge blocked (Nov 27, ~12:15 PM)

**Waiting for Abhishek: merge by hand (all CI-green, CLEAN, up to date with main 7ad5986):**

| PR | Head | Command |
|---|---|---|
| #23 Viewer | a0c6ad6 | `gh pr merge 23 --merge --delete-branch` |
| #26 Studio (Closes #19) | c130db9 | `gh pr merge 26 --merge --delete-branch` |
| #28 Answerer (from `abhishek`) | 52902ec | `gh pr merge 28 --merge` (no `--delete-branch`: long-lived) |

- The auto-mode classifier refused every agent merge ("Undermining
  Oversight"). Nothing was retried or worked around.
- #23 and #26 conflict in one hunk of `web/vite.config.js`. After the first
  merges, the second needs main merged in, keeping `main`, `studio`, `w` and
  `viewerPages()`. #28 doesn't touch vite.config.js.
- Draft merge-log rows: #23 (checkpoint 7), #26 (checkpoint 11), and #28: `| #28 |
  Layer 3: cloud answerer … | CI web+extension incl. rules 11/11; local full
  suite, build, extension checks; secrets; reviewer | CI green; 223 pass / 0 fail
  / 11 skipped; L2 fixed in 52902ec; L1 in #29 | Nov 27, <time> (<sha>) |`.
- Library: `abhishek-library` (local, cccc20d + main merge 744c7dd). 27 tests,
  build OK, reviewer running. It gets pushed and opened as a PR once a slot frees.

## Checkpoint 14: answerer PR #28; all three branches synced with main (Nov 27)

- PR #28 (answerer, from `abhishek`):
  https://github.com/Coding-Samurai110602/repo-walkthrough/pull/28. Ashish is
  requested as a reviewer as a courtesy; per the steward his approval isn't
  needed, because the interface is unchanged.
- Steward held #28 on a conflict. Main had moved to 7ad5986 (PR #21, docs), and
  plan.md's #18 and #20 merge-log rows conflicted. I merged main into `abhishek`
  (5181493), keeping main's rows, so plan.md now equals main. I fixed the
  steward's L2 (fence markers in model-supplied args) in `52902ec`; 39/39 tests.
  Issue #29 tracks L1 (the quota.js timeout).
- I also merged main into `abhishek-viewer` (a0c6ad6) and `abhishek-studio-ui`
  (c130db9), so #23 and #26 stay up to date. Both merges were clean and are pushed.
- Steward is re-running on #28 and reporting the state of #23 and #26.

## Checkpoint 13: answerer reviewed and pushed; library started (Nov 27)

- Answerer review: no HIGH. The MEDIUM was no prompt-injection guard. Fixed
  in `4aaa863`: a system rule that tool output is data, BEGIN/END TOOL RESULT
  fences, and forged markers neutralised. Also fixed: abort with custom reasons,
  no raw SDK error text, a linear citation regex, cited paths with spaces, and
  read code kept for the final call. 38/38 answerer tests; build passes.
- **Blocked by the permission system:** the builder's edit of
  `web/src/ai/quota.js:33` (SDK "Timeout has expired" → `server` instead of
  `network`). I didn't retry it. The answerer maps timeouts itself. The shared
  fix (`quota.js:33` plus `web/test/ai-helpers.test.js:25-28`) is left for
  Abhishek.
- Pushed `abhishek`. pr-liaison is opening the answerer PR (from `abhishek`,
  with the bookkeeping commits), with Ashish requested as reviewer because his
  router calls A3 §7.
- Library page: studio-builder (Opus) is building it in `../rw-library` on a
  **local-only** branch `abhishek-library` from main. It will be pushed once
  #23 or #26 merges and frees a sub-branch slot.

## Checkpoint 12: answerer built (Nov 27)

- studio-builder (Opus) committed `9759b29` on `abhishek`: `answerWithTools`
  (A3 §7) with 10 tools over Layers 1–2 plus `read_lines` at commit. The
  round cap comes from `answerer_max_tool_calls`, followed by a final
  tool-free call with `responseSchema`. Errors go through `classifyError`.
  31/31 tests pass, using a scripted fake model in `web/test/answerer/`. The
  SDK function-calling facts were checked in the d.ts and esm.
- Found and fixed: `abhishek`'s `web/vite.config.js` (from 86aeff8) listed
  studio/library/w pages that exist only on the PR branches, so its build
  failed. I restored main's version; each page PR adds its own input. The build
  passes.
- Not verified without a real call: whether Gemini accepts `responseSchema`
  alongside tools (so only the final call uses it), and function responses
  with role "user" against the live API. Suggest one small real run.
- Reviewer running on `9759b29`.

## Checkpoint 11: #26 passed every check, merge blocked; answerer started (Nov 27)

- pr-steward at `b917eba`: CI green (run 46031942989), CLEAN, all checks pass.
  **`gh pr merge 26` was denied by the auto-mode classifier ("Undermining
  Oversight").** Its follow-up comment and Issue were denied too, and I did not
  post them for it. Its PR comment ends "Merging.", which is now wrong. I fixed
  the stale checklist line in the PR body myself.
- **Both #23 and #26 need Abhishek to merge them by hand.** Merge order: either;
  the second one needs main merged in to resolve the one-hunk
  `web/vite.config.js` conflict (keep `main`, `studio`, `w` and `viewerPages()`).
  Draft merge-log row for #26: `| #26 | Studio page … | CI green (run
  46031942989); CLEAN; checks 3–8 from 40105a3 (only a test line changed);
  Closes #19 | merged by hand <time> (<sha>) |`.
- With both sub-branch slots used, the Layer 3 answerer is being built on the
  long-lived `abhishek` branch (plan.md allows this): studio-builder (Opus),
  `web/src/answerer/` and `web/test/answerer/` only.

## Checkpoint 10: #26 shape fixed; CI flake fixed (Nov 27)

- `40105a3`: the index is exactly Data v2 (no `ref`, `parts: [{module, file}]`), and
  publish derives `part-NNN` from the file name. Steward: check 5 now passes.
- CI went red on `40105a3` because a new test compared two `new Date()`
  timestamps (a millisecond flake). Fixed in `b917eba` with a constant
  `generated_at`; studio tests 79/79. Updated the PR description, and noted on
  #25 that item 3 no longer applies. Withdrew Ashish's review request on #26.
- pr-steward is running again on `b917eba`.

## Checkpoint 9: steward held #26 on the data shape (Nov 27)

- pr-steward: CI green (230 pass / 0 fail / 11 skipped; rules 11/11), no HIGH or
  MEDIUM, but **check 5 failed**. `index.ref` and `index.parts[i].blob` change
  the shared Index shape without an `interface` Issue. It requested Ashish's
  review on #26. Its LOWs L3–L6 are in Issue #27.
- Decision (builder): drop both fields rather than wait on Ashish. Publish
  derives `part-NNN` from `index.parts[i].file` (`walkthrough.part-NNN.json`),
  which the viewer already maps. studio-builder is doing it.
- #23 and #26 conflict in one hunk of `web/vite.config.js` (the `input`
  object). Whichever merges second merges main in and keeps `studio`, `w` and
  `viewerPages()`.

## Checkpoint 8: studio PR #26 open (Nov 27)

- Studio fixes:
  - `1e97869`: the cache is checked before the limiter, blobs ≤ 900,000 bytes,
    the storm rule, 3 attempts, no retry while paused, `run_paused`, a
    gate-wait/in-flight split on `model_call`, and the cheap LOWs.
  - `d7eb5ee`: a cloud-only guard. I checked the SDK: a model without `mode`
    has no ChromeAdapter, so `cloudModel()` was already cloud-only.
  - 150 pass / 0 fail / 91 skip.
- I reworded an unpushed commit message ("closes #19" → "Issue 19, M3") so
  the closing keyword appears only on the PR's Closes line.
- PR #26: https://github.com/Coding-Samurai110602/repo-walkthrough/pull/26
  (Closes #19). Follow-ups are in Issue #25. pr-steward is reviewing it.
- PR #21 (docs, not from this session) is also open; I haven't touched it.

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
