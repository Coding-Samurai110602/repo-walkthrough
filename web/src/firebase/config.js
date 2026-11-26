// Firebase web config for project repo-walkthrough. These values are NOT secret: Firebase
// documents the web config as safe in client code when it is used only with Firebase APIs, and
// App Check (below) is what protects the AI calls. Never put a Gemini API key, a service account or
// an App Check debug token string here. Same values as spike/firebase-config.js.
export const firebaseConfig = {
  apiKey: "AIzaSyC3SpDD_EektidI5U9pt46ccEGMiwMeG_s",
  authDomain: "repo-walkthrough.firebaseapp.com",
  projectId: "repo-walkthrough",
  storageBucket: "repo-walkthrough.firebasestorage.app",
  messagingSenderId: "633910380656",
  appId: "1:633910380656:web:5db581a10dcccc62b98cb5",
};

// Public reCAPTCHA Enterprise site key (Fraud Defense), used by App Check on deployed origins.
// On localhost the debug provider is used instead (see index.js).
export const RECAPTCHA_ENTERPRISE_SITE_KEY = "6LcPGTQuAAAAADim7Jh2SSa5jWF0egzT7u3WqBgb";

export function isPlaceholderConfig(cfg = firebaseConfig) {
  return ["apiKey", "projectId", "appId"].some(k => !cfg[k] || String(cfg[k]).includes("REPLACE_ME"));
}
