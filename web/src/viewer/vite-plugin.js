// Vite plugin for the viewer (Node only, imported by web/vite.config.js; never bundled).
//  - dev and preview: /w/<id> serves w/index.html (Hosting does the same with the /w/** rewrite in firebase.json),
//           and /sw.js serves src/sw.js;
//  - build: emits src/sw.js as dist/sw.js, at the root, so its scope covers /w/.
// Plugin API: https://vite.dev/guide/api-plugin (configureServer, generateBundle / emitFile).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";

export function viewerPages() {
  let root = process.cwd();
  return {
    name: "rw-viewer-pages",
    configResolved(c) { root = c.root; },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const [path, query = ""] = (req.url || "").split("?");
        if (path === "/sw.js") {
          res.setHeader("Content-Type", "text/javascript; charset=utf-8");
          res.setHeader("Cache-Control", "no-cache");
          res.end(readFileSync(resolve(root, "src/sw.js")));
          return;
        }
        if (/^\/w\/[A-Za-z0-9_-]{1,64}\/?$/.test(path)) req.url = "/w/index.html" + (query ? "?" + query : "");
        next();
      });
    },
    configurePreviewServer(server) {          // `vite preview` serves dist/, which already has sw.js
      server.middlewares.use((req, res, next) => {
        const [path, query = ""] = (req.url || "").split("?");
        if (/^\/w\/[A-Za-z0-9_-]{1,64}\/?$/.test(path)) req.url = "/w/index.html" + (query ? "?" + query : "");
        next();
      });
    },
    generateBundle(_options, bundle) {
      // cache version = hash of this build's file names (hashed bundles), so each deploy starts a fresh cache
      const build = createHash("sha256").update(Object.keys(bundle).sort().join("\n")).digest("hex").slice(0, 12);
      const src = readFileSync(resolve(root, "src/sw.js"), "utf8");
      if (!src.includes('"rw-shell-" + "dev"')) this.error("src/sw.js: cache version marker not found");
      this.emitFile({ type: "asset", fileName: "sw.js", source: src.replace('"rw-shell-" + "dev"', JSON.stringify("rw-shell-" + build)) });
    },
  };
}
