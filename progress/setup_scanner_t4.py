#!/usr/bin/env python3
"""Link the .zips from the main repo to rw-scanner-t4, then run scanner tests."""
import subprocess, sys, os, os.path

MAIN_WEB = "/Users/abhishekrajupalathoti/Documents/hackathon/repo-walkthrough/web"
T4_WEB = "/Users/abhishekrajupalathoti/Documents/hackathon/rw-scanner-t4/web"
env = {**os.environ, "SCANNER_REQUIRE_ZIPS": "1"}

def run(args, cwd=None, **kwargs):
    result = subprocess.run(args, cwd=cwd or T4_WEB, capture_output=True, text=True, env=env, **kwargs)
    print(f"$ {' '.join(str(a) for a in args)}")
    if result.stdout: print(result.stdout[:2000])
    if result.stderr: print(result.stderr[:2000], file=sys.stderr)
    return result

# Check if main repo has .zips
main_zips = os.path.join(MAIN_WEB, ".zips")
t4_zips = os.path.join(T4_WEB, ".zips")

if os.path.exists(main_zips):
    print(f"Main repo .zips: {len(os.listdir(main_zips))} files")
    if not os.path.exists(t4_zips):
        # Create a symlink
        os.symlink(main_zips, t4_zips)
        print(f"Symlinked {main_zips} -> {t4_zips}")
    else:
        print(f"t4 .zips already exists: {len(os.listdir(t4_zips))} files")
else:
    print("Main repo .zips not found, fetching...", file=sys.stderr)
    r = run(["npm", "run", "fixtures:zips"])
    if r.returncode != 0:
        print("ERROR: failed to fetch fixture zips", file=sys.stderr)
        sys.exit(1)

# Run the scanner test
r = run(["node", "--test", "test/scanner.test.js"])
out = (r.stdout or "") + (r.stderr or "")
lines = out.split('\n')
# Print last 60 lines
print('\n'.join(lines[-60:]))
print(f"\nexit: {r.returncode}")
sys.exit(r.returncode)
