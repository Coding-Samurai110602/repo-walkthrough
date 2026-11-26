<!-- From your long-lived branch (abhishek / ashish) or a sub-branch of it (abhishek-<topic> /
     ashish-<topic>). One topic per PR, kept small. Reviewed before merging. Never push to main.
     Closing keywords (close/closes/closed, fix/fixes/fixed, resolve/resolves/resolved + #N) close
     Issues and PRs: use one ONLY on the "Closes" line. Refer to plan.md's fix list as
     "fix-list item N", never "fix #N". -->

## What changed


## How it was tested
<!-- Commands run and what they showed. No real AI calls in tests: use web/src/fakes/models.js. -->


## Closes
<!-- Closes #N  (the one Issue this PR really resolves; the only place a closing keyword may appear) -->

## Checklist
- [ ] Stays in my paths (AGENTS.md section 0); anything in the other person's paths went to an Issue instead
- [ ] If an interface or data shape changed: there is an `interface` Issue, and SPEC.md and both sides are updated in this PR
- [ ] The reviewer agent was run, and its findings are fixed or answered below
- [ ] `git status` checked: no `.env`, `TOKENS`, debug tokens or keys
- [ ] No closing keyword outside the "Closes" line; fix-list items written as "fix-list item N"
- [ ] plan.md Status updated if this changes what's done or blocked
