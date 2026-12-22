import assert from "node:assert/strict";
import { test } from "node:test";
import { checkBenefits } from "../benefits.mjs";
import { programs, readJson, sampleInput } from "./fixtures.mjs";

const byId = Object.fromEntries(programs.map((copy) => [copy.id, copy]));
const arrays = (table) => Object.fromEntries(Object.entries(table).map(([key, row]) => [key, Object.values(row)]));

test("all five published rule records match the estimator copies", async () => {
  for (const { id, ...fields } of programs) {
    assert.deepEqual(await readJson("../../rules/" + id + "/rules.json"), { id, ...fields });
  }
});

test("2026 poverty guideline rows and increments match the copied values", () => {
  const expected = {
    "48_states_dc": [15960, 21640, 27320, 33000, 38680, 44360, 50040, 55720, 5680],
    alaska: [19950, 27050, 34150, 41250, 48350, 55450, 62550, 69650, 7100],
    hawaii: [18360, 24890, 31420, 37950, 44480, 51010, 57540, 64070, 6530],
  };
  for (const id of ["phone-discount", "early-education"]) {
    assert.deepEqual(arrays(byId[id].povertyGuidelines.values), expected);
  }
});

test("school meals match the published rows across every region and pay period", () => {
  const table = byId["school-meals"].rule.values;
  const actual = Object.fromEntries(Object.entries(table).map(([key, rows]) => [key, Object.values(rows)
    .map(({ fpl_annual, free_130, reduced_185 }) => [fpl_annual, ...Object.values(free_130), ...Object.values(reduced_185)])]));
  // FPL, free meals (annual through weekly), reduced-price meals (annual through weekly).
  assert.deepEqual(actual, {
    "48_states_dc_guam_territories": [
      [15960, 20748, 1729, 865, 798, 399, 29526, 2461, 1231, 1136, 568],
      [21640, 28132, 2345, 1173, 1082, 541, 40034, 3337, 1669, 1540, 770],
      [27320, 35516, 2960, 1480, 1366, 683, 50542, 4212, 2106, 1944, 972],
      [33000, 42900, 3575, 1788, 1650, 825, 61050, 5088, 2544, 2349, 1175],
      [38680, 50284, 4191, 2096, 1934, 967, 71558, 5964, 2982, 2753, 1377],
      [44360, 57668, 4806, 2403, 2218, 1109, 82066, 6839, 3420, 3157, 1579],
      [50040, 65052, 5421, 2711, 2502, 1251, 92574, 7715, 3858, 3561, 1781],
      [55720, 72436, 6037, 3019, 2786, 1393, 103082, 8591, 4296, 3965, 1983],
      [5680, 7384, 616, 308, 284, 142, 10508, 876, 438, 405, 203],
    ],
    alaska: [
      [19950, 25935, 2162, 1081, 998, 499, 36908, 3076, 1538, 1420, 710],
      [27050, 35165, 2931, 1466, 1353, 677, 50043, 4171, 2086, 1925, 963],
      [34150, 44395, 3700, 1850, 1708, 854, 63178, 5265, 2633, 2430, 1215],
      [41250, 53625, 4469, 2235, 2063, 1032, 76313, 6360, 3180, 2936, 1468],
      [48350, 62855, 5238, 2619, 2418, 1209, 89448, 7454, 3727, 3441, 1721],
      [55450, 72085, 6008, 3004, 2773, 1387, 102583, 8549, 4275, 3946, 1973],
      [62550, 81315, 6777, 3389, 3128, 1564, 115718, 9644, 4822, 4451, 2226],
      [69650, 90545, 7546, 3773, 3483, 1742, 128853, 10738, 5369, 4956, 2478],
      [7100, 9230, 770, 385, 355, 178, 13135, 1095, 548, 506, 253],
    ],
    hawaii: [
      [18360, 23868, 1989, 995, 918, 459, 33966, 2831, 1416, 1307, 654],
      [24890, 32357, 2697, 1349, 1245, 623, 46047, 3838, 1919, 1772, 886],
      [31420, 40846, 3404, 1702, 1571, 786, 58127, 4844, 2422, 2236, 1118],
      [37950, 49335, 4112, 2056, 1898, 949, 70208, 5851, 2926, 2701, 1351],
      [44480, 57824, 4819, 2410, 2224, 1112, 82288, 6858, 3429, 3165, 1583],
      [51010, 66313, 5527, 2764, 2551, 1276, 94369, 7865, 3933, 3630, 1815],
      [57540, 74802, 6234, 3117, 2877, 1439, 106449, 8871, 4436, 4095, 2048],
      [64070, 83291, 6941, 3471, 3204, 1602, 118530, 9878, 4939, 4559, 2280],
      [6530, 8489, 708, 354, 327, 164, 12081, 1007, 504, 465, 233],
    ],
  });
});

test("Lifeline uses the published 135% tables including the additional-person rows", () => {
  const rule = byId["phone-discount"].rule.values;
  assert.equal(rule.income_rule.percent_of_fpl, 135);
  assert.deepEqual(arrays(rule.published_table_2026_fpl_135pct_annual_usd), {
    "48_states_dc_territories": [21546, 29214, 36882, 44550, 52218, 59886, 67554, 75222, 7668],
    alaska: [26933, 36518, 46103, 55688, 65273, 74858, 84443, 94028, 9585],
    hawaii: [24786, 33602, 42417, 51233, 60048, 68864, 77679, 86495, 8816],
  });
});

test("Head Start uses the stated 100% formula and copied alternative paths", () => {
  const rule = byId["early-education"].rule.values;
  assert.equal(rule.income_rule.percent_of_fpl, 100);
  assert.match(rule.income_rule.formula, /family income <= federal poverty line/);
  assert.equal(rule.categorical_eligibility_other_than_income.length, 3);
  assert.match(rule.over_income_enrollment[0].rule, /10 percent/);
  assert.match(rule.over_income_enrollment[1].rule, /35 percent.+130 percent/);
});

test("EITC values match both filing columns, phaseout amounts, credits and investment limit", () => {
  const values = byId["earned-income-credit"].rule.values;
  assert.deepEqual(arrays(values.completed_phaseout_amount_usd), {
    single_hoh_qss_and_other_filing_statuses: [19540, 51593, 58629, 62974],
    married_filing_jointly: [26820, 58863, 65899, 70244],
  });
  assert.deepEqual(Object.values(values.earned_income_amount_usd), [8680, 13020, 18290, 18290]);
  assert.deepEqual(arrays(values.threshold_phaseout_amount_usd), {
    single_hoh_qss_and_other: [10860, 23890, 23890, 23890],
    married_filing_jointly: [18140, 31160, 31160, 31160],
  });
  assert.deepEqual(Object.values(values.maximum_credit_usd), [664, 4427, 7316, 8231]);
  assert.equal(values.investment_income_limit_usd, 12200);
});

test("marketplace uses the 2025 poverty table and the supplied 2026 percentages", () => {
  const values = byId["health-marketplace"].rule.values;
  assert.equal(values.fpl_year_used_for_2026_coverage, 2025);
  assert.equal(values.income_range_percent_of_fpl.lower, 100);
  assert.equal(values.income_range_percent_of_fpl.upper, 400);
  assert.deepEqual(arrays(values.fpl_2025_table_used_for_2026_usd), {
    "48_states_dc": [15650, 21150, 26650, 32150, 37650, 43150, 48650, 54150, 5500],
    alaska: [19550, 26430, 33310, 40190, 47070, 53950, 60830, 67710, 6880],
    hawaii: [17990, 24320, 30650, 36980, 43310, 49640, 55970, 62300, 6330],
  });
  assert.deepEqual(values.applicable_percentage_table_2026.map(({ initial, final }) => [initial, final]), [
    [2.1, 2.1], [3.14, 4.19], [4.19, 6.6], [6.6, 8.44], [8.44, 9.96], [9.96, 9.96],
  ]);
  assert.equal(values.required_contribution_percentage_2026, 9.96);
});

const estimate = (id, changes) => checkBenefits([byId[id]], { ...sampleInput, ...changes }).results[0];

test("passing the income screen alone cannot make an unchecked eligibility condition Likely", () => {
  const fields = {
    annualIncome: 27000, marketplaceIncome: 27000,
    filingStatus: "single", qualifyingChildren: 1, adjustedGrossIncome: 27000, earnedIncome: 27000, investmentIncome: 0,
  };
  for (const id of ["early-education", "phone-discount", "health-marketplace", "earned-income-credit"]) {
    const { estimate: status, reason, unverified } = estimate(id, fields);
    assert.equal(status, "Maybe", id);
    assert.match(reason, /Confirm/);
    assert.ok(unverified.length > 0);
  }
});

test("poverty-line boundaries switch the governing rule and the Marketplace estimate", () => {
  assert.match(estimate("early-education", { annualIncome: 27320 }).reason, /^Meets the 100%/);
  assert.match(estimate("early-education", { annualIncome: 27320.01 }).reason, /^Above the 100% federal poverty guideline, the main income test, but the result stays Maybe because .*limited over-income places\./);
  assert.match(estimate("phone-discount", { region: "alaska", annualIncome: 46103 }).reason, /^Meets/);
  assert.match(estimate("phone-discount", { region: "alaska", annualIncome: 46103.01 }).reason, /^Above/);
  assert.match(estimate("health-marketplace", { marketplaceIncome: 26649.99 }).reason, /^Below 100%/);
  assert.match(estimate("health-marketplace", { marketplaceIncome: 26650 }).reason, /^Within/);
  assert.equal(estimate("health-marketplace", { marketplaceIncome: 106600 }).estimate, "Maybe");
  assert.equal(estimate("health-marketplace", { marketplaceIncome: 106600.01 }).estimate, "Unlikely");
});

test("year and filing status boundaries use their own inclusive and exclusive comparisons", () => {
  const fields = { filingStatus: "single", qualifyingChildren: 1, earnedIncome: 51592.99, adjustedGrossIncome: 0, investmentIncome: 12200 };
  assert.equal(estimate("earned-income-credit", fields).estimate, "Maybe");
  assert.equal(estimate("earned-income-credit", { ...fields, investmentIncome: 12200.01 }).estimate, "Unlikely");
  assert.equal(estimate("earned-income-credit", { ...fields, earnedIncome: 51593 }).estimate, "Unlikely");
  assert.equal(estimate("earned-income-credit", { ...fields, earnedIncome: 51593, filingStatus: "joint" }).estimate, "Maybe");
  assert.equal(estimate("earned-income-credit", { ...fields, adjustedGrossIncome: 51593 }).estimate, "Unlikely");
});

test("published extra-person increments preserve the limits for a large household", () => {
  const boundary = 118530 + (99 - 8) * 12081;
  assert.equal(estimate("school-meals", { region: "hawaii", householdSize: 99, annualIncome: boundary }).estimate, "Likely");
  assert.equal(estimate("school-meals", { region: "hawaii", householdSize: 99, annualIncome: boundary + 0.01 }).estimate, "Unlikely");
});
