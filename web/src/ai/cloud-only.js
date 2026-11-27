// Studio generation is cloud-only (AGENTS.md: every Studio call is ONLY_IN_CLOUD).
// In @firebase/ai as installed (node_modules/@firebase/ai/dist/esm/index.esm.js), getGenerativeModel()
// without `mode` creates no ChromeAdapter (chromeAdapterFactory, lines 1224-1229, returns nothing
// when mode is unset; getGenerativeModel, lines 4860-4891, sets _apiSettings.inferenceMode = mode)
// and then generateContent() always goes to the cloud. A hybrid model (mode set, see
// https://firebase.google.com/docs/ai-logic/hybrid-on-device-inference) carries a chromeAdapter and
// an inferenceMode other than "only_in_cloud". This guard refuses such a model.

/** Throws unless `model` is cloud-only. Fakes (no _apiSettings, no chromeAdapter) pass. */
export function assertCloudOnly(model) {
  const mode = model?._apiSettings?.inferenceMode;
  if ((mode !== undefined && mode !== "only_in_cloud") || model?.chromeAdapter) {
    throw new Error(`Studio generation is cloud-only: refusing a model with inferenceMode ${JSON.stringify(mode ?? null)}` +
      `${model?.chromeAdapter ? " and an on-device adapter" : ""}. Use cloudModel("studio").`);
  }
  return model;
}
