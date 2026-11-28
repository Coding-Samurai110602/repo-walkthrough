# Repo Walkthrough — spec

Phase 1 (below) is the walkthrough, built as a Python pipeline. **Phase 2:
#BuildHybridAI** (at the end of this file) moves every AI stage into the
browser through Firebase AI Logic. Where Phase 2 and Phase 1 disagree, Phase 2
wins. The PR blast radius is a later phase and is out of scope.

## The one-sentence version

Point it at a repo and it produces a guided walkthrough a newcomer can follow on
day one: what the project is, what every folder is for, how data moves through
it, and what each important file does, with every claim linked to the code that
shows it.

## Who it is for

A developer opening a repository for the first time: a new hire, an open-source
contributor, a hackathon teammate, a student handed a codebase.

## What the walkthrough contains

Each section answers one question a newcomer asks, in this order.

| Section | The question it answers | Where it comes from |
|---|---|---|
| Overview | What is this, what is it built with, how do I run it? | README, config files, module notes |
| Directory guide | What lives in each folder? | the scanner's tree, plus one purpose line per folder |
| Module map | What are the big parts and how do they connect? | the scanner's import graph (no AI) |
| Module notes | What does each part do, and which files and functions matter? | one explainer agent per module |
| Tours | What happens when X? (two or three data flows, stop by stop) | one tracer agent per flow, checked against the code |
| Glossary | What do the project's own words mean? | assembler, from the module notes |
| First steps | Where do I make a common first change? | assembler, from the module notes |
| Freshness line | Which commit is this, and when was it generated? | the CI run |

Rules for every section:

- Every claim about code carries a reference: file and line range.
- References are checked: the file exists, the lines exist, and for tours, a
  model confirms the code supports the claim. Claims that fail after one retry
  are listed in `unsupported` and never shown as fact.
- Secret files (`.env`, keys, anything matching `SECRET_PATTERNS` in `scan.py`)
  are never read. The walkthrough may say they exist, never what they contain.

## How it is shared

1. **A link in the README.** The repo owner adds a badge or line such as
   `[Take the codebase tour](https://<owner>.github.io/<repo>/)`.
2. **It stays current.** `.github/workflows/walkthrough.yml` reruns on every
   merge to `main`. Module notes are cached by a hash of their files, so only
   modules a merge touched are re-explained. The page shows the commit it
   describes.
3. **Visibility follows the repo.**
   - Public repo: the walkthrough can be public (default) or kept private, the
     owner's choice.
   - Private repo: the walkthrough is private. Phase 1 handles this by running
     locally or in CI and keeping the output out of public hosting. A hosted
     version that checks the viewer's GitHub access is a later phase; do not
     publish a private repo's walkthrough to public GitHub Pages.

## Architecture

```
repo ─► scan.py (no AI) ─► repo map ─► plan flows ─┬─► explain module × N ─┐
                                                   └─► trace flow × 2–3 ───┴─► assemble ─► walkthrough.json ─► viewer
```

| Piece | File | Course pattern |
|---|---|---|
| Scanner: tree, imports, modules, entry points | `walkthrough/scan.py` | — (plain code; the map must not be a model's guess) |
| Read-only tools with secret guard | `walkthrough/tools.py` | tools return strings, never raise (W03b); permissions (W09b.1) |
| Output schemas | `walkthrough/schema.py` | structured output, `Field(description=...)` (W03a.2) |
| Fan-out workers, reducers | `walkthrough/pipeline.py` | plan-and-workers with `Send` (W07a.2), `build_agent` (W07b) |
| Agent text → structured record | `pipeline.py` | reviewer's two-step (W07b) |
| Grounding check with one retry | `walkthrough/check.py` | citation check + writer retry (W07b), grader (W05b.1) |
| Viewer | `viewer/` | the tour mockup on the design canvas |

## The viewer (to build)

A static page in `viewer/` (`index.html` plus inline CSS and JS, no build step)
that fetches `walkthrough.json` from the same folder and renders:

- a left-hand section list: Overview, Folders, Map, Modules, Tours, Glossary, First steps
- the module map as a graph of boxes and arrows from `graph.nodes` / `graph.edges`
- tours as step-through screens: map with the current stop highlighted, the
  stop's explanation, and the cited code fetched from the repo at `commit`
  (for public repos: `https://raw.githubusercontent.com/<owner>/<repo>/<commit>/<file>`)
- every reference as a link to the file and lines on GitHub at that commit
- the freshness line, and a quiet note listing `unsupported` claims if any

Look: the dark theme in "Design tokens" under Phase 1b below, one blue for the
tour route, Instrument Sans with JetBrains Mono for code. It must work at phone
width. (The first version used a pale paper theme; Phase 1b replaces it.)

## Done means

- `python -m walkthrough.cli <repo> --scan-only` works on three different repos
  (one Python, one JS/TS, one mixed) with no model calls.
- A full run on a small public repo produces a `walkthrough.json` that validates
  against `schema.Walkthrough`, with at least two tours and no unsupported stops.
- The viewer renders that file, and every reference link opens the right lines.
- The workflow publishes it to GitHub Pages from a merge to `main`.

## Phase 1b: live app, progress events, 3D viewer

Three pieces, built in parallel against the contracts below. The contracts are
written first; a piece that needs a contract changed asks, it does not drift.

| Piece | Owner | Paths |
|---|---|---|
| Progress events from the pipeline | pipeline-builder | `walkthrough/` (new `walkthrough/events.py`) |
| Viewer redesign: dark theme, 3D map, floating tour panel | viewer-builder | `viewer/` |
| Local progress app: paste a GitHub URL, watch the run, open the viewer | app-builder | `app/`, plus the lines named below in `requirements.txt` and `.gitignore` |

### Design tokens (viewer and app)

| Token | Value | Use |
|---|---|---|
| `--page` | `#0F1417` | page background |
| `--surface` | `#161D21` | cards, panels |
| `--raised` | `#1D262B` | raised surfaces, hover, inputs |
| `--border` | `#2A353B` | borders |
| `--text` | `#E6EAE8` | headings, main text |
| `--body` | `#C9D1CD` | body text |
| `--muted` | `#8E9A95` | secondary text |
| `--accent` | `#5B8CFF` | tour route, current stop, links, focus outlines |
| `--accent-fill` | `#3A6AD9` | filled buttons and badges that carry `--on-accent` text |
| `--on-accent` | `#FFFFFF` | text on `--accent-fill` |
| `--visited` | `rgba(91,140,255,0.18)` | visited / selected fill |
| `--warn` | `#E5A04B` | "not verified" marks, failed items |
| `--code-bg` | `#0A0E10` | code blocks, the app's log |
| `--code-text` | `#E4EAE6` | code text |

Text must meet WCAG AA (4.5:1 for body text, 3:1 for large text and UI
outlines). If a pairing fails, adjust the shade and say which and why.
Measured: text, body, muted, accent and warn all pass AA on page, surface
and raised (lowest: accent on raised at 4.87:1). White on `#5B8CFF` is only
3.16:1, so filled buttons use `--accent-fill` (4.95:1) and `#5B8CFF` stays for
links, the route and outlines. `--border` (1.48:1 on page) is for decoration
only. Input and button outlines that a user needs to see use `--muted`. Instrument
Sans for text, JetBrains Mono for code, paths and the log, both from Google
Fonts with system fallbacks. Cards 16px radius, buttons 10px.

### Viewer redesign

- "View on GitHub" is a real `<a>` styled as a button wherever it appears. It
  links to `https://github.com/<source>/blob/<commit>/<file>#L<s>-L<e>`.
- Map: a ready-made force-graph library from a CDN at a pinned exact version
  (`3d-force-graph@1.80.2`, with SRI; check its API in that version). Nodes are
  `graph.nodes`, and links are `graph.edges`. It starts zoomed out on the whole
  map.
- A three-way view switch, **Flat** (the default), **3D** and **2D boxes**, uses
  `aria-pressed`. Flat is the library's two-dimensional mode (`numDimensions`)
  with rotation off. 2D boxes is the SVG map.
- **Dots:**
  - Every module is a same-size flat dot in a quiet neutral tone (`#A3ADA8`; a
    dimmer `#5E6A65` for modules with no code). Dots are not sized by
    `code_lines`; hover shows the file and line counts, and click shows the
    imports.
  - Hover gives a subtle neutral glow. A selected dot or the current tour stop
    gets a strong `--accent` glow, visited stops a faint blue glow, and a failed
    current stop an amber glow.
  - Labels are small and quiet (JetBrains Mono, `--muted`).
- **Import links** are `#4FA39A` (6.21:1 on `--page`, 5.71:1 on `--surface`),
  neither the tour blue nor the warning amber. Each has a clear arrowhead and
  slow directional particles moving in the import direction. Particles are off
  under `prefers-reduced-motion`, which uses the 2D boxes view.
- **Tour route:** drawn as its own blue link with its own particles moving in
  stop order, so it never recolours an import arrow. Hops not yet reached are a
  dim blue (`#4E67AA`) with no particles.
- **Legend**, under the map so it never covers the panel: dot = module, arrow =
  "uses (imports)", and on tours the blue route = the tour's data flow, current
  stop, visited stop and not verified.
- During a tour, the camera flies to the current stop's node (`stop.module`) and
  frames it in the left half of the screen. The stop panel floats over the right
  half on a translucent, blurred background so the graph shows through. The
  panel holds "Stop k of n", the title, the file, the explanation, the code, and
  Previous/Next. The route so far is blue. On phones the panel is a bottom sheet.
- Fall back to the existing 2D SVG map when WebGL is unavailable, when
  `prefers-reduced-motion: reduce` is set, on narrow screens, or if the library
  fails to load. Keep the text list of modules and imports in every mode.
- Everything else in "The viewer" above still holds: code from the
  walkthrough's `commit`, never a branch; failed stops marked "not verified";
  model-written text never inserted as HTML.
- The data contract is unchanged: `walkthrough/schema.py`. When served by the
  app, the viewer is at `/viewer/` and loads `?data=<job_id>.json`, which its
  existing same-folder filename check already accepts.

### Event contract (pipeline → app)

The pipeline reports progress as events: plain JSON-serialisable dicts, one per
thing that happened. `log()` lines become `log` events, so there is one stream.

**Sink.** `walkthrough/events.py` defines a sink with a single `emit(event: dict)`
method, safe to call from any thread:

- `PrintSink`: prints `log` events exactly as `log()` prints today
  (`[  12s] message`). With `--debug` it also prints one line per finished
  `model_call` and `tool_call`. The CLI uses it, so CLI output does not change.
- `QueueSink(q)`: puts each event on a `queue.Queue`. The app reads from it.
- `TeeSink(*sinks)`: sends each event to every sink it holds.

`pipeline.run(...)` gains `sink=None` (default `PrintSink()`). The caller emits
the `scan` phase, because scanning happens before `run()`.

**Envelope.** Every event has these fields:

| Field | Type | Meaning |
|---|---|---|
| `v` | int | contract version, `1` |
| `type` | str | one of the types below |
| `t` | float | Unix time in seconds when the event was emitted |

The app adds `seq` (int, starting at 1, per job) and `job` (job id) before
sending an event to the browser. The pipeline never sets either.

**Phases**, in order: `clone` (app only) → `scan` → `plan` → `explain` and
`trace` (these two run at the same time) → `assemble`. The app shows one ring
per phase.

**Agent labels**: `"<role>"` or `"<role>: <subject>"`, set by code through the
call's run config (`metadata["agent"]`, also added to `tags`), never by a model.

| Role | Subject | Example |
|---|---|---|
| `planner` | none | `planner` |
| `explainer` | module id from the repo map | `explainer: src/research_assistant/rag` |
| `tracer` | tour title as planned | `tracer: How does the API handle a query?` |
| `checker` | tour title | `checker: How does the API handle a query?` |
| `assembler` | none | `assembler` |

**Types**

| `type` | Fields | When |
|---|---|---|
| `run_start` | `repo`, `commit`, `source`, `model`, `rpm` (number, 0 = no limit), `max_concurrency` | `run()` starts |
| `phase` | `phase`, `status`: `started`\|`done`\|`skipped`\|`failed`, `total` (int or null), `detail` (str, optional) | a phase changes state. `explain` and `trace` start with `total` = modules or tours scheduled; `plan` sends `skipped` with a detail when planning fails. |
| `item` | `phase` (`explain` or `trace`), `id` (module id or tour title), `status`, `detail` (optional), `tokens` (int, optional), `seconds` (float, optional) | one module or tour changes state. Explain statuses: `started`, `cached`, `done`, `skipped`. Trace statuses: `started`, `checking`, `retrying`, `done`, `dropped`. An item is finished at `cached`, `done`, `skipped` or `dropped`. |
| `model_call` | `call_id` (str, the LangChain run id), `agent`, `step` (`work`\|`structure`\|`check`), `model`, `stage` (`queued`\|`sent`\|`done`\|`error`), `queued_at`, `sent_at`, `ended_at` (float or null), `gate_wait_s`, `duration_s` (float or null), `tokens` (`{input, output, total}` or null), `error` (str or null) | emitted up to three times per call, as stages are reached; each one carries all fields known so far. See Timing. |
| `tool_call` | `call_id`, `agent`, `tool`, `args` (short form, see Tool arguments), `stage` (`started`\|`done`), `started_at`, `ended_at`, `duration_s`, `status` (`ok`\|`error_result`), `output_chars` (int) | each tool call starts or ends. `error_result` means the tool returned an `Error:` string; tools never raise. |
| `log` | `level` (`info`\|`warn`), `msg` | every `log()` line |
| `run_done` | `modules`, `flows`, `unsupported`, `tokens`, `seconds` | `run()` returns |
| `run_error` | `kind` (`setup`\|`crash`), `error` (short message from `brief()`) | `run()` raises. It is emitted, then the error is re-raised. |

**Timing.** Checked in the installed langchain-core 1.8.4:
`BaseChatModel.generate()` fires `on_chat_model_start` first, then
`_generate_with_cache()` calls `rate_limiter.acquire(blocking=True)`, then sends
the request. The stream path does the same. Nothing is called back when the
gate opens. A test with a fake model on three threads confirmed this: the wait
falls between the start and end callbacks, in the start callback's thread, and
metadata and tags from the call config arrive in the callback. So:

- `queued_at` = `on_chat_model_start`.
- `sent_at` = when `acquire()` returns. `config.py`'s limiter becomes a subclass
  of `InMemoryRateLimiter` that records this on the calling thread, and the
  callback handler pairs it with the call that thread started. With no limiter,
  `sent_at = queued_at`.
- `ended_at` = `on_llm_end` / `on_llm_error`.
- `gate_wait_s = sent_at - queued_at`. `duration_s = ended_at - sent_at`, which
  includes the SDK's own retries.
- `tokens` comes from the response message's `usage_metadata`.

**Tool arguments.** `args` is a short, human-readable form of the tool's
*arguments only*, built by code from the call's input, so the log shows what each
agent looked at. It never contains the tool's result or file contents;
`output_chars` gives only the result's length. Each value is cut to 120 characters with `…`,
and the whole string to 200.

| Tool (`walkthrough/tools.py`) | `args` form | Example |
|---|---|---|
| `list_dir(path)` | the folder, `/` for the root | `src/research_assistant/` |
| `read_file(path, start_line, end_line)` | path and line range; `end_line` 0 means to the end of the allowed window | `src/rag/nodes.py:177-190`, `README.md:1-end` |
| `grep(pattern, path_prefix)` | the pattern in slashes, then ` in <folder>` if set | `/def grade_/ in src/research_assistant/rag` |
| `file_info(path)` | the path | `src/research_assistant/api/routes.py` |
| any other tool | `key=value` pairs, comma-separated | `path=a.py, limit=5` |

**What events never contain:** API keys, request headers, environment
variables, prompts, model output, tool results, or file contents. `error` is
`brief(e)`.

**Examples**

```json
{"v":1,"type":"phase","t":1763712000.10,"phase":"explain","status":"started","total":12}
{"v":1,"type":"item","t":1763712000.11,"phase":"explain","id":"(root)","status":"started"}
{"v":1,"type":"model_call","t":1763712004.62,"call_id":"7f3c…","agent":"explainer: (root)","step":"work","model":"gemini-3.5-flash-lite","stage":"done","queued_at":1763712000.12,"sent_at":1763712002.40,"ended_at":1763712004.62,"gate_wait_s":2.28,"duration_s":2.22,"tokens":{"input":1830,"output":212,"total":2042},"error":null}
{"v":1,"type":"tool_call","t":1763712004.70,"call_id":"a91e…","agent":"explainer: (root)","tool":"read_file","args":"main.py:1-80","stage":"done","started_at":1763712004.65,"ended_at":1763712004.70,"duration_s":0.05,"status":"ok","output_chars":3120}
{"v":1,"type":"item","t":1763712031.00,"phase":"trace","id":"How does the API handle a query?","status":"retrying","detail":"2 stop(s) failed"}
{"v":1,"type":"log","t":1763712031.00,"level":"info","msg":"  tour 'How does the API handle a query?': 2 stop(s) failed, retrying once"}
```

### App contract (app-builder)

A local web server in `app/` (FastAPI and uvicorn). It binds to `127.0.0.1`
only and runs one job at a time. Started with `python -m app` (port 8000, or
`--port`); it reads `.env` the way the CLI does.

**HTTP API**

| Route | Does |
|---|---|
| `GET /` | the progress page (`app/static/index.html`) |
| `POST /api/jobs` body `{"url": "..."}` | validates, then starts a job. Returns `202 {"job_id"}`. Errors: `400` bad URL, `404` repo not found or private, `409` a job is running, `413` repo too large, `502` GitHub API unreachable. Error body: `{"error": "<message for the user>"}`. |
| `GET /api/jobs/{job_id}` | `{job_id, status, source, commit, viewer_url, error}`. `status`: `queued`\|`cloning`\|`running`\|`done`\|`failed`. |
| `GET /api/jobs/{job_id}/events` | Server-sent events: `id: <seq>`, `event: <type>`, `data: <json>`. Replays from the start of the job (or after `Last-Event-ID`), then streams live, and closes after `job_done` or `job_failed`. |
| `GET /viewer/` | `viewer/index.html`, unchanged |
| `GET /viewer/{job_id}.json` | that job's `walkthrough.json` |

App-only event types go into the same stream with the same envelope:
- `job`: `status` and `detail`.
- `phase` with `phase: "clone"`.
- `job_done`: `viewer_url` (`/viewer/?data=<job_id>.json`).
- `job_failed`: `error`.

`job_id` matches `^[A-Za-z0-9][A-Za-z0-9._-]*$`, for example `20261121-153012-owner-repo`.

**Job steps**

1. **URL.** Accept only `^https://github\.com/<owner>/<repo>(\.git)?/?$`, where
   owner is `[A-Za-z0-9-]{1,39}` and repo is `[A-Za-z0-9._-]{1,100}`, not `.` or
   `..`. Any other input is refused: other hosts, ports, user info, query
   strings, fragments, extra path segments, `http:`, `ssh`. The clone URL is
   rebuilt from the two parts, never taken from the input string.
2. **Public check.** `GET https://api.github.com/repos/<owner>/<repo>`. Proceed
   only on `200` with `"private": false`. A `404` means not found or private,
   and the app refuses both with the same message. Refuse when the API's `size`
   (KB) is over `MAX_REPO_KB`. Use `full_name` as `source`.
3. **Clone, measure, then check out.** Three fixed git commands, no shell.
   `<GITCFG>` stands for `-c core.symlinks=false -c core.hooksPath=/dev/null
   -c protocol.allow=never -c protocol.https.allow=always`. These are git's
   global `-c` options, which are not saved into the clone, so every command
   repeats them.
   1. `git <GITCFG> clone --no-checkout --depth 1 --single-branch --no-tags --no-recurse-submodules https://github.com/<full_name>.git <tmp>/<repo>`
      fetches history without writing any files.
   2. `git <GITCFG> -C <tmp>/<repo> ls-tree -r -l -z HEAD` lists every path
      with its blob size. Add up the sizes and count the entries. If the total
      is over `MAX_CHECKOUT_MB` or the count is over `MAX_FILES`, refuse and
      delete the clone without checking out. Entries with no size, such as
      submodule commits, count as files of size 0.
   Before checkout, write `<tmp>/<repo>/.git/info/attributes` (create
   `.git/info` if it is missing; open the file with `O_CREAT|O_EXCL|O_NOFOLLOW`)
   containing exactly `* -text -eol -ident -filter -working-tree-encoding`.
   `info/attributes` outranks every in-tree `.gitattributes` and macro, so
   checkout writes each blob byte for byte. Without it, a repo's own
   attributes can make checkout write up to 47 times what `ls-tree` measured
   (measured with git 2.39.5). This adds no git command and no argument.
   3. `git <GITCFG> -C <tmp>/<repo> checkout --quiet --force HEAD` writes the
      files. Confirm on a real clone that this fills the working tree, and if a
      different fixed form is needed, say so before using it.
   4. Backstop: after checkout, measure the working tree with `lstat`
      (skip the top-level `.git`, follow no symlinks, stop early). If it is
      over `MAX_CHECKOUT_MB` or `MAX_FILES`, refuse and delete the clone before
      `scan()`.

   `<tmp>` is a fresh `mkdtemp()` folder. The clone goes in `<tmp>/<repo>` so
   the scanner names the repo correctly, and the whole of `<tmp>` is deleted at
   the end.

   Environment for every git command: only `PATH`, `HOME=<empty folder in tmp>`,
   `LANG=C`, `GIT_TERMINAL_PROMPT=0`, `GIT_LFS_SKIP_SMUDGE=1`,
   `GIT_CONFIG_NOSYSTEM=1` and `GIT_CONFIG_GLOBAL=/dev/null`. The user's git
   config, credential helpers and URL rewrites never apply, and no API key is
   passed.

   Each git command runs in its own process group (`start_new_session=True`).
   On timeout the whole group is killed (`os.killpg`) and waited for before the
   folder is deleted. `CLONE_TIMEOUT_S` covers all three commands together.
   Defaults (constants in `app/config.py`): `MAX_REPO_KB = 100_000`,
   `CLONE_TIMEOUT_S = 120`, `MAX_CHECKOUT_MB = 200`, `MAX_FILES = 20_000`.
4. **Commit and source.** `commit` = `git <GITCFG> -C <tmp>/<repo> rev-parse HEAD`,
   `source` = `full_name`, `visibility` = `"public"` (verified in step 2).
5. **Run.** `scan()`, then `pipeline.run(...)` in a worker thread with
   `TeeSink(PrintSink(), QueueSink(q))`. The model comes from
   `config.get_model()` once at startup, so every job shares one rate limiter.
   `SetupError` fails the job with its message.
6. **Save.** `app-jobs/<job_id>/walkthrough.json` and `events.jsonl`.
   `app-jobs/` is gitignored.
7. **Clean up.** Delete the clone in a `finally`, whether the job succeeded or
   failed.
8. The page opens the viewer at `viewer_url` when it receives `job_done`.

**Page.** One page: `app/static/index.html`, inline CSS and JS, the shared
design tokens.
- A URL field with a Start button.
- One circular progress ring per phase. `explain` and `trace` fill by finished
  items out of `total`, with a list of modules and tours and their status
  inside.
- A terminal-style log beside the rings: every `model_call` with agent, gate
  wait, sent time, response time, duration and tokens; every `tool_call`; and
  `log` lines. Model-written or repo-derived text goes in as text, never HTML.

**Rules**
- Nothing from the clone ever runs: no installs, no imports from it, no scripts,
  no hooks, no submodules, no LFS. The only subprocess is `git` with the fixed
  arguments and environment above. The pipeline reads the clone through `scan` and `RepoView`
  as it reads any repo.
- `GOOGLE_API_KEY` stays on the server. It is never in an API response, an
  event, the page, or a log line. The browser talks only to this server.
- Private repos are refused, never cloned.
- The server checks the `Host` header (only `127.0.0.1` and `localhost`, which
  blocks DNS rebinding). `POST /api/jobs` accepts only `application/json` and
  checks the body size before reading it. `/docs` and `/openapi.json` are off.
- Key values are removed from everything the server prints, stores or sends,
  as a second guard behind not putting them there in the first place.
- Saving or sending one event never ends a job. The clone is deleted only after
  the pipeline thread has finished, so a second job can't start beside a
  running one. Each clone folder holds an exclusive lock (`<tmp>/@lock`) for
  as long as it is in use. On startup, the server deletes `walkthrough-clone-*`
  folders left by a server that was stopped mid-job. It deletes one only if
  its lock is free and it is more than 30 seconds old, or if it has no lock
  file and is more than 300 seconds old. It never deletes a folder whose lock
  another process holds, never follows symlinks, and touches nothing outside
  that prefix in the temp folder.
- After a crash or `SetupError`, every phase that started gets a final `phase`
  event with status `failed` before `job_failed`.

## Phase 1c: deep walkthrough

Phase 1b produced shallow walkthroughs: one agent with about 15 tool calls per
module, so most files were never opened; exactly two cross-module tours; a map of
top-level folders only; and import parsing for Python and JS/TS only. Phase 1c
explains every file, folder and module in plain language, gives every module a
tour, and lets the viewer drill down from modules to folders to files to
symbols. Where this section and earlier sections disagree, this section wins.

### Ownership

| Piece | Owner | Paths |
|---|---|---|
| Scanner: languages, symbols, import resolution, import audit | scanner-builder (new) | `walkthrough/scan.py`, `walkthrough/langs/` (new package) |
| Explanations, tours, caching, events, estimate, CLI | pipeline-builder | the rest of `walkthrough/` |
| Drill-down viewer | viewer-builder | `viewer/` |
| Progress app | app-builder | `app/` |

The scanner and the pipeline meet only at the repo map below. Neither changes
it without asking.

### Diagnosis that shaped this: why every Comanche055 stop failed

In job `20261121-023358-chrislgarry-Apollo-11`, all 4 stops failed before and
after the retry, and the job made **0 checker calls**. The stops failed the
code-only reference lookup (`check.ref_problem`), never reaching the model.
`.agc` was not a known language, so the scanner listed those files with
`lines: 0` and never read them. `read_file` read the real files, so the tracer
quoted real line numbers, and `ref_problem` rejected every one ("has 0 lines,
but the claim cites up to line 40"). The same cause gave "0 of 0" modules. Rule
from now on: **`lines` in the repo map is the real line count of every text
file**, whatever its language.

### Repo map v2 (scanner → pipeline contract)

`scan(repo_root) -> dict`. It uses the standard library only and makes no model
calls. The secret guard, the symlink guard, `MAX_READ_BYTES` and the crash
resistance from Phase 1b all stay.

Top level: `version` (2), `root_name`, `files`, `folders`, `modules`, `edges`,
`entry_points`, `readme`, `tree`, `skipped_secrets`, `skipped_binary`,
`skipped_links`, `resolvers`, `import_audit`.

**Text or binary.** A file is binary if its first 8192 bytes contain a NUL
byte. Binary files go in `skipped_binary` and are not in `files`. Every other
file is text and counts, whatever its extension. A text file over
`MAX_READ_BYTES` is listed and its lines are counted (streamed), but it is not
parsed.

**`files[path]`**

| Field | Type | Meaning |
|---|---|---|
| `path` | str | repo path |
| `language` | str | e.g. `python`, `go`, `agc-assembly`; `text` for unknown text extensions |
| `kind` | `code`\|`doc`\|`config`\|`notebook`\|`data` | what kind of file it is. Unknown text extensions count as `code`. |
| `explain` | `full`\|`summary`\|`skip` | how the pipeline treats it (see "Files"). Set by code. |
| `skip_reason` | str or null | e.g. `lock file`, `minified`, `generated`, `over MAX_EXPLAIN_LINES` |
| `lines` | int | real line count |
| `sha` | str | content hash (the cache key) |
| `module`, `folder` | str | `module_of(path)` and the parent folder (`""` for the root) |
| `symbols` | list | `{name, kind, line, end_line, parent, exact}`. `kind` is one of function, method, class, struct, interface, enum, trait, type, constant, macro, label, section, module. `parent` is the enclosing class or type, or null. `exact` is false when `end_line` is a heuristic: brace matching, indentation, or the next symbol's line minus one. At most `MAX_SYMBOLS_PER_FILE` = 300, largest first. |
| `imports` | list | every import as written: `{spec, line}` |
| `imports_internal` | list of paths | the imports resolved to repo files |
| `unresolved` | list | `{spec, line, reason}`. `reason` is `external` (a package from outside the repo), `system` (standard library or system header), `unresolved` (looks local but no file matched), or `dynamic` (computed at runtime) |
| `imported_by` | list of paths | the reverse of `imports_internal` |
| `is_script`, `entry` | bool | as now; `entry` marks entry points |

**Notebooks** (`.ipynb`): the scanner reads the code and markdown cells, not the
JSON. Imports in code cells are resolved for the graph. `lines` is the raw file's
line count. Notebooks get a summary and no symbol references.

**`folders[path]`** covers every folder at every depth, plus `""` for the root:
`{path, parent, depth, module, files, subfolders, code_lines}`. `files` and
`subfolders` are direct children only; `code_lines` is recursive.

**`modules[id]`**: as now, plus:
- `folders`: the folders in the module;
- `entry_files`;
- `isolated` (bool): no internal imports in or out;
- `tour_order`: the module's files in tour order, computed by code. Entry
  points come first, then files nothing else in the module imports, then
  breadth-first along `imports_internal`. Ties go to more `imported_by`, then by
  path. Files not reached are appended by path.

**`edges`**: file-to-file `{from, to}`, as now.

**`resolvers`**: what the scanner detected and used, for example
`["go.mod: github.com/x/y", "tsconfig paths: @/*", "composer psr-4: App\\"]`.

**`import_audit`**: per module, `{resolved, external, system, unresolved,
dynamic}` counts, plus up to 20 example `unresolved` specs.

**Languages.** Each language below is detected, and symbols are extracted for the
code languages: Python; JavaScript and TypeScript (`.js .jsx .ts .tsx .mjs .cjs`);
Go; Rust; Java; Kotlin; Scala; C; C++; C#; Swift; Objective-C; Ruby; PHP; Dart;
Lua; R; Julia; Elixir; Haskell; shell; PowerShell; SQL; Terraform/HCL; YAML,
TOML and JSON configs; Dockerfile; Makefile; assembly (`.s .S .asm .agc`);
notebooks; Markdown and other docs.

**Import resolution**, to repo files:
- **Python:** absolute imports, relative imports, `src/` layout and namespace packages.
- **JS/TS:** relative imports, index files, `tsconfig`/`jsconfig` `paths` (such as `@/`), `package.json` workspaces, `import()` and `require()`.
- **Go:** the module path from `go.mod`.
- **Rust:** `mod` and `use` with `crate::`, `super::` and `self::`.
- **Java, Kotlin, Scala:** package paths.
- **C/C++:** `#include "..."` and `#include <...>`. Quoted includes are tried against the including file's folder first. Both forms are then tried against include/src-style folders, nearest first, then the repo root. Folders above the including file are never walked: that linked FreeRTOS's `task.h` to libuv's own `test/task.h`.
- **C#:** namespaces where they map to folders.
- **Ruby:** `require_relative`.
- **PHP:** `require`/`include`, plus PSR-4 from `composer.json`.
- **Shell:** `source` and `.`.
- **AGC/assembly:** `$FILE` includes.
- **Anything else:** a heuristic only if the scanner-builder shows it works on a real repo.

Code split out into `walkthrough/langs/` stays standard library only.

### Walkthrough data v2 (pipeline → viewer and app contract)

The data is split so the viewer can load deeper levels lazily. The CLI's
`--out walkthrough.json` writes the index there and one part per module next to
it. A part is named `<stem>.part-NNN.json`, where `NNN` is a three- or
four-digit number and `<stem>` is the index file's name without `.json`.

**Index** (`walkthrough.json`), `schema_version: 2`:
- **Metadata:** `repo`, `source`, `visibility`, `commit`, `generated_at`, `model`.
- **`stats`:** `{files_explained, files_summarized, files_skipped, folders, modules, module_tours, flows, unsupported_stops, tokens, seconds}`.
- **Repo-level content:** `tree`, `graph` (module level: `nodes: [{id, files, code_lines, isolated}]`, `edges: [{from, to, count}]`), `overview`, `directories`, `glossary`, `first_steps`.
- **`modules`:** a list of `ModuleSummary` `{module, plain, how_it_fits, technical, entry_files, file_count, code_lines, isolated, part, tour_stops}`.
- **`flows`:** the cross-module tours, in full (`Tour` with `kind: "flow"`).
- **`unsupported`:** a list of strings, as now.
- **`parts`:** `[{module, file}]`.

**Part** (`<stem>.part-NNN.json`): `{schema_version: 2, module, folders: [FolderNote], files: [FileNote], tour: Tour | null, file_edges: [{from, to, external_module | null}]}`.
`file_edges` holds the edges inside the module, plus edges to and from other
modules marked with `external_module`.

- **`FileNote`:** `{path, language, kind, lines, sha, explained (full|summary|skipped), skip_reason, plain, how_it_fits, technical, symbols: [SymbolNote], imports, imported_by, unresolved, gotchas}`.
- **`SymbolNote`:** `{name, kind, parent, ref, plain, technical}`.
- **`FolderNote`:** `{path, parent, subfolders, files, plain, technical}`.
- **`Tour`:** `{kind: "module"|"flow", module (module tours only), title, summary, stops: [TourStop]}`.
- **`TourStop`:** as now (`title`, `explanation`, `ref`, `module`, `check`), plus `technical` and `check_reason`. `check_reason` is set by code for failed stops: the `ref_problem` text, or the start of the checker's reasoning.

Fields set by code, never by a model: every `ref` whose symbol is in the
scanner's table; `module`, `check`, `check_reason`, `kind`; and every `imports`,
`imported_by`, `unresolved`, `lines` and `sha`. A model may supply a `ref` only
for a symbol the scanner did not find. That ref is checked with `ref_problem`
and dropped if it fails.

Files without `schema_version` are v1. The viewer keeps rendering v1 with the
existing views.

### Pipeline stages

| Phase | Work | Model calls |
|---|---|---|
| `scan` | the repo map | none |
| `plan` | cross-module flows from the scanner summary and entry points | 1 |
| `files` | every file with `explain != skip` | `full`: 1 per file, or for files over `CHUNK_LINES` = 500 lines, 1 per chunk (40-line overlap) plus 1 merge. `summary` (docs, config, notebooks, data): 1 call on the first `DOC_HEAD_LINES` = 300 lines, or the notebook's cells. |
| `folders` | bottom-up, deepest first, each from its children's notes | 1 per folder. Two kinds of folder take a note with no call: one holding exactly one file and no subfolders takes that file's note, and one holding no files and exactly one subfolder takes that subfolder's note (pass-through chains such as `src/` → `src/pkg/`). |
| `modules` | each from its top folders' summaries and the scanner's module edges | 1 per module |
| `module_tours` | every module with at least one explained file: stops are the first `MAX_MODULE_TOUR_STOPS` = 12 files of `tour_order`, written from their file notes. The model picks each stop's symbol by name; code fills the ref. Then a check per stop and one retry for failed stops. | 1 to write, 1 per stop to check, 1 to retry |
| `flows` | tracer agents with tools, as now. Planned up to `MAX_FLOWS` = 8. Code drops a traced flow whose stop files overlap an earlier flow's by more than half (Jaccard over 0.5), and logs it as a duplicate. | as now |
| `assemble` | overview, glossary and first steps from the module summaries. The folder guide (`index.directories`) is cut by code from the folder notes: the first sentence of each, at most 200 folders, shallowest first (Issue 57) | 1 |

`plan` and `flows` run alongside `files`. The order `files → folders → modules
→ assemble` holds, and a module's tour starts once its files are done.

**Skip rules** (`explain: skip`, set by the scanner):
- lock files (`*.lock`, `package-lock.json`, `pnpm-lock.yaml`, `go.sum` and similar);
- minified files (`*.min.js` and `*.min.css`, or an average line over 300 characters);
- files marked generated in their first 5 lines;
- files over `MAX_EXPLAIN_LINES` = 20,000 lines.

Each one is listed with its reason, and none costs a model call. If a repo has
more than `MAX_FILES_EXPLAINED` = 1,500 `full` files, the smallest beyond the
cap become `summary`.

**Why at most 8 flows:**
- Each traced flow costs about 20–40 calls, including its check and retry, so 8 flows stay under a third of a mid-sized run.
- Module tours already cover what's inside each module. Flows exist only for paths that cross modules, and few repos have more than 8 distinct ones.
- The planner is told to propose one per genuinely distinct path, scaled to the entry points, never padding.
- Code keeps the cap and the de-duplication. The prompt alone is not trusted for either.

**Why at most 12 stops in a module tour:** every stop costs a check call. A
tour longer than 12 stops stops being a tour. Files past the 12th are listed
under the tour as "also in this module", and every file still has its own note.

**Prompts** ask for plain language: what it is for, why it exists, and how it
works. An everyday analogy only where it genuinely helps. Jargon explained or
avoided. A separate short `technical` note. No padding, and nothing the code
does not show. Workers still cite code read in this run.

**Workers that hit the step limit** (`MAX_TOOL_ROUNDS`) never crash the run:
- The worker gets one final call, with no tools, to write up what it already read (step `writeup`).
- If that call fails, only that piece is dropped, with a note in `unsupported`.
- A `GraphRecursionError` is handled like a request failure, never a crash.

**Repeated tool calls.** An identical tool call (same tool, same normalised
arguments) within one worker returns a short note: "You already ran <tool>
<args> in this task; its result is above. Try a different file, range or
pattern." The tool is not run again.

**Caching** (`--cache`, under `<cache>/v2/`; tours of flows are not cached). The file cache stores only what the model wrote: plain, how it fits, technical, gotchas, and the per-symbol drafts. Paths, refs, imports, lines and sha are rebuilt from the scanner for the current path on every hit. The key has no path, so identical files share an entry, and this rule is what keeps their notes apart. A cache entry that fails to load or validate counts as a miss.

| Item | Key |
|---|---|
| file | hash of the file's `sha`, its `imports_internal` and `imported_by` paths, `NOTES_VERSION` and the model name |
| folder | hash of its children's keys |
| module | hash of its folders' keys |
| module tour | hash of its module's key and `tour_order` |

After a merge, only changed files are re-explained, and summaries only above a
change. `NOTES_VERSION` changes when the prompts change. Without it, edited
prompts would never take effect on cached repos.

**Estimate.** `python -m walkthrough.cli <repo> --estimate` prints, with no
model calls:
- the planned calls per phase;
- estimated input and output tokens;
- the time at 14, 60, 150 and 1000 calls per minute.

`run_start` carries the same plan, so the app can show real totals before the
first model call.

### Event contract additions (v1 fields unchanged)

- **Phases:** `clone`, `scan`, `plan`, `files`, `folders`, `modules`,
  `module_tours`, `flows`, `assemble`. Phases may overlap; each still sends
  `started` with `total`, then `done`, `skipped` or `failed`.
- **`run_start` adds `plan`:** `{files_full, files_summary, files_skipped,
  folders, modules, module_tours, flows_max, est_calls, est_tokens}`.
- **`item` adds:**
  - `group`: the module id, or `"flows"`;
  - `kind`: `file`, `doc`, `folder`, `module`, `module_tour` or `flow`.

  Statuses by phase:
  - `files`, `folders`, `modules`: `started`, `cached`, `done`, `skipped`, `failed`;
  - `module_tours`: `started`, `checking`, `retrying`, `done`, `dropped`;
  - `flows`: those five plus `duplicate`.
- **New `check` event:** `{tour, tour_kind, stop (1-based), title, ref
  ("file:s-e"), status (passed|failed|unchecked), reason}`.
  - Sent for every stop after every check.
  - `reason` is the `ref_problem` text, or up to 300 characters of the
    checker's reasoning, cut by code.
  - This is the one place model output may appear in an event, so failed stops
    can be explained. Redaction applies as everywhere.
  - Every failed stop also gets a `warn` log line with its reason.
- **`model_call` agent roles:**

  | Label | Role |
  |---|---|
  | `planner` | plans the flows |
  | `explainer: <file path>` | file notes |
  | `summarizer: <folder path>` | folder summaries |
  | `module: <id>` | module summaries |
  | `guide: <module id>` | module tours |
  | `tracer: <title>` | traces a flow |
  | `checker: <tour title>` | checks tour stops |
  | `assembler` | the overview, glossary and first steps |

  `step` adds `chunk`, `merge`, `writeup` and `retry`, and an optional `part`
  field gives `"k/n"` for chunks.
- **`tool_call`:** `status` adds `repeated`.

### Viewer v2

- **Routes** (hash, so the browser's back button works):
  - `#map`, `#map/<module>`, `#map/<module>/<folder path>`;
  - `#file/<path>`, `#file/<path>/<symbol>`, `#file/<path>:<start>-<end>` (line range: opens the code at those lines, highlighted);
  - `#module/<id>`;
  - `#tour/flow/<i>/<k>`, `#tour/module/<id>/<k>`.

  Breadcrumbs sit at the top of every level.
- **Drill-down:**
  - The repo map shows modules.
  - A module shows its subfolders and direct files.
  - A folder shows the next level down.
  - Edges are aggregated to the level shown (folder to folder, folder to file, file to file).
  - A file shows its symbols with their explanations.

  Same dot style, glow states, link colour, arrowheads and particles as the
  current map.
- **Pages:** every module, folder, file and symbol has a page or panel with:
  - its plain explanation and its technical note;
  - its code, with the cited lines highlighted, fetched at `commit`. The walkthrough stores no source: the viewer
    fetches the whole file (public GitHub sources only) and opens on a window of it (the first 80 lines, or the
    cited lines with context), with "Show the full file" drawn from the same text, up to 2 MB and 20,000 lines
    (Issue 77). Private repos, failed fetches and files missing from the offline copy keep the GitHub link;
  - View on GitHub.
- **Module tours:** every module page has "Take the tour", which opens the
  existing floating-panel tour screen with the camera fly-to.
- **Unresolved imports** show quietly on each file, with their reasons.
- **Map polish:**
  - Labels keep clear of link lines.
  - Modules with no links are pulled in close instead of pushed to the edges.
- **Large repos:**
  - Parts load lazily when a module is opened.
  - A level shows at most 150 nodes. Above that, it switches to the 2D view and the list.
- **Part filenames:** the viewer accepts only names listed in the index's
  `parts`. A listed name must match `^<stem>\.part-\d{3,4}\.json$`, or be exactly
  `walkthrough.part-NNN.json` when the index was loaded under another name. That
  second case is the app: it serves an index saved as `walkthrough.json` under
  the name `<job_id>.json`. The viewer always builds the name it fetches as
  `<loaded stem>.part-NNN.json`, from the stem and the digits, never from the
  data. The app serves `<job_id>.part-NNN.json` only when the job's index lists
  `walkthrough.part-NNN.json`.
- **All existing rules hold:** no `innerHTML` with data, code at `commit`, the 2D
  fallback, reduced motion, the phone layout, AA contrast. v1 data still renders.

### App changes

- **Rings and lists:** one ring per new phase, with real totals from
  `run_start.plan` and the phase totals. Item lists are grouped by `group`.
  Finished groups collapse, and lists stay usable with hundreds of items.
- **Persistent cache:** the app runs every job with the pipeline's `--cache`
  mechanism, under `app-jobs/.cache/<owner>__<repo>/`, one folder per repo
  `source`. Re-running the same repo only redoes what changed, which matters
  on the free tier's daily request limit. The cache folder:
  - is never served: no route maps to it, and `.cache` can't match the job-id
    pattern;
  - never appears in a job's files;
  - stays out of git (`app-jobs/` is ignored);
  - gets the same key redaction pass as job output.

  The owner and repo parts come from the GitHub API's `full_name` and are
  checked against the URL pattern before they're used in a path. The `.cache` and
  per-repo folders are created 0700. A symlink or non-folder at any level is
  refused. If the cache can't be created, the job runs without it and logs a
  warn line. A cache read or write error during a run makes the pipeline carry
  on uncached, with one warn line naming no path. Neither ever fails the job.
- **Log:** keeps everything in memory but renders at most the last 1,000 lines,
  with a "show older" control.
- **Serving parts:** `GET /viewer/{job_id}.part-{NNN}.json` serves
  `app-jobs/<job_id>/walkthrough.part-NNN.json`. It uses the same job-id check
  as now, `NNN` must match `^\d{3,4}$`, and the file must be listed in that
  job's index.

### As built: details the contract left open

The builders and the reviewer settled these. They are now part of the contract.

- **Repo map:**
  - `folders` lists only folders that contain at least one listed file. A
    folder's `module` is `module_of(folder + "/_")`.
  - `isolated` means no import edges to or from other modules; edges inside the
    module don't count.
  - The audit's examples key is `unresolved_examples`, a list of
    `"path:line spec"` strings.
  - `has_package_json` is kept from v1.
  - Symbols are always ordered largest first.
  - `sha` is the SHA-1 of the raw bytes, 12 hex characters.
  - The minified rule applies only to files of at least 2 KB, and never to
    notebooks.
  - Files demoted by `MAX_FILES_EXPLAINED` have `skip_reason` null.
- **Lines:** every line number (`lines`, symbol and import lines, `read_file`,
  refs, chunks) counts `"\n"` only, as GitHub does. `"\r\n"` is one break; a
  lone `"\r"`, form feed and Unicode line separators stay inside their line.
- **`tour_order`:**
  - The rule runs over the module's explained code and notebook files first,
    then other non-skipped files by path, then skipped files.
  - A module tour stops at the first `MAX_MODULE_TOUR_STOPS` fully explained code
    files in that order, if the module has any, and otherwise at its first
    explained files.
- **Data v2 additions:**
  - `Tour.also_in_module` (paths beyond the tour).
  - `TourStop.symbol` (the symbol name a stop's ref came from, or null).
  - `SymbolNote.kind` is `"other"` for a symbol the model found that the
    scanner didn't.
  - `Pointer.ref` may be null.
  - A module tour's title is `Tour of <module>`, set by code.
- **Events:**
  - A module tour reused from the cache sends `done` with detail "reused from
    cache".
  - A `check` event's `title` is built by code (`path · symbol`), not taken from
    the model.
  - `check.tour` equals the tour's `item.id`: the module id, or the flow's
    planned title.
  - A flow stop with no valid reference sends `title` "(no valid reference)"
    and `ref` "". The model's path appears only in the warn line and in
    `unsupported`.
- **Scheduling:** a small scheduler (`walkthrough/scheduler.py`) replaces
  LangGraph's `Send` fan-out for the stages. With `Send`, every node waits for
  its whole step, so no folder could start until the slowest file finished, and
  flows couldn't run alongside files. Tracers are still the course's
  StateGraph/ToolNode loop. Every call still goes through the one rate-limited
  model, and concurrency stays within `max_concurrency`. Flow checks run one at a
  time in plan order: each waits for its trace and for every earlier flow's
  check, so de-duplication depends only on plan order and the traces.

### Known limitations

- **File, folder and module explanations are not model-checked.** Only their
  references are checked, by code (`ref_problem` and the scanner's symbol
  table). Tour stops are still checked by the model. A sampled model check of
  explanations can come later if needed.

## Out of scope for phase 1

PR blast radius, the "ask about this stop" chat, goal-based tours on request,
hosted private walkthroughs,
private repos in the live app, more than one job at a time, caching cross-module flows
(module tours are cached).

---

## Phase 2: #BuildHybridAI

Target: the #BuildHybridAI 2026 hackathon on Devpost, deadline **Mon Nov 30,
5:00 PM EST**. Platform: Web (Chrome). This section is the contract for the
build. Nothing here is built yet except the day 1 spikes (`spike/`).

**Changes in A2** (Nov 25; these win over anything older in this section):
1. **The scanner moves to JavaScript and runs in the browser**, in a Web
   Worker. The Studio takes a public GitHub repo and ref, gets its files, and
   scans them. There are no uploaded repo maps and no Python in the product.
   The output is repo map v2 exactly as the Python scanner produces it, plus
   `source`, `ref` and `commit`.
2. **The Python scanner becomes the test oracle.** 20 fixtures in
   `web/scanner-fixtures/` (the 19 Phase 1c repos plus research-assistant-rag)
   define "done" for the JS scanner. See "Scanner port".
3. **A Chrome extension is the front door** on github.com: a floating button
   with "Use this repo", "Paste a link" and "My walkthroughs". It stays thin.
   The hosted Studio and Viewer do the work and also work without it.
4. **A normal page can't download GitHub's zip** (checked in Chrome: codeload
   only allows the origin `https://render.githubusercontent.com`). So the zip
   comes through the extension. Without the extension, the Studio reads the
   tree through the GitHub API and the files from `raw.githubusercontent.com`.
   Both routes give the scanner the same bytes. See "Repo acquisition".
5. The commit comes from the zip's comment (git archive writes it there), or
   from the commits API on the no-extension route. Generation reads files from
   memory, not from `raw.githubusercontent.com`. The Viewer still fetches code
   from raw at `commit`.
6. `--export-map` and uploaded maps are dropped. "Demo maps" become instant
   demos (pre-published walkthroughs), no longer needed for judges to try it.

**Changes in A3** (Nov 26; these win over anything older in this section):
1. **Two people.** Abhishek and Ashish split the work along the line in
   "Ownership (A3)". The functions between the two halves are fixed in
   "Interfaces (A3)", and each side builds against fakes until the other's real
   code lands. `plan.md` at the repo root is the entry point for both of us.
2. **Repo questions use retrieval first.** Layer 1 is structural facts from the
   walkthrough data, Layer 2 is keyword search over the notes, and Layer 3 is a
   tool-using cloud answerer. All three ship. Good retrieval lets more repo
   questions fit on-device. The routing table below is updated.
3. **Measured since A2** (see "Findings, Nov 25–26"): the Firebase project is
   set up; the cloud path works with App Check; streaming responses carry no
   `usageMetadata`; the explanations were accurate but too technical; Ashish's
   Mac is the on-device test machine; the extension broke on GitHub's
   signed-in pages.
4. Python symbols: names and start lines must match the fixtures; end lines
   may differ. This is an allowed difference.

### What changes, in one paragraph

Every AI call moves from the Python pipeline into the browser and goes through
**Firebase AI Logic** (`firebase/ai`), with App Check on every call. The
scanner, which makes no AI calls, is ported to JavaScript and runs in a Web
Worker on the repo's files. A Chrome extension on github.com opens the Studio
for the repo and branch on screen. Two products sit on Firebase Hosting: the
**Studio**, where a creator turns a GitHub repo into a walkthrough (cloud
model, once), edits it and publishes it to Firestore; and
the **Viewer**, where anyone with the link reads the tour and asks a chat panel
that knows where they are. Questions about the code on screen are answered by
**Gemini Nano on the reader's device**. Questions about the whole repo go
through retrieval first, then on-device, or to the cloud answerer when they
need tools. Once a walkthrough has loaded, the tour and the on-device chat keep
working offline.

### Verified SDK facts this contract relies on

Checked on 2026-11-25 against the docs and against the shipped code of
`@firebase/ai` 3.1.0 (the version inside `firebase@13.4.0`, the latest release).
Every builder re-checks before relying on anything not listed here.

| Fact | Source |
|---|---|
| Package `firebase` (npm), current `13.4.0`; hybrid needs JS SDK v12.5.0+. Imports from `firebase/app`, `firebase/ai`, `firebase/app-check`. The same modules are on the CDN at `https://www.gstatic.com/firebasejs/13.4.0/firebase-<name>.js`. | [hybrid get-started](https://firebase.google.com/docs/ai-logic/hybrid/web/get-started), npm registry |
| `getAI(app, { backend: new GoogleAIBackend() })`, then `getGenerativeModel(ai, { mode, inCloudParams, onDeviceParams })`. | same; `ai-public.d.ts` `HybridParams` |
| Modes: `InferenceMode.PREFER_ON_DEVICE`, `ONLY_ON_DEVICE`, `PREFER_IN_CLOUD`, `ONLY_IN_CLOUD` (values `prefer_on_device`, `only_on_device`, `prefer_in_cloud`, `only_in_cloud`). | [configuration options](https://firebase.google.com/docs/ai-logic/hybrid/web/configuration-options), `ai-public.d.ts` |
| `result.response.inferenceSource` is `"on_device"` or `"in_cloud"` (`InferenceSource.ON_DEVICE` / `IN_CLOUD`), from SDK v12.5.0. | configuration options |
| Default cloud model in hybrid mode: `gemini-3.5-flash-lite` (from SDK v13.0.0); billing not required on the Gemini Developer API. | configuration options, [models](https://firebase.google.com/docs/ai-logic/models) |
| `model.initializeDeviceModel(onProgress)` must run on a user gesture; without it the first request triggers the download and the `PREFER_*` modes fall back to cloud meanwhile. | hybrid get-started; `ai-public.d.ts` |
| On-device supports: single-turn text, streaming, text + JPEG/PNG input, structured output (`onDeviceParams.promptOptions.responseConstraint`, a JSON Schema). Cloud structured output uses `inCloudParams.generationConfig.responseSchema`. **Set both.** | [hybrid structured output](https://firebase.google.com/docs/ai-logic/hybrid/web/generate-structured-output) |
| Not on-device: multi-turn chat, function calling and other tools, audio/video/PDF input, files by URL. Not in hybrid at all: Live API, server prompt templates, `countTokens`. | hybrid get-started |
| On-device limit stated by Firebase: 9216 tokens. Chrome exposes `session.contextWindow`, but the SDK does not. | hybrid get-started; [Prompt API](https://developer.chrome.com/docs/ai/prompt-api) |
| In the SDK code: the on-device path sends only `request.contents`. **`systemInstruction` and `generationConfig` are not passed to Gemini Nano**; system text goes in `onDeviceParams.createOptions.initialPrompts` (`role: "system"`) or in the prompt itself. | `@firebase/ai` 3.1.0 `ChromeAdapterImpl.generateContent` |
| In the SDK code: `PREFER_ON_DEVICE` falls back to cloud only when on-device is *unavailable*. If Nano is available but the call throws, the error reaches us; our router retries in the cloud. `PREFER_IN_CLOUD` falls back to device on `fetch-error`, `error` and `api-not-enabled`. | `callCloudOrDevice`, `errorsCausingFallback` |
| Errors are `AIError`s. An HTTP error status is `code: "fetch-error"` with `customErrorData: { status, statusText, errorDetails }`. A 403 `SERVICE_DISABLED` is `api-not-enabled`. A failed fetch (offline, DNS) is wrapped as `error` ("Error fetching from …"). `ONLY_ON_DEVICE` with Nano unavailable throws `api-not-enabled` ("Local LanguageModel API not available"), or `unsupported` when no adapter exists. The SDK does not retry. Default timeout 180 s (`RequestOptions.timeout`); `SingleRequestOptions.signal` aborts. | SDK code (`makeRequest`, `isAvailable`), `ai-public.d.ts` |
| Chrome: Prompt API for web pages from Chrome 148 (Chrome docs); Firebase's hybrid guide says Chrome 139+ and the flag `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input`. Desktop only (Windows 10/11, macOS 13+, Linux, Chromebook Plus); 22 GB free disk; GPU with more than 4 GB VRAM, or 16 GB RAM and 4 cores; unmetered network for the download. Not in Web Workers. Works offline once downloaded; "No data is sent to Google or any third party when using the model." | [Chrome get-started](https://developer.chrome.com/docs/ai/get-started), Prompt API |
| App Check: `initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(key), isTokenAutoRefreshEnabled: true })` early, before other Firebase services. Debug: `self.FIREBASE_APPCHECK_DEBUG_TOKEN = true` before it, then register the printed token. Firebase auto-enforced App Check for AI Logic in all projects on Nov 2, 2026. `useLimitedUseAppCheckTokens: true` in `getAI` adds replay protection (web v12.14.0+). | [AI Logic App Check](https://firebase.google.com/docs/ai-logic/app-check), [debug provider](https://firebase.google.com/docs/app-check/web/debug-provider), [reCAPTCHA Enterprise](https://firebase.google.com/docs/app-check/web/recaptcha-enterprise-provider) |
| AI Logic default limit: 100 requests per minute per user. Gemini Developer API limits are per project, shown only in AI Studio; daily quotas reset at midnight Pacific. Per-day vs per-minute 429s are **not distinguished in the docs**. | [quotas](https://firebase.google.com/docs/ai-logic/quotas), [rate limits](https://aistudio.google.com/docs/rate-limits) |
| Remote Config: `getRemoteConfig`, `defaultConfig`, `settings.minimumFetchIntervalMillis`, `fetchAndActivate`, `getValue(rc, key).asString()`. | [change model remotely](https://firebase.google.com/docs/ai-logic/change-model-name-remotely) |
| Firestore: 1 MiB per document, 1 MiB − 89 bytes per field. Spark: 20,000 writes and 50,000 reads a day. | [Firestore quotas](https://firebase.google.com/docs/firestore/quotas) |
| **Cloud Storage needs the Blaze plan** for a new default bucket (since Feb 3, 2026); on Spark, bucket calls return 402/403. | [Storage FAQ](https://firebase.google.com/docs/storage/faqs-storage-changes-announced-sept-2024) |

**GitHub and Chrome extension facts (A2).** Checked on 2026-11-25 in the docs
and with real requests. "Measured" means a real response, in headless Chrome
158 where it says so.

| Fact | Source |
|---|---|
| `GET /repos/{owner}/{repo}/zipball/{ref}` answers 302 to `codeload.github.com/{owner}/{repo}/legacy.zip/{ref}`. The 302 has `access-control-allow-origin: *`; **codeload's 200 has `access-control-allow-origin: https://render.githubusercontent.com`**. In Chrome, `fetch()` of either URL from `http://localhost:8080` fails, with "blocked by CORS policy: The 'Access-Control-Allow-Origin' header has a value 'https://render.githubusercontent.com'". | [REST: download a zip](https://docs.github.com/en/rest/repos/contents#download-a-repository-archive-zip); measured |
| `api.github.com` (trees, commits, matching-refs) and `raw.githubusercontent.com` answer with `access-control-allow-origin: *`. A page fetched commit, tree and a raw file directly. | measured |
| Unauthenticated REST API: 60 requests an hour, per IP; headers `x-ratelimit-limit`, `-remaining`, `-used`, `-reset`. Whether codeload and raw count is not stated. | [REST rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api) |
| git archive stores the commit ID in a zip's file comment ("In ZIP files it is stored as a file comment"). GitHub's zips carry the full 40-hex commit there, identical to the commits API's answer; the top folder only has 7 hex (`owner-repo-sha7/`, or `repo-<branch>/` for `zip/`). | [git-archive](https://git-scm.com/docs/git-archive); measured on all 20 fixture zips |
| `GET /repos/{o}/{r}/commits/{ref}` with `Accept: application/vnd.github.sha` "Returns the commit's SHA-1 hash" (one API call). | [REST: get a commit](https://docs.github.com/en/rest/commits/commits#get-a-commit); measured |
| Trees API with `recursive`: at most 100,000 entries and 7 MB, else `truncated: true`. Modes: `120000` symlink, `160000` submodule. | [REST: get a tree](https://docs.github.com/en/rest/git/trees#get-a-tree) |
| Branch names may contain `/` ([git-check-ref-format](https://git-scm.com/docs/git-check-ref-format)). codeload accepts `refs/heads/<branch with slashes>`, the bare name, and `HEAD`. `git/matching-refs/heads/<first segment>` lists every branch under that segment in one call. | measured |
| GitHub pages embed `"refInfo":{"name":"<ref>",…}` in `<script type="application/json" data-target="react-app.embeddedData">` on tree, blob and front pages, with the full ref (slashes included). This is undocumented page markup, so it is used only when the URL confirms it, and the API is the fallback. `<meta name="route-pattern">` starts with `/:user_id/:repository` on repo pages only. | measured on github.com |
| MV3: an extension service worker "can talk to remote servers outside of its origin, as long as the extension requests host permissions". Content scripts are "subject to the same origin policy". | [network requests](https://developer.chrome.com/docs/extensions/develop/concepts/network-requests) |
| A page reaches an extension only if `externally_connectable.matches` lists its origin (`http://localhost/*` matches any port). Chrome's messaging is JSON-serialised, "The maximum size of a message is 64 MiB", and an extension can't message a page first. The page opens the port. | [externally_connectable](https://developer.chrome.com/docs/extensions/reference/manifest/externally-connectable), [messaging](https://developer.chrome.com/docs/extensions/develop/concepts/messaging), [match patterns](https://developer.chrome.com/docs/extensions/develop/concepts/match-patterns) |
| MV3: "all of your extension's logic must be part of the extension package"; no `eval` or `new Function`. | [improve security](https://developer.chrome.com/docs/extensions/develop/migrate/improve-security) |
| Load unpacked: `chrome://extensions` → Developer mode → Load unpacked. Automated tests load it through CDP `Extensions.loadUnpacked` (`--remote-debugging-pipe --enable-unsafe-extension-debugging`), which worked in Chrome 158. | [hello world](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world); measured |
| `fflate@0.8.3` (MIT, no dependencies). Its unzip API doesn't expose external attributes, so it can't see symlinks. We read the central directory ourselves and use fflate's streaming `Inflate` only to inflate. We push 16 KB slices and stop as soon as the output passes the entry's declared size, which bounds memory and work: a 200 MB zero bomb declared as 10 bytes is refused in 21 ms. | `fflate/lib/index.d.ts` 0.8.3; measured |

### Findings, Nov 25–26

**Firebase console (done by Abhishek):**
- project `repo-walkthrough`;
- AI Logic with the Gemini Developer API;
- web app registered;
- App Check with Fraud Defense (reCAPTCHA): registered, Basic enforcement on
  AI Logic, replay protection off, Abhishek's debug token registered;
- Firestore `(default)` in `nam5`, production mode;
- Google sign-in, with the authorized domains set;
- Firebase CLI installed and logged in.

The web config and the reCAPTCHA site key are in `spike/firebase-config.js`.
Both are public by design.

**Hybrid spike, cloud run (Abhishek's Mac):**
- App Check token obtained.
- `gemini-3.5-flash-lite` explained `walkthrough/check.py` in 2.3 s, with the
  first chunk at 1.4 s.
- Structured JSON parsed, and all 4 cited ranges were correct.
- `inferenceSource` was `in_cloud`.
- **`usageMetadata` was null in the streaming response.** The SDK code
  explains it: `aggregateResponses` in `@firebase/ai` 3.1.0 builds the final
  response without `usageMetadata`, but each streamed chunk carries it. So:
  - Studio calls use `generateContent` (not streaming) and read
    `response.usageMetadata`;
  - streaming callers take `usageMetadata` from the last chunk that has one;
  - a missing count is shown as "—", never as 0.
- The explanation was accurate but too technical. Prompts must push harder for
  plain language (see the fix list in `plan.md`).

**On-device:**
- Abhishek's Mac reports Nano `downloadable`, but has 9.4 GB free (22 GB is
  needed), so no on-device testing there.
- Ashish's MacBook Pro M3 Pro (18 GB RAM, 85 GB free, macOS 26.6.2,
  Chrome 158) reports `available`. It is the on-device machine.

**Zip spike, signed in to GitHub:**
- Both direct downloads were blocked by CORS.
- Via the extension: OK (230 KB, commit from the zip comment).
- Trees + raw: OK, with the same commit and 66 files.

**Extension bugs found signed in:**
1. `route-pattern` is now `/$owner/$repo/tree/$branch/$`, not
   `/:user_id/:repository/…`, so the button didn't appear. A hand patch of the
   spike's regex is uncommitted.
2. The ref came from the API fallback, not page data, so the `refInfo` format
   changed too.
3. The button covers GitHub's ⋯ button next to "Add file" in the signed-in
   layout.

So the real extension:
- detects repo pages **mainly from the URL** (owner/repo pattern plus a list of
  reserved top-level paths), with `route-pattern` (either format) only as a
  hint;
- reads both page-data formats;
- is tested signed in.

### Architecture

```
 github.com page                          Firebase Hosting (one Vite app)
 ┌───────────────────┐  owner/repo/ref    ┌──────────────────────────────────────────────────────┐
 │ extension button  │ ─────────────────► │ Studio (creator)                    Viewer (reader)  │
 │  Use this repo    │                    │  acquire ─► scan (Worker) ─►        /w/<id>          │
 │  Paste a link     │ ◄── zip (port) ──  │  generate (cloud) ─► edit ─►        tour + chat      │
 │  My walkthroughs  │   codeload fetch   │  publish        rings + log         on-device⇄cloud  │
 └───────────────────┘                    └──────┬─────────────────┬──────────────────┬──────────┘
   no extension: trees API + raw files ──►       │ firebase/ai     │ Firestore         │ IndexedDB +
                                                 │ (App Check)     │ (rules, Auth)     │ service worker
                                                 ▼                 ▼                   ▼
                                       Firebase AI Logic ─► Gemini (cloud)    Gemini Nano in Chrome
```

Ownership is in "Ownership (A3)" below, which replaces the A2 table.

The Python pipeline (`walkthrough/pipeline.py`, `check.py`, `prompts.py`,
`schema.py`), the local app (`app/`) and the Python scanner (`walkthrough/scan.py`,
`walkthrough/langs/`) are frozen. They are the reference for the port and the
oracle for its tests, and no longer the product. The scanner changes only to
fix a bug both scanners share, and then every fixture is rebuilt. `viewer/` stays until `web/src/viewer/`
replaces it.

**Build.** One Vite app in `web/` with `firebase` pinned to an exact version in
`package.json` and a committed lockfile. Bundling keeps the Firebase modules
same-origin, so the service worker can cache them for offline reading. Pages:
`/studio/`, `/library/` and `/w/<id>` (Hosting rewrites `/w/**` to the viewer
page). The Studio URL takes `?owner=&repo=&ref=&refkind=`, which the extension
fills in.

### Studio (creator)

1. **Sign in** with Google (Firebase Auth). Required for generating and publishing.
2. **Choose a repo:** arrive from the extension with `owner`, `repo`, `ref`,
   or type a link (`https://github.com/<owner>/<repo>` or `…/tree/<ref>`, checked
   as a whole string like the old app). Public repos only. A private repo
   answers 404 to an anonymous request and is refused with the same message as
   "not found".
3. **Acquire and scan** (see "Repo acquisition" and "Scanner port"). The
   files stay in memory, and the scanner's Worker produces repo map v2 plus
   `source`, `ref` and `commit`. Generation reads code from these in-memory
   files, so explanations are always about the exact bytes the scanner counted.
   The rings show a `fetch` and a `scan` phase before `plan`.
4. **Generate** with the ported pipeline, all calls `ONLY_IN_CLOUD`. Phases:
   `plan`, `files`, `folders`, `modules`, `module_tours` (with stop checks and one
   retry), `flows` (high-value, see the ladder) and `assemble`, with the same
   rules as Phase 1c: chunking (`CHUNK_LINES` 500, 40-line overlap, merge),
   `DOC_HEAD_LINES` 300, folder pass-through, refs filled by code from the
   symbol table, `ref_problem` on every model ref, 12-stop module tours,
   at most 8 flows with Jaccard de-duplication. Prompts are ported from
   `walkthrough/prompts.py` with `NOTES_VERSION` bumped to `v3.0`.
   **Plain language first** (the Nov 26 spike was accurate but too
   technical):
   - `plain` is written for someone who has never seen this codebase, in
     short sentences, saying what the code is for before how it works;
   - jargon goes in `technical` only;
   - each prompt carries one good and one bad example of a plain note;
   - the check is a readability rule run by code (average sentence length and
     a list of banned jargon words in `plain`), which flags notes for one
     rewrite.
5. **Progress UI:** the rings, grouped item lists and capped log from
   `app/static/index.html`, fed by the Phase 1c event contract emitted in the
   browser. `model_call` adds `source` (`on_device`|`in_cloud`), shown as a
   label on every log line.
6. **Edit:** reorder and remove tour stops (drag and buttons, keyboard
   accessible), and add a creator note to any stop, file or module. Edits are
   saved locally as a draft in IndexedDB.
7. **Publish** to Firestore as public or private, and get the link.

**Rate limiting.** One token bucket per Studio run: `studio_rpm` (default 10)
and `studio_concurrency` (default 2), both from Remote Config. The gate wait is
recorded separately from time in flight, as in Phase 1b "Timing".

**Retries.** Each call gets up to 3 attempts for network errors, 5xx and
per-minute 429s, waiting for `RetryInfo.retryDelay` when the error carries one,
otherwise 15 s, then 30 s. No retry on other 4xx.

**Quota-aware stopping.** `classifyError(e)` in `web/src/ai/quota.js` returns
`daily_quota`, `rate_limit`, `app_check`, `not_enabled`, `network`,
`server` or `other` for cloud calls (plus the on-device kinds listed in "Interfaces (A3)" §9:
`device_unavailable`, `device_context_too_long`, `device_output_limit`, `aborted`):
- `daily_quota`: a 429 whose `errorDetails` has a `QuotaFailure` violation with
  a `quotaId` containing `PerDay`. The message text ("You exceeded your current
  quota") is not enough, because Gemini sends it for per-minute limits too. This
  is a heuristic, because the docs do not document per-day identifiers. The
  spike logs real `errorDetails` so we can confirm it.
- A storm counts as daily too: three 429s in a row for the same call, that is
  every one of its 3 attempts, with the retry waits between them. 429s from
  different calls aren't added together: with several calls in flight, one
  per-minute burst can 429 them all at once without the day's quota being gone.

On `daily_quota` the scheduler **pauses**. No new calls start. Calls in flight
finish or return their items to the queue, not to `failed`. Every finished
item is already in the cache. The run emits `run_paused {reason, done,
remaining, resets_at}`, and the Studio shows: "Gemini's free daily quota for
this project is used up. 214 of 380 items are done and saved. The quota resets
at midnight Pacific (in 5 h 12 min)." The buttons are **Resume** (re-runs from
the cache) and **Publish what's done** (missing items are listed in
`unsupported`). One quota error never fails hundreds of items again.

**Caching.** Same keys as Phase 1c (file key = hash of `sha`,
`imports_internal`, `imported_by`, `NOTES_VERSION`, model), stored in
IndexedDB. A shared, read-only cache in Firestore (`cache/{key}`), written only
by the project owner's uid, lets the demo repos finish in seconds for judges
without spending the shared quota. It is high-value, not must-ship.

**Demo walkthroughs.** Two or three small public repos (Apache/MIT/BSD
licensed, at most about 60 explained files each) are generated in the Studio and
published as instant demos linked from the home page. Judges can also generate
any small public repo live, with or without the extension. A live run stays
within a day's free quota for repos this size.

### Repo acquisition (`web/src/acquire/`)

| Route | When | How | API calls | Commit from |
|---|---|---|---|---|
| **Zip via extension** | the extension is installed and the page knows its ID | The page opens a port (`chrome.runtime.connect(EXT_ID)`) and sends `{type: "downloadZip", owner, repo, ref, kind}`. The extension's service worker fetches `codeload.github.com/<o>/<r>/legacy.zip/<refs/heads/…\|refs/tags/…\|sha\|HEAD>` with `credentials: "omit"`, streams it with a 100 MB cap, and answers `{type: "accepted"}` at once (before asking codeload), then `{type: "start"}`, 4 MB base64 chunks `{type: "chunk", seq, b64}` and `{type: "done", bytes, chunks}`, with `{type: "progress", bytes}` every 5 s meanwhile; any refusal or failure is `{type: "error", message}`. The page joins the chunks, reads the zip (`repoFromZip`, on the page) and hands the files to the scanner Worker (transfer). If the first reply doesn't come within 20 s, or nothing arrives for 60 s, or the extension answers with an error, the page logs it and uses trees + raw (Issue 53); Cancel stops the wait. | 0 (plus 0–2 for ref resolution) | the zip comment |
| **Trees + raw** (no extension) | always available | `commits/{ref}` (sha media type) → `git/trees/{commit}?recursive=1` → one `raw.githubusercontent.com/<o>/<r>/<commit>/<path>` fetch per needed file, 6 at a time. | 2 | the commits API |

Both routes produce the same `Map<path, Uint8Array>` of regular files at the
same commit, so the scanner can't tell them apart.

**Ref resolution.** A ref from the extension is used as given, with its kind
when known. A typed `/tree/<rest>` link goes through `git/matching-refs` for
heads, then tags, on the first segment of `rest`, taking the longest ref that
matches whole segments: 1 or 2 API calls. A 40- or 64-hex segment is a commit.
No `/tree/` part means `HEAD`. Refs are checked against a strict subset of
`git check-ref-format` before they go into any URL, and each segment is
URL-encoded.

**Limits**, the old clone limits:
- 100 MB of zip;
- 20,000 entries;
- 200 MB uncompressed.

For the trees + raw route:
- at most 2,500 files;
- 6 parallel raw fetches;
- the trees response must not be `truncated`.

Over a limit, the Studio refuses and says which limit, and on the raw route
suggests the extension. The zip is checked from the central directory **before
any entry is inflated**. Paths are normalised: a single top folder is
stripped, and backslashes, absolute paths, NUL, and `.`, `..` or empty
segments are refused. Zip64 (end-record markers, the zip64 locator, `0xFFFFFFFF` entry fields or
the `0x0001` extra field) and encrypted entries are refused. Inflating stops as
soon as an entry's output passes its declared size. Symlink entries
(unix mode `0120000`) and submodules are never read. `SECRET_PATTERNS`,
`SKIP_DIRS` and the dot-folder rule are applied to the path before an entry is
inflated or fetched, so secrets are never downloaded on the raw route and never
decompressed on the zip route.

**Rate limit.** The 60 an hour belong to the reader's IP address. The Studio
shows the remaining count when it drops under 10, and on a 403/429 says when
the limit resets (`x-ratelimit-reset`). The zip route spends at most 2 calls on
the ref, and none when the ref came from the page.

### Scanner port (`web/src/scanner/`)

**Shape.** `scan(files: Map<path, Uint8Array | null>, {repoName, source, ref,
commit, links}) → repo map v2 + source, ref, commit`, in a module Worker,
standard JS only.
- `files` holds every regular file outside pruned folders. `null` means
  acquisition withheld the bytes, because `pathPolicy(path)` said `secret`.
- `links` is `[{path, target}]` for symlink entries. They are never followed,
  and the scanner uses the target only to tell folder links from file links.
- `repoFromZip(buf)` in `web/src/acquire/zip.js` produces exactly these
  inputs. **No network inside the
scanner.** It gets bytes and returns the map. Nothing in a repo is executed,
evaluated or imported. `sha` is SHA-1 via `crypto.subtle`. A main-thread
watchdog terminates the Worker if one file takes over 2 s. The scan is then
restarted with that file listed and counted, but given no symbols or imports,
and with a warn line.

**Method:** direct translation of `walkthrough/scan.py` and
`walkthrough/langs/*.py`, function by function, with the Python function named
in a comment. No tree-sitter. Translation rules found while sizing the port:
- **Regexes (175 call sites).**
  - Python `\Z` (10 uses) and `\A` (3) have no JS equivalent: use `$` / `^`
    without the `m` flag, or slice the string.
  - With `re.M` (76 uses), JS `^` and `$` also fire at `\r`, `\u2028` and
    `\u2029`, but Python's fire only at `\n`. Since a lone `\r` stays inside
    a line, translate them to `(?<=^|\n)` / `(?=\n|$)` without `m`.
  - JS `.` doesn't match `\r`, `\u2028` or `\u2029`, but Python's does:
    translate `.` as `[^\n]`.
  - Python `str` patterns are Unicode-aware, so `\w`, `\d` and `\b` (38 uses)
    match non-ASCII letters and digits. JS's don't, even with `u`. Use
    `[\p{L}\p{N}_]`, `\p{Nd}` and explicit boundaries with the `u` flag
    wherever the Python pattern relied on this.
  - Lookbehind (23 uses) is supported in JS.
  - No named groups or inline flags are used.
- **Strings.**
  - Python `len()` and slicing count code points; JS counts UTF-16 units. Use
    code points where Python uses `len()` (the minified average, `head[:4000]`,
    caps).
  - Python sorts by code point; JS's default sort uses UTF-16. Use a
    code-point comparator (44 `sorted()` calls).
  - `decode` is UTF-8 with replacement, then `\r\n` → `\n`. Use
    `TextDecoder("utf-8")`, and confirm the replacement behaviour against the
    fixtures.
- **`fnmatch`** (`SECRET_PATTERNS`, lock files): port the translate rules
  exactly. On macOS, where the fixtures were built, it is case-sensitive.
- **Python symbols and imports.** The Python scanner uses `ast` (35 uses) and
  a static evaluator for `__file__` paths. JS has no `ast`, so this is the
  biggest risk in the port. Port it as a Python tokenizer: strings including
  triple-quoted and f-strings, brackets, backslash continuations, comments,
  `def`/`class`/decorators by indentation, and `end_line` = the last line of
  the last statement (ast's `end_lineno`). Imports come from the same
  tokenizer, including imports inside functions and `try` blocks. Any
  difference left is listed below with the fixture it shows in.
- **Regex safety audit, redone for V8.** Every translated regex runs against
  the Phase 1c crafted inputs (400 KB lines, deep nesting, long runs of one
  character, unclosed comments and strings) with a 50 ms budget each. A
  failing pattern is rewritten. The watchdog above is the second line.

**Tiers**, so something always works. Each tier is done when the comparison
test passes for its fields on all 20 fixtures:

| Tier | Ports | Compared with the fixtures |
|---|---|---|
| 1 | zip/tree, binary (NUL in first 8 KB), secrets, `SKIP_DIRS`, skip rules, `lines` (`\n` only), `kind`, `language`, `explain`, `sha`, `module`, `folder`, `folders`, `modules` (minus edge-derived fields), `tree`, `readme`, `skipped_*` | `files` keys and those fields; `folders`; `modules` ids, members and folders |
| 2 | symbols for JS/TS, Python, Go, Java | `symbols` for files in those languages |
| 3 | imports and resolvers for those four | `imports`, `imports_internal`, `unresolved`, `imported_by`, `edges`, `isolated`, `tour_order`, `entry_files`, `import_audit`, `resolvers`. Compared only in modules whose code files are all in ported languages. |
| 4 | every other language in `walkthrough/langs/` | everything |

A file in a language not yet ported is still listed, counted and explained,
but has no symbols and no import edges.

**Comparison test** (`web/test/scanner.test.js`, Node 24, no browser):
1. For each fixture, read the cached zip from `.zips/` (gitignored) and build the
   file map the zip route would build. `npm test` stays offline: a fixture with
   no cached zip is skipped. `npm run fixtures:zips` fetches the missing ones
   from codeload at the recorded commit. Before a PR, and in CI, run with
   `SCANNER_REQUIRE_ZIPS=1`, which turns a skip into a failure.
2. Run the JS scanner on it.
3. Deep-compare with `<name>.map.json.gz`, field by field, for the current
   tier.
4. Print the first 20 differences per repo.

**Crafted fixture** (`make_crafted.py`; `crafted.zip`, `crafted.map.json.gz` and
`crafted.meta.json` are committed): the edge cases the real repos lack.
- **Content:** a BOM, CRLF and a lone CR, invalid UTF-8, a file over
  `MAX_READ_BYTES`, one over `MAX_EXPLAIN_LINES`, more than
  `MAX_FILES_EXPLAINED` code files, shebang-only scripts, astral-plane and
  fullwidth names, secrets and their allowed look-alikes, pruned and dot
  folders, and folder, dangling and outside symlinks.
- Python scans the files on disk; JS scans the zip.
- **Tables:** `web/src/scanner/tables.js` is generated from the Python modules
  by `make_tables.py`, so both scanners share one copy.

**Fixtures** (`web/scanner-fixtures/`): `repos.json`, `make_fixtures.py`, and
per repo `<name>.map.json.gz` and `<name>.meta.json` (`source`, `commit`, zip
SHA-256, entries, symlinks, Python version 3.12.7, scanner commit). Rebuilding
gives byte-identical files. 2.4 MB compressed in total.

**Allowed differences** (each needs a reason here):

| Difference | Reason | Fixtures affected |
|---|---|---|
| Python symbols (from `ast` in Python, a tokenizer in JS): `end_line` and `exact` may differ. `name`, `kind`, `parent` and `line` must match. | JS has no `ast`. The start of a symbol is what refs and tours depend on; end lines only widen or narrow a highlight. Decided by Abhishek on Nov 26. | all with Python code |
| Key order of `files`, `folders` and `modules`: JS objects list integer-like keys (`"1"`, `"2024"`) first, whatever order they were added in. | A JS object can't hold Python's order for such keys, and `JSON.parse` reorders them the same way. Consumers must not rely on key order. `moduleOrder(map)` in `web/src/scanner/scan.js` gives the modules in Python's order, and the test compares that. | crafted (`1/`, `2024/`) |
| A symlink whose own name looks like a secret (`.envrc` → `README.md`): Python lists it in `skipped_secrets` when its target is inside the repo. JS lists it in `skipped_links` and never reads its target. | The secret guard comes before any inflate (AGENTS.md), so JS can't resolve the target. | none |
| A symlink to a file *inside* the repo: Python follows it and lists the target's content under the link's path. JS lists it in `skipped_links`. | The contract says symlink entries are skipped, and a zip stores a link as its target path, not the file. Folder links are already in `skipped_links` in both scanners. | none (ripgrep's one link is a folder link and matches) |

Tier 4 ports PathEval (`web/src/scanner/patheval.js`, from the token stream, no AST) and every
remaining language's symbols, imports and resolvers (`web/src/scanner/symbols.js`,
`imports.js`, `resolve.js`), so the former PathEval and resolvers rows are gone: Claude-BugHunter's
`type: "path"` imports resolve, and the resolver comparison runs for every repo.

### Chrome extension (`extension/`)

A thin front door. The hosted Studio and Viewer work without it.
- **Manifest V3.** Permissions: `storage` only. Host permissions:
  `https://api.github.com/*` and `https://codeload.github.com/*`, and nothing
  else, never `<all_urls>`. A content script on `https://github.com/*` only.
  `externally_connectable` lists only the hosted origins
  (`https://<project>.web.app/*`, `https://<project>.firebaseapp.com/*`).
  `http://localhost/*` is in the development build only. All code is bundled,
  with no remote code, no `eval`, and CSP `script-src 'self'`.
- **Reads from GitHub pages only owner, repo and ref:**
  - owner and repo from the URL;
  - "is this a repo page" mainly from the URL: the owner/repo pattern, and a
    first segment not in GitHub's reserved list (`settings`, `orgs`,
    `topics`, `marketplace`, `features`, `explore`, …). `<meta
    name="route-pattern">` is only a hint, in either format
    (`/:user_id/:repository…` or `/$owner/$repo…`, the signed-in one seen on
    Nov 26);
  - on `/tree/` and `/blob/` pages, the ref from the embedded
    `refInfo.name`, accepted only when it passes `validRef` and the URL path
    starts with it at a segment boundary, so stale data after in-page
    navigation is never trusted;
  - on every other repo page (front page, issues…), `HEAD`, the default
    branch, without reading page data.

  Otherwise it asks the background worker, which uses `git/matching-refs`.
  Nothing else on the page is read, stored or sent.
- **Button:** a 28×40 tab on the right edge, in a closed shadow root.
  - It is a real `<button>` with `aria-controls` and `aria-expanded`, opening
    a disclosure panel (not an ARIA menu, since it holds a text field).
    Escape closes it, focus moves into it, leaving it with Tab closes it, and
    focus outlines are visible.
  - Placement is measured, not fixed. It takes the first spot down the right
    edge, from 96 px, where no control-sized clickable element of GitHub's
    sits under the button. It re-checks after navigation, a resize, scrolling
    and opening the panel.
  - The ref is resolved once per path: line anchors and query strings never
    cost API calls, and a late answer for a page the reader has left is
    dropped.
  - It shows only on repo pages (the URL rule above), and follows GitHub's in-page
    navigation (`turbo:load`, `popstate`, and an 800 ms URL check).
  - Dismissible: "Hide this button" for the tab, and "Always hide", which
    the toolbar icon undoes.
  - Because placement is measured, there is no fixed `top` and no width
    breakpoint: the rule above applies at every width. The extension-builder
    confirms this with screenshots at 1280, 1024, 800 and 400 px, signed in
    and signed out.
- **Menu:**
  - **Use this repo** (repo pages only) opens
    `<hosted>/studio/?owner=&repo=&ref=&refkind=`.
  - **Paste a link** is checked with the whole-string pattern and resolved by
    the worker. It takes repo links and `/tree/` and `/blob/` links.
  - **My walkthroughs** opens `<hosted>/library/`.
- **Zip handoff:** see "Repo acquisition". The worker accepts ports only from
  the hosted origins, re-validates owner, repo and ref, and never parses the
  zip. The extension's ID is pinned with a manifest `key`, so the Studio knows
  it without trusting a URL parameter.
- **No `innerHTML`**, nothing from the page in HTML, and no analytics.
- **Distribution:** "Load unpacked" from `extension/` for judges, with steps in
  the README. A Chrome Web Store listing is optional.

### Viewer (reader)

- `/w/<id>` loads `walkthroughs/{id}` and its blobs from Firestore, then renders
  them with the Phase 1c viewer (map, drill-down, tours, code at `commit`). All
  existing viewer rules hold: no `innerHTML` with data, AA contrast, the 2D
  fallback, the phone layout.
- Stops that failed their check stay amber and say "not verified".
- Creator notes show as "Note from <name>", visually distinct from AI text.
  They are never sent through the grounding check, and never presented as
  verified.
- **Offline copy.** After the first load, the index, every part and every file
  the tours cite (fetched at `commit`) are saved in IndexedDB under the link ID.
  A service worker caches the app shell and the bundled Firebase modules. With
  the network off, `/w/<id>` opens from the saved copy and says "Offline copy,
  saved <date>". On-device chat keeps working, and cloud questions explain that
  they need a connection.

### Chat panel

**Location.** The viewer publishes a `ReaderLocation` whenever the reader moves.
"Interfaces (A3)" has the exact shape and the functions to read it.

**Scope.** Code decides first, so the choice is explainable and free:
- **repo** if the question names a file, module or symbol that is not in the
  current context, or uses repo-wide words ("where else", "whole repo",
  "architecture", "other modules", "across", "everywhere", "overall");
- **here** if it points at the screen ("this", "here", "line 140", "this
  function"), or names only what is on screen.
- **Ambiguous:** if Nano is available, a one-word on-device classification with
  `responseConstraint: {enum: ["here", "repo"]}`, otherwise **here**.

**Routing rules.** Every answer carries a badge, **On-device** or **Cloud**,
taken from `response.inferenceSource`, never assumed. Hovering the badge, or
focusing it with the keyboard, shows the reason.

| Situation | Call | Reason shown | Why this rule |
|---|---|---|---|
| Studio generation, every stage | `ONLY_IN_CLOUD` | "Generated once by the creator in the cloud" | Runs once per walkthrough and serves every reader. It needs large context, function calling for flows, and the same quality for everyone. Nano has none of these. |
| Chat, scope **here**, context within `device_max_input_chars` | `PREFER_ON_DEVICE` | "On this device: the question is about the code on screen, so it never left your browser" | Small context fits Nano. Private, offline-capable, no quota. |
| Same, but Nano unavailable or still downloading | SDK falls back to cloud | "Cloud: the on-device model isn't available in this browser (<availability>)" | A good answer still beats no answer. Availability comes from `LanguageModel.availability()`. |
| Same, but context over the budget | `ONLY_IN_CLOUD` | "Cloud: this context is too long for the on-device model" | Nano's limit is 9216 tokens and the SDK can't count tokens in hybrid mode, so code estimates by characters. |
| Nano available but the call threw (e.g. `QuotaExceededError`) | retry `ONLY_IN_CLOUD` | "Cloud: the on-device model failed (<error name>)" | The SDK does not fall back after an on-device error, so our router does. With streaming, the error can surface while reading `stream` or awaiting `response`, after the call returned. The router catches there too, and drops the partial text. |
| Scope **repo**, and retrieval (Layers 1 and 2) answers it within `device_max_input_chars` with `needsTools: false` | `PREFER_ON_DEVICE` with the retrieved context | "On this device: the walkthrough's own data was enough to answer" | Structural facts and the right notes are small. Retrieval turns many repo questions into small ones. |
| Scope **repo**, retrieval not enough (`needsTools`, or too long) | Layer 3: the cloud answerer with tools (`ONLY_IN_CLOUD`) | "Cloud: this needed a search across the repo with tools" | Function calling exists only in the cloud. The tools are Layers 1 and 2 plus reading lines at `commit`. |
| Scope **here** or **repo**, a question that asks where something happens or how it flows ("where exactly", "where is the input taken", "how does X flow", "walk me through", "trace", "step by step", "stop by stop", "from the start") | Layer 3: the cloud answerer with tools (`ONLY_IN_CLOUD`) | "Cloud: this asks where something happens or how it flows, so it needed a search across the repo with tools" | The code on screen or the notes rarely hold a whole path. Found testing the live chat: these questions got "the material does not show…" instead of a look. |
| An on-device or cloud-chat answer says the material doesn't show the answer | one retry with Layer 3; if that fails, the first answer stands | "Cloud: the first answer couldn't find this in what it was given, so the repo was searched with tools" | A refusal when the repo could answer is the worst outcome. Only once, and never in private mode, offline, or when routing keeps that scope `only_on_device`: there the honest refusal stays. |
| Scope **repo**, offline | on-device with Layers 1 and 2 only | "On this device: you're offline, so this answer uses only what's saved and may be incomplete" | Offline reading is a promise. Answer from what's saved, and say so. |
| Private mode on (reader's toggle) | `ONLY_ON_DEVICE`, Layers 1 and 2 only | "On this device: private mode" | The reader chose privacy. Nothing goes to the cloud. A question that needs Layer 3 gets an honest "can't answer that privately". |

The routing values (`routing.here`, `routing.repo`, `device_max_input_chars`,
model names) come from Remote Config, with these rules as code defaults.

**Prompt format.** The same text goes to both models. It is a single turn,
because Nano has no multi-turn and ignores `systemInstruction`, so the rules
travel inside the prompt (and in `initialPrompts` for Nano):

```
You answer questions about the repository {repo} at commit {commit7}, for a
developer reading a guided walkthrough. Use only the material below. Cite code as
path:start-end using the line numbers shown. If the answer is not in the material,
say so in one sentence and suggest where to look.

WHERE THE READER IS
view: tour · module: src/api · tour: "Tour of src/api", stop 3 of 9
file: src/api/routes.py (python, 212 lines) · visible lines 120-168

STOP NOTE
<stop explanation> / Technical: <technical note>

CODE src/api/routes.py:120-168
120  def handle_query(...):
...

EARLIER IN THIS CHAT (last 2 turns, cut to 600 chars)
Q: ... A: ...

QUESTION
<reader's question>
```

Scope **repo** replaces STOP NOTE and CODE with the `context` text from
`retrieve()` ("Interfaces (A3)"): FACTS from Layer 1, then NOTES from Layer 2,
within the budget given.

**Answer shape** (structured output, both paths):
`{answer: string, citations: [{file, start_line, end_line}], show: {kind, target} | null}`.
Every answer, on every path (Layer 3 included), is read by code before it is
shown (`web/src/chat/answer.js`): a JSON object anywhere in the text, after
prose, inside a fence or double-encoded, gives its `answer` and `citations`,
and cut-off JSON gives the answer text so far. The reader never sees raw JSON.
The panel renders simple structure in the answer with DOM calls and
`textContent` only: paragraphs, line breaks, `- ` / `* ` bullets, numbered
lists, `inline code` and fenced code blocks. Nothing from the model becomes
HTML. The prompt calls the module `(root)` "the top level of the repository"
(the viewer's "Top level"), and a citation of a module id rather than a file
is dropped.
Lines are 1-based and inclusive everywhere (`Ref`, `ReaderLocation.visible`,
`read_lines`).

**Citations are grounded by code.** `checkCitation()` in
`web/src/ai/grounding.js` ("Interfaces (A3)"), the port of `check.ref_problem`,
checks three things: the file is in
the walkthrough, the range is valid and within the file's `lines`, and, for
on-device answers, the file was in the prompt. Only citations that pass become
links (to the code panel and to GitHub at `commit`). The others show as plain
text with an amber "unverified" mark.

### Ownership (A3)

Two people, Abhishek and Ashish. Each owns paths, and each Claude Code session
stays in its owner's paths. A change to the other person's code starts as a
GitHub Issue, never as an edit.

| Piece | Paths | Person | Agent |
|---|---|---|---|
| Firebase wiring: init, App Check, Auth, Remote Config, settings, rules + tests, Hosting, build | `web/src/firebase/`, `web/package.json`, `web/vite.config.js`, `firebase.json`, `.firebaserc`, `firestore.rules`, `firestore.indexes.json`, `remoteconfig.template.json`, `web/test/rules.test.js` | Abhishek | firebase-builder |
| Fakes for every interface (Ashish asks for changes through an Issue) | `web/src/fakes/` | Abhishek | firebase-builder |
| App shell and dev page, committed dev data | `web/index.html`, `web/dev/`, `web/src/dev/`, `web/public/` | Abhishek | firebase-builder |
| Python scanner (frozen oracle); Phase 1 viewer until it's ported | `walkthrough/scan.py`, `walkthrough/langs/`; `viewer/` | Abhishek | scanner-builder; viewer-builder |
| JS scanner, acquisition, fixtures | `web/src/scanner/`, `web/src/acquire/`, `web/scanner-fixtures/`, `web/test/scanner.test.js` | Abhishek | scanner-builder |
| Generation core: limiter, quota, retries, cache, prompts, schemas, grounding | `web/src/ai/` | Abhishek | studio-builder |
| Studio and library | `web/src/studio/`, `web/src/library/` | Abhishek | studio-builder |
| Layer 3: cloud answerer with tools | `web/src/answerer/` | Abhishek | studio-builder |
| Walkthrough data loading (Firestore, static, offline copy), viewer, location | `web/src/data/`, `web/src/viewer/`, `web/src/sw.js` | Abhishek | viewer-builder |
| Chrome extension | `extension/` | Abhishek | extension-builder |
| On-device wrapper: availability, download with progress, calls | `web/src/ondevice/` | Ashish | chat-builder |
| Retrieval Layers 1 and 2, and `retrieve()` | `web/src/retrieval/` | Ashish | chat-builder |
| Chat panel, router (scope, routing, badges and reasons, cloud fallback, offline, private mode) | `web/src/chat/` | Ashish | chat-builder |
| Private-mode generation experiment (Nano writes explanations from a local folder) | `experiments/private-generation/` | Ashish | chat-builder |
| Hybrid spike on-device runs (reported in Issues; `spike/` itself has no owner); the demo video | — | Ashish | — |
| Tests | `web/test/<area>/` mirrors the owner of `web/src/<area>/` (e.g. `web/test/retrieval/` is Ashish's); `web/test/rules.test.js`, `web/test/scanner.test.js`, `web/test/build.test.js` are Abhishek's | per area | the area's agent |
| Shared docs and templates: `plan.md`, `SPEC.md`, `AGENTS.md`, `.github/` | | both, through PRs | reviewer |

### Interfaces (A3)

These are the only calls that cross between the two halves. All are ES
modules in `web/src/`. Types are JSDoc-style here and must also be JSDoc in
the code. **An interface changes only through an Issue labelled `interface`,
then one PR that updates this section and both sides' code.**

Shared types (from Walkthrough data v2, `walkthrough/schema.py`):

```js
/** @typedef {{file: string, start_line: number, end_line: number}} Ref */
// Index: {schema_version: 2, repo, source, commit, visibility, generated_at, model, stats, tree,
//   graph: {nodes: [{id, files, code_lines, isolated}], edges: [{from, to, count}]},   // module level
//   overview: {summary, stack, how_to_run}, directories, glossary: [{term, meaning, ref}],
//   first_steps: [{task, where, ref}], modules: [ModuleSummary], flows: [Tour], unsupported, parts}
// Part: {schema_version: 2, module, folders: [FolderNote], files: [FileNote], tour: Tour|null,
//   file_edges: [{from, to, external_module|null}]}
// FileNote: {path, language, kind, lines, sha, explained, skip_reason, plain, how_it_fits, technical,
//   symbols: [SymbolNote], imports: [path], imported_by: [path], unresolved: [{spec, line, reason}],
//   gotchas, note?}
// SymbolNote: {name, kind, parent, ref: Ref, plain, technical}
// Tour: {kind: "module"|"flow", module, title, summary, stops: [TourStop], also_in_module}
// TourStop: {title, explanation, technical, ref: Ref, symbol, module, check, check_reason, note?}
```

What the data really holds, which Layer 1 relies on:
- `FileNote.imports` and `imported_by` are repo paths, resolved by the scanner.
  They are the map's `imports_internal` and `imported_by`.
- **Rule for the Studio port (A3):** `FileNote.symbols` holds **every**
  symbol in the scanner's table for **every** listed file, including
  summarised, skipped and failed files and notebooks. Each is matched to the
  table by `(name, parent, line)`, with a `ref` from the table
  (`start_line` = `line`, `end_line` = `end_line`). Symbols the model explained
  also carry `plain` and `technical`. A table symbol whose range fails
  `ref_problem` is kept with its range clamped to the file and a note in
  `unsupported`.
- The Python pipeline did less. `symbol_notes(..., with_table=True)` adds
  table symbols only for explained, non-notebook files, and drops duplicate
  qualified names: 9 in cobra, 41 in Django. So Phase 1 outputs and
  `viewer/sample-v2*.json` are incomplete, but `walkthroughFromMap()` follows
  the rule.
- Module-level imports are `index.graph.edges`. File-level edges per module are
  `part.file_edges`.
- The old `viewer/sample-v2*.json` predates the every-symbol rule (147 symbols;
  the scanner finds 278). `walkthroughFromMap()` gives complete symbols.

#### 1. `web/src/firebase/index.js`: what the rest of the app imports

Implemented by Abhishek (firebase-builder), and called by everyone. There is no
fake: the module is real from the foundation PR. With placeholder or missing
config it still loads, and `ready()` resolves with `{ok: false, reason}`.

```js
export const app;            // FirebaseApp
export const appCheck;       // AppCheck | null (null only when the config is a placeholder)
export const ai;             // AI from getAI(app, {backend: new GoogleAIBackend()})
export const db;             // Firestore
export const auth;           // Auth
export const rc;             // RemoteConfig
export const isLocal;        // boolean: location.hostname === "localhost"
/** Fetch and activate Remote Config (2 s timeout; offline uses the last values or defaults). Never throws. */
export function ready(): Promise<{ok: boolean, reason: string | null}>;
/** A Remote Config value, parsed to the type of its default in web/src/firebase/settings.js. */
export function setting(key: string): string | number | boolean | object;
/** A cloud-only model for a purpose; model name and generation config from settings. */
export function cloudModel(purpose: "studio" | "chat" | "answerer",
                           params?: {generationConfig?, systemInstruction?, tools?}): GenerativeModel;
```

Ashish builds his own hybrid and on-device models with `getGenerativeModel(ai,
{mode, onDeviceParams, inCloudParams})`, importing `ai` from here.
`settings.js` holds the defaults for every Remote Config key ("Remote Config
parameters").

#### 2. `WalkthroughData`: the loaded walkthrough

Implemented by Abhishek in `web/src/data/` (viewer-builder), and called by the
viewer, the chat, retrieval and the answerer. The fake is
`web/src/fakes/walkthrough-data.js`:
- `loadSampleWalkthrough()` reads the committed sample
  (`web/public/dev-data/sample-v2*.json`, copied from `viewer/`);
- `walkthroughFromMap(map, {source, commit, id})` turns any
  `web/scanner-fixtures/*.map.json.gz` into a structure-complete walkthrough
  with empty notes, for real repos up to Django's 5,650 files.

```js
/** @typedef {object} WalkthroughData
 * @property {string} id                     link id, or "sample" / "fixture:<name>"
 * @property {object} index                  Data v2 index (above)
 * @property {(module: string) => Promise<object>} part   one module's Part; cached; works offline once saved
 * @property {() => Promise<object[]>} allParts            every Part, loaded once and cached
 * @property {(path: string) => Promise<string | null>} fileText
 *           code at index.commit (raw.githubusercontent.com, or the offline copy); null if unavailable
 * @property {boolean} offline              true when served from the saved copy */
export function loadWalkthrough(id: string): Promise<WalkthroughData>;
```

#### 3. `ReaderLocation`: where the reader is

Implemented by Abhishek in `web/src/viewer/location.js`, and called by the
chat (Ashish). The fake is `web/src/fakes/location.js`, which has the same two
functions plus `setFakeLocation(partial)` for tests and a dev panel.

```js
/** @typedef {object} ReaderLocation
 * @property {string} walkthrough            WalkthroughData.id
 * @property {string} repo                   "owner/name"
 * @property {string} commit                 full sha
 * @property {"map"|"module"|"folder"|"file"|"tour"} view
 * @property {string|null} module
 * @property {string|null} folder
 * @property {string|null} file
 * @property {string|null} symbol             a symbol name on screen, if one is selected
 * @property {{kind: "module"|"flow", module: string|null, flow: number|null, title: string,
 *             stop: number, of: number}|null} tour   stop is 1-based; flow is the index in index.flows
 * @property {{start: number, end: number}|null} visible   lines in the code panel, 1-based, inclusive */
export function getLocation(): ReaderLocation;
/** Calls fn now and on every change; returns an unsubscribe function. */
export function onLocation(fn: (loc: ReaderLocation) => void): () => void;
```

#### 4. Layer 1: structural facts (`web/src/retrieval/structure.js`)

Implemented by Ashish. It is called by `retrieve()` (Ashish) and by the Layer 3
tools (Abhishek). The fake, `web/src/fakes/structure.js`, answers the same
calls from `walkthroughFromMap(cobra)` with simple loops, without the index;
Abhishek's answerer tests use it.

```js
/** @typedef {{name: string, kind: string, parent: string|null, file: string, module: string,
 *             ref: Ref, plain: string}} SymbolHit */
/** Builds every lookup once from allParts(). No AI, no network beyond data.part(). */
export function buildStructureIndex(data: WalkthroughData): Promise<StructureIndex>;
/** @typedef {object} StructureIndex   (all methods synchronous after build)
 * @property {(name: string, opts?: {file?: string, kind?: string}) => SymbolHit[]} findSymbol
 *           exact name first, then "Parent.name", then case-insensitive; at most 20, best first
 * @property {(path: string) => string[]} importsOf        files this file imports
 * @property {(path: string) => string[]} importersOf      files that import this file
 * @property {(path: string) => string|null} moduleOf
 * @property {(module: string) => {to: string, count: number}[]} moduleImports
 * @property {(module: string) => {from: string, count: number}[]} moduleImporters
 * @property {(from: string, to: string, level?: "file"|"module") => string[]|null} importPath
 *           shortest chain along import edges, both ends included; null if none; at most 12 hops
 * @property {(path: string) => {path, module, language, lines, explained, symbols: SymbolHit[],
 *            imports: string[], imported_by: string[]}|null} fileFacts */
```

#### 5. Layer 2: keyword search (`web/src/retrieval/search.js`)

Implemented by Ashish, and called by `retrieve()` and the Layer 3 tools. The
fake, `web/src/fakes/search.js`, does a substring match over notes.

```js
/** @typedef {{kind: "overview"|"module"|"folder"|"file"|"symbol"|"stop"|"glossary"|"note",
 *             id: string, title: string, text: string, ref: Ref|null, module: string|null,
 *             score: number}} SearchHit     text: at most 400 characters */
/** In-browser index over the published notes and names. No AI; works offline. */
export function buildSearchIndex(data: WalkthroughData): Promise<SearchIndex>;
/** @typedef {object} SearchIndex
 * @property {(query: string, opts?: {limit?: number, module?: string, kinds?: string[]}) => SearchHit[]} search
 *           limit defaults to 8 */
```

#### 6. `retrieve()`: Layers 1 and 2 combined (`web/src/retrieval/index.js`)

Implemented by Ashish, and called by the router (Ashish). No fake is needed
across halves, because both ends are Ashish's.

```js
/** @typedef {{kind: "symbol"|"imports"|"importers"|"module"|"path"|"file", text: string, refs: Ref[]}} Fact */
/** @typedef {object} Retrieval
 * @property {Fact[]} facts           from Layer 1
 * @property {SearchHit[]} hits       from Layer 2
 * @property {string} context         prompt-ready text: FACTS then NOTES, at most budgetChars
 * @property {Ref[]} refs             every Ref quoted in context (what an answer may cite)
 * @property {boolean} needsTools     true when Layers 1–2 can't answer (multi-step, code reading)
 * @property {string} reason          one plain line, used in the badge's hover text */
export function retrieve(question: string, location: ReaderLocation,
                         opts: {data: WalkthroughData, structure: StructureIndex, search: SearchIndex,
                                budgetChars: number}): Promise<Retrieval>;
```

#### 7. Layer 3: the cloud answerer (`web/src/answerer/index.js`)

Implemented by Abhishek (studio-builder), and called by the router (Ashish).
The fake, `web/src/fakes/answerer.js`, returns a canned answer that cites a real
range in the data after 800 ms. A `fail` option makes it throw a chosen error
kind, so the router's error paths can be tested.

```js
/** @typedef {object} CloudAnswer
 * @property {string} answer
 * @property {Ref[]} citations          raw; the router verifies them
 * @property {{name: string, args: object, ms: number}[]} toolCalls
 * @property {"in_cloud"} source        from response.inferenceSource
 * @property {string} model
 * @property {number} ms
 * @property {{input: number, output: number}|null} usage */
/** Function calling over Layers 1–2 and read_lines(file, start, end) (1-based, inclusive) at commit, at most
 *  setting("answerer_max_tool_calls") rounds. Throws AnswerError {kind, message}, kind from classifyError(). */
export function answerWithTools(question: string, location: ReaderLocation,
                                opts: {data: WalkthroughData, structure: StructureIndex, search: SearchIndex,
                                       history?: {q: string, a: string}[], signal?: AbortSignal}): Promise<CloudAnswer>;
```

#### 8. The router's `ask()` (`web/src/chat/router.js`)

Implemented by Ashish, and called by his chat panel. Abhishek calls it only for
"show me", which is stretch. No fake is needed across halves.

```js
/** @typedef {{file: string, start_line: number, end_line: number, verified: boolean,
 *             problem: string|null}} Citation */
/** @typedef {object} AskResult
 * @property {string} answer
 * @property {Citation[]} citations     every citation checked by checkCitation(); only verified ones become links
 * @property {"on_device"|"in_cloud"|null} source   from inferenceSource; null when nothing answered
 * @property {string} reason            one plain line for the badge's hover and focus text
 * @property {"here"|"repo"} scope
 * @property {("structure"|"search"|"tools")[]} layers
 * @property {number} ms
 * @property {{kind: string, message: string}|null} error
 * @property {{kind: "file"|"module"|"symbol", target: string}|null} show   stretch */
export function ask(question: string, location: ReaderLocation,
                    opts?: {history?: {q: string, a: string}[], privateMode?: boolean,
                            signal?: AbortSignal}): Promise<AskResult>;
```

#### 9. Shared helpers in `web/src/ai/` (Abhishek, real from the foundation PR)

```js
// web/src/ai/grounding.js: port of check.ref_problem
/** {verified, problem}: the file is in the walkthrough, the range is valid and within its lines,
 *  and, if allowedFiles is given (on-device answers), the file is in that set. */
export function checkCitation(ref: Ref, data: WalkthroughData,
                              opts?: {allowedFiles?: Set<string>}): Promise<{verified: boolean, problem: string|null}>;
// web/src/ai/quota.js: the spike's classifier, extended
/** kind: "daily_quota"|"rate_limit"|"app_check"|"not_enabled"|"network"|"server"|"device_unavailable"|
 *        "device_context_too_long"|"device_output_limit"|"aborted"|"other"; retryAfterS from RetryInfo when present.
 *  Nano's QuotaExceededError: "The input is too large." → device_context_too_long; "The response exceeded
 *  output limits and was truncated." → device_output_limit (a runaway answer: retry in the cloud, not with
 *  less context). app_check: a 401 or 403 whose message mentions App Check (Issue 52). */
export function classifyError(e: unknown): {kind: string, status: number|null, retryAfterS: number|null,
                                            quotaIds: string[], message: string};
// web/src/ai/usage.js
/** Token counts from a response or the last streamed chunk that has usageMetadata; null if none. */
export function usageOf(responseOrChunks): {input: number, output: number} | null;
```

#### Fakes and when they go away

| Interface | Real | Fake until then | Used by |
|---|---|---|---|
| `firebase/` exports | foundation PR | — | everyone |
| `WalkthroughData` | `web/src/data/` (viewer port) | `fakes/walkthrough-data.js` (sample + fixtures) | Ashish now, the viewer later |
| `ReaderLocation` | `web/src/viewer/location.js` | `fakes/location.js` + `setFakeLocation` | Ashish's chat |
| Layer 1 | Ashish's `retrieval/structure.js` | `fakes/structure.js` | Abhishek's answerer tests |
| Layer 2 | Ashish's `retrieval/search.js` | `fakes/search.js` | Abhishek's answerer tests |
| Layer 3 | Abhishek's `answerer/` | `fakes/answerer.js` | Ashish's router |
| Cloud and on-device models in tests | — | `fakes/models.js`: a fake `GenerativeModel` (`generateContent`, `generateContentStream`) with canned text or JSON, a chosen `inferenceSource`, delays, and injected errors (429 with `QuotaFailure`, `QuotaExceededError`, network) | both; no real AI calls in tests |

Each module picks real or fake through one switch, `web/src/fakes/use.js`. In
dev it reads `?fake=data,location,answerer` from the URL. Tests import fakes
directly. Production builds never include `fakes/`.

### Firestore data

```
walkthroughs/{id}                       // id: Firestore auto-ID (20 chars), the link ID
  owner: uid, owner_name: string
  visibility: "public" | "private"
  status: "draft" | "published"
  title, source, commit, model, notes_version, schema_version: 2
  stats: {...}                          // as Data v2 stats
  blobs: [{name: "index" | "part-001" ..., chunks: n, bytes: n}]
  created_at, updated_at: timestamp
walkthroughs/{id}/acl/readers           // private only; readable by the owner alone
  emails: [string]                      // lowercased when written; at most 50
walkthroughs/{id}/blobs/{name}~{k}      // k = 0..chunks-1
  name, k, data: string                 // UTF-8 JSON, cut at ≤ 900,000 bytes on a character boundary
cache/{key}                             // high-value: shared generation cache, read-only to the public
  value: string, notes_version, model   // written only for demo repos (public), never for anything else
```

The allowlist lives in its own document, so an allowlisted reader who can
read the walkthrough can't read the other readers' emails. Publishing writes the
parent document first, then the ACL, then the blobs, because the blob and ACL
rules look the parent up. Blobs hold the Phase 1c index and parts as written. A module part over 900 KB
is split across several `~k` documents and joined by the reader. This keeps every
document under the 1 MiB limit **without Cloud Storage**, which would need the
Blaze plan. Creator edits are applied before publishing. `TourStop.note` and
`ModuleSummary.note` / `FileNote.note` (`{text, author, at}`) extend Data v2.
The viewer treats a missing `note` as none, so Phase 1 files still render.

### Security rules (draft for firebase-builder)

```
rules_version = '2';
service cloud.firestore {
  match /databases/{db}/documents {
    function signedIn() { return request.auth != null; }
    function wt(id)  { return get(/databases/$(db)/documents/walkthroughs/$(id)).data; }
    function acl(id) { return get(/databases/$(db)/documents/walkthroughs/$(id)/acl/readers).data; }
    function isOwner(w) { return signedIn() && w.owner == request.auth.uid; }
    function canRead(id, w) {
      return (w.status == 'published' && w.visibility == 'public')
          || isOwner(w)
          || (w.status == 'published' && w.visibility == 'private' && signedIn()
              && request.auth.token.email_verified == true
              && request.auth.token.email.lower() in acl(id).emails);
    }
    function validShape(d) {
      return d.keys().hasOnly(['owner', 'owner_name', 'visibility', 'status', 'title', 'source',
                               'commit', 'model', 'notes_version', 'schema_version', 'stats',
                               'blobs', 'created_at', 'updated_at'])
          && d.owner is string && d.visibility in ['public', 'private']
          && d.status in ['draft', 'published'] && d.title is string && d.title.size() <= 200
          && d.source is string && d.commit is string;
    }

    match /walkthroughs/{id} {
      allow get:    if canRead(id, resource.data);
      allow list:   if signedIn() && resource.data.owner == request.auth.uid;
      allow create: if signedIn() && request.resource.data.owner == request.auth.uid
                    && validShape(request.resource.data);
      allow update: if isOwner(resource.data)
                    && request.resource.data.owner == resource.data.owner
                    && validShape(request.resource.data);
      allow delete: if isOwner(resource.data);
      match /acl/{doc} {
        allow read, delete: if doc == 'readers' && isOwner(wt(id));
        allow create, update: if doc == 'readers' && isOwner(wt(id))
                    && request.resource.data.keys().hasOnly(['emails'])
                    && request.resource.data.emails is list
                    && request.resource.data.emails.size() <= 50;
      }
      match /blobs/{blob} {
        allow read:  if canRead(id, wt(id));
        allow write: if isOwner(wt(id));
      }
    }
    match /cache/{key} {
      allow read: if true;
      allow write: if signedIn() && request.auth.uid == '<OWNER_UID>';
    }
  }
}
```

Rules must be tested with the emulator before deploy:
- a stranger reads a public link;
- a stranger is refused a private one;
- an allowlisted, verified email reads it (in any letter case);
- an unverified email on the list is refused;
- an allowlisted reader is refused the ACL document;
- a draft is invisible to everyone but its owner;
- a non-owner can't write the walkthrough, its blobs, its ACL or `cache`;
- the owner can't change `owner` or add unknown fields;
- a missing document is refused, not crashed on;
- blobs can't be written before their parent exists. App Check enforcement for Firestore is switched on once the metrics
show verified traffic.

### Secrets and keys

- The only configuration in client code is the Firebase web config (`apiKey`,
  `authDomain`, `projectId`, `appId`, …), which Firebase documents as safe to
  ship when it's used only with Firebase APIs. It is never used as a Gemini API
  key.
- No Gemini API key exists anywhere in `web/` or `spike/`. `.env` stays
  Phase 1 only and is never committed.
- The extension has no keys or tokens of any kind. It talks only to
  `api.github.com` and `codeload.github.com`, without credentials.
- App Check debug tokens are never committed and never shipped. Use
  `self.FIREBASE_APPCHECK_DEBUG_TOKEN = true` on `localhost` only, which keeps the
  token in that browser's storage. Production uses reCAPTCHA Enterprise.

### Remote Config parameters

| Key | Default | Meaning |
|---|---|---|
| `studio_model` | `gemini-3.5-flash-lite` | cloud model for generation |
| `chat_cloud_model` | `gemini-3.5-flash-lite` | cloud model for chat |
| `routing` | `{"here":"prefer_on_device","repo_retrieved":"prefer_on_device","repo_tools":"only_in_cloud"}` | inference mode per routing-table row: "here" questions, repo questions answered from retrieval, and Layer 3 |
| `device_max_input_chars` | `12000` | prompt budget for Nano (about 3k tokens, leaving room for the answer) |
| `studio_rpm`, `studio_concurrency` | `10`, `2` | Studio gate |
| `answerer_model` | `gemini-3.5-flash-lite` | Layer 3 cloud answerer |
| `answerer_max_tool_calls` | `6` | function-calling rounds per Layer 3 answer |
| `retrieval_budget_chars` | `{"device": 8000, "cloud": 60000}` | the **context share** passed to `retrieve()` as `budgetChars`. The whole on-device prompt (header, location, context, history, question) stays within `device_max_input_chars`, so the device share leaves 4,000 characters for the rest. |

`minimumFetchIntervalMillis` is 0 in development and 3,600,000 in production.
With no network, the last activated values or the defaults apply.

### Scope ladder

**Must ship** (in this order):
1. Firebase project wiring: Vite app, `firebase/ai` with `GoogleAIBackend`, App
   Check (reCAPTCHA Enterprise; debug token locally), Hosting deploy.
2. JS scanner tiers 1–3, passing the fixture comparison for their fields, and
   repo acquisition on both routes, with the limits.
3. Studio: choose a repo, acquire, scan, then generate files → folders →
   modules → module tours (with checks) → assemble, all through Firebase AI
   Logic. Rings, log with source labels, limiter, retries, content-hash cache,
   quota pause.
4. Publish to Firestore (public links), with rules.
5. Viewer from `/w/<id>`.
6. Hybrid chat with location, scope, routing, badges and grounded citations,
   with all three retrieval layers (Layer 1 structure, Layer 2 keyword search,
   Layer 3 cloud answerer with tools), routing reasons on hover and focus,
   private mode, and routing and model names from Remote Config.
7. 2–3 demo walkthroughs generated through the Studio and published.
8. The Chrome extension: button, the three menu items, slash-branch
   resolution, zip handoff, and load-unpacked steps.
9. README (value proposition, setup), Apache-2.0 `LICENSE`, public GitHub
   repo, demo video (3 minutes or less), Devpost text on how AI Logic is used.

**High value:**
- JS scanner tier 4 (every other language).
- Creator notes and stop editing.
- Offline reading: IndexedDB copy plus service worker.
- Cross-module flows (tracers with cloud function calling).
- Shared Firestore cache.

**Experiment (decided after Ashish's on-device spike):** private-mode
generation. Nano writes the explanations from a local folder, so private code
never leaves the machine.

**Roadmap only** (Devpost and README "what's next"):
- a vector database (Firebase AI Logic has no embeddings);
- an MCP server;
- Vertex AI and self-hosted models for private code.

**Stretch:**
- Private links with an allowlist (Auth plus rules).
- "Show me": the answer's `show` field, validated against the map, moves the
  map camera.
- App Check replay protection.

### Judging criteria → what we build → what the demo shows

| Criterion | What we build | What the demo shows |
|---|---|---|
| Technological implementation, hybrid inference | Every AI call goes through `firebase/ai`. The Studio is cloud-only by design. The chat routes each question: on-device for the code on screen and for repo questions that retrieval (Layers 1–2) makes small, and the Layer 3 cloud answerer with function calling for multi-step ones. Our own fallback runs after on-device errors. Structured output works on both paths (`responseConstraint` and `responseSchema`). App Check is on every call, rules are tested, and Remote Config holds the policy. | The log labels every Studio call "cloud". In the chat, a stop question and a structural repo question ("who imports this?") get an **On-device** badge. A multi-step repo question gets a **Cloud** badge from the answerer. Each shows its reason on hover. Wi-Fi off: the tour and the on-device chat keep working. |
| Design: a complete product | Three connected surfaces: the extension on GitHub, the Studio and the Viewer, in the Phase 1b dark design system, plus a library of your walkthroughs. Scanning, generation and reading all happen in the browser, with nothing to install but the optional extension. Live rings, editing, publish and share links, an offline copy. AA contrast, keyboard and phone layouts. | The full loop in under 3 minutes: on a GitHub repo page, click the button, watch it scan and generate, reorder a stop, add a note, publish, and open the link as a reader. |
| Potential impact | For maintainers onboarding contributors, and teams onboarding new hires: a tour written once, read many times. The extension meets developers where they already are, on the repo page, on any branch. Readers' questions stay on their own machine. | A newcomer on a GitHub repo clicks the button, follows the tour, reads the maintainer's note, and asks "what does this function return on error?" on-device, offline. |
| Quality of the idea | An ordered tour instead of a wiki. Verification the reader can see (amber "not verified" stops, grounded citation links). Notes from a person who knows the code. A chat that knows the exact lines on screen. On-device for privacy and offline use, not as a gimmick. | An amber stop, an unverified citation shown as plain text, and a creator note beside AI text. We stay complementary to Code Wiki and DeepWiki, which are wikis with chat. |

**Positioning line (for README and Devpost):** Google Code Wiki and DeepWiki
answer "what is in this repo?" as a wiki. Repo Walkthrough is the guided first
day: an ordered tour a maintainer curates, with checks you can see, and a
helper that answers on your own device about the lines in front of you. Use
them together.

### Schedule to the deadline

`plan.md` has the day-by-day plan and the live status. In short:
- Thu Nov 26 and Fri Nov 27: core logic on both sides, against fakes.
- Sat Nov 28: the real interface, with fakes swapped out and end-to-end runs.
- Sun Nov 29: the video and the submission.
- Mon Nov 30: buffer. Submit by noon EST; the deadline is 5:00 PM EST.

### Open questions

These are tracked as GitHub Issues from Nov 26: the ones labelled `question`
or `blocker`.
