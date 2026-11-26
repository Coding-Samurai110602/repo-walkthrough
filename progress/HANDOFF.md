# HANDOFF: Abhishek's autonomous loop

*Committed on the builder's branch at every checkpoint. A fresh session can
continue from this file, plan.md and AGENTS.md section 0 ("Autonomous loop").*

**Last checkpoint:** Thu Nov 26, 5:57 PM EST.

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

- `abhishek` can't exist yet: git can't hold `abhishek` next to
  `abhishek/extension` (PR #6's branch). Renaming PR #6's branch was blocked by
  the permission checker, so the plan is: when PR #6 merges and
  `abhishek/extension` is deleted, create `abhishek` from main.
  Until then, work goes on sub-branches `abhishek-<topic>` (max two open).
- Deleted (all 0 commits ahead of main): abhishek/status-nov26,
  abhishek/scanner-tier1, abhishek/foundation, deep-walkthrough, hybrid-ai,
  live-app, viewer. Removed the old worktree `../rw-review` (its only change
  was the lockfile engines edit, already on main via PR #7).

## Done

- PR #6 reopened. Issues #1 and #4 checked: still open.
- Ashish (`Ashishyejjala`) has accepted the invite (he's a collaborator; no
  pending invitation). Recorded in plan.md section 9.
- Rules added to plan.md section 9, AGENTS.md section 0 and the PR template:
  closing keywords only on "Closes", "fix-list item N", branch rules, the loop.
- `.claude/agents/pr-liaison.md` and `.claude/agents/pr-steward.md` added.
- plan.md section 12: merge log.

## In progress

- PR #8 (`abhishek-setup`): this setup (docs, agents, HANDOFF). Needs Ashish's
  approval (plan.md change), requested. HANDOFF.md is updated on this branch
  until `abhishek` exists.
- PR (from `abhishek-ci`): CI workflow. Reviewer ran, fixes pushed (b13fa5d).
  Its `extension` job fails until PR #6 merges (extension/ isn't on main yet).
  Next: after #6 merges, merge main into `abhishek-ci`, push, and have the
  steward check CI and merge.
- PR #6: main merged in (45b3e70), tests pass (51 pass, 11 rules skipped
  without emulator). The steward was reviewing it at 5:55 PM; check
  `gh pr view 6 --comments` for its result.
- Two sub-branches are open (`abhishek-setup`, `abhishek-ci`), which is the
  limit. Start scanner tier 2 only after one merges.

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

- #6 Extension (reopened, updated with main; steward reviewing)
- #8 Loop setup (docs; needs Ashish's approval)
- CI workflow (from `abhishek-ci`)

## Open Issues

- #1 Fixture licenses (decision needed: Abhishek)
- #4 `checkCitation` returning the normalised path (interface; needs Ashish)

## Decisions waiting for Abhishek

- #1 fixture licenses, before the repo goes public.
- The branch name clash above: OK to wait for #6, or rename PR #6's branch
  yourself (GitHub → Branches → rename `abhishek/extension`)?
