// Home page lists (web/src/home/demos.js): the data and how it renders. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DEMOS, TRY_REPOS, liveDemos, studioLink, githubLink, renderDemos, renderTryRepos, WALKTHROUGH_LINK } from "../../src/home/demos.js";
import { parseExtensionParams } from "../../src/studio/scan-opts.js";
import { fakeDocument } from "../chat/fake-dom.js";
import { WEB } from "../helpers.js";

test("every demo shown links to a /w/<id> walkthrough on repo-walkthrough.web.app", () => {
  const live = liveDemos();
  assert.ok(live.length >= 5);
  for (const d of live) {
    assert.match(d.link, WALKTHROUGH_LINK, d.repo);
    const u = new URL(d.link);
    assert.equal(u.protocol, "https:");
    assert.equal(u.hostname, "repo-walkthrough.web.app");
    assert.match(u.pathname, /^\/w\/[A-Za-z0-9]{20}$/, d.repo);
    assert.ok(d.repo && d.language && d.description, d.repo);
  }
  assert.equal(new Set(live.map(d => d.link)).size, live.length, "no link used twice");
});

test("the given links are copied exactly (IDs are case-sensitive)", () => {
  const byRepo = Object.fromEntries(DEMOS.map(d => [d.repo, d.link]));
  assert.equal(byRepo["google/leveldb"], "https://repo-walkthrough.web.app/w/EHnPlEEGVSKniL22yuFz");
  assert.equal(byRepo["google/googletest"], "https://repo-walkthrough.web.app/w/QMtfg3LS9BbQJmDLgV3E");
  assert.equal(byRepo["openai/whisper"], "https://repo-walkthrough.web.app/w/OKMlXfbERob7SrJKsliI");
  assert.equal(byRepo["karpathy/llm.c"], "https://repo-walkthrough.web.app/w/3QEwXfo4fl6i7tMPunZc");
  assert.equal(byRepo["Textualize/rich"], "https://repo-walkthrough.web.app/w/tUqQr5fY8NxgGsHvOuGw");
});

test("an entry whose link is still a placeholder is left out", () => {
  assert.ok(!liveDemos().some(d => d.repo === "rakyll/hey"));
  assert.deepEqual(liveDemos([{ repo: "a/b", language: "Go", description: "x", link: "SOME_LINK" },
                              { repo: "c/d", language: "Go", description: "y", link: "https://evil.example/w/abc" }]), []);
});

test("every Studio link has owner and repo, in the format the Studio reads", () => {
  for (const r of TRY_REPOS) {
    const href = studioLink(r);
    assert.ok(href.startsWith("/studio/?"), href);
    const parsed = parseExtensionParams(href.slice(href.indexOf("?")));
    assert.ok(parsed, href);
    assert.equal(parsed.owner, r.owner);
    assert.equal(parsed.repo, r.repo);
    assert.equal(parsed.ref, "HEAD");
    assert.equal(githubLink(r), `https://github.com/${r.owner}/${r.repo}`);
  }
  assert.deepEqual(TRY_REPOS.map(r => `${r.owner}/${r.repo}`), ["karpathy/nanoGPT", "karpathy/minbpe", "joewalnes/websocketd", "sharkdp/fd"]);
});

test("rendering: demo cards and try-it rows, text only, links in place", () => {
  const { doc } = fakeDocument();
  const ul = doc.createElement("ul");
  assert.equal(renderDemos(ul, doc), liveDemos().length);
  const card = ul.children[0];
  assert.equal(card.className, "demo-card");
  assert.equal(card.byTag("h3")[0].textContent, "google/leveldb");
  assert.equal(card.byClass("lang")[0].textContent, "C++");
  assert.equal(card.byTag("a")[0].getAttribute("href"), "https://repo-walkthrough.web.app/w/EHnPlEEGVSKniL22yuFz");
  assert.equal(card.byTag("a")[0].textContent, "Open walkthrough");
  const tl = doc.createElement("ul");
  assert.equal(renderTryRepos(tl, doc), 4);
  const row = tl.children[3];
  assert.equal(row.byClass("repo-name")[0].textContent, "sharkdp/fd");
  const [gh, gen] = row.byTag("a");
  assert.equal(gh.getAttribute("href"), "https://github.com/sharkdp/fd");
  assert.equal(gh.getAttribute("rel"), "noopener noreferrer");
  assert.equal(gen.textContent, "Generate it");
  assert.equal(gen.getAttribute("href"), "/studio/?owner=sharkdp&repo=fd&ref=HEAD&refkind=default");
  // text, never markup: a description with tags stays text (the fake DOM has no innerHTML at all)
  const x = doc.createElement("ul");
  renderTryRepos(x, doc, [{ owner: "a", repo: "b", language: "Go", description: "<img src=x onerror=alert(1)>" }]);
  assert.equal(x.byTag("img").length, 0);
  assert.equal(x.byClass("repo-desc")[0].textContent, "<img src=x onerror=alert(1)>");
});

test("the home page has the two lists and no cobra card left", () => {
  const html = readFileSync(join(WEB, "index.html"), "utf8");
  assert.ok(html.includes('id="demo-list"') && html.includes('id="try-list"'));
  assert.ok(!/cobra/i.test(html));
  assert.ok(!/D13SKuq7txeEL0KncH6R/.test(html));
  assert.ok(!/innerHTML/.test(readFileSync(join(WEB, "src/home/demos.js"), "utf8").split("\n").filter(l => !l.trim().startsWith("//")).join("\n")));
});
