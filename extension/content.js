// Repo Walkthrough: content script on https://github.com/* only (SPEC.md "Chrome extension").
// Reads nothing from GitHub's page except owner, repo and ref:
//   - owner and repo from the URL path; whether this is a repo page mainly from the URL (owner/repo
//     shape, first segment not one of GitHub's reserved paths), with <meta name="route-pattern"> as a
//     hint in either known format (signed out "/:user_id/:repository…", signed in "/$owner/$repo…");
//   - on /tree/ and /blob/ pages, the ref name from GitHub's embedded page data ("refInfo" objects,
//     wherever they sit in it), accepted only if it passes validRef and the URL path starts with it at
//     a segment boundary, so stale data after in-page navigation is never trusted. Otherwise the
//     background worker asks the API (git/matching-refs);
//   - on every other repo page: HEAD, the default branch, without reading page data.
// It also measures where GitHub's own buttons are, so the floating button never sits on one. It keeps
// no page-visible state, and builds all UI with DOM calls in a closed shadow root.
(() => {
  const CFG = globalThis.RW_CONFIG;
  const OWNER_RE = /^[A-Za-z0-9-]{1,39}$/;
  const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;
  const SHA_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
  const LINK_RE = /^https:\/\/github\.com\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?(?:\/(?:tree|blob)\/([^?#\s]{1,1024}?))?\/?$/;   // /blob/ too (Issue 12, item 3)
  // First path segments that are GitHub's own pages, never a user or organisation.
  const RESERVED = new Set(["about", "account", "apps", "blog", "codespaces", "collections", "contact", "copilot",
    "customer-stories", "dashboard", "discussions", "enterprise", "enterprises", "events", "explore", "features",
    "gist", "github-copilot", "home", "issues", "join", "login", "logout", "marketplace", "mobile", "new",
    "notifications", "orgs", "organizations", "pricing", "pulls", "readme", "search", "security", "sessions",
    "settings", "signup", "site", "sitemap", "solutions", "sponsors", "stars", "team", "teams", "topics",
    "trending", "users", "watching"]);
  const REPO_ROUTE = /^\/(?::user_id|\$owner)\/(?::repository|\$repo)(?:[/(]|$)/;

  let hiddenForTab = false, alwaysHidden = false, current = null, lastPath = "", navSeq = 0;
  const refCache = new Map();   // "owner/repo/rest" -> resolved result, so a URL is resolved once

  // Same subset of git check-ref-format as the background worker.
  function validRef(ref) {
    if (typeof ref !== "string" || ref.length < 1 || ref.length > 255) return false;
    if (ref === "HEAD" || SHA_RE.test(ref)) return true;
    if (/[\x00-\x20\x7f~^:?*[\\]/.test(ref)) return false;
    if (ref.includes("..") || ref.includes("@{") || ref.includes("//")) return false;
    if (ref.startsWith("/") || ref.endsWith("/") || ref.endsWith(".")) return false;
    return ref.split("/").every(x => x.length > 0 && !x.startsWith(".") && !x.endsWith(".lock"));
  }

  // ---------- owner, repo and ref ----------
  function parsePath(pathname) {
    let parts;
    try { parts = pathname.split("/").filter(Boolean).map(decodeURIComponent); } catch { return null; }
    if (parts.length < 2) return null;
    const [owner, repo, kind, ...rest] = parts;
    if (RESERVED.has(owner.toLowerCase())) return null;
    if (!OWNER_RE.test(owner) || !REPO_RE.test(repo) || repo === "." || repo === "..") return null;
    const tb = kind === "tree" || kind === "blob";
    return { owner, repo, kind: tb ? kind : null, rest: tb ? rest.join("/") : "" };
  }
  /** The URL decides; route-pattern only vetoes when it is present and clearly not a repo route. */
  function isRepoPage(p) {
    if (!p) return false;
    const m = document.querySelector('meta[name="route-pattern"]');
    const route = m?.content || "";
    return !route || REPO_ROUTE.test(route) || !route.startsWith("/");
  }
  /** Every refInfo.name in GitHub's embedded page data (react-app and react-partial), at most 2 MB per script. */
  function refNamesFromPage() {
    const names = [];
    const scripts = document.querySelectorAll('script[type="application/json"][data-target$="embeddedData"]');
    for (const s of scripts) {
      const text = s.textContent || "";
      if (text.length > 2_000_000 || !text.includes('"refInfo"')) continue;
      let data;
      try { data = JSON.parse(text); } catch { continue; }
      const stack = [data];
      let budget = 50_000;   // nodes visited per script
      while (stack.length && budget-- > 0) {
        const v = stack.pop();
        if (!v || typeof v !== "object") continue;
        if (v.refInfo && typeof v.refInfo === "object" && typeof v.refInfo.name === "string") names.push(v.refInfo.name);
        for (const k in v) if (v[k] && typeof v[k] === "object") stack.push(v[k]);
      }
    }
    return names;
  }
  /** The longest page-data ref that the URL confirms at a segment boundary. */
  function refFromPage(rest) {
    let best = null;
    for (const name of refNamesFromPage())
      if (validRef(name) && (rest === name || rest.startsWith(name + "/")) && (!best || name.length > best.length)) best = name;
    return best;
  }
  async function resolve(p) {
    if (!p.kind) return { ...p, ref: "HEAD", refKind: "default", via: "default branch (HEAD)" };
    const key = `${p.owner}/${p.repo}/${p.rest}`;
    if (refCache.has(key)) return { ...p, ...refCache.get(key) };
    const name = refFromPage(p.rest);
    let got;
    if (name) got = { ref: name, refKind: "unknown", via: "page data" };
    else {
      const r = await chrome.runtime.sendMessage({ type: "resolveRef", owner: p.owner, repo: p.repo, rest: p.rest });
      if (!(r?.ok && validRef(r.ref))) return { ...p, ref: null, error: r?.error || "could not resolve the branch" };
      got = { ref: r.ref, refKind: r.kind, via: r.via };
    }
    refCache.set(key, got);
    return { ...p, ...got };
  }

  function openStudio(owner, repo, ref, refKind) {
    const u = new URL(CFG.studioUrl);
    u.searchParams.set("owner", owner);
    u.searchParams.set("repo", repo);
    u.searchParams.set("ref", ref);
    u.searchParams.set("refkind", refKind || "unknown");
    window.open(u.toString(), "_blank", "noopener");
  }

  // ---------- UI ----------
  const host = document.createElement("div");
  const root = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = `
    :host { all: initial; }
    .wrap { position: fixed; right: 0; z-index: 2147483000; font: 14px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; }
    .fab { width: 28px; height: 40px; border-radius: 10px 0 0 10px; border: 1px solid #8E9A95; border-right: 0;
      background: #161D21; color: #E6EAE8; cursor: pointer; display: grid; place-items: center; padding: 0;
      box-shadow: 0 2px 8px rgba(0,0,0,.25); }
    .fab:hover { background: #1D262B; }
    .fab:focus-visible, button:focus-visible, input:focus-visible { outline: 2px solid #5B8CFF; outline-offset: 2px; }
    .menu { position: absolute; top: 0; right: 36px; width: 280px; background: #161D21; color: #C9D1CD;
      border: 1px solid #8E9A95; border-radius: 16px; padding: 8px; box-shadow: 0 8px 24px rgba(0,0,0,.35); }
    .menu.up { top: auto; bottom: 0; }
    .menu[hidden] { display: none; }
    .title { color: #E6EAE8; font-weight: 600; padding: 6px 8px 2px; }
    .sub { color: #8E9A95; font-size: 12px; padding: 0 8px 8px; overflow-wrap: anywhere; }
    .item { display: block; width: 100%; text-align: left; background: none; color: #E6EAE8; border: 0;
      border-radius: 10px; padding: 8px; font: inherit; cursor: pointer; }
    .item:hover { background: #1D262B; }
    .item:disabled { color: #8E9A95; cursor: not-allowed; }
    .paste { padding: 4px 8px 8px; }
    .paste[hidden] { display: none; }
    .paste input { width: 100%; box-sizing: border-box; background: #1D262B; color: #E6EAE8;
      border: 1px solid #8E9A95; border-radius: 10px; padding: 6px 8px; font: inherit; }
    .paste .err { color: #E5A04B; font-size: 12px; min-height: 1.2em; margin-top: 4px; }
    .row { display: flex; gap: 6px; margin-top: 6px; }
    .btn { background: #3A6AD9; color: #fff; border: 0; border-radius: 10px; padding: 6px 12px; font: inherit; cursor: pointer; }
    .sep { border-top: 1px solid #2A353B; margin: 6px 0; }
    @media print { .wrap { display: none; } }
  `;
  const wrap = document.createElement("div"); wrap.className = "wrap";
  const fab = document.createElement("button");
  fab.className = "fab"; fab.type = "button";
  fab.setAttribute("aria-label", "Repo Walkthrough"); fab.setAttribute("aria-controls", "rw-panel");
  fab.setAttribute("aria-expanded", "false"); fab.title = "Repo Walkthrough";
  const svgNS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("width", "18"); svg.setAttribute("height", "18"); svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(svgNS, "path");   // a small route: three stops joined by a line
  path.setAttribute("d", "M5 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm7-5a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm7-5a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM6.5 15.8l4-2.6m3-1.4 4-2.6");
  path.setAttribute("fill", "none"); path.setAttribute("stroke", "#5B8CFF"); path.setAttribute("stroke-width", "2");
  path.setAttribute("stroke-linecap", "round");
  svg.append(path); fab.append(svg);

  const menu = document.createElement("div");
  // A disclosure panel (button + region), not an ARIA menu: it holds a text field, and Tab works normally.
  menu.className = "menu"; menu.hidden = true; menu.id = "rw-panel";
  menu.setAttribute("role", "region"); menu.setAttribute("aria-label", "Repo Walkthrough");
  const title = document.createElement("div"); title.className = "title"; title.textContent = "Repo Walkthrough";
  const sub = document.createElement("div"); sub.className = "sub";
  const mk = (label) => { const b = document.createElement("button"); b.type = "button"; b.className = "item";
    b.textContent = label; return b; };
  const useBtn = mk("Use this repo");
  const pasteBtn = mk("Paste a link…");
  const libBtn = mk("My walkthroughs");
  const sep = document.createElement("div"); sep.className = "sep";
  const hideBtn = mk("Hide this button");
  const alwaysBtn = mk("Always hide (toolbar icon brings it back)");
  const paste = document.createElement("div"); paste.className = "paste"; paste.hidden = true;
  const input = document.createElement("input"); input.type = "url";
  input.placeholder = "https://github.com/owner/repo"; input.setAttribute("aria-label", "GitHub repository link");
  const err = document.createElement("div"); err.className = "err"; err.setAttribute("role", "status");
  const row = document.createElement("div"); row.className = "row";
  const go = document.createElement("button"); go.type = "button"; go.className = "btn"; go.textContent = "Open";
  row.append(go); paste.append(input, err, row);
  menu.append(title, sub, useBtn, pasteBtn, paste, libBtn, sep, hideBtn, alwaysBtn);
  wrap.append(fab, menu);
  root.append(style, wrap);

  // ---------- placement: never on top of GitHub's own controls ----------
  const INTERACTIVE = 'a, button, input, select, textarea, summary, label, [role="button"], [role="tab"], [role="menuitem"], [role="link"], [tabindex]:not([tabindex="-1"])';
  // A control is something you can click that is control-sized; big containers that happen to be
  // focusable (GitHub puts tabindex on some page regions) don't count.
  function blocked(x, y) {
    const vw = window.innerWidth, vh = window.innerHeight;
    for (const el of document.elementsFromPoint(x, y)) {
      if (el === host || host.contains(el)) continue;
      const c = el.closest(INTERACTIVE);
      if (!c) continue;
      const r = c.getBoundingClientRect();
      if (r.width < vw * 0.5 && r.height < Math.min(200, vh * 0.4)) return true;
    }
    return false;
  }
  // A free spot down the right edge (top right first), or null.
  function clearSpot() {
    const h = 40;
    for (let t = 96; t <= window.innerHeight - h - 16; t += 8)
      if (!pts(t).some(([x, y]) => blocked(x, y))) return t;   // stops at the first blocked point
    return null;
  }
  function place() {
    if (!host.isConnected) return;
    const h = 40;
    fallbackTicks = 0;
    // The grid (pts, below) covers the button's whole area, so a control that only clips a corner counts.
    // Top right first, as asked; then down the right edge; else the spot covering the fewest points.
    let top = clearSpot();
    const clear = top !== null;
    let hits = 0;
    if (top === null) {   // nowhere free: the spot covering the fewest points
      let best = { top: 96, hits: Infinity };
      for (let t = 96; t <= window.innerHeight - h - 16; t += 24) {
        const n = pts(t).filter(([x, y]) => blocked(x, y)).length;
        if (n < best.hits) best = { top: t, hits: n };
      }
      top = best.top; hits = best.hits;
    }
    wrap.style.top = `${top}px`;
    placedTop = top; placedClear = clear; placedHits = hits;
    menu.classList.toggle("up", top > window.innerHeight / 2);
  }
  // GitHub finishes its own layout after load and after a width change (its header wraps, the ⋯
  // overflow menus appear), so one measurement 150 ms after the event can land on a control that
  // arrives later (Issue 34). So: measure again as the layout settles, and on the navigation timer
  // re-check that the spot is still clear (a cheap test of the button's own spot only).
  let placedTop = null, placedClear = false, placedHits = 0, fallbackTicks = 0;
  const pts = (top) => {   // a grid every 6 px over the button's area (plus a 4 px margin)
    const w = 28, h = 40, right = document.documentElement.clientWidth;   // clientWidth excludes the scrollbar
    const out = [];
    for (let x = right - w - 4; x <= right - 1; x += 6) for (let y = top - 4; y <= top + h + 4; y += 6) out.push([x, y]);
    return out;
  };
  let placeTimer = 0, settleTimers = [];
  function schedulePlace(settle = true) {
    clearTimeout(placeTimer); placeTimer = setTimeout(place, 150);
    if (!settle) return;
    for (const t of settleTimers) clearTimeout(t);
    settleTimers = [600, 1500, 3000].map(ms => setTimeout(() => { if (menu.hidden) place(); }, ms));
  }
  // When the button is hidden, pending placements are dropped (Issue 49, L2).
  function cancelPlace() {
    clearTimeout(placeTimer);
    for (const t of settleTimers) clearTimeout(t);
    settleTimers = [];
  }
  // A clear spot is re-checked on every tick (one grid at the button's own spot). A "fewest hits"
  // fallback spot is re-counted on every tick too, and moves if more controls now sit under it; and
  // every 8th tick (about 6 s) only the clear-spot search runs again, in case one has opened (Issue 49,
  // L3). The fewest-hits search is left to resize, scroll and navigation: it costs too much to repeat.
  function recheck() {
    if (!host.isConnected || !menu.hidden || document.visibilityState !== "visible") return;
    if (placedTop === null) { place(); return; }
    if (placedClear) {
      if (pts(placedTop).some(([x, y]) => blocked(x, y))) place();
      return;
    }
    if (pts(placedTop).filter(([x, y]) => blocked(x, y)).length > placedHits) { place(); return; }
    if (++fallbackTicks >= 8) {
      fallbackTicks = 0;
      const t = clearSpot();
      if (t !== null) place();
    }
  }
  // A listener gets the Event as its first argument; settle must stay a boolean (Issue 49, L1).
  window.addEventListener("resize", () => schedulePlace());
  // Controls can scroll under a fixed button (sticky headers): re-check after scrolling stops.
  window.addEventListener("scroll", () => { if (menu.hidden) schedulePlace(false); }, { passive: true });

  // ---------- menu behaviour ----------
  function setOpen(open) {
    menu.hidden = !open; fab.setAttribute("aria-expanded", String(open));
    if (open) (useBtn.disabled ? pasteBtn : useBtn).focus();
  }
  fab.addEventListener("click", () => { if (menu.hidden) place(); setOpen(menu.hidden); });
  // Close when focus leaves the button and panel (e.g. Tab past the last item).
  root.addEventListener("focusout", e => { if (!menu.hidden && e.relatedTarget && !root.contains(e.relatedTarget)) setOpen(false); });
  root.addEventListener("keydown", e => { if (e.key === "Escape" && !menu.hidden) { setOpen(false); fab.focus(); } });
  document.addEventListener("click", e => { if (!menu.hidden && !e.composedPath().includes(host)) setOpen(false); });
  useBtn.addEventListener("click", () => {
    if (current?.ref) openStudio(current.owner, current.repo, current.ref, current.refKind);
    setOpen(false);
  });
  pasteBtn.addEventListener("click", () => { paste.hidden = !paste.hidden; if (!paste.hidden) input.focus(); });
  async function openPasted() {
    err.textContent = "";
    const m = LINK_RE.exec(input.value.trim());   // whole string, as the old app's URL check
    if (!m) { err.textContent = "Use a link like https://github.com/owner/repo, …/tree/branch or …/blob/branch/file"; return; }
    const [, owner, repo, rest] = m;
    if (repo === "." || repo === ".." || RESERVED.has(owner.toLowerCase())) { err.textContent = "That isn't a repository link."; return; }
    if (!rest) { openStudio(owner, repo, "HEAD", "default"); setOpen(false); return; }
    let decoded;
    try { decoded = decodeURIComponent(rest); } catch { err.textContent = "That link has a broken escape."; return; }
    let r;
    // Rejects when the extension was reloaded or updated and this page's context is gone (Issue 12, item 2).
    try { r = await chrome.runtime.sendMessage({ type: "resolveRef", owner, repo, rest: decoded }); }
    catch { err.textContent = "The extension was updated. Reload this page and try again."; return; }
    if (!r?.ok || !validRef(r.ref)) { err.textContent = r?.error || "Couldn't find that branch."; return; }
    openStudio(owner, repo, r.ref, r.kind);
    setOpen(false);
  }
  go.addEventListener("click", openPasted);
  input.addEventListener("keydown", e => { if (e.key === "Enter") openPasted(); });
  libBtn.addEventListener("click", () => { window.open(CFG.libraryUrl, "_blank", "noopener"); setOpen(false); });
  hideBtn.addEventListener("click", () => { hiddenForTab = true; setOpen(false); render(); });
  alwaysBtn.addEventListener("click", () => { chrome.storage.local.set({ hidden: true }); setOpen(false); });
  chrome.storage.local.get("hidden").then(v => { alwaysHidden = !!v.hidden; render(); });
  chrome.storage.onChanged.addListener(ch => { if (ch.hidden) { alwaysHidden = !!ch.hidden.newValue; render(); } });

  function render() {
    const show = !!current && !hiddenForTab && !alwaysHidden;
    if (show && !host.isConnected) { document.documentElement.append(host); schedulePlace(); }
    if (!show && host.isConnected) { cancelPlace(); host.remove(); }
    useBtn.disabled = !current?.ref;
    if (current?.ref) sub.textContent = `${current.owner}/${current.repo} @ ${current.ref === "HEAD" ? "default branch" : current.ref}`;
    else if (current?.error) sub.textContent = `${current.owner}/${current.repo}: ${current.error}`;
    else sub.textContent = current ? `${current.owner}/${current.repo}: finding the branch…` : "";
  }

  async function update() {
    // Only the path matters: line anchors (#L10) and query strings don't change owner, repo or ref.
    if (location.pathname === lastPath) return;
    lastPath = location.pathname;
    const token = ++navSeq;
    const p = parsePath(location.pathname);
    if (!isRepoPage(p)) { current = null; render(); return; }
    current = { ...p, ref: null };
    render();
    let next;
    try { next = await resolve(p); } catch (e) { next = { ...p, ref: null, error: String(e?.message || e) }; }
    if (token !== navSeq) return;   // the reader has moved on; a late answer must not overwrite the new page
    current = next;
    render();
    schedulePlace();
  }
  // GitHub navigates without full page loads: check on its events and on a slow timer as a backstop,
  // and re-place the button after each navigation, when the layout may have changed.
  document.addEventListener("turbo:load", () => { lastPath = ""; update(); });
  window.addEventListener("popstate", update);
  setInterval(() => { update(); recheck(); }, 800);
  update();
})();
