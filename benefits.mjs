export const REGIONS = ["contiguous", "alaska", "hawaii"];
export const AGE_BANDS = ["early-childhood", "school-age", "both", "none"];
export const FILING_STATUSES = ["joint", "single", "head-of-household", "surviving-spouse", "other"];
export const NOTICE = "Estimate only. The relevant agency makes the decision.";

const dollar = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const money = (value) => dollar.format(value).replace(/\.00$/, "");
const integerField = (description, minimum, maximum) => ({ type: "integer", description, minimum, maximum });
const incomeField = (description) => ({ type: "number", description, minimum: 0, maximum: Math.floor(Number.MAX_SAFE_INTEGER / 100) });
const choice = (description, values) => ({ type: "string", description, enum: values });

export const householdSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    region: choice("Region of residence", REGIONS),
    householdSize: integerField("Number of people in the household", 1, 99),
    annualIncome: incomeField("Annual household income in US dollars"),
    childAgeBand: choice("Child age band as reported by the household", AGE_BANDS),
    schoolEnrolled: { type: "boolean", description: "Whether a child is enrolled in school" },
    filingStatus: choice("Expected filing status for the 2026 tax year", FILING_STATUSES),
    qualifyingChildren: integerField("Number of EITC qualifying children, after checking IRS rules", 0, 99),
    adjustedGrossIncome: incomeField("Annual adjusted gross income for EITC in US dollars"),
    earnedIncome: incomeField("Annual earned income for EITC in US dollars"),
    investmentIncome: incomeField("Annual disqualified investment income for EITC in US dollars"),
    marketplaceIncome: incomeField("Annual Form 8962 household income in US dollars"),
  },
};

export function validHousehold(values) {
  if (!values || typeof values !== "object" || Array.isArray(values)) {
    return { ok: false, reason: "Enter household details using the listed fields." };
  }
  for (const [field, value] of Object.entries(values)) {
    const spec = Object.hasOwn(householdSchema.properties, field) && householdSchema.properties[field];
    let valid = false;
    if (spec?.enum) valid = spec.enum.includes(value);
    if (spec?.type === "boolean") valid = typeof value === "boolean";
    if (spec?.type === "integer") valid = Number.isInteger(value) && value >= spec.minimum && value <= spec.maximum;
    if (spec?.type === "number") {
      valid = typeof value === "number" && value >= spec.minimum && value <= spec.maximum
        && /^\d+(?:\.\d{1,2})?$/.test(String(value));
    }
    if (!valid) return { ok: false, field, reason: "Check the format and range of the highlighted field." };
  }
  return { ok: true };
}

export function parseHousehold(fields) {
  const values = {};
  for (const [key, raw] of Object.entries(fields)) {
    const text = raw.trim();
    if (!text) continue;
    const spec = householdSchema.properties[key];
    if (spec.type === "number") {
      const amount = text.replace(/^\$/, "");
      values[key] = /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(amount)
        ? Number(amount.replaceAll(",", "")) : NaN;
    } else if (spec.type === "integer") {
      values[key] = /^\d+$/.test(text) ? Number(text) : NaN;
    } else {
      values[key] = spec.type === "boolean" && ["true", "false"].includes(text) ? text === "true" : text;
    }
  }
  const check = validHousehold(values);
  return check.ok ? { ok: true, values } : check;
}

const contiguousKeys = {
  "school-meals": "48_states_dc_guam_territories",
  "phone-discount": "48_states_dc_territories",
};
const regionKey = (region, id) => region === "contiguous" ? contiguousKeys[id] ?? "48_states_dc" : region;

export function selectRule(copy, region, year) {
  if (!REGIONS.includes(region) || year !== copy.year) return { ok: false, reason: "This copy covers the three listed regions and its published year." };
  const chosen = structuredClone(copy);
  const table = chosen.rule.values;
  const key = regionKey(region, copy.id);
  const select = (regions, selected) => ({ [selected]: regions[selected] });
  if (copy.id === "school-meals") chosen.rule.values = select(table, key);
  if (copy.id === "phone-discount") {
    table.published_table_2026_fpl_135pct_annual_usd = select(table.published_table_2026_fpl_135pct_annual_usd, key);
  }
  if (copy.id === "health-marketplace") table.fpl_2025_table_used_for_2026_usd = select(table.fpl_2025_table_used_for_2026_usd, key);
  if (chosen.povertyGuidelines) {
    const fplKey = regionKey(region);
    chosen.povertyGuidelines.values = select(chosen.povertyGuidelines.values, fplKey);
  }
  return { ok: true, region, ...chosen };
}

function tableLimit(table, size, additional = "each_additional_over_8") {
  return size <= 8 ? table[size] : table[8] + (size - 8) * table[additional];
}

const maybe = (reason) => ({ estimate: "Maybe", reason });
const unlikely = (reason) => ({ estimate: "Unlikely", reason });
const likely = (reason) => ({ estimate: "Likely", reason });

function schoolMeals(copy, { region, householdSize, annualIncome, schoolEnrolled }) {
  if (schoolEnrolled !== true) return maybe("Confirm whether a child is enrolled and ask their school about meal benefits.");
  const table = copy.rule.values[regionKey(region, copy.id)];
  const threshold = (band) => householdSize <= 8
    ? table[householdSize][band].annual
    : table[8][band].annual + (householdSize - 8) * table.each_additional[band].annual;
  const free = threshold("free_130");
  const reduced = threshold("reduced_185");
  if (annualIncome <= free) return likely(`Meets the ${money(free)} annual free-meal income line in the published school-year table.`);
  if (annualIncome <= reduced) return likely(`Meets the ${money(reduced)} annual reduced-price income line in the published school-year table.`);
  return unlikely(`Above the ${money(reduced)} annual reduced-price income line. Ask the school about other ways to qualify.`);
}

function lifeline(copy, { region, householdSize, annualIncome }) {
  const table = copy.rule.values.published_table_2026_fpl_135pct_annual_usd[regionKey(region, copy.id)];
  const limit = tableLimit(table, householdSize, "each_additional");
  return annualIncome <= limit
    ? maybe(`Meets the published ${money(limit)} income line. Confirm identity and residence rules after the FCC reforms.`)
    : maybe(`Above the published ${money(limit)} income line. Check qualifying programs and the FCC's current rules.`);
}

function headStart(copy, { region, householdSize, annualIncome, childAgeBand }) {
  if (!childAgeBand || childAgeBand === "none") return maybe("Ask a local program whether the child's age or another enrollment route applies.");
  const percent = copy.rule.values.income_rule.percent_of_fpl;
  const fpl = tableLimit(copy.povertyGuidelines.values[regionKey(region)], householdSize);
  return Math.round(annualIncome * 100) <= fpl * percent
    ? maybe(`Meets the ${percent}% federal poverty guideline income test. Confirm age and enrollment with a Head Start program.`)
    : maybe(`Above the ${percent}% federal poverty guideline, the main income test, but the result stays Maybe because the child may still qualify through public assistance, homelessness, foster care or a program's limited over-income places. Ask a Head Start program.`);
}

function earnedIncomeCredit(copy, { filingStatus, qualifyingChildren, adjustedGrossIncome, earnedIncome, investmentIncome }) {
  const values = copy.rule.values;
  const investments = values.investment_income_limit_usd;
  if (investmentIncome > investments) return unlikely(`Disqualified investment income exceeds the ${money(investments)} limit for this tax year.`);
  if (!filingStatus || filingStatus === "other" || qualifyingChildren === undefined) {
    return maybe("Confirm filing status and the IRS count of qualifying children before comparing the EITC phaseout.");
  }
  const category = filingStatus === "joint" ? "married_filing_jointly" : "single_hoh_qss_and_other_filing_statuses";
  const limit = values.completed_phaseout_amount_usd[category][qualifyingChildren >= 3 ? "3_or_more" : qualifyingChildren];
  if (adjustedGrossIncome >= limit || earnedIncome >= limit) return unlikely(`At or above the ${money(limit)} completed phaseout for the selected filing status and qualifying child count.`);
  if (adjustedGrossIncome === undefined || earnedIncome === undefined || investmentIncome === undefined) {
    return maybe(`Compare adjusted gross income and earned income with the ${money(limit)} phaseout and check the investment-income limit.`);
  }
  return maybe(`Below the ${money(limit)} completed phaseout. Confirm qualifying-child, age, Social Security number, residency and other IRS rules.`);
}

function marketplace(copy, { region, householdSize, annualIncome, marketplaceIncome }) {
  const values = copy.rule.values;
  const { lower, upper } = values.income_range_percent_of_fpl;
  const fpl = tableLimit(values.fpl_2025_table_used_for_2026_usd[regionKey(region)], householdSize);
  const incomeCents = Math.round((marketplaceIncome ?? annualIncome) * 100);
  if (incomeCents > fpl * upper) {
    const reason = `Above ${upper}% of the ${values.fpl_year_used_for_2026_coverage} poverty guideline under the draft instructions.`;
    return marketplaceIncome === undefined
      ? maybe(`${reason} Confirm Form 8962 household income and final guidance.`)
      : unlikely(`${reason} Confirm the final IRS guidance.`);
  }
  if (incomeCents < fpl * lower) return maybe(`Below ${lower}% of the poverty guideline used in the draft. Ask about exceptions and other coverage.`);
  return maybe(`Within the draft's ${lower}% to ${upper}% income range. Confirm Form 8962 income, coverage and Medicaid rules and final guidance.`);
}

const estimators = {
  "school-meals": schoolMeals,
  "phone-discount": lifeline,
  "earned-income-credit": earnedIncomeCredit,
  "health-marketplace": marketplace,
  "early-education": headStart,
};

export function checkBenefits(copies, household) {
  const check = validHousehold(household);
  if (!check.ok) return check;
  const results = copies.map((copy) => {
    const complete = household.region && household.householdSize && household.annualIncome !== undefined;
    const outcome = complete ? estimators[copy.id](copy, household) : maybe("Enter the region, household size and annual household income for a comparison.");
    return {
      id: copy.id, title: copy.title, ...outcome, source: copy.rule.source,
      officialUrl: copy.officialUrl, period: copy.rule.year_or_period,
      unverified: [...copy.rule.unverified, ...(copy.povertyGuidelines?.unverified ?? [])],
      supportingSources: copy.povertyGuidelines ? [copy.povertyGuidelines.source] : [],
    };
  });
  return { ok: true, notice: NOTICE, results };
}

export function makeChecklist(copies) {
  return [
    "Documents to consider gathering",
    "Confirm the required documents with the program. This is a general preparation list.",
    ...copies.flatMap((copy) => ["", copy.title, ...copy.checklist.map((item) => `[ ] ${item}`)]),
    "",
  ].join("\n");
}

export class BenefitEstimator {
  invoke(_arguments, sly_data) {
    return checkBenefits(sly_data.rules, sly_data.household);
  }
}
