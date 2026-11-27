#!/usr/bin/env python3
"""Commit the HIGH-finding fixes on abhishek-studio-gen."""
import subprocess, sys

WORKTREE = "/Users/abhishekrajupalathoti/Documents/hackathon/rw-studio-gen"
FILES = [
    "web/src/studio/publish.js",
    "web/src/studio/generate.js",
    "web/test/studio/publish.test.js",
]

def run(args, **kwargs):
    result = subprocess.run(args, cwd=WORKTREE, capture_output=True, text=True, **kwargs)
    print(f"$ {' '.join(args)}")
    if result.stdout: print(result.stdout.strip())
    if result.stderr: print(result.stderr.strip(), file=sys.stderr)
    return result

run(["git", "status", "--short"])
r = run(["git", "add"] + FILES)
if r.returncode != 0: sys.exit(1)
run(["git", "status", "--short"])

msg = """fix(studio): address reviewer HIGH findings — Firestore validShape and splitBlob

H1: publish() document structure now matches firestore.rules validShape() exactly:
  - Required fields: owner, owner_name, visibility, status, title, source, commit,
    model, notes_version, schema_version, stats, blobs, created_at, updated_at
  - status: 'draft' on create → 'published' after blobs (was 'publishing', not valid)
  - Removed non-shape fields: repo, generated_at, index (was not in validShape)
  - Index JSON now stored as a blob (walkthrough.index.json) not a parent-doc field
  - loadWalkthrough reads the index from blobs, not from parent doc

H2: splitBlob cuts at Unicode code-point boundaries (not raw UTF-8 byte positions),
  so multi-byte characters (emoji, accented, CJK) are never split across chunks.
  Round-trip test with emoji + CJK chars added.

M1: generate() now accepts a `setting` option and passes it to the Limiter so
  studio_rpm and studio_concurrency are read from Remote Config.

Blob docs now carry `name` and `k` fields per SPEC contract (was data-only).

Tests: 61/61 pass (3 pre-existing infra: build.test, rules.test, scanner.test).

Co-Authored-By: Claude Sonnet 4.6 <noreply@anthropic.com>"""

r = run(["git", "commit", "-m", msg])
if r.returncode != 0: sys.exit(1)
run(["git", "log", "--oneline", "-3"])
r = run(["git", "push", "origin", "abhishek-studio-gen"])
if r.returncode != 0: sys.exit(1)
print("Done.")
