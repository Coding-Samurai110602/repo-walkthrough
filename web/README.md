# web/: the Phase 2 app

Studio, Viewer and chat on Firebase AI Logic. Start with [../plan.md](../plan.md). The
contract is [../SPEC.md](../SPEC.md), "Phase 2" and "Interfaces (A3)".

```bash
npm ci                 # Node 24.12+ (Firebase 13 declares it)
npm test               # unit tests, the fakes, and a production build check; no network, no AI calls
npm run test:rules     # Firestore rules against the emulator; needs a JDK 21+ (firebase-tools requires it)
npm run dev            # http://localhost:5173/dev/?fake=data,location,answerer
```

| Path | What | Owner |
|---|---|---|
| `src/firebase/` | the only Firebase init: App Check first, then `ai`, `db`, `auth`, `rc`, `ready()`, `setting()`, `cloudModel()` | Abhishek |
| `src/ai/` | `checkCitation`, `classifyError`, `usageOf`, `AnswerError`; later the Studio's generation core | Abhishek |
| `src/fakes/` | fakes for every interface; dev and tests only, never in a production build | Abhishek |
| `dev/`, `src/dev/` | the dev page: Firebase status, settings, sample and fixture data, a fake-location panel, the `#chat-slot` mount point | Abhishek |
| `public/dev-data/` | the sample walkthrough (dropped from production builds) | Abhishek |
| `scanner-fixtures/` | the Python scanner's maps, the JS scanner's oracle | Abhishek |
| `src/ondevice/`, `src/retrieval/`, `src/chat/` | Ashish's part | Ashish |

**App Check on localhost.** The debug token is per browser and per origin, so `localhost:5173`
(the dev server) and `localhost:8080` (the spike) each print their own `AppCheck debug token` in the
DevTools console on first load. Register each one in the Firebase console (App Check → Apps → ⋮ →
Manage debug tokens). Never commit or paste a token.
