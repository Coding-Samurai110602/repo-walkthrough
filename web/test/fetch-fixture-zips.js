// Fetch the fixture zips the scanner test needs, at each fixture's recorded commit (network: codeload
// only, no API calls). Run: npm run fixtures:zips. Existing zips are kept.
import { mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { WEB, fixtureMeta } from "./helpers.js";
import { readCentralDirectory } from "../src/acquire/zip.js";

const dir = join(WEB, "scanner-fixtures", ".zips");
mkdirSync(dir, { recursive: true });
const names = JSON.parse(readFileSync(join(WEB, "scanner-fixtures", "repos.json"), "utf8")).map(r => r.name);
for (const name of names) {
  const out = join(dir, `${name}.zip`);
  if (existsSync(out)) { console.log(`${name}: cached`); continue; }
  const meta = fixtureMeta(name);
  const url = `https://codeload.github.com/${meta.source}/legacy.zip/${meta.commit}`;
  const r = await fetch(url);
  if (!r.ok) { console.log(`${name}: HTTP ${r.status}`); continue; }
  const buf = new Uint8Array(await r.arrayBuffer());
  const cd = readCentralDirectory(buf);
  if (cd.commit !== meta.commit) { console.log(`${name}: zip commit ${cd.commit} is not the fixture's ${meta.commit}`); continue; }
  writeFileSync(out, buf);
  console.log(`${name}: fetched ${buf.length} bytes`);
}
