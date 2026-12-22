import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { publicHeaders, workerPolicy } from "./hosting.mjs";

const [folder, ...extra] = process.argv.slice(2);
if (!folder || extra.length) throw new Error("Usage: node scripts/serve_rules.mjs <staged rules directory>");
const settings = JSON.parse(await readFile(new URL("../config/addresses.json", import.meta.url)));
const root = path.resolve(folder);
const origin = new URL(settings.local.rules);
const types = new Map([[".html", "text/html"], [".js", "text/javascript"], [".mjs", "text/javascript"], [".json", "application/json"], [".css", "text/css"]]);
const publicNames = /(?:^|\/)(?:agent-manifest\.json|agent-mcp\.json|links\.json|rules\.json|[^/]+\.network\.json|nsdeploy(?:-agent)?\.json)$/;

const server = createServer(async (request, response) => {
  if (!["GET", "HEAD"].includes(request.method)) {
    response.writeHead(405, { Allow: "GET, HEAD" }).end();
    return;
  }
  try {
    const url = new URL(request.url, origin);
    const pathname = url.pathname;
    const [id, ...parts] = pathname.slice(1).split("/");
    if (!Object.hasOwn(settings.rules, id) || !parts.every((part) => /^[a-z0-9_.-]*$/i.test(part) && ![".", ".."].includes(part))) {
      response.writeHead(404).end();
      return;
    }
    if (!parts.length) {
      response.writeHead(308, { Location: pathname + "/" }).end();
      return;
    }
    const filename = pathname.endsWith("/") ? pathname + "index.html" : pathname;
    const bytes = await readFile(path.join(root, filename));
    const headers = {
      "Cache-Control": "no-store",
      "Content-Type": (types.get(path.extname(filename)) ?? "application/octet-stream") + "; charset=utf-8",
      ...(publicNames.test(filename) ? publicHeaders : {}),
    };
    if (filename.endsWith("/runtime/sandbox-worker.js")) headers["Content-Security-Policy"] = workerPolicy;
    response.writeHead(200, headers).end(request.method === "HEAD" ? undefined : bytes);
  } catch {
    response.writeHead(404).end();
  }
});
server.once("error", (error) => {
  console.error("The loopback rule server could not listen: " + error.message);
  process.exitCode = 2;
});
server.listen(Number(origin.port), "127.0.0.1", () => console.log("Serving rules at " + origin.href));
