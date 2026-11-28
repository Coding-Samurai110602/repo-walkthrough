// Studio editor (SPEC.md "Studio (creator)" step 6): reorder and remove tour stops (module tours and
// flows) by drag and by buttons (keyboard accessible), and creator notes on any stop, file or module.
// Model text goes in as text only (textContent / text nodes); nothing is parsed as HTML.
import {
  currentOrder, moveStop, removeStop, resetStops, setNote,
  currentFlowOrder, moveFlowStop, removeFlowStop, resetFlowStops,
  stopKey, flowStopKey, fileKey, moduleKey, NOTE_MAX_CHARS,
} from "./edits.js";

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k === "text") e.textContent = String(v);
    else if (k.startsWith("on") && typeof v === "function") e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of kids) if (c != null) e.append(typeof c === "string" ? document.createTextNode(c) : c);
  return e;
}

const str = (v) => (typeof v === "string" ? v : v == null ? "" : String(v));

let uid = 0;
function noteBox(label, value, onInput) {
  const id = `note-${++uid}`;
  const ta = el("textarea", { id, maxlength: NOTE_MAX_CHARS, placeholder: "Optional. Shown to readers as a note from you, beside the AI text." });
  ta.value = value || "";
  ta.addEventListener("input", () => onInput(ta.value));
  return el("div", { class: "note-box" }, el("label", { for: id, text: label }), ta);
}

/**
 * A tour's stop list with Up / Down / Remove, drag and drop, a note per stop, and "Restore generated
 * order". Shared by module tours and flows; `ops` says which tour.
 * @param {HTMLElement} body
 * @param {object[]} stops  as generated
 * @param {{order: Function, move: Function, remove: Function, reset: Function, noteKey: Function, name: string}} ops
 * @param {() => object} getEdits
 * @param {(fn: Function|null, focusSel?: string) => void} act  applies fn to the edits (if any), saves, redraws
 */
function stopsSection(body, stops, ops, getEdits, act) {
  const order = ops.order(getEdits());
  const list = el("ol", { class: "stops", "aria-label": `Tour stops of ${ops.name}` });
  order.forEach((orig, pos) => list.append(stopItem(orig, pos, order.length)));
  body.append(list);
  if (order.length !== stops.length || order.some((v, i) => v !== i)) {
    const removed = stops.length - order.length;
    body.append(el("p", { class: "row-flex" },
      el("span", { class: "hint", text: removed ? `${removed} stop${removed === 1 ? "" : "s"} removed.` : "Order changed." }),
      el("button", { type: "button", class: "small", text: "Restore generated order",
        onclick: () => act(e => ops.reset(e)) })));
  }

  function stopItem(orig, pos, n) {
    const s = stops[orig];
    const label = `stop ${pos + 1}, ${s.title}`;
    const li = el("li", { class: "stop", draggable: "true", "data-pos": pos });
    const ref = s.ref ? `${s.ref.file}:${s.ref.start_line}-${s.ref.end_line}` : "";
    const main = el("div", {},
      el("div", { class: "title", text: `${pos + 1}. ${s.title}` }),
      el("div", { class: "ref mono", text: ref }),
      el("p", { class: "expl", text: s.explanation || "" }),
      s.check === "failed" ? el("div", { class: "unverified", text: `Not verified: ${s.check_reason || "the check did not find support in the code"}` }) : null);
    const tools = el("div", { class: "tools" },
      el("button", { type: "button", class: "small", "data-act": `up-${orig}`, disabled: pos === 0,
        "aria-label": `Move ${label} up`, text: "Up",
        onclick: () => act(e => ops.move(e, pos, pos - 1), `[data-act="up-${orig}"]:not([disabled]), [data-act="down-${orig}"]`) }),
      el("button", { type: "button", class: "small", "data-act": `down-${orig}`, disabled: pos === n - 1,
        "aria-label": `Move ${label} down`, text: "Down",
        onclick: () => act(e => ops.move(e, pos, pos + 1), `[data-act="down-${orig}"]:not([disabled]), [data-act="up-${orig}"]`) }),
      el("button", { type: "button", class: "small", "aria-label": `Remove ${label}`, text: "Remove",
        onclick: () => act(e => ops.remove(e, pos), ".stops button, .row-flex button") }));
    li.append(el("span", { class: "grip", "aria-hidden": "true", text: "⋮⋮" }), main, tools,
      noteBox(`Your note on ${label}`, getEdits().notes[ops.noteKey(orig)],
        v => act.save(setNote(getEdits(), ops.noteKey(orig), v))));
    // Drag and drop (the buttons above do the same from the keyboard).
    li.addEventListener("dragstart", (ev) => {
      if (ev.target !== li) return;
      ev.dataTransfer.effectAllowed = "move";
      ev.dataTransfer.setData("text/plain", String(pos));
      li.classList.add("dragging");
    });
    li.addEventListener("dragend", () => li.classList.remove("dragging"));
    li.addEventListener("dragover", (ev) => { ev.preventDefault(); li.classList.add("drop-target"); });
    li.addEventListener("dragleave", () => li.classList.remove("drop-target"));
    li.addEventListener("drop", (ev) => {
      ev.preventDefault();
      li.classList.remove("drop-target");
      const from = Number(ev.dataTransfer.getData("text/plain"));
      if (Number.isInteger(from) && from !== pos) act(e => ops.move(e, from, pos));
    });
    // Typing in a note must not start a drag.
    li.querySelector("textarea").addEventListener("mousedown", () => { li.draggable = false; });
    li.querySelector("textarea").addEventListener("blur", () => { li.draggable = true; });
    return li;
  }
}

/**
 * Render the editor into `root`.
 * @param {HTMLElement} root
 * @param {{index: object, parts: Map<string, object>}} result  as generated (edits are applied at publish)
 * @param {() => {order: object, notes: object}} getEdits
 * @param {(edits: object) => void} setEdits  saves the draft
 */
export function renderEditor(root, result, getEdits, setEdits) {
  root.textContent = "";
  const partByModule = new Map([...result.parts.values()].map(p => [p.module, p]));
  const summaries = result.index.modules || [];
  const flows = Array.isArray(result.index.flows) ? result.index.flows : [];
  if (!summaries.length && !flows.length) {
    root.append(el("p", { class: "hint", text: "This walkthrough has no modules to edit." }));
    return;
  }
  for (const ms of summaries) {
    const part = partByModule.get(ms.module);
    if (!part) continue;
    const stops = part.tour?.stops || [];
    const det = el("details", { class: "mod" });
    const meta = el("span", { class: "meta" });
    det.append(el("summary", {}, el("span", { class: "path", text: ms.module }), meta), el("div", { class: "body" }));
    const body = det.lastChild;
    const drawMeta = () => {
      const n = currentOrder(getEdits(), ms.module, stops.length).length;
      meta.textContent = `${n} of ${stops.length} stops · ${(part.files || []).length} files`;
    };
    det.addEventListener("toggle", () => { if (det.open && !body.childElementCount) drawBody(); }, { once: false });

    function drawBody(focus) {
      body.textContent = "";
      const edits = getEdits();
      body.append(noteBox(`Your note on module ${ms.module}`, edits.notes[moduleKey(ms.module)],
        v => setEdits(setNote(getEdits(), moduleKey(ms.module), v))));
      if (ms.plain) body.append(el("p", { class: "hint", text: ms.plain }));

      body.append(el("h3", { text: "Tour stops" }));
      if (!stops.length) body.append(el("p", { class: "hint", text: "No tour for this module." }));
      stopsSection(body, stops, {
        name: ms.module, order: e => currentOrder(e, ms.module, stops.length),
        move: (e, from, to) => moveStop(e, ms.module, stops.length, from, to),
        remove: (e, pos) => removeStop(e, ms.module, stops.length, pos),
        reset: e => resetStops(e, ms.module), noteKey: orig => stopKey(ms.module, orig),
      }, getEdits, act);

      const files = part.files || [];
      const fd = el("details", {}, el("summary", { text: `Notes on files (${files.length})` }));
      const fl = el("ul", { class: "files-list" });
      for (const f of files) {
        const li = el("li");
        const d = el("details", {}, el("summary", {}, el("span", { class: "path", text: f.path }),
          getEdits().notes[fileKey(f.path)] ? el("span", { class: "badge", text: "note" }) : null));
        d.addEventListener("toggle", () => {
          if (!d.open || d.childElementCount > 1) return;
          if (f.plain) d.append(el("p", { class: "hint", text: f.plain }));
          d.append(noteBox(`Your note on ${f.path}`, getEdits().notes[fileKey(f.path)],
            v => setEdits(setNote(getEdits(), fileKey(f.path), v))));
        });
        li.append(d);
        fl.append(li);
      }
      fd.append(fl);
      body.append(fd);
      if (focus) body.querySelector(focus)?.focus();
    }

    function act(fn, focusSel) { setEdits(fn(getEdits())); drawMeta(); drawBody(focusSel); }
    act.save = setEdits;   // notes save without a redraw (the textarea keeps focus)

    drawMeta();
    root.append(det);
  }

  // Flows (Issue 45 item 3): the same stop editing, keyed by the flow's index in index.flows.
  if (flows.length) root.append(el("h3", { class: "flows-head", text: "Flows" }));
  flows.forEach((f, fi) => {
    const stops = Array.isArray(f?.stops) ? f.stops : [];
    if (!stops.length) return;
    const det = el("details", { class: "mod flow" });
    const meta = el("span", { class: "meta" });
    det.append(el("summary", {}, el("span", { class: "path", text: str(f.title) || `Flow ${fi + 1}` }), meta), el("div", { class: "body" }));
    const body = det.lastChild;
    const ops = {
      name: str(f.title) || `flow ${fi + 1}`, order: e => currentFlowOrder(e, fi, stops.length),
      move: (e, from, to) => moveFlowStop(e, fi, stops.length, from, to),
      remove: (e, pos) => removeFlowStop(e, fi, stops.length, pos),
      reset: e => resetFlowStops(e, fi), noteKey: orig => flowStopKey(fi, orig),
    };
    const drawMeta = () => { meta.textContent = `${ops.order(getEdits()).length} of ${stops.length} stops · across modules`; };
    function drawBody(focus) {
      body.textContent = "";
      if (f.summary) body.append(el("p", { class: "hint", text: str(f.summary) }));
      stopsSection(body, stops, ops, getEdits, act);
      if (focus) body.querySelector(focus)?.focus();
    }
    function act(fn, focusSel) { setEdits(fn(getEdits())); drawMeta(); drawBody(focusSel); }
    act.save = setEdits;
    det.addEventListener("toggle", () => { if (det.open && !body.childElementCount) drawBody(); });
    drawMeta();
    root.append(det);
  });
}
