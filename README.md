# Repo Walkthrough

**A guided, verified first day on any codebase.**

[Live app](https://repo-walkthrough.web.app) · [Demo video](https://youtu.be/td7yP3jowkY) · [Chrome extension](https://github.com/Coding-Samurai110602/repo-walkthrough/releases/download/v1.0.0/repo-walkthrough-extension.zip)

[![Watch the demo](https://img.youtube.com/vi/td7yP3jowkY/maxresdefault.jpg)](https://youtu.be/td7yP3jowkY)

## What it is

Day one on an unfamiliar repository is slow: hundreds of files, and no idea where to
start or how they fit together.

Repo Walkthrough turns any GitHub repository into a guided, verified tour — an ordered
path through the modules computed from the import graph, plain-language explanations
with **every claim checked against real lines**, notes from someone who knows the code,
and a chat that knows exactly which file is on screen. It comes as a **web app** (a
Studio to create walkthroughs, a Viewer to read them) and a **Chrome extension** that
adds a button to every GitHub repo page.

All inference runs through **Firebase AI Logic**. The chat prefers **Gemini Nano
on-device** in Chrome and falls back to **cloud Gemini** when Nano is unavailable or
fails mid-stream; generation is cloud-only for quality. **Private mode** keeps questions
on the reader's machine, **offline mode** answers from saved summaries, and every
citation is **checked by code** before it becomes a link. Each answer carries an
On-device / Cloud badge straight from the SDK's `inferenceSource`.

Built on Firebase: **App Check** (reCAPTCHA Enterprise), **Remote Config**, **Firestore**, **Authentication**, and **Hosting**.

## Screenshots

![The Studio generating a walkthrough](docs/screenshots/studio-generating-3x2.jpg)
*The Studio: one click from GitHub, then Gemini via Firebase AI Logic writes the walkthrough.*

![The module map](docs/screenshots/map-2d-3x2.jpg)
*The map: arrows show what each file imports; the chat answers about the code on screen.*

![An on-device chat answer on a tour stop](docs/screenshots/chat-on-device-full.jpg)
*A tour stop: exact lines highlighted, and an On-device answer from Gemini Nano.*

## Demo walkthroughs

- [google/leveldb](https://repo-walkthrough.web.app/w/EHnPlEEGVSKniL22yuFz) — C++ · Google's fast key-value storage library
- [google/googletest](https://repo-walkthrough.web.app/w/QMtfg3LS9BbQJmDLgV3E) — C++ · Google's C++ testing and mocking framework
- [openai/whisper](https://repo-walkthrough.web.app/w/OKMlXfbERob7SrJKsliI) — Python · Speech recognition: audio in, text out
- [karpathy/llm.c](https://repo-walkthrough.web.app/w/3QEwXfo4fl6i7tMPunZc) — C/CUDA · Training GPT-2 in plain C
- [Textualize/rich](https://repo-walkthrough.web.app/w/tUqQr5fY8NxgGsHvOuGw) — Python · Rich text and beautiful formatting in the terminal

## Build and run

Prerequisites: **Node 24.12+** and the **Firebase CLI**.

```bash
git clone https://github.com/Coding-Samurai110602/repo-walkthrough.git
cd repo-walkthrough/web
npm ci
npm run dev       # dev server on http://localhost:5173
npm run build     # production build to web/dist
```

A Firebase project is needed for the live app: **AI Logic**, **App Check** with
reCAPTCHA Enterprise, **Firestore**, and **Authentication** (Hosting for deploys). See
[docs/firebase-setup.md](docs/firebase-setup.md).

The Chrome extension:

1. Download the [release zip](https://github.com/Coding-Samurai110602/repo-walkthrough/releases/download/v1.0.0/repo-walkthrough-extension.zip) and unzip it.
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and select the unzipped folder.

## Testing

```bash
cd web
npm test            # unit tests, the fakes, and a production build check
npm run test:rules  # Firestore security rules against the emulator (needs JDK 21+)
```

To try the on-device answers: use Chrome with the **"Prompt API for Gemini Nano"** flag
enabled, open a walkthrough, and ask the chat a question. Turn Wi-Fi off, or switch on
**Private mode**, to force answers to stay on-device.

## License

Apache-2.0 (see [LICENSE](LICENSE)).
