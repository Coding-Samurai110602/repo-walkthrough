// Writes extension-dev/ (gitignored): the same extension with localhost settings, for development.
// Load it unpacked instead of extension/ when running the Studio on localhost.
//   node extension/make-dev.mjs [studioOrigin]     default http://localhost:5173
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "extension-dev");
const origin = process.argv[2] || "http://localhost:5173";
if (!/^http:\/\/localhost(:\d{1,5})?$/.test(origin)) throw new Error("dev origin must be http://localhost[:port]");
rmSync(out, { recursive: true, force: true });
mkdirSync(out);
// Every file except the ones this script rewrites or that aren't part of the extension.
const SKIP = new Set(["manifest.json", "config.js", "make-dev.mjs", "README.md"]);
for (const f of readdirSync(here)) if (!SKIP.has(f)) cpSync(join(here, f), join(out, f), { recursive: true });
const manifest = JSON.parse(readFileSync(join(here, "manifest.json"), "utf8"));
manifest.name += " (dev)";
manifest.externally_connectable.matches.push("http://localhost/*");
writeFileSync(join(out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
writeFileSync(join(out, "config.js"), `// DEV build written by extension/make-dev.mjs. Not for distribution.
globalThis.RW_CONFIG = Object.freeze({
  studioUrl: ${JSON.stringify(origin + "/studio/")},
  libraryUrl: ${JSON.stringify(origin + "/library/")},
  allowedOrigins: [],
  allowLocalhost: true,
});
`);
console.log(`wrote ${out} (studio ${origin}/studio/)`);
