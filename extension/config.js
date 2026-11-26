// Where the extension sends people, and which pages may ask it for a zip. Production values.
// `node extension/make-dev.mjs` writes extension-dev/ (gitignored) with localhost values instead.
// Loaded as a classic content script (before content.js) and imported by the background module.
globalThis.RW_CONFIG = Object.freeze({
  studioUrl: "https://repo-walkthrough.web.app/studio/",
  libraryUrl: "https://repo-walkthrough.web.app/library/",
  // Origins allowed to open a port to the background worker; must match externally_connectable.
  allowedOrigins: ["https://repo-walkthrough.web.app", "https://repo-walkthrough.firebaseapp.com"],
});
