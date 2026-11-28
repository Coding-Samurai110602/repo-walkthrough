// web/src/chat/index.js — the chat's entry point. The viewer calls mountChat(slot, { data }) once the
// walkthrough is loaded (web/src/viewer/chat-hook.js, through import.meta.glob, Issue #22 decision 1).
// It builds Layers 1-2 for that walkthrough (initChat) and renders the panel into #chat-slot.
import { initChat } from "./context.js";
import { renderPanel } from "./panel.js";
import { ask } from "./router.js";
import * as onDevice from "../ondevice/index.js";
import { getLocation, onLocation } from "../viewer/location.js";

export { initChat } from "./context.js";
export { ask } from "./router.js";

/**
 * @param {HTMLElement} slot   #chat-slot
 * @param {{data: object}} opts  the loaded WalkthroughData
 * @param {object} [overrides]  for the dev page and tests: {ask, ondevice, getLocation, onLocation}
 * @returns {Promise<{unmount: () => void, ask: (q: string) => Promise<object>}>}
 */
export async function mountChat(slot, { data } = {}, overrides = {}) {
  if (!slot) throw new TypeError("mountChat needs the #chat-slot element.");
  const ready = initChat({ data });
  const panel = renderPanel(slot, {
    data,
    ask: overrides.ask || ask,
    ondevice: overrides.ondevice || onDevice,
    getLocation: overrides.getLocation || getLocation,
    onLocation: overrides.onLocation || onLocation,
  });
  // The panel is usable at once; ask() waits for the indexes through chatContext(). If building them
  // fails, the panel says so instead of answering "not loaded yet" forever.
  try { await ready; }
  catch { panel.showProblem("The chat couldn't read this walkthrough's structure. Reload the page to try again."); }
  return panel;
}
