"""Prompts. First drafts: tighten them after watching real runs fail, the way the course has you
write a system prompt only after the agent misbehaves (AGENTS.md section 4).

Every prompt asks for the same thing: plain language a newcomer can follow (what it is for, why
it exists, how it works; an everyday comparison only where it genuinely helps; jargon explained
or avoided), a separate short technical note, no padding, and nothing the code does not show.

Bump NOTES_VERSION whenever any prompt here changes: it is part of every file's cache key
(SPEC "Caching"), so cached notes written with old prompts are rebuilt.
"""

NOTES_VERSION = "v2.1"

# Shared style rules, appended to every writing prompt so they stay in one place to tune.
STYLE = """How to write:
- Plain words for someone on their first day: what it is for, why it exists, how it works.
- Explain any jargon you cannot avoid. Use an everyday comparison only when it genuinely helps.
- Keep the technical note short and separate.
- No padding, no praise, no guesses. Say only what the text in front of you shows."""

# ---------------------------------------------------------------- files
FILE_PROMPT = """Explain one file of the repository {repo} to a developer on their first day.

File: {path} ({language}, {lines} lines), in module {module}
Repo files it imports: {imports}
Repo files that import it: {imported_by}
Outside imports: {outside}

Symbols the code map found in it (name, kind, lines):
{symbols}

The code, with line numbers:
{code}

Write the file's note. For symbols, name them exactly as the list gives them; the line numbers
are filled in from the list for you. Only for a symbol that is not in the list, give its first and
last line from the numbered code above.

""" + STYLE

CHUNK_PROMPT = """You are reading part {part} of a long file in the repository {repo}, for a developer on
their first day. Another step will combine the notes on all parts.

File: {path} ({language}, {lines} lines), in module {module}
This part: lines {start}-{end}

Symbols the code map found in this part (name, kind, lines):
{symbols}

The code, with line numbers:
{code}

Write notes on this part only. Name symbols exactly as the list gives them. Only for a symbol that
is not in the list, give its first and last line from the numbered code above.

""" + STYLE

MERGE_PROMPT = """Combine notes on the parts of one long file into the file's note, for a developer on their
first day.

File: {path} ({language}, {lines} lines), in module {module}
Repo files it imports: {imports}
Repo files that import it: {imported_by}

Notes on each part, in order:
{chunks}

Use only what these notes say.

""" + STYLE

SUMMARY_PROMPT = """Summarise one non-code file of the repository {repo} for a developer on their first day:
what it is for, and what a newcomer needs to know about it.

File: {path} ({kind}, {lines} lines), in module {module}
{shown}

{text}

""" + STYLE

# ---------------------------------------------------------------- folders and modules
FOLDER_PROMPT = """Describe one folder of the repository {repo} for a developer on their first day,
from the notes on what it holds.

Folder: {path}
{children}

Say what the folder is for as a whole. Do not list every file.

""" + STYLE

MODULE_PROMPT = """Describe one module (a big part) of the repository {repo} for a developer on their first day,
from the notes on its folders and files and the import counts the code map measured.

Module: {module}
Entry points: {entry_files}
Files: {file_count}, code lines: {code_lines}
Uses (module, number of file imports): {uses}
Used by (module, number of file imports): {used_by}

Notes on what it holds:
{notes}

""" + STYLE

# ---------------------------------------------------------------- module tours
GUIDE_PROMPT = """Write a guided tour through the module {module} of the repository {repo}, for a developer on
their first day. The tour has one stop per file below, in this order; the order follows the code's
own imports, starting where the module is entered.

{stops}

For each stop, pick the one symbol from that file's list that best shows what the file does at
this point of the tour, by its exact name (or leave it empty for a file with no list). Its lines are
filled in from the list for you, and a checker will compare your explanation with that code, so say
only what that code does, as the notes describe it.

""" + STYLE

GUIDE_FIX_PROMPT = """Some stops of a tour through the module {module} failed a check against the code they point at.

{failures}

For each failed stop, write it again for the same file: pick the symbol whose code shows what you
say (by its exact name from the list, or empty for the file's first lines), and say only what that
code does. The code each stop pointed at is shown so you can see what it really does.

""" + STYLE

# ---------------------------------------------------------------- flows
FLOW_PLAN_PROMPT = """Here is the map of a repository:

{summary}

Entry points: {entry_points}

Every module will get its own tour of what is inside it. Your job is only the paths that cross
modules: a request from arrival to response, a job from trigger to result, a command from input
to output, data from ingestion to storage.

Propose one flow per genuinely distinct path that crosses modules, at most {max_flows}. Scale to the
entry points: a small tool may have one, a large service several. Never pad. If several entry
points (say a REST API and a CLI) hand off to the same function, that is one path: pick one entry
point for it. Each flow must start at a file from the repo map.

Phrase each flow as the question a newcomer would ask."""

TRACER_PROMPT = """You trace one path that data takes through a codebase, for a developer on their first day.
The message gives you a question and the file where the path starts.

Start at that file. Follow the calls: read the code, use file_info to see a file's symbols and what
it imports, and grep to find where a function is defined or called. Stop when the path reaches its
end (a response is returned, data is stored, or output is shown). Do not repeat a call you already
made; its result is above.

Go deep, not wide. When a function only hands the work to another module (a facade, a route
handler, a wrapper), follow the call into that module and show where the real work happens.

Write the path as four to seven stops, in the order the data moves. For each stop: a short title,
what happens there and why in two to four plain sentences, a one-sentence technical note, the
function or class it is in (by the name file_info lists), and the file and exact line range you
read, like (api/routes/login.ts:12-30). Only include code you have read in this task.

""" + STYLE

WRITEUP_PROMPT = """You have used all the steps allowed for this task. Write up the answer now from what you
already read below; do not ask for more tools. Only include code you read.

The task:
{task}

What you read so far:
{transcript}"""

TO_FLOW = """Turn this trace into the structured form for the tour "{title}".
Keep every file, symbol and line reference exactly as the trace gives it; do not add stops.

{trace}"""

FIX_FLOW = """Some stops in this tour failed a check against the code they cite:

{failures}

Re-read those files and correct the stops: fix the symbol, the line ranges or the explanations so
each stop says only what its code shows. Return the whole trace again in the same format."""

# ---------------------------------------------------------------- checker and assembler
CHECK_PROMPT = """A walkthrough of a codebase makes this claim:

{claim}

It points at {file}, lines {start}-{end}:

{code}

Does that code support the claim? Answer no if the code is about something else, says the
opposite, or the claim adds details the code does not show."""

ASSEMBLE_PROMPT = """You are writing the front page of a walkthrough of the repository {repo}
for a developer on their first day.

The file tree:
{tree}

The README (may be empty):
{readme}

Notes on each top-level folder:
{folders}

Notes on each module, with the files and symbols they mention:
{modules}

Write the overview, one purpose line for each top-level folder, a glossary of the
project-specific words a newcomer will meet, and three to five common first tasks with where to
start each. When you point at code, name a file and a symbol from the notes above. If the README
gives no run commands, leave how_to_run empty rather than guessing.

""" + STYLE
