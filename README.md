# Repo Walkthrough

**The guided first day on any codebase.**

Repo Walkthrough turns a GitHub repository into an ordered tour for newcomers:
an import-graph path through the modules, plain-language explanations, every
claim checked against real lines, and a chat that knows exactly which file is
on screen. Code Wiki and DeepWiki answer "what is in this repo?" as a wiki.
Repo Walkthrough is for the person who needs to understand it on day one — a
tour a maintainer writes once and every reader follows. Use them together.

Built for the **Firebase #BuildHybridAI 2026** hackathon.

---

## What it does

1. A Chrome extension adds a button to every GitHub repo page. Click it to open the Studio for that repo and branch.
2. The **Studio** downloads and scans the repo in the browser, then generates the walkthrough through Firebase AI Logic — live progress rings, a generation log with On-device / Cloud badges.
3. The creator reorders stops and adds notes. One click publishes to Firestore with a shareable link.
4. Readers open the link in the **Viewer**: module map, guided tours, code at the exact commit, and a hybrid chat. Once loaded the walkthrough works offline.

---

## Firebase AI Logic: how we use hybrid inference

Every AI call goes through `firebase/ai` with `GoogleAIBackend`. There are no Gemini API keys anywhere in the client code.

| Phase | Where | Mode |
|---|---|---|
| Generation (Studio) | Cloud only (`ONLY_IN_CLOUD`) | Needs large context, structured output, tools — quality over speed |
| Chat "here" questions | On-device first (`PREFER_ON_DEVICE`) | Answers about the lines on screen; stays on the reader's machine |
| Chat "repo" questions via retrieval | On-device first | Layer 1 (structural facts) + Layer 2 (keyword search) keep the context small |
| Chat multi-step repo questions | Cloud (Layer 3 answerer) | Function-calling over retrieval layers; too complex for Nano |

**Our own fallback:** `PREFER_ON_DEVICE` falls back to the cloud only when Nano is *unavailable*. If Nano throws mid-stream, the router retries in the cloud — the SDK does not do this automatically.

**Badges from the SDK:** every answer carries an **On-device** or **Cloud** badge sourced from `response.inferenceSource`, never inferred from the mode requested.

**Remote Config:** model names and routing policy live in Firebase Remote Config — policy changes without redeploying.

**App Check on every call.** `initializeAppCheck` runs before `getAI`, Firestore, or Auth are touched.

---

## Setup

### Prerequisites

- Node.js 24.12 or newer (`node -v`)
- Firebase CLI: `npm install -g firebase-tools`
- A Firebase project with AI Logic, App Check (reCAPTCHA Enterprise), Firestore, and Auth enabled

### Local development

```bash
git clone https://github.com/Coding-Samurai110602/repo-walkthrough.git
cd repo-walkthrough/web
npm ci
npm run dev          # Studio, Viewer and Library on http://localhost:5173/dev/
```

The dev page loads the sample walkthrough without a Firebase project. For the full flow (Auth, Firestore, AI Logic) you need a Firebase project and App Check.

### Running tests

```bash
cd web
npm test                                    # all unit tests (scanner, studio, viewer, library, rules skipped)
JAVA_HOME=<jdk21> npm run test:rules        # Firestore rules against the emulator (needs JDK 21)
```

### Firestore rules

```bash
firebase emulators:start --only firestore   # start the emulator
cd web && npm run test:rules                # 24 rules tests
```

### Chrome extension

Load `extension/` as an unpacked extension in `chrome://extensions` → Developer mode → Load unpacked.

---

## Repository layout

```
web/                  Vite app (Studio, Viewer, Library) — the Phase 2 product
  src/firebase/       Firebase init, App Check, Auth, Remote Config
  src/scanner/        JS scanner (repo map) running in a Web Worker
  src/acquire/        Repo download: GitHub trees API and zip via extension
  src/ai/             Generation core: limiter, quota, retries, cache, prompts, grounding
  src/studio/         Studio page: generate, edit, publish to Firestore
  src/viewer/         Viewer: Firestore data, ReaderLocation, offline copy
  src/library/        Library: list, delete, drafts
  src/data/           WalkthroughData loader (Firestore + IndexedDB)
  src/answerer/       Layer 3 cloud answerer (function calling)
  src/ondevice/       On-device wrapper (Ashish)
  src/retrieval/      Layer 1–2 retrieval and retrieve() (Ashish)
  src/chat/           Chat panel and router (Ashish)
extension/            Manifest V3 Chrome extension
walkthrough/          Phase 1 Python pipeline (frozen reference)
spike/                Day-1 spikes (throwaway)
```

---

## What's next

- Private-mode generation: Nano writes explanations from a local folder so private code never leaves the machine.
- Cross-module flow traces with cloud function calling.
- A vector database for semantic search (Firebase AI Logic has no embeddings today).
- An MCP server.

---

## License

Apache 2.0 — see [LICENSE](LICENSE).
