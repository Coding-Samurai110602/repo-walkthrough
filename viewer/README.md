The viewer: `index.html` (inline CSS and JS, no build step) renders `walkthrough.json`
from its own folder, or `?data=<name>.json` (a same-folder file name only).

- 3D module map: `3d-force-graph@1.80.2` from jsDelivr, pinned with Subresource Integrity,
  loaded only when the map or a tour is opened.
- Falls back to the 2D SVG map when WebGL is missing, `prefers-reduced-motion: reduce`
  is set, the screen is 760px wide or less, or the library fails to load or throws.
- Code is fetched from raw.githubusercontent.com at the walkthrough's `commit`, never a branch.

Local preview: `python3 -m http.server -d viewer` and open `/?data=sample-walkthrough.json`.
