#!/usr/bin/env python3
"""Show specific differences for each failing tier-4 fixture."""
import subprocess, sys, os

T4_WEB = "/Users/abhishekrajupalathoti/Documents/hackathon/rw-scanner-t4/web"
env = {**os.environ, "SCANNER_REQUIRE_ZIPS": "1"}

r = subprocess.run(
    ["node", "--test", "test/scanner.test.js"],
    cwd=T4_WEB,
    capture_output=True, text=True, env=env
)
out = (r.stdout or "") + (r.stderr or "")
lines = out.split('\n')

# Find failures and extract first few diff lines
i = 0
while i < len(lines):
    line = lines[i]
    if '✖ tier 4:' in line:
        print(f"\n{'='*60}")
        print(line.strip())
        # Look for the AssertionError
        for j in range(i, min(i+30, len(lines))):
            l = lines[j]
            if 'AssertionError' in l:
                print(l.strip()[:300])
                # Print next few lines of actual differences
                for k in range(j+1, min(j+15, len(lines))):
                    lk = lines[k].strip()
                    if lk.startswith('files[') or lk.startswith("'files["):
                        print('  ' + lk[:250])
                    elif lk.startswith('at ') or lk.startswith('code:'):
                        break
                break
    i += 1

print(f"\nexit: {r.returncode}")
