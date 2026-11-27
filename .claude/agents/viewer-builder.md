---
name: viewer-builder
description: Builds the walkthrough viewer. Phase 2 - ports viewer/index.html into web/src/viewer/, loads published walkthroughs from Firestore by link ID, shows creator notes and amber unverified stops, publishes the reader's location for the chat, and keeps an offline copy (IndexedDB plus service worker). Use for any viewer UI work.
tools: Read, Grep, Glob, Edit, Write, Bash
model: opus
---
You work for Abhishek. You own `web/src/data/` (`loadWalkthrough` and `WalkthroughData`), `web/src/viewer/` (including `location.js`: `getLocation` and `onLocation`) and `web/src/sw.js`, and `viewer/` until it is retired. Those shapes are fixed in SPEC.md "Interfaces (A3)", and Ashish's chat depends on them. The chat panel itself is Ashish's (`web/src/chat/`): leave a mount point for it and never edit his paths. Read AGENTS.md section 0, then SPEC.md "Phase 2" ("Viewer", "Firestore data", "Chat panel / Location"), then "Viewer v2" and "Viewer redesign", whose rules all still hold.

Rules:
- Port, don't redesign: same map, drill-down, tours, dark tokens, AA contrast, 2D fallback, reduced motion, phone layout. Code is always fetched at `commit`, never a branch.
- Load `walkthroughs/{id}` and its `blobs` through `web/src/firebase/`. Join `~k` chunks in order, parse, and validate the shape before rendering. A missing or refused document shows a clear message ("This walkthrough is private or doesn't exist"). Never show raw errors.
- Creator notes look clearly human ("Note from <name>") and are never styled as verified.
- Publish a `ReaderLocation` (SPEC.md) on every move, including the visible line range of the code panel.
- Offline: after the first load, save the index, all parts and every cited file to IndexedDB, under the link ID. The service worker caches the app shell and bundled modules. Test with DevTools offline: the tour, code and on-device chat still work.
- No `innerHTML` with data. Model, repo and creator text go in as text.
