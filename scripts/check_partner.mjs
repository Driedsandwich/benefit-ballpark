// Use the organizer's checker without changing the vendored script or runtime.
import { registerHooks } from "node:module";
import { readFile } from "node:fs/promises";
import path from "node:path";

const checker = new URL("../vendor/agentify-website/scripts/check_partner.mjs", import.meta.url);
const runtime = new URL("../runtime/", import.meta.url);
const hook = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL === checker.href && specifier.startsWith("../runtime/")) {
      return nextResolve(new URL(specifier.slice("../runtime/".length), runtime).href, context);
    }
    return nextResolve(specifier, context);
  },
});

try {
  const { PartnerCheck } = await import(checker);
  const args = process.argv.slice(2);
  let request = fetch;
  if (args[0] === "--staged") {
    args.shift();
    const root = path.resolve(args.shift());
    const { headers: rules } = JSON.parse(await readFile(path.join(root, "vercel.json"), "utf8"));
    const address = new URL(args[0]);
    const prefix = new URL("./", address).pathname;
    const mountedAt = path.basename(root) === "site" ? prefix : "/";
    request = async (target) => {
      const url = new URL(target);
      const relative = url.pathname.slice(mountedAt.length);
      if (url.origin !== address.origin || !url.pathname.startsWith(mountedAt) ||
          !relative || relative.split("/").some((part) => !/^[a-z0-9_.-]+$/i.test(part) || [".", ".."].includes(part))) {
        throw new Error("Only files in the staged publication can be checked in file mode.");
      }
      const headerPath = "/" + relative;
      const headers = Object.fromEntries((rules.find(({ source }) => source === headerPath)?.headers ?? [])
        .map(({ key, value }) => [key, value]));
      headers["Content-Type"] = /\.m?js$/.test(relative) ? "text/javascript" : "text/plain";
      try {
        return new Response(await readFile(path.join(root, relative)), { headers });
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        return new Response(null, { status: 404, headers });
      }
    };
  }
  process.exitCode = await PartnerCheck.main(args, request, console.log);
} finally {
  hook.deregister();
}
