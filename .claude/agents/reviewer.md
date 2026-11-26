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

Phase 2 (`web/`, `spike/`, Firebase files):
- Does every model call go through `firebase/ai` (`getAI` with `GoogleAIBackend`, then `getGenerativeModel`)? Grep for `generativelanguage.googleapis.com`, `@google/genai`, `GoogleGenerativeAI`, `x-goog-api-key` and any `AIza...` string that isn't the Firebase web config.
- Is `initializeAppCheck` called before `getAI`, Firestore or Auth are first used? Is the debug flag only ever `true`, and only on localhost? Is no debug token, service account or `.env` staged?
- Is every `firebase/*` API used one that exists in the pinned version's `*-public.d.ts`, with a doc link in a comment?
- Does every badge come from `response.inferenceSource`? Does the router retry in the cloud after an on-device error, and respect private mode?
- Does on-device structured output use `responseConstraint`, and cloud `responseSchema`? Are no rules left only in `systemInstruction` for the on-device path?
- Does a daily-quota error pause the Studio without failing the queued items?
- Are chat citations checked by `grounding.js` before they become links? Is model, repo or creator text ever put in `innerHTML`?
- Do `firestore.rules` match SPEC.md, and do the emulator tests cover a stranger on a private link, a draft, and a non-owner write?
- Do pages work with placeholder config without crashing, and say clearly what is missing?
- JS scanner: does `web/src/scanner/` make no network calls and execute nothing from a repo? Does the fixture comparison pass for the claimed tier (run `cd web && node --test test/`)? Is every new difference listed in SPEC.md "Allowed differences" with a reason? Were fixtures or the Python scanner edited to make a test pass? Are new regexes audited on crafted input? Does the zip reader refuse before inflating (limits, `..`, absolute paths, backslashes, zip64, encryption) and skip symlinks? Is the secret guard applied before an entry is inflated or fetched?
- Extension: are the permissions exactly those in SPEC.md (no `<all_urls>`, `tabs`, `scripting`, `cookies`, `webRequest`)? Is there any remote code, `eval` or `innerHTML`? Does it read anything from GitHub pages beyond owner, repo and ref? Does the worker re-validate input and the port's origin, fetch without credentials, and cap the zip size? Is `http://localhost/*` absent from the production `externally_connectable`?

Run `python -m walkthrough.scan` on a sample repo and `python -m py_compile walkthrough/*.py` to confirm nothing broke.

Report each problem with the file and line, and say which rule it breaks. If there are none, say so in one line.
