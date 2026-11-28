// Repo Walkthrough extension spike: content script on https://github.com/* only.
// Reads nothing from the page except owner, repo and ref:
//   - owner and repo from the URL path;
//   - whether this is a repo page from <meta name="route-pattern"> (GitHub's own route);
//   - on /tree/ and /blob/ pages, the ref from the "refInfo":{"name":"..."} entry in GitHub's
//     embedded page data, accepted only if the URL path really starts with that name at a segment
//     boundary (so stale data after in-page navigation is never trusted) and it passes validRef;
//     otherwise from the GitHub API through the background worker;
//   - on every other repo page (front page, issues, ...): HEAD, the default branch. No page data.
// All UI is built with DOM calls inside a closed shadow root; page data never goes in as HTML.
(() => {
  const STUDIO_URL = "http://localhost:8080/spike/";   // the hosted Studio in the product
  const OWNER_RE = /^[A-Za-z0-9-]{1,39}$/;
  const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;
  const LINK_RE = /^https:\/\/github\.com\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?(?:\/tree\/([^?#\s]{1,1024}?))?\/?$/;
  const REF_INFO_RE = /"refInfo":\{"name":"((?:[^"\\]|\\.){1,300})"/;

  let hiddenForTab = false, alwaysHidden = false, current = null, lastHref = "";

  // ---------- reading owner, repo and ref ----------
  const SHA_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
  // Same subset of git check-ref-format as the background worker.
  function validRef(ref) {
    if (typeof ref !== "string" || ref.length < 1 || ref.length > 255) return false;
    if (ref === "HEAD" || SHA_RE.test(ref)) return true;
    if (/[\x00-\x20\x7f~^:?*[\\]/.test(ref)) return false;
    if (ref.includes("..") || ref.includes("@{") || ref.includes("//")) return false;
    if (ref.startsWith("/") || ref.endsWith("/") || ref.endsWith(".")) return false;
    return ref.split("/").every(x => x.length > 0 && !x.startsWith(".") && !x.endsWith(".lock"));
  }

  function parsePath(pathname) {
    let parts;
    try { parts = pathname.split("/").filter(Boolean).map(decodeURIComponent); } catch { return null; }
    if (parts.length < 2) return null;
    const [owner, repo, kind, ...rest] = parts;
    if (!OWNER_RE.test(owner) || !REPO_RE.test(repo) || repo === "." || repo === "..") return null;
    return { owner, repo, kind: kind === "tree" || kind === "blob" ? kind : null,
             rest: (kind === "tree" || kind === "blob") ? rest.join("/") : "" };
  }
  function isRepoPage() {
    const m = document.querySelector('meta[name="route-pattern"]');
    return !!m && /^\/(?::user_id|\$owner)\/(?::repository|\$repo)(?:\/|\(|$)/.test(m.content || "");
  }
  function refFromPage(rest) {
    for (const s of document.querySelectorAll('script[type="application/json"][data-target="react-app.embeddedData"]')) {
      const m = REF_INFO_RE.exec(s.textContent || "");
      if (!m) continue;
      let name;
      try { name = JSON.parse('"' + m[1] + '"'); } catch { continue; }
      if (validRef(name) && (rest === name || rest.startsWith(name + "/"))) return name;
    }
    return null;
  }
  async function resolve() {
    const p = parsePath(location.pathname);
    if (!p || !isRepoPage()) return null;
    if (!p.kind) return { ...p, ref: "HEAD", refKind: "default", via: "default branch (HEAD)" };
    const name = refFromPage(p.rest);
    if (name) return { ...p, ref: name, refKind: "unknown", via: "page data" };
    const r = await chrome.runtime.sendMessage({ type: "resolveRef", owner: p.owner, repo: p.repo, rest: p.rest });
    if (r?.ok && validRef(r.ref)) return { ...p, ref: r.ref, refKind: r.kind, via: r.via };
    return { ...p, ref: null, error: r?.error || "could not resolve the branch" };
  }

  function openStudio(owner, repo, ref, refKind, extra) {
    const u = new URL(STUDIO_URL);
    u.searchParams.set("owner", owner);
    u.searchParams.set("repo", repo);
    u.searchParams.set("ref", ref);
    u.searchParams.set("refkind", refKind || "unknown");
    u.searchParams.set("ext", chrome.runtime.id);   // lets the page ask this extension for the zip
    for (const [k, v] of Object.entries(extra || {})) u.searchParams.set(k, v);
    window.open(u.toString(), "_blank", "noopener");
  }

  // ---------- UI ----------
  const host = document.createElement("div");
  host.id = "repo-walkthrough-spike";
  const root = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = `
    :host { all: initial; }
    .wrap { position: fixed; top: 112px; right: 0; z-index: 2147483000;
      font: 14px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; }
    .fab { width: 28px; height: 40px; border-radius: 10px 0 0 10px; border: 1px solid #8E9A95; border-right: 0;
      background: #161D21; color: #E6EAE8; cursor: pointer; display: grid; place-items: center; padding: 0;
      box-shadow: 0 2px 8px rgba(0,0,0,.25); }
    .fab:hover { background: #1D262B; }
    .fab:focus-visible, button:focus-visible, input:focus-visible { outline: 2px solid #5B8CFF; outline-offset: 2px; }
    .menu { position: absolute; top: 0; right: 36px; width: 280px; background: #161D21; color: #C9D1CD;
      border: 1px solid #8E9A95; border-radius: 16px; padding: 8px; box-shadow: 0 8px 24px rgba(0,0,0,.35); }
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
  fab.setAttribute("aria-label", "Repo Walkthrough"); fab.setAttribute("aria-haspopup", "menu");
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
  menu.className = "menu"; menu.hidden = true; menu.setAttribute("role", "menu");
  const title = document.createElement("div"); title.className = "title"; title.textContent = "Repo Walkthrough";
  const sub = document.createElement("div"); sub.className = "sub";
  const mk = (label) => { const b = document.createElement("button"); b.type = "button"; b.className = "item";
    b.setAttribute("role", "menuitem"); b.textContent = label; return b; };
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

  function setOpen(open) {
    menu.hidden = !open; fab.setAttribute("aria-expanded", String(open));
    if (open) (useBtn.disabled ? pasteBtn : useBtn).focus();
  }
  fab.addEventListener("click", () => setOpen(menu.hidden));
  root.addEventListener("keydown", e => {
    if (e.key === "Escape" && !menu.hidden) { setOpen(false); fab.focus(); }
  });
  document.addEventListener("click", e => { if (!menu.hidden && !e.composedPath().includes(host)) setOpen(false); });

  useBtn.addEventListener("click", () => {
    if (current?.ref) openStudio(current.owner, current.repo, current.ref, current.refKind, { via: current.via });
    setOpen(false);
  });
  pasteBtn.addEventListener("click", () => { paste.hidden = !paste.hidden; if (!paste.hidden) input.focus(); });
  async function openPasted() {
    err.textContent = "";
    const m = LINK_RE.exec(input.value.trim());   // whole string, as the old app's URL check
    if (!m) { err.textContent = "Use a link like https://github.com/owner/repo or …/tree/branch"; return; }
    const [, owner, repo, rest] = m;
    if (repo === "." || repo === "..") { err.textContent = "That isn't a repository link."; return; }
    if (!rest) { openStudio(owner, repo, "HEAD", "default", { via: "pasted link" }); setOpen(false); return; }
    let decoded;
    try { decoded = decodeURIComponent(rest); } catch { err.textContent = "That link has a broken escape."; return; }
    const r = await chrome.runtime.sendMessage({ type: "resolveRef", owner, repo, rest: decoded });
    if (!r?.ok) { err.textContent = r?.error || "Couldn't find that branch."; return; }
    openStudio(owner, repo, r.ref, r.kind, { via: "pasted link, " + r.via });
    setOpen(false);
  }
  go.addEventListener("click", openPasted);
  input.addEventListener("keydown", e => { if (e.key === "Enter") openPasted(); });
  libBtn.addEventListener("click", () => {
    const u = new URL(STUDIO_URL); u.searchParams.set("view", "library"); u.searchParams.set("ext", chrome.runtime.id);
    window.open(u.toString(), "_blank", "noopener"); setOpen(false);
  });
  hideBtn.addEventListener("click", () => { hiddenForTab = true; setOpen(false); render(); });
  alwaysBtn.addEventListener("click", () => { chrome.storage.local.set({ hidden: true }); setOpen(false); });
  chrome.storage.local.get("hidden").then(v => { alwaysHidden = !!v.hidden; render(); });
  chrome.storage.onChanged.addListener(ch => { if (ch.hidden) { alwaysHidden = !!ch.hidden.newValue; render(); } });

  function render() {
    // Only on repo pages (current is null elsewhere), and never once the reader hid it.
    const show = !!current && !hiddenForTab && !alwaysHidden;
    if (show && !host.isConnected) document.documentElement.append(host);
    if (!show && host.isConnected) host.remove();
    useBtn.disabled = !current?.ref;
    if (current?.ref) {
      useBtn.textContent = "Use this repo";
      sub.textContent = `${current.owner}/${current.repo} @ ${current.ref === "HEAD" ? "default branch" : current.ref}`;
    } else if (current?.error) {
      sub.textContent = `${current.owner}/${current.repo}: ${current.error}`;
    } else {
      sub.textContent = "Not a repository page";
    }
    host.dataset.state = JSON.stringify(current || null);  // spike only: lets the automated test read the result
  }

  async function update() {
    if (location.href === lastHref) return;
    lastHref = location.href;
    const p = parsePath(location.pathname);
    // Hide entirely on pages that aren't repos, as the contract asks.
    if (!p || !isRepoPage()) { current = null; if (host.isConnected) host.remove(); return; }
    current = { ...p, ref: null };
    try { current = await resolve(); } catch (e) { current = { ...p, ref: null, error: String(e.message || e) }; }
    render();
  }
  // GitHub navigates without full page loads; check on its events and on a slow timer as a backstop.
  document.addEventListener("turbo:load", () => { lastHref = ""; update(); });
  window.addEventListener("popstate", update);
  setInterval(update, 800);
  update();
})();
