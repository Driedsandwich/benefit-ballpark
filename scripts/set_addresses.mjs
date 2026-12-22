import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, unlink, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { localActions, networkSource } from "../config/networks.mjs";

const root = new URL("../", import.meta.url);
const read = (name) => readFile(new URL(name, root), "utf8");
const json = (value) => JSON.stringify(value, null, 2) + "\n";
const [flag, ...extra] = process.argv.slice(2);
if (!["--public", "--local", "--check"].includes(flag) || extra.length) {
  throw new Error("Usage: node scripts/set_addresses.mjs --public|--local|--check");
}
const source = JSON.parse(await read("config/addresses.json"));
const check = flag === "--check";
const active = check ? source.active : flag.slice(2);
const siteBase = active === "public" ? source.site.public : source.local.site;
const rulesBase = active === "public" ? source.rulesBase : source.local.rules;
function addresses(record, base) {
  return { brand: record.brand, network: record.network, base, url: new URL(record.network, base).href };
}
const sites = Object.fromEntries(Object.entries(source.rules).map(([id, record]) => [id, addresses(record, new URL(id + "/", rulesBase).href)]));
const settings = { ...addresses(source.site, siteBase), rules: sites, peers: source.peers };
const assets = "vendor/agentify-website/templates/";
const blankManifest = JSON.parse(await read(assets + "agent-manifest.json"));
const links = await read(assets + "links.json");
const benefits = await read("site/benefits.mjs");
const integrity = "sha384-" + createHash("sha384").update(benefits).digest("base64");
const outputs = new Map();
const writeSettings = (folder, value) => outputs.set(folder + "/settings.mjs", "export const settings = " + json(value).trimEnd() + ";\n");
const buildPaths = [];
const obsoleteNetworks = [];
const frameOrigins = [...new Set([...Object.values(sites), source.peers.preflight].map(({ url }) => new URL(url).origin))];
const localOrigins = frameOrigins.filter((origin) => origin.startsWith("http:"));
const titleBrand = settings.brand.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
outputs.set("site/index.html", (await read("config/site.html"))
  .replace("{{site_brand}}", () => titleBrand)
  .replace("frame-src 'self'", ["frame-src 'self'", ...frameOrigins].join(" "))
  .replace("connect-src 'self' https:", ["connect-src 'self' https:", ...localOrigins].join(" ")));


function manifestFor(settings, config, isEstimator) {
  const manifest = structuredClone(blankManifest);
  const { brand, network } = settings;
  manifest.brand = brand;
  manifest.networks = [{
    name: network, front_man: network, hocon: "./" + network + ".network.json",
    ...config.metadata, tags: ["agentified-website"],
  }];
  manifest.peer_policy.note = "The model has no direct peer tools. Page-owned calls use a fixed address list and require consent.";
  manifest.linking.protocol = "nsdeploy-link/v1";
  manifest.linking.exports = [{ network, front_man: network, aliases: [network], url: network }];
  Object.assign(manifest.agent_mcp, { protocol: "nsdeploy-agent-mcp/v1", network, front_man: network });
  manifest.theme.primary = "#153a93";
  manifest.actions.agentTools = isEstimator ? localActions : ["get_rules"];
  if (isEstimator) manifest.coded_tools = { bundle: "./benefits.mjs", integrity };
  return manifest;
}

for (const [folder, record] of [["site", settings], ...Object.entries(sites).map(([id, item]) => ["rules/" + id, item])]) {
  const isEstimator = folder === "site";
  const config = networkSource(record, isEstimator);
  const hocon = folder + "/" + record.network + ".hocon";
  const manifest = folder + "/agent-manifest.json";
  buildPaths.push([hocon, manifest]);
  outputs.set(hocon, "# Generated from config/networks.mjs by scripts/set_addresses.mjs.\n" + json(config));
  outputs.set(manifest, json(manifestFor(record, config, isEstimator)));
  outputs.set(folder + "/links.json", links);
  writeSettings(folder, record);
  if (!isEstimator) {
    outputs.set("site/data/" + folder.split("/").pop() + ".json", await read(folder + "/rules.json"));
    outputs.set(folder + "/benefits.mjs", benefits);
    for (const name of ["index.html", "rules.css", "page.js", "rule-actions.js", "site-actions.js", "bridge-actions.js"]) {
      const path = name === "bridge-actions.js" ? "bridge/" + name : name;
      outputs.set(folder + "/" + path, await read("rules/shared/" + name));
    }
  }
  for (const filename of await readdir(new URL(folder + "/", root))) {
    const path = folder + "/" + filename;
    if (path !== hocon && filename.endsWith(".hocon") && (await read(path)).startsWith("# Generated from config/networks.mjs")) obsoleteNetworks.push(path);
  }
}

if (check) {
  const mismatches = [...obsoleteNetworks];
  for (const [path, expected] of outputs) {
    if (await read(path).catch(() => null) !== expected) mismatches.push(path);
  }
  if (mismatches.length) throw new Error("Rebuild out-of-date files: " + mismatches.join(", "));
} else {
  for (const [path, content] of outputs) {
    await mkdir(new URL("./", new URL(path, root)), { recursive: true });
    await writeFile(new URL(path, root), content);
  }
}
let sequence = 0;
async function build(flags) {
  const argv = process.argv;
  const cwd = process.cwd();
  const status = process.exitCode;
  const log = console.log;
  const script = "vendor/agentify-website/scripts/build_network.mjs";
  try {
    process.chdir(fileURLToPath(root));
    for (const [hocon, manifest] of buildPaths) {
      let warned = false;
      console.log = (...args) => {
        if (String(args[0]).startsWith("WARNING:")) warned = true;
        log(...args);
      };
      process.argv = [argv[0], script, hocon, "--manifest", manifest, ...flags];
      process.exitCode = 0;
      await import(new URL(script + "?run=" + ++sequence, root));
      if (process.exitCode !== 0 || warned) throw new Error("Build failed or warned: " + hocon);
    }
  } finally {
    process.chdir(cwd);
    process.argv = argv;
    process.exitCode = status;
    console.log = log;
  }
}
if (!check) {
  await build([]);
  for (const path of obsoleteNetworks) {
    await unlink(new URL(path, root));
    await unlink(new URL(path.replace(/\.hocon$/, ".network.json"), root)).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
  }
  source.active = active;
  await writeFile(new URL("config/addresses.json", root), json(source));
}
await build(["--check"]);
console.log(`Address preset: ${active}. Checked ${buildPaths.length} networks.`);
