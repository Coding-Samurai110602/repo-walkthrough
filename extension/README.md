# Repo Walkthrough: Chrome extension

A small button on GitHub repo pages that opens Repo Walkthrough for the repo and branch you're
looking at. The hosted site does all the work; the extension only finds the repo and branch, and
downloads the repo's zip for the Studio (pages can't fetch GitHub's zips themselves).

## Load it (judges and developers)

1. Download or clone this repository.
2. In Chrome, open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the `extension/` folder.
4. Open any public repo on github.com. The button is a small tab on the right edge of the page.
   Click it, then **Use this repo**.

For local development against `npm run dev` (localhost:5173), run `node extension/make-dev.mjs` and
load `extension-dev/` instead. It is the same code, with localhost settings. Both builds share the
extension ID, so load one at a time.

## What it can do, and nothing more

- **Permissions:** `storage` (remembers "Always hide"); host access to `api.github.com` (resolving a
  branch name that contains slashes, at most 2 calls) and `codeload.github.com` (the repo's zip). A
  content script runs on `github.com` only.
- **Reads from GitHub pages:** only the owner and repo (from the URL), and the branch name (from
  GitHub's own page data, used only if the URL confirms it). It also checks where GitHub's buttons
  are, so it never covers one. It reads no code, no names and no tokens, and sends nothing anywhere
  except to the hosted Studio, as URL parameters.
- **Talks to:** only `repo-walkthrough.web.app` and `repo-walkthrough.firebaseapp.com` may ask it
  for a zip (`externally_connectable`). It fetches without cookies, so private repos are never
  downloaded.
- All code is in this folder: no remote code and no `eval`.

The extension ID is pinned by the public key in `manifest.json`:
`mfbppkifhhnmgaidcbgncfdohnehhfcb`. A Chrome Web Store version would get its own ID.

## Tested

Tested in Chrome 158, loaded unpacked through CDP `Extensions.loadUnpacked`, signed out, on:
- repo front, tree, blob, tag and issues pages, including a branch with slashes in its name;
- in-page navigation;
- topic, user and reserved pages (no button);
- widths of 1280, 1024, 800, 600 and 400 px, where the button covers none of GitHub's controls;
- the menu, and the zip handoff to an allowed page.

Signed-in pages still need a manual check (see `plan.md` fix list).
