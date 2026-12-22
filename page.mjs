import { makeChecklist, parseHousehold } from "./benefits.mjs";

export class BenefitsPage {
  #sly_data = { household: {} };
  #previous;
  #version = 0;
  #rules;
  #live;
  constructor({ readForm, writeForm, previewHousehold, calculate, clearResults, getLedger, open }) {
    Object.assign(this, { readForm, writeForm, previewHousehold, calculate, clearResults, getLedger, open });
  }

  setRules(copies) {
    this.#rules = copies;
  }

  useLiveRules(region, copies) {
    this.#live = { region, copies };
  }

  async checkEstimates() {
    const draft = parseHousehold(this.readForm());
    if (!draft.ok) return draft;
    if (!this.#rules) return { ok: false, reason: "The dated rule copies are unavailable." };
    const live = this.#live?.region === draft.values.region && this.#live;
    try {
      return await this.calculate(live ? live.copies : this.#rules, draft.values);
    } catch {
      return { ok: false, reason: "The browser calculation is unavailable." };
    }
  }

  reviewHousehold({ operation }) {
    if (operation === "undo") {
      return this.#previous
        ? { ok: true, version: this.#version, household: structuredClone(this.#previous) }
        : { ok: false, reason: "There is no household update to undo." };
    }
    if (operation !== "use_current_form") return { ok: false, reason: "Choose save or undo." };
    const draft = parseHousehold(this.readForm());
    return draft.ok ? { ok: true, version: this.#version, household: draft.values } : draft;
  }

  #checkHouseholdWrite(operation, reviewed, draft) {
    const current = this.reviewHousehold({ operation });
    if (!current.ok) return current;
    if (reviewed) {
      if (!reviewed.ok) return reviewed;
      if (current.version !== reviewed.version
        || JSON.stringify(current.household) !== JSON.stringify(reviewed.household)
        || (draft && JSON.stringify(draft) !== JSON.stringify(this.readForm()))) {
        return { ok: false, reason: "The form changed. Review the current values." };
      }
    }
    return current;
  }

  setHousehold({ operation, byAssistant = false, signal }, reviewed) {
    const current = this.#checkHouseholdWrite(operation, reviewed);
    if (!current.ok) return current;
    if (operation === "use_current_form" && JSON.stringify(current.household) === JSON.stringify(this.#sly_data.household)) {
      return { ok: true, operation };
    }
    if (!byAssistant) return this.#applyHousehold(operation, current.household, false);

    const draft = operation === "undo" ? this.readForm() : undefined;
    return this.previewHousehold({ before: this.#sly_data.household, after: current.household, draft, signal }, () => {
      const checked = this.#checkHouseholdWrite(operation, current, draft);
      if (!checked.ok) return checked;
      return this.#applyHousehold(operation, checked.household, true);
    });
  }

  #applyHousehold(operation, household, byAssistant) {
    this.#previous = operation === "undo" ? undefined : this.#sly_data.household;
    this.#sly_data.household = household;
    this.#version += 1;
    const canUndo = Boolean(this.#previous);
    this.writeForm(household, canUndo, canUndo && byAssistant);
    this.clearResults();
    return { ok: true, operation };
  }

  exportChecklist({ program } = {}) {
    if (!this.#rules) return { ok: false, reason: "The general checklist is unavailable." };
    const copies = program ? this.#rules.filter(({ id }) => id === program) : this.#rules;
    if (!copies.length) return { ok: false, reason: "Choose a listed program." };
    return { ok: true, text: makeChecklist(copies) };
  }

  reviewOfficial({ program }) {
    const copy = this.#rules?.find(({ id }) => id === program);
    return copy
      ? { ok: true, title: copy.title, url: copy.officialUrl }
      : { ok: false, reason: "Choose a listed program." };
  }

  openOfficial(args) {
    const review = this.reviewOfficial(args);
    if (!review.ok) return review;
    this.open(review.url);
    return { ok: true, destination: review.url, outcome: "navigation_requested" };
  }

  showLedger() {
    return this.getLedger();
  }
}
