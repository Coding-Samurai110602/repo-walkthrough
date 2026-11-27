#!/usr/bin/env python3
"""Show all tier-4 test failures."""
import subprocess, sys, os, os.path

T4_WEB = "/Users/abhishekrajupalathoti/Documents/hackathon/rw-scanner-t4/web"
env = {**os.environ, "SCANNER_REQUIRE_ZIPS": "1"}

r = subprocess.run(
    ["node", "--test", "test/scanner.test.js"],
    cwd=T4_WEB,
    capture_output=True, text=True, env=env
)
out = (r.stdout or "") + (r.stderr or "")
# Extract lines with ✖ and immediately following lines for context
lines = out.split('\n')
# Find all failing tests
in_failure = False
failure_lines = []
for i, line in enumerate(lines):
    if '✖ tier 4:' in line:
        # Extract just the first assertion error (not the full stack)
        # Grab 3 lines of context
        ctx = []
        for j in range(i, min(i+15, len(lines))):
            l = lines[j]
            if l.startswith('  AssertionError') or l.startswith('    files['):
                ctx.append(l[:200])
            if l.startswith('      at ') and ctx:
                break
        failure_lines.append(line.strip())
        if ctx:
            failure_lines.append('  ' + ctx[0][:300] if ctx else '')
print('\n'.join(failure_lines))
print(f"\nexit: {r.returncode}")
