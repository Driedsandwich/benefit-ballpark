import { registerRuleAction } from "../rule-actions.js";

export function registerActions(actions) {
  return registerRuleAction(actions, new URL("../rules.json", import.meta.url), {
    availability: "bridge", callerOrigins: ["*"],
  });
}
