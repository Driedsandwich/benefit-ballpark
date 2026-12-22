import { REGIONS, selectRule } from "./benefits.mjs";

export async function registerRuleAction(actions, copyUrl, shared = {}) {
  const response = await fetch(copyUrl, { credentials: "omit", redirect: "error" });
  if (!response.ok) throw new Error("The published rule copy could not be read.");
  const copy = await response.json();
  actions.register(ruleAction(copy, shared));
}

export function ruleAction(copy, shared = {}) {
  return {
    name: "get_rules",
    description: "Read a public rule copy for one region and year. Returns published tables or formulas, conditions, cited sources and unverified items. Send only region and year.",
    effect: "read",
    ...shared,
    inputSchema: {
      type: "object", additionalProperties: false, required: ["region", "year"],
      properties: {
        region: { type: "string", enum: REGIONS, description: "Public table region" },
        year: { type: "integer", enum: [copy.year], description: "Published year. For school meals, the first year of the school year." },
      },
    },
    execute(args) {
      if (!args || Object.keys(args).length !== 2 || !Object.hasOwn(args, "region") || !Object.hasOwn(args, "year")) {
        return { ok: false, reason: "Only region and year are accepted." };
      }
      return selectRule(copy, args.region, args.year);
    },
  };
}
