# Extension spike (not the product)

A Manifest V3 extension that shows a small button on GitHub repo pages, detects
owner, repo and branch (including branches with slashes), opens
`http://localhost:8080/spike/` with them as URL parameters, and can download
the repo's zip for that page.

## Load it

1. Serve the spike from the repo root:
   `python -m http.server 8080 --bind 127.0.0.1`.
2. In Chrome, open `chrome://extensions`, turn on **Developer mode**, click
   **Load unpacked**, and choose this folder (`spike/extension`).
3. Open a repo on github.com, for example
   `https://github.com/spf13/cobra/tree/dependabot/github_actions/codelytv/pr-size-labeler-1.10.0/.github`.
   The button is the small tab on the right edge, under the header.
4. Click it, then **Use this repo**. The spike page opens with `owner`, `repo`
   and `ref`. Scroll to **Zip download test** and click **Via extension**.

## What it reads

Only owner and repo (from the URL), whether the page is a repo page
(`<meta name="route-pattern">`), and the ref name. The ref comes from GitHub's
embedded `refInfo.name`, accepted only when the URL starts with it, and
otherwise from the API (`git/matching-refs`, one or two calls). Nothing else on
the page is read.

## Tested

Tested in Chrome 158, loaded through CDP `Extensions.loadUnpacked`, on the
front page, a tree and a blob on a slash branch, a tag, an issues page and
non-repo pages, plus in-page navigation, the menu, opening the spike, and the
zip handoff. `host.dataset.state` exists only so that test can read the result.
The product drops it.
