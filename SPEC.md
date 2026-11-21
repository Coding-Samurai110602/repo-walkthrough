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

Match the tour mockup: pale paper background, slate text, one blue for the tour
route, Instrument Sans with JetBrains Mono for code. It must work at phone width.

## Done means

- `python -m walkthrough.cli <repo> --scan-only` works on three different repos
  (one Python, one JS/TS, one mixed) with no model calls.
- A full run on a small public repo produces a `walkthrough.json` that validates
  against `schema.Walkthrough`, with at least two tours and no unsupported stops.
- The viewer renders that file, and every reference link opens the right lines.
- The workflow publishes it to GitHub Pages from a merge to `main`.

## Out of scope for phase 1

PR blast radius, the "ask about this stop" chat, goal-based tours on request,
hosted private walkthroughs, languages beyond Python and JS/TS import parsing.
