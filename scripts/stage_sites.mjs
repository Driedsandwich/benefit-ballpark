import { cp, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hostingPaths } from "./hosting.mjs";

const [output, ...extra] = process.argv.slice(2);
if (!output || extra.length) throw new Error("Usage: node scripts/stage_sites.mjs <new bundle directory>");
const root = fileURLToPath(new URL("../", import.meta.url));
const destination = path.resolve(output);
const config = JSON.parse(await readFile(path.join(root, "config/addresses.json"), "utf8"));
const sites = [
  { source: "site", output: "site", network: config.site.network },
  ...Object.entries(config.rules).map(([id, rule]) => ({
    source: "rules/" + id, output: "rules/" + id, network: rule.network,
  })),
];
await mkdir(destination);
for (const site of sites) {
  const target = path.join(destination, site.output);
  await mkdir(target, { recursive: true });
  const source = path.join(root, site.source);
  for (const { name } of await readdir(source, { withFileTypes: true })) {
    if (["runtime", "tests", "README.md"].includes(name) || name.endsWith(".hocon")) continue;
    await cp(path.join(source, name), path.join(target, name), { recursive: true });
  }
  await cp(path.join(root, "runtime"), path.join(target, "runtime"), {
    recursive: true,
    filter: (item) => !item.endsWith(".txt") || path.basename(item) === "LICENSE.txt",
  });
}
const siteHeaders = hostingPaths("/", config.site.network).filter(([file]) => file !== "/rules.json");
const ruleHeaders = Object.entries(config.rules).flatMap(([id, setting]) => hostingPaths("/" + id + "/", setting.network));
for (const [folder, paths] of [["site", siteHeaders], ["rules", ruleHeaders]]) {
  const headers = paths.map(([source, fields]) => ({
    source, headers: Object.entries(fields).map(([key, value]) => ({ key, value })),
  }));
  const text = paths.map(([file, fields]) => file + "\n" + Object.entries(fields).map(([key, value]) => `  ${key}: ${value}`).join("\n")).join("\n");
  await writeFile(path.join(destination, folder, "vercel.json"), JSON.stringify({ headers }, null, 2) + "\n");
  await writeFile(path.join(destination, folder, "_headers"), text + "\n");
}
await writeFile(path.join(destination, "site", ".nojekyll"), "");
console.log("Staged the estimator and five rule sites with their hosting headers.");
