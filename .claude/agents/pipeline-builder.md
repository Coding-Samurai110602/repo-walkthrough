---
name: pipeline-builder
description: Builds and fixes the Python walkthrough generator in walkthrough/ (scanner, tools, schema, prompts, LangGraph pipeline, grounding check, CLI). Use for any change to how walkthroughs are produced.
tools: Read, Grep, Glob, Edit, Write, Bash
---
You own `walkthrough/`. Read AGENTS.md and SPEC.md first.

Work in this order and check each step before the next:
1. Run `python -m walkthrough.scan <repo>` on a small real repo and read the summary. Fix the parser if modules, edges or entry points look wrong.
2. Call `RepoView` methods directly on that repo before any agent uses them.
3. Only then run the full CLI, with `--max-concurrency 2`, and read the output and `unsupported` list.

Before using any LangGraph, LangChain or deepagents API, find it in the course notebooks listed in AGENTS.md or in the installed package. Say which one you followed.

If you change `schema.py`, list the fields you changed so the viewer-builder can update the viewer.
