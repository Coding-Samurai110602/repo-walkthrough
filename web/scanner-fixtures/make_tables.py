"""Generate web/src/scanner/tables.js from the Python scanner, so both scanners share one set of
tables (languages, names, shebangs, kinds, skip dirs, secret patterns, lock names, limits).

    .venv/bin/python web/scanner-fixtures/make_tables.py

Run it from the repo root after any change to those tables in walkthrough/scan.py or
walkthrough/langs/__init__.py, then rebuild the fixtures (make_fixtures.py)."""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from walkthrough import scan as S  # noqa: E402
from walkthrough.langs import CONFIG, DATA, DOC, LANGUAGES, NAMED, SHEBANGS, TEMPLATE_SUFFIXES  # noqa: E402

OUT = ROOT / "web" / "src" / "scanner" / "tables.js"


def j(x):
    return json.dumps(x, ensure_ascii=False, sort_keys=isinstance(x, dict))


def main():
    rows = [("LANGUAGES", LANGUAGES), ("NAMED", NAMED), ("SHEBANGS", SHEBANGS),
            ("DOC", sorted(DOC)), ("CONFIG", sorted(CONFIG)), ("DATA", sorted(DATA)),
            ("TEMPLATE_SUFFIXES", list(TEMPLATE_SUFFIXES)),
            ("SKIP_DIRS", sorted(S.SKIP_DIRS)), ("SECRET_PATTERNS", S.SECRET_PATTERNS),
            ("SECRET_ALLOW", sorted(S.SECRET_ALLOW)), ("SCRIPT_DIRS", sorted(S.SCRIPT_DIRS)),
            ("ENTRY_NAMES", sorted(S.ENTRY_NAMES)), ("GENERATED_MARKERS", list(S.GENERATED_MARKERS)),
            ("LOCK_NAMES", sorted(S.LOCK_NAMES)), ("LOCK_PATTERNS", list(S.LOCK_PATTERNS))]
    lines = ["// GENERATED from the Python scanner (walkthrough/langs/__init__.py, walkthrough/scan.py) by",
             "// web/scanner-fixtures/make_tables.py. Do not edit by hand: regenerate, so both scanners keep",
             "// the same tables. SECRET_PATTERNS may only grow (AGENTS.md)."]
    lines += [f"export const {name} = Object.freeze({j(val)});" for name, val in rows]
    lines += [f"export const {n} = {getattr(S, n)};" for n in
              ["VERSION", "MAX_READ_BYTES", "BINARY_SNIFF_BYTES", "MAX_EXPLAIN_LINES", "MAX_FILES_EXPLAINED",
               "MINIFIED_AVG_LINE", "MINIFIED_MIN_BYTES", "GENERATED_HEAD_LINES"]]
    OUT.write_text("\n".join(lines) + "\n")
    print(f"wrote {OUT}")


if __name__ == "__main__":
    main()
