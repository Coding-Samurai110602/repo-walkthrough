// Vite config for the Phase 2 web app (SPEC.md "Architecture"). One app, several pages.
// Dev-only things never reach a production build (checked by test/build.test.js):
//   - the dev page (dev/index.html) is an input only under `vite` (serve);
//   - src/fakes/ is imported only by the dev page and by code guarded with import.meta.env.DEV;
//   - public/dev-data/ (the sample walkthrough) is removed from the build output.
import { defineConfig } from "vite";
import { resolve } from "node:path";
import { rmSync } from "node:fs";
import { viewerPages } from "./src/viewer/vite-plugin.js";

function dropDevData() {
  let outDir;
  return {
    name: "rw-drop-dev-data",
    apply: "build",
    configResolved(c) { outDir = resolve(c.root, c.build.outDir); },
    closeBundle() { rmSync(resolve(outDir, "dev-data"), { recursive: true, force: true }); },
  };
}

export default defineConfig(({ command }) => {
  const input = {
    main: resolve(import.meta.dirname, "index.html"),
    studio: resolve(import.meta.dirname, "studio/index.html"),
    w: resolve(import.meta.dirname, "w/index.html"),
    library: resolve(import.meta.dirname, "library/index.html"),
  };
  if (command === "serve") input.dev = resolve(import.meta.dirname, "dev/index.html");
  return {
    plugins: [dropDevData(), viewerPages()],
    build: {
      outDir: "dist",
      emptyOutDir: true,
      // No source maps in the deployed build (Issue 27, item 3): they would ship the original
      // source. test/build.test.js turns them on for its own build to check what went in.
      sourcemap: false,
      rollupOptions: { input },
    },
    server: { host: "localhost", port: 5173, strictPort: true },
  };
});
