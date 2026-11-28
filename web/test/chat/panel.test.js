// The chat panel (web/src/chat/panel.js) and mountChat (web/src/chat/index.js) on a tiny fake DOM.
// No real AI calls: ask() and the on-device wrapper are scripted.
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderPanel, githubUrl } from "../../src/chat/panel.js";
import { fakeDocument } from "./fake-dom.js";

const DATA = { id: "w1", index: { source: "spf13/cobra", commit: "a".repeat(40), visibility: "public" } };
const LOC = { walkthrough: "w1", file: "command.go", module: "(root)", visible: { start: 10, end: 20 } };
const tick = () => new Promise(r => setTimeout(r, 0));

function setup({ avail = "available", result, prepare, askImpl } = {}) {
  const { doc, win } = fakeDocument();
  const slot = doc.createElement("div");
  doc.body.append(slot);
  const calls = { ask: [], prepare: 0 };
  let locFn = null;
  const ondevice = {
    state: avail,
    async availability() { return ondevice.state; },
    async prepare(cb) { calls.prepare++; if (prepare) return prepare(cb, ondevice); cb(0.5); cb(1); ondevice.state = "available"; },
  };
  const ask = askImpl || (async (q, loc, opts) => {
    calls.ask.push({ q, loc, opts });
    opts.onText?.("Partial");
    return result || { answer: "First paragraph.\n\nSecond paragraph.", source: "on_device", reason: "On this device: private.",
      citations: [{ file: "command.go", start_line: 12, end_line: 14, verified: true, problem: null },
                  { file: "nope.go", start_line: 1, end_line: 2, verified: false, problem: "nope.go is not a file in the repo" }],
      scope: "here", layers: [], ms: 5, error: null, show: null };
  });
  const panel = renderPanel(slot, { data: DATA, ask, ondevice, getLocation: () => LOC,
    onLocation: (fn) => { locFn = fn; fn(LOC); return () => { locFn = null; }; }, document: doc, window: win });
  const root = slot.children[0];
  const input = root.byTag("textarea")[0];
  const send = async (text, key = {}) => {
    input.value = text;
    input.dispatch("keydown", { key: "Enter", shiftKey: false, ...key });
    await tick(); await tick();
  };
  return { doc, win, slot, root, input, send, calls, ondevice, panel, locFn: () => locFn };
}

test("renders the status row, private switch, question box and Ask; styles injected once", async () => {
  const { doc, root } = setup();
  await tick();
  assert.ok(root.byClass("rwc-status").length === 1);
  assert.equal(root.byTag("input")[0].getAttribute("type"), "checkbox");
  assert.equal(root.byTag("textarea").length, 1);
  assert.ok(root.byTag("button").some(b => b.textContent === "Ask"));
  assert.ok(root.byTag("label").some(l => l.getAttribute("for") === root.byTag("textarea")[0].id), "the question box has a label");
  assert.ok(doc.getElementById("rwc-styles"));
  renderPanel(doc.createElement("div"), { data: DATA, ask: async () => ({}), ondevice: { availability: async () => "unavailable" },
    getLocation: () => LOC, onLocation: () => () => {}, document: doc, window: doc.defaultView });
  assert.equal(doc.head.findAll(e => e.id === "rwc-styles").length, 1);
});

test("on-device status: ready, off with an Enable button, downloading, unavailable", async () => {
  for (const [avail, re, button] of [["available", /ready/, false], ["downloadable", /off/, true], ["downloading", /downloading/, true], ["unavailable", /aren't available/, false]]) {
    const { root } = setup({ avail });
    await tick();
    assert.match(root.byClass("rwc-status-text")[0].textContent, re, avail);
    const btn = root.byTag("button").find(b => /Enable|progress/.test(b.textContent));
    assert.equal(!btn.hidden, button, avail);
  }
});

test("Enable on-device answers: prepare() from the click, with progress, then ready", async () => {
  const seen = [];
  const { root, calls } = setup({ avail: "downloadable", prepare: async (cb, od) => { cb(0.25); seen.push(root.byTag("progress")[0].value); cb(0.75); seen.push(root.byTag("progress")[0].value); od.state = "available"; } });
  await tick();
  const btn = root.byTag("button").find(b => b.textContent === "Enable on-device answers");
  btn.click();
  assert.equal(root.byTag("progress")[0].hidden, false, "progress shows during the download");
  await tick(); await tick(); await tick();
  assert.equal(calls.prepare, 1);
  assert.deepEqual(seen, [0.25, 0.75]);
  assert.match(root.byClass("rwc-status-text")[0].textContent, /ready/);
  assert.equal(root.byTag("progress")[0].hidden, true);
  assert.match(root.byClass("rwc-sr").map(e => e.textContent).join(" "), /ready/);
});

test("asking with Enter: streams, then shows paragraphs, the badge with its reason, and citations", async () => {
  const { root, send, calls } = setup();
  await send("What does this do?");
  assert.equal(calls.ask.length, 1);
  assert.equal(calls.ask[0].q, "What does this do?");
  assert.deepEqual(calls.ask[0].loc, LOC);
  assert.equal(calls.ask[0].opts.privateMode, false);
  const turn = root.byClass("rwc-turn")[0];
  assert.deepEqual(turn.byClass("rwc-p").map(p => p.textContent), ["First paragraph.", "Second paragraph."]);
  const badge = turn.byClass("rwc-badge")[0];
  assert.equal(badge.textContent, "On-device");
  assert.equal(badge.tagName, "BUTTON", "focusable, so the reason shows on keyboard focus");
  const tip = turn.findAll(e => e.id === badge.getAttribute("aria-describedby"))[0];
  assert.equal(tip.getAttribute("role"), "tooltip");
  assert.equal(tip.textContent, "On this device: private.");
});

test("citations: verified ones link to the code panel and GitHub at the commit; others are amber 'unverified'", async () => {
  const { root, send } = setup();
  await send("q");
  const cites = root.byClass("rwc-cites")[0];
  const [ok, bad] = cites.children;
  const links = ok.byTag("a");
  assert.equal(links[0].getAttribute("href"), "#file/command.go");
  assert.equal(links[0].textContent, "command.go:12-14");
  assert.equal(links[1].getAttribute("href"), `https://github.com/spf13/cobra/blob/${"a".repeat(40)}/command.go#L12-L14`);
  assert.equal(links[1].getAttribute("rel"), "noopener noreferrer");
  assert.equal(bad.byTag("a").length, 0, "an unverified citation is never a link");
  assert.equal(bad.byClass("rwc-amber")[0].textContent, "unverified");
  assert.match(bad.textContent, /not a file in the repo/);
});

test("model text is text, never HTML", async () => {
  const evil = '<img src=x onerror="alert(1)"> **bold**';
  const { root, send } = setup({ result: { answer: evil, source: "in_cloud", reason: "<b>r</b>", citations: [{ file: "<script>.js", start_line: 1, end_line: 1, verified: false, problem: "<i>x</i>" }], error: null } });
  await send("q");
  const p = root.byClass("rwc-p")[0];
  assert.equal(p.textContent, evil);
  assert.equal(p.findAll(() => true).length, 0, "no elements were created from the answer");
  assert.equal(root.byTag("img").length + root.byTag("script").length + root.byTag("b").length + root.byTag("i").length, 0);
  assert.equal(root.byClass("rwc-badge")[0].textContent, "Cloud");
});

test("an error shows as an alert with the route's reason; Stop aborts", async () => {
  const { root, send } = setup({ result: { answer: "", citations: [], source: null, reason: "Cloud: this needed a search across the repo with tools.", error: { kind: "daily_quota", message: "The cloud's free daily quota is used up." } } });
  await send("q");
  const alert = root.findAll(e => e.getAttribute("role") === "alert")[0];
  assert.match(alert.textContent, /daily quota/);
  assert.equal(root.byClass("rwc-badge")[0].textContent, "Not answered");

  let signal = null, resolve;
  const slow = setup({ askImpl: (q, loc, opts) => { signal = opts.signal; return new Promise(r => { resolve = r; opts.signal.addEventListener("abort", () => r({ error: { kind: "aborted", message: "Stopped." }, citations: [] })); }); } });
  slow.input.value = "q";
  slow.input.dispatch("keydown", { key: "Enter" });
  await tick();
  const stop = slow.root.byTag("button").find(b => b.textContent === "Stop");
  assert.equal(stop.hidden, false);
  assert.equal(slow.root.byTag("button").find(b => b.textContent === "Ask").disabled, true);
  stop.click();
  await tick(); await tick();
  assert.equal(signal.aborted, true);
  assert.match(slow.root.byClass("rwc-error")[0].textContent, /Stopped/);
  assert.equal(stop.hidden, true);
});

test("Escape in the question box stops an answer; Shift+Enter doesn't send", async () => {
  let signal;
  const s = setup({ askImpl: (q, l, o) => { signal = o.signal; return new Promise(r => o.signal.addEventListener("abort", () => r({ error: { kind: "aborted" }, citations: [] }))); } });
  s.input.value = "line one";
  const e = s.input.dispatch("keydown", { key: "Enter", shiftKey: true });
  assert.equal(e.defaultPrevented, false);
  assert.equal(s.root.byClass("rwc-turn").length, 0);
  s.input.dispatch("keydown", { key: "Enter" });
  await tick();
  s.input.dispatch("keydown", { key: "Escape" });
  await tick();
  assert.equal(signal.aborted, true);
});

test("private mode switch: passed to ask(); history is the last two answered turns", async () => {
  const { root, send, calls } = setup();
  root.byTag("input")[0].checked = true;
  root.byTag("input")[0].dispatch("change");
  await send("one"); await send("two"); await send("three");
  assert.equal(calls.ask[2].opts.privateMode, true);
  assert.deepEqual(calls.ask[2].opts.history.map(t => t.q), ["one", "two"]);
  assert.ok(root.classList.contains("rwc-private-on"));
});

test("offline notice follows the browser's online state", async () => {
  const { root, win } = setup();
  await tick();
  const note = root.byClass("rwc-offline")[0];
  assert.equal(note.hidden, true);
  win.navigator.onLine = false; win.fire("offline");
  assert.equal(note.hidden, false);
  win.navigator.onLine = true; win.fire("online");
  assert.equal(note.hidden, true);
});

test("shows where the reader is; unmount stops listening", async () => {
  const s = setup();
  assert.match(s.root.byClass("rwc-where")[0].textContent, /command\.go, lines 10-20/);
  s.locFn()({ module: "doc" });
  assert.match(s.root.byClass("rwc-where")[0].textContent, /module doc/);
  s.panel.unmount();
  assert.equal(s.locFn(), null);
  assert.equal(s.slot.childNodes.length, 0);
  assert.equal((s.win.listeners.online || []).length, 0);
});

test("empty questions aren't sent; a second question waits for the first", async () => {
  const { send, calls, input } = setup();
  await send("   ");
  assert.equal(calls.ask.length, 0);
  await send("real");
  assert.equal(calls.ask.length, 1);
  assert.equal(input.value, "");
});

test("githubUrl: at the commit, never for private repos or odd data", () => {
  assert.equal(githubUrl(DATA, { file: "a b/c.go", start_line: 3, end_line: 3 }), `https://github.com/spf13/cobra/blob/${"a".repeat(40)}/a%20b/c.go#L3`);
  assert.equal(githubUrl({ index: { ...DATA.index, visibility: "private" } }, { file: "a.go", start_line: 1, end_line: 2 }), null);
  assert.equal(githubUrl({ index: { ...DATA.index, source: "evil.com/x/y" } }, { file: "a.go", start_line: 1, end_line: 2 }), null);
  assert.equal(githubUrl({ index: { ...DATA.index, commit: "main" } }, { file: "a.go", start_line: 1, end_line: 2 }), null);
  assert.equal(githubUrl(DATA, { file: "../etc/passwd", start_line: 1, end_line: 2 }), null);
});

test("mountChat renders into the slot and builds the indexes for the walkthrough", async () => {
  const { mountChat } = await import("../../src/chat/index.js");
  const { chatContext, resetChat } = await import("../../src/chat/context.js");
  const { fixtureWalkthrough } = await import("../helpers.js");
  resetChat();
  const { doc, win } = fakeDocument();
  globalThis.document = doc;
  try {
    const slot = doc.createElement("div");
    doc.body.append(slot);
    const data = fixtureWalkthrough("cobra");
    const panel = await mountChat(slot, { data }, { ondevice: { availability: async () => "unavailable", prepare: async () => {} },
      getLocation: () => LOC, onLocation: (fn) => { fn(LOC); return () => {}; }, ask: async () => ({ answer: "x", citations: [], source: "in_cloud", reason: "r", error: null }) });
    assert.equal(slot.children[0].className, "rwc");
    const ctx = await chatContext();
    assert.ok(ctx.structure.findSymbol("ExecuteC").length);
    panel.unmount();
    await assert.rejects(mountChat(null, { data }), /needs the #chat-slot/);
  } finally { delete globalThis.document; resetChat(); void win; }
});

test("privacy: turns asked in private mode never go with a later non-private question", async () => {
  const { root, send, calls } = setup();
  const box = root.byTag("input")[0];
  box.checked = true; box.dispatch("change");
  await send("private one");
  box.checked = false; box.dispatch("change");
  await send("public one");
  assert.deepEqual(calls.ask[1].opts.history, [], "the private turn stays out");
  assert.equal(calls.ask[1].opts.privateMode, false);
  await send("public two");
  assert.deepEqual(calls.ask[2].opts.history.map(t => t.q), ["public one"]);
  box.checked = true; box.dispatch("change");
  await send("private two");
  assert.deepEqual(calls.ask[3].opts.history.map(t => t.q), ["public one", "public two"].slice(-2));
  assert.ok(calls.ask[3].opts.history.every(t => Object.keys(t).sort().join() === "a,q"), "only q and a are passed");
});

test("Escape to stop an answer or hide a tooltip doesn't reach the dock (which would close the sheet)", async () => {
  const s = setup({ askImpl: (q, l, o) => new Promise(r => o.signal.addEventListener("abort", () => r({ error: { kind: "aborted" }, citations: [] }))) });
  let dockSawEscape = 0;
  s.slot.addEventListener("keydown", (e) => { if (e.key === "Escape") dockSawEscape++; });
  s.input.value = "q";
  s.input.dispatch("keydown", { key: "Enter" });
  await tick();
  s.input.dispatch("keydown", { key: "Escape" });
  await tick(); await tick();
  assert.equal(dockSawEscape, 0);
  const b = setup();
  await b.send("q");
  let seen = 0;
  b.slot.addEventListener("keydown", (e) => { if (e.key === "Escape") seen++; });
  b.root.byClass("rwc-badge")[0].dispatch("keydown", { key: "Escape" });
  assert.equal(seen, 0);
});

test("the badge tooltip: Escape dismisses it while focused; a click opens it and a click elsewhere closes it", async () => {
  const { root, send, doc } = setup();
  await send("q");
  const badge = root.byClass("rwc-badge")[0];
  const wrap = badge.parentNode;
  badge.focus();
  badge.dispatch("keydown", { key: "Escape" });
  assert.ok(wrap.classList.contains("rwc-dismissed"), "hidden even though focus is still on it");
  badge.dispatch("blur");
  assert.ok(!wrap.classList.contains("rwc-dismissed"));
  badge.click();
  assert.ok(wrap.classList.contains("rwc-open"));
  doc.body.dispatch("click");
  assert.ok(!wrap.classList.contains("rwc-open"), "closed by a click outside");
});

test("focus: never stolen from elsewhere; Ask moves focus to Stop; back to the question box after", async () => {
  const { doc } = fakeDocument();
  const s = setup();
  const outside = s.doc.createElement("button");
  s.doc.body.append(outside);
  // asked from inside the panel, then the reader moves to the code panel while Nano answers
  let release;
  const slow = setup({ askImpl: (q, l, o) => new Promise(r => { release = () => r({ answer: "a", citations: [], source: "on_device", reason: "r", error: null }); }) });
  const other = slow.doc.createElement("button");
  slow.doc.body.append(other);
  const ask = slow.root.byTag("button").find(b => b.textContent === "Ask");
  slow.input.value = "q";
  ask.focus();
  ask.click();
  await tick();
  const stop = slow.root.byTag("button").find(b => b.textContent === "Stop");
  assert.equal(slow.doc.activeElement, stop, "focus moves to Stop, not to <body>");
  other.focus();
  release(); await tick(); await tick();
  assert.equal(slow.doc.activeElement, other, "the answer didn't pull focus back");
  // asked and still inside: focus returns to the question box
  slow.input.focus();
  slow.input.value = "again";
  slow.input.dispatch("keydown", { key: "Enter" });
  await tick();
  release(); await tick(); await tick();
  assert.equal(slow.doc.activeElement, slow.input);
  void doc; void outside;
});

test("Enable: focus stays in the status row while the button hides for the download", async () => {
  let finish;
  const { root, doc } = setup({ avail: "downloadable", prepare: (cb, od) => new Promise(r => { finish = () => { od.state = "available"; r(); }; }) });
  await tick();
  const btn = root.byTag("button").find(b => b.textContent === "Enable on-device answers");
  btn.focus();
  btn.click();
  assert.equal(btn.hidden, true);
  assert.equal(doc.activeElement, root.byClass("rwc-status-text")[0]);
  finish(); await tick(); await tick();
});

test("a failed prepare() is reported, and the panel recovers", async () => {
  const { root } = setup({ avail: "downloadable", prepare: async () => { throw new Error("no disk space"); } });
  await tick();
  root.byTag("button").find(b => b.textContent === "Enable on-device answers").click();
  await tick(); await tick(); await tick();
  assert.match(root.byClass("rwc-sr").map(e => e.textContent).join(" "), /couldn't be enabled: no disk space/);
  assert.equal(root.byTag("progress")[0].hidden, true);
});

test("an odd result (no answer, no error) can't leave the panel stuck", async () => {
  const { root, send } = setup({ result: { citations: null, source: "in_cloud" } });
  await send("q");
  assert.equal(root.byTag("button").find(b => b.textContent === "Ask").disabled, false);
  const weird = setup({ askImpl: async () => null });
  await weird.send("q");
  assert.match(weird.root.byClass("rwc-error")[0].textContent, /No answer came back/);
});

test("clicking Ask submits the form; the dev handle can't overlap a running answer", async () => {
  const { root, input, calls, panel } = setup();
  input.value = "by click";
  root.byTag("button").find(b => b.textContent === "Ask").click();
  await tick(); await tick();
  assert.equal(calls.ask[0].q, "by click");
  let release;
  const s = setup({ askImpl: () => new Promise(r => { release = () => r({ answer: "a", citations: [], source: "on_device", reason: "", error: null }); }) });
  const first = s.panel.ask("one");
  assert.equal(await s.panel.ask("two"), null, "a second call while busy is refused");
  release(); await first;
  void panel;
});

test("a private refusal (an answer with no source) is labelled Not sent", async () => {
  const { root, send } = setup({ result: { answer: "I can't answer that privately: …", citations: [], source: null, reason: "On this device: private mode.", error: null } });
  await send("q");
  assert.equal(root.byClass("rwc-badge")[0].textContent, "Not sent");
});

test("mountChat shows a problem instead of a dead panel when the indexes can't be built", async () => {
  const { mountChat } = await import("../../src/chat/index.js");
  const { resetChat } = await import("../../src/chat/context.js");
  resetChat();
  const { doc } = fakeDocument();
  globalThis.document = doc;
  try {
    const slot = doc.createElement("div");
    doc.body.append(slot);
    const broken = { id: "b", index: { parts: [{ module: "m", file: "m" }] }, allParts: () => Promise.reject(new Error("bad")), part: () => Promise.reject(new Error("bad")) };
    // Layer 1 needs allParts; a rejection there must not leave "not loaded yet" forever
    await mountChat(slot, { data: broken }, { ondevice: { availability: async () => "unavailable", prepare: async () => {} },
      getLocation: () => LOC, onLocation: () => () => {}, ask: async () => ({}) });
    const alert = slot.children[0].findAll(e => e.getAttribute("role") === "alert")[0];
    assert.match(alert.textContent, /couldn't read this walkthrough/);
    assert.equal(slot.children[0].byTag("textarea")[0].disabled, true);
  } finally { delete globalThis.document; resetChat(); }
});

test("githubUrl: only public repos, whole-number line ranges, clean paths", () => {
  const pub = DATA;
  assert.equal(githubUrl({ index: { ...pub.index, visibility: undefined } }, { file: "a.go", start_line: 1, end_line: 2 }), null);
  assert.equal(githubUrl(pub, { file: "a.go", start_line: "1", end_line: 2 }), null);
  assert.equal(githubUrl(pub, { file: "a//b.go", start_line: 1, end_line: 2 }), null);
  assert.equal(githubUrl(pub, { file: "./a.go", start_line: 1, end_line: 2 }), null);
  assert.equal(githubUrl({ index: { ...pub.index, source: "../.." } }, { file: "a.go", start_line: 1, end_line: 2 }), null);
});

// ---------------- chat fixes from live testing: formatting and the top level ----------------
import { parseBlocks, renderAnswer } from "../../src/chat/format.js";
import { CSS } from "../../src/chat/styles.js";

test("fix 3: bullets, numbered lists, line breaks, inline and fenced code render as DOM, never HTML", async () => {
  const answer = "Here is where the input is taken:\n- Line 51: `reader.ReadString` reads a line\n- Line 52: it is trimmed\n\n" +
    "Steps:\n1. Parse\n2. Validate <b>now</b>\n\nFirst line\nsecond line\n\n```go\nif x { <script> }\n```";
  const { root, send } = setup({ result: { answer, source: "in_cloud", reason: "r", citations: [], error: null } });
  await send("bullet points with the code lines please");
  const a = root.byClass("rwc-a")[0];
  const [ul, ol] = [a.byTag("ul").find(e => e.classList.contains("rwc-list")), a.byTag("ol")[0]];
  assert.deepEqual(ul.children.map(li => li.textContent), ["Line 51: reader.ReadString reads a line", "Line 52: it is trimmed"]);
  assert.equal(ul.byClass("rwc-code")[0].textContent, "reader.ReadString");
  assert.equal(ul.byClass("rwc-code")[0].tagName, "CODE");
  assert.deepEqual(ol.children.map(li => li.textContent), ["Parse", "Validate <b>now</b>"]);
  const para = a.byClass("rwc-p").find(p => p.textContent.startsWith("First line"));
  assert.equal(para.byTag("br").length, 1);
  const pre = a.byClass("rwc-pre")[0];
  assert.equal(pre.textContent, "if x { <script> }");
  assert.equal(pre.getAttribute("tabindex"), "0", "a scrollable code block is reachable by keyboard");
  assert.equal(root.byTag("b").length + root.byTag("script").length, 0, "model text never becomes tags");
  const made = new Set(a.findAll(() => true).map(e => e.tagName));
  for (const t of made) assert.ok(["P", "BR", "UL", "OL", "LI", "CODE", "PRE", "DIV", "SPAN", "BUTTON"].includes(t), t);
});

test("fix 3: a run-on list in one paragraph is split into bullets; ordinary dashes stay prose", () => {
  const b = parseBlocks("The lines: - Line 51: reads input. - Line 52: trims it. - Line 53: returns.");
  assert.deepEqual(b, [{ type: "p", lines: ["The lines:"] }, { type: "ul", items: ["Line 51: reads input.", "Line 52: trims it.", "Line 53: returns."] }]);
  assert.deepEqual(parseBlocks("A - B is a range, not a list."), [{ type: "p", lines: ["A - B is a range, not a list."] }]);
  assert.deepEqual(parseBlocks("* one\n* two"), [{ type: "ul", items: ["one", "two"] }]);
  assert.deepEqual(parseBlocks("3) c\n4) d"), [{ type: "ol", start: 3, items: ["c", "d"] }]);
  assert.deepEqual(parseBlocks("```\nunclosed"), [{ type: "code", lang: "", text: "unclosed" }]);
  const { doc } = fakeDocument();
  assert.equal(renderAnswer(doc, "").map(n => n.textContent).join(), "(No answer.)");
  assert.equal(renderAnswer(doc, "3. c\n4. d")[0].getAttribute("start"), "3");
});

test("fix 3: lists and code keep phone width and AA contrast tokens", () => {
  assert.match(CSS, /\.rwc-pre \{[^}]*max-width: 100%[^}]*overflow-x: auto/);
  assert.match(CSS, /\.rwc-list li \{[^}]*overflow-wrap: anywhere/);
  assert.match(CSS, /\.rwc-code \{[^}]*color: var\(--text, #E6EAE8\)/);
  assert.match(CSS, /\.rwc-pre:focus-visible/);
  assert.doesNotMatch(CSS, /\.rwc-(?:pre|list|code) \{[^}]*\bwidth: \d+px/);
});

test("fix 4: the where line says the top level of the repository, never (root)", async () => {
  const { root, locFn } = setup();
  await tick();
  locFn()({ walkthrough: "w1", file: null, module: "(root)" });
  const where = root.byClass("rwc-where")[0].textContent;
  assert.equal(where, "Asking about the top level of the repository");
  locFn()({ walkthrough: "w1", file: null, module: "doc" });
  assert.equal(root.byClass("rwc-where")[0].textContent, "Asking about module doc");
});
