# HANDOFF: Abhishek's autonomous loop

*Committed on the builder's branch at every checkpoint. A fresh session can
continue from this file, plan.md and AGENTS.md section 0 ("Autonomous loop").*

**Last checkpoint:** Sat Nov 28, 2:30 PM (REPORT.md checkpoint 59).

## Machine state (local, not in git)

- **caffeinate** keeps the Mac awake. Two run: 48617 (the loop's, PID in
  `progress/caffeinate.pid`) and 57233 (a second one Abhishek started by
  mistake; harmless). `pkill caffeinate` stops both.
- **Resume waiter** (Abhishek rewrote it at ~5:58 PM; PID 59138 in
  `progress/resume.pid`; don't restart or edit it): `progress/resume.sh` waits
  until 6:15 PM, then waits until `progress/loop.lock` has been idle for 5
  minutes (the earlier session has stopped, e.g. at the usage limit), then
  starts once:
  `claude -p "Resume the autonomous work: read progress/HANDOFF.md, plan.md and AGENTS.md, then continue the work loop under the same rules." --permission-mode default`
  in this folder, logging to `progress/resume.log`. **Every session touches
  `progress/loop.lock` at every step** so the waiter knows it's active.
  **Cancel:** `kill $(cat progress/resume.pid)`.
  - Permissions for the resumed session: `.claude/settings.local.json`
    (loaded only by a session started inside `repo-walkthrough/`). Allows git
    (no force, no push to main), specific `gh pr` subcommands, `gh issue`,
    `gh run`, `gh api` on this repo, npm ci/test/run, node and read-only shell.
    Denies deploys, force-push, rebase, `gh repo`, global installs, and reading
    `.env`/`TOKENS`.
  - Why not launchd or `at`: `at` is disabled here, and a LaunchAgent can't
    read `~/Documents` without a System Settings privacy change (tested). The
    waiter dies if the Mac restarts or Abhishek logs out.
- **Merges by the steward.** PR #9's `gh pr merge` was refused by Claude
  Code's auto-mode classifier under its "push to the default branch" rule (an
  agent merging into `main` counts as bypassing PR review); #6's went through,
  so the classifier is case-by-case. At Abhishek's request, the allowlist now
  has exactly `Bash(gh pr merge * --merge --delete-branch)` and
  `Bash(gh pr merge * --merge)`. The old `Bash(gh pr *)` was narrowed to
  view/list/checks/diff/create/edit/comment/checkout. Deny rules block
  `--admin`, `--auto`, `--squash`, `--rebase`, `--body`, `--subject`, chained
  commands, and `gh pr close`/`reopen`. The steward still merges only after the
  full policy passes. The 5–6 PM session started in the parent `hackathon/`
  folder, so it doesn't load this file; whether the rule works shows at the
  next merge (logged below).
- **Usage level:** this session can't read it (no usage command or status is
  visible to the agent), so it checkpoints after every step.
- **JDK 21 for local rules tests** (this Mac has Java 1.8):
  `/private/tmp/claude-501/-Users-abhishekrajupalathoti-Documents-hackathon/b7194f4a-8643-4839-a2c9-a372f59e9498/scratchpad/jdk/jdk-21.0.13.1+2/Contents/Home`.
  A reboot can clear it. CI runs the rules tests on every PR anyway.
- `spike/extension/content.js` has Abhishek's hand patch: leave it uncommitted.
- Bookkeeping commits on `abhishek` (HANDOFF, merge log) don't get their own
  PR; they reach main with the next real PR from `abhishek`.

## Branches

- `abhishek` exists now (created from main after PR #6 merged; tracks
  `origin/abhishek`). New work goes on it or on `abhishek-<topic>`
  sub-branches (max two open). Until PR #8 merges, HANDOFF.md and the merge
  log are on `abhishek` (PR #8 merged at 5:43 PM; `abhishek-setup` deleted).
  Keep the main checkout on `abhishek` when idle.
- Deleted (all 0 commits ahead of main): abhishek/status-nov26,
  abhishek/scanner-tier1, abhishek/foundation, deep-walkthrough, hybrid-ai,
  live-app, viewer, and abhishek/extension (after #6 merged). Removed the old
  worktree `../rw-review`. The steward's worktree is `../rw-main`.
- Nov 27 tidy-up: every merged sub-branch is deleted, locally and on GitHub.
  Remote branches: main, abhishek, abhishek-library.
  Worktrees: repo-walkthrough (abhishek), ../rw-library, ../rw-main (steward). The local `main` branch is stale (behind
  origin/main) and unused; use origin/main.

## Done

- PR #6 reopened. Issues #1 and #4 checked: still open.
- Ashish (`Ashishyejjala`) has accepted the invite (he's a collaborator; no
  pending invitation). Recorded in plan.md section 9.
- Rules added to plan.md section 9, AGENTS.md section 0 and the PR template:
  closing keywords only on "Closes", "fix-list item N", branch rules, the loop.
- `.claude/agents/pr-liaison.md` and `.claude/agents/pr-steward.md` added.
- plan.md section 12: merge log.

## In progress

Nothing is being built. All items on Abhishek's work lists are done:
- Issues 33+34 (PR #40), 36 (PR #42), 25 item 4 flows (PR #44, + Issue 43), 39 viewer design pass (PR #47), 41 home page + polish (PR #48), 46 + 45 + 49 (PR #50, 8c6ff19). All merged by the steward.
- Issue 53 (Studio hang with the extension): PR #54, 890d113. Remote `abhishek-zipfix` not deleted (refused for the steward): `git push origin --delete abhishek-zipfix`; local worktree `../rw-zipfix` safe to remove.
- Cobra items (Issues 56, 57, 58): PR #61, merged by Abhishek (c2d5793); merge log written, main merged into `abhishek`, `../rw-cobra` and the branch removed. Lows in Issue #63.
- hey items (Issues 66–70): PR #72, merged by the steward (04966ef); merge log written, main merged into `abhishek`, `../rw-hey` removed. Lows in Issue #73. Checkpoints for this work are in the PR description (another session was writing REPORT.md).
- Abhishek deleted the older merged branches and worktrees. `abhishek-polish` is deleted on GitHub; the local worktree `../rw-polish` (branch `abhishek-polish`) is safe to remove: `git worktree remove ../rw-polish && git branch -D abhishek-polish`.
- classifyError (Issue 65): PR #71, merged by pr-steward (61e499d); merge log written, main merged into `abhishek`. Ashish approved. Lows: app.?check on 401 (non-blocking).
- Ashish's PRs #59 (on-device wrapper, 52522ce) and #60 (retrieval Layers 1–2, 789f004) merged by pr-steward; merge log written, main merged into `abhishek`. Ashish can now open the router/chat panel PR.
- Issue 77 (file page showed only 80 lines): PR #78, 1348c79. Needs a Hosting redeploy.

## Work list (plan.md section 7)

1. CI workflow ✓
2. Scanner tiers 2–3 ✓
3. Acquisition ✓
4. Studio generation pipeline against fakes ✓ (PR #18)
5. Scanner tier 4 (Issue #16) ✓ (PR #20)
6. Layer 3 answerer ✓ (PR #28)
7. Data loading + viewer port with ReaderLocation ✓ (PR #23)
8. Studio UI ✓ (PR #26)
9. Publish + rules ✓ (PR #35, 4c2ffac)
10. Library page ✓ (PR #30, aab05a8)
11. Hosting (config ✓; Abhishek runs `firebase deploy`)
12. Demo walkthroughs (Abhishek: generate + publish 2–3 real walkthroughs after deploy)

**Plus:** README Phase 2 + LICENSE ✓ (PR #38, 197e0b6)

## Blocked action (manual step needed)

`cd /Users/abhishekrajupalathoti/Documents/hackathon/rw-chat && git push origin ashish-chat`

Merge commit `3b59b97` is ready there (no conflicts; full suite 633/529/0, chat+ondevice 101/101, build 2/2). After the push, do:
1. `gh pr comment 75 --body "..."` (see REPORT.md checkpoint 56 for the pre-written body)
2. `gh pr ready 75`
3. Run the steward on #75 (or reopen this session and I'll do it; for rule 6, Abhishek authorised the merge commit in the original message).

## Open PRs

- #75 (ashish-chat, DRAFT): Ashish's router + chat panel. Blocked on the push above.
- #32 (from `abhishek`): now only bookkeeping (plan.md, HANDOFF, REPORT); its SPEC.md
  changes reached main earlier. Up to date with main (4f6d82f). Waits for Ashish, then
  steward re-check. Closes #12, #15, #27.

## Merged in this run

- #76 Viewer file-range route (pr-steward, 628b978, Nov 28 ~2:20 AM). Closes #74.
- #71 classifyError (pr-steward, 61e499d, Nov 28 ~2 AM). Closes #65. Ashish approved.
- #59 On-device wrapper (pr-steward, 52522ce, Nov 28 1:37 AM). Closes none; Ashish's PR.
- #60 Retrieval Layers 1–2 (pr-steward, 789f004, Nov 28 1:47 AM). Closes none; Ashish's PR.
- #72 hey fixes (pr-steward, 04966ef, Nov 28 12:47 AM). Closes #66–#70.
- #61 Cobra fixes (Abhishek, c2d5793, Nov 28 12:32 AM). Closes #56–#58.
- #62 Viewer chat mount (pr-steward, 6c98ccc, Nov 28 12:32 AM). Closes #22.
- #31 Clean-up (pr-steward, a459ae9, Nov 27 1:00 PM). Closes #29; the rest of #12/#27 closes with #32.
- #26 Studio (merged by Abhishek, 1db2ab3, Nov 27 12:34 PM).
- #28 Answerer (merged by Abhishek, dc81d1f, Nov 27 12:06 PM).
- #23 Viewer (merged by Abhishek, 1873551, Nov 27 10:54 AM).

- #20 Scanner tier 4 (Nov 27, AM). All remaining languages + PathEval; 84 tests pass; CI green. Closes #16.
- #18 Studio generation pipeline (Nov 27, AM). limiter, prompts, schemas, generate, publish; 61 tests pass; CI green.
- #17 Acquisition (pr-steward, 7:42 PM). ref.js, trees.js, index.js; 131 tests pass.
- #14 Scanner tier 3 (pr-steward, 7:21 PM). imports.js, resolve.js; 63/63 tests pass.
- #13 Scanner tier 2 (pr-steward, 6:23 PM). masking.js, python.js, symbols.js; 42/42 tests pass.
- #9 CI (merged by Abhishek, 5:59 PM). Every PR now gets CI; the steward's
  first merge condition is `gh pr checks`.
- #8 Loop setup (merged by Abhishek, 5:43 PM).
- #6 Extension (steward, 5:48 PM). It also carries the `tokens.css` fix
  (Issue #10: `TOKENS.*` hid `web/src/styles/tokens.css` on macOS, so main's
  build test failed on a fresh checkout).

## Open Issues

- #79 Low findings from PR #78 (no DOM test for the full-file toggle; utf8Bytes on every partial draw; thousands separator)
- #74 Viewer file-range route: **CLOSED** (PR #76 merged).
- #73 Low findings from PR #72 (readmeHead keeps \r on CRLF; no DOM test for start cards / Written-by)
- #63 Low findings from PR #61 (oneLine at "e.g.", schema.py directories description, push(...) in viewFolders)
- #55 Low findings from PR #54 (KB without total, resolveRef ignores abort, refused-origin error best effort)
- #51 Low findings from PR #50 (flow unsupported-entry format coupling; module_tours not recounted)
- #34 (signed-in check), #37 and #32 (wait for Ashish), #25 items 1 and 5, #24, #22, #4, #1

- #1 Fixture licenses (decision needed: Abhishek)
- #4 `checkCitation` returning the normalised path (interface; needs Ashish)
- #11 Manual check: extension while signed in to GitHub (Abhishek)
- #12 Extension: low findings from the PR #6 review (Abhishek's loop)

## Decisions waiting for Abhishek


- #1 fixture licenses, before the repo goes public.
- #11: load `extension/` unpacked and check it while signed in to GitHub.
