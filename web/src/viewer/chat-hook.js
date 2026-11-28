// The viewer's hook for the chat panel (Issue 22): once the walkthrough is loaded, the viewer hands it to
// the chat's mountChat(slot, { data }) from web/src/chat/index.js (Ashish's path). This file never imports
// web/src/chat/ itself: index.js passes in the loaders from import.meta.glob("../chat/index.js"), so the
// chat stays in its own lazy chunk and a build without web/src/chat/ still works (the glob is then empty).
// Glob import: https://vite.dev/guide/features#glob-import
//
// chatHook(loaders, warn) returns mount(slot, data). mount loads and mounts the chat at most once per page;
// a missing module does nothing, and a module that fails to load or mount logs a warning and leaves the
// page as it is. mount returns a promise that never rejects (or null when there is nothing to load).
export function chatHook(loaders, warn = (...a) => console.warn(...a)) {
  let started = false;
  return function mount(slot, data) {
    const load = Object.values(loaders || {})[0];
    if (started || typeof load !== "function" || !slot) return null;
    started = true;
    return Promise.resolve()
      .then(load)
      .then(m => m.mountChat(slot, { data }))
      .then(() => undefined, err => { warn("chat failed to load", err); });
  };
}
