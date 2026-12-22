import { networkAddress, publicAsset, publicFetch } from "./peer-browser.mjs";

export async function runTranslation(engine, peer, fields) {
  const [{ parseHocon }, { AgentNetwork, validateNetwork }, { runAgent }] = await Promise.all([
    import("./runtime/hocon.js"), import("./runtime/kernel.js"), import("./runtime/runner.js"),
  ]);
  const { base, name } = networkAddress(peer);
  const manifest = await (await publicFetch(new URL("agent-manifest.json", base))).json();
  const entry = manifest.networks?.find((item) => item.name === name);
  if (!entry?.hocon) throw new Error("No exact translation network was published.");
  const config = parseHocon(await (await publicFetch(publicAsset(base, entry.hocon))).text());
  const network = new AgentNetwork(config, name);
  const front = network.findFrontMan();
  if (validateNetwork(network).errors.length || front !== entry.front_man) throw new Error("The translation network is invalid.");

  const caller = engine.top;
  const chain = [caller.base + "::" + caller.network.name];
  const target = base.href.replace(/\/$/, "");
  engine.registry.checkCycle(chain, target, name);
  chain.push(target + "::" + name);
  const composition = {
    deadline: Date.now() + 45000, agentCalls: 0, remoteCalls: 0, maxAgentCalls: 10, maxRemoteCalls: 0, peerCalls: new Map(),
  };
  // This task needs only the declarative translator. It does not need peer code,
  // additional hops, local actions, conversation history or private context.
  const denyHop = async () => { throw new Error("Translation permits no additional destinations."); };
  const ctx = engine._makeCtx({
    network, base: target, manifest: { actions: { agentTools: [] } }, llm: caller.llm,
    slyData: {}, chain, composition, isTop: false,
  });
  const signal = AbortSignal.timeout(45000);
  Object.assign(ctx, {
    externalRunner: null,
    llm: { chat: (options) => caller.llm.chat({ ...options, signal }) },
    sandbox: null, resolveMcp: denyHop, resolveRemote: denyHop, resolveLink: denyHop,
    requestConsent: async () => "decline",
  });
  const span = engine.trace.start("remote_call", { network: name, peerOrigin: base.origin });
  const request = `Translate the following checklist into ${fields.language}. Return the translated checklist.\n\n${fields.checklist}`;
  try {
    const result = await runAgent(ctx, front, request, span, chain);
    engine.trace.end(span, { received: Boolean(result?.text) });
    return result;
  } catch (error) {
    engine.trace.fail(span, error);
    throw error;
  }
}
