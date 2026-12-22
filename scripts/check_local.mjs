import { readFile } from "node:fs/promises";

const [mode, folder, ...extra] = process.argv.slice(2);
const staged = mode === "--staged";
if ((mode && !staged) || (staged && !folder) || extra.length) throw new Error("Usage: node scripts/check_local.mjs [--staged <bundle>]");
const config = JSON.parse(await readFile(new URL("../config/addresses.json", import.meta.url)));
const { site, rules } = config.local;
const plan = [
  [folder + "/site", new URL(config.site.network, site).href, new URL(rules).origin],
  ...Object.entries(config.rules).map(([id, rule]) => [
    folder + "/rules", new URL(id + "/" + rule.network, rules).href, new URL(site).origin,
  ]),
];
const argv = process.argv;
let failures = 0;
for (const [root, target, origin] of plan) {
  process.argv = [argv[0], "scripts/check_partner.mjs", ...(staged ? ["--staged", root] : []), target, "--origin", origin];
  process.exitCode = 0;
  try {
    await import(new URL("./check_partner.mjs?target=" + encodeURIComponent(target), import.meta.url));
    if (process.exitCode !== 0) failures += 1;
  } catch (error) {
    console.error(error.message);
    failures += 1;
  }
}
process.argv = argv;
process.exitCode = failures ? 1 : 0;
console.log(`Passed ${plan.length - failures} of ${plan.length} partner checks.`);
