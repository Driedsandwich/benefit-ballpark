import assert from "node:assert/strict";
import { test } from "node:test";
import { runEstimate } from "../estimate-worker.mjs";
import { BenefitEstimator } from "../benefits.mjs";
import { programs, readJson, sampleInput } from "./fixtures.mjs";
import { readFile } from "node:fs/promises";

test("the real sandbox host verifies the bundle and passes household values only in its Worker message", async () => {
  const manifest = await readJson("../agent-manifest.json");
  const bundle = await readFile(new URL("../benefits.mjs", import.meta.url), "utf8");
  const annualIncome = 7261359.53;
  const args = { ...sampleInput, annualIncome };
  const requests = [];
  const previous = { fetch: globalThis.fetch, Worker: globalThis.Worker, setTimeout: globalThis.setTimeout };
  let terminated = 0;
  try {
    globalThis.fetch = async (url, options) => {
      const path = new URL(url).pathname;
      requests.push({ path, options });
      if (path.endsWith("/agent-manifest.json")) return new Response(JSON.stringify(manifest));
      if (path.endsWith("/runtime/sandbox-worker.js")) {
        assert.equal(options.method, "HEAD");
        return new Response(null, { headers: { "Content-Security-Policy": "default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'" } });
      }
      if (path.endsWith("/benefits.mjs")) return new Response(bundle);
      assert.fail("Unexpected network request in worker test");
    };
    // This stand-in verifies the actual runtime host's worker wire message.
    // Browser CSP enforcement and blob loading require a browser.
    globalThis.Worker = class {
      constructor(url, options) {
        assert.match(url, /runtime\/sandbox-worker\.js$/);
        assert.equal(options.type, "module");
      }
      postMessage(message) {
        assert.equal(message.className, "BenefitEstimator");
        assert.deepEqual(message.args, {});
        assert.deepEqual(message.slyData.household, args);
        const result = new BenefitEstimator().invoke(message.args, message.slyData);
        queueMicrotask(() => this.onmessage({ data: { id: message.id, ok: true, result, slyData: message.slyData } }));
      }
      terminate() { terminated += 1; }
    };
    globalThis.setTimeout = (...values) => previous.setTimeout(...values).unref();
    const output = await runEstimate(programs, args);
    assert.equal(terminated, 1);
    assert.equal(output.results.length, 5);
    assert.doesNotMatch(JSON.stringify(requests), /7261359.53/);
    assert.doesNotMatch(JSON.stringify(output), /7261359.53/);
  } finally {
    Object.assign(globalThis, previous);
  }
});
