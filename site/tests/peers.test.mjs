import assert from "node:assert/strict";
import { test } from "node:test";
import { ActionRegistry } from "../runtime/actions.js";
import { checkBenefits, makeChecklist, selectRule } from "../benefits.mjs";
import { estimateAction, registerActions as registerEstimate } from "../bridge/bridge-actions.js";
import { ruleAction } from "../../rules/school-meals/rule-actions.js";
import { PeerPolicy, preflightDecision } from "../peer-policy.mjs";
import { programs, sampleInput } from "./fixtures.mjs";

const rule = programs[0];
const settings = {
  rules: { [rule.id]: { url: "https://rules.example.invalid/school_copy", brand: "Fake rule site" } },
  peers: {
    preflight: { url: "https://preflight.example.invalid/preflight", brand: "Fake preflight" },
    translation: { url: "https://translation.example.invalid/translator", brand: "Fake translator" },
  },
};
const target = settings.rules[rule.id].url;
const completed = (url, verdict = "Pass") => ({
  ok: true,
  peer: { url, name: "Fake peer", agentCount: 1 },
  verdict,
  findings: [],
  changes: [],
  fingerprint: "sha256:abcdef1234567890",
});

test("the exact Preflight response contract accepts Pass and Caution including the short response", () => {
  const pass = completed(target);
  assert.deepEqual(preflightDecision(pass, target), { url: target, verdict: "Pass", fingerprint: "sha256:abcdef123", allowed: true });
  const { findings, changes, ...short } = completed(target, "Caution");
  assert.equal(preflightDecision({ ...short, detail: "Details available at the peer." }, target).allowed, true);
});

test("Block, wrong URL, ok false, lower case, missing fingerprint and malformed results stop contact", () => {
  for (const report of [
    completed(target, "Block"), completed(target + "/"), { ...completed(target), ok: false },
    completed(target, "pass"), { ...completed(target), fingerprint: undefined },
    { ok: true, peer: { url: target }, verdict: { text: "Pass" } }, null,
  ]) {
    assert.equal(preflightDecision(report, target).allowed, false);
  }
});

test("the keyless live rule path uses the checker bridge before the action bridge and records field names only", async () => {
  for (const verdict of ["Pass", "Caution"]) {
    const sequence = [];
    const policy = new PeerPolicy({
      settings, consent: async ({ peer }) => { sequence.push("consent " + peer.url); return true; },
      now: () => new Date("2026-12-03T00:00:00Z"),
      bridgeRead: async (peer, name, args) => {
        sequence.push([peer.url, name, args]);
        if (name === "check_peer") return completed(args.url, verdict);
        return selectRule(rule, args.region, args.year);
      },
    });
    assert.equal((await policy.liveRule(rule, "alaska")).live, true);
    assert.deepEqual(sequence, [
      "consent " + settings.peers.preflight.url,
      [settings.peers.preflight.url, "check_peer", { url: target }],
      "consent " + target,
      [target, "get_rules", { region: "alaska", year: 2026 }],
    ]);
    assert.deepEqual(policy.ledger(), { householdFields: 0, entries: [
      { network: settings.peers.preflight.url, action: "check_peer", at: "2026-12-03T00:00:00.000Z", fields: ["url"], householdFields: 0 },
      { network: target, action: "get_rules", at: "2026-12-03T00:00:00.000Z", fields: ["region", "year"], program: "school-meals", householdFields: 0 },
    ] });
  }
});

test("a failing or declined Preflight stops the peer action and leaves the dated snapshot usable", async () => {
  for (const status of ["Block", "mismatch", "false", "pass", "timeout", "declined"]) {
    const calls = [];
    const policy = new PeerPolicy({
      settings, consent: async () => status !== "declined",
      bridgeRead: async (peer, name) => {
        calls.push(name);
        assert.equal(peer.url, settings.peers.preflight.url);
        if (status === "timeout") throw new Error("Scripted timeout");
        if (status === "mismatch") return completed(target + "/");
        if (status === "false") return { ...completed(target), ok: false };
        return completed(target, status);
      },
    });
    assert.deepEqual(await policy.liveRule(rule, "contiguous"), { copy: rule, live: false });
    assert.deepEqual(calls, status === "declined" ? [] : ["check_peer"]);
  }
});

test("a target refusal and a changed live rule cannot replace the bundled copy", async () => {
  for (const allow of [false, true]) {
    let targetCalled = false;
    const policy = new PeerPolicy({
      settings, consent: async ({ peer }) => peer.url !== target || allow,
      bridgeRead: async (peer, name, { url }) => {
        if (name === "check_peer") return completed(url);
        targetCalled = true;
        return { ...selectRule(rule, "hawaii", 2026), year: 2027 };
      },
    });
    assert.deepEqual(await policy.liveRule(rule, "hawaii"), { copy: rule, live: false });
    assert.equal(targetCalled, allow);
  }
});

test("the fake translator receives only the all-program checklist and the selected language after approval", async () => {
  const order = [];
  const canary = 6789123.45;
  checkBenefits(programs, { ...sampleInput, annualIncome: canary });
  const policy = new PeerPolicy({
    settings,
    consent: async ({ peer }) => { order.push("review " + peer.brand); return true; },
    bridgeRead: async (_peer, name, args) => { order.push(name); return completed(args.url); },
    runTranslation: async (peer, args) => {
      order.push("run " + peer.brand);
      assert.deepEqual(args, { language: "Spanish", checklist: makeChecklist(programs) });
      assert.doesNotMatch(JSON.stringify(args), /6789123|Likely|Maybe|Unlikely/);
      return { text: "Test-only translated checklist" };
    },
  });
  assert.deepEqual(await policy.translate(programs, "Spanish"), { ok: true, text: "Test-only translated checklist" });
  assert.deepEqual(order, ["review Fake preflight", "check_peer", "review Fake translator", "run Fake translator"]);
  assert.deepEqual(policy.ledger().entries[1].fields.sort(), ["checklist", "language"]);
  assert.equal(policy.ledger().householdFields, 0);
});

test("the fake translator is unreachable on Block or decline and errors are not rendered as translation", async () => {
  for (const mode of ["block", "decline", "error"]) {
    let calls = 0;
    const policy = new PeerPolicy({
      settings, consent: async ({ peer }) => mode !== "decline" || peer !== settings.peers.translation,
      bridgeRead: async (_peer, _name, args) => completed(args.url, mode === "block" ? "Block" : "Pass"),
      runTranslation: async () => { calls += 1; return { text: "Error from test network" }; },
    });
    assert.equal((await policy.translate(programs, "Spanish")).ok, false);
    assert.equal(calls, mode === "error" ? 1 : 0);
  }
});

test("the five rule bridges accept only region and year and slice published tables by region", async () => {
  for (const copy of programs) {
    const list = new ActionRegistry();
    const scope = { base: target, network: copy.id };
    const { registerActions } = await import("../../rules/" + copy.id + "/bridge/bridge-actions.js");
    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = async () => new Response(JSON.stringify(copy));
      await registerActions({ register: list.register.bind(list, scope) });
    } finally {
      globalThis.fetch = originalFetch;
    }
    const [entry] = list.entries.values();
    assert.equal(list.entries.size, 1);
    assert.equal(entry.name, "get_rules");
    assert.equal(entry.effect, "read");
    assert.equal(entry.availability, "bridge");
    assert.deepEqual(entry.callerOrigins, ["*"]);
    assert.equal(entry.inputSchema.additionalProperties, false);
    for (const region of ["alaska", "hawaii", "contiguous"]) {
      const args = { region, year: 2026 };
      list.prepare({ kind: "action", action: entry.ref, arguments: args });
      assert.deepEqual(entry.execute(args), selectRule(copy, region, 2026));
      for (const field of ["annualIncome", "householdSize", "children", "name", "language", "sly_data"]) {
        assert.throws(() => list.prepare({ kind: "action", action: entry.ref, arguments: { ...args, [field]: "CANARY" } }), /Unexpected/);
      }
    }
    assert.equal(ruleAction(copy).execute({ region: "alaska", year: 2027 }).ok, false);
  }
});

test("the estimate bridge exposes one read and passes validated data only into browser-local calculation", async () => {
  const scope = { base: target, network: "estimate_test" };
  const list = new ActionRegistry();
  registerEstimate({ register: list.register.bind(list, scope) });
  const [entry] = list.entries.values();
  assert.equal(list.entries.size, 1);
  assert.equal(entry.name, "estimate");
  assert.equal(entry.effect, "read");
  assert.equal(entry.availability, "bridge");
  assert.deepEqual(entry.callerOrigins, ["*"]);
  assert.equal(entry.inputSchema.additionalProperties, false);
  const input = { ...sampleInput, annualIncome: 6789123.45 };
  const action = estimateAction({
    read: async () => programs,
    calculate: async (copies, values) => {
      assert.deepEqual(values, input);
      assert.notEqual(values, input);
      return checkBenefits(copies, values);
    },
  });
  const result = await action.execute(input);
  assert.equal(result.results.length, 5);
  assert.doesNotMatch(JSON.stringify(result), /6789123.45/);
  for (const extra of ["name", "sly_data", "request", "language"]) {
    assert.throws(() => list.prepare({ kind: "action", action: entry.ref, arguments: { ...input, [extra]: "CANARY" } }), /Unexpected/);
  }
  assert.equal((await action.execute({ ...input, annualIncome: -1 })).ok, false);
});
