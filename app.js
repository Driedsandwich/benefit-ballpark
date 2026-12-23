import { householdSchema } from "./benefits.mjs";
import { settings } from "./settings.mjs";
import { readCopies, runEstimate } from "./estimate-worker.mjs";
import { BenefitsPage } from "./page.mjs";
import { PeerPolicy } from "./peer-policy.mjs";
import { bridgeRead } from "./peer-browser.mjs";
import { ask } from "./dialogs.mjs";
import { runTranslation } from "./translation.mjs";

const HOUSEHOLD_PREVIEW_MS = 2500;

function waitForHouseholdPreview() {
  return new Promise((resolve) => {
    // Let the browser paint the preview before starting its reading time.
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, HOUSEHOLD_PREVIEW_MS)));
  });
}

export let page;
export function officialDialog(args, currentPage = page) {
  const review = currentPage.reviewOfficial(args);
  if (!review.ok) return { refusal: review.reason };
  return {
    title: "Open the official page?",
    sentence: "The destination opens in a new tab. Your form values stay here.",
    details: { Program: review.title, "Program ID": args.program, Destination: review.url },
    confirm: "Open official page",
    decline: "Stay here",
  };
}

export function mountPage(doc = document, {
  loadCopies = readCopies, calculate = runEstimate, waitForPreview = waitForHouseholdPreview,
  open = (url) => window.open(url, "_blank", "noopener,noreferrer"),
} = {}) {
  const byId = (id) => doc.getElementById(id);
  const el = (tag, text) => Object.assign(doc.createElement(tag), { textContent: text });
  const form = byId("benefit-form");
  const fields = Object.fromEntries(Object.keys(householdSchema.properties).map((key) => [key, byId(key)]));
  const readForm = () => Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, field.value]));
  const resultBox = byId("results");
  const checkButton = byId("check-button");
  const liveButton = byId("live-rules");
  const updateRow = byId("household-update-row");
  const householdUpdate = byId("household-update");
  const stopButton = byId("stop-household");
  const undoButton = byId("undo-household");
  const translateButton = byId("translate");
  const translationText = byId("translation-text");
  const translationStatus = byId("translation-status");
  const languageSelect = byId("language");
  let copies;
  let engine;
  let checkSequence = 0;
  let peerBusy = false;
  let changedByAssistant = false;
  let stopPreview;
  const date = (container, value) => {
    const time = container.querySelector("time");
    time.dateTime = value;
    time.textContent = value;
  };
  const cut = (template) => byId(template).content.firstElementChild.cloneNode(true);

  function clearError() {
    for (const field of Object.values(fields)) {
      field.removeAttribute("aria-invalid");
      field.removeAttribute("aria-describedby");
    }
    byId("input-error").hidden = true;
    byId("input-error").textContent = "";
  }

  function clearResults() {
    checkSequence += 1;
    clearError();
    resultBox.replaceChildren();
    byId("result-summary").hidden = true;
    byId("summary-text").textContent = "";
    byId("check-status").textContent = "Select Check to update your estimates.";
  }

  function renderHouseholdUpdate() {
    if (stopPreview) return;
    householdUpdate.textContent = changedByAssistant ? "Changed by the assistant." : "";
    undoButton.hidden = undoButton.disabled;
  }

  function describeHouseholdChange(before, after, draft) {
    const changes = [];
    for (const [key, field] of Object.entries(fields)) {
      const saved = String(before[key] ?? "");
      const next = String(after[key] ?? "");
      const entered = draft?.[key] ?? saved;
      if (saved === next && entered === next) continue;
      const label = (value) => Array.from(field.options ?? []).find((option) => option.value === value)?.textContent
        || value || "blank";
      const previous = saved === entered ? label(saved) : `${label(saved)} saved (${label(entered)} entered)`;
      changes.push(`${field.labels[0].textContent} from ${previous} to ${label(next)}`);
    }
    return `The assistant will update the household form. ${changes.join(" · ")}.`;
  }

  async function previewHousehold({ before, after, draft, signal }, apply) {
    if (stopPreview) return { ok: false, reason: "A household change is already waiting." };
    if (signal?.aborted) return { ok: false, reason: "The household change was cancelled." };

    householdUpdate.textContent = describeHouseholdChange(before, after, draft);
    const stopped = new Promise((resolve) => { stopPreview = resolve; });
    const abort = () => stopPreview("The household change was cancelled.");
    signal?.addEventListener("abort", abort, { once: true });
    stopButton.hidden = false;
    undoButton.hidden = true;
    try {
      updateRow.scrollIntoView?.({ behavior: "instant", block: "nearest" });
      const reason = await Promise.race([stopped, waitForPreview()]);
      return reason ? { ok: false, reason } : apply();
    } finally {
      signal?.removeEventListener("abort", abort);
      stopPreview = undefined;
      stopButton.hidden = true;
      renderHouseholdUpdate();
    }
  }

  function reviewPeer({ peer, purpose, fields }) {
    return ask({
      title: `Contact ${peer.brand}?`, sentence: purpose,
      details: { "Destination": peer.url, ...fields },
      confirm: "Allow this request", decline: "Decline request",
    });
  }

  const peers = new PeerPolicy({
    settings, bridgeRead, consent: reviewPeer,
    runTranslation: (peer, fields) => runTranslation(engine, peer, fields),
    onUpdate: renderPeerStatus,
  });

  function inspectionText(url) {
    const report = peers.inspection(url);
    if (!report) return `${settings.peers.preflight.brand} not run.`;
    const fingerprint = report.fingerprint ? ` · Fingerprint ${report.fingerprint}…` : "";
    return `${settings.peers.preflight.brand} · ${report.verdict}${fingerprint} · ${report.url}`;
  }

  const publishers = [
    ["federalregister.gov", "Federal Register"], ["lifelinesupport.org", "USAC"],
    ["irs.gov", "IRS"], ["ecfr.gov", "eCFR"],
  ];
  // The card names the publisher of the copied rule first and the program second.
  function sourceHeading(copy, peer) {
    let host = "";
    try { host = new URL(copy.rule.source.url).hostname; } catch { /* use the site name below */ }
    const publisher = publishers.find(([domain]) => host === domain || host.endsWith("." + domain));
    return publisher ? `${publisher[1]}\n${copy.title}` : peer.brand;
  }

  function renderPeerStatus() {
    const ledger = peers.ledger();
    byId("ledger-status").textContent = ledger.entries.length
      ? `${ledger.entries.length} request${ledger.entries.length === 1 ? "" : "s"} you approved from this tab. Open Details.` : "No approved requests from this tab yet.";
    byId("ledger-entries").replaceChildren(...ledger.entries.map((row) => el("li",
      row.action === "translate_checklist"
        ? `${row.at} · ${row.network} · Lingo Bridge steps, run in this browser · Your model provider receives: ${row.fields.join(", ")}`
        : `${row.at} · ${row.network} · ${row.action}${row.program ? " · " + row.program : ""} · Fields: ${row.fields.join(", ")}`)));
    if (!copies) return;
    byId("rule-list").replaceChildren(...copies.map((copy) => {
      const card = cut("rule-source-template");
      const peer = settings.rules[copy.id];
      card.querySelector(".source-site").textContent = sourceHeading(copy, peer);
      card.querySelector(".source-preflight").textContent = inspectionText(peer.url);
      date(card, copy.rule.source.retrieved_on);
      return card;
    }));
  }

  function download(program) {
    const checklist = current.exportChecklist({ program });
    if (!checklist.ok) return;
    const url = URL.createObjectURL(new Blob([checklist.text], { type: "text/plain;charset=utf-8" }));
    const link = doc.createElement("a");
    link.href = url;
    link.download = program ? program + "-checklist.txt" : "benefit-document-checklist.txt";
    doc.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function showOfficial(program) {
    const action = { program };
    const content = officialDialog(action, current);
    if (content.refusal) return;
    return ask(content)
      .then((approved) => { if (approved) current.openOfficial(action); });
  }

  function renderResult(outcome) {
    const card = cut("result-template");
    card.id = "result-" + outcome.id;
    card.querySelector(".result-title").textContent = outcome.title;
    card.querySelector(".decision").dataset.estimate = outcome.estimate;
    card.querySelector(".decision-label").textContent = outcome.estimate;
    card.querySelector(".result-reason").textContent = outcome.reason;
    const source = card.querySelector(".result-site");
    source.href = outcome.source.url;
    source.textContent = outcome.source.page_title;
    date(card, outcome.source.retrieved_on);
    const uncertainty = card.querySelector(".result-uncertainty ul");
    uncertainty.append(el("li", outcome.source.page_version_or_date));
    for (const extra of outcome.supportingSources) {
      const item = el("li", "");
      const link = el("a", extra.page_title);
      link.href = extra.url;
      item.append(link, ` · ${extra.page_version_or_date} · Copied ${extra.retrieved_on}`);
      uncertainty.append(item);
    }
    uncertainty.append(...outcome.unverified.map((item) => el("li", "Unverified: " + item.replace(/^Unverified: /, ""))));
    card.querySelector(".application-link").addEventListener("click", () => showOfficial(outcome.id));
    card.querySelector(".export-button").addEventListener("click", () => {
      download(outcome.id);
      card.querySelector(".result-feedback").textContent = "Requested a checklist download.";
    });
    return card;
  }

  // One line of the values this estimate used, built from the form so it cannot drift.
  const regionNames = { contiguous: "Contiguous US", alaska: "Alaska", hawaii: "Hawaii" };
  const childNames = { "early-childhood": "Children's ages: early childhood", "school-age": "Children's ages: school age", both: "Children's ages: both age groups", none: "No children" };
  function summaryLine(values) {
    const parts = [];
    if (regionNames[values.region]) parts.push(regionNames[values.region]);
    const size = String(values.householdSize ?? "").trim();
    if (size) parts.push(size === "1" ? "1 person" : `${size} people`);
    const income = String(values.annualIncome ?? "").trim();
    if (income) {
      const number = Number(income.replace(/[$,\s]/g, ""));
      parts.push(Number.isFinite(number) ? `${number.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 })} a year` : `${income} a year`);
    }
    if (childNames[values.childAgeBand]) parts.push(childNames[values.childAgeBand]);
    if (values.schoolEnrolled === "true") parts.push("in school");
    if (values.schoolEnrolled === "false") parts.push("not in school");
    return parts.join(" · ");
  }

  function renderOutcome(outcome) {
    clearError();
    if (!outcome.ok) {
      const inputError = byId("input-error");
      inputError.hidden = false;
      inputError.textContent = outcome.reason;
      if (outcome.field && fields[outcome.field]) {
        if (fields[outcome.field].closest("details")) byId("tax-fields").open = true;
        fields[outcome.field].setAttribute("aria-invalid", "true");
        fields[outcome.field].setAttribute("aria-describedby", "input-error");
        fields[outcome.field].focus();
      }
      byId("check-status").textContent = "No new estimates.";
      return;
    }
    resultBox.replaceChildren(...outcome.results.map(renderResult));
    byId("summary-text").textContent = summaryLine(readForm()) || "No values entered";
    byId("result-summary").hidden = false;
    byId("check-status").textContent = `Calculated ${outcome.results.length} estimates here. ${outcome.notice}`;
    showResults();
  }

  // Bring the new estimates into view. A visitor who reduces motion gets an
  // instant move instead of a smooth scroll.
  function showResults() {
    const target = byId("calculated-title");
    const reduce = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    target.scrollIntoView?.({ behavior: reduce ? "auto" : "smooth", block: "start" });
    target.focus?.({ preventScroll: true });
  }

  function syncButtons() {
    liveButton.disabled = !copies || peerBusy;
    translateButton.disabled = !copies || peerBusy || !engine || !languageSelect.value;
  }

  async function checkForm() {
    const saved = current.setHousehold({ operation: "use_current_form" });
    if (!saved.ok) {
      renderOutcome(saved);
      return;
    }
    const version = ++checkSequence;
    byId("check-status").textContent = "Checking the dated rules in this browser.";
    const result = await current.checkEstimates();
    if (version === checkSequence) renderOutcome(result);
  }

  // These are visitor choices for the request. The partner's supported languages
  // are unknown until it answers, and the select cannot carry free-form text.
  const languageNames = new Intl.DisplayNames(["en"], { type: "language" });
  const codes = ["ar", "bn", "en", "es", "fa", "fr", "ht", "ja", "ko", "pl", "pt", "ru", "so", "tl", "uk", "ur", "vi", "zh"];
  for (const code of codes) {
    const option = el("option", languageNames.of(code));
    option.value = code;
    languageSelect.append(option);
  }
  languageSelect.addEventListener("change", syncButtons);
  form.addEventListener("submit", (event) => { event.preventDefault(); if (copies) void checkForm(); });
  form.addEventListener("input", clearResults);
  stopButton.addEventListener("click", () => stopPreview?.("The visitor stopped the household change."));
  undoButton.addEventListener("click", () => current.setHousehold({ operation: "undo" }));
  byId("export-all").addEventListener("click", () => download());
  byId("edit-household").addEventListener("click", () => {
    const reduce = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    fields.region.scrollIntoView?.({ behavior: reduce ? "auto" : "smooth", block: "center" });
    fields.region.focus?.({ preventScroll: true });
  });

  liveButton.addEventListener("click", async () => {
    const region = fields.region.value;
    if (!region) {
      byId("live-status").textContent = "Choose a region before requesting live copies.";
      return;
    }
    peerBusy = true;
    syncButtons();
    byId("live-status").textContent = "Checking the public rule networks.";
    try {
      const loaded = [];
      for (const copy of copies) loaded.push(await peers.liveRule(copy, region));
      current.useLiveRules(region, loaded.map(({ copy }) => copy));
      const count = loaded.filter(({ live }) => live).length;
      byId("live-status").textContent = `Read ${count} of ${copies.length} live copies.${count < copies.length ? " The other programs use the dated copies." : ""} Select Check to compare.`;
    } finally {
      peerBusy = false;
      syncButtons();
    }
  });

  translateButton.addEventListener("click", async () => {
    if (!engine.byokKey || engine.byokKey === "demo") {
      translationStatus.textContent = "Add your own model key in the assistant settings first.";
      return;
    }
    const code = languageSelect.value;
    if (!codes.includes(code)) return;
    peerBusy = true;
    syncButtons();
    translationText.hidden = true;
    translationText.textContent = "";
    translationStatus.textContent = "Checking the public translation network.";
    try {
      const result = await peers.translate(copies, languageNames.of(code));
      const verdict = inspectionText(settings.peers.translation.url);
      translationStatus.textContent = result.ok
        ? `Translation by ${settings.peers.translation.brand} · Unverified translation. ${verdict}`
        : `${result.reason} ${verdict}`;
      if (result.ok) {
        translationText.textContent = result.text;
        translationText.hidden = false;
      }
    } finally {
      peerBusy = false;
      syncButtons();
    }
  });

  byId("brand").textContent = settings.brand;
  byId("glossary-brand").textContent = settings.brand;
  byId("glossary-preflight").textContent = settings.peers.preflight.brand;
  doc.title = "Check your benefits | " + settings.brand;

  const current = new BenefitsPage({
    readForm, previewHousehold, calculate, clearResults, getLedger: () => peers.ledger(),
    writeForm: (values, canUndo, byAssistant) => {
      for (const [key, field] of Object.entries(fields)) field.value = String(values[key] ?? "");
      undoButton.disabled = !canUndo;
      changedByAssistant = byAssistant;
      renderHouseholdUpdate();
    },
    open,
  });
  loadCopies().then((result) => {
    copies = result;
    byId("preview-list").replaceChildren(...copies.map((copy) => el("li", copy.title)));
    current.setRules(copies);
    renderPeerStatus();
    checkButton.disabled = false;
    byId("export-all").disabled = false;
    syncButtons();
  }).catch(() => {
    byId("check-status").textContent = "The dated rule copies could not be loaded.";
  });
  current.attachAssistant = (runtime) => { engine = runtime; syncButtons(); };
  return current;
}

if (typeof window !== "undefined") page = mountPage();
