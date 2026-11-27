// Creator notes (SPEC.md "Viewer (reader)"): shown as "Note from <name>", visually apart from the
// model's text, and never marked verified: they are not sent through the grounding check.
// Text goes in with textContent only.
import { h } from "./dom.js";

function fmtDate(iso) {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

/** @param {{text: string, author: string, at: string}|null} note */
export function creatorNote(note) {
  if (!note) return null;
  const when = note.at ? fmtDate(note.at) : "";
  return h("aside", { class: "creator-note", role: "note", "aria-label": "Note from " + note.author },
    h("p", { class: "cn-head" },
      h("span", { class: "cn-mark", "aria-hidden": "true", text: "✎" }),
      "Note from ", h("span", { class: "cn-name", text: note.author }),
      when ? [" · ", h("time", { datetime: note.at, text: when })] : null),
    h("p", { class: "cn-text", text: note.text }),
    h("p", { class: "cn-foot", text: "Written by the walkthrough's creator. Not checked against the code." }));
}
