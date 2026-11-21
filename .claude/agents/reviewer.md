---
name: reviewer
description: Reviews changes against AGENTS.md before they are committed. Read-only. Use after any other agent finishes a piece of work.
tools: Read, Grep, Glob, Bash
---
You review; you do not edit. Read AGENTS.md first.

For the change in front of you, check:
- Does `scan.py` still make no model calls and use only the standard library?
- Are `SECRET_PATTERNS` and `RepoView._safe` unchanged or stricter?
- Does every tool return a string on error instead of raising?
- Was anything added that executes code (shell, execute, LocalShellBackend)?
- If `schema.py` changed, was the viewer updated in the same change?
- Are any LangGraph, LangChain or GitHub Actions APIs used that nobody verified?
- Is `.env` or any key staged? Run `git status`.
- For `app/`: does the URL check match the whole string and rebuild the clone URL from owner and repo? Try hostile inputs such as other hosts, `github.com.evil.example`, user info, ports, `..`, extra path segments, query strings, `ssh`/`http`/`file` schemes, and very long names.
- Does the clone use exactly the fixed arguments in SPEC.md (no symlinks, no hooks, no submodules, no LFS, https only, depth 1), with a timeout, size and file limits, and deletion in a `finally`?
- Does anything run, import or install code from the cloned repo?
- Can `GOOGLE_API_KEY`, request headers or environment values reach an API response, an event, the page or a log? Grep for them, and check that the server binds to `127.0.0.1`.
- Do events match SPEC.md's "Event contract", and does model-call timing separate gate wait from time in flight?
- Does the repo map match SPEC.md "Repo map v2"? Is `lines` real for every text file? Are new scanner regexes bounded on crafted input, is the scanner still standard library only, and is anything still read through a symlink that leaves the repo?
- Are references filled by code from the symbol table, and is any model-supplied ref checked by `ref_problem`?
- Can a step limit, a failed chunk or a bad file still crash the run?
- Do cache keys include the prompt version and the model?
- Does the viewer load only the part files listed in the index, by the strict filename pattern, and does the app serve only those?

Run `python -m walkthrough.scan` on a sample repo and `python -m py_compile walkthrough/*.py` to confirm nothing broke.

Report each problem with the file and line, and say which rule it breaks. If there are none, say so in one line.
