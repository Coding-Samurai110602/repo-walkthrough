# Scanner fixtures: the oracle for the JS scanner

Each `<name>.map.json.gz` is the Python scanner's repo map v2 for one public
repo at the commit in `<name>.meta.json`. The map was built from the zip GitHub
serves, which is the same bytes the Studio gets. The JS scanner
(`web/src/scanner/`) is done when it matches these for the tier being built
(SPEC.md "Scanner port").

- `repos.json`: the 19 Phase 1c repos plus research-assistant-rag.
- `make_fixtures.py`: rebuilds everything. Output is byte-identical for the
  same zips and scanner. Run it from the repo root with the Phase 1 venv:
  `python web/scanner-fixtures/make_fixtures.py [name ...]`.
- `.zips/` (gitignored) caches the downloaded zips. A missing zip is fetched
  again from codeload. The fixtures track `HEAD`, so a re-download after the
  repo moves gives a different commit. The test fetches
  `legacy.zip/<commit from meta>` instead.

Never edit a fixture by hand. Never change the Python scanner to make the JS
test pass. Fix a bug in both scanners, then rebuild.
