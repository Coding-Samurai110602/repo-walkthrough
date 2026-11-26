// CI manifest check for extension/manifest.json: the permissions must stay exactly within
// SPEC.md's extension section. Any widening fails CI. Usage: node check-manifest.mjs <manifest.json>
import { readFileSync } from "node:fs";

const path = process.argv[2];
const m = JSON.parse(readFileSync(path, "utf8"));
const problems = [];
const only = (name, got, allowed) => {
  for (const v of got ?? []) if (!allowed.includes(v)) problems.push(`${name}: "${v}" is not allowed`);
};

if (m.manifest_version !== 3) problems.push("manifest_version must be 3");
only("permissions", m.permissions, ["storage"]);
only("host_permissions", m.host_permissions, ["https://api.github.com/*", "https://codeload.github.com/*"]);
if (m.optional_permissions?.length || m.optional_host_permissions?.length) problems.push("optional permissions are not allowed");
for (const cs of m.content_scripts ?? []) only("content_scripts.matches", cs.matches, ["https://github.com/*"]);
only("externally_connectable.matches", m.externally_connectable?.matches,
  ["https://repo-walkthrough.web.app/*", "https://repo-walkthrough.firebaseapp.com/*"]);
if (m.externally_connectable?.ids?.length) problems.push("externally_connectable.ids is not allowed");
if (m.web_accessible_resources?.length) problems.push("web_accessible_resources is not allowed");
// The extension-pages CSP must be exactly SPEC.md's; a missing CSP or a sandbox section also fails.
const CSP = "script-src 'self'; object-src 'none'";
const csp = m.content_security_policy?.extension_pages;
if (csp !== CSP) problems.push(`content_security_policy.extension_pages must be exactly "${CSP}", got ${JSON.stringify(csp)}`);
if (m.content_security_policy && Object.keys(m.content_security_policy).some(k => k !== "extension_pages")) problems.push("only content_security_policy.extension_pages is allowed");
if (m.sandbox) problems.push("sandbox is not allowed");

if (problems.length) {
  console.error(`${path}:\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
console.log(`${path}: OK (MV3; permissions, hosts, matches and CSP within SPEC.md)`);
