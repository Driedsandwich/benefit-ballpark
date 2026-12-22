import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { ActionRegistry } from "../runtime/actions.js";
import { AgentNetwork, validateNetwork } from "../runtime/kernel.js";
import { buildToolTable, dispatchToolCall, runAgent } from "../runtime/runner.js";
import { TraceBus } from "../runtime/trace.js";
import { mountPage, officialDialog } from "../app.js";
import { checkBenefits, householdSchema } from "../benefits.mjs";
import { registerActions } from "../site-actions.js";
import { AssistantMount } from "../site.js";
import { settings } from "../settings.mjs";
import { ScriptedModel } from "./scripted_model.mjs";
import { StubDocument } from "./stub_document.mjs";
import { StubElement } from "./stub_element.mjs";
import { programs, readJson } from "./fixtures.mjs";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const manifest = await readJson("../agent-manifest.json");
const config = await readJson("../" + settings.network + ".network.json");
const network = new AgentNetwork(config, settings.network);
const front = network.findFrontMan();
const CANARY_INCOME = "9876543.21";
const scope = { base: settings.base.replace(/\/$/, ""), network: settings.network };
const origin = new URL(scope.base).origin;

function template(selectors) {
  return { firstElementChild: { cloneNode() {
    const card = new StubElement("article");
    const nodes = new Map(selectors.map((selector) => [selector, new StubElement(selector)]));
    card.querySelector = (selector) => {
      assert.ok(nodes.has(selector), "Unexpected card selector " + selector);
      return nodes.get(selector);
    };
    return card;
  } } };
}

async function setup(timing = { waitForPreview: async () => {} }) {
  const document = StubDocument.fromHtml(html, settings.base);
  const byId = (id) => document.getElementById(id);
  for (const [, name, textContent] of html.matchAll(/<label for="([^"]+)">([^<]+)<\/label>/g)) {
    byId(name).labels = [{ textContent }];
  }
  for (const [, name, options] of html.matchAll(/<select id="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) {
    byId(name).options = Array.from(options.matchAll(/<option value="([^"]*)">([^<]+)<\/option>/g),
      ([, value, textContent]) => ({ value, textContent }));
  }
  byId("rule-source-template").content = template([".source-site", ".source-preflight", "time"]);
  byId("result-template").content = template([
    ".result-title", ".decision", ".decision-label", ".result-reason", ".result-site",
    "time", ".result-uncertainty ul", ".application-link", ".export-button", ".result-feedback",
  ]);
  const priorFocus = byId("annualIncome");
  document.activeElement = priorFocus;
  const opens = [];
  const list = new ActionRegistry();
  const page = mountPage(document, {
    loadCopies: async () => programs,
    calculate: async (rules, values) => checkBenefits(rules, values),
    open: (url) => opens.push(url),
    ...timing,
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(byId("check-button").disabled, false);
  function draft(amount = CANARY_INCOME) {
    byId("region").value = "contiguous";
    byId("householdSize").value = "3";
    byId("annualIncome").value = amount;
    byId("schoolEnrolled").value = "true";
  }
  draft("28000");
  page.setHousehold({ operation: "use_current_form" });
  const formValues = () => Object.fromEntries(Object.keys(householdSchema.properties).map((name) => [name, byId(name).value]));
  const previousValues = formValues();
  byId("results").textContent = "Previous estimate";
  byId("input-error").textContent = "Earlier error";
  byId("input-error").hidden = false;
  draft();
  registerActions({ register: (definition) => list.register(scope, definition) }, page);
  const entry = (name) => [...list.entries.values()].find((item) => item.name === name);
  function ctx(model, confirmWebsiteActions) {
    return {
      network, manifest, actions: list, baseOrigin: scope.base, displayOrigin: origin,
      trace: new TraceBus(), isTop: true, frontMan: front, history: [], llm: model, confirmWebsiteActions,
    };
  }
  return { document, byId, draft, page, opens, list, priorFocus, entry, ctx, formValues, previousValues };
}

test("the manifest lists every local action, with a valid two-agent graph and bounded prompts", async () => {
  const { list, ctx } = await setup();
  assert.equal(validateNetwork(network).errors.length, 0);
  assert.deepEqual(config.tools.filter(({ toolbox }) => !toolbox).map(({ name }) => name), [front, "explain_estimates"]);
  assert.deepEqual(list.catalog(scope).map(({ name }) => name), manifest.actions.agentTools);
  assert.ok(list.catalog(scope).every((action) => action.availability === "local-only"));
  const model = new ScriptedModel([{ text: "Ready" }]);
  await runAgent(ctx(model, async () => false), front, "What can I do?", null, []);
  assert.ok(JSON.stringify(model.calls[0]).length <= 16000);
  assert.ok(config.tools.filter(({ toolbox }) => !toolbox).every(({ name }) => network.getAgentSpec(name).instructions.length <= 5000));
  assert.deepEqual(model.toolNames(0), [
    "explain_estimates", "website_set_household", "website_export_checklist", "website_show_ledger", "website_open_official_page", "render_cruse",
  ]);
});

test("the scripted front agent delegates current estimates and the read succeeds without private values", async () => {
  const { ctx, document } = await setup();
  const before = document.snapshot();
  const model = new ScriptedModel([
    { tool: "explain_estimates", arguments: { request: "Explain the current estimates." } },
    { tool: "website_check_estimates" },
    { text: "These estimates need review." },
    { text: "These estimates need review." },
  ]);
  const result = await runAgent(ctx(model), front, "Explain my estimates", null, []);
  assert.match(result.text, /need review/);
  const [receipt] = model.toolResults(2);
  assert.deepEqual(model.toolNames(1), ["website_check_estimates", "render_cruse"]);
  assert.equal(receipt.status, "succeeded");
  assert.equal(receipt.result.results.length, 5);
  assert.equal(receipt.result.results[2].estimate, "Maybe");
  assert.ok(!JSON.stringify(model.calls).includes(CANARY_INCOME));
  assert.deepEqual(document.snapshot(), before);
});

test("argument-taking checklist reads and ledger reads leave every page panel and focus unchanged", async () => {
  const { entry, document, priorFocus } = await setup();
  const before = document.snapshot();
  for (const copy of programs) {
    const result = entry("export_checklist").execute({ program: copy.id });
    assert.match(result.text, new RegExp(copy.title));
    assert.ok(!result.text.includes(CANARY_INCOME));
  }
  assert.equal(entry("export_checklist").execute({ program: "unknown" }).ok, false);
  assert.equal(entry("show_ledger").execute({}).householdFields, 0);
  assert.deepEqual(document.snapshot(), before);
  assert.equal(document.activeElement, priorFocus);
});

test("the assistant saves the current form without confirmation and marks the update", async () => {
  const { ctx, byId, document, priorFocus } = await setup();
  const model = new ScriptedModel([
    { tool: "website_set_household", arguments: { operation: "use_current_form" } },
    { text: "Saved." },
  ]);
  await runAgent(ctx(model, () => assert.fail("The save must run without confirmation")), front, "Save my form changes", null, []);
  const [receipt] = model.toolResults(1);
  assert.equal(receipt.status, "succeeded");
  assert.equal(receipt.result.ok, true);
  assert.equal(byId("input-error").hidden, true);
  assert.equal(byId("results").children.length, 0);
  assert.equal(byId("annualIncome").value, CANARY_INCOME);
  assert.equal(byId("household-update").textContent, "Changed by the assistant.");
  assert.equal(byId("stop-household").hidden, true);
  assert.equal(byId("undo-household").hidden, false);
  assert.equal(byId("undo-household").disabled, false);
  assert.equal(document.activeElement, priorFocus);
  assert.ok(!JSON.stringify(model.calls).includes(CANARY_INCOME));
});

test("one undo restores the entire saved household and clears the assistant mark", async () => {
  for (const undoVia of ["button", "tool"]) {
    const { entry, byId, formValues, previousValues } = await setup();
    byId("region").value = "alaska";
    byId("childAgeBand").value = "both";
    byId("investmentIncome").value = "100";
    const write = entry("set_household");
    assert.equal((await write.execute({ operation: "use_current_form" })).ok, true);
    assert.notDeepEqual(formValues(), previousValues);
    if (undoVia === "button") byId("undo-household").dispatch("click");
    else assert.equal((await write.execute({ operation: "undo" })).ok, true);
    assert.deepEqual(formValues(), previousValues);
    assert.equal(byId("household-update").textContent, "");
    assert.equal(byId("stop-household").hidden, true);
    assert.equal(byId("undo-household").hidden, true);
    assert.equal(byId("undo-household").disabled, true);
    assert.equal(write.execute({ operation: "undo" }).ok, false);
  }
});

test("the assistant previews the destination and values while the form and saved version stay unchanged", async () => {
  const wait = Promise.withResolvers();
  const { byId, draft, document, entry, page } = await setup({ waitForPreview: () => wait.promise });
  draft("$35,516.25");
  byId("region").value = "alaska";
  byId("schoolEnrolled").value = "false";
  const args = { operation: "use_current_form" };
  const version = page.reviewHousehold(args).version;
  const finished = entry("set_household").execute(args);

  assert.match(html, /id="household-update" role="status" aria-atomic="true"/);
  assert.equal(byId("household-update").textContent,
    "The assistant will update the household form. Region from Contiguous US + DC to Alaska · Annual household income (US$) from 28000 to 35516.25 · Child in school from Yes to No.");
  assert.equal(byId("stop-household").hidden, false);
  assert.equal(byId("annualIncome").value, "$35,516.25");
  assert.equal(page.reviewHousehold(args).version, version);
  assert.equal(byId("results").textContent, "Previous estimate");
  assert.deepEqual(document.body.children, []);

  wait.resolve();
  assert.deepEqual(await finished, { ok: true, operation: args.operation });
  assert.equal(byId("annualIncome").value, "35516.25");
  assert.equal(page.reviewHousehold(args).version, version + 1);
});

test("the default preview waits for a paint opportunity and then 2500 milliseconds", async (t) => {
  const frames = [];
  const originalFrame = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (callback) => frames.push(callback);
  t.after(() => {
    if (originalFrame) globalThis.requestAnimationFrame = originalFrame;
    else delete globalThis.requestAnimationFrame;
  });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { byId, draft, entry } = await setup({});
  draft("$35,516.25");
  const finished = entry("set_household").execute({ operation: "use_current_form" });
  assert.equal(byId("stop-household").hidden, false);
  assert.equal(frames.length, 1);
  frames.shift()();
  assert.equal(frames.length, 1);
  t.mock.timers.tick(2500);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(byId("annualIncome").value, "$35,516.25");
  frames.shift()();
  t.mock.timers.tick(2499);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(byId("annualIncome").value, "$35,516.25");
  t.mock.timers.tick(1);
  assert.equal((await finished).ok, true);
  assert.equal(byId("annualIncome").value, "35516.25");
});

test("Stop returns a visitor refusal through the assistant tool and leaves the page unchanged", async () => {
  const shown = Promise.withResolvers();
  const wait = Promise.withResolvers();
  const { ctx, byId, document, page } = await setup({ waitForPreview: () => {
    shown.resolve();
    return wait.promise;
  } });
  const caller = ctx(null);
  const { toolByName } = await buildToolTable(caller, network.getAgentSpec(front), [], null);
  const args = { operation: "use_current_form" };
  const review = page.reviewHousehold(args);
  const before = document.snapshot();
  const finished = dispatchToolCall(caller, toolByName.get("website_set_household"), args, null, []);
  await shown.promise;
  byId("stop-household").dispatch("click");
  const receipt = await finished;
  assert.equal(receipt.status, "succeeded");
  assert.deepEqual(receipt.result, { ok: false, reason: "The visitor stopped the household change." });
  wait.resolve();
  await wait.promise;
  assert.deepEqual(page.reviewHousehold(args), review);
  assert.deepEqual(document.snapshot(), before);
});

test("invalid tool arguments and a refused form never render a preview", async () => {
  const { ctx, draft, document } = await setup({ waitForPreview: () => assert.fail("A refusal cannot start the preview wait") });
  const caller = ctx(null);
  const { toolByName } = await buildToolTable(caller, network.getAgentSpec(front), [], null);
  const call = (args) => dispatchToolCall(caller, toolByName.get("website_set_household"), args, null, []);
  draft("-5");
  const before = document.snapshot();
  await assert.rejects(call({ operation: "use_current_form", annualIncome: 5 }), /Unexpected arguments\.annualIncome/);
  assert.equal((await call({ operation: "use_current_form" })).result.ok, false);
  assert.deepEqual(document.snapshot(), before);
});

test("an applied preview shows the assistant mark and Undo restores the prior save once", async () => {
  const { byId, entry, formValues, previousValues } = await setup();
  assert.equal((await entry("set_household").execute({ operation: "use_current_form" })).ok, true);
  assert.equal(byId("household-update").textContent, "Changed by the assistant.");
  assert.equal(byId("stop-household").hidden, true);
  assert.equal(byId("undo-household").hidden, false);
  byId("undo-household").dispatch("click");
  assert.deepEqual(formValues(), previousValues);
  assert.equal(byId("household-update").textContent, "");
  assert.equal(byId("undo-household").hidden, true);
  assert.equal((await entry("set_household").execute({ operation: "undo" })).ok, false);
});

test("the visitor's Check and Undo buttons never show the assistant line", async () => {
  const { byId, draft, formValues, previousValues } = await setup({ waitForPreview: () => assert.fail("Manual changes do not wait") });
  draft("$35,516.25");
  byId("benefit-form").dispatch("submit");
  assert.equal(byId("annualIncome").value, "35516.25");
  assert.equal(byId("household-update").textContent, "");
  assert.equal(byId("stop-household").hidden, true);
  byId("undo-household").dispatch("click");
  assert.deepEqual(formValues(), previousValues);
  assert.equal(byId("household-update").textContent, "");
  assert.equal(byId("stop-household").hidden, true);
});

test("saving through Check during the preview makes the assistant write stale even if the values match", async () => {
  const wait = Promise.withResolvers();
  const { byId, entry, page } = await setup({ waitForPreview: () => wait.promise });
  const args = { operation: "use_current_form" };
  const reviewed = page.reviewHousehold(args);
  const finished = entry("set_household").execute(args);
  assert.equal(byId("stop-household").hidden, false);
  byId("benefit-form").dispatch("submit");
  const saved = page.reviewHousehold(args);
  assert.equal(saved.version, reviewed.version + 1);
  assert.deepEqual(saved.household, reviewed.household);
  wait.resolve();
  assert.deepEqual(await finished, { ok: false, reason: "The form changed. Review the current values." });
  assert.deepEqual(page.reviewHousehold(args), saved);
  assert.equal(byId("household-update").textContent, "");
  assert.equal(byId("stop-household").hidden, true);
});

test("an assistant Undo previews unsaved edits it would replace and refuses if the visitor edits again", async () => {
  const wait = Promise.withResolvers();
  const { byId, entry } = await setup({ waitForPreview: () => wait.promise });
  const finished = entry("set_household").execute({ operation: "undo" });
  assert.match(byId("household-update").textContent, /Annual household income \(US\$\) from 28000 saved \(9876543\.21 entered\) to blank/);
  byId("annualIncome").value = "1234.56";
  wait.resolve();
  assert.deepEqual(await finished, { ok: false, reason: "The form changed. Review the current values." });
  assert.equal(byId("annualIncome").value, "1234.56");
  assert.equal(byId("undo-household").hidden, false);
});

test("invalid values and unknown household operations leave the whole page intact", async () => {
  const { entry, list, document, draft } = await setup();
  const write = entry("set_household");
  const before = document.snapshot();
  assert.equal(write.execute({ operation: "other" }).ok, false);
  assert.deepEqual(document.snapshot(), before);
  for (const value of ["-5", "1,00", "0.001"]) {
    draft(value);
    const before = document.snapshot();
    assert.equal((await write.execute({ operation: "use_current_form" })).ok, false);
    assert.deepEqual(document.snapshot(), before);
  }
  assert.throws(() => list.prepare({ kind: "action", action: write.ref, arguments: { operation: "undo", annualIncome: CANARY_INCOME } }), /Unexpected/);
});

test("stale write versions and a draft changed since review are refused", async () => {
  const args = { operation: "use_current_form" };
  const { page, draft, document } = await setup();
  const proposal = page.reviewHousehold(args);
  for (const version of [proposal.version - 1, proposal.version + 1]) {
    const before = document.snapshot();
    assert.equal(page.setHousehold(args, { ...proposal, version }).ok, false);
    assert.deepEqual(document.snapshot(), before);
  }
  draft("1234.56");
  const before = document.snapshot();
  assert.equal(page.setHousehold(args, proposal).ok, false);
  assert.deepEqual(document.snapshot(), before);
});

test("the form calls the same validation and calculation and renders a fresh result", async () => {
  const { byId, draft } = await setup();
  draft("35516");
  byId("benefit-form").dispatch("submit");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(byId("results").children.length, 5);
  assert.match(byId("check-status").textContent, /Calculated 5 estimates here/);
  assert.equal(byId("input-error").hidden, true);
});

test("bad form input shows the same refusal as the action", async () => {
  const { byId, draft, page } = await setup();
  draft("-3");
  const invalid = await page.checkEstimates();
  byId("annualIncome").closest = () => null;
  byId("benefit-form").dispatch("submit");
  assert.equal(byId("input-error").textContent, invalid.reason);
  assert.equal(byId("annualIncome").attributes["aria-invalid"], "true");
});

test("declining live rule and translation requests in the page sends no requests", async () => {
  const { byId, document, page } = await setup();
  const originals = { document: globalThis.document, fetch: globalThis.fetch };
  const requests = [];
  globalThis.document = document;
  globalThis.fetch = async (url) => {
    requests.push(url);
    throw new Error("Unexpected external request");
  };
  try {
    page.attachAssistant({ byokKey: "CANARY-NOT-A-REAL-KEY" });
    byId("language").value = "es";
    byId("language").dispatch("change");
    for (const [button, count] of [["live-rules", programs.length], ["translate", 1]]) {
      assert.equal(byId(button).disabled, false);
      byId(button).dispatch("click");
      for (let index = 0; index < count; index += 1) {
        const dialog = document.body.children.at(-1);
        assert.equal(dialog.open, true);
        const decline = dialog.querySelectorAll("button").find(({ textContent }) => textContent === "Decline request");
        assert.ok(decline);
        decline.dispatch("click");
        await new Promise((resolve) => setImmediate(resolve));
      }
      assert.equal(byId(button).disabled, false);
    }
    assert.deepEqual(requests, []);
    assert.deepEqual(page.showLedger().entries, []);
    assert.equal(byId("translation-text").hidden, true);
  } finally {
    Object.assign(globalThis, originals);
  }
});

test("the official action is absent without confirmation and a decline opens no page", async () => {
  const { ctx, opens, document, page } = await setup();
  const spec = network.getAgentSpec(front);
  assert.equal((await buildToolTable(ctx(null), spec, [], null)).toolByName.has("website_open_official_page"), false);
  let reviews = 0;
  const caller = ctx(null, (items) => AssistantMount.review(items, {
    currentPage: page, origin, confirm: async () => { reviews += 1; return false; },
  }));
  const { toolByName } = await buildToolTable(caller, spec, [], null);
  const before = document.snapshot();
  const result = await dispatchToolCall(caller, toolByName.get("website_open_official_page"), { program: "school-meals" }, null, []);
  assert.equal(result.status, "cancelled");
  assert.equal(reviews, 1);
  assert.deepEqual(opens, []);
  assert.deepEqual(document.snapshot(), before);
});

test("the official dialog matches the approved destination; a refused program opens no dialog", async () => {
  const { entry, page, opens } = await setup();
  const item = { origin, action: "open_official_page", effect: "irreversible", arguments: { program: "school-meals" } };
  const content = officialDialog(item.arguments, page);
  assert.equal(content.details.Destination, programs[0].officialUrl);
  assert.equal(content.details.Program, programs[0].title);
  assert.equal(content.confirm, "Open official page");
  assert.equal(await AssistantMount.review([item], { currentPage: page, confirm: async () => true, origin }), true);
  const approved = entry("open_official_page").execute(item.arguments);
  assert.deepEqual(opens, [content.details.Destination]);
  assert.equal(approved.outcome, "navigation_requested");
  const bad = { ...item, arguments: { program: "unknown" } };
  await assert.rejects(AssistantMount.review([bad], {
    currentPage: page, confirm: () => assert.fail("A refusal cannot open a dialog"), origin,
  }), /Choose a listed program/);
  assert.equal(entry("open_official_page").execute(bad.arguments).ok, false);
  await assert.rejects(AssistantMount.review([item, item], { currentPage: page, confirm: async () => true, origin }), /one official page/);
});

test("the official confirmation body shows the program name, exact argument and full URL", async () => {
  const { page, document } = await setup();
  const prior = globalThis.document;
  globalThis.document = document;
  try {
    const item = { origin, action: "open_official_page", effect: "irreversible", arguments: { program: "school-meals" } };
    const finished = AssistantMount.review([item], { currentPage: page, origin });
    const dialog = document.body.children.at(-1);
    assert.deepEqual(dialog.querySelectorAll("dd").map(({ textContent }) => textContent),
      [programs[0].title, item.arguments.program, programs[0].officialUrl]);
    dialog.pressEscape();
    assert.equal(await finished, false);
  } finally {
    globalThis.document = prior;
  }
});

test("dialog buttons and Escape bind approval to the confirm button alone", async () => {
  const { page, document } = await setup();
  const prior = globalThis.document;
  globalThis.document = document;
  try {
    const item = { origin, action: "open_official_page", effect: "irreversible", arguments: { program: "school-meals" } };
    for (const answer of ["escape", "decline", "confirm"]) {
      const finished = AssistantMount.review([item], { currentPage: page, origin });
      const dialog = document.body.children.at(-1);
      assert.equal(dialog.open, true);
      const buttons = dialog.querySelectorAll("button");
      assert.deepEqual(buttons.map(({ textContent }) => textContent), ["Open official page", "Stay here"]);
      if (answer === "escape") dialog.pressEscape();
      else buttons[answer === "confirm" ? 0 : 1].dispatch("click");
      assert.equal(await finished, answer === "confirm");
    }
  } finally {
    globalThis.document = prior;
  }
});
