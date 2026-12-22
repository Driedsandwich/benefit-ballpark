import { makeChecklist, selectRule } from "./benefits.mjs";

export function preflightDecision(report, url) {
  const matches = report?.ok === true && report.peer?.url === url;
  const verdict = matches && ["Pass", "Caution", "Block"].includes(report.verdict) ? report.verdict : "Unavailable";
  const validFingerprint = typeof report?.fingerprint === "string" && report.fingerprint.trim().length > 0;
  return {
    url,
    verdict,
    fingerprint: matches && validFingerprint ? report.fingerprint.slice(0, 16) : "",
    allowed: matches && validFingerprint && (verdict === "Pass" || verdict === "Caution"),
  };
}

function ordered(value) {
  if (Array.isArray(value)) return value.map(ordered);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, ordered(value[key])]));
}

export class PeerPolicy {
  #ledger = [];
  #inspections = new Map();
  constructor({ settings, bridgeRead, consent, runTranslation, onUpdate = () => {}, now = () => new Date() }) {
    Object.assign(this, { settings, bridgeRead, consent, runTranslation, onUpdate, now });
  }

  #record(peer, action, fields, program) {
    this.#ledger.push({ network: peer.url, action, at: this.now().toISOString(), fields, ...(program ? { program } : {}), householdFields: 0 });
    this.onUpdate();
  }

  ledger() {
    return { householdFields: 0, entries: structuredClone(this.#ledger) };
  }

  inspection(url) {
    return this.#inspections.get(url);
  }

  async preflight(peer, purpose) {
    const checker = this.settings.peers.preflight;
    let report;
    try {
      if (await this.consent({ peer: checker, purpose, fields: { url: peer.url } })) {
        this.#record(checker, "check_peer", ["url"]);
        report = await this.bridgeRead(checker, "check_peer", { url: peer.url });
      }
    } catch {
      // An unreadable check provides no permission to contact the target.
    }
    const decision = preflightDecision(report, peer.url);
    this.#inspections.set(peer.url, decision);
    this.onUpdate();
    return decision;
  }

  async liveRule(copy, region) {
    const peer = this.settings.rules[copy.id];
    const args = { region, year: copy.year };
    const expected = selectRule(copy, args.region, args.year);
    if (!expected.ok) return { copy, live: false };
    const check = await this.preflight(peer, "Inspect the rule network's public files.");
    if (!check.allowed) return { copy, live: false };
    if (!await this.consent({ peer, purpose: "Read this program's public rule copy.", fields: { ...args, program: copy.id } })) {
      return { copy, live: false };
    }
    try {
      this.#record(peer, "get_rules", ["region", "year"], copy.id);
      const report = await this.bridgeRead(peer, "get_rules", args);
      if (JSON.stringify(ordered(report)) === JSON.stringify(ordered(expected))) {
        return { copy: report, live: true };
      }
    } catch {
      // Use the dated copy when the live read fails.
    }
    return { copy, live: false };
  }

  async translate(copies, language) {
    const peer = this.settings.peers.translation;
    const check = await this.preflight(peer, "Inspect the translation network's public files.");
    if (!check.allowed) return { ok: false, reason: "The translation network did not pass the required checks." };
    const fields = { language, checklist: makeChecklist(copies) };
    if (!await this.consent({ peer, purpose: "Lingo Bridge steps run in this browser. Your model provider receives the language name, the full checklist and the translation network's public instructions, using your key.", fields })) {
      return { ok: false, reason: "Translation was declined." };
    }
    try {
      this.#record(peer, "translate_checklist", Object.keys(fields));
      const result = await this.runTranslation(peer, fields);
      const text = result?.text?.trim();
      if (!text || /^(Error from|Skipped |The user declined)/i.test(text)) throw new Error();
      return { ok: true, text };
    } catch {
      return { ok: false, reason: "The translation network did not return a usable answer." };
    }
  }
}
