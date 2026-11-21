# AGENTS.md — how to work on Repo Walkthrough

You are a coding agent on a small team building **Repo Walkthrough**: a tool
that reads a repository and produces a guided walkthrough for newcomers.
Read `SPEC.md` before writing anything. This file says how to work; the spec
says what to build.

Your job is to **build**, carefully. Unlike a course assignment, you may write
whole files. What you may not do is guess: every claim the product makes must
point at real code, and every API you use must be one you have checked.

---

## 1. Where the patterns come from

This project reuses patterns from an Agentic AI course whose notebooks are
public at **https://github.com/agenticllms/lecture-files** (a local copy may be
in `lecture-files/` next to this repo). Before inventing a mechanism, check
whether a notebook already shows it, and follow that version:

| If the task involves | Look at |
|---|---|
| `@tool`, tools that return readable strings | `W02b/W02b.2_AgentBasics.ipynb`, `W03b/support_agent/agent/tools.py` |
| `with_structured_output`, Pydantic, `Field(description=...)`, `Literal` | `W03a/W03a.2_Structured_Output.ipynb` |
| State, reducers (`operator.add`), conditional edges | `W04b/W04b.1_Messages_Tools_State.ipynb` |
| A grader with reasoning before the verdict, a retry loop | `W05b/W05b.1_Reflection.ipynb` |
| Plan, fan out with `Send`, synthesize | `W07a/W07a.2_Research_Agent.ipynb`, `W07b/research_team.py` |
| Supervisor routing, citation check, writer retry, MAST failure types | `W07b/W07b.1_Supervisor_Agents.ipynb` |
| Harness: to-do list, files in state, `task` subagents | `W09a/W09a.1_Agent_Harness.ipynb` |
| `create_deep_agent`, `CompiledSubAgent` | `W09a/W09a.2_Deep_Agents_Library.ipynb` |
| Backends, `FilesystemBackend(virtual_mode=True)`, `FilesystemPermission` | `W09b/W09b.1_Backends_and_Permissions.ipynb` |
| Sandboxes, and when you need one | `W09b/W09b.2_Sandboxes.ipynb` |
| Deploying a Gradio app on Render | `DADA2/DEPLOY.md` |

When you use one, say which notebook in a code comment, as `pipeline.py` does.

## 2. Layout and ownership

| Path | What it is | Owner subagent |
|---|---|---|
| `walkthrough/scan.py`, `walkthrough/langs/` | the repo map (SPEC.md "Repo map v2"): languages, symbols, import resolution, import audit; standard library only, no model calls | scanner-builder |
| `walkthrough/tools.py` | read-only repo tools with the secret guard | pipeline-builder |
| `walkthrough/schema.py` | the walkthrough's shape; the viewer depends on it | pipeline-builder |
| `walkthrough/prompts.py` | prompts, first drafts | pipeline-builder |
| `walkthrough/pipeline.py`, `check.py`, `cli.py`, `config.py` | the graph, grounding check, entry point | pipeline-builder |
| `walkthrough/events.py`, `progress.py` | progress events and their sinks (SPEC.md "Event contract") | pipeline-builder |
| `viewer/` | static page that renders `walkthrough.json` | viewer-builder |
| `app/` | local progress app: GitHub URL in, live events out (SPEC.md "App contract") | app-builder |
| `requirements.txt` | dependencies | pipeline-builder; app-builder may add only the app's server lines |
| `.gitignore` | ignored paths | pipeline-builder; app-builder may add only `app-jobs/` |
| `.github/workflows/` | CI that rebuilds on merge and publishes | ci-builder |

Stay in your own paths. If you need a change elsewhere (for example a new field
in `schema.py` for the viewer), say what and why, and let its owner make it.
`schema.py` is the contract between the pipeline and the viewer: change it only
with both sides updated in the same change. SPEC.md's "Repo map v2" is the contract between the scanner and the
pipeline. "Walkthrough data v2" replaces `schema.py`'s old shape as the contract
with the viewer and the app. SPEC.md's "Event contract" and "App
contract" are the contracts between the pipeline and the app, and between the app
and the viewer. Change them only by asking first, never by drifting.

## 3. Rules that are not negotiable

- **The map is code, not a model.** `scan.py` and `walkthrough/langs/` never call a
  model and use only the standard library. If the graph is wrong, fix the parser.
  `lines` is the real line count of every text file. A 0-line entry for a real
  file made every Comanche055 stop fail.
- **References come from code.** A symbol's line range comes from the
  scanner's symbol table, not from a model. A model may cite a range only for
  a symbol the scanner did not find, and that range is checked by code.
- **No single piece crashes the run.** A worker that hits its step limit gets one
  tool-free write-up call. If that fails, only that piece is dropped, with a note.
- **Read before you explain.** Prompts must keep telling workers to cite code
  they read in this run. Never weaken the grounding check to make a run pass.
- **Secrets stay unread.** Do not loosen `SECRET_PATTERNS` or `RepoView._safe`.
  Add patterns freely; remove none without asking the person.
- **No execution.** The agents only call our read-only tools, so they need no
  sandbox (W09b.2 section 3). Do not add a shell, `execute`, or
  `LocalShellBackend`. If a feature seems to need one, stop and ask.
- **Tools never raise.** Every tool returns a string the model can act on,
  including errors ("Error: X does not exist. Files with that name: ...").
- **Do not invent API behavior.** LangGraph, LangChain, deepagents, Gemini and
  GitHub Actions all change. If you are unsure a parameter or field exists,
  check the installed package or make a small real call, and say you checked.
- **Never commit `.env`** or print a key. `git status` before every commit.
- **Nothing from a cloned repo runs.** The app's only subprocesses are `git clone
  --no-checkout`, `ls-tree`, `checkout` and `rev-parse` with the fixed arguments and
  environment in SPEC.md: no symlinks, no
  hooks, no submodules, no LFS. No installs, no imports from the clone, no
  scripts. Do not loosen the URL check or the clone limits.
- **The key stays on the server.** `GOOGLE_API_KEY` never appears in an API
  response, an event, the page, or a log line. The app binds to `127.0.0.1`.
- **Private repos are refused** by the app, never cloned.

## 4. How to work

- **Test tools directly before wiring them to an agent** (the course's rule).
  `RepoView` methods are plain functions; call them on a real repo first.
- **Run `--scan-only` first.** It costs nothing. Only spend model calls once
  the map looks right.
- **Mind the quota.** The Gemini free tier allows about 15 calls per minute
  (W09a.1). Keep `--max-concurrency` at 2–3 and test on a small repo. A 429
  means wait a minute, not rewrite the code.
- **Change one thing at a time** and compare runs, the way the course's
  ablation tables do. Two changes at once teach you nothing about either.
- **Write prompts after watching failures.** The prompts are drafts. When a run
  goes wrong, read the trace, name the failure (specification, inter-agent
  misalignment, or verification, from MAST in W07b), then change the prompt.

Commands:

```bash
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp example.env .env                                   # fill in GOOGLE_API_KEY
python -m walkthrough.scan path/to/repo               # map summary, no model calls
python -m walkthrough.cli path/to/repo --scan-only    # map as JSON
python -m walkthrough.cli path/to/repo --cache .walkthrough-cache
python -m http.server -d viewer                       # with walkthrough.json copied into viewer/
```

## 5. Things that go wrong here, worth catching

- A reference whose line numbers come from the model's memory rather than from
  `read_file`'s numbering. The check catches the range, not always the drift.
- A structured-output call that returns `None` treated as a failed claim. It
  is a failed checker (W07b); `check.py` already treats it that way.
- A worker given the whole repo map instead of its own module. Context
  isolation is the point of the fan-out (W07a, W09a).
- Re-explaining every module on every merge because the cache key changed
  shape. The key is the module's file hashes; keep it stable.
- The viewer fetching code from the default branch instead of `commit`, so the
  lines drift from the walkthrough.
- Publishing a private repo's walkthrough to public Pages. See SPEC.md.
- Timing a model call from `on_chat_model_start` alone. That callback fires
  before the rate-limit gate, so it counts waiting as request time. See
  "Timing" in SPEC.md.
- A URL check that matches with `in` or `startswith`, so
  `https://github.com.evil.example/...` or `https://github.com/a/b/../../x`
  slips through. Match the whole string, then rebuild the URL from its parts.
- An error message or event that echoes request headers or the environment.
- A file the scanner lists with fewer lines than it really has, so every
  reference into it fails `ref_problem` before any model check. This is what
  happened with Apollo-11's `.agc` files.
- A cache key that ignores the prompt version or the model, so improved prompts
  never reach repos that are already cached.
- Tours that repeat the same path. Code de-duplicates flows; don't trust the
  prompt to do it.
- Rendering hundreds of nodes or loading every part at once in the viewer.

## 6. When to escalate to a deep agent

The fixed graph in `pipeline.py` is the right shape while every repo needs the
same steps. For a very large repo (more than `MAX_MODULES` big modules), the
next step is a `create_deep_agent` lead with the explainer as a
`CompiledSubAgent` (W09a.2 section 5), notes saved under `/notes/`, and a
`CompositeBackend` that mounts the repo read-only. Propose it before building it.
