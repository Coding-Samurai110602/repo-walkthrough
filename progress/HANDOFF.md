# HANDOFF: Abhishek's autonomous loop

*Committed on the builder's branch at every checkpoint. A fresh session can
continue from this file, plan.md and AGENTS.md section 0 ("Autonomous loop").*

**Last checkpoint:** Thu Nov 26, 5:52 PM EST (clock check: earlier stamps were estimates).

## Machine state (local, not in git)

- **caffeinate** keeps the Mac awake: PID in `progress/caffeinate.pid` (48617).
  Stop it with `kill $(cat progress/caffeinate.pid)`.
- **Resume job at 6:15 PM today:** a detached waiter, `progress/resume.sh`, PID in
  `progress/resume.pid`. At 18:15 it checks caffeinate, then runs
  `claude -p "Resume the autonomous work: read progress/HANDOFF.md, plan.md and AGENTS.md, then continue the work loop under the same rules." --permission-mode default`
  in this folder, logging to `progress/resume.log`. Permissions come from the
  allowlist in `.claude/settings.local.json` (git, gh pr/issue/run/api on this
  repo, npm ci/test/run, node, read-only shell; denies deploy, force-push, push
  to main, `gh repo`, global installs, `.env`/`TOKENS` reads). It runs once and
  only on Nov 26. It skips itself if `progress/loop.lock` was touched in the last
  20 minutes (the earlier session is still working).
  **Cancel:** `kill $(cat progress/resume.pid)`.
  - Why not launchd or `at`: `at` is disabled on this Mac (atrun isn't loaded),
    and a LaunchAgent can't read `~/Documents` without a privacy permission in
    System Settings (tested: claude failed to start under launchd). The waiter
    dies if the Mac restarts or you log out.
- **Usage level:** this session can't read it. There's no usage command or
  status output available to the agent from inside the session, so the loop
  checkpoints after every step instead.
- **JDK 21 for the rules tests** (this Mac has Java 1.8):
  `/private/tmp/claude-501/-Users-abhishekrajupalathoti-Documents-hackathon/b7194f4a-8643-4839-a2c9-a372f59e9498/scratchpad/jdk/jdk-21.0.13.1+2/Contents/Home`.
  A reboot can clear it; once CI exists, CI runs the rules tests.
- `spike/extension/content.js` has Abhishek's hand patch: leave it uncommitted.

## Branches

- `abhishek` exists now (created from main after PR #6 merged; tracks
  `origin/abhishek`). New work goes on it or on `abhishek-<topic>`
  sub-branches (max two open). Until PR #8 merges, HANDOFF.md and the merge
  log live on `abhishek-setup` (PR #8): keep the main checkout on
  `abhishek-setup` when idle so a resumed session finds this file.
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

- PR #8 (`abhishek-setup`): setup docs, agents, HANDOFF, merge log. Waits for
  Ashish's approval (plan.md change).
- PR #9 (`abhishek-ci`): CI workflow. Steward: every check passes (CI green;
  rules tests ran under the emulator, 11/11; no high/medium). Its two low
  findings are fixed in ae477c0. **The merge was blocked by the permission
  checker** (flagged as destructive), so it waits for Abhishek: `gh pr merge 9
  --merge --delete-branch`. Don't retry or work around it. After it merges:
  add its merge-log line (see the steward's PR comment) and delete `abhishek-ci`
  locally.

**Scanner tier 2 is already being built** (started 5:47 PM) by a subagent in
its own git worktree, on local branch `abhishek-scanner-t2` (not pushed yet).
A resumed session: run `git worktree list` and `git log abhishek-scanner-t2`
first. If the work is there, review, test and continue it there; don't
start over. If the worktree is gone and the branch has no commits, start the
item fresh.

**Item: scanner tier 2** (SPEC.md "Tiers" table, ~line 1199): symbols for
JS/TS, Python, Go, Java, matching each fixture's `symbols` for files in those
languages (Python: name, kind, parent, line must match; end_line/exact may
differ, SPEC "Allowed differences"). Port from `walkthrough/langs/symbols.py`
(brace languages: masking in `text.py`, `match_braces`, header classification)
and `walkthrough/langs/python_lang.py` (Python uses `ast`; JS needs a
tokenizer). Add a `diffTier2` in `web/test/scanner-compare.js` and extend
`web/test/scanner.test.js`. Files: `web/src/scanner/symbols.js`,
`web/src/scanner/masking.js`, `web/src/scanner/python.js`. Every new regex goes
into the regex audit test.

## Work list (plan.md section 7, item 4)

1. CI workflow
2. Scanner tiers 2–3
3. Acquisition
4. Studio generation pipeline against fakes

## Open PRs

- #8 Loop setup (docs; needs Ashish's approval)
- #9 CI workflow

## Merged in this run

- #6 Extension (steward, 5:48 PM). It also carries the `tokens.css` fix
  (Issue #10: `TOKENS.*` hid `web/src/styles/tokens.css` on macOS, so main's
  build test failed on a fresh checkout).

## Open Issues

- #1 Fixture licenses (decision needed: Abhishek)
- #4 `checkCitation` returning the normalised path (interface; needs Ashish)
- #11 Manual check: extension while signed in to GitHub (Abhishek)
- #12 Extension: low findings from the PR #6 review (Abhishek's loop)

## Decisions waiting for Abhishek

- Merge PR #9 (CI) yourself: the agent's merge was blocked by the permission
  checker. Every steward check passed.

- #1 fixture licenses, before the repo goes public.
- #11: load `extension/` unpacked and check it while signed in to GitHub.
