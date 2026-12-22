import { householdSchema, validHousehold } from "../benefits.mjs";
import { readCopies, runEstimate } from "../estimate-worker.mjs";

export function estimateAction({ read = readCopies, calculate = runEstimate } = {}) {
  return {
    name: "estimate",
    description: "Estimate federal benefits in this site's frame on the caller's browser. Household values are used in memory only. They are never stored or sent to a server. Returns estimates and source information. Missing fields produce Maybe where they matter.",
    availability: "bridge",
    effect: "read",
    callerOrigins: ["*"],
    inputSchema: householdSchema,
    async execute(args) {
      const check = validHousehold(args);
      if (!check.ok) return { ok: false, reason: check.reason };
      try {
        return await calculate(await read(), structuredClone(args));
      } catch {
        return { ok: false, reason: "The browser calculation is unavailable." };
      }
    },
  };
}

export function registerActions(actions) {
  actions.register(estimateAction());
}
