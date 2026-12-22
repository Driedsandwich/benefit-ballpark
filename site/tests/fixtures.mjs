import { readFile } from "node:fs/promises";
import { settings } from "../settings.mjs";

export const readJson = async (name) => JSON.parse(await readFile(new URL(name, import.meta.url), "utf8"));
export const programs = await Promise.all(Object.keys(settings.rules).map((id) => readJson("../data/" + id + ".json")));
export const sampleInput = {
  region: "contiguous", householdSize: 3, annualIncome: 28800, childAgeBand: "both", schoolEnrolled: true,
};
