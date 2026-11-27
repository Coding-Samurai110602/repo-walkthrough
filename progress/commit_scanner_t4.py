import subprocess, sys
WORKTREE = "/Users/abhishekrajupalathoti/Documents/hackathon/rw-scanner-t4"
files = ["web/src/scanner/imports.js","web/src/scanner/symbols.js","web/src/scanner/resolve.js","web/src/scanner/scan.js","web/src/scanner/patheval.js","web/src/scanner/resolve-path.js","web/src/scanner/python.js","web/test/scanner-compare.js","web/test/scanner.test.js","SPEC.md"]
r = subprocess.run(["git", "add"] + files, cwd=WORKTREE, capture_output=True, text=True)
print(r.stdout, r.stderr)
msg = "feat(scanner): tier 4 fixes — Kotlin/SQL, PathEval nested calls, ast.walk order\n\nCo-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
r = subprocess.run(["git", "commit", "-m", msg], cwd=WORKTREE, capture_output=True, text=True)
print(r.stdout, r.stderr)
r = subprocess.run(["git", "push", "-u", "origin", "abhishek-scanner-t4"], cwd=WORKTREE, capture_output=True, text=True)
print(r.stdout, r.stderr)
