// DOM building for the library page. Takes a `document` so Node tests can pass a small fake.
// Data goes in with textContent and setAttribute only; nothing here ever sets innerHTML.

/**
 * Build an element. `attrs`: class, text, and any attribute (null/false skipped). Children are
 * nodes or strings (strings become text nodes).
 */
export function h(doc, tag, attrs = {}, ...children) {
  const el = doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "text") el.textContent = String(v);
    else if (k === "class") el.className = String(v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children) {
    if (c == null || c === false) continue;
    el.appendChild(typeof c === "string" ? doc.createTextNode(c) : c);
  }
  return el;
}

/**
 * One walkthrough card.
 * @param {Document} doc
 * @param {ReturnType<import("./list.js").cardModel>} m
 * @param {{onCopy?: (m, button) => void, onDelete?: (m, button) => void}} handlers
 */
export function renderCard(doc, m, handlers = {}) {
  const headingId = `wt-${m.id}-h`;
  const badges = h(doc, "div", { class: "badges" },
    h(doc, "span", { class: `badge ${m.visibility}`, text: m.visibilityLabel }),
    h(doc, "span", { class: `badge ${m.status}`, text: m.statusLabel }));

  const meta = h(doc, "p", { class: "meta" });
  if (m.source) {
    meta.appendChild(m.sourceUrl
      ? h(doc, "a", { class: "mono", href: m.sourceUrl, rel: "noopener noreferrer", target: "_blank", text: m.source })
      : h(doc, "span", { class: "mono", text: m.source }));
  }
  if (m.commit) meta.appendChild(h(doc, "span", { class: "mono commit", title: "Commit", text: `@ ${m.commit}` }));
  if (m.updated) {
    meta.appendChild(h(doc, "span", { class: "updated" }, "Updated ",
      h(doc, "time", { datetime: m.updatedIso || null, text: m.updated })));
  }

  const stats = m.stats.length
    ? h(doc, "ul", { class: "stats", "aria-label": "Stats" }, ...m.stats.map(s => h(doc, "li", { text: s })))
    : null;
  const hint = m.statusHint ? h(doc, "p", { class: "hint", text: m.statusHint }) : null;

  const actions = h(doc, "div", { class: "actions" });
  if (m.openUrl) {
    actions.appendChild(h(doc, "a", { class: "button primary", href: m.openUrl, "aria-label": `Open ${m.title}`, text: "Open" }));
  }
  if (m.shareUrl) {
    const copy = h(doc, "button", { type: "button", "aria-label": `Copy link to ${m.title}`, text: "Copy link" });
    copy.addEventListener("click", () => handlers.onCopy?.(m, copy));
    actions.appendChild(copy);
  }
  actions.appendChild(h(doc, "a", { class: "button", href: m.editUrl, "aria-label": `Edit ${m.title} in Studio`, text: "Edit in Studio" }));
  if (m.canDelete) {
    const del = h(doc, "button", { type: "button", class: "danger", "aria-label": `Delete ${m.title}`, text: "Delete" });
    del.addEventListener("click", () => handlers.onDelete?.(m, del));
    actions.appendChild(del);
  }

  return h(doc, "li", { class: "wt card", "aria-labelledby": headingId, "data-id": m.id },
    h(doc, "div", { class: "wt-top" },
      h(doc, "h3", { id: headingId, class: "wt-title", text: m.title }),
      badges),
    meta, stats, hint, actions);
}

/** The empty state, from list.js emptyState(). */
export function renderEmpty(doc, e) {
  return h(doc, "div", { class: "empty card" },
    h(doc, "h3", { text: e.title }),
    h(doc, "p", { text: e.body }),
    h(doc, "a", { class: "button primary", href: e.href, text: e.cta }));
}

/** One local draft row, from list.js draftModel(). */
export function renderDraft(doc, d) {
  const bits = [d.source, d.ref && `at ${d.ref}`, d.commit && `(${d.commit})`].filter(Boolean).join(" ");
  return h(doc, "li", { class: "draft" },
    h(doc, "div", { class: "draft-text" },
      h(doc, "span", { class: "draft-title", text: d.title }),
      h(doc, "span", { class: "mono muted", text: bits }),
      d.saved ? h(doc, "span", { class: "muted" }, "Saved ", h(doc, "time", { datetime: d.savedIso || null, text: d.saved })) : null),
    h(doc, "a", { class: "button", href: d.editUrl, "aria-label": `Continue ${d.title} in Studio`, text: "Continue in Studio" }));
}
