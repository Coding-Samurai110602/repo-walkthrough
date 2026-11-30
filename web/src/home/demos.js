// Home page lists: the demo walkthroughs and the "Try it yourself" repos. Edit the two arrays below to
// change what the home page shows; nothing else needs to change. Rendered with DOM calls and
// textContent only, never innerHTML.

/** Published walkthroughs. An entry whose link isn't a real /w/<id> URL (a placeholder) is left out. */
export const DEMOS = [
  { repo: "google/leveldb", language: "C++", description: "Google's fast key-value storage library",
    link: "https://repo-walkthrough.web.app/w/EHnPlEEGVSKniL22yuFz" },
  { repo: "google/googletest", language: "C++", description: "Google's C++ testing and mocking framework",
    link: "https://repo-walkthrough.web.app/w/QMtfg3LS9BbQJmDLgV3E" },
  { repo: "openai/whisper", language: "Python", description: "Speech recognition: audio in, text out",
    link: "https://repo-walkthrough.web.app/w/OKMlXfbERob7SrJKsliI" },
  { repo: "karpathy/llm.c", language: "C/CUDA", description: "Training GPT-2 in plain C",
    link: "https://repo-walkthrough.web.app/w/3QEwXfo4fl6i7tMPunZc" },
  { repo: "Textualize/rich", language: "Python", description: "Rich text and beautiful formatting in the terminal",
    link: "https://repo-walkthrough.web.app/w/tUqQr5fY8NxgGsHvOuGw" },
  { repo: "rakyll/hey", language: "Go", description: "A tiny HTTP load generator", link: "HEY_LINK" },
];

/** Repos that generate well, each with a Studio link that pre-fills it (the extension's own format). */
export const TRY_REPOS = [
  { owner: "karpathy", repo: "nanoGPT", language: "Python", description: "A small, readable GPT trainer" },
  { owner: "karpathy", repo: "minbpe", language: "Python", description: "How LLM tokenizers work" },
  { owner: "joewalnes", repo: "websocketd", language: "Go", description: "Turn any program into a WebSocket server" },
  { owner: "sharkdp", repo: "fd", language: "Rust", description: "A fast, friendly alternative to find" },
];

export const WALKTHROUGH_LINK = /^https:\/\/repo-walkthrough\.web\.app\/w\/[A-Za-z0-9]+$/;

/** The demos with a real link, in order. */
export function liveDemos(list = DEMOS) {
  return list.filter(d => d && typeof d.link === "string" && WALKTHROUGH_LINK.test(d.link));
}

/** The Studio, pre-filled with a repo at its default branch, as the extension opens it. */
export function studioLink({ owner, repo }) {
  const q = new URLSearchParams({ owner, repo, ref: "HEAD", refkind: "default" });
  return `/studio/?${q.toString()}`;
}
export function githubLink({ owner, repo }) {
  return `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}

function el(doc, tag, attrs = {}, ...kids) {
  const e = doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "text") e.textContent = v;
    else if (k === "class") e.className = v;
    else e.setAttribute(k, v);
  }
  for (const k of kids) if (k) e.append(k);
  return e;
}

/** Fills the demo grid: name, language, one line, and an "Open walkthrough" link per card. */
export function renderDemos(listEl, doc = document, list = DEMOS) {
  const items = liveDemos(list).map(d => el(doc, "li", { class: "demo-card" },
    el(doc, "h3", { text: d.repo }),
    el(doc, "span", { class: "lang", text: d.language }),
    el(doc, "p", { text: d.description }),
    el(doc, "a", { class: "button primary", href: d.link, text: "Open walkthrough",
                   "aria-label": `Open the ${d.repo} walkthrough` })));
  listEl.replaceChildren(...items);
  return items.length;
}

/** Fills "Try it yourself": name, language, one line, a GitHub link and a "Generate it" link per row. */
export function renderTryRepos(listEl, doc = document, list = TRY_REPOS) {
  const items = list.map(r => {
    const name = `${r.owner}/${r.repo}`;
    return el(doc, "li", { class: "repo-row" },
      el(doc, "span", { class: "repo-name", text: name }),
      el(doc, "span", { class: "lang", text: r.language }),
      el(doc, "span", { class: "repo-desc", text: r.description }),
      el(doc, "span", { class: "repo-actions" },
        el(doc, "a", { class: "button", href: githubLink(r), target: "_blank", rel: "noopener noreferrer",
                       text: "GitHub", "aria-label": `${name} on GitHub (opens in a new tab)` }),
        el(doc, "a", { class: "button primary", href: studioLink(r), text: "Generate it",
                       "aria-label": `Generate a walkthrough of ${name} in the Studio` })));
  });
  listEl.replaceChildren(...items);
  return items.length;
}
