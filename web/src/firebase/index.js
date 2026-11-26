// The one place the app talks to Firebase (SPEC.md "Interfaces (A3)" §1). Everything else in web/
// imports from here and never calls initializeApp, initializeAppCheck or getAI itself.
// APIs checked against firebase@13.4.0 and these docs:
//   App Check web + debug provider  https://firebase.google.com/docs/app-check/web/debug-provider
//   App Check for AI Logic          https://firebase.google.com/docs/ai-logic/app-check
//   AI Logic web get started        https://firebase.google.com/docs/ai-logic/get-started?platform=web&api=dev
//   Remote Config with AI Logic     https://firebase.google.com/docs/ai-logic/change-model-name-remotely
import { initializeApp } from "firebase/app";
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from "firebase/app-check";
import { getAI, getGenerativeModel, GoogleAIBackend } from "firebase/ai";
import { getFirestore } from "firebase/firestore";
import { getAuth } from "firebase/auth";
import { getRemoteConfig, fetchAndActivate, getValue } from "firebase/remote-config";
import { firebaseConfig, RECAPTCHA_ENTERPRISE_SITE_KEY, isPlaceholderConfig } from "./config.js";
import { DEFAULTS, remoteConfigDefaults, parseSetting } from "./settings.js";

export const isLocal = typeof location !== "undefined" && location.hostname === "localhost";
const placeholder = isPlaceholderConfig(firebaseConfig);

export const app = initializeApp(firebaseConfig);

// 1. App Check first, before any other service is touched. On localhost only, the debug provider,
//    and only ever `true` (AGENTS.md section 0): the SDK generates a token per origin, keeps it in
//    that browser's IndexedDB and prints it once to register in the Firebase console.
if (isLocal && !placeholder) self.FIREBASE_APPCHECK_DEBUG_TOKEN = true;
export const appCheck = placeholder ? null : initializeAppCheck(app, {
  provider: new ReCaptchaEnterpriseProvider(RECAPTCHA_ENTERPRISE_SITE_KEY),
  isTokenAutoRefreshEnabled: true,
});

// 2. Then the services. getAI picks up App Check from the app, so every AI call carries a token.
export const ai = getAI(app, { backend: new GoogleAIBackend() });
export const db = getFirestore(app);
export const auth = getAuth(app);
export const rc = getRemoteConfig(app);
rc.defaultConfig = remoteConfigDefaults();
rc.settings.minimumFetchIntervalMillis = isLocal ? 0 : 3_600_000;

let readyPromise = null;
/** Fetch and activate Remote Config (2 s timeout; offline keeps the last values or defaults). Never throws. */
export function ready() {
  if (readyPromise) return readyPromise;
  readyPromise = (async () => {
    if (placeholder) return { ok: false, reason: "Firebase config is a placeholder (web/src/firebase/config.js)" };
    try {
      await Promise.race([
        fetchAndActivate(rc),
        new Promise((_, reject) => setTimeout(() => reject(new Error("Remote Config timed out after 2 s")), 2000)),
      ]);
      return { ok: true, reason: null };
    } catch (e) {
      return { ok: false, reason: `Remote Config: ${e?.message || e}; using saved values or defaults` };
    }
  })();
  return readyPromise;
}

/** A Remote Config value, parsed to the type of its default in settings.js. */
export function setting(key) {
  if (!(key in DEFAULTS)) throw new Error(`Unknown setting: ${key}`);
  let raw;
  try { raw = getValue(rc, key).asString(); } catch { raw = undefined; }
  return parseSetting(key, raw);
}

const MODEL_KEY = { studio: "studio_model", chat: "chat_cloud_model", answerer: "answerer_model" };
/**
 * A cloud-only model for a purpose; the model name comes from Remote Config.
 * @param {"studio"|"chat"|"answerer"} purpose
 * @param {{generationConfig?: object, systemInstruction?: string|object, tools?: object[], toolConfig?: object}} [params]
 */
export function cloudModel(purpose, params = {}) {
  const key = MODEL_KEY[purpose];
  if (!key) throw new Error(`Unknown model purpose: ${purpose}`);
  return getGenerativeModel(ai, { ...params, model: setting(key) });   // the model always comes from settings
}
