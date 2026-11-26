# Firebase setup for Repo Walkthrough (Phase 2)

Console steps to do once. Menu names are from the Firebase docs as of
2026-11-25. If the console wording differs, follow the closest match and note
it here. Everything works on the no-cost **Spark** plan. Cloud Storage is the
exception: it now needs Blaze, so we don't use it.

## 1. Create the project

1. Open <https://console.firebase.google.com> and choose **Create a project**
   (or **Add project**).
2. Name it, for example `repo-walkthrough`. Write down the **project ID** it
   shows, because it becomes the `<id>.web.app` address.
3. Google Analytics: turn it off. We don't need it.

## 2. Turn on Firebase AI Logic with the Gemini Developer API

1. In the left menu, open **AI Services → AI Logic** and click **Get started**.
2. Choose the **Gemini Developer API** (not the Agent Platform / Vertex AI
   option) and follow the guided steps. This enables
   `generativelanguage.googleapis.com` and `firebasevertexai.googleapis.com`.
   No Gemini API key goes into our code: Firebase holds it on the server side.
3. Optional, recommended: open <https://aistudio.google.com/rate-limit> with the
   same Google account and project, and note the free-tier RPM and
   requests-per-day for `gemini-3.5-flash-lite`. The docs don't publish these
   numbers, and the Studio's quota pause depends on them.

Docs: <https://firebase.google.com/docs/ai-logic/get-started?platform=web&api=dev>

## 3. Register the web app

1. **Project settings** (gear icon) → **General** → **Your apps** → the web
   icon **`</>`**.
2. Nickname: `walkthrough-web`. Tick **Also set up Firebase Hosting**.
3. Copy the `firebaseConfig` object it shows into `spike/firebase-config.js`,
   replacing the placeholders. These values are not secret. Firebase documents
   them as safe in client code when they're used only with Firebase APIs.

## 4. App Check

App Check is required. Firebase already **auto-enforces** it for AI Logic in
every project (since Nov 2, 2026), so AI calls fail without it.

**For the hosted site (reCAPTCHA Enterprise):**
1. Google Cloud console → **Security → reCAPTCHA** (same project) →
   **Create key**. Type **Web**. Domains: `<project-id>.web.app` and
   `<project-id>.firebaseapp.com`. Do **not** add `localhost`, and leave **Use
   checkbox challenge** unticked (score-based).
2. Firebase console → **Security → App Check → Apps** → your web app →
   **reCAPTCHA Enterprise** → paste the site key → **Save**.
3. Put the site key in `spike/firebase-config.js` as
   `RECAPTCHA_ENTERPRISE_SITE_KEY`. It's a public key, not a secret.

**For localhost (debug token):**
1. Serve the spike (section 8) and open it in Chrome. On `localhost`, the spike
   sets `self.FIREBASE_APPCHECK_DEBUG_TOKEN = true`.
2. Open DevTools → **Console** and copy the line
   `AppCheck debug token: "…"`.
3. Firebase console → **Security → App Check → Apps** → your web app → **⋮**
   → **Manage debug tokens** → **Add debug token** → paste it → **Save**.
4. Never put that token in a file. It stays in your browser's storage.

**Enforcement:**
- **App Check → APIs → Firebase AI Logic** should show **Enforced**. If it
  doesn't, click it → **Set up** → Baseline protection **Enforced** → Replay
  protection **Disabled** for now.
- Leave Cloud Firestore **unenforced** until its metrics show verified requests.
  We switch it on before submission.

Docs: <https://firebase.google.com/docs/ai-logic/app-check>,
<https://firebase.google.com/docs/app-check/web/debug-provider>,
<https://firebase.google.com/docs/app-check/web/recaptcha-enterprise-provider>

## 5. Firestore

1. **Databases & Storage → Firestore Database → Create database**.
2. Edition: Standard. Location: `nam5 (United States)`. You can't change the
   location later.
3. Start in **production mode** (deny all). We deploy real rules from
   `firestore.rules`.

## 6. Authentication

1. **Security → Authentication → Get started → Sign-in method → Google →
   Enable**. Choose a support email and save.
2. **Settings → Authorized domains:** check that `localhost`,
   `<project-id>.web.app` and `<project-id>.firebaseapp.com` are listed.

## 7. Hosting and the Firebase CLI

1. Install the CLI: `npm install -g firebase-tools`. Node 24 is already on this
   machine. Then run `firebase login`.
2. Don't run `firebase init` yet. The firebase-builder creates `firebase.json`
   and `.firebaserc` in the build step. All it needs from you is the project ID.

Docs: <https://firebase.google.com/docs/hosting/quickstart>

## 8. Chrome for on-device inference (Gemini Nano)

1. Desktop Chrome, up to date (`chrome://settings/help`). Chrome's docs give
   **148+** for the Prompt API on web pages. Firebase's guide says **139+**.
2. Hardware: Windows 10/11, macOS 13+, Linux or Chromebook Plus; **22 GB free**
   on the Chrome profile's disk; a GPU with **more than 4 GB VRAM**, or **16 GB
   RAM and 4+ cores**; an unmetered connection for the first download.
3. If on-device shows as unavailable, set
   `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input` to **Enabled**
   and restart. Firebase's localhost guide asks for this flag.
4. Check `chrome://on-device-internals` (Model status), or run
   `await LanguageModel.availability()` in DevTools. You want `"available"`.
   `"downloadable"` means the spike's **Prepare on-device model** button will
   download it.

Docs: <https://firebase.google.com/docs/ai-logic/hybrid/web/get-started>,
<https://developer.chrome.com/docs/ai/get-started>

## 9. Run the spike

```bash
cd repo-walkthrough
python -m http.server 8080 --bind 127.0.0.1
# open http://localhost:8080/spike/ in Chrome
```

1. Check the status panel: Firebase config, App Check token, on-device
   availability.
2. Click **Prepare on-device model** if it says downloadable.
3. Click **Load sample file**, or pick any source file, then **Run both**.
4. Turn the network off (DevTools → Network → **Offline**) and click **Run
   on-device** again. It should still work.
5. Send back the **Copy report** text. It contains no secrets: no token values
   or keys, only availability, timings, sources and error details.

## 10. Load the extension spike and run the zip test

1. Keep the server from section 9 running.
2. In Chrome, open `chrome://extensions`, turn on **Developer mode**, click
   **Load unpacked**, and pick `spike/extension/`.
3. Open
   `https://github.com/spf13/cobra/tree/dependabot/github_actions/codelytv/pr-size-labeler-1.10.0/.github`.
   This branch name has slashes. Click the small tab on the right edge, then
   **Use this repo**.
4. On the spike page that opens, scroll to **Zip download test** and click all
   four buttons. Expect:
   - the two **Direct** buttons to fail (blocked by CORS);
   - **Via extension** to succeed;
   - **No zip** to succeed.
5. Then click **Copy zip report** and send it back.

Remote Config needs no console step yet. The firebase-builder publishes
`remoteconfig.template.json` once the routing is built.
