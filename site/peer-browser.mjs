export function networkAddress(peer) {
  const url = new URL(peer.url);
  const base = new URL("./", url);
  return { base, name: url.pathname.split("/").at(-1) };
}

export function publicAsset(base, path) {
  const url = new URL(path, base);
  if (url.origin !== base.origin || url.username || url.password || url.hash) {
    throw new Error("A peer asset points outside its approved origin.");
  }
  return url;
}

export async function publicFetch(url, signal = AbortSignal.timeout(12000)) {
  const response = await fetch(url, { credentials: "omit", redirect: "error", signal });
  if (!response.ok) throw new Error("A public peer file could not be read.");
  return response;
}

export async function bridgeRead(peer, action, args) {
  const { ActionBridgeClient } = await import("./runtime/action-transport.js");
  const { validateData } = await import("./runtime/actions.js");
  const { base, name } = networkAddress(peer);
  const manifest = await (await publicFetch(new URL("agent-manifest.json", base))).json();
  if (!manifest.networks?.some((entry) => entry.name === name) || manifest.actions?.version !== 1 || !manifest.actions.bridge) {
    throw new Error("The exact network has no compatible action bridge.");
  }
  const bridge = publicAsset(base, manifest.actions.bridge);
  const client = new ActionBridgeClient(bridge.href, peer.brand);
  const timer = setTimeout(() => client.dispose(), 14000);
  try {
    await client.connect();
    const catalog = await client.request("catalog");
    const entry = Array.isArray(catalog) && catalog.find((item) => item.name === action);
    if (entry?.effect !== "read" || entry.availability !== "bridge") {
      throw new Error("The peer does not share the requested read.");
    }
    validateData(entry.inputSchema, args);
    return await client.request("execute", { name: action, args, requestId: crypto.randomUUID() });
  } finally {
    clearTimeout(timer);
    client.dispose();
  }
}
