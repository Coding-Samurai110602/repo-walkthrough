// A tiny DOM for the chat panel tests (Node has none, and the project has no DOM library).
// Only what web/src/chat/panel.js uses: elements, text, attributes, classList, events, a few queries.
// innerHTML is deliberately missing: if the panel ever used it, the tests would throw.
class Node_ {
  constructor(doc) { this.ownerDocument = doc; this.parentNode = null; this.childNodes = []; }
  append(...kids) { for (const k of kids) { const n = typeof k === "string" ? this.ownerDocument.createTextNode(k) : k; n.parentNode?.removeChild?.(n); n.parentNode = this; this.childNodes.push(n); } }
  removeChild(n) { const i = this.childNodes.indexOf(n); if (i >= 0) this.childNodes.splice(i, 1); n.parentNode = null; }
  replaceChildren(...kids) { for (const c of this.childNodes) c.parentNode = null; this.childNodes = []; this.append(...kids); }
  remove() { this.parentNode?.removeChild(this); }
  get textContent() { return this.childNodes.map(c => c.textContent).join(""); }
  set textContent(v) { this.replaceChildren(); if (String(v)) this.append(this.ownerDocument.createTextNode(String(v))); }
}
class Text_ extends Node_ {
  constructor(doc, t) { super(doc); this.data = t; this.nodeType = 3; }
  get textContent() { return this.data; }
  set textContent(v) { this.data = String(v); }
}
class Element_ extends Node_ {
  constructor(doc, tag) {
    super(doc); this.tagName = tag.toUpperCase(); this.nodeType = 1; this.attributes = new Map(); this.listeners = {};
    this.value = ""; this.checked = false; this.disabled = false;
    const self = this;
    this.classList = {
      add: (...c) => { const s = new Set(self.className.split(/\s+/).filter(Boolean)); c.forEach(x => s.add(x)); self.className = [...s].join(" "); },
      remove: (...c) => { self.className = self.className.split(/\s+/).filter(x => x && !c.includes(x)).join(" "); },
      toggle: (c, force) => { const has = self.classList.contains(c); const want = force === undefined ? !has : !!force; want ? self.classList.add(c) : self.classList.remove(c); return want; },
      contains: (c) => self.className.split(/\s+/).includes(c),
    };
  }
  get className() { return this.attributes.get("class") || ""; }
  set className(v) { this.attributes.set("class", String(v)); }
  get id() { return this.attributes.get("id") || ""; }
  set id(v) { this.attributes.set("id", String(v)); }
  get hidden() { return this.attributes.has("hidden"); }
  set hidden(v) { v ? this.attributes.set("hidden", "") : this.attributes.delete("hidden"); }
  setAttribute(k, v) { if (k === "value") this.value = String(v); this.attributes.set(k, String(v)); }
  getAttribute(k) { return this.attributes.has(k) ? this.attributes.get(k) : null; }
  hasAttribute(k) { return this.attributes.has(k); }
  removeAttribute(k) { this.attributes.delete(k); }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  removeEventListener(t, f) { this.listeners[t] = (this.listeners[t] || []).filter(x => x !== f); }
  /** Bubbles to the parents and then the document, like the real DOM, unless stopPropagation(). */
  dispatch(type, extra = {}) {
    let stopped = false;
    const e = { type, target: this, defaultPrevented: false, ...extra };
    e.preventDefault = () => { e.defaultPrevented = true; };
    e.stopPropagation = () => { stopped = true; };
    for (let n = this; n && !stopped; n = n.parentNode) for (const f of [...(n.listeners?.[type] || [])]) f(e);
    if (!stopped) for (const f of [...(this.ownerDocument.listeners[type] || [])]) f(e);
    return e;
  }
  /** A click on a submit button submits its form, as in a browser. */
  click() {
    if (this.disabled) return;
    const e = this.dispatch("click");
    if (!e.defaultPrevented && this.tagName === "BUTTON" && (this.getAttribute("type") || "submit") === "submit") {
      for (let n = this.parentNode; n; n = n.parentNode) if (n.tagName === "FORM") { n.dispatch("submit"); break; }
    }
  }
  /** Like the browser: disabled or hidden elements (or inside hidden ones) can't take focus. */
  focus() {
    for (let n = this; n && n.nodeType === 1; n = n.parentNode) if (n.hidden) return;
    if (this.disabled) return;
    const old = this.ownerDocument.activeElement;
    if (old && old !== this) old.dispatch?.("blur");
    this.ownerDocument.activeElement = this;
  }
  blur() { if (this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = null; }
  scrollIntoView() {}
  get children() { return this.childNodes.filter(c => c.nodeType === 1); }
  /** All descendants matching a predicate. */
  findAll(pred) { const out = []; const walk = (n) => { for (const c of n.childNodes) { if (c.nodeType === 1) { if (pred(c)) out.push(c); walk(c); } } }; walk(this); return out; }
  byClass(c) { return this.findAll(e => e.classList.contains(c)); }
  byTag(t) { return this.findAll(e => e.tagName === t.toUpperCase()); }
  get innerHTML() { throw new Error("innerHTML is not allowed in the chat panel"); }
  set innerHTML(_v) { throw new Error("innerHTML is not allowed in the chat panel"); }
}
export function fakeDocument() {
  const listeners = {};
  const docListeners = {};
  const doc = {
    activeElement: null,
    listeners: docListeners,
    addEventListener: (t, f) => (docListeners[t] ||= []).push(f),
    removeEventListener: (t, f) => { docListeners[t] = (docListeners[t] || []).filter(x => x !== f); },
    createElement: (t) => new Element_(doc, t),
    createTextNode: (t) => new Text_(doc, t),
    getElementById: (id) => doc.documentElement.findAll(e => e.id === id)[0] || null,
  };
  doc.documentElement = new Element_(doc, "html");
  doc.head = new Element_(doc, "head");
  doc.body = new Element_(doc, "body");
  doc.documentElement.append(doc.head, doc.body);
  const win = { navigator: { onLine: true }, addEventListener: (t, f) => (listeners[t] ||= []).push(f),
    removeEventListener: (t, f) => { listeners[t] = (listeners[t] || []).filter(x => x !== f); },
    fire: (t) => (listeners[t] || []).forEach(f => f({ type: t })), listeners };
  doc.defaultView = win;
  return { doc, win };
}
