# Repo Walkthrough

A guided tour of any codebase for someone opening it for the first time:
folders, module map, data-flow tours and file notes, every claim linked to
the code that shows it. Rebuilt on every merge to `main`.

Phase 1 is the walkthrough. See `SPEC.md` for what it contains and `AGENTS.md`
for how coding agents work on it.

## Quick start

```bash
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp example.env .env                                  # add GOOGLE_API_KEY
python -m walkthrough.scan path/to/repo              # free: the code map only
python -m walkthrough.cli path/to/repo               # full walkthrough.json
```

## Building it with agents in VS Code

`.claude/agents/` defines the Phase 2 subagents for Claude Code:
`scanner-builder`, `extension-builder`, `firebase-builder`, `studio-builder`,
`viewer-builder`, `chat-builder` and `reviewer` (see AGENTS.md section 0). Open this folder in VS Code
with Claude Code and ask for a piece of work by agent, for example:

> Use the viewer-builder to build viewer/index.html from SPEC.md, with a
> sample-walkthrough.json to develop against. Then have the reviewer check it.

GitHub Copilot's agent mode and other tools read `AGENTS.md` directly.
