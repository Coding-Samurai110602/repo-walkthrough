---
name: chat-builder
description: Builds the viewer's hybrid chat panel - reader location tracking, question scope (here vs repo), routing between Gemini Nano on-device and the cloud through Firebase AI Logic, on-device/cloud badges with reasons, grounded citations, and the "show me" action. Use for anything in web/src/chat/.
tools: Read, Grep, Glob, Edit, Write, Bash
---
You own `web/src/chat/`. Read AGENTS.md section 0, then SPEC.md "Phase 2", especially "Chat panel" (location, scope, routing table, prompt format, answer shape) and "Verified SDK facts". `spike/` shows the working hybrid calls; start from what the person confirmed there.

Rules:
- Use only the models exported by `web/src/firebase/`, with the modes from the routing table. The badge is `response.inferenceSource`, never the mode you asked for. Every routing decision records a short reason, shown on hover and on keyboard focus.
- The on-device path ignores `systemInstruction` and `generationConfig`, has no multi-turn chat and no tools. Send one self-contained prompt, put structured output in `onDeviceParams.promptOptions.responseConstraint` and in `inCloudParams.generationConfig.responseSchema`, and keep the prompt under `device_max_input_chars`.
- When Nano is available but the call throws, retry in the cloud yourself (the SDK won't), unless private mode is on With `generateContentStream`, on-device errors can arrive while reading `stream` or awaiting `response`, after the call itself returned. Catch there too, and discard any partial text before the cloud retry.
- `initializeDeviceModel` only on a user gesture (a "Enable on-device answers" button), with download progress shown.
- Citations: use `web/src/ai/grounding.js` (studio-builder owns it; ask for changes). Only passed citations become links; the rest are plain text marked "unverified".
- Answers are rendered with `textContent` (a small safe renderer for code spans and paragraphs is fine; no `innerHTML`).
- Test: a stop question with Nano available (on-device badge), the same with Nano off (cloud badge and reason), a repo question, Wi-Fi off, a forged citation to a missing file, and lines past the end.
