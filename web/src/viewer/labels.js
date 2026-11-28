// Display-only names and orderings for the viewer. Pure functions (no DOM, no state), so they are
// unit-tested in node. The data keeps its own ids: "(root)" stays "(root)" in links, parts and the chat.

export const ROOT_MODULE = "(root)";
export const ROOT_LABEL = "Top level";

/** A module id as a reader sees it: "(root)" becomes "Top level"; every other id is its folder path. */
export const moduleLabel = m => (m === ROOT_MODULE ? ROOT_LABEL : m);

/** A module tour's title. generate() writes "Tour of <module>"; for (root) that reads "Tour of (root)". */
export function tourTitle(title, m) {
  if (m === ROOT_MODULE && (!title || title === `Tour of ${ROOT_MODULE}`)) return "Tour of the top level";
  return title || `Tour of ${moduleLabel(m)}`;
}

/** The model name without the API's "models/" prefix ("models/gemini-2.5-flash" -> "gemini-2.5-flash"). */
export const modelName = s => (s || "").replace(/^models\//, "");

/**
 * The "Where to start" cards, in order: flows first, then module tours of modules with code, largest
 * first. Modules with no code (code_lines 0, such as .github or site) come last, and only when there
 * is no other tour to show.
 * @param {{index:number,title:string,summary:string,stops:any[]}[]} flows
 * @param {{module:string,tour_stops:number,code_lines:number,file_count:number,plain:string}[]} modules
 * @returns {{kind:"flow"|"module", flow?:object, module?:object}[]}
 */
export function starterItems(flows, modules, max = 6) {
  const toured = modules.filter(m => m.tour_stops);
  const bySize = (a, b) => (b.code_lines || 0) - (a.code_lines || 0);
  const withCode = toured.filter(m => (m.code_lines || 0) > 0).sort(bySize);
  const noCode = toured.filter(m => !((m.code_lines || 0) > 0));
  const items = [...flows.map(f => ({ kind: "flow", flow: f })), ...withCode.map(m => ({ kind: "module", module: m }))];
  if (!items.length) items.push(...noCode.map(m => ({ kind: "module", module: m })));
  return items.slice(0, max);
}
