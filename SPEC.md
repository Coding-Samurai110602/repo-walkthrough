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
| `assemble` | overview, folder guide, glossary and first steps from the module summaries | 1 |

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
  | `assembler` | the overview, folder guide, glossary and first steps |

  `step` adds `chunk`, `merge`, `writeup` and `retry`, and an optional `part`
  field gives `"k/n"` for chunks.
- **`tool_call`:** `status` adds `repeated`.

### Viewer v2

- **Routes** (hash, so the browser's back button works):
  - `#map`, `#map/<module>`, `#map/<module>/<folder path>`;
  - `#file/<path>`, `#file/<path>/<symbol>`;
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
  - its code, with the cited lines highlighted, fetched at `commit`;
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
build. Nothing here is built yet except the day 1 spike (`spike/`).

### What changes, in one paragraph

Every AI call moves from the Python pipeline into the browser and goes through
**Firebase AI Logic** (`firebase/ai`), with App Check on every call. The Python
scanner stays: it makes no AI calls and produces the repo map. Two products sit
on Firebase Hosting: the **Studio**, where a creator turns a repo map into a
walkthrough (cloud model, once), edits it and publishes it to Firestore; and
the **Viewer**, where anyone with the link reads the tour and asks a chat panel
that knows where they are. Questions about the code on screen are answered by
**Gemini Nano on the reader's device**; questions about the whole repo go to the
cloud. Once a walkthrough has loaded, the tour and the on-device chat keep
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

### Architecture

```
                         ┌──────────────── Firebase Hosting (one Vite app) ─────────────────┐
 repo ─► scan.py (no AI) │ Studio (creator)                         Viewer (reader)          │
      ─► repo map v2 ───►│  load map ─► generate (cloud) ─► edit ─►  /w/<id> ─► tour + chat  │
         + source,commit │  rings + log, quota pause      publish   │   on-device ⇄ cloud     │
                         └──────────────┬─────────────────────┬─────┴───────────┬────────────┘
                                        │ firebase/ai         │ Firestore        │ IndexedDB +
                                        │ (App Check)         │ (rules, Auth)    │ service worker
                                        ▼                     ▼                  ▼ (offline copy)
                              Firebase AI Logic ──► Gemini (cloud)      Gemini Nano in Chrome
```

| Piece | Paths | Owner subagent |
|---|---|---|
| Map export (scanner plus `source`, `commit`) | `walkthrough/scan.py`, `walkthrough/langs/`, `walkthrough/cli.py` (the `--export-map` flag only) | scanner-builder |
| Firebase wiring: app init, App Check, Auth, Remote Config, rules, Hosting, emulators | `web/src/firebase/`, `firebase.json`, `.firebaserc`, `firestore.rules`, `firestore.indexes.json`, `remoteconfig.template.json` | firebase-builder |
| Generation core: limiter, quota, retries, cache, prompts, schemas, grounding | `web/src/ai/` | studio-builder |
| Studio UI and its pipeline | `web/src/studio/`, `web/public/demo-maps/` | studio-builder |
| Viewer: port of `viewer/index.html`, Firestore loading, offline copy, creator notes display | `web/src/viewer/`, `web/src/sw.js` | viewer-builder |
| Chat panel, location tracking, routing, badges | `web/src/chat/` | chat-builder |
| Build config and dependencies | `web/package.json`, `web/vite.config.js` | firebase-builder; others ask |
| Day 1 spike (throwaway, not wired in) | `spike/` | — |

The Python pipeline (`walkthrough/pipeline.py`, `check.py`, `prompts.py`,
`schema.py`) and the local app (`app/`) are frozen. They are the reference for
the port, and no longer the product. `viewer/` stays until `web/src/viewer/`
replaces it.

**Build.** One Vite app in `web/` with `firebase` pinned to an exact version in
`package.json` and a committed lockfile. Bundling keeps the Firebase modules
same-origin, so the service worker can cache them for offline reading. Pages:
`/studio/` and `/w/<id>` (Hosting rewrites `/w/**` to the viewer page).

### Studio (creator)

1. **Sign in** with Google (Firebase Auth). Required for generating and publishing.
2. **Load a map:** pick one of the pre-scanned demo maps in
   `web/public/demo-maps/`, or upload a map made with
   `python -m walkthrough.cli <repo> --export-map map.json --source <owner>/<repo>`.
   The export is repo map v2 plus `source`, `commit` (`git rev-parse HEAD`, read
   only), `scanned_at` and `export_version: 1`. Only public GitHub repos are
   supported for generation, because the Studio and the Viewer read code from
   `raw.githubusercontent.com` at `commit`.
3. **Read code at the commit.** Each file the Studio explains is fetched from
   `https://raw.githubusercontent.com/<source>/<commit>/<path>`. The browser
   computes its SHA-1 (`crypto.subtle`) and compares the first 12 hex characters
   with the map's `sha`. On a mismatch, the file is skipped with a note, so no
   explanation is written about bytes the scanner never counted. Secret files are
   never in the map, so they are never fetched.
4. **Generate** with the ported pipeline, all calls `ONLY_IN_CLOUD`. Phases:
   `plan`, `files`, `folders`, `modules`, `module_tours` (with stop checks and one
   retry), `flows` (high-value, see the ladder) and `assemble`, with the same
   rules as Phase 1c: chunking (`CHUNK_LINES` 500, 40-line overlap, merge),
   `DOC_HEAD_LINES` 300, folder pass-through, refs filled by code from the
   symbol table, `ref_problem` on every model ref, 12-stop module tours,
   at most 8 flows with Jaccard de-duplication. Prompts are ported from
   `walkthrough/prompts.py` with `NOTES_VERSION` bumped to `v3.0`.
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
`server` or `other`:
- `daily_quota`: a 429 whose `errorDetails` has a `QuotaFailure` violation with
  a `quotaId` containing `PerDay`. The message text ("You exceeded your current
  quota") is not enough, because Gemini sends it for per-minute limits too. This
  is a heuristic, because the docs do not document per-day identifiers. The
  spike logs real `errorDetails` so we can confirm it.
- A storm counts as daily too: three 429s in a row after their retry waits.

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
by the project owner's uid, lets the demo maps finish in seconds for judges
without spending the shared quota. It is high-value, not must-ship.

**Demo maps.** Two or three small public repos (Apache/MIT/BSD-licensed, at most
about 60 explained files each), so a live Studio run stays within a day's free
quota. One is a tiny repo that judges can generate live.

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

**Location.** The viewer publishes a `ReaderLocation` whenever the reader moves:

```js
{ walkthrough: "<id>", repo: "owner/name", commit: "abc1234",
  view: "tour" | "file" | "module" | "folder" | "map",
  module: "src/api", tour: { kind: "module", title: "Tour of src/api", stop: 3, of: 9 },
  file: "src/api/routes.py", symbol: "handle_query",
  visible: { start: 120, end: 168 } }   // from the code panel's scroll position
```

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
| Scope **repo** | `PREFER_IN_CLOUD` | "Cloud: answering about the whole repo needs more context than the on-device model holds" | Needs the overview, every module summary and retrieved file notes. |
| Scope **repo**, offline | SDK falls back to device | "On this device: you're offline, so this answer uses only the walkthrough's summaries and may be incomplete" | Offline reading is a promise. Answer from what's saved, and say so. |
| Private mode on (reader's toggle) | `ONLY_ON_DEVICE` | "On this device: private mode" | The reader chose privacy. Repo questions are answered from summaries or refused, and nothing goes to the cloud. |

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

Scope **repo** replaces STOP NOTE and CODE with OVERVIEW, the MODULES list (one
plain line each), and up to 6 FILE NOTES picked by keyword overlap with the
question, within the cloud budget.

**Answer shape** (structured output, both paths):
`{answer: string, citations: [{file, start, end}], show: {kind, target} | null}`.

**Citations are grounded by code.** The port of `check.ref_problem` and
`find_symbol` in `web/src/ai/grounding.js` checks three things: the file is in
the walkthrough, the range is valid and within the file's `lines`, and, for
on-device answers, the file was in the prompt. Only citations that pass become
links (to the code panel and to GitHub at `commit`). The others show as plain
text with an amber "unverified" mark.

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
  value: string, notes_version, model   // written only for demo maps of public repos, never for anything else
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
- App Check debug tokens are never committed and never shipped. Use
  `self.FIREBASE_APPCHECK_DEBUG_TOKEN = true` on `localhost` only, which keeps the
  token in that browser's storage. Production uses reCAPTCHA Enterprise.

### Remote Config parameters

| Key | Default | Meaning |
|---|---|---|
| `studio_model` | `gemini-3.5-flash-lite` | cloud model for generation |
| `chat_cloud_model` | `gemini-3.5-flash-lite` | cloud model for chat |
| `routing` | `{"here":"prefer_on_device","repo":"prefer_in_cloud"}` | inference mode per scope |
| `device_max_input_chars` | `12000` | prompt budget for Nano (about 3k tokens, leaving room for the answer) |
| `studio_rpm`, `studio_concurrency` | `10`, `2` | Studio gate |

`minimumFetchIntervalMillis` is 0 in development and 3,600,000 in production.
With no network, the last activated values or the defaults apply.

### Scope ladder

**Must ship** (in this order):
1. Firebase project wiring: Vite app, `firebase/ai` with `GoogleAIBackend`, App
   Check (reCAPTCHA Enterprise; debug token locally), Hosting deploy.
2. `--export-map` and 2–3 demo maps.
3. Studio: load map, generate files → folders → modules → module tours (with
   checks) → assemble, all through Firebase AI Logic. Rings, log with source
   labels, limiter, retries, content-hash cache, quota pause.
4. Publish to Firestore (public links), with rules.
5. Viewer from `/w/<id>`.
6. Hybrid chat with location, scope, routing, badges and grounded citations.
7. 2–3 demo walkthroughs generated through the Studio and published.
8. README (value proposition, setup), Apache-2.0 `LICENSE`, public GitHub
   repo, demo video (3 minutes or less), Devpost text on how AI Logic is used.

**High value:**
- Creator notes and stop editing.
- Offline reading: IndexedDB copy plus service worker.
- Routing reasons on hover.
- Cross-module flows (tracers with cloud function calling).
- Shared Firestore cache.
- Private mode in the chat.

**Stretch:**
- Private links with an allowlist (Auth plus rules).
- Remote Config routing.
- "Show me": the answer's `show` field, validated against the map, moves the
  map camera.
- App Check replay protection.

### Judging criteria → what we build → what the demo shows

| Criterion | What we build | What the demo shows |
|---|---|---|
| Technological implementation, hybrid inference | Every AI call goes through `firebase/ai`. The Studio is cloud-only by design. The chat routes per question with `PREFER_ON_DEVICE` / `PREFER_IN_CLOUD`, plus our own fallback after on-device errors. Structured output works on both paths (`responseConstraint` and `responseSchema`). App Check is on every call, rules are tested, and Remote Config holds the policy. | The log labels every Studio call "cloud". In the chat, a stop question gets an **On-device** badge and a repo question a **Cloud** badge, each with its reason on hover. Wi-Fi off: the tour and the on-device chat keep working. |
| Design: a complete product | Two finished surfaces, Studio and Viewer, in the Phase 1b dark design system. Live rings, editing, publish and share links, an offline copy. AA contrast, keyboard and phone layouts. | The full loop in under 3 minutes: pick a map, watch it generate, reorder a stop, add a note, publish, open the link as a reader. |
| Potential impact | For maintainers onboarding contributors, and teams onboarding new hires: a tour written once, read many times. Readers' questions stay on their own machine. | A newcomer follows the tour, reads the maintainer's note, and asks "what does this function return on error?" on-device, offline. |
| Quality of the idea | An ordered tour instead of a wiki. Verification the reader can see (amber "not verified" stops, grounded citation links). Notes from a person who knows the code. A chat that knows the exact lines on screen. On-device for privacy and offline use, not as a gimmick. | An amber stop, an unverified citation shown as plain text, and a creator note beside AI text. We stay complementary to Code Wiki and DeepWiki, which are wikis with chat. |

**Positioning line (for README and Devpost):** Google Code Wiki and DeepWiki
answer "what is in this repo?" as a wiki. Repo Walkthrough is the guided first
day: an ordered tour a maintainer curates, with checks you can see, and a
helper that answers on your own device about the lines in front of you. Use
them together.

### Schedule to the deadline

| Day | Work |
|---|---|
| Wed Nov 25 | Contract, setup guide and spike (this step). The person creates the Firebase project and runs the spike. |
| Thu Nov 26 | firebase-builder: Vite app, init, App Check, Hosting. scanner-builder: `--export-map`, demo maps. studio-builder: limiter, quota, cache, grounding, prompts. |
| Fri Nov 27 | Studio pipeline end to end on one demo map, then publish. viewer-builder: Firestore loading. |
| Sat Nov 28 | chat-builder: chat, routing, badges. Offline copy. Notes and editing. Generate demo walkthroughs. |
| Sun Nov 29 | Rules tests, polish, README, LICENSE, Devpost text, record the video. |
| Mon Nov 30 | Buffer. Submit by noon EST. |

### Open questions for the person

- The demo repos to pre-scan (small, permissively licensed, ideally ones a
  judge recognises).
- The Firebase project ID and region for Firestore.
- Whether to publish this repo to a new public GitHub repository (needed for
  submission). Today it has no remote.
