import { page } from "./app.js";
import { settings } from "./settings.mjs";

const program = { type: "string", enum: Object.keys(settings.rules), description: "Program ID from the site's catalog" };
const object = (properties = {}, required = []) => ({ type: "object", additionalProperties: false, properties, required });

export function registerActions(actions, currentPage = page) {
  actions.register({
    name: "check_estimates", effect: "read", inputSchema: object(),
    description: "Check the current form in a browser worker. Returns estimates, rule lines and sources. Use no arguments. Raw input values stay in the page.",
    execute: () => currentPage.checkEstimates(),
  });
  actions.register({
    name: "set_household", effect: "write",
    inputSchema: object({
      operation: { type: "string", enum: ["use_current_form", "undo"], description: "Save the current browser form, or reverse the last save" },
    }, ["operation"]),
    description: "Save the form values already entered on the page or undo the last save. The page previews the change and briefly offers Stop. Do not send private values as tool arguments.",
    execute: (args, { signal } = {}) => currentPage.setHousehold({ ...args, byAssistant: true, signal }),
  });
  actions.register({
    name: "open_official_page", effect: "irreversible", inputSchema: object({ program }, ["program"]),
    description: "Open the listed official source or guidance page after browser confirmation. Sends no form values and submits no application.",
    execute: (args) => currentPage.openOfficial(args),
  });
  actions.register({
    name: "export_checklist", effect: "read", inputSchema: object({ program }),
    description: "Return a plain-text preparation list. Omit the program for all programs. Contains no household inputs or estimate results.",
    execute: (args) => currentPage.exportChecklist(args),
  });
  actions.register({
    name: "show_ledger", effect: "read", inputSchema: object(),
    description: "Show peer destinations, times and field names from this tab. Does not include chat provider traffic or private values.",
    execute: () => currentPage.showLedger(),
  });
}
