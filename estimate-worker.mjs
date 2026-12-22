import { settings } from "./settings.mjs";

const base = new URL("./", import.meta.url);
const workerUrl = new URL("runtime/sandbox-worker.js", base);
const workerPolicy = "default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'";
let policyReady;

export async function readCopies() {
  return Promise.all(Object.keys(settings.rules).map(async (id) => {
    const response = await fetch(new URL("data/" + id + ".json", base), {
      mode: "same-origin", credentials: "omit", redirect: "error",
    });
    if (!response.ok) throw new Error("The dated rule copy is unavailable.");
    return response.json();
  }));
}

async function prepareWorker() {
  const response = await fetch(workerUrl, { method: "HEAD", credentials: "omit", redirect: "error" });
  if (!response.ok) throw new Error("The calculation worker is unavailable.");
  if (response.headers.get("Content-Security-Policy") === workerPolicy) return;
  // Static hosts without configurable headers can apply the worker policy locally.
  // A cross-site iframe can use this only where browser storage policy permits it.
  const serviceWorkers = navigator.serviceWorker;
  if (!serviceWorkers) throw new Error("The browser cannot apply the calculation worker policy.");
  await serviceWorkers.register(new URL("worker-policy.js", base));
  const deadline = AbortSignal.timeout(8000);
  while (!serviceWorkers.controller) {
    deadline.throwIfAborted();
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const verified = await fetch(workerUrl, { method: "HEAD", credentials: "omit", redirect: "error" });
  if (verified.headers.get("Content-Security-Policy") !== workerPolicy) throw new Error("The calculation worker policy was not applied.");
}

export async function runEstimate(rules, household) {
  const [manifest, { ToolSandbox }] = await Promise.all([
    fetch(new URL("agent-manifest.json", base), { mode: "same-origin", credentials: "omit", redirect: "error" }).then((response) => {
      if (!response.ok) throw new Error("The agent manifest is unavailable.");
      return response.json();
    }),
    import("./runtime/sandbox.js"),
  ]);
  policyReady ??= prepareWorker().catch((error) => { policyReady = undefined; throw error; });
  await policyReady;
  const sandbox = new ToolSandbox({ workerUrl: workerUrl.href });
  try {
    const { bundle, integrity } = manifest.coded_tools;
    const { result } = await sandbox.invoke({
      bundleUrl: new URL(bundle, base).href,
      integrity,
      className: "BenefitEstimator",
      args: {},
      permittedSly: { rules, household },
      origin: base.origin,
    });
    return result;
  } finally {
    sandbox.dispose();
  }
}
