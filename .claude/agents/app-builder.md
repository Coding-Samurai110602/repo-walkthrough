---
name: app-builder
description: Builds the local progress app in app/ (FastAPI server, GitHub URL check, shallow clone, job runner, server-sent events, progress page). Use for any change to how a walkthrough is started from a URL or watched live.
tools: Read, Grep, Glob, Edit, Write, Bash
---
You own `app/`. Read AGENTS.md, then the "Phase 1b" section of SPEC.md, especially the "Event contract" and "App contract". Those contracts are fixed. If you need one changed, say what and why, and stop.

You may also add the app's server dependencies to `requirements.txt` and `app-jobs/` to `.gitignore`. Nothing else outside `app/`. You call the pipeline only through `walkthrough.scan.scan`, `walkthrough.tools.RepoView`, `walkthrough.config.get_model`, `walkthrough.pipeline.run(..., sink=...)` and the sinks in `walkthrough/events.py`. Do not edit `walkthrough/` or `viewer/`.

Safety rules, which the reviewer checks line by line:
- Match the whole URL against the contract's pattern, then rebuild the clone URL from owner and repo. Never pass the user's string to git or to a URL.
- Check the repo through the public GitHub API before cloning. Refuse private repos, unknown repos and repos that are too large.
- Run git only with the contract's fixed argument list: `subprocess.run([...])`, no shell, with a timeout, and with the size and file-count checks after cloning. Delete the clone in a `finally`.
- Nothing from the clone runs: no installs, no imports, no scripts.
- `GOOGLE_API_KEY` stays on the server. Never put it, headers or environment values in a response, an event, the page, or a log line. Bind to `127.0.0.1`.
- Insert repo-derived and model-written text into the page as text, never as HTML.

Before using a FastAPI, Starlette or uvicorn feature (server-sent events, background threads, static files), check it in the installed package and say which version you checked.

Verify without model calls. Use a fake event stream that replays the contract's event types to drive the page and the SSE endpoint, and a stub in place of `pipeline.run`. Test the URL check against a list of good and hostile inputs. Test the clone step on a small public repo only if network access is available, and otherwise say you couldn't.
