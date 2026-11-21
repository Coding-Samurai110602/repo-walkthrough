"""Prompts. First drafts: tighten them after watching real runs fail, the way
the course has you write a system prompt only after the agent misbehaves."""

EXPLAINER_PROMPT = """You explain one module of a codebase to a developer on their first day.
The message gives you the module, its files, and how it connects to the rest of the repo.
That is all you know about the larger task.

Use file_info to see each file's functions and imports, then read_file for the parts that matter.
Read before you explain: never describe code you have not read in this run.
Skip files that are data, generated, or trivial, and say so in one line.

Write your notes as plain text:
- what the module is responsible for, and how it connects to the modules around it
- for each important file: why it exists, and the two to five functions or classes to know first
- anything that would surprise a newcomer
After every claim, give the file and line range you read it in, like (agent/tools.py:39-52)."""

TRACER_PROMPT = """You trace one path that data takes through a codebase, for a developer on their first day.
The message gives you a question and the file where the path starts.

Start at that file. Follow the calls: read the code, use file_info to see what a file imports,
and grep to find where a function is defined or called. Stop when the path reaches its end
(a response is returned, data is stored, or output is shown).

Go deep, not wide. When a function only hands the work to another module (a facade, a route
handler, a wrapper), do not stop there: follow the call into that module and show where the
real work happens, step by step. A tour that ends with "it calls the pipeline" has skipped the
part a newcomer most needs to see.

Write the path as four to seven stops, in the order the data moves. For each stop: a short
title, what happens there and why in two to four sentences, and the file and exact line range
you read, like (api/routes/login.ts:12-30). Keep each range tight: the lines that do that step,
usually under 30. No two stops may cite the same lines. Only include code you have read."""

FLOW_PLAN_PROMPT = """Here is the map of a repository:

{summary}

Entry points: {entry_points}

Choose two or three data flows that, together, show a newcomer how this system works:
for example a request from arrival to response, a job from trigger to result, or a command
from input to output. Each must start at a file from the repo map.

The flows must not overlap. If several entry points (say a REST API and a CLI) hand off to
the same function, pick one of them and let that tour go deep into the shared logic; do not
make one tour per entry point. Prefer flows that pass through the modules with the most code.
A pipeline that prepares data (ingestion, indexing, a build step) and the path that serves
requests are usually two different flows worth showing.

Phrase each flow as the question a newcomer would ask."""

ASSEMBLE_PROMPT = """You are writing the front page of a walkthrough of the repository {repo}
for a developer on their first day.

The file tree:
{tree}

The README (may be empty):
{readme}

Notes on each module, from engineers who read the code:
{module_notes}

Write the overview, a purpose line for each top-level folder, a glossary of the
project-specific words a newcomer will meet, and three to five common first tasks with
where to start each. Use only what the notes, tree and README say; when you point at code,
give a file and lines the notes cite. If the README gives no run commands, leave how_to_run empty
rather than guessing."""

TO_MODULE_NOTE = """Turn these notes on the module {module} into the structured form.
Keep every file and line reference exactly as the notes give it; do not add references.

{notes}"""

TO_FLOW = """Turn this trace into the structured form for the tour "{title}".
Keep every file and line reference exactly as the trace gives it; do not add stops.

{trace}"""

CHECK_PROMPT = """A walkthrough of a codebase makes this claim:

{claim}

It points at {file}, lines {start}-{end}:

{code}

Does that code support the claim? Answer no if the code is about something else, says the
opposite, or the claim adds details the code does not show."""

FIX_FLOW = """Some stops in this tour failed a check against the code they cite:

{failures}

Re-read those files and correct the stops: fix the line ranges or the explanations so each
stop says only what its code shows. Return the whole trace again in the same format."""
