// The "Full file tree" drawn like tree(1) (Issue 58): ├── └── │ connectors from the scanner's tree
// text (scan.js treeText: two spaces per level, folders end in "/", maybe a last "... N more entries"
// line). Pure: rows only; views.js turns them into text nodes (no innerHTML).

/**
 * @param {string} text  map.tree / index.tree
 * @returns {{guide: string, name: string, dir: boolean, more: boolean}[]}
 *   guide: the connector text before the name ("│   ├── "); more: the "... N more entries" line
 */
export const MAX_TREE_ROWS = 2000;

export function treeRows(text) {
  let lines = String(text || "").split("\n").filter(l => l.trim() !== "");
  if (lines.length > MAX_TREE_ROWS + 1) {   // the scanner cuts at 300; only hand-made data is longer
    const cut = lines.length - MAX_TREE_ROWS;
    lines = [...lines.slice(0, MAX_TREE_ROWS), `... ${cut} more entries`];
  }
  // depth from the indent, never more than one level below the previous line
  const items = [];
  let prev = -1;
  for (const line of lines) {
    let sp = 0;
    while (sp < line.length && line[sp] === " ") sp++;
    const name = line.slice(sp).trimEnd();
    if (/^\.\.\. \d+ more entries$/.test(name)) { items.push({ depth: 0, name, more: true }); prev = -1; continue; }
    const depth = Math.min(Math.floor(sp / 2), prev + 1);
    items.push({ depth, name, more: false });
    prev = depth;
  }
  // last[i]: no later sibling at the same depth before the parent's level ends (one pass from the end)
  const last = new Array(items.length).fill(true);
  const seen = [];
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    // entries were cut after the ones above: every branch still open there continues (├──)
    if (it.more) { seen.length = 0; for (let d = 0; d <= 64; d++) seen[d] = true; continue; }
    last[i] = !seen[it.depth];
    seen[it.depth] = true;
    seen.length = it.depth + 1;
  }
  const rows = [], open = [];   // open[d]: the ancestor at depth d still has siblings below
  items.forEach((it, i) => {
    if (it.more) { rows.push({ guide: "", name: it.name, dir: false, more: true }); return; }
    let guide = "";
    for (let d = 0; d < it.depth; d++) guide += open[d] ? "│   " : "    ";
    guide += last[i] ? "└── " : "├── ";
    open[it.depth] = !last[i];
    open.length = it.depth + 1;
    const dir = it.name.endsWith("/");
    rows.push({ guide, name: it.name, dir, more: false });
  });
  return rows;
}
