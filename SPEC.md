# Repo Walkthrough — Phase 1 spec

Phase 1 is the walkthrough only. The PR blast radius is phase 2 and is out of scope.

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

## Out of scope for phase 1

PR blast radius, the "ask about this stop" chat, goal-based tours on request,
hosted private walkthroughs, languages beyond Python and JS/TS import parsing,
private repos in the live app, more than one job at a time, caching tours.
