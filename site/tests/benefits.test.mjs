import assert from "node:assert/strict";
import { test } from "node:test";
import { checkBenefits, makeChecklist, parseHousehold } from "../benefits.mjs";
import { programs, sampleInput } from "./fixtures.mjs";

function firstEstimate(changes) {
  return checkBenefits(programs, { ...sampleInput, ...changes }).results[0];
}

test("all five rule files identify their sources, dates, and copied thresholds", () => {
  assert.equal(programs.length, 5);
  assert.equal(new Set(programs.map(({ rule }) => rule.source.url)).size, 5);
  for (const program of programs) {
    assert.ok(program.title.length > 0);
    assert.equal(new URL(program.rule.source.url).protocol, "https:");
    assert.equal(program.rule.source.retrieved_on, "2026-12-03");
    assert.ok(program.rule.source.page_version_or_date.length > 0);
    assert.ok(program.checklist.length > 0);
  }
});

test("the example input returns five ordered estimates with reasons and sources", () => {
  const { results } = checkBenefits(programs, sampleInput);
  assert.deepEqual(results.map(({ estimate }) => estimate), ["Likely", "Maybe", "Maybe", "Maybe", "Maybe"]);
  assert.deepEqual(results.map(({ id }) => id), programs.map(({ id }) => id));
  assert.ok(results.every(({ reason, source }) => reason.length && source.url));
  assert.equal(results[0].source.retrieved_on, "2026-12-03");
});

test("the exact published free-meal income limit is included in Likely", () => {
  const result = firstEstimate({ annualIncome: 35516 });
  assert.equal(result.estimate, "Likely");
  assert.match(result.reason, /\$35,516 annual free-meal income line/);
});

test("the cent past the free-meal limit and the reduced-price ceiling qualify under the reduced-price line", () => {
  for (const annualIncome of [35516.01, 50542]) {
    const result = firstEstimate({ annualIncome });
    assert.equal(result.estimate, "Likely");
    assert.match(result.reason, /\$50,542 annual reduced-price/);
  }
});

test("the cent past the reduced-price ceiling is Unlikely", () => {
  assert.equal(firstEstimate({ annualIncome: 50542.01 }).estimate, "Unlikely");
});

test("the school-meal limit changes with household size", () => {
  assert.equal(firstEstimate({ annualIncome: 50000, householdSize: 2 }).estimate, "Unlikely");
  assert.equal(firstEstimate({ annualIncome: 50000, householdSize: 4 }).estimate, "Likely");
});

test("no reported enrolled child means Maybe for the school meal income comparison", () => {
  const { results } = checkBenefits(programs, { ...sampleInput, schoolEnrolled: false, childAgeBand: "none", annualIncome: 0 });
  assert.equal(results[0].estimate, "Maybe");
  assert.match(results[0].reason, /enrolled/);
  assert.equal(results[1].estimate, "Maybe");
  assert.equal(results[4].estimate, "Maybe");
});

test("a missing region returns Maybe with a reason", () => {
  const { region, ...withoutRegion } = sampleInput;
  const { results } = checkBenefits(programs, withoutRegion);
  assert.ok(results.every(({ estimate, reason }) => estimate === "Maybe" && reason.includes("region")));
});

test("a translation selection is outside the estimator's input schema", () => {
  assert.equal(checkBenefits(programs, { ...sampleInput, language: "Other language" }).field, "language");
  assert.equal(checkBenefits(programs, sampleInput).ok, true);
});

test("blank household size is missing and out-of-range and fractional sizes are rejected", () => {
  assert.deepEqual(parseHousehold({ householdSize: "" }), { ok: true, values: {} });
  for (const householdSize of ["0", "100", "3.5"]) {
    assert.equal(parseHousehold({ householdSize }).field, "householdSize");
  }
});

test("blank income is missing and negative, malformed and unsafe amounts are rejected", () => {
  assert.deepEqual(parseHousehold({ annualIncome: "" }), { ok: true, values: {} });
  for (const annualIncome of ["-1", "24,00", "0.001", "90071992547410"]) {
    assert.equal(parseHousehold({ annualIncome }).field, "annualIncome");
  }
});

test("qualifying child count accepts zero and whole numbers in range", () => {
  for (const qualifyingChildren of ["-1", "0.5", "100"]) {
    assert.equal(parseHousehold({ qualifyingChildren }).field, "qualifyingChildren");
  }
  assert.deepEqual(parseHousehold({ qualifyingChildren: "3" }).values, { qualifyingChildren: 3 });
});

test("checklist text includes the actual program and general documents", () => {
  const checklist = makeChecklist([programs[0]]);
  assert.match(checklist, /School meals/);
  assert.match(checklist, /Confirm the required documents with the program/);
  assert.match(checklist, /^\[ \] Recent income records$/m);
  assert.doesNotMatch(checklist, /28800|Likely|Maybe|Unlikely/);
});
