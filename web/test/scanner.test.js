// JS scanner vs the Python oracle fixtures (SPEC.md "Scanner port": the fixtures are the definition
// of done). Uses the zips cached in web/scanner-fixtures/.zips/ (gitignored); a fixture whose zip is
// missing is skipped. `npm run fixtures:zips` fetches them (network, codeload only).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FIXTURE_NAMES, hasZip, jsMap, diffTier1, diffTier2, diffTier3, diffTier4, fixtureMap } from "./scanner-compare.js";
import { WEB } from "./helpers.js";
import { repoFromZip } from "../src/acquire/zip.js";
import { scan } from "../src/scanner/scan.js";

// SCANNER_REQUIRE_ZIPS=1 (CI, or before a PR) turns a missing zip into a failure instead of a skip.
const REQUIRE = process.env.SCANNER_REQUIRE_ZIPS === "1";
for (const name of FIXTURE_NAMES) {
  const skip = hasZip(name) || REQUIRE ? false : "zip not cached (npm run fixtures:zips)";
  test(`tier 1: ${name}`, { skip, timeout: 120_000 }, async () => {
    assert.ok(hasZip(name), `${name}: zip not cached; run npm run fixtures:zips`);
    const { map, zipCommit, meta } = await jsMap(name);
    assert.equal(zipCommit, meta.commit, "the cached zip is the fixture's commit");
    assert.equal(map.commit, meta.commit);
    assert.equal(map.source, meta.source);
    const diffs = diffTier1(map, fixtureMap(name));
    assert.deepEqual(diffs, [], `${name}: ${diffs.length} difference(s)\n  ` + diffs.join("\n  "));
  });
}

// The crafted fixture: edge cases the real repos don't cover (make_crafted.py). Its zip is committed.
test("tier 1: crafted edge cases", async () => {
  const repo = repoFromZip(new Uint8Array(readFileSync(join(WEB, "scanner-fixtures", "crafted.zip"))));
  assert.equal(repo.commit, "c".repeat(40));
  assert.equal(repo.files.get(".env"), null, "secrets are listed but never inflated");
  assert.ok(![...repo.files.keys()].some(p => p.startsWith("node_modules/") || p.startsWith(".hidden/")), "pruned folders are never listed");
  const map = await scan(repo.files, { repoName: "crafted", source: "crafted/crafted", ref: "HEAD", commit: repo.commit, links: repo.links, dirs: repo.dirs });
  const diffs = diffTier1(map, fixtureMap("crafted"));
  assert.deepEqual(diffs, [], `crafted: ${diffs.length} difference(s)\n  ` + diffs.join("\n  "));
});

// Tier 2: symbols for JS, TS, Python, Go and Java (SPEC.md "Scanner port" tiers table).
for (const name of FIXTURE_NAMES) {
  const skip = hasZip(name) || REQUIRE ? false : "zip not cached (npm run fixtures:zips)";
  test(`tier 2: ${name}`, { skip, timeout: 120_000 }, async () => {
    assert.ok(hasZip(name), `${name}: zip not cached; run npm run fixtures:zips`);
    const { map } = await jsMap(name);
    const diffs = diffTier2(map, fixtureMap(name));
    assert.deepEqual(diffs, [], `${name}: ${diffs.length} symbol difference(s)\n  ` + diffs.join("\n  "));
  });
}

test("tier 2: crafted edge cases", async () => {
  const repo = repoFromZip(new Uint8Array(readFileSync(join(WEB, "scanner-fixtures", "crafted.zip"))));
  const map = await scan(repo.files, { repoName: "crafted", source: "crafted/crafted", ref: "HEAD", commit: repo.commit, links: repo.links, dirs: repo.dirs });
  const diffs = diffTier2(map, fixtureMap("crafted"));
  assert.deepEqual(diffs, [], `crafted: ${diffs.length} symbol difference(s)\n  ` + diffs.join("\n  "));
});

// Tier 3: imports and resolvers for JS/TS, Python, Go and Java modules (SPEC.md "Scanner port" tiers table).
// Compared only in modules whose code files are all in those four languages.
for (const name of FIXTURE_NAMES) {
  const skip = hasZip(name) || REQUIRE ? false : "zip not cached (npm run fixtures:zips)";
  test(`tier 3: ${name}`, { skip, timeout: 120_000 }, async () => {
    assert.ok(hasZip(name), `${name}: zip not cached; run npm run fixtures:zips`);
    const { map } = await jsMap(name);
    const diffs = diffTier3(map, fixtureMap(name));
    assert.deepEqual(diffs, [], `${name}: ${diffs.length} import difference(s)\n  ` + diffs.join("\n  "));
  });
}

test("tier 3: crafted edge cases", async () => {
  const repo = repoFromZip(new Uint8Array(readFileSync(join(WEB, "scanner-fixtures", "crafted.zip"))));
  const map = await scan(repo.files, { repoName: "crafted", source: "crafted/crafted", ref: "HEAD", commit: repo.commit, links: repo.links, dirs: repo.dirs });
  const diffs = diffTier3(map, fixtureMap("crafted"));
  assert.deepEqual(diffs, [], `crafted: ${diffs.length} import difference(s)\n  ` + diffs.join("\n  "));
});

// Tier 4: everything, for every language (SPEC.md "Scanner port" tiers table).
for (const name of FIXTURE_NAMES) {
  const skip = hasZip(name) || REQUIRE ? false : "zip not cached (npm run fixtures:zips)";
  test(`tier 4: ${name}`, { skip, timeout: 120_000 }, async () => {
    assert.ok(hasZip(name), `${name}: zip not cached; run npm run fixtures:zips`);
    const { map } = await jsMap(name);
    const diffs = diffTier4(map, fixtureMap(name));
    assert.deepEqual(diffs, [], `${name}: ${diffs.length} difference(s)\n  ` + diffs.join("\n  "));
  });
}

test("tier 4: crafted edge cases", async () => {
  const repo = repoFromZip(new Uint8Array(readFileSync(join(WEB, "scanner-fixtures", "crafted.zip"))));
  const map = await scan(repo.files, { repoName: "crafted", source: "crafted/crafted", ref: "HEAD", commit: repo.commit, links: repo.links, dirs: repo.dirs });
  const diffs = diffTier4(map, fixtureMap("crafted"));
  assert.deepEqual(diffs, [], `crafted: ${diffs.length} difference(s)\n  ` + diffs.join("\n  "));
});
