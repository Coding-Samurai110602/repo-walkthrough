#!/usr/bin/env python3
"""Debug the scanner module not found error."""
import subprocess, sys, os

WORKTREE = "/Users/abhishekrajupalathoti/Documents/hackathon/rw-scanner-t4"
env = {**os.environ, "SCANNER_REQUIRE_ZIPS": "1"}

def run(args, capture=True, **kwargs):
    result = subprocess.run(args, cwd=WORKTREE + "/web", capture_output=capture, text=True, env=env, **kwargs)
    if capture:
        print(f"$ {' '.join(str(a) for a in args)}")
        if result.stdout: print(result.stdout)
        if result.stderr: print(result.stderr[:5000], file=sys.stderr)
    return result

# Run just scanner test with full output
r = run(["node", "--test", "test/scanner.test.js"], capture=True)
# Print first 200 lines of combined output
combined = (r.stdout or "") + (r.stderr or "")
lines = combined.split('\n')[:200]
print('\n'.join(lines))
print(f"\nexit code: {r.returncode}")
