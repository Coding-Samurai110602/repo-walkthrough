# HANDOFF: Abhishek's autonomous loop

*Committed on the builder's branch at every checkpoint. A fresh session can
continue from this file, plan.md and AGENTS.md section 0 ("Autonomous loop").*

**Last checkpoint:** Thu Nov 26, ~8:00 PM EST (resumed from Issue #16).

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

## Done

- PR #6 reopened. Issues #1 and #4 checked: still open.
- Ashish (`Ashishyejjala`) has accepted the invite (he's a collaborator; no
  pending invitation). Recorded in plan.md section 9.
- Rules added to plan.md section 9, AGENTS.md section 0 and the PR template:
  closing keywords only on "Closes", "fix-list item N", branch rules, the loop.
- `.claude/agents/pr-liaison.md` and `.claude/agents/pr-steward.md` added.
- plan.md section 12: merge log.

## In progress

**Studio generation pipeline** (branch `abhishek-studio-gen`): `web/src/ai/limiter.js`, `web/src/ai/prompts.js`, `web/src/ai/schemas.js`, `web/src/studio/generate.js`, `web/src/studio/publish.js`. Studio-builder agent running in background.

**Scanner tier 4** (branch `abhishek-scanner-t4`, worktree `../rw-scanner-t4`): all remaining languages (C, Ruby, Elixir, Kotlin, Swift, Dart, Scala, Rust, PHP, ...) for symbols/imports/resolvers, plus PathEval port. Scanner-builder on Opus running in background. Removes two allowed-difference rows from SPEC.md (PathEval + resolvers).

## Work list (plan.md section 7, item 4 + Issue #16)

1. CI workflow ✓
2. Scanner tiers 2–3 ✓
3. Acquisition ✓
4. Studio generation pipeline against fakes ← IN PROGRESS
5. Scanner tier 4 (Issue #16, parallel) ← IN PROGRESS
   - After both land: Layer 3 answerer, data loading + viewer port, publish + rules, library, Hosting, demo walkthroughs

## Open PRs

- #18 Studio generation pipeline against fakes (abhishek-studio-gen → main)
  - Reviewer findings: H1/H2/M1 fixed; M2/M3 tracked in Issue #19; L2 harmless
  - 61/61 new tests pass; 3 pre-existing infra failures

## Merged in this run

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

- #1 Fixture licenses (decision needed: Abhishek)
- #4 `checkCitation` returning the normalised path (interface; needs Ashish)
- #11 Manual check: extension while signed in to GitHub (Abhishek)
- #12 Extension: low findings from the PR #6 review (Abhishek's loop)

## Decisions waiting for Abhishek


- #1 fixture licenses, before the repo goes public.
- #11: load `extension/` unpacked and check it while signed in to GitHub.
