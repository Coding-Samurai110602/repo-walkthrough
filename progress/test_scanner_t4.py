#!/usr/bin/env python3
"""Run scanner tier-4 tests in the rw-scanner-t4 worktree."""
import subprocess, sys, os

WORKTREE = "/Users/abhishekrajupalathoti/Documents/hackathon/rw-scanner-t4"
env = {**os.environ, "SCANNER_REQUIRE_ZIPS": "1"}

def run(args, cwd_suffix="/web", **kwargs):
    cwd = WORKTREE + cwd_suffix
    result = subprocess.run(args, cwd=cwd, capture_output=True, text=True, env=env, **kwargs)
    print(f"$ {' '.join(str(a) for a in args)}")
    if result.stdout: print(result.stdout[:3000])
    if result.stderr: print(result.stderr[:3000], file=sys.stderr)
    return result

# Install deps if needed
import os.path
if not os.path.exists(WORKTREE + "/web/node_modules"):
    print("Installing dependencies...")
    r = run(["npm", "ci"])
    if r.returncode != 0:
        print("ERROR: npm ci failed", file=sys.stderr)
        sys.exit(1)

# Check syntax on all changed scanner files
files = [
    "src/scanner/symbols.js",
    "src/scanner/imports.js",
    "src/scanner/resolve.js",
    "src/scanner/scan.js",
    "src/scanner/python.js",
]
for f in ["src/scanner/patheval.js", "src/scanner/resolve-path.js"]:
    if os.path.exists(WORKTREE + "/web/" + f):
        files.append(f)

r = run(["node", "--check"] + files)
if r.returncode != 0:
    print("SYNTAX ERROR in scanner files", file=sys.stderr)
    sys.exit(1)
print("syntax OK")

# Run the full test suite
r = run(["npm", "test"])
print(f"\nTest exit code: {r.returncode}")
sys.exit(r.returncode)
