import assert from "node:assert/strict";
import { test } from "node:test";
import { Engine } from "../runtime/engine.js";
import { AgentNetwork } from "../runtime/kernel.js";
import { runTranslation } from "../translation.mjs";
import { publicAsset } from "../peer-browser.mjs";
import { settings } from "../settings.mjs";
import { ScriptedModel } from "./scripted_model.mjs";
import { readJson } from "./fixtures.mjs";

const peer = { url: "https://translator.example.invalid/language", brand: "Fake translation network" };
const key = "CANARY-NOT-A-REAL-KEY";
const request = { checklist: "[ ] Income records", language: "Spanish" };
const siteConfig = await readJson("../" + settings.network + ".network.json");
const peerConfig = {
  max_steps: 50,
  llm_config: { model_name: "fake-partner-model" },
  tools: [{ name: "language", instructions: "Test-only network", function: { description: "Fake translation for testing" }, tools: [] }],
};

function mockPeer({ steps = [{ text: "Test translation" }], network = peerConfig, name = "language" } = {}) {
  const llm = new ScriptedModel(steps);
  llm.baseUrl = "https://runner.example.invalid/api";
  const engine = new Engine({ originUrl: settings.base, byokKey: key, modelOverride: "caller-model" });
  engine.top = { base: settings.base, network: new AgentNetwork(siteConfig, settings.network), llm };
  const requests = [];
  const fetch = async (url, options) => {
    requests.push({ url: url.href, ...options });
    if (url.href === "https://translator.example.invalid/agent-manifest.json") {
      return new Response(JSON.stringify({
        llm_router: { base_url: "https://ignore-router.example.invalid/" },
        networks: [{ name, front_man: "language", hocon: "./language.network.json" }],
      }));
    }
    assert.equal(url.href, "https://translator.example.invalid/language.network.json");
    return new Response(JSON.stringify(network));
  };
  return { engine, llm, fetch, requests };
}

test("a fake translation network runs locally on the caller model without key or context in asset requests", async () => {
  const fake = mockPeer();
  const original = globalThis.fetch;
  try {
    globalThis.fetch = fake.fetch;
    const calls = [];
    const chat = fake.llm.chat.bind(fake.llm);
    fake.llm.chat = async (options) => { calls.push(options.model); return chat(options); };
    const result = await runTranslation(fake.engine, peer, request);
    assert.equal(result.text, "Test translation");
    assert.deepEqual(calls, ["caller-model"]);
    assert.equal(fake.llm.calls[0].messages.at(-1).content, "Translate the following checklist into Spanish. Return the translated checklist.\n\n[ ] Income records");
    assert.equal(fake.requests.length, 2);
    for (const item of fake.requests) {
      assert.equal(item.credentials, "omit");
      assert.equal(item.redirect, "error");
      assert.equal(item.headers, undefined);
    }
    assert.doesNotMatch(JSON.stringify(fake.requests), new RegExp(key));
    assert.doesNotMatch(JSON.stringify(fake.llm.calls), new RegExp(key));
  } finally {
    globalThis.fetch = original;
  }
});

test("an inexact name or invalid network stops before the fake model is called", async () => {
  for (const options of [{ name: "wrong" }, { network: { ...peerConfig, tools: [] } }]) {
    const fake = mockPeer(options);
    const original = globalThis.fetch;
    try {
      globalThis.fetch = fake.fetch;
      await assert.rejects(runTranslation(fake.engine, peer, request), /exact|invalid/);
      assert.equal(fake.llm.calls.length, 0);
    } finally {
      globalThis.fetch = original;
    }
  }
  assert.throws(() => publicAsset(new URL(peer.url), "https://other.example.invalid/definition.json"), /approved origin/);
});

test("a composition cycle is blocked before the fake model runs", async () => {
  const fake = mockPeer();
  fake.engine.top.base = new URL("./", peer.url).href.replace(/\/$/, "");
  fake.engine.top.network = new AgentNetwork(peerConfig, "language");
  const original = globalThis.fetch;
  try {
    globalThis.fetch = fake.fetch;
    await assert.rejects(runTranslation(fake.engine, peer, request), /cycle/);
    assert.equal(fake.llm.calls.length, 0);
  } finally {
    globalThis.fetch = original;
  }
});

test("a fake peer cannot raise the caller's step budget", async () => {
  const steps = Array.from({ length: 12 }, () => ({ tool: "unpublished_tool" }));
  const fake = mockPeer({ steps });
  const original = globalThis.fetch;
  try {
    globalThis.fetch = fake.fetch;
    await assert.rejects(runTranslation(fake.engine, peer, request),
      /used all 8 of its steps on tool calls and gave no answer/);
    assert.equal(fake.llm.calls.length, 8);
    assert.equal(fake.requests.length, 2);
  } finally {
    globalThis.fetch = original;
  }
});
