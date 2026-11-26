// Firebase web config for the day 1 spike. Replace the placeholders with the values from
// Firebase console → Project settings → General → Your apps → (web app) → SDK setup and
// configuration. These values are NOT secret: Firebase documents the web config as safe to ship in
// client code when it is used only with Firebase APIs. Never put a Gemini API key or an App Check
// debug token string in this file. See docs/firebase-setup.md.
export const firebaseConfig = {
  apiKey: "AIzaSyC3SpDD_EektidI5U9pt46ccEGMiwMeG_s",
  authDomain: "repo-walkthrough.firebaseapp.com",
  projectId: "repo-walkthrough",
  storageBucket: "repo-walkthrough.firebasestorage.app",
  messagingSenderId: "633910380656",
  appId: "1:633910380656:web:5db581a10dcccc62b98cb5",
};

// Public site key from Google Cloud → Security → reCAPTCHA (a Web, score-based key). On localhost
// the spike uses the App Check debug provider instead, so this is only used on a deployed origin.
export const RECAPTCHA_ENTERPRISE_SITE_KEY = "6LcPGTQuAAAAADim7Jh2SSa5jWF0egzT7u3WqBgb";

// Cloud model. gemini-3.5-flash-lite is the hybrid default from JS SDK v13 and needs no billing on
// the Gemini Developer API (https://firebase.google.com/docs/ai-logic/models).
export const CLOUD_MODEL = "gemini-3.5-flash-lite";
