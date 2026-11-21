The viewer: `index.html` (inline CSS and JS, no build step) renders `walkthrough.json`
from its own folder, or `?data=<name>.json` (a same-folder file name only).

- Reads walkthrough data v1 (no `schema_version`) and v2 (`schema_version: 2`, SPEC.md "Walkthrough data v2").
- v2 parts load lazily, one per module, when that module is opened. Only names listed in the index's
  `parts` that match `<stem>.part-NNN.json` are fetched (`<stem>` = the index file name without `.json`).
  Under the app the index is `<job_id>.json` but lists `walkthrough.part-NNN.json`; that form is read as
  `<job_id>.part-NNN.json`, the name the app serves.
- Hash routes: `#map`, `#map/<module>`, `#map/<module>/<folder path>`, `#file/<path>`, `#file/<path>/<symbol>`,
  `#module/<id>`, `#tour/flow/<i>/<k>`, `#tour/module/<id>/<k>`, plus the section names. v1 tours stay `#tour/<i>/<k>`.
- Map: `3d-force-graph@1.80.2` from jsDelivr, pinned with Subresource Integrity, loaded only when a map or a tour
  is opened. Flat is the default view. A level shows at most 150 nodes; above that it uses the 2D boxes and the list.
- Falls back to the 2D SVG map when WebGL is missing, `prefers-reduced-motion: reduce` is set, the screen is 760px
  wide or less, or the library fails to load or throws.
- Code is fetched from raw.githubusercontent.com at the walkthrough's `commit`, never a branch.

Local preview: `python3 -m http.server -d viewer`, then open `/?data=sample-walkthrough.json` (v1)
or `/?data=sample-v2.json` (v2, from a sample run with placeholder text).
